/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 11: Device Automation & Event Engine
 *
 * Untrusted device events NEVER trigger unrestricted commands directly.
 * Consequential actions always require explicit user approval.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');
const { recordDeviceAudit } = require('./ecosystemSecurity');

const RULES_FILE = 'ecosystem_rules.json';
const seenEventKeys = new Set();

function loadRules() {
  const list = readJson(RULES_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveRules(list) {
  writeJsonAtomic(RULES_FILE, list.slice(0, 100));
}

function createRule({ ownerId, name, triggerEvent, condition = null, targetDeviceId = null, action = 'notify', requiresApproval = true } = {}) {
  const owner = String(ownerId || '').trim().toLowerCase();
  if (!name || !triggerEvent) return { ok: false, statusCode: 400, error: 'name and triggerEvent are required.' };
  const rule = {
    ruleId: `erl_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ownerId: owner,
    name: String(name).slice(0, 100),
    triggerEvent: String(triggerEvent).slice(0, 60),
    condition,
    targetDeviceId,
    action: String(action).slice(0, 60),
    requiresApproval: action === 'notify' ? false : true, // Non-notify actions ALWAYS require approval
    enabled: true,
    executionCount: 0,
    lastTriggeredAt: null,
    createdAt: new Date().toISOString()
  };
  const list = loadRules();
  list.unshift(rule);
  saveRules(list);
  return { ok: true, rule };
}

function listRules({ ownerId } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  return loadRules().filter(r => r.ownerId === owner);
}

function processDeviceEvent({ ownerId, deviceId, eventType, eventKey = null, payload = {} } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const dedupKey = eventKey || `${owner}:${deviceId}:${eventType}:${Math.floor(Date.now() / 5000)}`;
  if (seenEventKeys.has(dedupKey)) return { ok: true, deduplicated: true, matched: [] };
  if (seenEventKeys.size > 2000) seenEventKeys.clear();
  seenEventKeys.add(dedupKey);

  const list = loadRules();
  const matched = [];
  let dirty = false;
  for (const r of list) {
    if (!r.enabled || r.ownerId !== owner || r.triggerEvent !== eventType) continue;
    if (r.targetDeviceId && r.targetDeviceId !== deviceId) continue;
    r.executionCount += 1;
    r.lastTriggeredAt = new Date().toISOString();
    dirty = true;
    matched.push({
      ruleId: r.ruleId,
      name: r.name,
      action: r.action,
      status: r.requiresApproval ? 'AWAITING_APPROVAL' : 'TRIGGERED'
    });
  }
  if (dirty) saveRules(list);
  if (matched.length > 0) {
    recordDeviceAudit({ ownerId: owner, eventType: 'ecosystem.rule_triggered', message: `Device event "${eventType}" matched ${matched.length} rule(s).` });
  }
  return { ok: true, deduplicated: false, matched };
}

function deleteRule({ ownerId, ruleId } = {}) {
  const list = loadRules();
  const found = list.find(r => r.ruleId === ruleId);
  if (!found) return { ok: false, statusCode: 404, error: 'Rule not found.' };
  if (found.ownerId !== String(ownerId || '').toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  saveRules(list.filter(r => r.ruleId !== ruleId));
  return { ok: true, deletedId: ruleId };
}

module.exports = {
  createRule,
  listRules,
  processDeviceEvent,
  deleteRule
};
