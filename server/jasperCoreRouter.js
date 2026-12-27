/**
 * J.A.S.P.E.R. OS 3.0 — Central Orchestrator Router (JASPER CORE)
 *
 * Modular Express router exposing unified OS 3.0 endpoints without
 * disturbing any existing J.A.S.P.E.R. backend routes.
 *
 * Coordinates 3 specialized AI agents:
 *   - automation   (Coding, desktop/device control, files, workflows, comms)
 *   - intelligence (Chat, voice, knowledge, daily briefing, creative, 3D, lifestyle)
 *   - sentinel     (Cybersecurity, hardware health, personal safety, OSINT, Argos Atlas, authorized cameras)
 *
 * Enforces 4-Level Autonomy & Permission System backend-side:
 *   L1: Read-only         -> auto-executes
 *   L2: Reversible        -> auto-executes if global maxAutoExecuteLevel >= 2, else confirms
 *   L3: Sensitive         -> always requires user confirmation token
 *   L4: Critical          -> requires explicit approval + critical_verified flag
 */

const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DATA_DIR = path.join(__dirname, 'data');
const ACTIVITY_LOG_FILE = path.join(DATA_DIR, 'os3_activity_log.json');
const CAMERAS_FILE = path.join(DATA_DIR, 'os3_cameras.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'os3_settings.json');
const WORKSPACE_ROOT = path.resolve(__dirname, '..');

const MAX_ACTIVITY_ENTRIES = 500;
const CONFIRM_TOKEN_TTL_MS = 5 * 60 * 1000; // 5 minutes

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function getActivityLog() {
  const data = readJsonFile(ACTIVITY_LOG_FILE, []);
  return Array.isArray(data) ? data : [];
}

function appendActivityLog(entry) {
  const log = getActivityLog();
  const record = {
    id: `act_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...entry
  };
  log.unshift(record);
  if (log.length > MAX_ACTIVITY_ENTRIES) {
    log.length = MAX_ACTIVITY_ENTRIES;
  }
  writeJsonFile(ACTIVITY_LOG_FILE, log);
  return record;
}

const DEFAULT_SETTINGS = {
  theme: 'obsidian-os3',
  autonomyLevel: 1, // L1 auto by default (read-only)
  agentsEnabled: {
    automation: true,
    intelligence: true,
    sentinel: true
  },
  preferredModels: {
    automation: 'auto',
    intelligence: 'auto',
    sentinel: 'auto'
  },
  voiceEnabled: true,
  wakeWordEnabled: false,
  autoRouteAgents: true
};

function getSettings() {
  const saved = readJsonFile(SETTINGS_FILE, {});
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    agentsEnabled: {
      ...DEFAULT_SETTINGS.agentsEnabled,
      ...(saved.agentsEnabled || {})
    },
    preferredModels: {
      ...DEFAULT_SETTINGS.preferredModels,
      ...(saved.preferredModels || {})
    }
  };
}

function getDefaultCameras() {
  return [
    {
      id: 'cam_local_webcam',
      name: 'Local Workstation Camera',
      type: 'device_webcam',
      category: 'personal',
      location: 'This Device (Requires Browser Permission)',
      feedUrl: '',
      source: 'Browser MediaDevices API',
      authorized: true,
      isBuiltin: true,
      notes: 'Runs locally inside your browser with explicit camera permission. Never streams externally.',
      addedAt: new Date().toISOString()
    }
  ];
}

function getCameras() {
  const saved = readJsonFile(CAMERAS_FILE, null);
  if (!Array.isArray(saved) || saved.length === 0) {
    const defaults = getDefaultCameras();
    writeJsonFile(CAMERAS_FILE, defaults);
    return defaults;
  }
  return saved;
}

function isSafeCameraUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (trimmed.length > 512) return false;
  try {
    const parsed = new URL(trimmed);
    return ['http:', 'https:', 'rtsp:', 'rtsps:'].includes(parsed.protocol);
  } catch {
    return false;
  }
}

/**
 * 4-Level Autonomy Policy Classifier
 */
function classifyActionLevel(actionId) {
  const LEVELS = {
    'telemetry:read': { level: 1, label: 'L1 Read-Only' },
    'security:audit': { level: 1, label: 'L1 Read-Only' },
    'osint:query': { level: 1, label: 'L1 Read-Only' },
    'files:preview_organize': { level: 1, label: 'L1 Read-Only' },
    'intelligence:chat': { level: 1, label: 'L1 Read-Only' },
    'studio:open_3d': { level: 1, label: 'L1 Read-Only' },
    'studio:open_creative': { level: 1, label: 'L1 Read-Only' },
    'atlas:open': { level: 1, label: 'L1 Read-Only' },
    'files:organize_apply': { level: 2, label: 'L2 Reversible' },
    'device:command': { level: 2, label: 'L2 Reversible' },
    'workflow:run': { level: 2, label: 'L2 Reversible' },
    'comms:send_message': { level: 3, label: 'L3 Sensitive' },
    'code:execute': { level: 3, label: 'L3 Sensitive' },
    'files:delete': { level: 4, label: 'L4 Critical' },
    'security:modify_config': { level: 4, label: 'L4 Critical' },
    'system:power': { level: 4, label: 'L4 Critical' },
    'finance:transaction': { level: 4, label: 'L4 Critical' }
  };
  return LEVELS[actionId] || { level: 2, label: 'L2 Reversible' };
}

/**
 * JASPER CORE Multi-Agent Intent Decomposer
 * Decomposes a natural-language directive into 1+ agent subtasks with handoffs.
 */
function decomposeDirective(message, manualAgent = null) {
  const text = String(message || '').trim();
  const lower = text.toLowerCase();
  const subtasks = [];
  let handoff = null;

  const isForced = ['automation', 'intelligence', 'sentinel'].includes(manualAgent);

  // Detect Intelligence / Studio triggers first so creative prompts like "3D model of a security drone" stay in Intelligence/3D Studio
  const wants3D = /\b(3d model|3d drone|blender|hologram|3d studio|mesh|gltf|glb|wireframe)\b/i.test(lower);
  const wantsCreative = /\b(generate image|create image|draw |thumbnail|youtube video|video studio|text[- ]to[- ]video|text[- ]to[- ]image)\b/i.test(lower);

  // Detect Sentinel triggers
  const isPureDesignPrompt = (wants3D || wantsCreative) && !/\b(check|audit|scan|monitor|inspect|report|verify|diagnose)\b/i.test(lower);
  const wantsSecurity = !isPureDesignPrompt && /\b(security|audit|vulnerability|malware|phishing|firewall|threat|intrusion|laptop security|system health|suspicious|usb|hardware health|port scan|cve|breach)\b/i.test(lower);
  const wantsOsintOrAtlas = /\b(osint|argos|atlas|satellite|geospatial|gps|coordinates|ndvi|wildfire|map|iss|recon|domain intel|ip intel)\b/i.test(lower);
  const wantsCamera = /\b(cctv|camera|traffic cam|surveillance|webcam|motion detect|vision sentinel)\b/i.test(lower);

  // Detect Automation triggers
  const wantsFileOrg = /\b(organi[sz]e|sort downloads|clean downloads|downloads folder|list files|disk usage|storage|duplicate files|file explorer)\b/i.test(lower);
  const wantsFileDelete = /\b(delete file|remove file|wipe|erase)\b/i.test(lower);
  const wantsCode = /\b(run code|execute code|compile|sandbox|debug code|code studio|terminal)\b/i.test(lower);
  const wantsDevice = /\b(smart tv|jio stb|android|adb|turn on|turn off|volume|mute|launch app|open app|shutdown|restart|reboot|pc control|smart home)\b/i.test(lower);
  const wantsSendMsg = /\b(send message|send email|send whatsapp|auto[- ]?reply|text |sms )\b/i.test(lower);
  const wantsWorkflow = /\b(workflow|routine|morning routine|automate|schedule task)\b/i.test(lower);

  // Detect Critical Financial / Security Config
  const wantsFinanceTx = /\b(transfer money|send money|buy stock|sell stock|buy crypto|execute trade|pay )\b/i.test(lower);
  const wantsSecConfig = /\b(disable firewall|turn off firewall|change security|reset permissions|unlock all)\b/i.test(lower);

  // (wants3D and wantsCreative detected above for clean routing)

  // Critical Level 4 actions first
  if (wantsSecConfig) {
    subtasks.push({
      id: 'st_sec_cfg',
      agent: 'sentinel',
      action: 'security:modify_config',
      description: 'Modify security/firewall configuration (Critical action)',
      ...classifyActionLevel('security:modify_config')
    });
  }
  if (wantsFinanceTx) {
    subtasks.push({
      id: 'st_fin_tx',
      agent: 'intelligence',
      action: 'finance:transaction',
      description: 'Financial transaction/trade request (Blocked pending explicit Level 4 approval)',
      ...classifyActionLevel('finance:transaction')
    });
  }
  if (wantsFileDelete) {
    subtasks.push({
      id: 'st_file_del',
      agent: 'automation',
      action: 'files:delete',
      description: 'Delete file(s) from workspace (Critical action)',
      ...classifyActionLevel('files:delete')
    });
  }

  // Sentinel subtasks
  if (wantsSecurity) {
    subtasks.push({
      id: 'st_sec_audit',
      agent: 'sentinel',
      action: 'security:audit',
      description: 'Inspect host telemetry, memory, firewall policy, and sandbox isolation status',
      ...classifyActionLevel('security:audit')
    });
  }
  if (wantsOsintOrAtlas) {
    subtasks.push({
      id: 'st_osint',
      agent: 'sentinel',
      action: 'atlas:open',
      description: 'Query ARGOS ATLAS / OSINT telemetry and satellite catalog readiness',
      ...classifyActionLevel('atlas:open')
    });
    handoff = handoff || { tab: 'atlas', label: 'Open ARGOS ATLAS' };
  }
  if (wantsCamera) {
    subtasks.push({
      id: 'st_camera',
      agent: 'sentinel',
      action: 'telemetry:read',
      description: 'Retrieve authorized CCTV & traffic camera registry',
      ...classifyActionLevel('telemetry:read')
    });
    handoff = handoff || { tab: 'sentinel', subview: 'cameras', label: 'Open Camera Intelligence' };
  }

  // Automation subtasks
  if (wantsFileOrg) {
    subtasks.push({
      id: 'st_files',
      agent: 'automation',
      action: 'files:preview_organize',
      description: 'Scan accessible workspace directory and prepare safe categorization preview',
      ...classifyActionLevel('files:preview_organize')
    });
  }
  if (wantsCode) {
    const isExec = /\b(run|execute|eval)\b/i.test(lower);
    subtasks.push({
      id: 'st_code',
      agent: 'automation',
      action: isExec ? 'code:execute' : 'telemetry:read',
      description: isExec
        ? 'Check isolated sandbox runner (code execution requires verified external Docker runner)'
        : 'Inspect Code Studio & isolated sandbox status',
      ...classifyActionLevel(isExec ? 'code:execute' : 'telemetry:read')
    });
    handoff = handoff || { tab: 'automation', subview: 'codeStudio', label: 'Open Code Studio' };
  }
  if (wantsDevice) {
    const isPower = /\b(shutdown|restart|reboot|power off)\b/i.test(lower);
    subtasks.push({
      id: 'st_device',
      agent: 'automation',
      action: isPower ? 'system:power' : 'device:command',
      description: isPower ? 'Power control request (Critical action)' : 'Check device ecosystem & prepare device command',
      ...classifyActionLevel(isPower ? 'system:power' : 'device:command')
    });
  }
  if (wantsSendMsg) {
    subtasks.push({
      id: 'st_comms',
      agent: 'automation',
      action: 'comms:send_message',
      description: 'External message / email dispatch (Requires confirmation)',
      ...classifyActionLevel('comms:send_message')
    });
  }
  if (wantsWorkflow) {
    subtasks.push({
      id: 'st_workflow',
      agent: 'automation',
      action: 'workflow:run',
      description: 'Prepare automation workflow execution',
      ...classifyActionLevel('workflow:run')
    });
  }

  // Intelligence / Creative / 3D Studio subtasks
  if (wants3D) {
    subtasks.push({
      id: 'st_3d',
      agent: 'intelligence',
      action: 'studio:open_3d',
      description: 'Generate 3D design brief & route directly to 3D Studio',
      ...classifyActionLevel('studio:open_3d')
    });
    handoff = { tab: 'studio3d', prompt: text, label: 'Open 3D Studio' };
  }
  if (wantsCreative) {
    subtasks.push({
      id: 'st_creative',
      agent: 'intelligence',
      action: 'studio:open_creative',
      description: 'Prepare creative media brief & route to Creative Studio',
      ...classifyActionLevel('studio:open_creative')
    });
    handoff = handoff || { tab: 'creative', prompt: text, label: 'Open Creative Studio' };
  }

  // Default: Intelligence conversational assistant (also runs alongside studio requests)
  if (subtasks.length === 0 || (isForced && manualAgent === 'intelligence' && subtasks.every(s => s.agent !== 'intelligence'))) {
    subtasks.push({
      id: 'st_intel_chat',
      agent: isForced ? manualAgent : 'intelligence',
      action: 'intelligence:chat',
      description: `Process request with ${(isForced ? manualAgent : 'intelligence').toUpperCase()} AI reasoning`,
      ...classifyActionLevel('intelligence:chat')
    });
  }

  const primaryAgent = isForced ? manualAgent : subtasks[0].agent;
  const uniqueAgents = [...new Set(subtasks.map(s => s.agent))];

  return {
    primaryAgent,
    involvedAgents: uniqueAgents,
    isMultiAgent: uniqueAgents.length > 1,
    subtasks,
    handoff
  };
}

/**
 * Factory creating the Express Router with references to existing server singletons
 */
function createJasperCoreRouter(deps = {}) {
  const {
    agentEngine,
    dbManager,
    vectorMemory,
    codeSandboxEngine,
    permissionLayer,
    tvController,
    phoneController,
    ollamaBridge,
    satelliteService,
    osintService,
    busyModeEngine
  } = deps;

  const router = express.Router();
  const pendingConfirmations = new Map();

  // Periodic cleanup of expired confirmation tokens
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, item] of pendingConfirmations.entries()) {
      if (now > item.expiresAt) {
        pendingConfirmations.delete(token);
      }
    }
  }, 60000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  function buildIntegrationStatus() {
    const geminiEnvKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '';
    const hasGemini = Boolean(geminiEnvKey.trim().length > 10);
    const hasOpenAi = Boolean(process.env.OPENAI_API_KEY && process.env.OPENAI_API_KEY.trim().length > 10);
    const hasTwilio = Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN);
    const hasSpotify = Boolean(process.env.SPOTIFY_CLIENT_ID && process.env.SPOTIFY_CLIENT_SECRET);
    const hasWeatherKey = Boolean(process.env.OPENWEATHER_API_KEY);
    const hasSentinelHub = Boolean(process.env.SENTINEL_HUB_CLIENT_ID || process.env.COPERNICUS_CLIENT_ID);
    const hasNasaKey = Boolean(process.env.NASA_API_KEY);
    const hasSandboxRunner = Boolean(process.env.JASPER_SANDBOX_RUNNER_URL && process.env.JASPER_SANDBOX_RUNNER_KEY);
    const sandboxStatus = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
    const isCloud = Boolean(process.env.RENDER || process.env.NODE_ENV === 'production');

    return [
      {
        id: 'gemini',
        name: 'Google Gemini Cloud',
        agent: 'intelligence',
        category: 'AI Models',
        status: hasGemini ? 'configured' : 'user_key_required',
        detail: hasGemini
          ? `Server-side Gemini API key configured (${process.env.GEMINI_API_KEY ? 'GEMINI_API_KEY' : 'GOOGLE_API_KEY'}).`
          : 'No server key set. Configure GOOGLE_API_KEY or GEMINI_API_KEY on server, or supply a key in Settings.'
      },
      {
        id: 'ollama',
        name: 'Ollama Local LLM',
        agent: 'intelligence',
        category: 'AI Models',
        status: isCloud ? 'local_only' : 'local_ready',
        detail: isCloud
          ? 'Local Ollama requires a local desktop workstation running Ollama.'
          : 'Connects to local Ollama server at http://localhost:11434 when running.'
      },
      {
        id: 'openai',
        name: 'OpenAI-Compatible API',
        agent: 'intelligence',
        category: 'AI Models',
        status: hasOpenAi ? 'configured' : 'requires_credentials',
        detail: hasOpenAi ? 'Configured via OPENAI_API_KEY.' : 'Optional: set OPENAI_API_KEY in server environment.'
      },
      {
        id: 'sandbox_runner',
        name: 'Isolated Code Sandbox Runner',
        agent: 'automation',
        category: 'Security & Execution',
        status: sandboxStatus.enabled ? 'configured' : 'disabled_by_policy',
        detail: sandboxStatus.message || 'Production code execution is disabled fail-closed until a verified Docker/microVM runner is connected.'
      },
      {
        id: 'nasa_gibs',
        name: 'NASA GIBS / Worldview Satellite',
        agent: 'sentinel',
        category: 'OSINT & Geospatial',
        status: 'configured',
        detail: hasNasaKey
          ? 'NASA Earthdata/API key configured + free public GIBS tile layers active.'
          : 'Public NASA GIBS MODIS & VIIRS tile feeds active (no key required).'
      },
      {
        id: 'osm_overpass',
        name: 'OpenStreetMap / Overpass / Open-Meteo',
        agent: 'sentinel',
        category: 'OSINT & Geospatial',
        status: 'configured',
        detail: 'Public geographic, elevation, infrastructure, and weather APIs active (no key required).'
      },
      {
        id: 'sentinel_hub',
        name: 'ESA Copernicus / Sentinel Hub',
        agent: 'sentinel',
        category: 'OSINT & Geospatial',
        status: hasSentinelHub ? 'configured' : 'requires_credentials',
        detail: hasSentinelHub ? 'Copernicus/Sentinel Hub credentials detected.' : 'Optional: set SENTINEL_HUB_CLIENT_ID / COPERNICUS_CLIENT_ID for licensed high-res bands.'
      },
      {
        id: 'weather_api',
        name: 'Weather Intelligence',
        agent: 'intelligence',
        category: 'Daily Assistant',
        status: 'configured',
        detail: hasWeatherKey ? 'OpenWeather key configured + Open-Meteo public fallback.' : 'Using free Open-Meteo public forecast API (no key required).'
      },
      {
        id: 'twilio',
        name: 'Twilio AI Telephony',
        agent: 'automation',
        category: 'Communications',
        status: hasTwilio ? 'configured' : 'requires_credentials',
        detail: hasTwilio ? 'Twilio credentials configured.' : 'Optional: set TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN for PSTN calls.'
      },
      {
        id: 'spotify',
        name: 'Spotify Connect',
        agent: 'intelligence',
        category: 'Entertainment',
        status: hasSpotify ? 'configured' : 'requires_credentials',
        detail: hasSpotify ? 'Spotify API configured.' : 'Optional: set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET.'
      },
      {
        id: 'adb_phone',
        name: 'Android ADB Device Link',
        agent: 'automation',
        category: 'Devices',
        status: isCloud ? 'local_only' : 'local_ready',
        detail: isCloud ? 'Wireless ADB requires local LAN workstation.' : 'Ready to pair authorized Android devices on local network.'
      },
      {
        id: 'smart_tv',
        name: 'Smart TV / JioFiber STB',
        agent: 'automation',
        category: 'Devices',
        status: isCloud ? 'local_only' : 'local_ready',
        detail: isCloud ? 'TV LAN control requires local workstation bridge.' : 'Configured for authorized LAN Smart TV & STB control.'
      },
      {
        id: 'blender_3d',
        name: 'Blender 3D Bridge',
        agent: 'intelligence',
        category: 'Creative & 3D',
        status: isCloud ? 'browser_only' : 'local_ready',
        detail: isCloud
          ? 'Interactive Three.js 3D viewport works in browser; local Blender rendering requires desktop host.'
          : 'Three.js viewport active + local Blender bridge ready when installed.'
      },
      {
        id: 'camera_intel',
        name: 'Authorized CCTV / Traffic Feeds',
        agent: 'sentinel',
        category: 'Physical Security',
        status: 'configured',
        detail: 'Local device webcam (consent-gated) + user-authorized RTSP/HLS/public traffic feed registry active.'
      },
      {
        id: 'external_gen_video',
        name: 'External Video/3D Diffusion APIs',
        agent: 'intelligence',
        category: 'Creative & 3D',
        status: hasOpenAi || hasGemini ? 'partial' : 'requires_credentials',
        detail: 'Browser procedural shader studio & script pipeline active. External photorealistic video/mesh diffusion APIs require provider credentials.'
      }
    ];
  }

  function buildDevicesSnapshot(reqIp) {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const isCloud = Boolean(process.env.RENDER);
    const devices = [
      {
        id: 'host_node',
        name: isCloud ? 'J.A.S.P.E.R. Cloud Worker (Render)' : `Primary Workstation (${os.hostname()})`,
        category: os.platform() === 'win32' ? 'windows' : 'linux',
        status: 'online',
        connection: isCloud ? 'Cloud Runtime' : 'Local Host',
        ip: isCloud ? 'Managed Cloud Proxy' : (reqIp || '127.0.0.1'),
        cpuCores: os.cpus().length,
        ramUsedPct: Math.round((usedMem / totalMem) * 100),
        ramTotalGb: +(totalMem / (1024 ** 3)).toFixed(1),
        uptimeSec: Math.round(os.uptime()),
        authorized: true
      }
    ];

    try {
      const tvStatus = tvController?.getConfig?.() || null;
      if (tvStatus && (tvStatus.tvIp || tvStatus.jioStbIp)) {
        devices.push({
          id: 'smart_tv_stb',
          name: 'Living Room TV / JioFiber STB',
          category: 'smart_tv',
          status: isCloud ? 'lan_bridge_needed' : 'configured',
          connection: 'LAN Controller',
          ip: tvStatus.activeTarget === 'jio_stb' ? tvStatus.jioStbIp : tvStatus.tvIp,
          authorized: true
        });
      }
    } catch {}

    try {
      const phoneConnected = phoneController?.isConnected ? Boolean(phoneController.isConnected()) : false;
      devices.push({
        id: 'android_companion',
        name: 'Authorized Android Companion',
        category: 'android',
        status: phoneConnected ? 'online' : (isCloud ? 'lan_bridge_needed' : 'standby'),
        connection: 'ADB / Companion App',
        authorized: true
      });
    } catch {}

    return devices;
  }

  function safeMemoryCount(userId) {
    try {
      if (vectorMemory?.getAll) {
        const list = vectorMemory.getAll(userId);
        if (Array.isArray(list)) return list.length;
      }
      if (dbManager?.getMemories) {
        const list = dbManager.getMemories(userId);
        if (Array.isArray(list)) return list.length;
      }
    } catch {}
    return 0;
  }

  function safePreviewWorkspaceFiles() {
    try {
      const entries = fs.readdirSync(WORKSPACE_ROOT, { withFileTypes: true });
      const blocked = [/^\.env/i, /\.pem$/i, /\.key$/i, /id_rsa/i, /\.wwebjs_auth/i, /^node_modules$/i, /^\.git$/i];
      const safe = entries
        .filter(e => !blocked.some(rx => rx.test(e.name)))
        .map(e => ({ name: e.name, type: e.isDirectory() ? 'directory' : 'file' }));
      const dirs = safe.filter(x => x.type === 'directory').length;
      const files = safe.filter(x => x.type === 'file').length;
      return {
        root: path.basename(WORKSPACE_ROOT),
        totalEntries: safe.length,
        directories: dirs,
        files,
        sample: safe.slice(0, 12)
      };
    } catch (err) {
      return { error: err.message, totalEntries: 0 };
    }
  }

  async function executeSubtask(subtask, context) {
    const { message, userId, reqIp } = context;

    if (subtask.agent === 'sentinel' && subtask.action === 'security:audit') {
      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedPct = Math.round(((totalMem - freeMem) / totalMem) * 100);
      const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
      const permCfg = permissionLayer?.getConfig?.() || { global_settings: { maxAutoExecuteLevel: 1 } };
      const cameras = getCameras();
      const alertStatus = usedPct > 90 ? 'ELEVATED_MEMORY_PRESSURE' : 'NOMINAL';
      return {
        summary: `Security Audit (${alertStatus}): Host ${os.platform()}/${os.arch()} online, RAM usage ${usedPct}%, Sandbox runner=${sandbox.enabled ? 'connected' : 'disabled fail-closed'}, Max auto-execute=L${permCfg.global_settings?.maxAutoExecuteLevel ?? 1}, Authorized cameras=${cameras.length}.`,
        data: {
          status: alertStatus,
          platform: os.platform(),
          arch: os.arch(),
          ramUsedPct: usedPct,
          cpuCores: os.cpus().length,
          uptimeSec: Math.round(os.uptime()),
          sandboxEnabled: sandbox.enabled,
          sandboxMode: sandbox.mode,
          maxAutoExecuteLevel: permCfg.global_settings?.maxAutoExecuteLevel ?? 1,
          authorizedCameras: cameras.length
        }
      };
    }

    if (subtask.action === 'atlas:open') {
      const satStatus = satelliteService?.getStatus?.() || { status: 'online' };
      return {
        summary: `ARGOS ATLAS Ready: NASA GIBS MODIS/VIIRS public layers, OpenStreetMap/Overpass vector infrastructure, and Open-Meteo elevation/weather endpoints are accessible. Handing off to ARGOS ATLAS workspace.`,
        data: { satelliteService: satStatus }
      };
    }

    if (subtask.agent === 'sentinel' && subtask.action === 'telemetry:read') {
      const cameras = getCameras();
      return {
        summary: `Camera Intelligence Registry: ${cameras.length} authorized source(s) registered. Zero unauthorized or unauthenticated feeds are accessed.`,
        data: { cameras: cameras.map(c => ({ id: c.id, name: c.name, type: c.type, category: c.category })) }
      };
    }

    if (subtask.agent === 'automation' && subtask.action === 'files:preview_organize') {
      const preview = safePreviewWorkspaceFiles();
      return {
        summary: `Workspace Scan (Read-Only Preview): Found ${preview.directories ?? 0} directories and ${preview.files ?? 0} files inside '${preview.root || 'workspace'}'. Open File Explorer to inspect or confirm file actions. Note: Sensitive files (.env, keys, auth stores) are strictly excluded.`,
        data: preview
      };
    }

    if (subtask.agent === 'automation' && subtask.action === 'code:execute') {
      const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
      return {
        summary: sandbox.enabled
          ? 'Isolated sandbox runner is connected and ready for approved execution in Code Studio.'
          : `Code Execution Blocked (Fail-Closed Policy): ${sandbox.message}`,
        data: sandbox
      };
    }

    if (subtask.agent === 'automation' && subtask.action === 'telemetry:read') {
      const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
      return {
        summary: `Code Studio Status: Sandbox mode '${sandbox.mode}' (${sandbox.enabled ? 'Enabled' : 'Disabled fail-closed for security'}).`,
        data: sandbox
      };
    }

    if (subtask.agent === 'automation' && subtask.action === 'device:command') {
      const devices = buildDevicesSnapshot(reqIp);
      return {
        summary: `Device Ecosystem: ${devices.length} device entry/entries available. Use the Automation workspace to dispatch authorized commands to paired local devices.`,
        data: { devices }
      };
    }

    if (subtask.agent === 'automation' && subtask.action === 'workflow:run') {
      return {
        summary: `Automation workflow queued for review inside the Automation Studio. Configure triggers and routines explicitly before enabling automatic runs.`,
        data: { ready: true }
      };
    }

    if (subtask.action === 'studio:open_3d') {
      return {
        summary: `Routed 3D design request to Intelligence -> 3D Studio. Interactive Three.js hologram viewport is ready; local Blender export requires Blender installed on your desktop host.`,
        data: { studio: '3d', prompt: message }
      };
    }

    if (subtask.action === 'studio:open_creative') {
      return {
        summary: `Routed creative generation brief to Intelligence -> Creative Studio. Live external image/video APIs depend on your configured provider keys.`,
        data: { studio: 'creative', prompt: message }
      };
    }

    // Default: real Intelligence engine query
    if (agentEngine?.processQuery) {
      try {
        const result = await agentEngine.processQuery({
          query: message,
          model: 'gemini-2.5-flash',
          userId: userId || 'jwalant'
        });
        const text = (result?.response || result?.text || '').trim();
        if (text) {
          return { summary: text, data: { source: 'agentEngine' } };
        }
      } catch (err) {
        return {
          summary: `Intelligence engine encountered a temporary error (${err.message}). Verify your AI provider key in Settings or try again.`,
          data: { source: 'error', error: err.message }
        };
      }
    }

    return {
      summary: `Directive registered by ${subtask.agent.toUpperCase()} agent: "${message}". Configure Gemini API key or Ollama in Settings for full LLM reasoning.`,
      data: { source: 'fallback' }
    };
  }

  // ── 1. Unified OS 3.0 Status ────────────────────────────────────────────────
  router.get('/status', (req, res) => {
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const usedMem = totalMem - freeMem;
    const settings = getSettings();
    const permCfg = permissionLayer?.getConfig?.() || { global_settings: { maxAutoExecuteLevel: 1 } };
    const sandbox = codeSandboxEngine?.getStatus?.() || { enabled: false, mode: 'disabled' };
    const integrations = buildIntegrationStatus();
    const devices = buildDevicesSnapshot(req.ip);
    const cameras = getCameras();
    const activity = getActivityLog();
    const userId = req.userId || 'jwalant';

    res.json({
      success: true,
      osVersion: '3.0.0',
      codename: 'JASPER CORE',
      status: 'OPERATIONAL',
      environment: process.env.RENDER ? 'render-cloud' : (process.env.NODE_ENV || 'development'),
      timestamp: new Date().toISOString(),
      system: {
        platform: os.platform(),
        arch: os.arch(),
        hostname: os.hostname(),
        uptimeSec: Math.round(os.uptime()),
        cpuCores: os.cpus().length,
        cpuModel: os.cpus()[0]?.model || 'Host CPU',
        ramTotalGb: +(totalMem / (1024 ** 3)).toFixed(2),
        ramUsedGb: +(usedMem / (1024 ** 3)).toFixed(2),
        ramUsedPct: Math.round((usedMem / totalMem) * 100)
      },
      agents: {
        automation: {
          id: 'automation',
          name: 'JASPER Automation',
          role: 'Engineering, Automation & System Operations',
          status: settings.agentsEnabled.automation ? 'online' : 'paused',
          sandboxEnabled: sandbox.enabled,
          sandboxMode: sandbox.mode,
          deviceCount: devices.length,
          recentTasks: activity.filter(a => a.primaryAgent === 'automation' || (a.involvedAgents || []).includes('automation')).length
        },
        intelligence: {
          id: 'intelligence',
          name: 'JASPER Intelligence',
          role: 'Personal AI, Knowledge, Creativity & Everyday Assistance',
          status: settings.agentsEnabled.intelligence ? 'online' : 'paused',
          providerReady: Boolean(process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || process.env.OPENAI_API_KEY),
          memoryCount: safeMemoryCount(userId),
          recentTasks: activity.filter(a => a.primaryAgent === 'intelligence' || (a.involvedAgents || []).includes('intelligence')).length
        },
        sentinel: {
          id: 'sentinel',
          name: 'JASPER Sentinel',
          role: 'Cybersecurity, Physical Security & OSINT Intelligence',
          status: settings.agentsEnabled.sentinel ? 'online' : 'paused',
          posture: Math.round((usedMem / totalMem) * 100) > 90 ? 'ELEVATED' : 'SECURE',
          cameraCount: cameras.length,
          recentTasks: activity.filter(a => a.primaryAgent === 'sentinel' || (a.involvedAgents || []).includes('sentinel')).length
        }
      },
      permissions: {
        maxAutoExecuteLevel: settings.autonomyLevel ?? permCfg.global_settings?.maxAutoExecuteLevel ?? 1,
        pendingApprovals: pendingConfirmations.size,
        levels: [
          { level: 1, name: 'Read-Only', policy: 'Auto-execute' },
          { level: 2, name: 'Reversible', policy: 'Configurable' },
          { level: 3, name: 'Sensitive', policy: 'Confirmation required' },
          { level: 4, name: 'Critical', policy: 'Explicit approval + security check' }
        ]
      },
      counts: {
        devices: devices.length,
        cameras: cameras.length,
        memories: safeMemoryCount(userId),
        integrationsConfigured: integrations.filter(i => i.status === 'configured').length,
        integrationsTotal: integrations.length,
        activityEntries: activity.length
      },
      sandbox,
      integrationsSummary: {
        configured: integrations.filter(i => i.status === 'configured').length,
        requiresCredentials: integrations.filter(i => i.status === 'requires_credentials' || i.status === 'user_key_required').length,
        disabledByPolicy: integrations.filter(i => i.status === 'disabled_by_policy').length
      }
    });
  });

  // ── 2. JASPER CORE Orchestrator ─────────────────────────────────────────────
  router.post('/orchestrate', async (req, res) => {
    try {
      const { message, session_id = 'default', manual_agent = null, confirmation_token = null, critical_verified = false } = req.body || {};
      if (!message || typeof message !== 'string' || !message.trim()) {
        return res.status(400).json({ success: false, error: 'Directive message is required.' });
      }

      const settings = getSettings();
      const userId = req.userId || 'jwalant';
      const maxAutoLevel = Math.min(2, Math.max(1, Number(settings.autonomyLevel) || 1)); // Never allow auto-exec of L3/L4

      // If user sent a confirmation_token, verify it properly
      if (confirmation_token) {
        const pending = pendingConfirmations.get(confirmation_token);
        if (!pending) {
          return res.status(403).json({ success: false, error: 'Invalid or expired confirmation token.' });
        }
        if (pending.highestLevel >= 4 && !critical_verified) {
          return res.status(403).json({ success: false, error: 'Level 4 critical action requires explicit security verification (critical_verified: true).' });
        }
        pendingConfirmations.delete(confirmation_token);
      }

      const plan = decomposeDirective(message, manual_agent);
      const disabledAgents = plan.involvedAgents.filter(a => settings.agentsEnabled[a] === false);
      if (disabledAgents.length > 0) {
        return res.status(403).json({
          success: false,
          error: `Agent(s) disabled in Settings: ${disabledAgents.join(', ')}. Re-enable them in Settings to run this request.`
        });
      }

      const highestLevel = Math.max(...plan.subtasks.map(s => s.level));
      const needsApproval = !confirmation_token && highestLevel > maxAutoLevel;

      if (needsApproval) {
        const token = crypto.randomBytes(18).toString('hex');
        const planId = `plan_${Date.now()}`;
        const status = highestLevel >= 4 ? 'awaiting_critical_approval' : 'awaiting_confirmation';
        pendingConfirmations.set(token, {
          planId,
          message: message.trim(),
          session_id,
          manual_agent,
          plan,
          highestLevel,
          userId,
          expiresAt: Date.now() + CONFIRM_TOKEN_TTL_MS
        });

        appendActivityLog({
          planId,
          sessionId: session_id,
          message: message.trim(),
          primaryAgent: plan.primaryAgent,
          involvedAgents: plan.involvedAgents,
          highestLevel,
          status,
          summary: `Paused at Level ${highestLevel} permission gate awaiting user approval.`
        });

        return res.json({
          success: true,
          plan_id: planId,
          status,
          highest_level: highestLevel,
          requires_critical_verification: highestLevel >= 4,
          confirmation_token: token,
          expires_in_seconds: CONFIRM_TOKEN_TTL_MS / 1000,
          primary_agent: plan.primaryAgent,
          involved_agents: plan.involvedAgents,
          is_multi_agent: plan.isMultiAgent,
          subtasks: plan.subtasks,
          handoff: plan.handoff,
          final_response: highestLevel >= 4
            ? `CRITICAL APPROVAL REQUIRED (Level 4): "${message.trim()}" touches protected operations (${plan.subtasks.filter(s => s.level >= 4).map(s => s.action).join(', ')}). Explicit confirmation and security verification are required before proceeding.`
            : `APPROVAL REQUIRED (Level ${highestLevel}): "${message.trim()}" requires your confirmation before executing (${plan.subtasks.filter(s => s.level > maxAutoLevel).map(s => s.action).join(', ')}).`
        });
      }

      // Execute all subtasks
      const executedSubtasks = [];
      for (const subtask of plan.subtasks) {
        const output = await executeSubtask(subtask, { message: message.trim(), userId, reqIp: req.ip });
        executedSubtasks.push({
          ...subtask,
          status: 'completed',
          result: output.summary,
          data: output.data
        });
      }

      const finalResponse = executedSubtasks.length === 1
        ? executedSubtasks[0].result
        : executedSubtasks.map(s => `**[${s.agent.toUpperCase()} · ${s.label}]**\n${s.result}`).join('\n\n');

      const planId = `plan_${Date.now()}`;
      appendActivityLog({
        planId,
        sessionId: session_id,
        message: message.trim(),
        primaryAgent: plan.primaryAgent,
        involvedAgents: plan.involvedAgents,
        highestLevel,
        status: 'completed',
        isMultiAgent: plan.isMultiAgent,
        handoffTab: plan.handoff?.tab || null,
        summary: executedSubtasks.map(s => `[${s.agent}] ${s.action}`).join(' + ')
      });

      res.json({
        success: true,
        plan_id: planId,
        status: 'completed',
        highest_level: highestLevel,
        primary_agent: plan.primaryAgent,
        involved_agents: plan.involvedAgents,
        is_multi_agent: plan.isMultiAgent,
        subtasks: executedSubtasks,
        handoff: plan.handoff,
        final_response: finalResponse
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 3. Confirm Pending Level 2/3/4 Action ───────────────────────────────────
  router.post('/confirm', async (req, res) => {
    try {
      const { token, decision = 'approve', critical_verified = false } = req.body || {};
      if (!token || typeof token !== 'string') {
        return res.status(400).json({ success: false, error: 'Confirmation token is required.' });
      }
      const pending = pendingConfirmations.get(token);
      if (!pending || Date.now() > pending.expiresAt) {
        pendingConfirmations.delete(token);
        return res.status(404).json({ success: false, error: 'Confirmation token invalid or expired.' });
      }

      if (decision === 'deny' || decision === 'reject') {
        pendingConfirmations.delete(token);
        appendActivityLog({
          planId: pending.planId,
          sessionId: pending.session_id,
          message: pending.message,
          primaryAgent: pending.plan.primaryAgent,
          involvedAgents: pending.plan.involvedAgents,
          highestLevel: pending.highestLevel,
          status: 'denied_by_user',
          summary: 'Action denied by user at permission gate.'
        });
        return res.json({
          success: true,
          status: 'denied',
          plan_id: pending.planId,
          final_response: `Action denied and cancelled safely: "${pending.message}".`
        });
      }

      if (pending.highestLevel >= 4 && !critical_verified) {
        return res.status(403).json({
          success: false,
          error: 'Level 4 critical operations require explicit security verification confirmation.'
        });
      }

      pendingConfirmations.delete(token);

      // Re-run with explicit safety notice for blocked critical actions
      const executedSubtasks = [];
      for (const subtask of pending.plan.subtasks) {
        if (subtask.action === 'finance:transaction') {
          executedSubtasks.push({
            ...subtask,
            status: 'blocked_safe',
            result: 'Educational Guardrail: Live autonomous financial transactions remain disabled. No funds were moved or trades executed.'
          });
        } else if (subtask.action === 'security:modify_config' || subtask.action === 'files:delete' || subtask.action === 'system:power') {
          executedSubtasks.push({
            ...subtask,
            status: 'approved_review',
            result: `Approved at Level 4 gate. Please perform this sensitive change directly inside the corresponding workspace (${subtask.action === 'files:delete' ? 'File Explorer' : subtask.action === 'system:power' ? 'Automation -> PC Hub' : 'Sentinel -> Security Center'}) for full visual audit.`
          });
        } else {
          const out = await executeSubtask(subtask, { message: pending.message, userId: pending.userId, reqIp: req.ip });
          executedSubtasks.push({ ...subtask, status: 'completed', result: out.summary, data: out.data });
        }
      }

      appendActivityLog({
        planId: pending.planId,
        sessionId: pending.session_id,
        message: pending.message,
        primaryAgent: pending.plan.primaryAgent,
        involvedAgents: pending.plan.involvedAgents,
        highestLevel: pending.highestLevel,
        status: 'approved_and_executed',
        summary: `Approved by user (L${pending.highestLevel}) and processed.`
      });

      const finalResponse = executedSubtasks.length === 1
        ? executedSubtasks[0].result
        : executedSubtasks.map(s => `**[${s.agent.toUpperCase()}]**\n${s.result}`).join('\n\n');

      res.json({
        success: true,
        status: 'completed',
        plan_id: pending.planId,
        subtasks: executedSubtasks,
        final_response: finalResponse
      });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // ── 4. Activity Log ─────────────────────────────────────────────────────────
  router.get('/activity', (req, res) => {
    const agent = req.query.agent;
    const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 50));
    let log = getActivityLog();
    if (agent && ['automation', 'intelligence', 'sentinel'].includes(agent)) {
      log = log.filter(e => e.primaryAgent === agent || (Array.isArray(e.involvedAgents) && e.involvedAgents.includes(agent)));
    }
    res.json({ success: true, activity: log.slice(0, limit), total: log.length });
  });

  router.delete('/activity', (req, res) => {
    writeJsonFile(ACTIVITY_LOG_FILE, []);
    res.json({ success: true, activity: [] });
  });

  // ── 5. Permissions (4-Level Policy) ─────────────────────────────────────────
  router.get('/permissions', (req, res) => {
    const settings = getSettings();
    const cfg = permissionLayer?.getConfig?.() || { tool_overrides: {}, global_settings: {} };
    res.json({
      success: true,
      autonomyLevel: settings.autonomyLevel,
      agentsEnabled: settings.agentsEnabled,
      toolOverrides: cfg.tool_overrides || {},
      globalSettings: cfg.global_settings || {}
    });
  });

  router.post('/permissions', (req, res) => {
    const { autonomyLevel, agentsEnabled } = req.body || {};
    const current = getSettings();
    if (autonomyLevel !== undefined) {
      // Strictly cap auto-execution at Level 2 (Reversible). L3 & L4 always need confirmation.
      current.autonomyLevel = Math.min(2, Math.max(1, Number(autonomyLevel) || 1));
      if (permissionLayer?.updateGlobalSettings) {
        permissionLayer.updateGlobalSettings({ maxAutoExecuteLevel: current.autonomyLevel });
      }
    }
    if (agentsEnabled && typeof agentsEnabled === 'object') {
      current.agentsEnabled = {
        automation: agentsEnabled.automation !== false,
        intelligence: agentsEnabled.intelligence !== false,
        sentinel: agentsEnabled.sentinel !== false
      };
    }
    writeJsonFile(SETTINGS_FILE, current);
    appendActivityLog({
      planId: 'policy_update',
      primaryAgent: 'sentinel',
      involvedAgents: ['sentinel'],
      highestLevel: 3,
      status: 'policy_updated',
      summary: `Autonomy policy updated: maxAuto=L${current.autonomyLevel}, agents=${JSON.stringify(current.agentsEnabled)}`
    });
    res.json({ success: true, settings: current });
  });

  // ── 6. Authorized CCTV & Public Traffic Camera Registry ─────────────────────
  router.get('/cameras', (req, res) => {
    const cameras = getCameras();
    res.json({
      success: true,
      cameras,
      policy: 'Only user-owned, explicitly authorized, or officially public camera feeds are permitted. Authentication bypass is strictly prohibited.'
    });
  });

  router.post('/cameras', (req, res) => {
    const { name, type = 'authorized_rtsp', category = 'security', location = 'Unspecified', feedUrl = '', notes = '', authorized = false } = req.body || {};
    if (!name || typeof name !== 'string' || !name.trim()) {
      return res.status(400).json({ success: false, error: 'Camera name is required.' });
    }
    if (authorized !== true) {
      return res.status(403).json({
        success: false,
        error: 'Explicit authorization confirmation is required. Only add cameras you own, have written permission to monitor, or officially public traffic feeds.'
      });
    }
    if (type !== 'device_webcam' && !isSafeCameraUrl(feedUrl)) {
      return res.status(400).json({
        success: false,
        error: 'Valid http://, https://, rtsp://, or rtsps:// feed URL is required.'
      });
    }
    const cameras = getCameras();
    const newCam = {
      id: `cam_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
      name: name.trim().slice(0, 80),
      type: ['device_webcam', 'authorized_rtsp', 'authorized_hls', 'public_traffic'].includes(type) ? type : 'authorized_rtsp',
      category: ['personal', 'security', 'traffic', 'public_weather'].includes(category) ? category : 'security',
      location: String(location || '').trim().slice(0, 120),
      feedUrl: feedUrl.trim(),
      source: type === 'public_traffic' ? 'Official Public Feed' : 'User-Authorized Camera',
      authorized: true,
      isBuiltin: false,
      notes: String(notes || '').trim().slice(0, 300),
      addedAt: new Date().toISOString()
    };
    cameras.push(newCam);
    writeJsonFile(CAMERAS_FILE, cameras);
    appendActivityLog({
      planId: 'camera_add',
      primaryAgent: 'sentinel',
      involvedAgents: ['sentinel'],
      highestLevel: 2,
      status: 'completed',
      summary: `Registered authorized camera source: ${newCam.name} (${newCam.type}).`
    });
    res.json({ success: true, camera: newCam, cameras });
  });

  router.delete('/cameras/:id', (req, res) => {
    const camId = req.params.id;
    const cameras = getCameras();
    const target = cameras.find(c => c.id === camId);
    if (!target) return res.status(404).json({ success: false, error: 'Camera not found.' });
    if (target.isBuiltin) return res.status(400).json({ success: false, error: 'Built-in local webcam entry cannot be removed.' });
    const updated = cameras.filter(c => c.id !== camId);
    writeJsonFile(CAMERAS_FILE, updated);
    res.json({ success: true, cameras: updated });
  });

  // ── 7. Integrations Matrix ──────────────────────────────────────────────────
  router.get('/integrations', (req, res) => {
    res.json({ success: true, integrations: buildIntegrationStatus() });
  });

  // ── 8. Devices Ecosystem ────────────────────────────────────────────────────
  router.get('/devices', (req, res) => {
    const devices = buildDevicesSnapshot(req.ip);
    res.json({ success: true, devices, count: devices.length });
  });

  // ── 9. Non-Secret OS 3.0 Settings ───────────────────────────────────────────
  router.get('/settings', (req, res) => {
    res.json({ success: true, settings: getSettings() });
  });

  router.post('/settings', (req, res) => {
    const patch = req.body || {};
    const current = getSettings();
    const updated = {
      ...current,
      ...(typeof patch.theme === 'string' ? { theme: patch.theme } : {}),
      ...(typeof patch.voiceEnabled === 'boolean' ? { voiceEnabled: patch.voiceEnabled } : {}),
      ...(typeof patch.wakeWordEnabled === 'boolean' ? { wakeWordEnabled: patch.wakeWordEnabled } : {}),
      ...(typeof patch.autoRouteAgents === 'boolean' ? { autoRouteAgents: patch.autoRouteAgents } : {}),
      ...(patch.autonomyLevel !== undefined ? { autonomyLevel: Math.min(2, Math.max(1, Number(patch.autonomyLevel) || 1)) } : {}),
      agentsEnabled: patch.agentsEnabled ? {
        automation: patch.agentsEnabled.automation !== false,
        intelligence: patch.agentsEnabled.intelligence !== false,
        sentinel: patch.agentsEnabled.sentinel !== false
      } : current.agentsEnabled,
      preferredModels: patch.preferredModels ? {
        ...current.preferredModels,
        ...patch.preferredModels
      } : current.preferredModels
    };
    writeJsonFile(SETTINGS_FILE, updated);
    res.json({ success: true, settings: updated });
  });

  return router;
}

module.exports = { createJasperCoreRouter, decomposeDirective, classifyActionLevel };
