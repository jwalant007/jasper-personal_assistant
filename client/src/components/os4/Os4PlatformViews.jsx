import React, { useState, useEffect, Suspense } from 'react';
import {
  Activity, CheckCircle2, Cpu, FlaskConical, HardDrive, Lock,
  Network, Plug, Plus, RefreshCw, Shield, Smartphone, Trash2, AlertTriangle
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';
import { getToolById } from '../os3/agentRegistry';

const api = (path, opts = {}) =>
  fetch(`${getApiBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  });

// ── Feature 9: JASPER Watchtower ─────────────────────────────────────────────
export function Os4WatchtowerView() {
  const [data, setData] = useState(null);
  const load = async () => {
    try { setData(await api('/api/os4/watchtower')); } catch {}
  };
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, []);

  const hist = (data?.history || []).slice(0, 20).reverse();

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-emerald-500/25 bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-emerald-400">OS 4.0 · Reliability Monitor</div>
          <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Activity size={18} className="text-emerald-400" /> JASPER Watchtower</h1>
          <p className="text-xs text-slate-400">Live service availability, RAM/RSS telemetry history & incident alerts</p>
        </div>
        <span className={`text-[11px] font-mono px-3 py-1 rounded-full border ${data?.status === 'DEGRADED' ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'}`}>
          {data?.status || 'PROBING'}
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/[0.08] bg-[#0D1119] p-4"><div className="text-[10px] font-mono text-slate-500">RAM USED</div><div className="text-xl font-semibold text-white mt-1">{data?.current?.ramUsedPct ?? '—'}%</div></div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0D1119] p-4"><div className="text-[10px] font-mono text-slate-500">PROCESS RSS</div><div className="text-xl font-semibold text-white mt-1">{data?.current?.processRssMb ?? '—'} MB</div></div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0D1119] p-4"><div className="text-[10px] font-mono text-slate-500">LOAD AVG (1M)</div><div className="text-xl font-semibold text-white mt-1">{data?.current?.loadAvg1m ?? '—'}</div></div>
        <div className="rounded-xl border border-white/[0.08] bg-[#0D1119] p-4"><div className="text-[10px] font-mono text-slate-500">INCIDENTS</div><div className="text-xl font-semibold text-white mt-1">{data?.incidents?.length ?? 0}</div></div>
      </div>

      {/* Live RAM Sparkline Bar Chart */}
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Memory Utilization History</h3>
        <div className="h-32 flex items-end gap-1.5 px-2">
          {hist.length === 0 ? <div className="text-xs text-slate-500 m-auto">Collecting telemetry...</div> : hist.map((s, i) => (
            <div key={i} title={`${s.ramUsedPct}% @ ${s.timestamp}`} className={`flex-1 rounded-t transition-all ${s.ramUsedPct > 88 ? 'bg-rose-500' : 'bg-cyan-400/80'}`} style={{ height: `${Math.max(8, s.ramUsedPct)}%` }} />
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Core Services</h3>
          {(data?.services || []).map(s => (
            <div key={s.id} className="flex items-center justify-between px-3 py-2 rounded-lg bg-black/40 border border-white/[0.05] text-xs">
              <span className="text-slate-200">{s.name}</span>
              <span className="text-[10px] font-mono text-emerald-400 uppercase">{s.status}</span>
            </div>
          ))}
        </div>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">Recent Incidents</h3>
          {(data?.incidents || []).length === 0 ? (
            <div className="text-xs text-slate-500 py-4 text-center">Zero active incidents recorded.</div>
          ) : data.incidents.map(inc => (
            <div key={inc.id} className="px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">{inc.message}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Feature 3: Digital Twin ──────────────────────────────────────────────────
export function Os4DigitalTwinView() {
  const [twin, setTwin] = useState(null);
  const load = async () => {
    try {
      const data = await api('/api/os4/digital-twin');
      setTwin(data.twin);
    } catch {}
  };
  useEffect(() => { load(); }, []);

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-cyan-500/25 bg-[#0D1119]/95 p-5 flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Environment Topology</div>
          <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Network size={18} className="text-cyan-400" /> JASPER Digital Twin</h1>
          <p className="text-xs text-slate-400">Live digital map of host hardware, devices, agents, missions & workflows</p>
        </div>
        <button onClick={load} className="px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/10 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"><RefreshCw size={12} /> Sync</button>
      </div>

      {twin && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {twin.nodes.map(n => (
            <div key={n.id} className={`rounded-xl border p-4 bg-[#0D1119]/90 space-y-1.5 ${n.type === 'core' ? 'border-cyan-400/45' : n.type === 'agent' ? 'border-violet-400/35' : 'border-white/[0.08]'}`}>
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="uppercase text-cyan-300">{n.type}</span>
                <span className={n.status === 'online' || n.status === 'completed' ? 'text-emerald-400' : 'text-amber-300'}>{n.status}</span>
              </div>
              <div className="text-xs font-semibold text-white">{n.label}</div>
              <div className="text-[11px] text-slate-400">{n.meta || n.id}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Feature 11: JASPER Lab ───────────────────────────────────────────────────
export function Os4JasperLabView() {
  const [experiments, setExperiments] = useState([]);
  const [prompt, setPrompt] = useState('');
  const [modelLabel, setModelLabel] = useState('gemini-1.5-flash');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const data = await api('/api/os4/lab');
      setExperiments(data.experiments || []);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  const handleRun = async (e) => {
    e.preventDefault();
    if (!prompt.trim()) return;
    setRunning(true); setError('');
    try {
      await api('/api/os4/lab/run', { method: 'POST', body: JSON.stringify({ prompt: prompt.trim(), modelLabel }) });
      setPrompt('');
      load();
    } catch (e2) { setError(e2.message); }
    finally { setRunning(false); }
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-violet-500/25 bg-[#0D1119]/95 p-5">
        <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-violet-400">OS 4.0 · AI Experiment Studio</div>
        <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><FlaskConical size={18} className="text-violet-400" /> JASPER Lab</h1>
        <p className="text-xs text-slate-400">Benchmark prompts, inspect response latency & track experiment history without impacting production state</p>
      </div>
      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}
      <form onSubmit={handleRun} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
          <input value={modelLabel} onChange={(e) => setModelLabel(e.target.value)} className="w-full sm:w-44 px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white font-mono" />
          <input required value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Enter test prompt to benchmark..." className="w-full sm:flex-1 px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white" />
          <button type="submit" disabled={running} className="px-4 py-2.5 sm:py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50">{running ? 'Testing...' : 'Run Benchmark'}</button>
        </div>
      </form>
      <div className="space-y-2.5">
        {experiments.map(exp => (
          <div key={exp.id} className="rounded-xl border border-white/[0.08] bg-[#0D1119]/90 p-3.5 space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-mono">
              <span className="text-violet-300">{exp.modelLabel}</span>
              <span className="text-emerald-400">{exp.latencyMs}ms · {exp.outputLength} chars</span>
            </div>
            <div className="text-xs font-medium text-white">{exp.prompt}</div>
            <div className="text-[11px] text-slate-300 whitespace-pre-wrap">{exp.output}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Feature 14: Plugin Marketplace ───────────────────────────────────────────
export function Os4PluginMarketplaceView() {
  const [plugins, setPlugins] = useState([]);
  const [cat, setCat] = useState('All');
  const [error, setError] = useState('');

  const load = async () => {
    try { setPlugins((await api('/api/os4/plugins')).plugins || []); }
    catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  const update = async (id, patch) => {
    try {
      await api(`/api/os4/plugins/${id}`, { method: 'POST', body: JSON.stringify(patch) });
      load();
    } catch (e) { setError(e.message); }
  };

  const cats = ['All', ...new Set(plugins.map(p => p.category))];
  const filtered = plugins.filter(p => cat === 'All' || p.category === cat);

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5">
        <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Trusted Extensions</div>
        <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Plug size={18} className="text-cyan-400" /> Plugin Marketplace</h1>
        <p className="text-xs text-slate-400">Inspect permissions, install, enable, disable & remove trusted J.A.S.P.E.R. integrations</p>
      </div>
      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}
      <div className="flex flex-wrap gap-1.5">
        {cats.map(c => (
          <button key={c} onClick={() => setCat(c)} className={`px-3 py-1 rounded-lg text-xs border cursor-pointer ${cat === c ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'text-slate-400 border-white/10'}`}>{c}</button>
        ))}
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {filtered.map(p => (
          <div key={p.id} className="rounded-xl border border-white/[0.08] bg-[#0D1119]/90 p-4 flex flex-col justify-between gap-3">
            <div>
              <div className="flex items-start justify-between gap-2">
                <div className="text-xs font-semibold text-white">{p.name}</div>
                <span className="text-[9px] font-mono text-slate-500">v{p.version}</span>
              </div>
              <p className="text-[11px] text-slate-400 mt-1">{p.desc}</p>
              <div className="flex flex-wrap gap-1 mt-2">
                {(p.permissions || []).map(perm => (
                  <span key={perm} className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 border border-white/10">{perm}</span>
                ))}
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
              <span className="text-[10px] font-mono text-slate-500">{p.category}</span>
              <div className="flex gap-1.5">
                {!p.installed ? (
                  <button onClick={() => update(p.id, { installed: true, enabled: true })} className="px-2.5 py-1 rounded-lg bg-cyan-500 text-[#05080F] text-[10px] font-semibold cursor-pointer">Install</button>
                ) : (
                  <>
                    <button onClick={() => update(p.id, { enabled: !p.enabled })} className={`px-2.5 py-1 rounded-lg text-[10px] font-mono border cursor-pointer ${p.enabled ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' : 'text-slate-400 border-white/10'}`}>{p.enabled ? 'ON' : 'OFF'}</button>
                    <button onClick={() => update(p.id, { installed: false })} className="px-2 py-1 rounded-lg text-[10px] text-rose-300 border border-rose-500/25 cursor-pointer">Remove</button>
                  </>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Feature 7: Cross-Device Continuity & Device Manager ──────────────────────
export function Os4DeviceManagerView() {
  const [state, setState] = useState({ devices: [], sharedContext: {}, handoffQueue: [] });
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState('android');
  const [authorized, setAuthorized] = useState(false);
  const [error, setError] = useState('');
  const DevicesHub = getToolById('devicesHub')?.component;

  const load = async () => {
    try { setState(await api('/api/os4/continuity')); } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  const handlePair = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const res = await api('/api/os4/continuity/pair', { method: 'POST', body: JSON.stringify({ name, platform, authorized }) });
      setState(res);
      setName(''); setAuthorized(false);
    } catch (e2) { setError(e2.message); }
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5">
        <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-sky-400">OS 4.0 · Cross-Device Continuity</div>
        <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Smartphone size={18} className="text-sky-400" /> Device Manager & Continuity</h1>
        <p className="text-xs text-slate-400">Pair authorized devices, sync context handoffs, revoke sessions & manage LAN hardware</p>
      </div>
      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}
      <form onSubmit={handlePair} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
          <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Device name (e.g. Pixel 9)" className="w-full sm:flex-1 px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white" />
          <select value={platform} onChange={(e) => setPlatform(e.target.value)} className="w-full sm:w-auto px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white">
            <option value="android">Android</option><option value="windows">Windows</option><option value="linux">Linux</option><option value="smart_tv">Smart TV</option><option value="smartwatch">Smartwatch</option><option value="iot">IoT</option>
          </select>
          <button type="submit" className="px-4 py-2.5 sm:py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#05080F] text-xs font-semibold flex items-center justify-center gap-1 cursor-pointer"><Plus size={13} /> Pair Device</button>
        </div>
        <label className="flex items-center gap-2 text-[11px] text-slate-300 cursor-pointer">
          <input type="checkbox" checked={authorized} onChange={(e) => setAuthorized(e.target.checked)} className="accent-sky-400" />
          I own or am explicitly authorized to link this device with J.A.S.P.E.R. Continuity.
        </label>
      </form>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {(state.devices || []).map(d => (
          <div key={d.id} className="rounded-xl border border-white/[0.08] bg-[#0D1119]/90 p-3.5 flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-white">{d.name}</div>
              <div className="text-[10px] font-mono text-slate-400">{d.platform} · Pair Code: {d.pairingCode}</div>
            </div>
            <button onClick={async () => setState(await api(`/api/os4/continuity/devices/${d.id}`, { method: 'DELETE' }))} className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer" title="Revoke"><Trash2 size={14} /></button>
          </div>
        ))}
      </div>
      {DevicesHub && (
        <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400 font-mono">Loading Hardware Hub...</div>}>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/80 p-3"><DevicesHub /></div>
        </Suspense>
      )}
    </div>
  );
}

// ── Features 6 & 13: Local AI Mode + AES-256-GCM Encrypted Backup Panels ─────
export function Os4LocalAiAndBackupPanels() {
  const [localAi, setLocalAi] = useState(null);
  const [backups, setBackups] = useState([]);
  const [passphrase, setPassphrase] = useState('');
  const [label, setLabel] = useState('OS 4.0 Manual Snapshot');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = async () => {
    try {
      const [l, b] = await Promise.all([api('/api/os4/local-ai'), api('/api/os4/backups').catch(() => ({ backups: [] }))]);
      setLocalAi(l);
      setBackups(b.backups || []);
    } catch {}
  };
  useEffect(() => { load(); }, []);

  const handleBackup = async (e) => {
    e.preventDefault(); setMsg(''); setErr('');
    try {
      const res = await api('/api/os4/backups', { method: 'POST', body: JSON.stringify({ passphrase, label }) });
      setMsg(`Encrypted backup created (${res.backup.cipher}, ${Math.round(res.backup.sizeBytes / 1024)} KB).`);
      setPassphrase('');
      load();
    } catch (e2) { setErr(e2.message); }
  };

  const handleVerify = async (id) => {
    setMsg(''); setErr('');
    try {
      const res = await api(`/api/os4/backups/${id}/verify`, { method: 'POST', body: JSON.stringify({ passphrase: passphrase || null }) });
      setMsg(`Verify: SHA-256 ${res.result.hashValid ? 'VALID' : 'INVALID'}${res.result.decryptValid !== null ? ` · Decrypt ${res.result.decryptValid ? 'OK' : 'WRONG PASSPHRASE'}` : ''}`);
    } catch (e2) { setErr(e2.message); }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mt-4">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-5 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2"><Cpu size={14} className="text-cyan-400" /> Local AI Mode & Hardware</h2>
        {localAi ? (
          <div className="space-y-2 text-xs">
            <div className="text-slate-300">{localAi.hardware.cpuCores} CPU cores · {localAi.hardware.totalRamGb} GB RAM ({localAi.hardware.freeRamGb} GB free)</div>
            <div className="text-[11px] text-cyan-300 font-mono">Recommended tier: {localAi.recommendedModelTier}</div>
            <div className="text-[11px] text-slate-400">Ollama: <strong className={localAi.ollama.available ? 'text-emerald-400' : 'text-amber-300'}>{localAi.ollama.mode}</strong></div>
            <div className="text-[10px] text-slate-500">{localAi.hardware.gpuNote}</div>
          </div>
        ) : <div className="text-xs text-slate-500">Detecting hardware...</div>}
      </div>

      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-5 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2"><Lock size={14} className="text-emerald-400" /> Encrypted Digital Backup (AES-256-GCM)</h2>
        {msg && <div className="text-[11px] text-emerald-300">{msg}</div>}
        {err && <div className="text-[11px] text-amber-300">{err}</div>}
        <form onSubmit={handleBackup} className="space-y-2">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Backup label" className="w-full px-3 py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-white" />
          <div className="flex flex-col sm:flex-row gap-2">
            <input type="password" required minLength={8} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} placeholder="Passphrase (min 8 chars, never stored)" className="w-full sm:flex-1 px-3 py-2 sm:py-1.5 rounded-lg bg-black/50 border border-white/10 text-xs text-white" />
            <button type="submit" className="px-4 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer shrink-0">Backup</button>
          </div>
        </form>
        <div className="space-y-1.5 max-h-32 overflow-y-auto">
          {backups.map(b => (
            <div key={b.id} className="flex items-center justify-between text-[11px] bg-black/40 border border-white/[0.06] px-2.5 py-1.5 rounded-lg">
              <span className="text-slate-200 truncate">{b.label}</span>
              <button onClick={() => handleVerify(b.id)} className="text-cyan-400 hover:text-cyan-300 cursor-pointer shrink-0">Verify</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
