'use strict';

/**
 * OpenClaw OAuth Token Store
 *
 * Persists OAuth tokens to disk, one AES-256-GCM encrypted JSON file per provider.
 * Survives process restarts — enables persistent OAuth sessions for all LLM providers.
 *
 * Env vars:
 *   OPENCLAW_TOKEN_DIR  — directory for token files (default: ~/.openclaw/tokens)
 *   OPENCLAW_TOKEN_KEY  — 64-char hex string (32 bytes) used as AES-256 key
 *   OPENCLAW_ENV        — 'development' disables encryption for easier testing
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOKEN_DIR = process.env.OPENCLAW_TOKEN_DIR
  || path.join(os.homedir(), '.openclaw', 'tokens');

const RAW_KEY = process.env.OPENCLAW_TOKEN_KEY || '';
const IS_DEV = process.env.OPENCLAW_ENV === 'development';

function getKey() {
  if (!RAW_KEY || RAW_KEY.length < 64) {
    if (IS_DEV) return null;
    throw new Error('OPENCLAW_TOKEN_KEY must be a 64-char hex string (32 bytes)');
  }
  return Buffer.from(RAW_KEY.slice(0, 64), 'hex');
}

function tokenPath(provider) {
  return path.join(TOKEN_DIR, `${provider}.tok`);
}

function ensureDir() {
  fs.mkdirSync(TOKEN_DIR, { recursive: true, mode: 0o700 });
}

function encrypt(plaintext) {
  const key = getKey();
  if (!key) return plaintext; // dev mode: no encryption
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64');
}

function decrypt(ciphertext) {
  const key = getKey();
  if (!key) return ciphertext; // dev mode: no encryption
  const buf = Buffer.from(ciphertext, 'base64');
  const iv = buf.slice(0, 12);
  const tag = buf.slice(12, 28);
  const data = buf.slice(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return decipher.update(data) + decipher.final('utf8');
}

/**
 * Save an OAuth token record for a provider.
 * @param {string} provider - e.g. 'claude', 'openai', 'gemini'
 * @param {object} record - { accessToken, refreshToken, expiresAt, agentId }
 */
function saveToken(provider, record) {
  ensureDir();
  const payload = JSON.stringify({ ...record, provider, savedAt: Date.now() });
  const stored = encrypt(payload);
  const file = tokenPath(provider);
  fs.writeFileSync(file, stored, { mode: 0o600 });
}

/**
 * Load a token record for a provider.
 * @returns {object|null} record with provider field added, or null if not found
 */
function loadToken(provider) {
  const file = tokenPath(provider);
  if (!fs.existsSync(file)) return null;
  try {
    const stored = fs.readFileSync(file, 'utf8');
    const plain = decrypt(stored.trim());
    return JSON.parse(plain);
  } catch {
    return null;
  }
}

/**
 * Check if a stored token is still valid (not expired).
 * Uses a 5-minute refresh window.
 */
function isTokenValid(provider) {
  const record = loadToken(provider);
  if (!record) return false;
  if (!record.expiresAt) return true; // no expiry set — assume valid
  return record.expiresAt > Date.now() + 5 * 60 * 1000;
}

/**
 * Delete the token file for a provider.
 */
function deleteToken(provider) {
  const file = tokenPath(provider);
  if (fs.existsSync(file)) {
    fs.unlinkSync(file);
  }
}

/**
 * Load all stored token records.
 * @returns {object} map of provider → record
 */
function loadAllTokens() {
  ensureDir();
  const result = {};
  const files = fs.readdirSync(TOKEN_DIR).filter((f) => f.endsWith('.tok'));
  for (const file of files) {
    const provider = path.basename(file, '.tok');
    const record = loadToken(provider);
    if (record) result[provider] = record;
  }
  return result;
}

module.exports = { saveToken, loadToken, isTokenValid, deleteToken, loadAllTokens };
