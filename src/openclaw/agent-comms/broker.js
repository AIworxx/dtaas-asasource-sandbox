'use strict';

/**
 * OpenClaw Agent Broker
 *
 * In-process pub/sub message bus for agent-to-agent communication.
 * Uses Discord as the external transport; this broker handles in-process routing.
 *
 * Key normalisation: bare agent IDs and 'agent:'-prefixed IDs are treated identically.
 * Dead-letter queue stores messages with no subscribers for diagnostics.
 */

/** @type {Map<string, Function[]>} */
const subscribers = new Map();

/** @type {Array<{key: string, message: object, ts: number}>} */
const deadLetter = [];

const MAX_DEAD_LETTER = 1000;

/**
 * Normalise a key: 'agent:foo' → 'agent:foo', 'foo' → 'agent:foo'
 */
function normalise(key) {
  return key.startsWith('agent:') ? key : `agent:${key}`;
}

/**
 * Subscribe an agent to receive messages.
 * @param {string} agentId
 * @param {Function} callback - called with enriched message object
 */
function subscribe(agentId, callback) {
  const key = normalise(agentId);
  if (!subscribers.has(key)) subscribers.set(key, []);
  subscribers.get(key).push(callback);
}

/**
 * Publish a message to an agent.
 * @param {string} agentId
 * @param {object} message - { from, type, payload, ... }
 * @returns {boolean} true if at least one subscriber received it
 */
function publish(agentId, message) {
  const key = normalise(agentId);
  const subs = subscribers.get(key);
  if (!subs || subs.length === 0) {
    if (deadLetter.length < MAX_DEAD_LETTER) {
      deadLetter.push({ key, message: { ...message, to: key }, ts: Date.now() });
    }
    return false;
  }
  const enriched = { ...message, to: key };
  for (const fn of subs) {
    try { fn(enriched); } catch { /* subscriber errors don't break the bus */ }
  }
  return true;
}

/**
 * Drain and return all dead-letter entries.
 * Clears the queue.
 */
function drainDeadLetter() {
  return deadLetter.splice(0, deadLetter.length);
}

/**
 * List all subscribed agent IDs (normalised keys).
 * @returns {string[]}
 */
function listAgents() {
  return Array.from(subscribers.keys());
}

module.exports = { subscribe, publish, drainDeadLetter, listAgents };
