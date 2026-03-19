'use strict';

/**
 * OpenClaw Tools Proxy.
 *
 * FIX APPLIED: Auth middleware now accepts Bearer tokens (OAuth) in addition
 * to x-api-key. OAuth Bearer tokens are validated against the token store;
 * agent identity attached to req.agent before tools are invoked.
 *
 * Auth priority:
 *   1. Authorization: Bearer <token>  → validate against all providers
 *   2. x-api-key: <key>              → validate against OPENCLAW_API_KEY (legacy)
 */

const tokenStore = require('../oauth/token-store');
const claudeProvider = require('../oauth/claude-provider');
const openaiProvider = require('../oauth/openai-provider');
const geminiProvider = require('../oauth/gemini-provider');

const PROVIDERS = [
  { name: 'claude', provider: claudeProvider },
  { name: 'openai', provider: openaiProvider },
  { name: 'gemini', provider: geminiProvider },
];

const ENABLED_TOOLS = (process.env.OPENCLAW_ENABLED_TOOLS || 'ping,echo,status').split(',');

function resolveBearerToken(bearerToken) {
  for (const { name, provider } of PROVIDERS) {
    const record = provider.validateBearerToken(bearerToken);
    if (record) return { agentId: record.agentId, provider: name, tokenRecord: record };
  }
  return null;
}

function authMiddleware(req, res, next) {
  const authHeader = req.headers['authorization'] || '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const identity = resolveBearerToken(token);
    if (!identity) return res.status(401).json({ error: 'Invalid or expired Bearer token' });
    req.agent = { ...identity, authMethod: 'oauth' };
    return next();
  }

  const apiKey = req.headers['x-api-key'];
  if (apiKey) {
    const validKey = process.env.OPENCLAW_API_KEY;
    if (!validKey || apiKey !== validKey) return res.status(401).json({ error: 'Invalid API key' });
    req.agent = { agentId: 'api-key-agent', provider: 'apikey', authMethod: 'apikey' };
    return next();
  }

  return res.status(401).json({ error: 'Authentication required (Bearer token or x-api-key)' });
}

const TOOL_HANDLERS = {
  ping: async (_args, agent) => ({ ok: true, agentId: agent.agentId, provider: agent.provider, ts: new Date().toISOString() }),
  echo: async (args, agent) => ({ echo: args.message, agentId: agent.agentId }),
  status: async (_args, agent) => ({
    server: 'openclaw',
    uptime: process.uptime(),
    agentId: agent.agentId,
    provider: agent.provider,
    enabledTools: ENABLED_TOOLS,
  }),
};

async function executeTool(req, res) {
  const { toolName, agent } = req;
  const args = req.body?.args || {};
  if (!ENABLED_TOOLS.includes(toolName)) {
    return res.status(403).json({ error: `Tool '${toolName}' not enabled` });
  }
  const handler = TOOL_HANDLERS[toolName];
  if (!handler) return res.status(501).json({ error: `Tool '${toolName}' not implemented` });
  try {
    const result = await handler(args, agent);
    res.json({ ok: true, tool: toolName, result });
  } catch (err) {
    console.error(`[tools] ${toolName} error:`, err);
    res.status(500).json({ error: err.message });
  }
}

function register(router) {
  router.get('/tools', authMiddleware, (req, res) => {
    res.json({ tools: ENABLED_TOOLS, agent: req.agent.agentId });
  });
  router.post('/tools/:tool', authMiddleware, (req, res) => {
    req.toolName = req.params.tool;
    executeTool(req, res);
  });
}

module.exports = { register, authMiddleware, resolveBearerToken, ENABLED_TOOLS };
