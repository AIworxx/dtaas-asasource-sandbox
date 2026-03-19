'use strict';

/**
 * Agent ↔ Agent Message Broker.
 *
 * FIX APPLIED:
 *   - Routing key convention enforced: agent:<agentId>
 *   - No more topic/agentId mismatch — all routing goes through _routingKey()
 *   - Dead-letter queue for undeliverable messages (no silent drops)
 *   - Dead-letter replay when agent subscribes after message was sent
 *
 * Usage:
 *   broker.subscribe('claude', handler)
 *   broker.publish('claude', { from, type, payload })
 *   broker.unsubscribe('claude', handler)
 *   broker.broadcast({ from, type, payload })
 */

const { EventEmitter } = require('events');

const MAX_DEAD_LETTER = 500;

class AgentBroker extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
    this._subscribers = new Map(); // Map<routingKey, Set<handler>>
    this._deadLetter = [];
  }

  _routingKey(agentId) {
    return agentId.startsWith('agent:') ? agentId : `agent:${agentId}`;
  }

  subscribe(agentId, handler) {
    const key = this._routingKey(agentId);
    if (!this._subscribers.has(key)) this._subscribers.set(key, new Set());
    this._subscribers.get(key).add(handler);
    this.on(key, handler);
    // Replay any dead-letter messages for this agent
    const pending = this._deadLetter.filter((d) => d.key === key);
    if (pending.length > 0) {
      this._deadLetter = this._deadLetter.filter((d) => d.key !== key);
      for (const { msg } of pending) this.emit(key, msg);
    }
  }

  unsubscribe(agentId, handler) {
    const key = this._routingKey(agentId);
    this._subscribers.get(key)?.delete(handler);
    if (this._subscribers.get(key)?.size === 0) this._subscribers.delete(key);
    this.removeListener(key, handler);
  }

  publish(targetAgentId, message) {
    const key = this._routingKey(targetAgentId);
    const msg = { ...message, to: targetAgentId, ts: message.ts || Date.now() };
    const hasSubscribers = (this._subscribers.get(key)?.size ?? 0) > 0;
    if (!hasSubscribers) {
      console.warn(`[broker] No subscribers for ${key} — queuing to dead-letter`);
      this._deadLetter.push({ key, msg, droppedAt: Date.now() });
      if (this._deadLetter.length > MAX_DEAD_LETTER) this._deadLetter.shift();
      return false;
    }
    this.emit(key, msg);
    return true;
  }

  broadcast(message) {
    const msg = { ...message, to: '*', ts: message.ts || Date.now() };
    for (const key of this._subscribers.keys()) this.emit(key, msg);
  }

  drainDeadLetter() {
    const items = [...this._deadLetter];
    this._deadLetter = [];
    return items;
  }

  listAgents() {
    return [...this._subscribers.keys()].map((k) => k.replace(/^agent:/, ''));
  }
}

module.exports = new AgentBroker();
