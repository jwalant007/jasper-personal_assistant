import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, AlertTriangle, Bot, Brain, CheckCircle2, Database, Eye, FileCheck2,
  KeyRound, Laptop, Lock, RefreshCw, Shield, ShieldAlert, ShieldCheck, Users, X
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Shield },
  { id: 'threats', label: 'Threats', icon: ShieldAlert },
  { id: 'alerts', label: 'Alerts', icon: AlertTriangle },
  { id: 'incidents', label: 'Incidents', icon: Activity },
  { id: 'auth', label: 'Auth Activity', icon: KeyRound },
  { id: 'sessions', label: 'Sessions', icon: Users },
  { id: 'rbac', label: 'Access Control', icon: Lock },
  { id: 'api', label: 'API Security', icon: ShieldCheck },
  { id: 'files', label: 'File Safety', icon: FileCheck2 },
  { id: 'ai', label: 'AI Security', icon: Brain },
  { id: 'privacy', label: 'Privacy', icon: Eye },
  { id: 'devices', label: 'Devices', icon: Laptop },
  { id: 'automation', label: 'Auto Guard', icon: Bot },
  { id: 'backups', label: 'Backups', icon: Database },
  { id: 'settings', label: 'Settings', icon: Lock }
];

const SEV_STYLE = {
  INFO: 'bg-slate-700/40 text-slate-300 border-slate-600/40',
  LOW: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  MEDIUM: 'bg-amber-500/15 text-amber-200 border-amber-500/35',
  HIGH: 'bg-orange-500/20 text-orange-200 border-orange-500/40',
  CRITICAL: 'bg-rose-600/25 text-rose-100 border-rose-500/60'
};

export default function SentinelCenter({ open, onClose }) {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [overview, setOverview] = useState(null);
  const [events, setEvents] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [roles, setRoles] = useState({});
  const [posture, setPosture] = useState(null);
  const [devices, setDevices] = useState([]);
  const [localEnv, setLocalEnv] = useState(null);
  const [backups, setBackups] = useState(null);
  const [privacyCfg, setPrivacyCfg] = useState(null);
  const [secretAudit, setSecretAudit] = useState(null);

  // Interactive test/scan inputs
  const [threatInput, setThreatInput] = useState('');
  const [threatResult, setThreatResult] = useState(null);
  const [aiInput, setAiInput] = useState('');
  const [aiResult, setAiResult] = useState(null);
  const [privacyInput, setPrivacyInput] = useState('');
  const [privacyResult, setPrivacyResult] = useState(null);
  const [fileScanResult, setFileScanResult] = useState(null);
  const [incTitle, setIncTitle] = useState('');
  const [devName, setDevName] = useState('');
  const [autoAction, setAutoAction] = useState('files:delete');
  const [autoTarget, setAutoTarget] = useState('');
  const [autoResult, setAutoResult] = useState(null);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(n => (n === msg ? '' : n)), 4000);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    const base = getApiBase();
    const get = (p) => fetch(`${base}${p}`).then(async r => ({ status: r.status, ok: r.ok, data: await r.json().catch(() => null) }));
    try {
      const [ov, ev, al, inc, ss, rb, ap, dv, bk, pr, sc] = await Promise.allSettled([
        get('/api/sentinel/overview'),
        get('/api/sentinel/events'),
        get('/api/sentinel/alerts'),
        get('/api/sentinel/incidents'),
        get('/api/sentinel/sessions'),
        get('/api/sentinel/rbac/roles'),
        get('/api/sentinel/api/posture'),
        get('/api/sentinel/devices'),
        get('/api/sentinel/backups'),
        get('/api/sentinel/privacy/settings'),
        get('/api/sentinel/secrets/audit')
      ]);
      if ([ov, ev, al].some(x => x.status === 'fulfilled' && x.value.status === 401)) {
        setError('Session expired — sign in again to access SENTINEL Security Center.');
      }
      if (ov.status === 'fulfilled' && ov.value.ok) setOverview(ov.value.data);
      if (ev.status === 'fulfilled' && ev.value.ok) setEvents(ev.value.data.events || []);
      if (al.status === 'fulfilled' && al.value.ok) setAlerts(al.value.data.alerts || []);
      if (inc.status === 'fulfilled' && inc.value.ok) setIncidents(inc.value.data.incidents || []);
      if (ss.status === 'fulfilled' && ss.value.ok) setSessions(ss.value.data.sessions || []);
      if (rb.status === 'fulfilled' && rb.value.ok) setRoles(rb.value.data.roles || {});
      if (ap.status === 'fulfilled' && ap.value.ok) setPosture(ap.value.data.posture || null);
      if (dv.status === 'fulfilled' && dv.value.ok) {
        setDevices(dv.value.data.devices || []);
        setLocalEnv(dv.value.data.environment || null);
      }
      if (bk.status === 'fulfilled' && bk.value.ok) setBackups(bk.value.data);
      if (pr.status === 'fulfilled' && pr.value.ok) setPrivacyCfg(pr.value.data.settings || null);
      if (sc.status === 'fulfilled' && sc.value.ok) setSecretAudit(sc.value.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (open) loadAll(); }, [open, loadAll]);

  const apiPost = async (path, body = {}) => {
    setError('');
    const r = await fetch(`${getApiBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  };

  if (!open) return null;

  const statusColor = overview?.status === 'CRITICAL' ? 'text-rose-300 border-rose-500/40 bg-rose-500/15'
    : overview?.status === 'ATTENTION' ? 'text-amber-200 border-amber-500/40 bg-amber-500/15'
    : 'text-emerald-300 border-emerald-500/35 bg-emerald-500/15';

  return (
    <div className="fixed inset-0 z-[10035] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl border border-rose-500/30 bg-[#080B12] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#120D16]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Shield size={18} className="text-rose-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white">SENTINEL Security Center</h2>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${statusColor}`}>{overview?.status || 'LOADING'}</span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">Real-time monitoring, deterministic threat detection, RBAC, privacy &amp; incident response</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={loadAll} disabled={loading} className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] cursor-pointer"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
            <button onClick={onClose} className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] cursor-pointer"><X size={14} /></button>
          </div>
        </div>

        {(error || notice) && (
          <div className="px-4 pt-2.5 space-y-1.5 shrink-0">
            {error && <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200 flex justify-between"><span>{error}</span><button onClick={() => setError('')} className="cursor-pointer">✕</button></div>}
            {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex justify-between"><span><CheckCircle2 size={12} className="inline mr-1" />{notice}</span><button onClick={() => setNotice('')} className="cursor-pointer">✕</button></div>}
          </div>
        )}

        <div className="flex items-center gap-1 px-3 py-2 border-b border-white/[0.07] overflow-x-auto no-scrollbar shrink-0">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${tab === id ? 'bg-rose-500/20 text-rose-200 border-rose-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.06] hover:text-white'}`}>
              <Icon size={11} /> {label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
          {tab === 'overview' && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {[
                { l: 'Security Events', v: overview?.events?.total ?? 0 },
                { l: 'High/Critical Alerts', v: overview?.events?.alerts ?? 0 },
                { l: 'Open Incidents', v: overview?.openIncidents ?? 0 },
                { l: 'Active Sessions', v: overview?.activeSessions ?? 0 }
              ].map(k => (
                <div key={k.l} className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                  <div className="text-[10px] font-mono text-slate-400 uppercase">{k.l}</div>
                  <div className="text-xl font-bold text-rose-300 mt-1">{k.v}</div>
                </div>
              ))}
            </div>
          )}

          {tab === 'threats' && (
            <div className="space-y-2.5">
              <textarea value={threatInput} onChange={e => setThreatInput(e.target.value)} rows={3} placeholder="Test deterministic threat rules (command injection, path traversal, SSRF, SQLi, XSS)..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2.5 text-white font-mono text-[11px]" />
              <button onClick={async () => { try { setThreatResult(await apiPost('/api/sentinel/threats/scan', { input: threatInput })); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-rose-500/25 border border-rose-500/40 text-rose-200 cursor-pointer">Scan Input</button>
              {threatResult && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(threatResult, null, 2)}</pre>}
            </div>
          )}

          {(tab === 'alerts' || tab === 'auth') && (
            <div className="space-y-1.5">
              {(tab === 'alerts' ? alerts : events.filter(e => e.category === 'auth' || e.category === 'session')).length === 0
                ? <div className="text-center py-8 text-slate-500">No recorded events yet.</div>
                : (tab === 'alerts' ? alerts : events.filter(e => e.category === 'auth' || e.category === 'session')).map(e => (
                  <div key={e.eventId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex flex-wrap justify-between gap-2">
                    <div>
                      <div className="font-medium text-white">{e.message}</div>
                      <div className="text-[10px] font-mono text-slate-400">{e.eventType} · {new Date(e.timestamp).toLocaleString()}</div>
                    </div>
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border h-fit ${SEV_STYLE[e.severity] || SEV_STYLE.INFO}`}>{e.severity}</span>
                  </div>
                ))}
            </div>
          )}

          {tab === 'incidents' && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <input value={incTitle} onChange={e => setIncTitle(e.target.value)} placeholder="New incident title..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { if (!incTitle.trim()) return; try { await apiPost('/api/sentinel/incidents', { title: incTitle, severity: 'MEDIUM' }); setIncTitle(''); flash('Incident created.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-rose-500 text-white font-semibold cursor-pointer">Open Incident</button>
              </div>
              {incidents.length === 0 ? <div className="text-center py-6 text-slate-500">No incidents logged.</div> : incidents.map(inc => (
                <div key={inc.incidentId} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <div className="font-medium text-white">{inc.title}</div>
                    <div className="text-[10px] font-mono text-slate-400">{inc.incidentId} · {inc.status} · occurrences: {inc.occurrenceCount}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${SEV_STYLE[inc.severity] || SEV_STYLE.MEDIUM}`}>{inc.severity}</span>
                    {inc.status !== 'RESOLVED' && (
                      <button onClick={async () => { await fetch(`${getApiBase()}/api/sentinel/incidents/${encodeURIComponent(inc.incidentId)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'ACKNOWLEDGED' }) }); loadAll(); }} className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200 cursor-pointer">Ack</button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'sessions' && (
            <div className="space-y-2">
              <button onClick={async () => { try { await apiPost('/api/sentinel/sessions'); flash('New secure session created (hash stored only).'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Issue Session</button>
              {sessions.length === 0 ? <div className="text-center py-6 text-slate-500">No tracked sessions yet.</div> : sessions.map(s => (
                <div key={s.sessionId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex flex-wrap justify-between items-center gap-2">
                  <div className="font-mono text-[10px] text-slate-300">{s.sessionId} · {s.ownerId} ({s.role}) · {s.status} {s.suspicious ? '[DRIFT]' : ''}</div>
                  {s.status === 'ACTIVE' && <button onClick={async () => { try { await apiPost(`/api/sentinel/sessions/${encodeURIComponent(s.sessionId)}/revoke`); flash('Session revoked.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 cursor-pointer">Revoke</button>}
                </div>
              ))}
            </div>
          )}

          {tab === 'rbac' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(roles, null, 2)}</pre>}
          {tab === 'api' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(posture, null, 2)}</pre>}

          {tab === 'files' && (
            <div className="space-y-2">
              <input type="file" onChange={async e => {
                const f = e.target.files?.[0];
                if (!f) return;
                const textContent = await f.slice(0, 65536).text();
                try { setFileScanResult(await apiPost('/api/sentinel/files/inspect', { filename: f.name, mimeType: f.type, textContent })); } catch (err) { setError(err.message); }
              }} className="block w-full text-xs text-slate-300" />
              {fileScanResult && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(fileScanResult, null, 2)}</pre>}
            </div>
          )}

          {tab === 'ai' && (
            <div className="space-y-2">
              <textarea value={aiInput} onChange={e => setAiInput(e.target.value)} rows={3} placeholder="Test prompt-injection / secret-extraction / approval-bypass detector..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2.5 text-white" />
              <button onClick={async () => { try { setAiResult(await apiPost('/api/sentinel/ai/scan', { text: aiInput, source: 'external_document' })); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-violet-500/25 border border-violet-500/40 text-violet-200 cursor-pointer">Scan Prompt</button>
              {aiResult && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(aiResult, null, 2)}</pre>}
            </div>
          )}

          {tab === 'privacy' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button onClick={async () => { const r = await fetch(`${getApiBase()}/api/sentinel/privacy/export`); const d = await r.json(); flash(`Export ready (${(d.memories || []).length} memories, ${(d.conversations || []).length} convos).`); }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Export My Data</button>
              </div>
              <textarea value={privacyInput} onChange={e => setPrivacyInput(e.target.value)} rows={2} placeholder="Test PII / secret classification & redaction..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 text-white" />
              <button onClick={async () => { try { setPrivacyResult(await apiPost('/api/sentinel/privacy/classify', { text: privacyInput })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-white/[0.12] cursor-pointer">Classify &amp; Redact</button>
              {privacyResult && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(privacyResult, null, 2)}</pre>}
              {privacyCfg && <div className="text-[10px] font-mono text-slate-400">Retention: {privacyCfg.retentionDays} days · autoRedactLogs: locked true</div>}
            </div>
          )}

          {tab === 'devices' && (
            <div className="space-y-2.5">
              <div className="text-[10px] font-mono text-amber-300">{localEnv?.note}</div>
              <div className="flex gap-2">
                <input value={devName} onChange={e => setDevName(e.target.value)} placeholder="Register device name..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { if (!devName.trim()) return; try { await apiPost('/api/sentinel/devices', { name: devName, type: 'desktop' }); setDevName(''); flash('Device registered.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Register</button>
              </div>
              {devices.map(d => (
                <div key={d.deviceId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex justify-between font-mono text-[10px]">
                  <span>{d.name} ({d.type}) · {d.trusted ? 'TRUSTED' : 'UNTRUSTED'}</span>
                  <span className="text-slate-400">{d.status}</span>
                </div>
              ))}
            </div>
          )}

          {tab === 'automation' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <input value={autoAction} onChange={e => setAutoAction(e.target.value)} className="w-44 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 font-mono text-white" />
                <input value={autoTarget} onChange={e => setAutoTarget(e.target.value)} placeholder="Target resource..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 font-mono text-white" />
                <button onClick={async () => { try { setAutoResult(await apiPost('/api/sentinel/automation/check', { action: autoAction, targetResource: autoTarget })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-rose-500/25 border border-rose-500/40 text-rose-200 cursor-pointer">Check Policy</button>
              </div>
              {autoResult && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(autoResult, null, 2)}</pre>}
            </div>
          )}

          {tab === 'backups' && (
            <div className="space-y-2">
              <div className="text-[10px] font-mono text-amber-300">{backups?.ephemeralStorageNotice}</div>
              <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(backups, null, 2)}</pre>
            </div>
          )}

          {tab === 'settings' && (
            <div className="space-y-2">
              <div className="font-mono text-[10px] uppercase text-rose-300">Secret Configuration Audit (owner-only, values never revealed)</div>
              <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(secretAudit || { note: 'Owner access required for secret config audit.' }, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
