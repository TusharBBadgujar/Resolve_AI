"use strict";

const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const test = require('node:test');
const { once } = require('node:events');
const mongoose = require('mongoose');
const { app, hashPassword } = require('../server');

const integrationUri = process.env.MONGODB_INTEGRATION_TEST_URI;
const integrationDatabase = `Resolve_AI_atomicity_test_${process.pid}_${crypto.randomBytes(6).toString('hex')}`;

test('multi-collection operations commit consistently and roll back on failure', {
  skip: integrationUri ? false : 'Set MONGODB_INTEGRATION_TEST_URI to a transaction-capable MongoDB.'
}, async () => {
  let server;
  let tenantId;
  let otherTenantId;
  let user;

  try {
    await mongoose.connect(integrationUri, { dbName: integrationDatabase });
    const topology = await mongoose.connection.db.admin().command({ hello: 1 });
    assert.ok(topology.setName || topology.msg === 'isdbgrid', 'integration MongoDB must support transactions');

    const User = mongoose.model('User');
    const Session = mongoose.model('Session');
    const Order = mongoose.model('Order');
    const AuditTransaction = mongoose.model('AuditTransaction');
    await Promise.all([User.init(), Session.init(), Order.init(), AuditTransaction.init()]);

    tenantId = new mongoose.Types.ObjectId();
    otherTenantId = new mongoose.Types.ObjectId();
    const email = `atomicity-${process.pid}@example.test`;
    const password = 'correct-horse-battery-staple';
    const sessionToken = crypto.randomBytes(32).toString('hex');
    user = await User.create({
      email,
      passwordHash: await hashPassword(password),
      tenantId,
      emailVerified: true
    });
    await Session.create({
      tokenHash: crypto.createHash('sha256').update(sessionToken).digest('hex'),
      userId: user._id,
      tenantId,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000)
    });

    const orderFields = {
      customerName: 'Integration Test',
      email,
      itemName: 'Test item',
      amountINR: 100,
      status: 'Processing',
      shippingAddress: 'Test address',
      trackingId: 'PENDING',
      carrier: 'Test carrier',
      position: 0
    };
    await Order.create({ ...orderFields, orderId: 'ORD-ATOMIC-1', tenantId });
    await Order.create({ ...orderFields, orderId: 'ORD-OTHER-1', tenantId: otherTenantId });

    server = app.listen(0);
    await once(server, 'listening');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const cookie = `resolvai_session=${sessionToken}`;

    async function send(path, method, body, requestCookie = cookie) {
      return fetch(`${origin}${path}`, {
        method,
        headers: {
          Origin: origin,
          Cookie: requestCookie,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body)
      });
    }

    const operation = {
      updates: { status: 'Refunded' },
      transaction: {
        txId: 'TXN-ATOMIC-1',
        orderId: 'ORD-ATOMIC-1',
        amountINR: 100,
        type: 'REFUND_AUTONOMOUS',
        timestamp: new Date().toISOString(),
        status: 'SUCCESS'
      }
    };
    const committed = await send('/api/operations', 'POST', { ...operation, orderId: 'ORD-ATOMIC-1' });
    assert.equal(committed.status, 201);
    assert.equal((await Order.findOne({ tenantId, orderId: 'ORD-ATOMIC-1' })).status, 'Refunded');
    assert.equal(await AuditTransaction.countDocuments({ tenantId, txId: 'TXN-ATOMIC-1' }), 1);

    const rolledBack = await send('/api/operations', 'POST', {
      ...operation,
      orderId: 'ORD-MISSING',
      transaction: { ...operation.transaction, txId: 'TXN-ROLLBACK-1' }
    });
    assert.equal(rolledBack.status, 404);
    assert.equal(await AuditTransaction.countDocuments({ tenantId, txId: 'TXN-ROLLBACK-1' }), 0);

    const reset = await send('/api/reset', 'POST', {});
    assert.equal(reset.status, 200);
    assert.equal(await Order.countDocuments({ tenantId }), 4);
    assert.equal(await AuditTransaction.countDocuments({ tenantId }), 2);
    assert.equal(await Order.countDocuments({ tenantId: otherTenantId }), 1);

    const resetToken = crypto.randomBytes(32).toString('hex');
    await User.updateOne({ _id: user._id }, {
      $set: {
        resetTokenHash: crypto.createHash('sha256').update(resetToken).digest('hex'),
        resetExpiresAt: new Date(Date.now() + 60 * 60 * 1000)
      }
    });
    const passwordReset = await send('/api/auth/reset-password', 'POST', {
      token: resetToken,
      password: 'a-new-correct-horse-password'
    }, '');
    assert.equal(passwordReset.status, 200);
    assert.equal(await Session.countDocuments({ userId: user._id }), 0);

    const login = await send('/api/auth/login', 'POST', {
      email,
      password: 'a-new-correct-horse-password'
    }, '');
    assert.equal(login.status, 200);
    const newCookie = login.headers.get('set-cookie').split(';', 1)[0];
    const deletion = await send('/api/auth/account', 'DELETE', { password: 'a-new-correct-horse-password' }, newCookie);
    assert.equal(deletion.status, 200);
    assert.equal(await User.countDocuments({ _id: user._id }), 0);
    assert.equal(await Order.countDocuments({ tenantId }), 0);
    assert.equal(await AuditTransaction.countDocuments({ tenantId }), 0);
    assert.equal(await Order.countDocuments({ tenantId: otherTenantId }), 1);
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  }
});
