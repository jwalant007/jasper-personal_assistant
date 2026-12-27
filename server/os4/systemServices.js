/**
 * J.A.S.P.E.R. OS 4.0 — Features 3, 6, 7, 9, 11, 13 & 14
 * - Digital Twin
 * - Local AI Mode & Hardware Detector
 * - Cross-Device Continuity
 * - Watchtower Health & Incident Ring Buffer
 * - JASPER Lab Experiments & Benchmark
 * - Encrypted Digital Backup (REAL AES-256-GCM + scryptSync!)
 * - Trusted Plugin Marketplace Registry
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR, ensureDir, readJson, writeJsonAtomic, makeId } = require('./storage');

const CONTINUITY_FILE = 'os4_continuity.json';
const WATCHTOWER_FILE = 'os4_watchtower.json';
const LAB_FILE = 'os4_lab.json';
const PLUGINS_FILE = 'os4_plugins.json';
const BACKUP_META_FILE = 'os4_backups.json';
const ENCRYPTED_BACKUP_DIR = path.join(DATA_DIR, 'encrypted_backups');

// ── DIGITAL TWIN (Feature 3) ─────────────────────────────────────────────────
function buildDigitalTwin({ devices = [], missions = [], workflows = [], integrations = [], sandbox = {} } = {}) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);

  const nodes = [
    { id: 'core:jasper', type: 'core', label: 'JASPER CORE OS 4.0', status: 'online', meta: `${os.platform()} · ${os.arch()}` },
    { id: 'agent:automation', type: 'agent', label: 'Automation Agent', status: 'online', meta: sandbox.enabled ? 'Sandbox ON' : 'Sandbox Fail-Closed' },
    { id: 'agent:intelligence', type: 'agent', label: 'Intelligence Agent', status: 'online', meta: 'Hybrid AI Ready' },
    { id: 'agent:sentinel', type: 'agent', label: 'Sentinel Agent', status: usedPct > 90 ? 'elevated' : 'online', meta: `RAM ${usedPct}%` }
  ];

  const edges = [
    { from: 'core:jasper', to: 'agent:automation' },
    { from: 'core:jasper', to: 'agent:intelligence' },
    { from: 'core:jasper', to: 'agent:sentinel' }
  ];

  for (const d of devices) {
    const id = `device:${d.id || d.name}`;
    nodes.push({ id, type: 'device', label: d.name, status: d.status || 'configured', meta: d.category || d.connection || '' });
    edges.push({ from: 'agent:automation', to: id });
  }
  for (const m of missions.slice(0, 6)) {
    const id = `mission:${m.id}`;
    nodes.push({ id, type: 'mission', label: m.title, status: m.status, meta: `${m.progressPct}%` });
    edges.push({ from: 'core:jasper', to: id });
  }
  for (const w of workflows.slice(0, 6)) {
    const id = `workflow:${w.id}`;
    nodes.push({ id, type: 'workflow', label: w.name, status: w.status, meta: w.schedule });
    edges.push({ from: 'agent:automation', to: id });
  }

  return {
    generatedAt: new Date().toISOString(),
    system: {
      hostname: os.hostname(),
      platform: os.platform(),
      arch: os.arch(),
      cpuCores: os.cpus().length,
      ramTotalGb: +(totalMem / (1024 ** 3)).toFixed(2),
      ramUsedPct: usedPct,
      uptimeSec: Math.round(os.uptime())
    },
    counts: {
      devices: devices.length,
      missions: missions.length,
      workflows: workflows.length,
      integrationsConfigured: integrations.filter(i => i.status === 'configured').length,
      integrationsTotal: integrations.length
    },
    nodes,
    edges
  };
}

// ── LOCAL AI MODE (Feature 6) ────────────────────────────────────────────────
async function getLocalAiStatus({ ollamaBridge } = {}) {
  const totalRamGb = +(os.totalmem() / (1024 ** 3)).toFixed(1);
  const freeRamGb = +(os.freemem() / (1024 ** 3)).toFixed(1);
  const cpus = os.cpus();
  const isCloud = Boolean(process.env.RENDER);

  let ollamaAlive = false;
  let models = [];
  if (!isCloud && ollamaBridge?.checkOllamaAlive) {
    try {
      ollamaAlive = await ollamaBridge.checkOllamaAlive(1200);
      if (ollamaAlive && ollamaBridge.getInstalledModels) {
        models = await ollamaBridge.getInstalledModels();
      }
    } catch {}
  }

  let recommendedTier = 'small (3B Q4)';
  if (totalRamGb >= 32) recommendedTier = 'large (14B–32B Q4)';
  else if (totalRamGb >= 16) recommendedTier = 'medium (7B–8B Q4)';

  return {
    hardware: {
      platform: os.platform(),
      arch: os.arch(),
      cpuModel: cpus[0]?.model || 'Host CPU',
      cpuCores: cpus.length,
      totalRamGb,
      freeRamGb,
      gpuNote: 'Browser/Node cannot reliably inspect dedicated VRAM without native nvidia-smi/rocm tools.'
    },
    recommendedModelTier: recommendedTier,
    ollama: {
      available: ollamaAlive,
      mode: isCloud ? 'unavailable_on_cloud_host' : (ollamaAlive ? 'online' : 'offline'),
      endpoint: isCloud ? null : 'http://127.0.0.1:11434',
      installedModels: models
    },
    cloud: {
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY),
      openaiConfigured: Boolean(process.env.OPENAI_API_KEY)
    },
    offlineCapabilities: [
      'Basic math, unit conversions & local commands',
      'Local Memory 2.0 search & Knowledge Vault indexing',
      'Local Ollama chat/coding (when Ollama is running on workstation)',
      'Encrypted local AES-256-GCM backups'
    ]
  };
}

// ── CROSS-DEVICE CONTINUITY (Feature 7) ──────────────────────────────────────
function getContinuityState() {
  return readJson(CONTINUITY_FILE, {
    devices: [],
    sharedContext: { lastMessage: '', lastAgent: 'intelligence', updatedAt: null },
    handoffQueue: []
  });
}

function pairContinuityDevice({ name, platform = 'android', authorized = false }) {
  if (!name || !String(name).trim()) throw new Error('Device name is required.');
  if (authorized !== true) throw new Error('Explicit user authorization is required to pair a device.');
  const state = getContinuityState();
  const pairingCode = crypto.randomInt(100000, 999999).toString();
  const device = {
    id: makeId('dev'),
    name: String(name).trim().slice(0, 60),
    platform: ['windows', 'linux', 'android', 'smart_tv', 'smartwatch', 'iot'].includes(platform) ? platform : 'android',
    status: 'paired',
    pairingCode,
    pairedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString()
  };
  state.devices.unshift(device);
  writeJsonAtomic(CONTINUITY_FILE, state);
  return { device, state };
}

function revokeContinuityDevice(deviceId) {
  const state = getContinuityState();
  state.devices = state.devices.filter(d => d.id !== deviceId);
  writeJsonAtomic(CONTINUITY_FILE, state);
  return state;
}

function syncSharedContext({ message = '', agent = 'intelligence', targetDeviceId = null }) {
  const state = getContinuityState();
  state.sharedContext = {
    lastMessage: String(message || '').slice(0, 1000),
    lastAgent: agent,
    updatedAt: new Date().toISOString()
  };
  if (targetDeviceId) {
    state.handoffQueue.unshift({
      id: makeId('ho'),
      targetDeviceId,
      message: state.sharedContext.lastMessage,
      agent,
      createdAt: new Date().toISOString()
    });
    if (state.handoffQueue.length > 50) state.handoffQueue.length = 50;
  }
  writeJsonAtomic(CONTINUITY_FILE, state);
  return state;
}

// ── WATCHTOWER (Feature 9) ───────────────────────────────────────────────────
function getWatchtowerSnapshot() {
  const store = readJson(WATCHTOWER_FILE, { samples: [], incidents: [] });
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramUsedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
  const heapMb = +(process.memoryUsage().rss / (1024 ** 2)).toFixed(1);
  const sample = {
    timestamp: new Date().toISOString(),
    ramUsedPct,
    processRssMb: heapMb,
    loadAvg1m: +(os.loadavg()[0] || 0).toFixed(2),
    uptimeSec: Math.round(os.uptime())
  };

  store.samples = [sample, ...(store.samples || [])].slice(0, 60);
  if (ramUsedPct >= 92) {
    store.incidents = [{
      id: makeId('inc'),
      severity: 'HIGH',
      service: 'host_memory',
      message: `RAM usage reached ${ramUsedPct}%`,
      timestamp: sample.timestamp
    }, ...(store.incidents || [])].slice(0, 50);
  }
  writeJsonAtomic(WATCHTOWER_FILE, store);

  return {
    status: ramUsedPct >= 92 ? 'DEGRADED' : 'HEALTHY',
    current: sample,
    history: store.samples,
    incidents: store.incidents || [],
    services: [
      { id: 'backend', name: 'Express + /api/os3 + /api/os4', status: 'online' },
      { id: 'memory', name: 'Vector Memory & Memory 2.0', status: 'online' },
      { id: 'vault', name: 'Knowledge Vault Index', status: 'online' },
      { id: 'backup', name: 'AES-256-GCM Backup Engine', status: 'online' }
    ]
  };
}

// ── JASPER LAB (Feature 11) ──────────────────────────────────────────────────
function getLabExperiments() {
  const list = readJson(LAB_FILE, []);
  return Array.isArray(list) ? list : [];
}

async function runLabExperiment({ prompt, modelLabel = 'configured-engine', agentEngine }) {
  if (!prompt || !String(prompt).trim()) throw new Error('Test prompt is required.');
  const start = Date.now();
  let output = '';
  let ok = true;
  try {
    if (agentEngine?.processQuery) {
      const res = await agentEngine.processQuery({ query: String(prompt).trim(), model: modelLabel, userId: 'jwalant' });
      output = (res?.response || res?.text || '').trim();
    } else {
      output = 'Agent engine unavailable in current runtime.';
      ok = false;
    }
  } catch (err) {
    output = `Error: ${err.message}`;
    ok = false;
  }
  const latencyMs = Date.now() - start;
  const experiment = {
    id: makeId('exp'),
    prompt: String(prompt).trim(),
    modelLabel,
    ok,
    latencyMs,
    outputLength: output.length,
    output: output.slice(0, 2000),
    createdAt: new Date().toISOString()
  };
  const list = getLabExperiments();
  list.unshift(experiment);
  if (list.length > 100) list.length = 100;
  writeJsonAtomic(LAB_FILE, list);
  return experiment;
}

// ── ENCRYPTED DIGITAL BACKUP (Feature 13 — REAL AES-256-GCM!) ────────────────
function listBackups() {
  const list = readJson(BACKUP_META_FILE, []);
  return Array.isArray(list) ? list : [];
}

function createEncryptedBackup({ passphrase, label = 'Manual Backup' }) {
  if (!passphrase || String(passphrase).length < 8) {
    throw new Error('Passphrase must be at least 8 characters. It is never stored with the backup.');
  }
  ensureDir(ENCRYPTED_BACKUP_DIR);

  const targets = [
    'jasper.db.json',
    'semantic_memory.json',
    'agent_permissions.json',
    'os3_settings.json',
    'os3_cameras.json',
    'os4_memory_v2.json',
    'os4_missions.json',
    'os4_workflows.json',
    'os4_plugins.json'
  ];

  const payloadObj = {
    createdAt: new Date().toISOString(),
    label,
    files: {}
  };
  for (const fname of targets) {
    const full = path.join(DATA_DIR, fname);
    if (fs.existsSync(full)) {
      payloadObj.files[fname] = fs.readFileSync(full, 'utf8');
    }
  }

  const plaintext = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(String(passphrase), salt, 32);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const bundle = Buffer.concat([
    Buffer.from('JBAK1'), // 5-byte magic header
    salt,                 // 16 bytes
    iv,                   // 12 bytes
    authTag,              // 16 bytes
    encrypted
  ]);

  const id = makeId('bak');
  const filename = `${id}.jbak`;
  const filePath = path.join(ENCRYPTED_BACKUP_DIR, filename);
  fs.writeFileSync(filePath, bundle);

  const sha256 = crypto.createHash('sha256').update(bundle).digest('hex');
  const meta = {
    id,
    label: String(label).slice(0, 80),
    filename,
    sizeBytes: bundle.length,
    fileCount: Object.keys(payloadObj.files).length,
    cipher: 'AES-256-GCM + scrypt',
    sha256,
    createdAt: payloadObj.createdAt
  };

  const list = listBackups();
  list.unshift(meta);
  writeJsonAtomic(BACKUP_META_FILE, list);
  return meta;
}

function verifyEncryptedBackup(id, passphrase = null) {
  const list = listBackups();
  const meta = list.find(b => b.id === id);
  if (!meta) throw new Error('Backup not found.');
  const filePath = path.join(ENCRYPTED_BACKUP_DIR, meta.filename);
  if (!fs.existsSync(filePath)) throw new Error('Encrypted backup file missing from disk.');

  const bundle = fs.readFileSync(filePath);
  const currentHash = crypto.createHash('sha256').update(bundle).digest('hex');
  const hashValid = currentHash === meta.sha256;

  let decryptValid = null;
  let fileCount = meta.fileCount;
  if (passphrase) {
    try {
      const magic = bundle.subarray(0, 5).toString('utf8');
      if (magic !== 'JBAK1') throw new Error('Invalid backup header');
      const salt = bundle.subarray(5, 21);
      const iv = bundle.subarray(21, 33);
      const authTag = bundle.subarray(33, 49);
      const enc = bundle.subarray(49);
      const key = crypto.scryptSync(String(passphrase), salt, 32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAuthTag(authTag);
      const dec = Buffer.concat([decipher.update(enc), decipher.final()]);
      const parsed = JSON.parse(dec.toString('utf8'));
      decryptValid = true;
      fileCount = Object.keys(parsed.files || {}).length;
    } catch {
      decryptValid = false;
    }
  }

  return { id, hashValid, decryptValid, fileCount, sizeBytes: bundle.length };
}

// ── TRUSTED PLUGIN MARKETPLACE (Feature 14) ──────────────────────────────────
const DEFAULT_PLUGINS = [
  { id: 'plg_openmeteo', name: 'Open-Meteo Atmospheric', category: 'Research', version: '1.2.0', permissions: ['network:public'], installed: true, enabled: true, desc: 'Free public weather, elevation & timezone telemetry (no API key).' },
  { id: 'plg_nasa_gibs', name: 'NASA GIBS / Worldview', category: 'Research', version: '1.1.0', permissions: ['network:public'], installed: true, enabled: true, desc: 'Public MODIS/VIIRS satellite imagery tile layers.' },
  { id: 'plg_osm_overpass', name: 'OpenStreetMap & Overpass', category: 'Research', version: '1.0.4', permissions: ['network:public'], installed: true, enabled: true, desc: 'Geocoding, reverse geocoding & public infrastructure queries.' },
  { id: 'plg_ollama', name: 'Ollama Local LLM Bridge', category: 'AI Models', version: '2.0.0', permissions: ['network:localhost'], installed: true, enabled: true, desc: 'Local offline LLM execution via workstation Ollama daemon.' },
  { id: 'plg_gemini', name: 'Google Gemini Cloud', category: 'AI Models', version: '2.5.0', permissions: ['network:cloud', 'secret:GEMINI_API_KEY'], installed: true, enabled: true, desc: 'Multimodal Gemini reasoning using your configured API key.' },
  { id: 'plg_spotify', name: 'Spotify Connect', category: 'Entertainment', version: '1.0.0', permissions: ['oauth:spotify'], installed: false, enabled: false, desc: 'Playback control & playlists (requires SPOTIFY_CLIENT_ID/SECRET).' },
  { id: 'plg_twilio', name: 'Twilio AI Telephony', category: 'Communication', version: '1.3.0', permissions: ['secret:TWILIO_AUTH_TOKEN'], installed: false, enabled: false, desc: 'Authorized PSTN receptionist & call screening (requires Twilio creds).' },
  { id: 'plg_sentinel_hub', name: 'ESA Copernicus Sentinel Hub', category: 'Security', version: '1.0.0', permissions: ['secret:SENTINEL_HUB_CLIENT_ID'], installed: false, enabled: false, desc: 'Licensed high-res Earth observation bands.' },
  { id: 'plg_github', name: 'GitHub Repository Connector', category: 'Coding', version: '1.0.0', permissions: ['oauth:github'], installed: false, enabled: false, desc: 'Repository insights, PR & issue tracking (read-only by default).' },
  { id: 'plg_homeassistant', name: 'Home Assistant Smart Home', category: 'Smart Home', version: '1.0.0', permissions: ['network:lan', 'secret:HA_TOKEN'], installed: false, enabled: false, desc: 'Authorized local smart-home device control.' },
  { id: 'plg_finance_csv', name: 'Bank Statement CSV Importer', category: 'Finance', version: '1.1.0', permissions: ['storage:local'], installed: true, enabled: true, desc: 'Local categorization for manual CSV statements.' },
  { id: 'plg_blender', name: 'Blender 3D Local Bridge', category: 'Creative Tools', version: '1.0.0', permissions: ['process:local_blender'], installed: false, enabled: false, desc: 'Desktop Blender script rendering & GLTF export.' }
];

function getPlugins() {
  const saved = readJson(PLUGINS_FILE, null);
  if (!Array.isArray(saved)) {
    writeJsonAtomic(PLUGINS_FILE, DEFAULT_PLUGINS);
    return DEFAULT_PLUGINS;
  }
  return saved;
}

function updatePlugin(id, patch = {}) {
  const list = getPlugins();
  const idx = list.findIndex(p => p.id === id);
  if (idx === -1) throw new Error('Plugin not found in trusted registry.');
  if (typeof patch.installed === 'boolean') {
    list[idx].installed = patch.installed;
    if (!patch.installed) list[idx].enabled = false;
  }
  if (typeof patch.enabled === 'boolean' && list[idx].installed) {
    list[idx].enabled = patch.enabled;
  }
  writeJsonAtomic(PLUGINS_FILE, list);
  return list[idx];
}

module.exports = {
  buildDigitalTwin,
  getLocalAiStatus,
  getContinuityState,
  pairContinuityDevice,
  revokeContinuityDevice,
  syncSharedContext,
  getWatchtowerSnapshot,
  getLabExperiments,
  runLabExperiment,
  listBackups,
  createEncryptedBackup,
  verifyEncryptedBackup,
  getPlugins,
  updatePlugin
};
