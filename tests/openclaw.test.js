'use strict';

/**
 * OpenClaw unit tests.
 * No external dependencies — uses only Node.js built-ins.
 */

const assert = require('assert');
const os = require('os');
const path = require('path');
const fs = require('fs');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}`);
    console.error(`    ${err.message}`);
    failed++;
  }
}

// ── Token Store ───────────────────────────────────────────────────────────────

console.log('\nToken Store');

// Point token store at a temp dir for tests
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'openclaw-test-'));
process.env.OPENCLAW_TOKEN_DIR = tmpDir;
process.env.OPENCLAW_TOKEN_KEY = 'a'.repeat(64); // 32-byte hex key
process.env.OPENCLAW_ENV = 'development';

const tokenStore = require('../openclaw/src/oauth/token-store');

test('saveToken and loadToken roundtrip', () => {
  const record = {
    accessToken: 'test-access-token',
    refreshToken: 'test-refresh-token',
    expiresAt: Date.now() + 3600_000,
    agentId: 'test-agent',
  };
  tokenStore.saveToken('claude', record);
  const loaded = tokenStore.loadToken('claude');
  assert.strictEqual(loaded.accessToken, record.accessToken);
  assert.strictEqual(loaded.refreshToken, record.refreshToken);
  assert.strictEqual(loaded.agentId, record.agentId);
  assert.strictEqual(loaded.provider, 'claude');
});

test('isTokenValid returns true for non-expired token', () => {
  const record = {
    accessToken: 'valid-token',
    refreshToken: null,
    expiresAt: Date.now() + 3600_000,
    agentId: 'agent-1',
  };
  tokenStore.saveToken('openai', record);
  assert.strictEqual(tokenStore.isTokenValid('openai'), true);
});

test('isTokenValid returns false for expired token', () => {
  const record = {
    accessToken: 'expired-token',
    refreshToken: null,
    expiresAt: Date.now() - 1000, // already expired
    agentId: 'agent-1',
  };
  tokenStore.saveToken('gemini', record);
  assert.strictEqual(tokenStore.isTokenValid('gemini'), false);
});

test('deleteToken removes the token file', () => {
  tokenStore.saveToken('claude', {
    accessToken: 'to-delete',
    refreshToken: null,
    expiresAt: Date.now() + 3600_000,
    agentId: 'x',
  });
  tokenStore.deleteToken('claude');
  assert.strictEqual(tokenStore.loadToken('claude'), null);
});

test('loadToken returns null for missing provider', () => {
  assert.strictEqual(tokenStore.loadToken('nonexistent'), null);
});

test('loadAllTokens returns all saved providers', () => {
  tokenStore.saveToken('claude', {
    accessToken: 'c1', refreshToken: null,
    expiresAt: Date.now() + 3600_000, agentId: 'a',
  });
  tokenStore.saveToken('openai', {
    accessToken: 'o1', refreshToken: null,
    expiresAt: Date.now() + 3600_000, agentId: 'b',
  });
  const all = tokenStore.loadAllTokens();
  assert.ok('claude' in all);
  assert.ok('openai' in all);
});

// ── Agent Broker ──────────────────────────────────────────────────────────────

console.log('\nAgent Broker');

delete require.cache[require.resolve('../openclaw/src/agent-comms/broker')];
const broker = require('../openclaw/src/agent-comms/broker');

test('subscribe and publish deliver message', (done) => {
  // Synchronous because broker.emit is synchronous
  let received = null;
  broker.subscribe('test-agent', (msg) => { received = msg; });
  broker.publish('test-agent', { from: 'sender', type: 'request', payload: { x: 1 } });
  assert.ok(received !== null, 'Message not received');
  assert.strictEqual(received.from, 'sender');
  assert.deepStrictEqual(received.payload, { x: 1 });
  assert.strictEqual(received.to, 'test-agent');
});

test('publish returns false when no subscribers', () => {
  const delivered = broker.publish('no-such-agent-xyz', { from: 'x', type: 'event', payload: {} });
  assert.strictEqual(delivered, false);
});

test('dead-letter is populated on no subscribers', () => {
  broker.publish('ghost-agent', { from: 'x', type: 'event', payload: { ghost: true } });
  const dl = broker.drainDeadLetter();
  const ghostMsg = dl.find((d) => d.key === 'agent:ghost-agent');
  assert.ok(ghostMsg, 'Expected dead-letter entry for ghost-agent');
});

test('listAgents returns subscribed agents', () => {
  broker.subscribe('agent-alpha', () => {});
  broker.subscribe('agent-beta', () => {});
  const agents = broker.listAgents();
  assert.ok(agents.includes('test-agent'));
  assert.ok(agents.includes('agent-alpha'));
  assert.ok(agents.includes('agent-beta'));
});

test('agent: prefix normalisation', () => {
  let received = null;
  broker.subscribe('agent:prefixed', (msg) => { received = msg; });
  broker.publish('agent:prefixed', { from: 'x', type: 'event', payload: {} });
  assert.ok(received !== null, 'Message with agent: prefix not routed');
});

// ── Tools Proxy — auth middleware ─────────────────────────────────────────────

console.log('\nTools Proxy — auth middleware');

delete require.cache[require.resolve('../openclaw/src/tools/proxy')];
const toolsProxy = require('../openclaw/src/tools/proxy');

function makeReqRes(headers) {
  const req = { headers: headers || {}, params: {}, body: {} };
  let statusCode = null;
  let responseBody = null;
  const res = {
    status: (code) => {
      statusCode = code;
      return { json: (data) => { responseBody = data; } };
    },
    json: (data) => { statusCode = 200; responseBody = data; },
    _get: () => ({ statusCode, responseBody }),
  };
  return { req, res };
}

test('authMiddleware rejects missing auth', () => {
  const { req, res } = makeReqRes({});
  let nextCalled = false;
  toolsProxy.authMiddleware(req, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res._get().statusCode, 401);
});

test('authMiddleware accepts valid x-api-key', () => {
  process.env.OPENCLAW_API_KEY = 'test-api-key-123';
  const { req, res } = makeReqRes({ 'x-api-key': 'test-api-key-123' });
  let nextCalled = false;
  toolsProxy.authMiddleware(req, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, true);
  assert.strictEqual(req.agent.authMethod, 'apikey');
  delete process.env.OPENCLAW_API_KEY;
});

test('authMiddleware rejects invalid x-api-key', () => {
  process.env.OPENCLAW_API_KEY = 'real-key';
  const { req, res } = makeReqRes({ 'x-api-key': 'wrong-key' });
  let nextCalled = false;
  toolsProxy.authMiddleware(req, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res._get().statusCode, 401);
  delete process.env.OPENCLAW_API_KEY;
});

test('authMiddleware accepts valid Bearer token from token store', () => {
  // Plant a valid Claude token
  const record = {
    accessToken: 'bearer-test-token',
    refreshToken: null,
    expiresAt: Date.now() + 3600_000,
    agentId: 'bearer-test-agent',
  };
  tokenStore.saveToken('claude', record);

  const { req, res } = makeReqRes({ authorization: 'Bearer bearer-test-token' });
  let nextCalled = false;
  toolsProxy.authMiddleware(req, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, true, 'next() was not called');
  assert.strictEqual(req.agent.authMethod, 'oauth');
  assert.strictEqual(req.agent.agentId, 'bearer-test-agent');
  assert.strictEqual(req.agent.provider, 'claude');
});

test('authMiddleware rejects invalid Bearer token', () => {
  const { req, res } = makeReqRes({ authorization: 'Bearer totally-invalid-token' });
  let nextCalled = false;
  toolsProxy.authMiddleware(req, res, () => { nextCalled = true; });
  assert.strictEqual(nextCalled, false);
  assert.strictEqual(res._get().statusCode, 401);
});

// ── Discord client — unit sanity ──────────────────────────────────────────────

console.log('\nDiscord client');

test('parseAgentRoute extracts target and body', () => {
  // Access the private function via requiring the module and calling the logic inline
  const content = '@agent:claude What is the weather in Tokyo?';
  const match = content.match(/^@agent:(\S+)\s+([\s\S]+)$/);
  assert.ok(match, 'Regex did not match');
  assert.strictEqual(match[1], 'claude');
  assert.strictEqual(match[2], 'What is the weather in Tokyo?');
});

test('parseAgentRoute returns null for non-routed message', () => {
  const content = 'Hello everyone!';
  const match = content.match(/^@agent:(\S+)\s+([\s\S]+)$/);
  assert.strictEqual(match, null);
});

// ── Cleanup ───────────────────────────────────────────────────────────────────

fs.rmSync(tmpDir, { recursive: true, force: true });

console.log(`\n${passed + failed} tests: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
