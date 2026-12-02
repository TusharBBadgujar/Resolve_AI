require('dotenv').config();

const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const path = require('path');
const { promisify } = require('util');
const { rateLimit } = require('express-rate-limit');

const app = express();
const port = Number(process.env.PORT) || 3000;
const databaseName = 'Resolve_AI';
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27018/?replicaSet=rs0';
const DEFAULT_TENANT_ID = new mongoose.Types.ObjectId('000000000000000000000001');
const SESSION_COOKIE = 'resolvai_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const scrypt = promisify(crypto.scrypt);

const initialOrders = [
  {
    orderId: 'ORD-8492',
    customerName: 'Rahul Sharma',
    email: 'rahul.s@example.com',
    itemName: 'boAt Rockerz 450 Bluetooth Headphones',
    amountINR: 899,
    status: 'Delivered',
    shippingAddress: 'Flat 204, Green Glen Layout, Bengaluru',
    trackingId: 'BLUEDART-882190',
    carrier: 'BlueDart Express',
    position: 0
  },
  {
    orderId: 'ORD-3120',
    customerName: 'Pooja Verma',
    email: 'pooja.v@example.com',
    itemName: 'Puma Smashic Unisex Sneakers (Size UK 7)',
    amountINR: 2499,
    status: 'Shipped',
    shippingAddress: 'B-12, Sector 62, Noida, UP',
    trackingId: 'DELHIVERY-774102',
    carrier: 'Delhivery',
    position: 1
  },
  {
    orderId: 'ORD-9914',
    customerName: 'Aditya Nair',
    email: 'aditya.n@example.com',
    itemName: 'Logitech MX Master 3S Mouse',
    amountINR: 7995,
    status: 'Processing',
    shippingAddress: 'Room 108, Boys Hostel 2, COEP Tech, Pune',
    trackingId: 'PENDING_DISPATCH',
    carrier: 'DTDC',
    position: 2
  },
  {
    orderId: 'ORD-5501',
    customerName: 'Vikram Malhotra',
    email: 'vikram.m@example.com',
    itemName: 'Sony Bravia 55-inch 4K Smart TV',
    amountINR: 54990,
    status: 'Delivered',
    shippingAddress: 'Villa 45, Palm Meadows, Bengaluru',
    trackingId: 'BLUEDART-110943',
    carrier: 'BlueDart Express',
    position: 3
  }
];

const initialTransactions = [
  {
    txId: 'TXN-INIT-001',
    orderId: 'ORD-8492',
    amountINR: 899,
    type: 'PAYMENT_CAPTURE',
    timestamp: '2026-10-24 10:14:22',
    status: 'SUCCESS',
    position: 1
  },
  {
    txId: 'TXN-INIT-002',
    orderId: 'ORD-3120',
    amountINR: 2499,
    type: 'PAYMENT_CAPTURE',
    timestamp: '2026-10-25 14:30:10',
    status: 'SUCCESS',
    position: 0
  }
];

const orderSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  orderId: { type: String, required: true, maxlength: 128 },
  customerName: { type: String, required: true, maxlength: 200 },
  email: { type: String, required: true, maxlength: 254 },
  itemName: { type: String, required: true, maxlength: 300 },
  amountINR: { type: Number, required: true, min: 0 },
  status: {
    type: String,
    enum: ['Delivered', 'Shipped', 'Processing', 'Refunded', 'Escalated_To_Human'],
    required: true
  },
  shippingAddress: { type: String, required: true, maxlength: 500 },
  trackingId: { type: String, required: true, maxlength: 128 },
  carrier: { type: String, required: true, maxlength: 128 },
  position: { type: Number, required: true }
}, { versionKey: false });
orderSchema.index({ tenantId: 1, orderId: 1 }, { unique: true });

const transactionSchema = new mongoose.Schema({
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  txId: { type: String, required: true, maxlength: 128 },
  orderId: { type: String, required: true, maxlength: 128 },
  amountINR: { type: Number, required: true, min: 0 },
  type: { type: String, enum: ['PAYMENT_CAPTURE', 'REFUND_AUTONOMOUS', 'ESCALATION_QUEUE'], required: true },
  timestamp: { type: String, required: true, maxlength: 64 },
  status: { type: String, enum: ['SUCCESS', 'ESCALATED'], required: true },
  position: { type: Number, required: true }
}, { versionKey: false });
transactionSchema.index({ tenantId: 1, txId: 1 }, { unique: true });

const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  emailVerified: { type: Boolean, default: false },
  verificationTokenHash: String,
  verificationExpiresAt: Date,
  resetTokenHash: String,
  resetExpiresAt: Date
}, { timestamps: true, versionKey: false });

const sessionSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  tenantId: { type: mongoose.Schema.Types.ObjectId, required: true },
  expiresAt: { type: Date, required: true, expires: 0 }
}, { versionKey: false });

const Order = mongoose.model('Order', orderSchema);
const AuditTransaction = mongoose.model('AuditTransaction', transactionSchema, 'audit_ledger');
const User = mongoose.model('User', userSchema);
const Session = mongoose.model('Session', sessionSchema);

app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://cdn.tailwindcss.com', 'https://browser.sentry-cdn.com', 'https://us-assets.i.posthog.com', 'https://eu-assets.i.posthog.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'", 'https://*.ingest.sentry.io', 'https://us.i.posthog.com', 'https://eu.i.posthog.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));
app.use(express.json({ limit: '16kb' }));
app.use((req, res, next) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
  next();
});

const authRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please wait 15 minutes and try again.' }
});
const apiRateLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment and try again.' }
});
app.use('/api', apiRateLimit);

function randomToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function tenantFilter(tenantId, filter = {}) {
  return { ...filter, tenantId };
}

async function withMongoTransaction(work) {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
      readPreference: 'primary'
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function isTransactionUnavailable(error) {
  return error.code === 20 && /transaction numbers are only allowed/i.test(error.message || '');
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const derivedKey = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${derivedKey.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  const [saltHex, keyHex] = storedHash.split(':');
  if (!saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function readCookie(req, name) {
  const cookies = (req.headers.cookie || '').split(';');
  const entry = cookies.find(cookie => cookie.trim().startsWith(`${name}=`));
  if (!entry) return null;
  try {
    return decodeURIComponent(entry.trim().slice(name.length + 1));
  } catch {
    return null;
  }
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`);
}

async function requireAuth(req, res, next) {
  try {
    const token = readCookie(req, SESSION_COOKIE);
    if (!token) return res.status(401).json({ error: 'Please sign in to continue.' });
    const session = await Session.findOne({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }).lean();
    if (!session) {
      clearSessionCookie(res);
      return res.status(401).json({ error: 'Your session expired. Please sign in again.' });
    }
    const user = await User.findOne({ _id: session.userId, tenantId: session.tenantId, emailVerified: true }).select('email').lean();
    if (!user) {
      await Session.deleteOne({ _id: session._id });
      clearSessionCookie(res);
      return res.status(401).json({ error: 'This account is unavailable. Please sign in again.' });
    }
    req.auth = { userId: session.userId, tenantId: session.tenantId, email: user.email };
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireSameOrigin(req, res, next) {
  const origin = req.get('origin');
  if (!origin) return next();
  const allowedOrigin = process.env.PUBLIC_APP_URL
    ? new URL(process.env.PUBLIC_APP_URL).origin
    : `${req.protocol}://${req.get('host')}`;
  if (origin !== allowedOrigin) return res.status(403).json({ error: 'This request origin is not allowed.' });
  return next();
}

function mailTransport() {
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_FROM || ((SMTP_USER && !SMTP_PASSWORD) || (!SMTP_USER && SMTP_PASSWORD))) {
    throw new Error('Email is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_FROM, and matching SMTP_USER/SMTP_PASSWORD values.');
  }
  return nodemailer.createTransport({
    host: SMTP_HOST,
    port: Number(SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: SMTP_USER ? { user: SMTP_USER, pass: SMTP_PASSWORD } : undefined
  });
}

function publicBaseUrl(req) {
  const baseUrl = process.env.PUBLIC_APP_URL || `${req.protocol}://${req.get('host')}`;
  if (process.env.NODE_ENV === 'production' && !process.env.PUBLIC_APP_URL) {
    throw new Error('Set PUBLIC_APP_URL to the HTTPS address of the deployed app.');
  }
  return baseUrl.replace(/\/+$/, '');
}

async function sendAccountEmail(req, user, subject, action, token) {
  const baseUrl = publicBaseUrl(req);
  const url = `${baseUrl}/?${action}=${encodeURIComponent(token)}`;
  const transport = mailTransport();
  try {
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: user.email,
      subject,
      text: `${subject}\n\nContinue here: ${url}\n\nIf you did not request this, you can ignore this message.`,
      html: `<p>${subject}</p><p><a href="${url}">Continue securely</a></p><p>If you did not request this, you can ignore this message.</p>`
    });
  } catch (error) {
    const deliveryError = new Error('Email delivery failed. Verify SMTP settings and try again.');
    deliveryError.code = 'EMAIL_DELIVERY_FAILED';
    deliveryError.cause = error;
    throw deliveryError;
  }
}

const authRouter = express.Router();
authRouter.use(requireSameOrigin);

authRouter.post('/register', authRateLimit, async (req, res, next) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = req.body.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: 'Use a password between 12 and 128 characters.' });
  }

  try {
    const tenantId = new mongoose.Types.ObjectId();
    const verificationToken = randomToken();
    const user = await User.create({
      email,
      passwordHash: await hashPassword(password),
      tenantId,
      verificationTokenHash: hashToken(verificationToken),
      verificationExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
    });
    try {
      const outcomes = await Promise.allSettled([
        Order.insertMany(initialOrders.map(order => ({ ...order, tenantId }))),
        AuditTransaction.insertMany(initialTransactions.map(transaction => ({ ...transaction, tenantId })))
      ]);
      const failed = outcomes.find(outcome => outcome.status === 'rejected');
      if (failed) throw failed.reason;
      await sendAccountEmail(req, user, 'Verify your ResolvAI email', 'verify', verificationToken);
    } catch (error) {
      await Promise.all([
        User.deleteOne({ _id: user._id }),
        Order.deleteMany({ tenantId }),
        AuditTransaction.deleteMany({ tenantId })
      ]);
      throw error;
    }
    return res.status(201).json({ message: 'Account created. Check your email to verify it before signing in.' });
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'An account with that email already exists.' });
    if (error.code === 'EMAIL_DELIVERY_FAILED') {
      return res.status(503).json({ error: 'Verification email could not be sent. Check SMTP settings and try again.' });
    }
    if (error.message && (error.message.startsWith('Email is not configured') || error.message.startsWith('Set PUBLIC_APP_URL'))) {
      return res.status(503).json({ error: error.message });
    }
    return next(error);
  }
});

authRouter.post('/verify', authRateLimit, async (req, res, next) => {
  const token = typeof req.body.token === 'string' ? req.body.token : '';
  if (!token) return res.status(400).json({ error: 'The verification link is invalid or expired.' });
  try {
    const user = await User.findOneAndUpdate(
      { verificationTokenHash: hashToken(token), verificationExpiresAt: { $gt: new Date() }, emailVerified: false },
      { $set: { emailVerified: true }, $unset: { verificationTokenHash: 1, verificationExpiresAt: 1 } },
      { new: true }
    ).select('_id');
    if (!user) return res.status(400).json({ error: 'The verification link is invalid or expired. Request a fresh link from the sign-in screen.' });
    return res.json({ message: 'Email verified. You can now sign in.' });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/verification-email', authRateLimit, async (req, res, next) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  try {
    const user = await User.findOne({ email, emailVerified: false });
    if (user) {
      const token = randomToken();
      user.verificationTokenHash = hashToken(token);
      user.verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
      await user.save();
      await sendAccountEmail(req, user, 'Verify your ResolvAI email', 'verify', token);
    }
    return res.json({ message: 'If that account needs verification, a new link will be sent.' });
  } catch (error) {
    if (error.code === 'EMAIL_DELIVERY_FAILED') {
      return res.status(503).json({ error: 'Verification email could not be sent. Check SMTP settings and try again.' });
    }
    if (error.message && (error.message.startsWith('Email is not configured') || error.message.startsWith('Set PUBLIC_APP_URL'))) {
      return res.status(503).json({ error: error.message });
    }
    return next(error);
  }
});

authRouter.post('/login', authRateLimit, async (req, res, next) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  try {
    const user = await User.findOne({ email });
    const passwordMatches = user ? await verifyPassword(password, user.passwordHash) : false;
    if (!user || !passwordMatches) return res.status(401).json({ error: 'Email or password is incorrect.' });
    if (!user.emailVerified) return res.status(403).json({ error: 'Verify your email before signing in.' });
    const token = randomToken();
    await Session.create({
      tokenHash: hashToken(token),
      userId: user._id,
      tenantId: user.tenantId,
      expiresAt: new Date(Date.now() + SESSION_TTL_MS)
    });
    setSessionCookie(res, token);
    return res.json({ user: { email: user.email } });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/logout', requireSameOrigin, async (req, res, next) => {
  try {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await Session.deleteOne({ tokenHash: hashToken(token) });
    clearSessionCookie(res);
    return res.json({ loggedOut: true });
  } catch (error) {
    return next(error);
  }
});

authRouter.post('/forgot-password', authRateLimit, async (req, res, next) => {
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  try {
    mailTransport();
    const user = await User.findOne({ email, emailVerified: true });
    if (user) {
      const token = randomToken();
      user.resetTokenHash = hashToken(token);
      user.resetExpiresAt = new Date(Date.now() + 60 * 60 * 1000);
      await user.save();
      try {
        await sendAccountEmail(req, user, 'Reset your ResolvAI password', 'reset', token);
      } catch (mailError) {
        console.error(`Password reset email could not be sent: ${mailError.message}`);
        return res.status(503).json({ error: 'The reset email could not be sent. Please try again later.' });
      }
    }
    return res.json({ message: 'If that verified account exists, a password reset link will be sent.' });
  } catch (error) {
    if (error.message && error.message.startsWith('Email is not configured')) {
      return res.status(503).json({ error: error.message });
    }
    return next(error);
  }
});

authRouter.post('/reset-password', authRateLimit, async (req, res, next) => {
  const token = typeof req.body.token === 'string' ? req.body.token : '';
  const password = req.body.password;
  if (typeof password !== 'string' || password.length < 12 || password.length > 128) {
    return res.status(400).json({ error: 'Use a password between 12 and 128 characters.' });
  }
  try {
    const user = await User.findOne({
      resetTokenHash: hashToken(token),
      resetExpiresAt: { $gt: new Date() },
      emailVerified: true
    }).select('_id');
    if (!user) return res.status(400).json({ error: 'The password reset link is invalid or expired.' });
    const passwordHash = await hashPassword(password);
    const updated = await withMongoTransaction(async session => {
      const result = await User.updateOne(
        {
          _id: user._id,
          emailVerified: true,
          resetTokenHash: hashToken(token),
          resetExpiresAt: { $gt: new Date() }
        },
        { $set: { passwordHash }, $unset: { resetTokenHash: 1, resetExpiresAt: 1 } },
        { session }
      );
      if (result.matchedCount !== 1) return false;
      await Session.deleteMany({ userId: user._id }, { session });
      return true;
    });
    if (!updated) return res.status(400).json({ error: 'The password reset link is invalid or expired.' });
    return res.json({ message: 'Password updated. Sign in with your new password.' });
  } catch (error) {
    return next(error);
  }
});

app.use('/api/auth', authRouter);

app.get('/api/config', (req, res) => {
  res.json({
    posthogKey: process.env.POSTHOG_KEY || '',
    posthogHost: process.env.POSTHOG_HOST || 'https://us.i.posthog.com',
    sentryDsn: process.env.SENTRY_DSN || ''
  });
});

app.get('/api/health', (req, res) => {
  const connected = mongoose.connection.readyState === 1;
  res.status(connected ? 200 : 503).json({
    connected,
    database: databaseName,
    transactionsSupported: app.locals.transactionsSupported === true
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: { email: req.auth.email } });
});

app.get('/api/state', requireAuth, async (req, res, next) => {
  try {
    const filter = tenantFilter(req.auth.tenantId);
    const [orders, transactions] = await Promise.all([
      Order.find(filter).sort({ position: 1 }).select('-_id -position -tenantId').lean(),
      AuditTransaction.find(filter).sort({ position: -1 }).select('-_id -position -tenantId').lean()
    ]);
    res.json({ orders, transactions });
  } catch (error) {
    next(error);
  }
});

app.patch('/api/orders/:orderId', requireSameOrigin, requireAuth, async (req, res, next) => {
  const allowedFields = ['status', 'shippingAddress'];
  const updates = Object.fromEntries(
    Object.entries(req.body).filter(([field]) => allowedFields.includes(field))
  );
  if (Object.keys(updates).length === 0 || Object.keys(updates).length !== Object.keys(req.body).length) {
    return res.status(400).json({ error: 'Provide only a valid status or shippingAddress update.' });
  }
  if (updates.status !== undefined && !['Delivered', 'Shipped', 'Processing', 'Refunded', 'Escalated_To_Human'].includes(updates.status)) {
    return res.status(400).json({ error: 'Choose a supported order status.' });
  }
  if (updates.shippingAddress !== undefined &&
      (typeof updates.shippingAddress !== 'string' || updates.shippingAddress.trim().length === 0 || updates.shippingAddress.length > 500)) {
    return res.status(400).json({ error: 'Enter a shipping address between 1 and 500 characters.' });
  }

  try {
    const order = await Order.findOneAndUpdate(
      tenantFilter(req.auth.tenantId, { orderId: req.params.orderId }),
      { $set: updates },
      { new: true, runValidators: true }
    ).select('-_id -position -tenantId').lean();
    if (!order) return res.status(404).json({ error: 'Order not found in your workspace.' });
    res.json(order);
  } catch (error) {
    next(error);
  }
});

app.post('/api/operations', requireSameOrigin, requireAuth, async (req, res, next) => {
  const { orderId, updates, transaction } = req.body;
  const allowedFields = ['status'];
  const orderUpdates = updates && typeof updates === 'object' && !Array.isArray(updates)
    ? Object.fromEntries(Object.entries(updates).filter(([field]) => allowedFields.includes(field)))
    : {};
  if (typeof orderId !== 'string' || !transaction || typeof transaction !== 'object' ||
      Object.keys(orderUpdates).length === 0 || Object.keys(orderUpdates).length !== Object.keys(updates || {}).length) {
    return res.status(400).json({ error: 'A valid order update and audit transaction are required.' });
  }

  try {
    const tenantId = req.auth.tenantId;
    const result = await withMongoTransaction(async session => {
      const [auditEntry] = await AuditTransaction.create(
        [{ ...transaction, tenantId, position: Date.now() }],
        { session }
      );
      const order = await Order.findOneAndUpdate(
        tenantFilter(tenantId, { orderId }),
        { $set: orderUpdates },
        { new: true, runValidators: true, session }
      ).select('-_id -position -tenantId').lean();
      if (!order) throw Object.assign(new Error('Order not found in your workspace.'), { code: 'ORDER_NOT_FOUND' });
      const savedTransaction = auditEntry.toObject();
      delete savedTransaction.tenantId;
      return { order, transaction: savedTransaction };
    });
    return res.status(201).json(result);
  } catch (error) {
    if (error.code === 'ORDER_NOT_FOUND') return res.status(404).json({ error: error.message });
    if (error.code === 11000) return res.status(409).json({ error: 'Transaction ID already exists in your workspace.' });
    next(error);
  }
});

app.post('/api/transactions', requireSameOrigin, requireAuth, async (req, res, next) => {
  try {
    const transaction = await AuditTransaction.create({
      ...req.body,
      tenantId: req.auth.tenantId,
      position: Date.now()
    });
    const savedTransaction = transaction.toObject();
    delete savedTransaction.tenantId;
    res.status(201).json(savedTransaction);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: 'Transaction ID already exists in your workspace.' });
    next(error);
  }
});

app.post('/api/reset', requireSameOrigin, requireAuth, async (req, res, next) => {
  const tenantId = req.auth.tenantId;
  try {
    await withMongoTransaction(async session => {
      await Order.deleteMany(tenantFilter(tenantId), { session });
      await AuditTransaction.deleteMany(tenantFilter(tenantId), { session });
      await Order.insertMany(initialOrders.map(order => ({ ...order, tenantId })), { session });
      await AuditTransaction.insertMany(initialTransactions.map(transaction => ({ ...transaction, tenantId })), { session });
    });
    res.json({ reset: true });
  } catch (error) {
    next(error);
  }
});

app.delete('/api/auth/account', requireSameOrigin, authRateLimit, requireAuth, async (req, res, next) => {
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  try {
    const user = await User.findOne({ _id: req.auth.userId, tenantId: req.auth.tenantId });
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Enter your current password to confirm account deletion.' });
    }
    await withMongoTransaction(async session => {
      await Order.deleteMany(tenantFilter(req.auth.tenantId), { session });
      await AuditTransaction.deleteMany(tenantFilter(req.auth.tenantId), { session });
      await Session.deleteMany({ userId: req.auth.userId }, { session });
      const result = await User.deleteOne(
        { _id: req.auth.userId, tenantId: req.auth.tenantId },
        { session }
      );
      if (result.deletedCount !== 1) {
        throw Object.assign(new Error('The account could not be deleted. Please sign in again.'), { code: 'ACCOUNT_NOT_FOUND' });
      }
    });
    clearSessionCookie(res);
    return res.json({ deleted: true });
  } catch (error) {
    if (error.code === 'ACCOUNT_NOT_FOUND') {
      return res.status(401).json({ error: error.message });
    }
    return next(error);
  }
});

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'index.html'));
});
app.get('/privacy.html', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'privacy.html'));
});
app.get('/terms.html', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(__dirname, 'terms.html'));
});

const publicAssetMappings = [
  ['/css', 'css'],
  ['/js', 'js'],
  ['/assets', 'assets'],
  ['/Navbar', 'Navbar'],
  ['/ReAct_Cycle', 'ReAct_Cycle'],
  ['/Customer_Support', 'Customer_Support'],
  ['/Reasoning_Engine', 'Reasoning_Engine'],
  ['/Demo_Data_%26_Guardrails', 'Demo_Data_&_Guardrails'],
  ['/Demo_Data_&_Guardrails', 'Demo_Data_&_Guardrails'],
  ['/About_%26_Contact', 'About_&_Contact'],
  ['/About_&_Contact', 'About_&_Contact'],
  ['/Footer', 'Footer']
].map(([prefix, directory]) => ({
  prefix,
  serve: express.static(path.join(__dirname, directory), { dotfiles: 'deny', index: false })
}));

app.use((req, res, next) => {
  const mapping = publicAssetMappings.find(({ prefix }) => req.path.startsWith(`${prefix}/`));
  if (!mapping) return next();

  const originalUrl = req.url;
  req.url = req.url.slice(mapping.prefix.length);
  return mapping.serve(req, res, error => {
    req.url = originalUrl;
    next(error);
  });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'API endpoint not found.' }));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, '404.html')));

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({ error: 'Request body must contain valid JSON.' });
  }
  if (error instanceof mongoose.Error.ValidationError || error instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: 'Some submitted values are invalid. Check the form and try again.' });
  }
  if (isTransactionUnavailable(error)) {
    return res.status(503).json({
      error: 'This action needs MongoDB configured as a replica set or MongoDB Atlas. Configure replication, then retry.'
    });
  }
  return res.status(500).json({ error: 'The request could not be completed. Please try again.' });
});

async function start() {
  await mongoose.connect(mongoUri, { dbName: databaseName });
  const topology = await mongoose.connection.db.admin().command({ hello: 1 });
  app.locals.transactionsSupported = Boolean(topology.setName || topology.msg === 'isdbgrid');
  async function getIndexes(collection) {
    try {
      return await collection.indexes();
    } catch (error) {
      if (error.code === 26) return [];
      throw error;
    }
  }
  const [orderIndexes, transactionIndexes] = await Promise.all([
    getIndexes(Order.collection),
    getIndexes(AuditTransaction.collection)
  ]);
  const legacyOrderIndex = orderIndexes.find(index => index.unique && index.key.orderId === 1 && Object.keys(index.key).length === 1);
  const legacyTransactionIndex = transactionIndexes.find(index => index.unique && index.key.txId === 1 && Object.keys(index.key).length === 1);
  if (legacyOrderIndex) await Order.collection.dropIndex(legacyOrderIndex.name);
  if (legacyTransactionIndex) await AuditTransaction.collection.dropIndex(legacyTransactionIndex.name);
  await Promise.all([
    Order.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId: DEFAULT_TENANT_ID } }),
    AuditTransaction.updateMany({ tenantId: { $exists: false } }, { $set: { tenantId: DEFAULT_TENANT_ID } })
  ]);
  await Promise.all([Order.init(), AuditTransaction.init(), User.init(), Session.init()]);
  if (await Order.countDocuments({ tenantId: DEFAULT_TENANT_ID }) === 0) {
    await Order.insertMany(initialOrders.map(order => ({ ...order, tenantId: DEFAULT_TENANT_ID })));
  }
  if (await AuditTransaction.countDocuments({ tenantId: DEFAULT_TENANT_ID }) === 0) {
    await AuditTransaction.insertMany(initialTransactions.map(transaction => ({ ...transaction, tenantId: DEFAULT_TENANT_ID })));
  }
  app.listen(port, () => {
    console.log(`ResolvAI is available at http://localhost:${port}`);
    console.log(`MongoDB connected to database "${databaseName}".`);
    if (!app.locals.transactionsSupported) {
      console.warn('MongoDB is standalone. Multi-document writes require a replica set and will return HTTP 503 until one is configured.');
    }
  });
}

if (require.main === module) {
  start().catch(error => {
    console.error(`Unable to start ResolvAI or connect to MongoDB: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = { app, start, tenantFilter, hashPassword, verifyPassword, isTransactionUnavailable };
