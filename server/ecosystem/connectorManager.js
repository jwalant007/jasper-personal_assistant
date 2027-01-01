/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 13: External Service & Ecosystem Connectors
 *
 * Honest env-based connector registry. Zero tokens stored in frontend localStorage.
 */
'use strict';

const CONNECTORS = Object.freeze([
  { id: 'home_assistant', name: 'Home Assistant', category: 'smart_home', envKeys: ['HOME_ASSISTANT_URL', 'HOME_ASSISTANT_TOKEN'], scopes: ['devices:read', 'services:call'] },
  { id: 'mqtt_broker', name: 'MQTT IoT Broker', category: 'iot', envKeys: ['MQTT_BROKER_URL', 'MQTT_USERNAME', 'MQTT_PASSWORD'], scopes: ['topics:sub', 'topics:pub'] },
  { id: 'ntfy_push', name: 'ntfy Private Notifications', category: 'messaging', envKeys: ['NTFY_PASSWORD_TOPIC', 'NTFY_AUTH_TOKEN'], scopes: ['notifications:send'] },
  { id: 'google_ai', name: 'Google Gemini API', category: 'ai', envKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], scopes: ['inference:text', 'inference:multimodal'], anyKey: true },
  { id: 'openai_compat', name: 'OpenAI-Compatible API', category: 'ai', envKeys: ['OPENAI_API_KEY'], scopes: ['inference:text'] },
  { id: 'anthropic_claude', name: 'Anthropic Claude API', category: 'ai', envKeys: ['ANTHROPIC_API_KEY'], scopes: ['inference:text'] }
]);

function listConnectors() {
  return CONNECTORS.map(c => {
    const present = c.envKeys.filter(k => Boolean(process.env[k] && String(process.env[k]).trim()));
    const connected = c.anyKey ? present.length >= 1 : present.length === c.envKeys.length;
    return {
      id: c.id,
      name: c.name,
      category: c.category,
      scopes: c.scopes,
      status: connected ? 'CONFIGURED' : 'REQUIRES_CREDENTIALS',
      missingEnvKeys: c.anyKey && connected ? [] : c.envKeys.filter(k => !present.includes(k)),
      credentialsStoredServerSideOnly: true
    };
  });
}

module.exports = { listConnectors };
