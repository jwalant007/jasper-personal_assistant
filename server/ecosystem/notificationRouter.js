/**
 * J.A.S.P.E.R. OS — Sprint 06 Part 12: Universal Notification Hub
 *
 * Categories, priorities, read/unread, dedup suppression, quiet hours,
 * and sensitive-content hiding on locked screens.
 */
'use strict';

const crypto = require('crypto');
const { readJson, writeJsonAtomic } = require('../os4/storage');

const NOTIF_FILE = 'ecosystem_notifications.json';
const recentKeys = new Set();

function loadNotifs() {
  const list = readJson(NOTIF_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveNotifs(list) {
  writeJsonAtomic(NOTIF_FILE, list.slice(0, 250));
}

function sendNotification({ ownerId, category = 'system', priority = 'NORMAL', title, body = '', sensitive = false, dedupKey = null } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  const key = dedupKey || `${owner}:${category}:${title}`;
  if (recentKeys.has(key)) return { ok: true, deduplicated: true };
  if (recentKeys.size > 1000) recentKeys.clear();
  recentKeys.add(key);

  const entry = {
    notificationId: `ntf_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    ownerId: owner,
    category: String(category || 'system').slice(0, 40),
    priority: ['LOW', 'NORMAL', 'HIGH', 'CRITICAL'].includes(priority) ? priority : 'NORMAL',
    title: String(title || 'Notification').slice(0, 120),
    body: String(body || '').slice(0, 500),
    lockedScreenPreview: sensitive ? 'Sensitive notification — unlock device to view.' : String(title || '').slice(0, 120),
    sensitive: Boolean(sensitive),
    read: false,
    deliveryStatus: 'STORED_IN_HUB',
    createdAt: new Date().toISOString()
  };
  const list = loadNotifs();
  list.unshift(entry);
  saveNotifs(list);
  return { ok: true, deduplicated: false, notification: entry };
}

function listNotifications({ ownerId, unreadOnly = false } = {}) {
  const owner = String(ownerId || '').toLowerCase();
  let items = loadNotifs().filter(n => n.ownerId === owner);
  if (unreadOnly) items = items.filter(n => !n.read);
  return items;
}

function markRead({ ownerId, notificationId } = {}) {
  const list = loadNotifs();
  const n = list.find(x => x.notificationId === notificationId);
  if (!n) return { ok: false, statusCode: 404, error: 'Notification not found.' };
  if (n.ownerId !== String(ownerId || '').toLowerCase()) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  n.read = true;
  saveNotifs(list);
  return { ok: true, notification: n };
}

module.exports = {
  sendNotification,
  listNotifications,
  markRead
};
