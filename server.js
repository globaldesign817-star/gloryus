'use strict';
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');

const DB_PATH = process.env.GLORYUS_DB || path.join(__dirname, 'gloryus.db');

let db;
function getDb() {
  if (db) return db;
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS vendors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      business TEXT NOT NULL,
      email TEXT NOT NULL,
      category TEXT,
      website TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS event_signups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      interest TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  return db;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_LEN = 2000;

function clean(v, max = MAX_LEN) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function insertContact({ name, email, message }) {
  const info = getDb()
    .prepare('INSERT INTO contacts (name, email, message) VALUES (?, ?, ?)')
    .run(name, email, message);
  return info.lastInsertRowid;
}

function insertVendor({ business, email, category, website }) {
  const info = getDb()
    .prepare('INSERT INTO vendors (business, email, category, website) VALUES (?, ?, ?, ?)')
    .run(business, email, category, website);
  return info.lastInsertRowid;
}

function insertEventSignup({ name, email, interest }) {
  const info = getDb()
    .prepare('INSERT INTO event_signups (name, email, interest) VALUES (?, ?, ?)')
    .run(name, email, interest);
  return info.lastInsertRowid;
}

function listAll() {
  return {
    contacts: getDb().prepare('SELECT * FROM contacts ORDER BY id DESC').all(),
    vendors: getDb().prepare('SELECT * FROM vendors ORDER BY id DESC').all(),
    eventSignups: getDb().prepare('SELECT * FROM event_signups ORDER BY id DESC').all(),
  };
}

function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.urlencoded({ extended: false }));
  app.use(express.json());

  // Admin protection: HTTP Basic against ADMIN_PASSWORD (default for local dev only).
  const adminPassword = process.env.ADMIN_PASSWORD || 'gloryus-admin';
  function requireAdmin(req, res, next) {
    const header = req.headers.authorization || '';
    const match = /^Basic (.+)$/.exec(header);
    if (match) {
      const decoded = Buffer.from(match[1], 'base64').toString('utf8');
      const password = decoded.split(':').slice(1).join(':');
      if (password === adminPassword) return next();
    }
    res.set('WWW-Authenticate', 'Basic realm="Gloryus Admin", charset="UTF-8"');
    res.status(401).type('text').send('Admin authentication required.');
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/contact', (req, res) => {
    const name = clean(req.body.name, 120);
    const email = clean(req.body.email, 200);
    const message = clean(req.body.message);
    const errors = [];
    if (!name) errors.push('name is required');
    if (!EMAIL_RE.test(email)) errors.push('a valid email is required');
    if (message.length < 10) errors.push('message must be at least 10 characters');
    if (errors.length) return res.status(400).json({ ok: false, errors });
    const id = insertContact({ name, email, message });
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/vendors', (req, res) => {
    const business = clean(req.body.business, 160);
    const email = clean(req.body.email, 200);
    const category = clean(req.body.category, 80) || 'other';
    const website = clean(req.body.website, 200);
    const errors = [];
    if (!business) errors.push('business name is required');
    if (!EMAIL_RE.test(email)) errors.push('a valid email is required');
    if (website && !/^https?:\/\//i.test(website)) errors.push('website must start with http:// or https://');
    if (errors.length) return res.status(400).json({ ok: false, errors });
    const id = insertVendor({ business, email, category, website });
    res.status(201).json({ ok: true, id });
  });

  app.post('/api/events/signups', (req, res) => {
    const name = clean(req.body.name, 120);
    const email = clean(req.body.email, 200);
    const interest = clean(req.body.interest, 80);
    const errors = [];
    if (!name) errors.push('name is required');
    if (!EMAIL_RE.test(email)) errors.push('a valid email is required');
    if (errors.length) return res.status(400).json({ ok: false, errors });
    const id = insertEventSignup({ name, email, interest });
    res.status(201).json({ ok: true, id });
  });

  app.use('/api/admin', requireAdmin);
  app.get('/api/admin/data', (req, res) => {
    res.json({ ok: true, ...listAll() });
  });

  // Protect the admin page itself so the browser prompts for credentials.
  app.get('/admin', requireAdmin, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
  });

  app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

  return app;
}

module.exports = { buildApp, getDb, DB_PATH };

if (require.main === module) {
  getDb();
  const app = buildApp();
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Gloryus running at http://localhost:${port}`);
    if (!process.env.ADMIN_PASSWORD) {
      console.log('Warning: using default admin password. Set ADMIN_PASSWORD in production.');
    }
  });
}
