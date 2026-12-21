import React, { useState, useEffect } from 'react';
import {
  Camera, ShieldCheck, Plus, Trash2, ExternalLink, AlertTriangle,
  Video, Radio, RefreshCw, Info
} from 'lucide-react';
import VisionSentinelWidget from '../VisionSentinelWidget';
import { getApiBase } from '../../utils/apiConfig';

const CATEGORY_LABELS = {
  all: 'All Sources',
  personal: 'Personal Device',
  security: 'Authorized CCTV',
  traffic: 'Public Traffic',
  public_weather: 'Public Weather'
};

export default function CameraIntelligencePanel({ onClose }) {
  const [view, setView] = useState('registry'); // 'registry' | 'live_webcam'
  const [cameras, setCameras] = useState([]);
  const [category, setCategory] = useState('all');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [showAddForm, setShowAddForm] = useState(false);
  const [form, setForm] = useState({
    name: '',
    type: 'public_traffic',
    category: 'traffic',
    location: '',
    feedUrl: '',
    notes: '',
    authorized: false
  });
  const [submitting, setSubmitting] = useState(false);
  const [selectedCam, setSelectedCam] = useState(null);

  const loadCameras = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/os3/cameras`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setCameras(Array.isArray(data.cameras) ? data.cameras : []);
    } catch (err) {
      setError(`Camera registry unavailable (${err.message}). Local workstation webcam mode remains available below.`);
      setCameras([
        {
          id: 'cam_local_webcam',
          name: 'Local Workstation Camera',
          type: 'device_webcam',
          category: 'personal',
          location: 'This Device (Requires Browser Permission)',
          authorized: true,
          isBuiltin: true,
          source: 'Browser MediaDevices API',
          notes: 'Runs locally inside your browser with explicit camera permission.'
        }
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCameras();
  }, []);

  const handleAddCamera = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await fetch(`${getApiBase()}/api/os3/cameras`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form)
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setCameras(data.cameras || []);
      setForm({ name: '', type: 'public_traffic', category: 'traffic', location: '', feedUrl: '', notes: '', authorized: false });
      setShowAddForm(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (id) => {
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/os3/cameras/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setCameras(data.cameras || []);
      if (selectedCam?.id === id) setSelectedCam(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const filtered = cameras.filter(c => category === 'all' || c.category === category);

  return (
    <div className="space-y-4 text-slate-100">
      {/* Header & Mode Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-[#0D1119]/90 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Camera size={20} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Authorized Camera & Traffic Intelligence</h2>
            <p className="text-[11px] text-slate-400">User-owned CCTV, local webcam (consent-gated) & officially public feeds only</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setView('registry')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-all ${
              view === 'registry' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            Feed Registry ({cameras.length})
          </button>
          <button
            onClick={() => setView('live_webcam')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-all ${
              view === 'live_webcam' ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            Live Webcam & Motion
          </button>
          <button
            onClick={() => setShowAddForm(s => !s)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white flex items-center gap-1.5 cursor-pointer"
          >
            <Plus size={13} /> Add Authorized Feed
          </button>
        </div>
      </div>

      {/* Legal / Privacy Guardrail Notice */}
      <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/20 bg-emerald-950/20 px-4 py-2.5 text-[11px] text-emerald-200/90">
        <ShieldCheck size={15} className="shrink-0 mt-0.5 text-emerald-400" />
        <span>
          <strong>Compliance Policy:</strong> J.A.S.P.E.R. Sentinel never bypasses camera authentication, probes private networks for cameras, or accesses restricted surveillance feeds. Only connect devices you own, have written authorization to monitor, or officially published public traffic/weather cameras.
        </span>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle size={14} className="shrink-0 text-amber-400" />
          <span>{error}</span>
        </div>
      )}

      {showAddForm && (
        <form onSubmit={handleAddCamera} className="rounded-2xl border border-white/[0.1] bg-[#0D1119] p-4 space-y-3">
          <div className="text-xs font-semibold text-white">Register Authorized Camera or Official Public Traffic Feed</div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              required
              value={form.name}
              onChange={(e) => setForm(f => ({ ...f, name: e.target.value }))}
              placeholder="Camera Name (e.g. Home Driveway Cam)"
              className="px-3 py-2 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <input
              value={form.location}
              onChange={(e) => setForm(f => ({ ...f, location: e.target.value }))}
              placeholder="Location / City"
              className="px-3 py-2 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <select
              value={form.type}
              onChange={(e) => setForm(f => ({ ...f, type: e.target.value }))}
              className="px-3 py-2 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-emerald-400"
            >
              <option value="public_traffic">Official Public Traffic Feed (HTTPS)</option>
              <option value="authorized_hls">Authorized HLS/MJPEG Stream (HTTP/HTTPS)</option>
              <option value="authorized_rtsp">Authorized CCTV RTSP Stream (Requires Local Relay)</option>
            </select>
            <select
              value={form.category}
              onChange={(e) => setForm(f => ({ ...f, category: e.target.value }))}
              className="px-3 py-2 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-emerald-400"
            >
              <option value="traffic">Public Traffic</option>
              <option value="security">Authorized CCTV</option>
              <option value="public_weather">Public Weather</option>
              <option value="personal">Personal Device</option>
            </select>
          </div>
          <input
            required
            value={form.feedUrl}
            onChange={(e) => setForm(f => ({ ...f, feedUrl: e.target.value }))}
            placeholder="https://... or rtsp://... (never embed passwords in URLs if avoidable)"
            className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-emerald-400 font-mono"
          />
          <label className="flex items-start gap-2 text-[11px] text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={form.authorized}
              onChange={(e) => setForm(f => ({ ...f, authorized: e.target.checked }))}
              className="mt-0.5 accent-emerald-500"
            />
            <span>I confirm I own this camera, hold explicit authorization to monitor it, or this is an officially accessible public camera feed.</span>
          </label>
          <div className="flex items-center justify-end gap-2">
            <button type="button" onClick={() => setShowAddForm(false)} className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white cursor-pointer">Cancel</button>
            <button type="submit" disabled={submitting} className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50">
              {submitting ? 'Saving...' : 'Save Authorized Feed'}
            </button>
          </div>
        </form>
      )}

      {view === 'live_webcam' ? (
        <VisionSentinelWidget onClose={() => setView('registry')} />
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                <button
                  key={key}
                  onClick={() => setCategory(key)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-all ${
                    category === key
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                      : 'bg-white/[0.03] text-slate-400 border-white/[0.08] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <button onClick={loadCameras} className="text-[11px] text-slate-400 hover:text-emerald-300 flex items-center gap-1 cursor-pointer">
              <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {filtered.map(cam => (
              <div key={cam.id} className="rounded-xl border border-white/[0.08] bg-[#0D1119] p-4 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {cam.type === 'device_webcam' ? <Video size={15} className="text-emerald-400" /> : <Radio size={15} className="text-cyan-400" />}
                      <h4 className="text-xs font-semibold text-white">{cam.name}</h4>
                    </div>
                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                      {CATEGORY_LABELS[cam.category] || cam.category}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1.5">{cam.location || 'Unspecified location'}</p>
                  <p className="text-[10px] text-slate-500 mt-1">{cam.notes || cam.source}</p>
                </div>
                <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                  {cam.type === 'device_webcam' ? (
                    <button
                      onClick={() => setView('live_webcam')}
                      className="text-[11px] font-medium text-emerald-300 hover:text-emerald-200 cursor-pointer"
                    >
                      Open Live Motion Sentry →
                    </button>
                  ) : (
                    <button
                      onClick={() => setSelectedCam(cam)}
                      className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
                    >
                      Inspect Feed →
                    </button>
                  )}
                  {!cam.isBuiltin && (
                    <button
                      onClick={() => handleDelete(cam.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                      title="Remove camera entry"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {selectedCam && (
            <div className="rounded-2xl border border-cyan-500/30 bg-[#0D1119] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-semibold text-white">{selectedCam.name} — Feed Inspector</h4>
                <button onClick={() => setSelectedCam(null)} className="text-xs text-slate-400 hover:text-white cursor-pointer">Close</button>
              </div>
              <div className="text-[11px] font-mono text-slate-400 break-all">{selectedCam.feedUrl}</div>
              {selectedCam.feedUrl?.startsWith('rtsp') ? (
                <div className="flex items-start gap-2 rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-[11px] text-amber-200">
                  <Info size={14} className="shrink-0 mt-0.5 text-amber-400" />
                  <span>Browsers cannot play raw <code>rtsp://</code> feeds directly. Run a local RTSP→WebRTC/HLS relay (e.g. MediaMTX / FFmpeg) on your authorized host and register the resulting local HTTPS/HLS URL to view live video inside the browser.</span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="aspect-video w-full rounded-xl overflow-hidden bg-black border border-white/[0.08] flex items-center justify-center">
                    <img
                      src={selectedCam.feedUrl}
                      alt={selectedCam.name}
                      className="w-full h-full object-contain"
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  </div>
                  <a
                    href={selectedCam.feedUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[11px] text-cyan-300 hover:text-cyan-200"
                  >
                    <ExternalLink size={12} /> Open official source feed in new tab
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
