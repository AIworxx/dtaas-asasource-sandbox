'use strict';

/**
 * Discord bot client for OpenClaw.
 *
 * FIXES APPLIED:
 *   1. Added GuildMessages + MessageContent intents (were missing → inbound messages dropped)
 *   2. Registered messageCreate handler BEFORE client.login() (avoids race condition)
 *   3. Singleton pattern — one client instance; safe to call start() multiple times
 *
 * Two-way comms:
 *   Inbound:  Discord message → agent broker (via onMessage() callback)
 *   Outbound: sendToDiscord(channelId, content)
 *
 * Message routing convention:  @agent:<agentId> <message body>
 */

const { Client, GatewayIntentBits, Partials } = require('discord.js');

let clientInstance = null;
const messageHandlers = [];

function parseAgentRoute(content) {
  const match = content.match(/^@agent:(\S+)\s+([\s\S]+)$/);
  if (!match) return null;
  return { targetAgentId: match[1], body: match[2] };
}

function onMessage(handler) {
  messageHandlers.push(handler);
}

async function sendToDiscord(channelId, content) {
  const client = getClient();
  if (!client.isReady()) throw new Error('Discord client not ready');
  const channel = await client.channels.fetch(channelId);
  if (!channel?.isTextBased()) throw new Error(`Channel ${channelId} not text-based`);
  const MAX = 1990;
  for (let i = 0; i < content.length; i += MAX) {
    await channel.send(content.slice(i, i + MAX));
  }
}

function getClient() {
  if (clientInstance) return clientInstance;

  clientInstance = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,   // FIX: was missing
      GatewayIntentBits.DirectMessages,
    ],
    partials: [Partials.Channel],
  });

  // FIX: Register handlers BEFORE login
  clientInstance.on('ready', () => {
    console.log(`[discord] Logged in as ${clientInstance.user.tag}`);
  });

  clientInstance.on('messageCreate', (message) => {
    if (message.author.bot) return;
    const route = parseAgentRoute(message.content);
    const payload = {
      authorId: message.author.id,
      username: message.author.username,
      channelId: message.channelId,
      guildId: message.guildId,
      body: route ? route.body : message.content,
      targetAgentId: route ? route.targetAgentId : null,
      raw: message,
    };
    for (const handler of messageHandlers) {
      try { handler(payload); } catch (err) { console.error('[discord] handler error:', err); }
    }
  });

  clientInstance.on('error', (err) => console.error('[discord] error:', err));

  return clientInstance;
}

async function start() {
  const botToken = process.env.DISCORD_BOT_TOKEN;
  if (!botToken) throw new Error('DISCORD_BOT_TOKEN env var is required');
  const client = getClient();
  if (client.isReady()) return;
  await client.login(botToken);
}

async function stop() {
  if (clientInstance?.isReady()) {
    await clientInstance.destroy();
    clientInstance = null;
  }
}

module.exports = { start, stop, onMessage, sendToDiscord, getClient };
