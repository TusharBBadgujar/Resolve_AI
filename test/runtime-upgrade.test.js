"use strict";

const test = require('node:test');
const assert = require('node:assert/strict');
const { app, tenantFilter, hashPassword, verifyPassword, isTransactionUnavailable } = require('../server');
const { once } = require('node:events');

test('dotenv loads environment configuration', () => {
  const dotenv = require('dotenv');
  const result = dotenv.config();
  assert.equal(typeof result, 'object');
});

test('express creates an application', () => {
  const express = require('express');
  const app = express();
  assert.equal(typeof app, 'function');
  assert.equal(typeof app.listen, 'function');
});

test('mongoose exposes model and connection APIs', () => {
  const mongoose = require('mongoose');
  assert.equal(typeof mongoose.model, 'function');
  assert.equal(typeof mongoose.connect, 'function');
  assert.equal(typeof mongoose.Schema, 'function');
});

test('workspace filters always use the authenticated tenant ID', () => {
  const tenantId = 'trusted-tenant';
  assert.deepEqual(tenantFilter(tenantId, { orderId: 'ORD-1', tenantId: 'untrusted-tenant' }), {
    orderId: 'ORD-1',
    tenantId
  });
});

test('standalone MongoDB transaction errors are detected for a clear API response', () => {
  assert.equal(isTransactionUnavailable({
    code: 20,
    message: 'Transaction numbers are only allowed on a replica set member or mongos'
  }), true);
  assert.equal(isTransactionUnavailable({ code: 20, message: 'A different database error' }), false);
  assert.equal(isTransactionUnavailable({ code: 11000, message: 'duplicate key' }), false);
});

test('password hashes are salted and verify only the matching password', async () => {
  const firstHash = await hashPassword('correct horse battery staple');
  const secondHash = await hashPassword('correct horse battery staple');
  assert.notEqual(firstHash, secondHash);
  assert.equal(await verifyPassword('correct horse battery staple', firstHash), true);
  assert.equal(await verifyPassword('incorrect password', firstHash), false);
});

test('workspace data API rejects unauthenticated requests', async () => {
  const server = app.listen(0);
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/state`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'Please sign in to continue.' });
  } finally {
    server.close();
  }
});

test('authentication endpoints reject a foreign request origin', async () => {
  const server = app.listen(0);
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
      method: 'POST',
      headers: {
        Origin: 'https://attacker.example',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email: 'person@example.com', password: 'not-a-real-password' })
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'This request origin is not allowed.' });
  } finally {
    server.close();
  }
});

test('unknown pages return the custom not-found page', async () => {
  const server = app.listen(0);
  await once(server, 'listening');
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/route-that-does-not-exist`);
    assert.equal(response.status, 404);
    assert.match(await response.text(), /We couldn't find that page/);
  } finally {
    server.close();
  }
});

test('static hosting serves frontend assets without exposing server source', async () => {
  const server = app.listen(0);
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const sourceResponse = await fetch(`${baseUrl}/server.js`);
    assert.equal(sourceResponse.status, 404);
    assert.match(await sourceResponse.text(), /We couldn't find that page/);

    const appScriptResponse = await fetch(`${baseUrl}/js/auth.js`);
    assert.equal(appScriptResponse.status, 200);
    const csp = appScriptResponse.headers.get('content-security-policy');
    assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/i);

    const sectionResponse = await fetch(`${baseUrl}/Demo_Data_%26_Guardrails/section.js`);
    assert.equal(sectionResponse.status, 200);
  } finally {
    server.close();
  }
});
