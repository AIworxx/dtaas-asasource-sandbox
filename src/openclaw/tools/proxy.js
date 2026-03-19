'use strict';

/**
 * OpenClaw Tools Proxy — Auth Middleware
 *
 * Validates incoming requests against two auth methods:
 *   1. x-api-key header  — matches OPENCLAW_API_KEY env var
 *   2. Authorization: Bearer <token> — validated against token store (OAuth)
 *
 * On success: attaches req.agent = { authMethod, agentId, provider }
 * On failure: responds 401 { error: 'Unauthorized' }
 */

const tokenStore = require('../oauth/token-store');

/**
 * Express-style auth middleware.
 */
function authMiddleware(req, res, next) {
  // --- Method 1: x-api-key ---
  const apiKeyHeader = req.headers['x-api-key'];
  if (apiKeyHeader) {
    const expected = process.env.OPENCLAW_API_KEY || '';
    if (expected && apiKeyHeader === expected) {
      req.agent = { authMethod: 'apikey', agentId: null, provider: 'apikey' };
      return next();
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }

  // --- Method 2: Bearer token (OAuth) ---
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken) {
      const all = tokenStore.loadAllTokens();
      for (const [provider, record] of Object.entries(all)) {
        if (record.accessToken === bearerToken) {
          if (record.expiresAt && record.expiresAt < Date.now()) {
            return res.status(401).json({ error: 'Unauthorized', reason: 'token_expired' });
          }
          req.agent = {
            authMethod: 'oauth',
            agentId: record.agentId,
            provider,
          };
          return next();
        }
      }
    }
    return res.status(401).json({ error: 'Unauthorized' });
  }

  res.status(401).json({ error: 'Unauthorized' });
}

module.exports = { authMiddleware };
