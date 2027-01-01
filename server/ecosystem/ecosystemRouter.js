/**
 * J.A.S.P.E.R. OS — Sprint 06 Unified Ecosystem Router (/api/ecosystem)
 *
 * Strictly behind authGuard & Sprint 01 getVerifiedCaller (zero duplicate auth).
 */
'use strict';

const express = require('express');
const { getVerifiedCaller, createSlidingRateLimiter } = require('../core/coreRouter');
const eco = require('./ecosystemManager');

function createEcosystemRouter() {
  const router = express.Router();
  const readLimiter = createSlidingRateLimiter({ name: 'eco_read', limit: 120, windowMs: 60000 });
  const writeLimiter = createSlidingRateLimiter({ name: 'eco_write', limit: 30, windowMs: 60000 });

  router.use((req, res, next) => {
    const caller = getVerifiedCaller(req);
    if (!caller) return res.status(401).json({ success: false, error_code: 'UNAUTHENTICATED', error: 'Verified authentication required.' });
    req.caller = caller;
    next();
  });

  router.get('/overview', readLimiter, (req, res) => {
    res.json({ success: true, ...eco.getOverview({ ownerId: req.caller.userId }) });
  });

  // Device Registry
  router.get('/devices', readLimiter, (req, res) => {
    const devices = eco.registry.listDevices({ ownerId: req.caller.userId, category: req.query.category || null });
    res.json({ success: true, devices, total: devices.length });
  });
  router.post('/devices', writeLimiter, (req, res) => {
    const out = eco.registry.registerDevice({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.get('/devices/:id', readLimiter, (req, res) => {
    const out = eco.registry.getDevice({ ownerId: req.caller.userId, deviceId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/devices/:id/action', writeLimiter, async (req, res) => {
    const out = await eco.adapters.executeDeviceAction({
      ownerId: req.caller.userId,
      deviceId: req.params.id,
      action: req.body?.action,
      permissionVerified: Boolean(req.body?.permissionVerified)
    });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/devices/:id/disconnect', writeLimiter, (req, res) => {
    const out = eco.registry.emergencyDisconnect({ ownerId: req.caller.userId, deviceId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/devices/:id', writeLimiter, (req, res) => {
    const out = eco.registry.removeDevice({ ownerId: req.caller.userId, deviceId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Pairing & Discovery
  router.get('/discovery', readLimiter, (req, res) => {
    res.json({ success: true, ...eco.discovery.getDiscoveryCapabilities() });
  });
  router.post('/discovery/validate', readLimiter, (req, res) => {
    const out = eco.discovery.validateDiscoveredEndpoint(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });
  router.get('/pairings', readLimiter, (req, res) => {
    res.json({ success: true, pairings: eco.pairing.listPairings({ ownerId: req.caller.userId }) });
  });
  router.post('/pairings/initiate', writeLimiter, (req, res) => {
    const out = eco.pairing.initiatePairing({ ownerId: req.caller.userId, deviceId: req.body?.deviceId, ttlMs: req.body?.ttlMs });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/pairings/:id/complete', writeLimiter, (req, res) => {
    const out = eco.pairing.completePairing({ ownerId: req.caller.userId, pairingId: req.params.id, pairingToken: req.body?.pairingToken });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.post('/pairings/:id/revoke', writeLimiter, (req, res) => {
    const out = eco.pairing.revokePairing({ ownerId: req.caller.userId, pairingId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });

  // Adapters status
  router.get('/adapters', readLimiter, (req, res) => {
    res.json({
      success: true,
      android: eco.adapters.getAndroidAdapterStatus(),
      desktop: eco.adapters.getDesktopAdapterStatus(),
      smartTv: eco.adapters.getSmartTvAdapterStatus(),
      bluetooth: eco.adapters.getBluetoothAdapterStatus(),
      wearable: eco.adapters.getWearableAdapterStatus(),
      mqtt: eco.mqtt.getBrokerStatus(),
      homeAssistant: eco.homeAssistant.getHomeAssistantStatus()
    });
  });

  // Local Bridge / Heartbeat
  router.get('/bridge/status', readLimiter, (req, res) => {
    res.json({ success: true, ...eco.localBridge.getLocalCloudStatus(), offlineQueue: eco.localBridge.listOfflineQueue({ ownerId: req.caller.userId }) });
  });
  router.post('/bridge/heartbeat', writeLimiter, (req, res) => {
    const out = eco.localBridge.receiveHeartbeat(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // MQTT & Home Assistant
  router.get('/mqtt/topics', readLimiter, (req, res) => {
    res.json({ success: true, status: eco.mqtt.getBrokerStatus(), topics: eco.mqtt.listTopics({ ownerId: req.caller.userId }) });
  });
  router.post('/mqtt/topics', writeLimiter, (req, res) => {
    const out = eco.mqtt.registerTopic({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : 400).json({ success: out.ok, ...out });
  });
  router.post('/mqtt/validate-reading', readLimiter, (req, res) => {
    const out = eco.mqtt.validateSensorReading(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });
  router.post('/home-assistant/call', writeLimiter, async (req, res) => {
    const out = await eco.homeAssistant.callService(req.body || {});
    res.status(out.ok ? 200 : 400).json({ success: out.ok, ...out });
  });

  // Device Automations & Notifications & Connectors
  router.get('/rules', readLimiter, (req, res) => {
    res.json({ success: true, rules: eco.automationEvents.listRules({ ownerId: req.caller.userId }) });
  });
  router.post('/rules', writeLimiter, (req, res) => {
    const out = eco.automationEvents.createRule({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(out.ok ? 201 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.delete('/rules/:id', writeLimiter, (req, res) => {
    const out = eco.automationEvents.deleteRule({ ownerId: req.caller.userId, ruleId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.get('/notifications', readLimiter, (req, res) => {
    res.json({ success: true, notifications: eco.notifications.listNotifications({ ownerId: req.caller.userId, unreadOnly: req.query.unread === 'true' }) });
  });
  router.post('/notifications', writeLimiter, (req, res) => {
    const out = eco.notifications.sendNotification({ ...(req.body || {}), ownerId: req.caller.userId });
    res.status(201).json({ success: true, ...out });
  });
  router.post('/notifications/:id/read', writeLimiter, (req, res) => {
    const out = eco.notifications.markRead({ ownerId: req.caller.userId, notificationId: req.params.id });
    res.status(out.ok ? 200 : (out.statusCode || 400)).json({ success: out.ok, ...out });
  });
  router.get('/connectors', readLimiter, (req, res) => {
    res.json({ success: true, connectors: eco.connectors.listConnectors() });
  });

  return router;
}

module.exports = { createEcosystemRouter };
