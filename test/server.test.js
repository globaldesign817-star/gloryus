'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.GLORYUS_DB = path.join(os.tmpdir(), `gloryus-test-${Date.now()}-${process.pid}.db`);
const { buildApp, getDb } = require('../server');

let server;
let base;

before(async () => {
  // Prime the schema so admin listing also runs against real tables.
  getDb();
  server = buildApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise(res => server.close(res));
  try { fs.unlinkSync(process.env.GLORYUS_DB); } catch {}
});

function post(endpoint, body) {
  return fetch(`${base}${endpoint}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('health endpoint responds ok', async () => {
  const res = await fetch(`${base}/api/health`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
});

test('all public pages serve with status 200', async () => {
  for (const p of ['/', '/marketplace', '/events', '/contact']) {
    const res = await fetch(`${base}${p}`);
    assert.equal(res.status, 200, `page ${p}`);
    const html = await res.text();
    assert.match(html, /GLORYUS/);
  }
});

test('home page references the hero video', async () => {
  const res = await fetch(`${base}/`);
  assert.match(await res.text(), /hero\.mp4/);
});

test('contact POST stores a message and returns 201', async () => {
  const res = await post('/api/contact', {
    name: 'Ada Lovelace',
    email: 'ada@example.com',
    message: 'Interested in the analytics suite.',
  });
  assert.equal(res.status, 201);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.id > 0);
  assert.equal(getDb().prepare('SELECT COUNT(*) c FROM contacts').get().c, 1);
});

test('contact POST rejects missing/invalid fields with 400 and error list', async () => {
  const res = await post('/api/contact', { name: '', email: 'not-an-email', message: 'hi' });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.ok, false);
  assert.ok(Array.isArray(body.errors) && body.errors.length > 0);
});

test('vendor POST stores application, website scheme enforced', async () => {
  const good = await post('/api/vendors', {
    business: 'Nova Goods',
    email: 'sales@novagoods.example',
    category: 'retail',
    website: 'https://novagoods.example',
  });
  assert.equal(good.status, 201);

  const bad = await post('/api/vendors', {
    business: 'Bad Site Co',
    email: 'bad@novagoods.example',
    website: 'javascript:alert(1)',
  });
  assert.equal(bad.status, 400);
  assert.match(JSON.stringify(await bad.json()), /http/);
});

test('event signup POST stores signup', async () => {
  const res = await post('/api/events/signups', {
    name: 'Grace Hopper',
    email: 'grace@navy.mil',
    interest: 'speaking',
  });
  assert.equal(res.status, 201);
});

test('admin data requires authentication', async () => {
  const res = await fetch(`${base}/api/admin/data`);
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate') || '', /Basic/);
});

test('admin data allows the correct password and lists records', async () => {
  const auth = Buffer.from(`admin:${process.env.ADMIN_PASSWORD || 'gloryus-admin'}`).toString('base64');
  const res = await fetch(`${base}/api/admin/data`, { headers: { Authorization: `Basic ${auth}` } });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.ok(body.contacts.length >= 1);
  assert.ok(body.vendors.length >= 1);
  assert.ok(body.eventSignups.length >= 1);
});

test('admin page itself is protected', async () => {
  const res = await fetch(`${base}/admin`);
  assert.equal(res.status, 401);
});
