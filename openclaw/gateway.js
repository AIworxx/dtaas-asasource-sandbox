'use strict';

/**
 * OpenClaw Gateway — Entry point (referenced by LaunchAgent plist)
 *
 * Starts the HTTP gateway with:
 *   - OAuth flow endpoints (Claude, OpenAI, Gemini)
 *   - Persistent token store (loaded from disk on startup)
 *   - Tools proxy (Bearer + API key auth)
 *   - Discord bot (two-way comms, fixed intents)
 *   - Agent ↔ Agent message broker (routing key convention enforced)
 */

const http = require('http');
const crypto = require('crypto');
const tokenStore = require('./src/oauth/token-store');
const toolsProxy = require('./src/tools/proxy');
const discordClient = require('./src/discord/client');
const broker = require('./src/agent-comms/broker');
const claudeProvider = require('./src/oauth/claude-provider');
const openaiProvider = require('./src/oauth/openai-provider');
const geminiProvider = require('./src/oauth/gemini-provider');

const PORT = parseInt(process.env.OPENCLAW_PORT || '18789', 10);
const HOST = process.env.OPENCLAW_HOST || '127.0.0.1';

// ── Minimal router ────────────────────────────────────────────────────────────

function parseBody(req) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch { resolve({}); } });
  });
}

function json(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) });
  res.end(payload);
}

const routes = new Map();

function route(method, path, handler) {
  routes.set(`${method} ${path}`, handler);
}

// Ephemeral PKCE verifier store (short-lived, in-memory is fine)
const pkceStore = new Map();

// ── OAuth routes ──────────────────────────────────────────────────────────────

route('GET', '/oauth/claude/start', (_req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  const url = claudeProvider.buildAuthUrl(state);
  json(res, 200, { url, state });
});

route('GET', '/oauth/claude/callback', async (req, res) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const code = params.get('code');
  if (!code) return json(res, 400, { error: 'Missing code' });
  try {
    const record = await claudeProvider.exchangeCode(code);
    json(res, 200, { ok: true, provider: 'claude', agentId: record.agentId });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

route('GET', '/oauth/openai/start', (_req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  const { url, pkceVerifier } = openaiProvider.buildAuthUrl(state);
  pkceStore.set(state, pkceVerifier);
  setTimeout(() => pkceStore.delete(state), 600_000);
  json(res, 200, { url, state });
});

route('GET', '/oauth/openai/callback', async (req, res) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const code = params.get('code');
  const state = params.get('state');
  if (!code) return json(res, 400, { error: 'Missing code' });
  const pkceVerifier = pkceStore.get(state);
  if (!pkceVerifier) return json(res, 400, { error: 'Unknown or expired state' });
  pkceStore.delete(state);
  try {
    const record = await openaiProvider.exchangeCode(code, pkceVerifier);
    json(res, 200, { ok: true, provider: 'openai', agentId: record.agentId });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

route('GET', '/oauth/gemini/start', (_req, res) => {
  const state = crypto.randomBytes(16).toString('hex');
  const url = geminiProvider.buildAuthUrl(state);
  json(res, 200, { url, state });
});

route('GET', '/oauth/gemini/callback', async (req, res) => {
  const params = new URL(req.url, 'http://localhost').searchParams;
  const code = params.get('code');
  if (!code) return json(res, 400, { error: 'Missing code' });
  try {
    const record = await geminiProvider.exchangeCode(code);
    json(res, 200, { ok: true, provider: 'gemini', agentId: record.agentId });
  } catch (err) {
    json(res, 500, { error: err.message });
  }
});

// ── Tools routes ──────────────────────────────────────────────────────────────

route('GET', '/tools', (req, res) => {
  const fakeReq = { headers: req.headers, params: {}, body: {} };
  const fakeRes = {
    status: (code) => ({ json: (data) => json(res, code, data) }),
    json: (data) => json(res, 200, data),
  };
  toolsProxy.authMiddleware(fakeReq, fakeRes, () => {
    json(res, 200, { tools: toolsProxy.ENABLED_TOOLS, agent: fakeReq.agent.agentId });
  });
});

route('POST', '/tools', async (req, res) => {
  const body = await parseBody(req);
  const fakeReq = { headers: req.headers, params: { tool: body.tool }, body, toolName: body.tool, agent: null };
  const fakeRes = {
    status: (code) => ({ json: (data) => json(res, code, data) }),
    json: (data) => json(res, 200, data),
  };
  toolsProxy.authMiddleware(fakeReq, fakeRes, () => {
    if (!fakeReq.agent) return json(res, 401, { error: 'Unauthorized' });
    if (!toolsProxy.ENABLED_TOOLS.includes(body.tool)) {
      return json(res, 403, { error: `Tool '${body.tool}' not enabled` });
    }
    json(res, 200, { ok: true, tool: body.tool, agent: fakeReq.agent.agentId, note: 'tool delegated' });
  });
});

// ── Agent broker routes ───────────────────────────────────────────────────────

route('POST', '/agent/publish', async (req, res) => {
  const body = await parseBody(req);
  const { to, from, type, payload, id } = body;
  if (!to || !from) return json(res, 400, { error: 'to and from are required' });
  const delivered = broker.publish(to, { from, type: type || 'request', payload, id });
  json(res, 200, { ok: true, delivered, to });
});

route('GET', '/agent/list', (_req, res) => {
  json(res, 200, { agents: broker.listAgents() });
});

// ── Health ────────────────────────────────────────────────────────────────────

route('GET', '/health', (_req, res) => {
  const tokens = tokenStore.loadAllTokens();
  json(res, 200, {
    ok: true,
    uptime: process.uptime(),
    agents: broker.listAgents(),
    oauthSessions: Object.keys(tokens),
    enabledTools: toolsProxy.ENABLED_TOOLS,
  });
});

// ── Startup ───────────────────────────────────────────────────────────────────

async function start() {
  // Wire Discord inbound → agent broker
  discordClient.onMessage((msg) => {
    if (msg.targetAgentId) {
      broker.publish(msg.targetAgentId, {
        from: `discord:${msg.authorId}`,
        type: 'event',
        payload: { body: msg.body, channelId: msg.channelId, username: msg.username },
      });
    }
  });

  if (process.env.DISCORD_BOT_TOKEN) {
    await discordClient.start().catch((err) =>
      console.error('[gateway] Discord start failed:', err.message));
  } else {
    console.warn('[gateway] DISCORD_BOT_TOKEN not set — Discord disabled');
  }

  const sessions = Object.keys(tokenStore.loadAllTokens());
  if (sessions.length > 0) {
    console.log('[gateway] Restored OAuth sessions:', sessions.join(', '));
  }

  const server = http.createServer((req, res) => {
    const key = `${req.method} ${req.url.split('?')[0]}`;
    const handler = routes.get(key);
    if (handler) return handler(req, res);
    json(res, 404, { error: 'Not found' });
  });

  server.listen(PORT, HOST, () => {
    console.log(`[gateway] OpenClaw listening on ${HOST}:${PORT}`);
  });

  process.on('SIGTERM', async () => {
    console.log('[gateway] Shutting down...');
    await discordClient.stop();
    server.close(() => process.exit(0));
  });
}

start().catch((err) => {
  console.error('[gateway] Fatal error:', err);
  process.exit(1);
});
