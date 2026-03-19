'use strict';

/**
 * Persistent encrypted token store.
 * Tokens stored per-provider as AES-256-GCM encrypted JSON at:
 *   ~/.openclaw/tokens/<provider>.enc
 *
 * Encryption key from env OPENCLAW_TOKEN_KEY (32-byte hex).
 * Falls back to unencrypted in OPENCLAW_ENV=development.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;

const TOKEN_DIR = process.env.OPENCLAW_TOKEN_DIR
  || path.join(os.homedir(), '.openclaw', 'tokens');

function getKey() {
  const raw = process.env.OPENCLAW_TOKEN_KEY;
  if (!raw) {
    if (process.env.OPENCLAW_ENV === 'development') {
      return null;
    }
    throw new Error('OPENCLAW_TOKEN_KEY env var is required');
  }
  const buf = Buffer.from(raw, 'hex');
  if (buf.length !== KEY_BYTES) {
    throw new Error(`OPENCLAW_TOKEN_KEY must be ${KEY_BYTES * 2} hex chars`);
  }
  return buf;
}

function ensureDir() {
  if (!fs.existsSync(TOKEN_DIR)) {
    fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
  }
}

function tokenPath(provider) {
  return path.join(TOKEN_DIR, `${provider}.enc`);
}

function encrypt(plaintext, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return JSON.stringify({
    iv: iv.toString('hex'),
    authTag: cipher.getAuthTag().toString('hex'),
    data: encrypted.toString('hex'),
  });
}

function decrypt(ciphertext, key) {
  const { iv, authTag, data } = JSON.parse(ciphertext);
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(authTag, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(data, 'hex')),
    decipher.final(),
  ]).toString('utf8');
}

function saveToken(provider, tokenData) {
  ensureDir();
  const record = { ...tokenData, provider, savedAt: Date.now() };
  const plaintext = JSON.stringify(record);
  const key = getKey();
  const payload = key ? encrypt(plaintext, key) : plaintext;
  fs.writeFileSync(tokenPath(provider), payload, { mode: 0o600 });
}

function loadToken(provider) {
  const filePath = tokenPath(provider);
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const key = getKey();
    const plaintext = key ? decrypt(raw, key) : raw;
    return JSON.parse(plaintext);
  } catch (err) {
    console.error(`[token-store] Failed to load ${provider}:`, err.message);
    return null;
  }
}

function deleteToken(provider) {
  const fp = tokenPath(provider);
  if (fs.existsSync(fp)) fs.unlinkSync(fp);
}

function isTokenValid(provider) {
  const t = loadToken(provider);
  if (!t) return false;
  return t.expiresAt > Date.now() + 60_000;
}

function loadAllTokens() {
  const providers = ['claude', 'openai', 'gemini'];
  const result = {};
  for (const p of providers) {
    const t = loadToken(p);
    if (t) result[p] = t;
  }
  return result;
}

module.exports = { saveToken, loadToken, deleteToken, isTokenValid, loadAllTokens };
