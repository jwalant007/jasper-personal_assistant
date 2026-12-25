/**
 * J.A.S.P.E.R. – ARGOS ATLAS: SURVEILLANCE INTELLIGENCE ROUTER
 *
 * Mounted at /api/surveillance strictly behind authGuard + userContext.
 * Enforces RBAC, AES-256-GCM credential protection, explicit authorization,
 * SSRF validation, and audit logging on every mutating or sensitive operation.
 */

'use strict';

const express = require('express');
const crypto = require('crypto');
const surveillance = require('./surveillanceService');

function createSurveillanceRouter(deps = {}) {
  const { dbManager, agentEngine } = deps;
  const router = express.Router();

  function getActor(req) {
    const userId = req.userId || dbManager?.getActiveUserId?.() || 'jwalant';
    const user = dbManager?.getUser?.(userId);
    // Header override never escalates role; role strictly comes from DB user record
    const role = user?.role
      ? surveillance.resolveUserRole(user)
      : (userId === 'jwalant' ? 'owner' : 'viewer');
    return {
      userId,
      role,
      permissions: surveillance.getPermissionsForRole(role)
    };
  }

  function requirePerm(permKey) {
    return (req, res, next) => {
      const actor = getActor(req);
      if (!actor.permissions[permKey]) {
        surveillance.appendAudit({
          action: 'rbac_denied',
          actorId: actor.userId,
          actorRole: actor.role,
          status: 'denied',
          detail: `Denied ${req.method} ${req.path} (requires ${permKey})`
        });
        return res.status(403).json({
          success: false,
          error: `Forbidden: role "${actor.role}" lacks "${permKey}" permission.`
        });
      }
      req.actor = actor;
      next();
    };
  }

  // ── Overview ───────────────────────────────────────────────────────────────
  router.get('/overview', (req, res) => {
    const actor = getActor(req);
    const cameras = surveillance.listCamerasForRole(actor.role);
    const alerts = surveillance.getAlerts(100);
    const rules = surveillance.getRules();
    const snapshots = surveillance.getSnapshotHistory(null, 20);
    res.json({
      success: true,
      actor: { userId: actor.userId, role: actor.role, permissions: actor.permissions },
      stats: {
        totalRegistered: cameras.length,
        online: cameras.filter(c => c.status === 'online').length,
        offline: cameras.filter(c => c.status === 'offline').length,
        degraded: cameras.filter(c => c.status === 'degraded').length,
        authRequired: cameras.filter(c => c.status === 'auth_required').length,
        requiresRelay: cameras.filter(c => c.status === 'requires_relay').length,
        localReady: cameras.filter(c => c.status === 'local_ready').length,
        unknown: cameras.filter(c => c.status === 'unknown').length,
        unackedAlerts: alerts.filter(a => !a.acknowledged).length,
        activeRules: rules.filter(r => r.enabled).length,
        snapshotsLogged: snapshots.length
      },
      policy: {
        facialRecognitionAllowed: false,
        covertSurveillanceAllowed: false,
        unauthorizedRecordingAllowed: false,
        credentialEncryption: 'AES-256-GCM',
        notice: 'Only user-owned, explicitly authorized, or officially published public cameras are allowed.'
      },
      providers: [
        { id: 'tfl', name: 'Transport for London (JamCam)', authRequired: false, license: 'OGL v2' },
        { id: 'digitraffic', name: 'Fintraffic Digitraffic (Finland)', authRequired: false, license: 'CC BY 4.0' },
        { id: 'hongkong', name: 'Hong Kong Transport Dept', authRequired: false, license: 'DATA.GOV.HK' },
        { id: 'austin', name: 'Austin TX Mobility DOT', authRequired: false, license: 'Public Domain' },
        { id: 'singapore', name: 'Singapore LTA (data.gov.sg)', authRequired: false, license: 'SG Open Data' },
        {
          id: 'windy',
          name: 'Windy Webcams API v3',
          authRequired: true,
          configured: Boolean(process.env.WINDY_API_KEY && process.env.WINDY_API_KEY.trim())
        }
      ]
    });
  });

  // ── Public Camera Discovery (REAL official APIs) ───────────────────────────
  router.get('/discover', async (req, res) => {
    try {
      const {
        provider = 'all',
        q = '',
        category = 'all',
        availableOnly = 'false',
        lat,
        lon,
        radiusKm,
        limit = '60',
        refresh = 'false'
      } = req.query;

      const result = await surveillance.discoverPublicCameras({
        provider: String(provider),
        q: String(q),
        category: String(category),
        availableOnly: availableOnly === 'true',
        lat: lat !== undefined && lat !== '' ? Number(lat) : null,
        lon: lon !== undefined && lon !== '' ? Number(lon) : null,
        radiusKm: radiusKm !== undefined && radiusKm !== '' ? Number(radiusKm) : null,
        limit: Number(limit) || 60,
        refresh: refresh === 'true'
      });

      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── Authorized Camera Registry ─────────────────────────────────────────────
  router.get('/cameras', (req, res) => {
    const actor = getActor(req);
    res.json({
      success: true,
      cameras: surveillance.listCamerasForRole(actor.role),
      permissions: actor.permissions
    });
  });

  router.post('/cameras', requirePerm('canManageCameras'), (req, res) => {
    try {
      const camera = surveillance.addCamera(req.body, req.actor);
      res.status(201).json({
        success: true,
        camera,
        cameras: surveillance.listCamerasForRole(req.actor.role)
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ success: false, error: err.message });
    }
  });

  router.put('/cameras/:id', requirePerm('canManageCameras'), (req, res) => {
    try {
      const camera = surveillance.updateCamera(req.params.id, req.body || {}, req.actor);
      res.json({
        success: true,
        camera,
        cameras: surveillance.listCamerasForRole(req.actor.role)
      });
    } catch (err) {
      res.status(err.statusCode || 400).json({ success: false, error: err.message });
    }
  });

  router.delete('/cameras/:id', requirePerm('canManageCameras'), (req, res) => {
    try {
      const cameras = surveillance.deleteCamera(req.params.id, req.actor);
      res.json({ success: true, cameras });
    } catch (err) {
      res.status(err.statusCode || 400).json({ success: false, error: err.message });
    }
  });

  // ── Connectivity Probes (HTTP / RTSP OPTIONS / ONVIF SOAP) ─────────────────
  router.post('/cameras/:id/probe', requirePerm('canProbePrivate'), async (req, res) => {
    try {
      const result = await surveillance.checkAndUpdateCamera(req.params.id, req.actor);
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(err.statusCode || 500).json({ success: false, error: err.message });
    }
  });

  router.post('/cameras/:id/check', requirePerm('canAckAlerts'), async (req, res) => {
    try {
      const result = await surveillance.checkAndUpdateCamera(req.params.id, req.actor);
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(err.statusCode || 500).json({ success: false, error: err.message });
    }
  });

  router.post('/check-all', requirePerm('canProbePrivate'), async (req, res) => {
    try {
      const results = await surveillance.checkAllCameras(req.actor);
      res.json({
        success: true,
        results,
        cameras: surveillance.listCamerasForRole(req.actor.role)
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── Authorized Same-Origin Frame Proxy (Injects Encrypted Creds Server-Side) ─
  router.get('/cameras/:id/proxy-frame', async (req, res) => {
    const actor = getActor(req);
    const cam = surveillance.getCameraByIdRaw(req.params.id);
    if (!cam) return res.status(404).json({ success: false, error: 'Camera not found.' });
    if (cam.isPrivate && !actor.permissions.canViewAuthorized) {
      return res.status(403).json({ success: false, error: 'Forbidden: insufficient role to view private camera.' });
    }
    if (!cam.feedUrl || !cam.feedUrl.startsWith('http')) {
      return res.status(400).json({
        success: false,
        error: 'Frame proxy supports HTTP/HTTPS image streams only. Use a local RTSP->HLS relay for RTSP cameras.'
      });
    }
    const valid = surveillance.validateCameraUrl(cam.feedUrl, { allowPrivateLan: Boolean(cam.isLocalLan) });
    if (!valid.ok) {
      return res.status(403).json({ success: false, error: valid.error });
    }

    const headers = { 'User-Agent': 'JASPER-ArgosAtlas/1.0' };
    if (cam.encryptedCredentials) {
      const raw = surveillance.decryptSecret(cam.encryptedCredentials);
      if (raw) {
        try {
          const { username, password } = JSON.parse(raw);
          if (username || password) {
            headers.Authorization = `Basic ${Buffer.from(`${username || ''}:${password || ''}`).toString('base64')}`;
          }
        } catch {}
      }
    }

    try {
      const upstream = await fetch(cam.feedUrl, {
        headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(8000)
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        return res.status(502).json({
          success: false,
          error: `Upstream camera redirected (${upstream.status}); redirects are blocked by frame proxy security policy.`
        });
      }
      if (!upstream.ok) {
        return res.status(upstream.status === 401 ? 401 : 502).json({
          success: false,
          error: `Upstream camera returned HTTP ${upstream.status}.`
        });
      }
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        return res.status(415).json({ success: false, error: `Unsupported frame content-type: ${contentType}` });
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      if (req.query.recordSnapshot === 'true') {
        surveillance.recordSnapshotEvent({
          cameraId: cam.id,
          cameraName: cam.name,
          byteSize: buf.length,
          sha256,
          sourceUrl: cam.feedUrl,
          actor
        });
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Jasper-Frame-Sha256', sha256);
      res.send(buf);
    } catch (err) {
      res.status(502).json({ success: false, error: `Frame fetch failed: ${err.message}` });
    }
  });

  // ── Snapshot History & Authorized Capture Logging ──────────────────────────
  router.get('/snapshots', requirePerm('canViewAuthorized'), (req, res) => {
    const snapshots = surveillance.getSnapshotHistory(req.query.cameraId || null, 60);
    res.json({ success: true, snapshots });
  });

  router.post('/snapshot-log', requirePerm('canAckAlerts'), (req, res) => {
    const { cameraId, cameraName, byteSize = 0, sha256 = null, sourceUrl = '' } = req.body || {};
    if (!cameraId) return res.status(400).json({ success: false, error: 'cameraId is required.' });
    const entry = surveillance.recordSnapshotEvent({
      cameraId: String(cameraId),
      cameraName: String(cameraName || cameraId),
      byteSize: Number(byteSize) || 0,
      sha256: sha256 ? String(sha256).slice(0, 128) : null,
      sourceUrl: String(sourceUrl || ''),
      actor: req.actor
    });
    res.json({ success: true, snapshot: entry });
  });

  // ── Alerts & Monitoring Rules ──────────────────────────────────────────────
  router.get('/alerts', (req, res) => {
    const actor = getActor(req);
    res.json({ success: true, alerts: surveillance.getAlerts(100), permissions: actor.permissions });
  });

  router.post('/alerts/:id/ack', requirePerm('canAckAlerts'), (req, res) => {
    const alert = surveillance.acknowledgeAlert(req.params.id, req.actor.userId);
    if (!alert) return res.status(404).json({ success: false, error: 'Alert not found.' });
    surveillance.appendAudit({
      action: 'alert_acknowledged',
      actorId: req.actor.userId,
      actorRole: req.actor.role,
      cameraId: alert.cameraId,
      cameraName: alert.cameraName,
      detail: `Acknowledged alert ${alert.id}`
    });
    res.json({ success: true, alert });
  });

  router.get('/rules', (req, res) => {
    res.json({ success: true, rules: surveillance.getRules() });
  });

  router.post('/rules', requirePerm('canManageRules'), (req, res) => {
    try {
      const rule = surveillance.addRule(req.body || {}, req.actor);
      res.status(201).json({ success: true, rule, rules: surveillance.getRules() });
    } catch (err) {
      res.status(400).json({ success: false, error: err.message });
    }
  });

  router.delete('/rules/:id', requirePerm('canManageRules'), (req, res) => {
    const ok = surveillance.deleteRule(req.params.id, req.actor);
    if (!ok) return res.status(404).json({ success: false, error: 'Rule not found.' });
    res.json({ success: true, rules: surveillance.getRules() });
  });

  // ── Security & Connection Audit Log (Owner / Admin Only) ───────────────────
  router.get('/audit', requirePerm('canViewAudit'), (req, res) => {
    const limit = Math.min(300, Math.max(1, parseInt(req.query.limit, 10) || 100));
    res.json({ success: true, audit: surveillance.getAuditLog(limit) });
  });

  // ── AI Availability, Failure & Geospatial Analyst ──────────────────────────
  router.post('/ai-summary', async (req, res) => {
    const actor = getActor(req);
    try {
      const { question = '', satelliteContext = null } = req.body || {};
      const result = await surveillance.generateAiSurveillanceSummary({
        question,
        satelliteContext,
        agentEngine,
        userId: actor.userId
      });
      res.json({ success: true, ...result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  return router;
}

module.exports = { createSurveillanceRouter };
