import React, { useState, useEffect, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Camera, ShieldCheck, Globe, Search, Plus, Trash2, RefreshCw, Maximize2,
  X, AlertTriangle, CheckCircle2, Radio, Video, Satellite, Bell, FileText,
  Sparkles, Lock, Activity, Download, ExternalLink, Grid, MapPin, Info,
  Play, Pause, Eye, Wifi, WifiOff, KeyRound, Settings2
} from 'lucide-react';
import VisionSentinelWidget from '../VisionSentinelWidget';
import { getApiBase } from '../../utils/apiConfig';
import { getNasaGibsTileUrl } from '../../utils/satelliteIntelligence';

// ─── Auth-aware API helper ───────────────────────────────────────────────────
function buildAuthHeaders(extra = {}) {
  const token = localStorage.getItem('jasper_auth_token') || '';
  const userId = localStorage.getItem('jasper_active_user_id') || '';
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'x-jasper-token': token } : {}),
    ...(userId ? { 'x-user-id': userId } : {}),
    ...extra
  };
}

async function apiFetch(path, options = {}) {
  const base = getApiBase();
  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: buildAuthHeaders(options.headers || {})
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

const STATUS_META = {
  online:         { label: 'LIVE',       cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40', dot: '#10b981' },
  local_ready:    { label: 'LOCAL CAM',  cls: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',          dot: '#06b6d4' },
  requires_relay: { label: 'RELAY REQ',  cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40',       dot: '#f59e0b' },
  auth_required:  { label: 'AUTH REQ',   cls: 'bg-orange-500/20 text-orange-300 border-orange-500/40',    dot: '#f97316' },
  degraded:       { label: 'DEGRADED',   cls: 'bg-yellow-500/20 text-yellow-300 border-yellow-500/40',    dot: '#eab308' },
  offline:        { label: 'OFFLINE',    cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40',          dot: '#f43f5e' },
  unknown:        { label: 'UNCHECKED',  cls: 'bg-slate-700/40 text-slate-300 border-slate-600/50',       dot: '#64748b' }
};

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.unknown;
  return (
    <span className={`inline-flex items-center gap-1.5 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border whitespace-nowrap ${meta.cls}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${status === 'online' ? 'animate-pulse' : ''}`} style={{ background: meta.dot }} />
      {meta.label}
    </span>
  );
}

function FeedKindBadge({ kind }) {
  if (kind === 'public_live') {
    return <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">OFFICIAL PUBLIC</span>;
  }
  if (kind === 'local_webcam') {
    return <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">LOCAL DEVICE</span>;
  }
  return <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30">AUTHORIZED</span>;
}

function resolveFrameUrl(cam, tick, useProxy = false) {
  if (!cam) return '';
  if (cam.hasCredentials || useProxy) {
    const token = encodeURIComponent(localStorage.getItem('jasper_auth_token') || '');
    const userId = encodeURIComponent(localStorage.getItem('jasper_active_user_id') || '');
    return `${getApiBase()}/api/surveillance/cameras/${encodeURIComponent(cam.id)}/proxy-frame?t=${tick}&token=${token}&userId=${userId}`;
  }
  if (!cam.feedUrl) return '';
  const sep = cam.feedUrl.includes('?') ? '&' : '?';
  return `${cam.feedUrl}${sep}_jts=${tick}`;
}

function formatTs(ts) {
  if (!ts) return 'Never';
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return String(ts);
  }
}

// ─── Reusable Camera Live Tile ───────────────────────────────────────────────
function CameraFeedTile({ cam, refreshTick, onRemove, onFullscreen, onOpenWebcam, onSnapshot }) {
  const [imgError, setImgError] = useState(false);
  const [preferVideo, setPreferVideo] = useState(Boolean(cam.videoUrl && cam.videoUrl.endsWith('.mp4')));
  const [localTick, setLocalTick] = useState(refreshTick);

  useEffect(() => {
    setLocalTick(refreshTick);
    setImgError(false);
  }, [refreshTick, cam.id]);

  const isRtsp = cam.feedUrl?.startsWith('rtsp://') || cam.feedUrl?.startsWith('rtsps://') || cam.playbackMode === 'requires_local_relay';
  const isWebcam = cam.type === 'device_webcam' || cam.feedKind === 'local_webcam';
  const frameSrc = resolveFrameUrl(cam, localTick, Boolean(cam.hasCredentials));

  return (
    <div className="rounded-xl border border-slate-700/80 bg-[#0A0E17] overflow-hidden flex flex-col">
      {/* Tile Header */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 bg-slate-900/70">
        <div className="min-w-0 flex items-center gap-2">
          <StatusBadge status={imgError && cam.status === 'online' ? 'offline' : cam.status} />
          <span className="text-[11px] font-semibold text-white truncate">{cam.name}</span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {cam.videoUrl && cam.videoUrl.endsWith('.mp4') && (
            <button
              onClick={() => setPreferVideo(v => !v)}
              title={preferVideo ? 'Switch to JPEG snapshot' : 'Switch to MP4 playback'}
              className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-white/5 cursor-pointer"
            >
              {preferVideo ? <Camera size={12} /> : <Play size={12} />}
            </button>
          )}
          {!isWebcam && !isRtsp && (
            <>
              <button
                onClick={() => { setLocalTick(Date.now()); setImgError(false); }}
                title="Reconnect / Refresh Frame"
                className="p-1 rounded text-slate-400 hover:text-emerald-300 hover:bg-white/5 cursor-pointer"
              >
                <RefreshCw size={12} />
              </button>
              <button
                onClick={() => onSnapshot?.(cam, frameSrc)}
                title="Capture Authorized Snapshot"
                className="p-1 rounded text-slate-400 hover:text-amber-300 hover:bg-white/5 cursor-pointer"
              >
                <Download size={12} />
              </button>
            </>
          )}
          <button
            onClick={() => onFullscreen?.(cam)}
            title="Fullscreen"
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-white/5 cursor-pointer"
          >
            <Maximize2 size={12} />
          </button>
          {onRemove && (
            <button
              onClick={() => onRemove(cam.id)}
              title="Remove from Grid"
              className="p-1 rounded text-slate-500 hover:text-rose-400 hover:bg-white/5 cursor-pointer"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Viewport */}
      <div className="relative aspect-video bg-black flex items-center justify-center overflow-hidden">
        {isWebcam ? (
          <div className="text-center p-4 space-y-2">
            <Video size={26} className="mx-auto text-cyan-400" />
            <p className="text-xs font-mono text-slate-200">Local Workstation Camera</p>
            <p className="text-[10px] text-slate-400 max-w-[220px] mx-auto">Consent-gated browser stream. Never sent to external servers.</p>
            <button
              onClick={onOpenWebcam}
              className="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold cursor-pointer"
            >
              Open Live Webcam
            </button>
          </div>
        ) : isRtsp ? (
          <div className="text-center p-4 space-y-1.5">
            <Radio size={24} className="mx-auto text-amber-400" />
            <p className="text-xs font-mono text-amber-300 font-bold">RTSP Relay Required</p>
            <p className="text-[10px] text-slate-400 max-w-[260px] mx-auto">
              Browsers cannot play raw <code className="text-slate-200">rtsp://</code> directly. Run a local MediaMTX or FFmpeg RTSP→HLS/WebRTC relay and attach the HTTPS/HLS URL.
            </p>
          </div>
        ) : cam.status === 'auth_required' && !cam.hasCredentials ? (
          <div className="text-center p-4 space-y-1.5">
            <KeyRound size={24} className="mx-auto text-orange-400" />
            <p className="text-xs font-mono text-orange-300 font-bold">Authentication Required</p>
            <p className="text-[10px] text-slate-400">Add encrypted camera credentials in the Registry tab.</p>
          </div>
        ) : preferVideo && cam.videoUrl ? (
          <video
            key={cam.videoUrl}
            src={cam.videoUrl}
            autoPlay
            loop
            muted
            playsInline
            controls
            onError={() => setPreferVideo(false)}
            className="w-full h-full object-contain bg-black"
          />
        ) : imgError || !frameSrc ? (
          <div className="text-center p-4 space-y-2">
            <WifiOff size={24} className="mx-auto text-rose-400" />
            <p className="text-xs font-mono text-rose-300">Feed Unavailable / Offline</p>
            <p className="text-[10px] text-slate-500">Provider returned an error or blocked direct loading.</p>
            <button
              onClick={() => { setLocalTick(Date.now()); setImgError(false); }}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-mono text-slate-200 cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        ) : (
          <img
            src={frameSrc}
            alt={cam.name}
            onError={() => setImgError(true)}
            className="w-full h-full object-contain bg-black"
          />
        )}

        {/* Overlay Corner Tag */}
        <div className="absolute bottom-1.5 left-1.5 flex items-center gap-1.5 pointer-events-none">
          <FeedKindBadge kind={cam.feedKind} />
        </div>
      </div>

      {/* Tile Footer */}
      <div className="px-3 py-1.5 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
        <span className="truncate">{cam.location || cam.providerName || cam.source}</span>
        <span className="shrink-0 text-slate-500">
          {cam.lastConnectedAt ? new Date(cam.lastConnectedAt).toLocaleTimeString() : (cam.direction || 'No timestamp')}
        </span>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════
// MAIN MODULE
// ═════════════════════════════════════════════════════════════════════════════
export default function SurveillanceIntelligenceModule({ initialCoords = null }) {
  const [subView, setSubView] = useState('grid'); // grid | map | discover | registry | alerts | ai | webcam
  const [overview, setOverview] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [discovered, setDiscovered] = useState([]);
  const [providersMeta, setProvidersMeta] = useState([]);
  const [totalMatched, setTotalMatched] = useState(0);
  const [pinnedIds, setPinnedIds] = useState([]);
  const [gridLayout, setGridLayout] = useState(3); // 1 | 2 | 3 | 4
  const [autoRefreshSec, setAutoRefreshSec] = useState(15);
  const [refreshTick, setRefreshTick] = useState(Date.now());
  const [fullscreenCam, setFullscreenCam] = useState(null);

  const [alerts, setAlerts] = useState([]);
  const [rules, setRules] = useState([]);
  const [audit, setAudit] = useState([]);
  const [snapshots, setSnapshots] = useState([]);

  const [loading, setLoading] = useState(false);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  // Discovery filters
  const [discQuery, setDiscQuery] = useState('');
  const [discProvider, setDiscProvider] = useState('all');
  const [discCategory, setDiscCategory] = useState('all');
  const [discAvailOnly, setDiscAvailOnly] = useState(true);

  // Map state
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const satOverlayRef = useRef(null);
  const [mapBase, setMapBase] = useState('dark'); // dark | satellite | osm
  const [satLayer, setSatLayer] = useState('none'); // none | trueColor | falseColor | ndvi | blackMarble | activeFires
  const [satDaysAgo, setSatDaysAgo] = useState(1);
  const [mapSearch, setMapSearch] = useState('');

  // Add/Edit camera form
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    type: 'authorized_rtsp',
    category: 'security',
    location: '',
    lat: '',
    lon: '',
    feedUrl: '',
    onvifUrl: '',
    username: '',
    password: '',
    notes: '',
    isLocalLan: false,
    allowRecording: false,
    authorized: false
  });
  const [probeResults, setProbeResults] = useState({});
  const [ruleForm, setRuleForm] = useState({ name: '', condition: 'status_offline', severity: 'HIGH', thresholdMs: 3000, thresholdPct: 12 });

  // AI Analyst
  const [aiQuestion, setAiQuestion] = useState('');
  const [aiResult, setAiResult] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(prev => (prev === msg ? '' : prev)), 3200);
  }, []);

  const loadCore = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ov, cams, al, ru] = await Promise.all([
        apiFetch('/api/surveillance/overview'),
        apiFetch('/api/surveillance/cameras'),
        apiFetch('/api/surveillance/alerts'),
        apiFetch('/api/surveillance/rules')
      ]);
      setOverview(ov);
      setCameras(Array.isArray(cams.cameras) ? cams.cameras : []);
      setAlerts(Array.isArray(al.alerts) ? al.alerts : []);
      setRules(Array.isArray(ru.rules) ? ru.rules : []);
      if (ov?.actor?.permissions?.canViewAudit) {
        apiFetch('/api/surveillance/audit?limit=80')
          .then(d => setAudit(Array.isArray(d.audit) ? d.audit : []))
          .catch(() => {});
      }
      if (ov?.actor?.permissions?.canViewAuthorized) {
        apiFetch('/api/surveillance/snapshots')
          .then(d => setSnapshots(Array.isArray(d.snapshots) ? d.snapshots : []))
          .catch(() => {});
      }
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  const runDiscovery = useCallback(async (opts = {}) => {
    setDiscoverLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({
        provider: opts.provider ?? discProvider,
        q: opts.q ?? discQuery,
        category: opts.category ?? discCategory,
        availableOnly: String(opts.availableOnly ?? discAvailOnly),
        limit: String(opts.limit ?? 120),
        refresh: String(Boolean(opts.refresh))
      });
      const data = await apiFetch(`/api/surveillance/discover?${params.toString()}`);
      setDiscovered(Array.isArray(data.cameras) ? data.cameras : []);
      setProvidersMeta(Array.isArray(data.providers) ? data.providers : []);
      setTotalMatched(Number(data.totalMatched) || 0);
      // Auto-pin 9 diverse live feeds across global providers on first load if grid is empty
      setPinnedIds(prev => {
        if (prev.length > 0) return prev;
        const firstLive = (data.cameras || []).filter(c => c.available).slice(0, 9).map(c => c.id);
        return firstLive;
      });
    } catch (e) {
      setError(`Discovery failed: ${e.message}`);
    } finally {
      setDiscoverLoading(false);
    }
  }, [discProvider, discQuery, discCategory, discAvailOnly]);

  useEffect(() => {
    loadCore();
    runDiscovery({ limit: 120 });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-refresh JPEG frames in Live Grid
  useEffect(() => {
    if (subView !== 'grid' || autoRefreshSec <= 0) return;
    const t = setInterval(() => setRefreshTick(Date.now()), autoRefreshSec * 1000);
    return () => clearInterval(t);
  }, [subView, autoRefreshSec]);

  // Combined lookup for pinned live grid
  const allCameraMap = React.useMemo(() => {
    const map = new Map();
    cameras.forEach(c => map.set(c.id, c));
    discovered.forEach(c => { if (!map.has(c.id)) map.set(c.id, c); });
    return map;
  }, [cameras, discovered]);

  const gridCameras = React.useMemo(() => {
    const pinned = pinnedIds.map(id => allCameraMap.get(id)).filter(Boolean);
    const localWebcam = cameras.find(c => c.type === 'device_webcam');
    if (pinned.length === 0 && localWebcam) return [localWebcam];
    return pinned;
  }, [pinnedIds, allCameraMap, cameras]);

  const togglePin = (cam) => {
    setPinnedIds(prev => {
      if (prev.includes(cam.id)) {
        showToast(`Unpinned "${cam.name}" from Live Grid`);
        return prev.filter(id => id !== cam.id);
      }
      showToast(`Pinned "${cam.name}" to Live Grid`);
      return [...prev, cam.id].slice(-24);
    });
  };

  const quickFillGrid = (count) => {
    const live = discovered.filter(c => c.available).slice(0, count).map(c => c.id);
    if (live.length === 0) {
      showToast('No live public cameras loaded yet — click Discover first.');
      return;
    }
    setPinnedIds(live);
    if (count >= 16) setGridLayout(4);
    else if (count >= 9) setGridLayout(3);
    showToast(`Loaded ${live.length} live global cameras into grid`);
  };

  // Tactical Leaflet Map init
  useEffect(() => {
    if (subView !== 'map') return;
    if (!mapContainerRef.current || mapRef.current) return;
    const startLat = initialCoords?.lat && Number.isFinite(Number(initialCoords.lat)) ? Number(initialCoords.lat) : 51.5074;
    const startLon = initialCoords?.lon && Number.isFinite(Number(initialCoords.lon)) ? Number(initialCoords.lon) : -0.1278;
    const map = L.map(mapContainerRef.current, { center: [startLat, startLon], zoom: 9 });
    mapRef.current = map;
    markerLayerRef.current = L.layerGroup().addTo(map);
    setTimeout(() => map.invalidateSize(), 150);
    return () => {
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      satOverlayRef.current = null;
    };
  }, [subView, initialCoords]);

  // Base tile layer update
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (map._baseTileLayer) map.removeLayer(map._baseTileLayer);
    const url = mapBase === 'satellite'
      ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
      : mapBase === 'osm'
        ? 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
        : 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png';
    map._baseTileLayer = L.tileLayer(url, { maxZoom: 19, attribution: mapBase === 'satellite' ? 'Esri World Imagery' : 'OpenStreetMap / CARTO' }).addTo(map);
  }, [mapBase, subView]);

  // NASA GIBS satellite overlay
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (satOverlayRef.current) {
      map.removeLayer(satOverlayRef.current);
      satOverlayRef.current = null;
    }
    if (satLayer !== 'none') {
      try {
        const gibsUrl = getNasaGibsTileUrl(satLayer, satDaysAgo);
        if (gibsUrl) {
          satOverlayRef.current = L.tileLayer(gibsUrl, { opacity: 0.65, maxZoom: 9, attribution: 'NASA GIBS' }).addTo(map);
        }
      } catch {}
    }
  }, [satLayer, satDaysAgo, subView]);

  // Plot camera markers on map
  useEffect(() => {
    const group = markerLayerRef.current;
    if (!group || subView !== 'map') return;
    group.clearLayers();
    const combined = [...cameras, ...discovered].filter(c => Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lon)));
    combined.forEach(cam => {
      const color = STATUS_META[cam.status]?.dot || '#64748b';
      const marker = L.circleMarker([Number(cam.lat), Number(cam.lon)], {
        radius: cam.isPrivate ? 8 : 6,
        color: '#ffffff',
        weight: cam.isPrivate ? 2 : 1,
        fillColor: color,
        fillOpacity: 0.9
      });
      const safeName = String(cam.name || 'Camera').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const safeLoc = String(cam.location || '').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const preview = cam.feedUrl && cam.feedUrl.startsWith('https://') && !cam.isPrivate
        ? `<img src="${cam.feedUrl}" style="width:180px;height:102px;object-fit:cover;border-radius:6px;margin-top:6px;background:#000" onerror="this.style.display='none'"/>`
        : '';
      marker.bindPopup(`
        <div style="font-family:monospace;font-size:11px;min-width:185px;color:#0f172a">
          <b>${safeName}</b><br/>
          <span>${safeLoc}</span><br/>
          <span>Status: <b>${(STATUS_META[cam.status]?.label || cam.status)}</b></span>
          ${preview}
          <div style="margin-top:6px;font-size:9px;color:#475569">${cam.providerName || cam.source || ''}</div>
        </div>
      `);
      marker.on('click', () => {
        if (!pinnedIds.includes(cam.id)) {
          showToast(`Selected "${cam.name}" — open Live Grid to pin`);
        }
      });
      marker.addTo(group);
    });
  }, [cameras, discovered, subView, pinnedIds, showToast]);

  const handleMapSearch = async () => {
    if (!mapSearch.trim() || !mapRef.current) return;
    try {
      const data = await apiFetch(`/api/geo/search?q=${encodeURIComponent(mapSearch.trim())}`);
      const first = (Array.isArray(data) ? data : data.results || data.places || [])[0];
      if (first && Number.isFinite(Number(first.lat)) && Number.isFinite(Number(first.lon))) {
        mapRef.current.flyTo([Number(first.lat), Number(first.lon)], 11);
        showToast(`Centered on ${first.display_name || mapSearch}`);
      } else {
        showToast('Location not found');
      }
    } catch (e) {
      setError(e.message);
    }
  };

  const handleAddCamera = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch('/api/surveillance/cameras', {
        method: 'POST',
        body: JSON.stringify(form)
      });
      setCameras(res.cameras || []);
      setForm({
        name: '', type: 'authorized_rtsp', category: 'security', location: '',
        lat: '', lon: '', feedUrl: '', onvifUrl: '', username: '', password: '',
        notes: '', isLocalLan: false, allowRecording: false, authorized: false
      });
      setShowAddForm(false);
      showToast(`Registered "${res.camera?.name}" (credentials encrypted with AES-256-GCM)`);
      loadCore();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleSaveDiscovered = async (cam) => {
    try {
      const res = await apiFetch('/api/surveillance/cameras', {
        method: 'POST',
        body: JSON.stringify({
          name: cam.name,
          type: cam.category === 'weather' ? 'public_weather' : 'public_traffic',
          category: cam.category,
          location: cam.location,
          lat: cam.lat,
          lon: cam.lon,
          feedUrl: cam.feedUrl,
          videoUrl: cam.videoUrl || '',
          notes: `${cam.providerName} — ${cam.license}`,
          authorized: true
        })
      });
      setCameras(res.cameras || []);
      showToast(`Saved "${cam.name}" to your Authorized Registry`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteCamera = async (id) => {
    try {
      const res = await apiFetch(`/api/surveillance/cameras/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setCameras(res.cameras || []);
      setPinnedIds(p => p.filter(x => x !== id));
      showToast('Camera removed from registry');
      loadCore();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleProbeCamera = async (id) => {
    setError('');
    try {
      const res = await apiFetch(`/api/surveillance/cameras/${encodeURIComponent(id)}/probe`, { method: 'POST' });
      setProbeResults(prev => ({ ...prev, [id]: res.probe }));
      await loadCore();
      showToast(`Probe complete: ${STATUS_META[res.probe?.status]?.label || res.probe?.status}`);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleCheckAll = async () => {
    setLoading(true);
    try {
      await apiFetch('/api/surveillance/check-all', { method: 'POST' });
      await loadCore();
      showToast('Checked availability for all registered cameras');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSnapshot = async (cam, frameSrc) => {
    try {
      // Log authorized snapshot event to backend
      await apiFetch('/api/surveillance/snapshot-log', {
        method: 'POST',
        body: JSON.stringify({
          cameraId: cam.id,
          cameraName: cam.name,
          sourceUrl: cam.feedUrl || '',
          byteSize: 0
        })
      }).catch(() => {});
      // Trigger direct image open/download without breaking CORS
      const a = document.createElement('a');
      a.href = frameSrc;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.download = `argos-snapshot-${cam.id}-${Date.now()}.jpg`;
      a.click();
      showToast(`Authorized snapshot captured & logged for "${cam.name}"`);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleAckAlert = async (id) => {
    try {
      await apiFetch(`/api/surveillance/alerts/${encodeURIComponent(id)}/ack`, { method: 'POST' });
      await loadCore();
    } catch (e) {
      setError(e.message);
    }
  };

  const handleAddRule = async (e) => {
    e.preventDefault();
    try {
      const res = await apiFetch('/api/surveillance/rules', {
        method: 'POST',
        body: JSON.stringify(ruleForm)
      });
      setRules(res.rules || []);
      setRuleForm({ name: '', condition: 'status_offline', severity: 'HIGH', thresholdMs: 3000, thresholdPct: 12 });
      showToast('Monitoring rule created');
    } catch (e) {
      setError(e.message);
    }
  };

  const handleDeleteRule = async (id) => {
    try {
      const res = await apiFetch(`/api/surveillance/rules/${encodeURIComponent(id)}`, { method: 'DELETE' });
      setRules(res.rules || []);
    } catch (e) {
      setError(e.message);
    }
  };

  const handleRunAiSummary = async () => {
    setAiLoading(true);
    setError('');
    try {
      const res = await apiFetch('/api/surveillance/ai-summary', {
        method: 'POST',
        body: JSON.stringify({
          question: aiQuestion,
          satelliteContext: satLayer !== 'none'
            ? { layer: satLayer, date: new Date(Date.now() - satDaysAgo * 86400000).toISOString().slice(0, 10), source: 'NASA GIBS' }
            : null
        })
      });
      setAiResult(res);
    } catch (e) {
      setError(e.message);
    } finally {
      setAiLoading(false);
    }
  };

  const perms = overview?.actor?.permissions || { canManageCameras: false, canViewAudit: false, canAckAlerts: false };
  const unackedCount = overview?.stats?.unackedAlerts || alerts.filter(a => !a.acknowledged).length;

  const gridColsClass =
    gridLayout === 1 ? 'grid-cols-1' :
    gridLayout === 2 ? 'grid-cols-1 md:grid-cols-2' :
    gridLayout === 4 ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4' :
    'grid-cols-1 sm:grid-cols-2 xl:grid-cols-3';

  const satDateLabel = new Date(Date.now() - satDaysAgo * 86400000).toISOString().slice(0, 10);

  return (
    <div className="space-y-4 text-slate-100">
      {/* Header Banner */}
      <div className="p-4 rounded-2xl border border-emerald-500/35 bg-gradient-to-r from-[#0A1019] via-[#0D131F] to-[#0A1019] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-400 shrink-0">
            <Camera size={20} />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-black tracking-wider text-emerald-300 font-mono uppercase">
                Surveillance Intelligence
              </h3>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                AES-256-GCM • RBAC: {(overview?.actor?.role || 'AUTH').toUpperCase()}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 font-mono truncate">
              Official public traffic/weather feeds + explicitly authorized CCTV/RTSP/ONVIF + NASA GIBS overlays
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono">
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300">
            {discovered.filter(c => c.available).length} Public Live
          </span>
          <span className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-cyan-300">
            {cameras.length} Registered
          </span>
          {unackedCount > 0 && (
            <button
              onClick={() => setSubView('alerts')}
              className="px-2 py-1 rounded-lg bg-rose-500/20 border border-rose-500/40 text-rose-300 cursor-pointer"
            >
              {unackedCount} Alerts
            </button>
          )}
        </div>
      </div>

      {/* Compliance Guardrail */}
      <div className="flex items-start gap-2 rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-3 py-2 text-[10px] font-mono text-emerald-200/85">
        <ShieldCheck size={14} className="shrink-0 mt-0.5 text-emerald-400" />
        <span>
          <strong>Strict Policy:</strong> Authorized cameras and officially published public APIs only. Facial recognition, covert surveillance, unauthorized recording, and auth bypass are disabled server-side. Credentials are AES-256-GCM encrypted and never exposed.
        </span>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/15 px-3 py-2 text-xs font-mono text-cyan-200">
          <CheckCircle2 size={14} className="shrink-0 text-cyan-400" />
          <span>{toast}</span>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-mono text-rose-200">
          <AlertTriangle size={14} className="shrink-0 text-rose-400" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError('')} className="text-rose-300 hover:text-white cursor-pointer">✕</button>
        </div>
      )}

      {/* Sub-Navigation */}
      <div className="flex flex-wrap gap-1.5">
        {[
          { id: 'grid',     label: `LIVE GRID (${gridCameras.length})`, icon: <Grid size={12} /> },
          { id: 'map',      label: 'TACTICAL MAP',                      icon: <Globe size={12} /> },
          { id: 'discover', label: `DISCOVER (${totalMatched})`,        icon: <Search size={12} /> },
          { id: 'registry', label: `REGISTRY (${cameras.length})`,      icon: <Settings2 size={12} /> },
          { id: 'alerts',   label: `ALERTS & LOGS (${unackedCount})`,   icon: <Bell size={12} /> },
          { id: 'ai',       label: 'AI ANALYST',                        icon: <Sparkles size={12} /> },
          { id: 'webcam',   label: 'LOCAL WEBCAM',                      icon: <Video size={12} /> }
        ].map(tab => (
          <button
            key={tab.id}
            onClick={() => setSubView(tab.id)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[10px] font-mono font-bold border transition-all cursor-pointer ${
              subView === tab.id
                ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300'
                : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'
            }`}
          >
            {tab.icon}{tab.label}
          </button>
        ))}
      </div>

      {/* ═══ LIVE GRID ═══ */}
      {subView === 'grid' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-mono text-slate-400 mr-1">LAYOUT:</span>
              {[1, 2, 3, 4].map(n => (
                <button
                  key={n}
                  onClick={() => setGridLayout(n)}
                  className={`px-2 py-1 rounded text-[10px] font-mono border cursor-pointer ${
                    gridLayout === n ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-black/40 border-slate-700 text-slate-400'
                  }`}
                >
                  {n}×{n}
                </button>
              ))}
              <span className="text-[10px] font-mono text-slate-600 mx-1">|</span>
              <button
                onClick={() => quickFillGrid(9)}
                className="px-2 py-1 rounded text-[10px] font-mono border border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
              >
                FILL 9
              </button>
              <button
                onClick={() => quickFillGrid(16)}
                className="px-2 py-1 rounded text-[10px] font-mono border border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
              >
                FILL 16
              </button>
              <button
                onClick={() => quickFillGrid(24)}
                className="px-2 py-1 rounded text-[10px] font-mono border border-purple-500/40 bg-purple-500/10 text-purple-300 hover:bg-purple-500/20 cursor-pointer"
              >
                FILL 24
              </button>
              {pinnedIds.length > 0 && (
                <button
                  onClick={() => setPinnedIds([])}
                  className="px-2 py-1 rounded text-[10px] font-mono border border-slate-700 bg-black/40 text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  CLEAR
                </button>
              )}
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <label className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5">
                AUTO-REFRESH:
                <select
                  value={autoRefreshSec}
                  onChange={e => setAutoRefreshSec(Number(e.target.value))}
                  className="bg-black border border-slate-700 rounded px-2 py-1 text-[10px] text-cyan-300 font-mono"
                >
                  <option value={0}>Manual</option>
                  <option value={5}>5s</option>
                  <option value={15}>15s</option>
                  <option value={30}>30s</option>
                </select>
              </label>
              <button
                onClick={() => setRefreshTick(Date.now())}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-mono text-slate-200 flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw size={11} /> REFRESH ALL
              </button>
              <button
                onClick={() => setSubView('discover')}
                className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[10px] font-mono font-bold text-white flex items-center gap-1 cursor-pointer"
              >
                <Plus size={11} /> PIN CAMERAS
              </button>
            </div>
          </div>

          {gridCameras.length === 0 ? (
            <div className="p-10 text-center rounded-2xl border border-dashed border-slate-700 text-slate-400 font-mono text-xs">
              No cameras pinned yet. Visit <b>Discover</b> to pin real official TfL / Digitraffic cameras, or add an authorized camera in <b>Registry</b>.
            </div>
          ) : (
            <div className={`grid ${gridColsClass} gap-3`}>
              {gridCameras.map(cam => (
                <CameraFeedTile
                  key={cam.id}
                  cam={cam}
                  refreshTick={refreshTick}
                  onRemove={pinnedIds.includes(cam.id) ? (id) => setPinnedIds(p => p.filter(x => x !== id)) : null}
                  onFullscreen={(c) => setFullscreenCam(c)}
                  onOpenWebcam={() => setSubView('webcam')}
                  onSnapshot={handleSnapshot}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* ═══ TACTICAL MAP ═══ */}
      {subView === 'map' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="flex items-center gap-1">
              {[
                { id: 'dark', label: 'DARK' },
                { id: 'satellite', label: 'SATELLITE' },
                { id: 'osm', label: 'STREET' }
              ].map(b => (
                <button
                  key={b.id}
                  onClick={() => setMapBase(b.id)}
                  className={`px-2 py-1 rounded text-[10px] font-mono border cursor-pointer ${
                    mapBase === b.id ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-black/40 border-slate-700 text-slate-400'
                  }`}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
              <Satellite size={12} className="text-purple-400" />
              <select
                value={satLayer}
                onChange={e => setSatLayer(e.target.value)}
                className="bg-black border border-slate-700 rounded px-2 py-1 text-[10px] text-purple-300 font-mono"
              >
                <option value="none">No NASA Overlay</option>
                <option value="trueColor">NASA MODIS True Color</option>
                <option value="falseColor">False Color (7-2-1)</option>
                <option value="ndvi">NDVI Vegetation</option>
                <option value="blackMarble">Black Marble (Night)</option>
                <option value="activeFires">Active Fires (FIRMS)</option>
              </select>
              {satLayer !== 'none' && (
                <>
                  <input
                    type="range"
                    min="0"
                    max="14"
                    value={satDaysAgo}
                    onChange={e => setSatDaysAgo(Number(e.target.value))}
                    className="w-20 accent-purple-500"
                  />
                  <span className="text-purple-300">{satDateLabel}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-1 ml-auto">
              <input
                value={mapSearch}
                onChange={e => setMapSearch(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleMapSearch()}
                placeholder="Fly to city..."
                className="bg-black border border-slate-700 rounded px-2 py-1 text-[10px] font-mono text-white w-32"
              />
              <button onClick={handleMapSearch} className="px-2 py-1 rounded bg-slate-800 border border-slate-600 text-[10px] font-mono text-cyan-300 cursor-pointer">
                GO
              </button>
              <button onClick={() => mapRef.current?.flyTo([51.5074, -0.1278], 10)} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer">
                London
              </button>
              <button onClick={() => mapRef.current?.flyTo([60.1699, 24.9384], 7)} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer">
                Finland
              </button>
              <button onClick={() => mapRef.current?.flyTo([22.3193, 114.1694], 11)} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer">
                HK
              </button>
              <button onClick={() => mapRef.current?.flyTo([30.2672, -97.7431], 11)} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer">
                Austin
              </button>
              <button onClick={() => mapRef.current?.flyTo([1.3521, 103.8198], 11)} className="px-2 py-1 rounded bg-slate-800 border border-slate-700 text-[10px] font-mono text-slate-300 cursor-pointer">
                SG
              </button>
            </div>
          </div>

          <div
            ref={mapContainerRef}
            className="w-full rounded-2xl border border-slate-700 overflow-hidden bg-slate-950"
            style={{ height: '460px' }}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-400 px-1">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" /> Live</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-rose-500" /> Offline</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" /> Relay Needed</span>
              <span className="flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-orange-500" /> Auth Req</span>
            </div>
            {satLayer !== 'none' && (
              <span className="text-purple-300">Overlay: NASA GIBS {satLayer} • Date: {satDateLabel}</span>
            )}
          </div>
        </div>
      )}

      {/* ═══ PUBLIC DISCOVERY ═══ */}
      {subView === 'discover' && (
        <div className="space-y-3">
          {/* Provider Status Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {providersMeta.map(p => (
              <div key={p.id} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-white truncate">{p.name}</div>
                  <div className="text-[10px] font-mono text-slate-400">
                    {p.status === 'api_key_required'
                      ? 'Set WINDY_API_KEY on server'
                      : `${p.totalAvailable} cameras${p.cached ? ' (cached)' : ''}`}
                  </div>
                </div>
                <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${
                  p.status === 'online'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : p.status === 'api_key_required'
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}>
                  {p.status.toUpperCase()}
                </span>
              </div>
            ))}
          </div>

          {/* Search & Filters */}
          <div className="flex flex-wrap items-center gap-2 p-3 rounded-xl bg-slate-900/70 border border-slate-800">
            <div className="relative flex-1 min-w-[180px]">
              <Search size={13} className="absolute left-2.5 top-2.5 text-slate-500" />
              <input
                value={discQuery}
                onChange={e => setDiscQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && runDiscovery({ q: discQuery })}
                placeholder="Search London, A406, Helsinki, road name..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-black border border-slate-700 text-xs font-mono text-white"
              />
            </div>
            <select value={discProvider} onChange={e => setDiscProvider(e.target.value)} className="bg-black border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-200">
              <option value="all">All Global Providers</option>
              <option value="tfl">TfL JamCam (London, UK)</option>
              <option value="digitraffic">Digitraffic (Finland)</option>
              <option value="hongkong">Hong Kong Transport Dept</option>
              <option value="austin">Austin TX DOT (USA)</option>
              <option value="singapore">Singapore LTA (HD)</option>
              <option value="windy">Windy Webcams (Key)</option>
            </select>
            <select value={discCategory} onChange={e => setDiscCategory(e.target.value)} className="bg-black border border-slate-700 rounded-lg px-2 py-1.5 text-xs font-mono text-slate-200">
              <option value="all">All Categories</option>
              <option value="traffic">Traffic</option>
              <option value="weather">Weather</option>
            </select>
            <label className="flex items-center gap-1.5 text-[11px] font-mono text-slate-300 cursor-pointer">
              <input type="checkbox" checked={discAvailOnly} onChange={e => setDiscAvailOnly(e.target.checked)} className="accent-emerald-500" />
              Live only
            </label>
            <button
              onClick={() => runDiscovery({ refresh: true })}
              disabled={discoverLoading}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-mono font-bold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw size={12} className={discoverLoading ? 'animate-spin' : ''} />
              {discoverLoading ? 'SCANNING...' : 'DISCOVER'}
            </button>
          </div>

          {/* Results Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {discovered.map(cam => {
              const pinned = pinnedIds.includes(cam.id);
              return (
                <div key={cam.id} className="rounded-xl border border-slate-800 bg-[#0A0E17] overflow-hidden flex flex-col">
                  <div className="aspect-video bg-black relative overflow-hidden">
                    <img
                      src={cam.feedUrl}
                      alt={cam.name}
                      loading="lazy"
                      className="w-full h-full object-cover"
                      onError={(e) => { e.currentTarget.style.display = 'none'; }}
                    />
                    <div className="absolute top-2 left-2">
                      <StatusBadge status={cam.status} />
                    </div>
                  </div>
                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-white truncate">{cam.name}</h4>
                      <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">{cam.location}</p>
                      <p className="text-[9px] font-mono text-slate-500 mt-1">
                        {cam.providerName} • {cam.lastConnectedAt ? new Date(cam.lastConnectedAt).toLocaleString() : 'No recent timestamp'}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 pt-2 border-t border-slate-800/80">
                      <button
                        onClick={() => togglePin(cam)}
                        className={`flex-1 py-1.5 rounded-lg text-[10px] font-mono font-bold border cursor-pointer ${
                          pinned
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                            : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                        }`}
                      >
                        {pinned ? '✓ PINNED' : '+ PIN TO GRID'}
                      </button>
                      {perms.canManageCameras && (
                        <button
                          onClick={() => handleSaveDiscovered(cam)}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-700 border border-slate-600 text-[10px] font-mono text-emerald-300 cursor-pointer"
                          title="Save to Authorized Registry"
                        >
                          Save
                        </button>
                      )}
                      <button
                        onClick={() => setFullscreenCam(cam)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 cursor-pointer"
                        title="Preview"
                      >
                        <Eye size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          {!discoverLoading && discovered.length === 0 && (
            <div className="text-center p-8 font-mono text-xs text-slate-500">
              No public cameras match your filters. Try clearing the search box or switching providers.
            </div>
          )}
        </div>
      )}

      {/* ═══ AUTHORIZED REGISTRY ═══ */}
      {subView === 'registry' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-mono text-slate-400">
              Encrypted Camera Registry ({cameras.length}) — Passwords encrypted at rest with AES-256-GCM
            </p>
            <div className="flex items-center gap-2">
              {perms.canProbePrivate && (
                <button
                  onClick={handleCheckAll}
                  disabled={loading}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] font-mono text-cyan-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Activity size={12} /> CHECK ALL
                </button>
              )}
              {perms.canManageCameras ? (
                <button
                  onClick={() => setShowAddForm(v => !v)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-mono font-bold text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus size={12} /> ADD CAMERA
                </button>
              ) : (
                <span className="text-[10px] font-mono text-amber-300 flex items-center gap-1">
                  <Lock size={11} /> Owner/Admin role required to manage cameras
                </span>
              )}
            </div>
          </div>

          {showAddForm && perms.canManageCameras && (
            <form onSubmit={handleAddCamera} className="rounded-2xl border border-emerald-500/30 bg-[#0D1119] p-4 space-y-3">
              <div className="text-xs font-mono font-bold text-emerald-300">Register User-Owned / Authorized Camera (RTSP, ONVIF, HLS, HTTPS)</div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                <input required value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder="Camera Name *" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white" />
                <select value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))} className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white">
                  <option value="authorized_rtsp">Authorized RTSP Stream (Relay)</option>
                  <option value="authorized_onvif">Authorized ONVIF Camera</option>
                  <option value="authorized_http">Authorized HTTPS JPEG Snapshot</option>
                  <option value="authorized_hls">Authorized HLS/MJPEG Stream</option>
                  <option value="public_traffic">Official Public Traffic Feed</option>
                  <option value="public_weather">Official Public Weather Feed</option>
                </select>
                <select value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))} className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white">
                  <option value="security">Authorized CCTV</option>
                  <option value="traffic">Traffic</option>
                  <option value="weather">Weather</option>
                  <option value="infrastructure">Infrastructure</option>
                  <option value="personal">Personal Device</option>
                </select>
                <input value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} placeholder="Location / Site Name" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white" />
                <input value={form.lat} onChange={e => setForm(f => ({ ...f, lat: e.target.value }))} placeholder="Latitude (optional)" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
                <input value={form.lon} onChange={e => setForm(f => ({ ...f, lon: e.target.value }))} placeholder="Longitude (optional)" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
              </div>
              <input required value={form.feedUrl} onChange={e => setForm(f => ({ ...f, feedUrl: e.target.value }))} placeholder="Stream URL: https://... or rtsp://host:554/stream1" className="w-full px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
              <input value={form.onvifUrl} onChange={e => setForm(f => ({ ...f, onvifUrl: e.target.value }))} placeholder="ONVIF Service URL (optional): http://host:80/onvif/device_service" className="w-full px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input value={form.username} onChange={e => setForm(f => ({ ...f, username: e.target.value }))} placeholder="Username (encrypted at rest, never echoed)" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
                <input type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="Password (encrypted at rest, never echoed)" className="px-3 py-2 rounded-lg bg-black/60 border border-slate-700 text-xs text-white font-mono" />
              </div>
              <div className="flex flex-wrap gap-4 text-[11px] text-slate-300">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.isLocalLan} onChange={e => setForm(f => ({ ...f, isLocalLan: e.target.checked }))} className="accent-cyan-500" />
                  Authorized Private LAN Device (e.g. 192.168.x.x)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.allowRecording} onChange={e => setForm(f => ({ ...f, allowRecording: e.target.checked }))} className="accent-amber-500" />
                  Allow Authorized Snapshot Logging
                </label>
              </div>
              <label className="flex items-start gap-2 text-[11px] text-emerald-200 cursor-pointer">
                <input type="checkbox" required checked={form.authorized} onChange={e => setForm(f => ({ ...f, authorized: e.target.checked }))} className="mt-0.5 accent-emerald-500" />
                <span>I confirm I own this camera, hold explicit authorization to monitor it, or it is an officially published public feed. No facial recognition or unauthorized recording will be performed.</span>
              </label>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowAddForm(false)} className="px-3 py-1.5 text-xs text-slate-400 hover:text-white cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer">Encrypt &amp; Save</button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {cameras.map(cam => (
              <div key={cam.id} className="rounded-xl border border-slate-800 bg-[#0A0E17] p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <StatusBadge status={cam.status} />
                      <FeedKindBadge kind={cam.feedKind} />
                      <h4 className="text-xs font-semibold text-white">{cam.name}</h4>
                      {cam.hasCredentials && (
                        <span className="inline-flex items-center gap-1 text-[9px] font-mono px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-300 border border-purple-500/30">
                          <Lock size={9} /> CREDENTIALS ENCRYPTED
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] font-mono text-slate-400 mt-1">
                      {cam.location} • {cam.type} {cam.feedUrl ? `• ${cam.feedUrl}` : ''}
                    </p>
                    <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                      Last checked: {formatTs(cam.lastCheckedAt)} • Last live: {formatTs(cam.lastConnectedAt)}
                      {cam.latencyMs !== null && cam.latencyMs !== undefined ? ` • ${cam.latencyMs} ms` : ''}
                    </p>
                    {(probeResults[cam.id]?.message || cam.lastProbeMessage) && (
                      <p className="text-[10px] font-mono text-cyan-300/90 mt-1">
                        {probeResults[cam.id]?.message || cam.lastProbeMessage}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => togglePin(cam)}
                      className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-mono text-cyan-300 cursor-pointer"
                    >
                      {pinnedIds.includes(cam.id) ? 'Pinned' : 'Pin'}
                    </button>
                    {perms.canProbePrivate && cam.type !== 'device_webcam' && (
                      <button
                        onClick={() => handleProbeCamera(cam.id)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-emerald-800/60 border border-slate-600 text-[10px] font-mono text-emerald-300 cursor-pointer"
                      >
                        Probe
                      </button>
                    )}
                    {perms.canManageCameras && !cam.isBuiltin && (
                      <button
                        onClick={() => handleDeleteCamera(cam.id)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/50 border border-slate-600 text-slate-400 hover:text-rose-300 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3 rounded-xl bg-amber-950/20 border border-amber-500/25 text-[10px] font-mono text-amber-200/90 flex items-start gap-2">
            <Info size={13} className="shrink-0 mt-0.5 text-amber-400" />
            <span>
              <strong>RTSP/ONVIF Browser Playback:</strong> Web browsers cannot decode raw <code>rtsp://</code> sockets directly. For authorized RTSP CCTV cameras, run <code>mediamtx</code> or <code>ffmpeg -rtsp_transport tcp -i rtsp://... -f hls stream.m3u8</code> on your trusted host and register the local HTTPS/HLS URL for live grid playback.
            </span>
          </div>
        </div>
      )}

      {/* ═══ ALERTS, RULES & AUDIT ═══ */}
      {subView === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
              <div className="text-xs font-mono font-bold text-rose-300 flex items-center gap-1.5"><Bell size={13} /> Availability &amp; Rule Alerts ({alerts.length})</div>
              {alerts.length === 0 ? (
                <p className="text-[11px] font-mono text-slate-500 py-4 text-center">No alerts recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {alerts.map(a => (
                    <div key={a.id} className={`p-2.5 rounded-lg border text-[11px] font-mono ${a.acknowledged ? 'bg-black/30 border-slate-800 text-slate-500' : 'bg-rose-950/25 border-rose-500/35 text-rose-200'}`}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold">[{a.severity}] {a.type}</span>
                        {!a.acknowledged && perms.canAckAlerts && (
                          <button onClick={() => handleAckAlert(a.id)} className="px-2 py-0.5 rounded bg-slate-800 border border-slate-600 text-[9px] text-emerald-300 cursor-pointer">
                            Ack
                          </button>
                        )}
                      </div>
                      <p className="mt-1">{a.message}</p>
                      <p className="text-[9px] text-slate-500 mt-1">{formatTs(a.timestamp)}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
              <div className="text-xs font-mono font-bold text-cyan-300">Monitoring Rules ({rules.length})</div>
              <div className="space-y-1.5">
                {rules.map(r => (
                  <div key={r.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-black/40 border border-slate-800 text-[10px] font-mono">
                    <div>
                      <span className="text-white">{r.name}</span>
                      <span className="text-slate-500 ml-2">({r.condition}, {r.severity})</span>
                    </div>
                    {perms.canManageCameras && (
                      <button onClick={() => handleDeleteRule(r.id)} className="text-slate-500 hover:text-rose-400 cursor-pointer">
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {perms.canManageCameras && (
                <form onSubmit={handleAddRule} className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800">
                  <input required value={ruleForm.name} onChange={e => setRuleForm(f => ({ ...f, name: e.target.value }))} placeholder="New rule name..." className="flex-1 min-w-[120px] px-2 py-1 rounded bg-black border border-slate-700 text-[10px] font-mono text-white" />
                  <select value={ruleForm.condition} onChange={e => setRuleForm(f => ({ ...f, condition: e.target.value }))} className="px-2 py-1 rounded bg-black border border-slate-700 text-[10px] font-mono text-slate-200">
                    <option value="status_offline">Offline</option>
                    <option value="auth_failure">Auth Fail</option>
                    <option value="latency_high">Latency High</option>
                    <option value="scene_change">Scene Delta</option>
                  </select>
                  <button type="submit" className="px-2.5 py-1 rounded bg-cyan-600 text-[10px] font-mono font-bold text-white cursor-pointer">Add</button>
                </form>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 space-y-2">
              <div className="text-xs font-mono font-bold text-amber-300 flex items-center gap-1.5"><FileText size={13} /> Security &amp; Connection Audit Log</div>
              {!perms.canViewAudit ? (
                <p className="text-[11px] font-mono text-amber-300/80 py-4 text-center"><Lock size={12} className="inline mr-1" /> Owner/Admin role required to view audit logs.</p>
              ) : audit.length === 0 ? (
                <p className="text-[11px] font-mono text-slate-500 py-4 text-center">No audit events recorded yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                  {audit.map(entry => (
                    <div key={entry.id} className="p-2 rounded bg-black/40 border border-slate-800/80 text-[10px] font-mono">
                      <div className="flex justify-between gap-2 text-slate-300">
                        <span className="text-emerald-300">{entry.action}</span>
                        <span className="text-slate-500">{formatTs(entry.timestamp)}</span>
                      </div>
                      <div className="text-slate-400 mt-0.5">{entry.actorId} ({entry.actorRole}) • {entry.cameraName || 'system'}</div>
                      {entry.detail && <div className="text-slate-500 mt-0.5 break-all">{entry.detail}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ═══ AI ANALYST ═══ */}
      {subView === 'ai' && (
        <div className="space-y-3">
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-cyan-500/30 space-y-3">
            <div className="text-xs font-mono font-bold text-cyan-300 flex items-center gap-2">
              <Sparkles size={14} /> JASPER AI Surveillance &amp; Geospatial Analyst
            </div>
            <p className="text-[11px] text-slate-400">
              Summarizes real camera availability, detects technical failures, reviews snapshot scene-change deltas, and integrates active NASA GIBS satellite context. Never sends credentials or performs facial identification.
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                'Summarize camera availability and offline failures',
                'Check if any authorized feed needs attention',
                'Summarize satellite overlay context with active cameras'
              ].map(p => (
                <button key={p} onClick={() => setAiQuestion(p)} className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[10px] font-mono text-slate-300 cursor-pointer">
                  {p}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                value={aiQuestion}
                onChange={e => setAiQuestion(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleRunAiSummary()}
                placeholder="Ask about availability, outages, rules, or satellite context..."
                className="flex-1 px-3 py-2 rounded-xl bg-black border border-slate-700 text-xs font-mono text-white"
              />
              <button
                onClick={handleRunAiSummary}
                disabled={aiLoading}
                className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-xs font-mono font-bold text-white cursor-pointer"
              >
                {aiLoading ? 'ANALYZING...' : 'ANALYZE'}
              </button>
            </div>
          </div>

          {aiResult && (
            <div className="p-4 rounded-2xl bg-[#0A0E17] border border-cyan-500/30 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                <span>Source: <b className="text-cyan-300">{aiResult.source}</b></span>
                <span>{formatTs(aiResult.generatedAt)}</span>
              </div>
              <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap leading-relaxed">{aiResult.summary}</pre>
            </div>
          )}
        </div>
      )}

      {/* ═══ LOCAL WEBCAM ═══ */}
      {subView === 'webcam' && (
        <VisionSentinelWidget onClose={() => setSubView('grid')} />
      )}

      {/* ═══ FULLSCREEN MODAL ═══ */}
      {fullscreenCam && (
        <div className="fixed inset-0 z-[10050] bg-black/95 p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2 min-w-0">
              <StatusBadge status={fullscreenCam.status} />
              <span className="font-mono text-sm font-bold text-white truncate">{fullscreenCam.name}</span>
              <span className="font-mono text-[10px] text-slate-400 truncate hidden sm:inline">— {fullscreenCam.location}</span>
            </div>
            <button
              onClick={() => setFullscreenCam(null)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-rose-700 text-xs font-mono text-white flex items-center gap-1 cursor-pointer"
            >
              <X size={14} /> Close
            </button>
          </div>
          <div className="flex-1 min-h-0 flex items-center justify-center bg-black rounded-xl overflow-hidden border border-slate-800">
            {fullscreenCam.videoUrl && fullscreenCam.videoUrl.endsWith('.mp4') ? (
              <video src={fullscreenCam.videoUrl} autoPlay loop muted playsInline controls className="max-w-full max-h-full object-contain" />
            ) : fullscreenCam.feedUrl?.startsWith('http') ? (
              <img src={resolveFrameUrl(fullscreenCam, refreshTick, Boolean(fullscreenCam.hasCredentials))} alt={fullscreenCam.name} className="max-w-full max-h-full object-contain" />
            ) : (
              <div className="text-slate-400 font-mono text-xs text-center p-6">
                Direct browser preview unavailable for this protocol. Use Local Webcam view or configure an RTSP→HLS relay.
              </div>
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>{fullscreenCam.providerName || fullscreenCam.source} • {fullscreenCam.license || 'Authorized Camera'}</span>
            {fullscreenCam.feedUrl?.startsWith('http') && (
              <a href={fullscreenCam.feedUrl} target="_blank" rel="noopener noreferrer" className="text-cyan-300 hover:underline flex items-center gap-1">
                Open Original Source <ExternalLink size={10} />
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
