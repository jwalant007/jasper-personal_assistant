import React, { useState, useEffect } from 'react';
import {
  CheckCircle2, Cpu, Download, Key, Lock, Monitor, RefreshCw,
  Server, Shield, Trash2, AlertTriangle, Palette, Volume2
} from 'lucide-react';
import {
  getApiBase, getServerIp, setServerIp, setServerToCloud, setServerToLocalhost,
  RENDER_CLOUD_HOST
} from '../../utils/apiConfig';
import { AGENT_META } from './agentRegistry';

const STATUS_BADGES = {
  configured: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  local_ready: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  local_only: 'bg-slate-700/40 text-slate-300 border-white/10',
  browser_only: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  partial: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  requires_credentials: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  user_key_required: 'bg-amber-500/10 text-amber-300 border-amber-500/25',
  disabled_by_policy: 'bg-rose-500/15 text-rose-300 border-rose-500/30'
};

export default function Os3SettingsView({
  apiKey,
  onSaveAiConfig,
  aiProvider,
  ollamaModel,
  availableOllamaModels,
  currentTheme,
  setCurrentTheme,
  onOpenDownloads,
  onLockSystem,
  onToggleClassicDesktop,
  onRefreshStatus,
  osStatus
}) {
  const [keyInput, setKeyInput] = useState(apiKey || '');
  const [providerInput, setProviderInput] = useState(aiProvider || 'gemini');
  const [ollamaInput, setOllamaInput] = useState(ollamaModel || 'llama3.2:latest');
  const [serverInput, setServerInput] = useState(() => getServerIp());
  const [authTokenInput, setAuthTokenInput] = useState(() => localStorage.getItem('jasper_auth_token') || '');
  const [integrations, setIntegrations] = useState([]);
  const [autonomyLevel, setAutonomyLevel] = useState(1);
  const [agentsEnabled, setAgentsEnabled] = useState({ automation: true, intelligence: true, sentinel: true });
  const [toast, setToast] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  // Daily Rotating Password (ntfy) state (never holds plaintext passwords or ntfy secrets)
  const [dpStatus, setDpStatus] = useState(null);
  const [dpResetTime, setDpResetTime] = useState('06:00');
  const [dpTimezone, setDpTimezone] = useState('Asia/Kolkata');
  const [dpLength, setDpLength] = useState(20);
  const [dpBusy, setDpBusy] = useState(false);
  const [dpError, setDpError] = useState('');

  const loadSettingsData = async () => {
    try {
      const [intRes, permRes, dpRes] = await Promise.allSettled([
        fetch(`${getApiBase()}/api/os3/integrations`).then(r => r.json()),
        fetch(`${getApiBase()}/api/os3/permissions`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/security/daily-password/status`).then(r => r.ok ? r.json() : null)
      ]);
      if (intRes.status === 'fulfilled' && Array.isArray(intRes.value?.integrations)) {
        setIntegrations(intRes.value.integrations);
      }
      if (permRes.status === 'fulfilled' && permRes.value?.success) {
        setAutonomyLevel(permRes.value.autonomyLevel ?? 1);
        setAgentsEnabled(permRes.value.agentsEnabled || { automation: true, intelligence: true, sentinel: true });
      }
      if (dpRes.status === 'fulfilled' && dpRes.value?.success && dpRes.value?.status) {
        setDpStatus(dpRes.value.status);
        setDpResetTime(dpRes.value.status.resetTime || '06:00');
        setDpTimezone(dpRes.value.status.timezone || 'Asia/Kolkata');
        setDpLength(dpRes.value.status.passwordLength || 20);
      }
    } catch {}
  };

  const handleDpRotate = async (isRetry = false) => {
    setDpBusy(true);
    setDpError('');
    try {
      const ep = isRetry ? '/api/security/daily-password/retry' : '/api/security/daily-password/rotate';
      const res = await fetch(`${getApiBase()}${ep}`, { method: 'POST' });
      const data = await res.json();
      if (data.status) setDpStatus(data.status);
      if (!res.ok || !data.success) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      showToast('New daily password generated and delivered via ntfy. Previous password expired.');
    } catch (err) {
      setDpError(err.message);
    } finally {
      setDpBusy(false);
    }
  };

  const handleDpSaveConfig = async (e) => {
    e.preventDefault();
    setDpBusy(true);
    setDpError('');
    try {
      const res = await fetch(`${getApiBase()}/api/security/daily-password/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resetTime: dpResetTime,
          timezone: dpTimezone,
          passwordLength: Number(dpLength) || 20,
          enabled: dpStatus ? dpStatus.enabled : true
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setDpStatus(data.status);
      showToast('Daily password rotation schedule updated.');
    } catch (err) {
      setDpError(err.message);
    } finally {
      setDpBusy(false);
    }
  };

  const handleDpToggleEnabled = async () => {
    if (!dpStatus) return;
    setDpBusy(true);
    setDpError('');
    try {
      const res = await fetch(`${getApiBase()}/api/security/daily-password/config`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !dpStatus.enabled })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setDpStatus(data.status);
      showToast(`Daily rotating password ${data.status.enabled ? 'enabled' : 'paused'}.`);
    } catch (err) {
      setDpError(err.message);
    } finally {
      setDpBusy(false);
    }
  };

  useEffect(() => {
    loadSettingsData();
  }, []);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3500);
  };

  const handleSaveAi = (e) => {
    e.preventDefault();
    setServerIp(serverInput.trim() || RENDER_CLOUD_HOST);
    if (authTokenInput.trim()) {
      localStorage.setItem('jasper_auth_token', authTokenInput.trim());
    }
    onSaveAiConfig?.({
      apiKey: keyInput.trim(),
      provider: providerInput,
      ollamaModel: ollamaInput,
      serverIp: serverInput.trim() || RENDER_CLOUD_HOST
    });
    showToast('AI provider, server uplink & token preferences saved.');
    onRefreshStatus?.();
  };

  const handleSavePolicy = async (nextLevel, nextAgents) => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/os3/permissions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autonomyLevel: nextLevel, agentsEnabled: nextAgents })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setAutonomyLevel(data.settings.autonomyLevel);
      setAgentsEnabled(data.settings.agentsEnabled);
      showToast('Autonomy & agent policy updated.');
      onRefreshStatus?.();
    } catch (err) {
      setError(`Could not save policy to server (${err.message}). Enter a valid backend auth token above if running on Render Cloud.`);
    } finally {
      setSaving(false);
    }
  };

  const handleClearActivity = async () => {
    try {
      const res = await fetch(`${getApiBase()}/api/os3/activity`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      showToast('Activity log cleared.');
      onRefreshStatus?.();
    } catch (err) {
      setError(`Could not clear activity log (${err.message}).`);
    }
  };

  const themes = [
    { id: 'obsidian-modern', name: 'Obsidian OS 3.0' },
    { id: 'cyber-blue', name: 'Cyber Blue' },
    { id: 'matrix-green', name: 'Matrix Green' },
    { id: 'matte-gold', name: 'Obsidian Gold' },
    { id: 'pure-white', name: 'Light Surface' }
  ];

  return (
    <div className="space-y-5 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-white">Settings & Integration Center</h1>
          <p className="text-xs text-slate-400">Configure AI models, autonomy levels, agent toggles, server uplink & security</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={onOpenDownloads} className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer">
            <Download size={13} /> Downloads Hub
          </button>
          <button onClick={onLockSystem} className="px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-xs text-rose-200 flex items-center gap-1.5 cursor-pointer">
            <Lock size={13} /> Lock Terminal
          </button>
          {onToggleClassicDesktop && (
            <button onClick={onToggleClassicDesktop} className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-slate-300 flex items-center gap-1.5 cursor-pointer">
              <Monitor size={13} /> Spatial Desktop
            </button>
          )}
        </div>
      </div>

      {toast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          <CheckCircle2 size={14} className="text-emerald-400" /> {toast}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle size={14} className="text-amber-400" /> {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* AI Provider & Server Uplink */}
        <form onSubmit={handleSaveAi} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Cpu size={14} className="text-cyan-400" /> AI Engine & Server Uplink
          </h2>

          <div className="grid grid-cols-2 gap-2">
            {['gemini', 'ollama'].map(p => (
              <button
                key={p}
                type="button"
                onClick={() => setProviderInput(p)}
                className={`py-2 px-3 rounded-xl border text-xs font-medium cursor-pointer transition-all ${
                  providerInput === p ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-black/40 text-slate-400 border-white/[0.08] hover:text-white'
                }`}
              >
                {p === 'gemini' ? 'Google Gemini Cloud' : 'Ollama Local LLM'}
              </button>
            ))}
          </div>

          {providerInput === 'gemini' ? (
            <div className="space-y-1.5">
              <label className="text-[11px] text-slate-400 flex items-center gap-1.5"><Key size={12} /> Gemini API Key (stored in your browser only)</label>
              <input
                type="password"
                value={keyInput}
                onChange={(e) => setKeyInput(e.target.value)}
                placeholder="AIzaSy..."
                className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="text-[11px] text-slate-400">Local Ollama Model</label>
              <select
                value={ollamaInput}
                onChange={(e) => setOllamaInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                {(availableOllamaModels || ['llama3.2:latest']).map(m => (
                  <option key={m} value={m}>{m}</option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-slate-400 flex items-center gap-1.5"><Server size={12} /> Backend Host</label>
              <div className="flex items-center gap-2 text-[10px]">
                <button type="button" onClick={() => { setServerToCloud(); setServerInput(RENDER_CLOUD_HOST); }} className="text-cyan-400 hover:underline cursor-pointer">Render Cloud</button>
                <button type="button" onClick={() => { setServerToLocalhost(); setServerInput('localhost'); }} className="text-slate-400 hover:underline cursor-pointer">Localhost</button>
              </div>
            </div>
            <input
              value={serverInput}
              onChange={(e) => setServerInput(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] text-slate-400">Backend Auth Token (`x-jasper-token` for protected Render endpoints)</label>
            <input
              type="password"
              value={authTokenInput}
              onChange={(e) => setAuthTokenInput(e.target.value)}
              placeholder="Optional in local dev; required for protected cloud writes"
              className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/[0.1] text-xs text-white font-mono focus:outline-none focus:border-cyan-400"
            />
          </div>

          <button type="submit" className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] text-xs font-semibold cursor-pointer">
            Save AI & Uplink Configuration
          </button>
        </form>

        {/* 4-Level Autonomy & Agent Controls */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-5 space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Shield size={14} className="text-emerald-400" /> 4-Level Autonomy & Agents
          </h2>

          <div className="space-y-2">
            <div className="text-[11px] text-slate-400">Maximum Auto-Execute Level (L3 & L4 always require explicit approval)</div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { lvl: 1, title: 'L1 · Read-Only Only', desc: 'Safest default. Confirms all changes.' },
                { lvl: 2, title: 'L2 · Reversible Actions', desc: 'Auto-runs reversible tasks; confirms L3/L4.' }
              ].map(opt => (
                <button
                  key={opt.lvl}
                  type="button"
                  disabled={saving}
                  onClick={() => handleSavePolicy(opt.lvl, agentsEnabled)}
                  className={`p-3 rounded-xl border text-left cursor-pointer transition-all ${
                    autonomyLevel === opt.lvl ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200' : 'bg-black/40 border-white/[0.08] text-slate-400 hover:text-white'
                  }`}
                >
                  <div className="text-xs font-semibold">{opt.title}</div>
                  <div className="text-[10px] opacity-80 mt-0.5">{opt.desc}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-white/[0.07]">
            <div className="text-[11px] text-slate-400">Enable / Disable Specialised Agents</div>
            {['automation', 'intelligence', 'sentinel'].map(id => {
              const meta = AGENT_META[id];
              const enabled = agentsEnabled[id] !== false;
              return (
                <div key={id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/40 border border-white/[0.06]">
                  <div>
                    <div className={`text-xs font-semibold ${meta.accentClass}`}>{meta.fullTitle}</div>
                    <div className="text-[10px] text-slate-500">{meta.verbs}</div>
                  </div>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleSavePolicy(autonomyLevel, { ...agentsEnabled, [id]: !enabled })}
                    className={`px-3 py-1 rounded-full text-[10px] font-mono border cursor-pointer ${
                      enabled ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' : 'bg-slate-700/40 text-slate-400 border-white/10'
                    }`}
                  >
                    {enabled ? 'ENABLED' : 'PAUSED'}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="pt-2 border-t border-white/[0.07] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-slate-400 flex items-center gap-1.5"><Palette size={12} /> Visual Theme</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {themes.map(t => (
                <button
                  key={t.id}
                  onClick={() => setCurrentTheme?.(t.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer ${
                    currentTheme === t.id ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-black/40 text-slate-400 border-white/[0.08] hover:text-white'
                  }`}
                >
                  {t.name}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={handleClearActivity}
            className="w-full py-2 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/30 text-xs text-slate-300 hover:text-rose-200 flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Trash2 size={13} /> Clear OS 3.0 Activity Log
          </button>
        </div>
      </div>

      {/* Daily Rotating Password Security Section (ntfy) */}
      <div className="rounded-2xl border border-emerald-500/25 bg-[#0D1119]/90 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
              <Key size={16} />
            </div>
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-white">Daily Rotating Password (ntfy)</h2>
              <p className="text-[11px] text-slate-400">CSPRNG 16–24 char password rotated every 24h, scrypt-hashed at rest, delivered via authenticated HTTPS ntfy</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {dpStatus && (
              <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                dpStatus.active ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                : dpStatus.ntfyConfigured ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                : 'bg-slate-700/40 text-slate-300 border-white/10'
              }`}>
                {dpStatus.active ? 'ACTIVE' : (dpStatus.ntfyConfigured ? 'READY (NOT ROTATED)' : 'NTFY UNCONFIGURED')}
              </span>
            )}
            <button
              type="button"
              onClick={handleDpToggleEnabled}
              disabled={dpBusy || !dpStatus}
              className="px-2.5 py-1 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[10px] font-mono text-slate-200 cursor-pointer disabled:opacity-50"
            >
              {dpStatus?.enabled ? 'PAUSE' : 'ENABLE'}
            </button>
          </div>
        </div>

        {dpError && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            <AlertTriangle size={14} className="shrink-0 text-rose-400" />
            <span>{dpError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
            <div className="text-[10px] font-mono text-slate-500 uppercase">Current Status</div>
            <div className="text-sm font-semibold text-white mt-0.5">
              {dpStatus ? (dpStatus.active ? 'Daily Active' : (dpStatus.enabled ? 'Pending First Rotation' : 'Paused')) : 'Auth Required'}
            </div>
            <div className="text-[10px] text-slate-500 mt-1">{dpStatus?.rotationCount || 0} rotation(s) · {dpStatus?.expiredHistoryCount || 0} expired</div>
          </div>

          <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
            <div className="text-[10px] font-mono text-slate-500 uppercase">Last Rotation</div>
            <div className="text-xs font-mono text-slate-200 mt-1">
              {dpStatus?.lastRotationAt ? new Date(dpStatus.lastRotationAt).toLocaleString() : 'Never'}
            </div>
          </div>

          <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
            <div className="text-[10px] font-mono text-slate-500 uppercase">Next Scheduled</div>
            <div className="text-xs font-mono text-cyan-300 mt-1">
              {dpStatus?.nextRotationAt ? new Date(dpStatus.nextRotationAt).toLocaleString() : '—'}
            </div>
            {dpStatus?.overdue && <div className="text-[10px] text-amber-400 mt-0.5">Overdue — will rotate on next check</div>}
          </div>

          <div className="rounded-xl bg-black/40 border border-white/[0.07] p-3">
            <div className="text-[10px] font-mono text-slate-500 uppercase">ntfy Delivery</div>
            <div className={`text-sm font-semibold mt-0.5 uppercase ${
              dpStatus?.deliveryStatus === 'delivered' ? 'text-emerald-300'
              : dpStatus?.deliveryStatus === 'failed' ? 'text-rose-300'
              : 'text-amber-300'
            }`}>
              {dpStatus?.deliveryStatus || 'unknown'}
            </div>
            <div className="text-[10px] text-slate-500 mt-1 truncate">
              {dpStatus?.lastDeliveryError || (dpStatus?.ntfyAuthConfigured ? 'Auth token configured' : 'Set NTFY_AUTH_TOKEN on server')}
            </div>
          </div>
        </div>

        <form onSubmit={handleDpSaveConfig} className="flex flex-wrap items-end gap-2.5 pt-2 border-t border-white/[0.07]">
          <div className="space-y-1">
            <label className="text-[10px] font-mono text-slate-400 block">Daily Reset Time</label>
            <input
              type="time"
              value={dpResetTime}
              onChange={(e) => setDpResetTime(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/[0.1] text-xs font-mono text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-mono text-slate-400 block">Timezone</label>
            <input
              type="text"
              value={dpTimezone}
              onChange={(e) => setDpTimezone(e.target.value)}
              placeholder="Asia/Kolkata"
              className="px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/[0.1] text-xs font-mono text-white w-36"
            />
          </div>
          <div className="space-y-1">
            <label className="text-[10px] font-mono text-slate-400 block">Length (16–24)</label>
            <input
              type="number"
              min={16}
              max={24}
              value={dpLength}
              onChange={(e) => setDpLength(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/[0.1] text-xs font-mono text-white w-20"
            />
          </div>
          <button
            type="submit"
            disabled={dpBusy}
            className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-xs font-medium text-white cursor-pointer disabled:opacity-50"
          >
            Save Schedule
          </button>
          <div className="flex items-center gap-2 ml-auto">
            {dpStatus?.deliveryStatus === 'failed' && (
              <button
                type="button"
                disabled={dpBusy}
                onClick={() => handleDpRotate(true)}
                className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold text-amber-200 cursor-pointer disabled:opacity-50"
              >
                Retry Delivery
              </button>
            )}
            <button
              type="button"
              disabled={dpBusy || !dpStatus}
              onClick={() => handleDpRotate(false)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw size={12} className={dpBusy ? 'animate-spin' : ''} />
              Regenerate &amp; Send via ntfy
            </button>
          </div>
        </form>

        <div className="text-[10px] font-mono text-slate-500 bg-black/35 border border-white/[0.06] rounded-xl px-3 py-2 leading-relaxed">
          Configure server environment variables (never stored in frontend JS): <code className="text-slate-300">NTFY_PASSWORD_TOPIC</code>, <code className="text-slate-300">NTFY_AUTH_TOKEN</code> (or <code className="text-slate-300">NTFY_USERNAME</code> + <code className="text-slate-300">NTFY_PASSWORD</code>), optional <code className="text-slate-300">NTFY_SERVER_URL</code> (HTTPS), and emergency recovery <code className="text-slate-300">JASPER_RECOVERY_SECRET</code>. Passwords are never displayed here or written to logs.
        </div>
      </div>

      {/* Live Integration Readiness Matrix */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Live Integration Readiness Matrix</h2>
            <p className="text-[11px] text-slate-500">Honest runtime status of every external API, local bridge & security boundary (secrets never exposed)</p>
          </div>
          <button onClick={loadSettingsData} className="text-xs text-cyan-400 hover:text-cyan-300 flex items-center gap-1 cursor-pointer">
            <RefreshCw size={12} /> Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {integrations.map(item => (
            <div key={item.id} className="rounded-xl border border-white/[0.07] bg-black/40 p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-white">{item.name}</div>
                <span className={`shrink-0 text-[9px] font-mono uppercase px-1.5 py-0.5 rounded border ${STATUS_BADGES[item.status] || 'bg-white/5 text-slate-300 border-white/10'}`}>
                  {item.status.replace(/_/g, ' ')}
                </span>
              </div>
              <div className="text-[10px] text-slate-400 leading-relaxed">{item.detail}</div>
              <div className="text-[9px] font-mono text-slate-500 uppercase">{item.category} · {item.agent}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
