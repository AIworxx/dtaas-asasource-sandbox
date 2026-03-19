'use strict';

/**
 * Claude (Anthropic) OAuth provider.
 * Handles authorization URL, code exchange, token refresh, and Bearer validation.
 * Tokens persisted via token-store so sessions survive restarts.
 */

const https = require('https');
const crypto = require('crypto');
const tokenStore = require('./token-store');

const PROVIDER = 'claude';
const AUTH_URL = 'https://claude.ai/oauth/authorize';
const TOKEN_URL = 'https://claude.ai/oauth/token';

function buildAuthUrl(state) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: process.env.ANTHROPIC_CLIENT_ID,
    redirect_uri: process.env.CLAUDE_REDIRECT_URI || 'http://localhost:18789/oauth/claude/callback',
    scope: 'read write tools',
    state: state || crypto.randomBytes(16).toString('hex'),
  });
  return `${AUTH_URL}?${params.toString()}`;
}

function postJSON(url, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const parsed = new URL(url);
    const req = https.request({
      hostname: parsed.hostname,
      path: parsed.pathname,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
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
  const response = await postJSON(TOKEN_URL, {
    grant_type: 'authorization_code',
    code,
    client_id: process.env.ANTHROPIC_CLIENT_ID,
    client_secret: process.env.ANTHROPIC_CLIENT_SECRET,
    redirect_uri: process.env.CLAUDE_REDIRECT_URI || 'http://localhost:18789/oauth/claude/callback',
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
  const response = await postJSON(TOKEN_URL, {
    grant_type: 'refresh_token',
    refresh_token: existing.refreshToken,
    client_id: process.env.ANTHROPIC_CLIENT_ID,
    client_secret: process.env.ANTHROPIC_CLIENT_SECRET,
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
  if (!refreshed) throw new Error('Claude session expired — re-auth via /oauth/claude/start');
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
