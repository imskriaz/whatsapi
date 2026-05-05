const express = require('express');
const fs = require('fs');
const path = require('path');
const Auth = require('./auth');
const { getDbOrFail, jsonError } = require('../core/http');

const securityRouter = express.Router();

function getVapidPublicKey() {
  const envKey = String(process.env.VAPID_PUBLIC_KEY || '').trim();
  if (envKey) return envKey;
  const fallbackPath = path.join(process.cwd(), 'data', 'system', 'vapid.json');
  if (!fs.existsSync(fallbackPath)) return '';
  try {
    const parsed = JSON.parse(fs.readFileSync(fallbackPath, 'utf8'));
    return String(parsed?.publicKey || '').trim();
  } catch {
    return '';
  }
}

securityRouter.get('/2fa/setup', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  let speakeasy;
  let QRCode;
  try {
    speakeasy = require('speakeasy');
    QRCode = require('qrcode');
  } catch {
    return res.json({ success: false, message: 'TOTP not available - run: npm install speakeasy qrcode' });
  }

  const user = db.prepare('SELECT id, username FROM users WHERE id = ? AND active = 1').get(req.authUser.id);
  if (!user) return jsonError(res, 403, 'Invalid user');

  const secret = speakeasy.generateSecret({ name: `WhatsApi (${user.username})`, length: 20 });
  try {
    const dataUrl = await QRCode.toDataURL(secret.otpauth_url);
    res.json({ success: true, data: { secret: secret.base32, qrCode: dataUrl } });
  } catch {
    jsonError(res, 500, 'QR generation failed');
  }
});

securityRouter.post('/2fa/verify-setup', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  let speakeasy;
  try {
    speakeasy = require('speakeasy');
  } catch {
    return res.json({ success: false, message: 'TOTP not available - run: npm install speakeasy qrcode' });
  }

  const { token, secret } = req.body || {};
  if (!token || !secret) return jsonError(res, 400, 'token and secret required');

  const valid = speakeasy.totp.verify({ secret, encoding: 'base32', token, window: 1 });
  if (!valid) return jsonError(res, 400, 'Invalid TOTP token');

  const user = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(req.authUser.id);
  if (!user) return jsonError(res, 403, 'Invalid user');

  try {
    db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE id = ?').run(secret, user.id);
    res.json({ success: true, message: '2FA enabled' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

securityRouter.post('/2fa/disable', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  let speakeasy;
  try {
    speakeasy = require('speakeasy');
  } catch {
    return res.json({ success: false, message: 'TOTP not available - run: npm install speakeasy qrcode' });
  }

  const token = String(req.body?.token || '');
  if (!token) return jsonError(res, 400, 'token required');

  const user = db.prepare('SELECT id, totp_secret FROM users WHERE id = ? AND active = 1').get(req.authUser.id);
  if (!user) return jsonError(res, 403, 'Invalid user');

  const valid = speakeasy.totp.verify({ secret: user.totp_secret, encoding: 'base32', token, window: 1 });
  if (!valid) return jsonError(res, 400, 'Invalid TOTP token');

  try {
    db.prepare('UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?').run(user.id);
    res.json({ success: true, message: '2FA disabled' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

securityRouter.get('/push/vapid-public-key', (_req, res) => {
  res.json({ success: true, data: { publicKey: getVapidPublicKey() } });
});

securityRouter.post('/push/subscribe', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { endpoint, keys } = req.body || {};
  if (!endpoint || !keys?.p256dh || !keys?.auth) {
    return res.json({ success: false, message: 'Invalid subscription' });
  }

  try {
    db.prepare('INSERT OR REPLACE INTO push_subscriptions (user_id, endpoint, p256dh, auth) VALUES (?, ?, ?, ?)')
      .run(req.authUser.id, endpoint, keys.p256dh, keys.auth);
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

securityRouter.delete('/push/unsubscribe', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(req.authUser.id, req.body?.endpoint);
    res.json({ success: true });
  } catch (error) {
    res.json({ success: false, message: error.message });
  }
});

module.exports = securityRouter;
