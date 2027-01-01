/**
 * J.A.S.P.E.R. OS — Sprint 04 Unified SENTINEL Manager
 */
'use strict';

const monitor = require('./securityMonitor');
const threats = require('./threatDetector');
const sessions = require('./sessionSecurity');
const rbac = require('./accessControl');
const apiSecurity = require('./apiSecurity');
const fileSafety = require('./fileSafety');
const aiSecurity = require('./aiSecurity');
const privacy = require('./privacyManager');
const secrets = require('./secretManager');
const devices = require('./deviceSecurity');
const automationGuard = require('./automationGuard');
const incidents = require('./incidentManager');
const backups = require('./backupSecurity');

function getSecurityOverview({ ownerId, isOwner = false } = {}) {
  const summary = monitor.getSummary({ ownerId, isOwner });
  const openIncidents = incidents.listIncidents({ ownerId, isOwner, status: 'OPEN' }).length;
  const activeSessions = sessions.listSessions({ ownerId, isOwner }).filter(s => s.status === 'ACTIVE').length;
  const env = devices.getLocalEnvironment();
  const status = summary.bySeverity.CRITICAL > 0 ? 'CRITICAL'
    : (summary.bySeverity.HIGH > 0 || openIncidents > 0 ? 'ATTENTION' : 'SECURE');

  return {
    status,
    events: summary,
    openIncidents,
    activeSessions,
    registeredDevices: devices.listDevices({ ownerId, isOwner }).length,
    apiPosture: apiSecurity.getApiSecurityPosture(),
    environment: env,
    backups: backups.getBackupStatus({ ownerId }).total
  };
}

module.exports = {
  monitor,
  threats,
  sessions,
  rbac,
  apiSecurity,
  fileSafety,
  aiSecurity,
  privacy,
  secrets,
  devices,
  automationGuard,
  incidents,
  backups,
  getSecurityOverview
};
