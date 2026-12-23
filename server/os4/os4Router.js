/**
 * J.A.S.P.E.R. OS 4.0 — Unified Express Router (/api/os4)
 * Mounted behind authGuard & multi-user context middleware in server/server.js.
 */
const express = require('express');
const os = require('os');
const collab = require('./collabAndMissions');
const memVault = require('./memoryAndVault');
const sys = require('./systemServices');

function createOs4Router(deps = {}) {
  const { agentEngine, ollamaBridge, codeSandboxEngine, tvController, phoneController } = deps;
  const router = express.Router();

  function getDevicesList() {
    const devices = [{
      id: 'host_node',
      name: process.env.RENDER ? 'Render Cloud Worker' : `Primary Workstation (${os.hostname()})`,
      category: os.platform(),
      status: 'online',
      connection: process.env.RENDER ? 'Cloud' : 'Local'
    }];
    try {
      const tvCfg = tvController?.getConfig?.();
      if (tvCfg && (tvCfg.tvIp || tvCfg.jioStbIp)) {
        devices.push({ id: 'smart_tv', name: 'Smart TV / JioFiber STB', category: 'smart_tv', status: process.env.RENDER ? 'lan_bridge_needed' : 'configured', connection: 'LAN' });
      }
    } catch {}
    try {
      const conn = phoneController?.isConnected?.() || false;
      devices.push({ id: 'android_phone', name: 'Android Companion', category: 'android', status: conn ? 'online' : 'standby', connection: 'ADB' });
    } catch {}
    return devices;
  }

  // Unified OS 4.0 Overview
  router.get('/overview', (req, res) => {
    const missions = collab.getMissions();
    const workflows = collab.getWorkflows();
    const memStats = memVault.getMemoryStatsV2();
    const vault = memVault.getKnowledgeVault();
    const plugins = sys.getPlugins();
    const continuity = sys.getContinuityState();
    const totalMem = os.totalmem();
    const ramUsedPct = Math.round(((totalMem - os.freemem()) / totalMem) * 100);
    res.json({
      success: true,
      osVersion: '4.0.0',
      counts: {
        activeMissions: missions.filter(m => m.status === 'active').length,
        totalMissions: missions.length,
        workflows: workflows.length,
        memoriesV2: memStats.total,
        vaultDocs: vault.totalIndexed || 0,
        pluginsInstalled: plugins.filter(p => p.installed).length,
        pairedDevices: continuity.devices.length,
        backups: sys.listBackups().length
      },
      predictive: collab.buildPredictiveInsights({ osMetrics: { ramUsedPct } }),
      collaborationRecent: collab.getCollabLog().slice(0, 6)
    });
  });

  // Feature 1: Agent-to-Agent Collaboration
  router.get('/collaboration', (req, res) => {
    res.json({ success: true, messages: collab.getCollabLog().slice(0, 60) });
  });
  router.post('/collaboration', (req, res) => {
    try {
      const { from, to, type, summary, payload } = req.body || {};
      if (!from || !to || !summary) return res.status(400).json({ success: false, error: 'from, to and summary required.' });
      const msg = collab.recordCollabMessage({ from, to, type, summary, payload });
      res.json({ success: true, message: msg });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  // Feature 2: Memory 2.0
  router.get('/memory', (req, res) => {
    const { q = '', scope = '', category = '' } = req.query;
    const memories = memVault.searchMemoryV2({
      query: q,
      scope: scope || null,
      category: category || null
    });
    res.json({ success: true, stats: memVault.getMemoryStatsV2(), memories });
  });
  router.post('/memory', (req, res) => {
    try {
      const result = memVault.addMemoryV2(req.body || {});
      res.json({ success: true, ...result });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.put('/memory/:id', (req, res) => {
    try {
      const memory = memVault.updateMemoryV2(req.params.id, req.body || {});
      res.json({ success: true, memory });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.delete('/memory/:id', (req, res) => {
    const memories = memVault.deleteMemoryV2(req.params.id);
    res.json({ success: true, count: memories.length });
  });
  router.get('/memory/export', (req, res) => {
    res.json({ success: true, exportedAt: new Date().toISOString(), memories: memVault.getMemoriesV2() });
  });

  // Feature 3: Digital Twin
  router.get('/digital-twin', (req, res) => {
    const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false };
    res.json({
      success: true,
      twin: sys.buildDigitalTwin({
        devices: getDevicesList(),
        missions: collab.getMissions(),
        workflows: collab.getWorkflows(),
        sandbox
      })
    });
  });

  // Feature 4: Visual Workflow Builder
  router.get('/workflows', (req, res) => {
    res.json({ success: true, workflows: collab.getWorkflows() });
  });
  router.post('/workflows', (req, res) => {
    try {
      const wf = collab.saveWorkflow(req.body || {});
      res.json({ success: true, workflow: wf });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.post('/workflows/generate', (req, res) => {
    try {
      const wf = collab.generateWorkflowFromPrompt(req.body?.prompt || '');
      res.json({ success: true, workflow: wf });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.post('/workflows/:id/duplicate', (req, res) => {
    try {
      res.json({ success: true, workflow: collab.duplicateWorkflow(req.params.id) });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });
  router.post('/workflows/:id/run', (req, res) => {
    try {
      res.json({ success: true, ...collab.executeWorkflowDryRun(req.params.id) });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });
  router.delete('/workflows/:id', (req, res) => {
    res.json({ success: true, workflows: collab.deleteWorkflow(req.params.id) });
  });

  // Feature 5: Mission Control
  router.get('/missions', (req, res) => {
    res.json({ success: true, missions: collab.getMissions() });
  });
  router.post('/missions', (req, res) => {
    try {
      const mission = collab.createMission(req.body || {});
      res.json({ success: true, mission });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.post('/missions/:id/advance', async (req, res) => {
    try {
      const mission = await collab.advanceMission(req.params.id, { agentEngine });
      res.json({ success: true, mission });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });
  router.post('/missions/:id/status', (req, res) => {
    try {
      const mission = collab.updateMissionStatus(req.params.id, req.body?.status, req.body?.approveStepId);
      res.json({ success: true, mission });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });
  router.delete('/missions/:id', (req, res) => {
    res.json({ success: true, missions: collab.deleteMission(req.params.id) });
  });

  // Feature 6: Local AI Mode
  router.get('/local-ai', async (req, res) => {
    res.json({ success: true, ...(await sys.getLocalAiStatus({ ollamaBridge })) });
  });

  // Feature 7: Cross-Device Continuity
  router.get('/continuity', (req, res) => {
    res.json({ success: true, ...sys.getContinuityState() });
  });
  router.post('/continuity/pair', (req, res) => {
    try {
      res.json({ success: true, ...sys.pairContinuityDevice(req.body || {}) });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.delete('/continuity/devices/:id', (req, res) => {
    res.json({ success: true, ...sys.revokeContinuityDevice(req.params.id) });
  });
  router.post('/continuity/sync', (req, res) => {
    res.json({ success: true, ...sys.syncSharedContext(req.body || {}) });
  });

  // Feature 8: Knowledge Vault
  router.get('/vault', (req, res) => {
    const { q = '', topic = 'all' } = req.query;
    res.json({ success: true, ...memVault.searchKnowledgeVault(q, topic) });
  });
  router.post('/vault/reindex', (req, res) => {
    res.json({ success: true, ...memVault.indexKnowledgeVault() });
  });

  // Feature 9: Watchtower
  router.get('/watchtower', (req, res) => {
    res.json({ success: true, ...sys.getWatchtowerSnapshot() });
  });

  // Feature 11: JASPER Lab
  router.get('/lab', (req, res) => {
    res.json({ success: true, experiments: sys.getLabExperiments() });
  });
  router.post('/lab/run', async (req, res) => {
    try {
      const experiment = await sys.runLabExperiment({ ...(req.body || {}), agentEngine });
      res.json({ success: true, experiment });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });

  // Feature 12: Predictive Assistant
  router.get('/predictive', (req, res) => {
    const totalMem = os.totalmem();
    const ramUsedPct = Math.round(((totalMem - os.freemem()) / totalMem) * 100);
    res.json({ success: true, insights: collab.buildPredictiveInsights({ osMetrics: { ramUsedPct } }) });
  });

  // Feature 13: Encrypted Digital Backup (AES-256-GCM)
  router.get('/backups', (req, res) => {
    res.json({ success: true, backups: sys.listBackups() });
  });
  router.post('/backups', (req, res) => {
    try {
      const backup = sys.createEncryptedBackup(req.body || {});
      res.json({ success: true, backup });
    } catch (e) {
      res.status(400).json({ success: false, error: e.message });
    }
  });
  router.post('/backups/:id/verify', (req, res) => {
    try {
      const result = sys.verifyEncryptedBackup(req.params.id, req.body?.passphrase || null);
      res.json({ success: true, result });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });

  // Feature 14: Plugin Marketplace
  router.get('/plugins', (req, res) => {
    res.json({ success: true, plugins: sys.getPlugins() });
  });
  router.post('/plugins/:id', (req, res) => {
    try {
      const plugin = sys.updatePlugin(req.params.id, req.body || {});
      res.json({ success: true, plugin });
    } catch (e) {
      res.status(404).json({ success: false, error: e.message });
    }
  });

  return router;
}

module.exports = { createOs4Router };
