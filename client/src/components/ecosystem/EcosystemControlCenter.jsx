import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, Bell, Cpu, Home, Laptop, Link2, Plug, QrCode,
  RefreshCw, Shield, Smartphone, Trash2, Watch, X, Zap
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'devices', label: 'Devices', icon: Cpu },
  { id: 'pairing', label: 'Pairing', icon: QrCode },
  { id: 'android', label: 'Android', icon: Smartphone },
  { id: 'desktop', label: 'Desktop', icon: Laptop },
  { id: 'smarthome', label: 'Smart Home', icon: Home },
  { id: 'wearables', label: 'Wearables', icon: Watch },
  { id: 'automation', label: 'Automations', icon: Zap },
  { id: 'connectors', label: 'Connectors', icon: Link2 },
  { id: 'security', label: 'Security', icon: Shield }
];

export default function EcosystemControlCenter({ open, onClose }) {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [overview, setOverview] = useState(null);
  const [devices, setDevices] = useState([]);
  const [pairings, setPairings] = useState([]);
  const [adapters, setAdapters] = useState(null);
  const [rules, setRules] = useState([]);
  const [connectors, setConnectors] = useState([]);
  const [notifications, setNotifications] = useState([]);

  const [devDraft, setDevDraft] = useState({ name: '', category: 'smartphone', manufacturer: '' });
  const [pairingOut, setPairingOut] = useState(null);
  const [ruleDraft, setRuleDraft] = useState({ name: '', triggerEvent: 'device.connected', action: 'notify' });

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
      const [ov, dv, pr, ad, rl, cn, nt] = await Promise.allSettled([
        get('/api/ecosystem/overview'),
        get('/api/ecosystem/devices'),
        get('/api/ecosystem/pairings'),
        get('/api/ecosystem/adapters'),
        get('/api/ecosystem/rules'),
        get('/api/ecosystem/connectors'),
        get('/api/ecosystem/notifications')
      ]);
      if ([ov, dv, pr].some(x => x.status === 'fulfilled' && x.value.status === 401)) {
        setError('Session expired — sign in again to access Ecosystem Control Center.');
      }
      if (ov.status === 'fulfilled' && ov.value.ok) setOverview(ov.value.data);
      if (dv.status === 'fulfilled' && dv.value.ok) setDevices(dv.value.data.devices || []);
      if (pr.status === 'fulfilled' && pr.value.ok) setPairings(pr.value.data.pairings || []);
      if (ad.status === 'fulfilled' && ad.value.ok) setAdapters(ad.value.data);
      if (rl.status === 'fulfilled' && rl.value.ok) setRules(rl.value.data.rules || []);
      if (cn.status === 'fulfilled' && cn.value.ok) setConnectors(cn.value.data.connectors || []);
      if (nt.status === 'fulfilled' && nt.value.ok) setNotifications(nt.value.data.notifications || []);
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

  return (
    <div className="fixed inset-0 z-[10045] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl border border-emerald-500/30 bg-[#08100E] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#0B1714]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Plug size={18} className="text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">JASPER Ecosystem Control Center</h2>
              <p className="text-[11px] text-slate-400 truncate">Authorized Android, Windows, Smart TV, MQTT/IoT, Home Assistant, wearables &amp; connectors</p>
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
            {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200 flex justify-between"><span>{notice}</span><button onClick={() => setNotice('')} className="cursor-pointer">✕</button></div>}
          </div>
        )}

        <div className="flex items-center gap-1 px-3 py-2 border-b border-white/[0.07] overflow-x-auto no-scrollbar shrink-0">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${tab === id ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.06] hover:text-white'}`}>
              <Icon size={11} /> {label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
          {tab === 'overview' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { l: 'Registered Devices', v: overview?.totalDevices ?? 0 },
                  { l: 'Online Devices', v: overview?.onlineDevices ?? 0 },
                  { l: 'Pending Pairings', v: overview?.pendingPairings ?? 0 },
                  { l: 'Connectors Ready', v: `${overview?.configuredConnectors ?? 0}/${overview?.totalConnectors ?? 0}` }
                ].map(k => (
                  <div key={k.l} className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <div className="text-[10px] font-mono text-slate-400 uppercase">{k.l}</div>
                    <div className="text-xl font-bold text-emerald-300 mt-1">{k.v}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 text-[11px] font-mono text-slate-300">
                Mode: {overview?.localCloud?.mode || '—'} · Public IP Scanning: BLOCKED · Unpaired Device Control: BLOCKED
              </div>
            </div>
          )}

          {tab === 'devices' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input value={devDraft.name} onChange={e => setDevDraft(p => ({ ...p, name: e.target.value }))} placeholder="Device name..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <select value={devDraft.category} onChange={e => setDevDraft(p => ({ ...p, category: e.target.value }))} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-slate-200">
                  {['smartphone', 'computer', 'smart_tv', 'smartwatch', 'smart_speaker', 'iot_controller', 'sensor', 'bluetooth_peripheral', 'network_device'].map(c => <option key={c} value={c}>{c}</option>)}
                </select>
                <input value={devDraft.manufacturer} onChange={e => setDevDraft(p => ({ ...p, manufacturer: e.target.value }))} placeholder="Manufacturer..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { try { await apiPost('/api/ecosystem/devices', devDraft); setDevDraft(p => ({ ...p, name: '' })); flash('Device registered (requires pairing).'); loadAll(); } catch (e) { setError(e.message); } }} className="rounded-lg bg-emerald-500 text-slate-950 font-semibold px-3 py-1.5 cursor-pointer">Register</button>
              </div>
              {devices.length === 0 ? <div className="text-center py-6 text-slate-500">No devices registered yet.</div> : devices.map(d => (
                <div key={d.deviceId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <div className="font-medium text-white">{d.name} <span className="font-mono text-[10px] text-slate-400">({d.category})</span></div>
                    <div className="text-[10px] font-mono text-slate-400">{d.connectionStatus} · {d.permissionStatus}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={async () => { try { const out = await apiPost('/api/ecosystem/pairings/initiate', { deviceId: d.deviceId }); setPairingOut(out); setTab('pairing'); flash('Short-lived pairing token issued.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2 py-1 rounded bg-cyan-500/20 text-cyan-200 cursor-pointer">Pair</button>
                    <button onClick={async () => { await apiPost(`/api/ecosystem/devices/${encodeURIComponent(d.deviceId)}/disconnect`); flash('Disconnected & revoked.'); loadAll(); }} className="px-2 py-1 rounded bg-amber-500/20 text-amber-200 cursor-pointer">Disconnect</button>
                    <button onClick={async () => { await fetch(`${getApiBase()}/api/ecosystem/devices/${encodeURIComponent(d.deviceId)}`, { method: 'DELETE' }); loadAll(); }} className="p-1 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer"><Trash2 size={12} /></button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'pairing' && (
            <div className="space-y-2.5">
              {pairingOut && (
                <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-3 font-mono text-[10px] space-y-1">
                  <div className="text-cyan-200 font-semibold">QR Pairing Payload (shown once — never stored plaintext)</div>
                  <div className="break-all text-slate-200">{pairingOut.qrPayload}</div>
                </div>
              )}
              {pairings.length === 0 ? <div className="text-center py-6 text-slate-500">No pairing requests.</div> : pairings.map(p => (
                <div key={p.pairingId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex justify-between items-center font-mono text-[10px]">
                  <span>{p.pairingId} · {p.deviceId} · {p.status}</span>
                  {p.status !== 'REVOKED' && <button onClick={async () => { await apiPost(`/api/ecosystem/pairings/${encodeURIComponent(p.pairingId)}/revoke`); loadAll(); }} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 cursor-pointer">Revoke</button>}
                </div>
              ))}
            </div>
          )}

          {tab === 'android' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(adapters?.android, null, 2)}</pre>}
          {tab === 'desktop' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(adapters?.desktop, null, 2)}</pre>}
          {tab === 'smarthome' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify({ smartTv: adapters?.smartTv, mqtt: adapters?.mqtt, homeAssistant: adapters?.homeAssistant }, null, 2)}</pre>}
          {tab === 'wearables' && <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify({ bluetooth: adapters?.bluetooth, wearable: adapters?.wearable }, null, 2)}</pre>}

          {tab === 'automation' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <input value={ruleDraft.name} onChange={e => setRuleDraft(p => ({ ...p, name: e.target.value }))} placeholder="Rule name..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <input value={ruleDraft.triggerEvent} onChange={e => setRuleDraft(p => ({ ...p, triggerEvent: e.target.value }))} className="w-44 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 font-mono text-white" />
                <button onClick={async () => { try { await apiPost('/api/ecosystem/rules', ruleDraft); setRuleDraft(p => ({ ...p, name: '' })); flash('Device rule created.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold cursor-pointer">Add Rule</button>
              </div>
              {rules.map(r => (
                <div key={r.ruleId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex justify-between items-center font-mono text-[10px]">
                  <span>{r.name} · on {r.triggerEvent} → {r.action}</span>
                  <button onClick={async () => { await fetch(`${getApiBase()}/api/ecosystem/rules/${encodeURIComponent(r.ruleId)}`, { method: 'DELETE' }); loadAll(); }} className="p-1 text-rose-300 cursor-pointer"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {tab === 'connectors' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {connectors.map(c => (
                <div key={c.id} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-1">
                  <div className="flex justify-between items-center">
                    <span className="font-medium text-white">{c.name}</span>
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${c.status === 'CONFIGURED' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-slate-700/50 text-slate-300 border-slate-600'}`}>{c.status}</span>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">Scopes: {c.scopes.join(', ')}</div>
                  {c.missingEnvKeys?.length > 0 && <div className="text-[10px] font-mono text-amber-300">Missing: {c.missingEnvKeys.join(', ')}</div>}
                </div>
              ))}
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-2">
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-[11px] font-mono text-emerald-200">
                <Bell size={12} className="inline mr-1" /> Notifications stored: {notifications.length} · All device actions enforce explicit pairing + SENTINEL audit + replay nonce protection.
              </div>
              <pre className="rounded-xl bg-black/60 border border-white/[0.08] p-3 font-mono text-[10px] overflow-auto">{JSON.stringify(overview?.discovery, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
