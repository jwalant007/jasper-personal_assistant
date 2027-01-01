/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 05: Personal Daily Briefing Engine
 * Never fabricates weather, news, or calendar events. Reports unavailable providers honestly.
 */
'use strict';

const { readJson, writeJsonAtomic } = require('../os4/storage');
const { makeUuid } = require('../core/protocol');

const CALENDAR_FILE = 'personal_calendar.json';
const REMINDERS_FILE = 'personal_reminders.json';
const BRIEFING_PREFS_FILE = 'personal_briefing_prefs.json';
const BRIEFING_LOG_FILE = 'personal_briefing_sent.json';

const DEFAULT_PREFS = Object.freeze({
  morningTime: '07:00',
  eveningTime: '20:00',
  eveningEnabled: false,
  location: '',
  daysOfWeek: [1, 2, 3, 4, 5, 6, 7],
  deliveryMethod: 'dashboard', // 'dashboard' | 'ntfy'
  sections: {
    weather: true,
    news: true,
    calendar: true,
    reminders: true,
    systemStatus: true
  },
  newsTopics: ['technology', 'world']
});

function loadArr(file) {
  const v = readJson(file, []);
  return Array.isArray(v) ? v : [];
}

function getBriefingPrefs({ ownerId }) {
  const all = readJson(BRIEFING_PREFS_FILE, {});
  const saved = (all && typeof all === 'object' && all[ownerId]) || {};
  return { ...DEFAULT_PREFS, ...saved, sections: { ...DEFAULT_PREFS.sections, ...(saved.sections || {}) } };
}

function updateBriefingPrefs({ ownerId, patch = {} }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  const all = readJson(BRIEFING_PREFS_FILE, {});
  const cur = getBriefingPrefs({ ownerId });
  const next = {
    ...cur,
    ...(patch.morningTime !== undefined ? { morningTime: String(patch.morningTime).slice(0, 5) } : {}),
    ...(patch.eveningTime !== undefined ? { eveningTime: String(patch.eveningTime).slice(0, 5) } : {}),
    ...(patch.eveningEnabled !== undefined ? { eveningEnabled: Boolean(patch.eveningEnabled) } : {}),
    ...(patch.location !== undefined ? { location: String(patch.location).trim().slice(0, 100) } : {}),
    ...(patch.deliveryMethod !== undefined ? { deliveryMethod: patch.deliveryMethod === 'ntfy' ? 'ntfy' : 'dashboard' } : {}),
    ...(Array.isArray(patch.daysOfWeek) ? { daysOfWeek: patch.daysOfWeek.filter(d => d >= 1 && d <= 7).slice(0, 7) } : {}),
    ...(Array.isArray(patch.newsTopics) ? { newsTopics: patch.newsTopics.map(t => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 8) } : {}),
    sections: { ...cur.sections, ...(patch.sections && typeof patch.sections === 'object' ? patch.sections : {}) }
  };
  all[ownerId] = next;
  writeJsonAtomic(BRIEFING_PREFS_FILE, all);
  return { ok: true, prefs: next };
}

// Local Calendar (never invents events)
function addCalendarEvent({ ownerId, title, startAt, endAt = null, notes = '' }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  if (!title || !startAt) return { ok: false, statusCode: 400, error: 'title and startAt are required.' };
  const list = loadArr(CALENDAR_FILE);
  const ev = {
    id: `ev_${makeUuid().slice(0, 10)}`,
    ownerId,
    title: String(title).trim().slice(0, 140),
    startAt: new Date(startAt).toISOString(),
    endAt: endAt ? new Date(endAt).toISOString() : null,
    notes: String(notes || '').trim().slice(0, 400),
    source: 'local_calendar',
    createdAt: new Date().toISOString()
  };
  list.push(ev);
  writeJsonAtomic(CALENDAR_FILE, list.slice(-500));
  return { ok: true, event: ev };
}

function listCalendarEvents({ ownerId }) {
  return loadArr(CALENDAR_FILE).filter(e => e.ownerId === ownerId).sort((a, b) => a.startAt.localeCompare(b.startAt));
}

// Reminders
function addReminder({ ownerId, title, dueAt = null, priority = 'normal' }) {
  if (!ownerId) return { ok: false, statusCode: 401, error: 'Verified owner required.' };
  if (!title) return { ok: false, statusCode: 400, error: 'title is required.' };
  const list = loadArr(REMINDERS_FILE);
  const rem = {
    id: `rem_${makeUuid().slice(0, 10)}`,
    ownerId,
    title: String(title).trim().slice(0, 180),
    dueAt: dueAt ? new Date(dueAt).toISOString() : null,
    priority: ['low', 'normal', 'high'].includes(priority) ? priority : 'normal',
    completed: false,
    createdAt: new Date().toISOString()
  };
  list.push(rem);
  writeJsonAtomic(REMINDERS_FILE, list.slice(-500));
  return { ok: true, reminder: rem };
}

function listReminders({ ownerId }) {
  return loadArr(REMINDERS_FILE).filter(r => r.ownerId === ownerId && !r.completed);
}

function completeReminder({ ownerId, reminderId }) {
  const list = loadArr(REMINDERS_FILE);
  const idx = list.findIndex(r => r.id === reminderId);
  if (idx === -1) return { ok: false, statusCode: 404, error: 'Reminder not found.' };
  if (list[idx].ownerId !== ownerId) return { ok: false, statusCode: 403, error: 'Forbidden.' };
  list[idx].completed = true;
  writeJsonAtomic(REMINDERS_FILE, list);
  return { ok: true, reminder: list[idx] };
}

function checkDuplicateDelivery({ ownerId, kind = 'morning', dateKey = new Date().toISOString().slice(0, 10) }) {
  const log = readJson(BRIEFING_LOG_FILE, {});
  const key = `${ownerId}:${kind}:${dateKey}`;
  if (log[key]) return { duplicate: true, sentAt: log[key] };
  log[key] = new Date().toISOString();
  writeJsonAtomic(BRIEFING_LOG_FILE, log);
  return { duplicate: false, sentAt: log[key] };
}

function buildBriefing({ ownerId, kind = 'morning' }) {
  const prefs = getBriefingPrefs({ ownerId });
  const now = new Date();
  const todayStr = now.toISOString().slice(0, 10);

  const events = listCalendarEvents({ ownerId }).filter(e => e.startAt.slice(0, 10) >= todayStr);
  const todayEvents = events.filter(e => e.startAt.slice(0, 10) === todayStr);
  const reminders = listReminders({ ownerId });
  const overdue = reminders.filter(r => r.dueAt && new Date(r.dueAt).getTime() < now.getTime());

  const weatherSection = !prefs.sections.weather ? null : {
    status: process.env.OPENWEATHER_API_KEY && prefs.location ? 'CONFIGURED_NOT_POLLED' : 'UNAVAILABLE',
    location: prefs.location || null,
    data: null,
    message: !prefs.location
      ? 'No location configured. Set your preferred location in Briefing Settings.'
      : 'Live weather requires OPENWEATHER_API_KEY and network fetch.'
  };

  const newsSection = !prefs.sections.news ? null : {
    status: 'UNAVAILABLE',
    topics: prefs.newsTopics,
    articles: [],
    message: 'No live news headlines cached in offline build. Refresh via connected OSINT/news source.'
  };

  const systemStatus = !prefs.sections.systemStatus ? null : {
    backend: 'HEALTHY',
    storage: process.env.RENDER ? 'EPHEMERAL_JSON' : 'LOCAL_JSON',
    sandbox: process.env.JASPER_SANDBOX_RUNNER_URL && process.env.JASPER_SANDBOX_RUNNER_KEY ? 'CONFIGURED' : 'DISABLED_FAIL_CLOSED',
    providers: {
      gemini: Boolean(process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
      anthropic: Boolean(process.env.ANTHROPIC_API_KEY),
      ollama: Boolean(process.env.OLLAMA_URL)
    }
  };

  return {
    kind: kind === 'evening' ? 'evening' : 'morning',
    generatedAt: now.toISOString(),
    prefs,
    sections: {
      weather: weatherSection,
      news: newsSection,
      calendar: prefs.sections.calendar ? { source: 'local_calendar', today: todayEvents, upcoming: events.slice(0, 10) } : null,
      reminders: prefs.sections.reminders ? { open: reminders, overdue } : null,
      systemStatus
    }
  };
}

module.exports = {
  getBriefingPrefs,
  updateBriefingPrefs,
  addCalendarEvent,
  listCalendarEvents,
  addReminder,
  listReminders,
  completeReminder,
  checkDuplicateDelivery,
  buildBriefing
};
