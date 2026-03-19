'use strict';

/**
 * OpenAI OAuth provider.
 * Uses Authorization Code + PKCE flow.
 * Tokens persisted and auto-refreshed.
 */

const https = require('https');
const crypto = require('crypto');
const tokenStore = require('./token-store');

const PROVIDER = 'openai';
const AUTH_URL = 'https://auth.openai.com/authorize';
const TOKEN_URL = 'https://auth.openai.com/oauth/token';

function base64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function generatePKCE() {
  const verifier = base64url(crypto.randomBytes(32));
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function buildAuthUrl(state) {
  const { verifier, challenge } = generatePKCE();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.OPENAI_CLIENT_ID,
    redirect_uri: process.env.OPENAI_REDIRECT_URI || 'http://localhost:18789/oauth/openai/callback',
    scope: 'openid profile model.request',
    state: state || crypto.randomBytes(16).toString('hex'),
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  return { url: `${AUTH_URL}?${params.toString()}`, pkceVerifier: verifier };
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

async function exchangeCode(code, pkceVerifier, agentId = 'default') {
  const response = await postForm(TOKEN_URL, {
    grant_type: 'authorization_code',
    code,
    client_id: process.env.OPENAI_CLIENT_ID,
    client_secret: process.env.OPENAI_CLIENT_SECRET,
    redirect_uri: process.env.OPENAI_REDIRECT_URI || 'http://localhost:18789/oauth/openai/callback',
    code_verifier: pkceVerifier,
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
  if (!existing?.refreshToken) return null;
  const response = await postForm(TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: process.env.OPENAI_CLIENT_ID,
    client_secret: process.env.OPENAI_CLIENT_SECRET,
  });
  const record = {
    ...existing,
    accessToken: response.access_token,
    refreshToken: response.refresh_token || existing.refreshToken,
    expiresAt: Date.now() + (response.expires_in || 3600) * 1000,
  };
  tokenStore.saveToken(PROVIDER, record);
  return record;
}

async function getAccessToken() {
  if (tokenStore.isTokenValid(PROVIDER)) return tokenStore.loadToken(PROVIDER).accessToken;
  const refreshed = await refreshToken();
  if (!refreshed) throw new Error('OpenAI session expired — re-auth via /oauth/openai/start');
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
