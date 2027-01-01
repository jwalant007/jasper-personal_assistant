/**
 * J.A.S.P.E.R. OS — Sprint 06 Unified Ecosystem Manager
 */
'use strict';

const security = require('./ecosystemSecurity');
const registry = require('./deviceRegistry');
const pairing = require('./devicePairing');
const discovery = require('./deviceDiscovery');
const localBridge = require('./localBridge');
const adapters = require('./deviceAdapters');
const mqtt = require('./mqttAdapter');
const homeAssistant = require('./homeAssistantAdapter');
const automationEvents = require('./automationEvents');
const notifications = require('./notificationRouter');
const connectors = require('./connectorManager');

function getOverview({ ownerId } = {}) {
  const devices = registry.listDevices({ ownerId });
  const pairings = pairing.listPairings({ ownerId });
  const conn = connectors.listConnectors();
  return {
    totalDevices: devices.length,
    onlineDevices: devices.filter(d => d.connectionStatus === 'CONNECTED').length,
    offlineDevices: devices.filter(d => d.connectionStatus !== 'CONNECTED').length,
    pendingPairings: pairings.filter(p => p.status === 'PENDING').length,
    configuredConnectors: conn.filter(c => c.status === 'CONFIGURED').length,
    totalConnectors: conn.length,
    unreadNotifications: notifications.listNotifications({ ownerId, unreadOnly: true }).length,
    activeRules: automationEvents.listRules({ ownerId }).filter(r => r.enabled).length,
    localCloud: localBridge.getLocalCloudStatus(),
    discovery: discovery.getDiscoveryCapabilities()
  };
}

module.exports = {
  security,
  registry,
  pairing,
  discovery,
  localBridge,
  adapters,
  mqtt,
  homeAssistant,
  automationEvents,
  notifications,
  connectors,
  getOverview
};
