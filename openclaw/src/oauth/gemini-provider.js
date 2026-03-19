'use strict';

/**
 * Google / Gemini OAuth provider.
 * Standard Authorization Code flow with access_type=offline for refresh tokens.
 * Tokens persisted and auto-refreshed.
 */

const https = require('https');
const crypto = require('crypto');
const tokenStore = require('./token-store');

const PROVIDER = 'gemini';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

function buildAuthUrl(state) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: process.env.GEMINI_REDIRECT_URI || 'http://localhost:18789/oauth/gemini/callback',
    scope: 'https://www.googleapis.com/auth/generative-language openid email',
    state: state || crypto.randomBytes(16).toString('hex'),
    access_type: 'offline',  // Required for refresh_token
    prompt: 'consent',       // Ensures refresh_token is always issued
  });
  return `${AUTH_URL}?${params.toString()}`;
}

function postForm(url, body) {
  return new Promise((resolve, reject) => {
    const payload = new URLSearchParams(body).toString();
    const parsed = new URL(url);
    const req = https.request({
      hostname: parsed.hostname,
      path: parsed.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(payload) },
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (res.statusCode >= 400) reject(new Error(`${res.statusCode}: ${JSON.stringify(parsed)}`));
          else resolve(parsed);
        } catch { reject(new Error(`Non-JSON response: ${data}`)); }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function exchangeCode(code, agentId = 'default') {
  const response = await postForm(TOKEN_URL, {
    grant_type: 'authorization_code',
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: process.env.GEMINI_REDIRECT_URI || 'http://localhost:18789/oauth/gemini/callback',
  });
  const record = {
    accessToken: response.access_token,
    refreshToken: response.refresh_token || null,
    expiresAt: Date.now() + (response.expires_in || 3600) * 1000,
    agentId,
  };
  tokenStore.saveToken(PROVIDER, record);
  return record;
}

async function refreshToken() {
  const existing = tokenStore.loadToken(PROVIDER);
  if (!existing?.refreshToken) {
    console.warn('[gemini-oauth] No refresh token — full re-auth required (use access_type=offline)');
    return null;
  }
  const response = await postForm(TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
  });
  const record = {
    ...existing,
    accessToken: response.access_token,
    // Google does not re-issue refresh tokens; keep original
    expiresAt: Date.now() + (response.expires_in || 3600) * 1000,
  };
  tokenStore.saveToken(PROVIDER, record);
  return record;
}

async function getAccessToken() {
  if (tokenStore.isTokenValid(PROVIDER)) return tokenStore.loadToken(PROVIDER).accessToken;
  const refreshed = await refreshToken();
  if (!refreshed) throw new Error('Gemini session expired — re-auth via /oauth/gemini/start');
  return refreshed.accessToken;
}

function validateBearerToken(bearerToken) {
  const stored = tokenStore.loadToken(PROVIDER);
  if (!stored) return null;
  if (stored.accessToken !== bearerToken) return null;
  if (stored.expiresAt <= Date.now()) return null;
  return stored;
}

module.exports = { buildAuthUrl, exchangeCode, refreshToken, getAccessToken, validateBearerToken };
