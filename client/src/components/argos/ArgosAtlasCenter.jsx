import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, Bell, Compass, FileText, FolderKanban, Globe, Layers,
  Network, RefreshCw, Search, ShieldCheck, Trash2, Users, X
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Compass },
  { id: 'search', label: 'OSINT Search', icon: Search },
  { id: 'sources', label: 'Sources', icon: ShieldCheck },
  { id: 'cases', label: 'Cases & Evidence', icon: FolderKanban },
  { id: 'entities', label: 'Entities', icon: Users },
  { id: 'graph', label: 'Graph', icon: Network },
  { id: 'geo', label: 'GeoJSON', icon: Layers },
  { id: 'timeline', label: 'Timeline', icon: Activity },
  { id: 'reports', label: 'Planner & Report', icon: FileText },
  { id: 'watchlists', label: 'Watchlists', icon: Bell }
];

export default function ArgosAtlasCenter({ open, onClose }) {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [overview, setOverview] = useState(null);
  const [sources, setSources] = useState([]);
  const [cases, setCases] = useState([]);
  const [watchlists, setWatchlists] = useState([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [entityText, setEntityText] = useState('');
  const [entityResult, setEntityResult] = useState(null);
  const [caseTitle, setCaseTitle] = useState('');
  const [caseObjective, setCaseObjective] = useState('');
  const [activeCaseId, setActiveCaseId] = useState('');
  const [evUrl, setEvUrl] = useState('');
  const [evTitle, setEvTitle] = useState('');
  const [graphData, setGraphData] = useState(null);
  const [nodeLabel, setNodeLabel] = useState('');
  const [geoInput, setGeoInput] = useState('[{"lat":19.076,"lon":72.8777,"title":"Mumbai Port","approximate":false}]');
  const [geoOut, setGeoOut] = useState(null);
  const [planOut, setPlanOut] = useState(null);
  const [reportOut, setReportOut] = useState(null);
  const [watchName, setWatchName] = useState('');
  const [watchUrl, setWatchUrl] = useState('https://en.wikipedia.org');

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
      const [ov, sr, cs, wt] = await Promise.allSettled([
        get('/api/argos/overview'),
        get('/api/argos/sources'),
        get('/api/argos/cases'),
        get('/api/argos/watchlists')
      ]);
      if ([ov, sr, cs].some(x => x.status === 'fulfilled' && x.value.status === 401)) {
        setError('Session expired — please sign in again to access ARGOS ATLAS.');
      }
      if (ov.status === 'fulfilled' && ov.value.ok) setOverview(ov.value.data);
      if (sr.status === 'fulfilled' && sr.value.ok) setSources(sr.value.data.sources || []);
      if (cs.status === 'fulfilled' && cs.value.ok) {
        const list = cs.value.data.cases || [];
        setCases(list);
        if (!activeCaseId && list[0]?.caseId) setActiveCaseId(list[0].caseId);
      }
      if (wt.status === 'fulfilled' && wt.value.ok) setWatchlists(wt.value.data.watchlists || []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [activeCaseId]);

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
    <div className="fixed inset-0 z-[10040] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl border border-amber-500/30 bg-[#090D14] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#14110B]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Globe size={18} className="text-amber-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-white">ARGOS ATLAS Intelligence Engine</h2>
              <p className="text-[11px] text-slate-400 truncate">Open-source OSINT, cases, evidence provenance, graphs, GeoJSON &amp; watchlists</p>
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
            <button key={id} onClick={() => setTab(id)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer ${tab === id ? 'bg-amber-500/20 text-amber-200 border-amber-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.06] hover:text-white'}`}>
              <Icon size={11} /> {label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
          {tab === 'overview' && (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  { l: 'Public Sources', v: overview?.sourceCount ?? 0 },
                  { l: 'Investigation Cases', v: overview?.caseCount ?? 0 },
                  { l: 'Active Watchlists', v: overview?.watchCount ?? 0 }
                ].map(k => (
                  <div key={k.l} className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <div className="text-[10px] font-mono text-slate-400 uppercase">{k.l}</div>
                    <div className="text-xl font-bold text-amber-300 mt-1">{k.v}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-[11px] text-amber-200">{overview?.policy}</div>
            </div>
          )}

          {tab === 'search' && (
            <div className="space-y-2.5">
              <div className="flex gap-2">
                <input value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Search open public sources (Wikipedia, news, OSM)..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-3 py-1.5 text-white" />
                <button onClick={async () => { try { setSearchResults(await apiPost('/api/argos/search', { query: searchQuery })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold cursor-pointer">Search</button>
              </div>
              {searchResults && (searchResults.results || []).map((r, i) => (
                <div key={i} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 space-y-1">
                  <div className="flex justify-between gap-2">
                    <a href={r.url} target="_blank" rel="noopener noreferrer" className="font-medium text-amber-300 hover:underline truncate">{r.title}</a>
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">{r.reliability?.label}</span>
                  </div>
                  <div className="text-[10px] text-slate-400">{r.excerpt}</div>
                </div>
              ))}
            </div>
          )}

          {tab === 'sources' && (
            <div className="space-y-1.5">
              {sources.map(s => (
                <div key={s.sourceId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex flex-wrap justify-between gap-2">
                  <div>
                    <div className="font-medium text-white">{s.name}</div>
                    <div className="text-[10px] font-mono text-slate-400">{s.url} · {s.license}</div>
                  </div>
                  <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-200 border border-amber-500/30 h-fit">{s.reliability?.label}</span>
                </div>
              ))}
            </div>
          )}

          {tab === 'cases' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input value={caseTitle} onChange={e => setCaseTitle(e.target.value)} placeholder="New investigation title..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <input value={caseObjective} onChange={e => setCaseObjective(e.target.value)} placeholder="Research objective..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { try { const d = await apiPost('/api/argos/cases', { title: caseTitle, objective: caseObjective }); setActiveCaseId(d.investigation.caseId); setCaseTitle(''); setCaseObjective(''); flash('Case created.'); loadAll(); } catch (e) { setError(e.message); } }} className="rounded-lg bg-amber-500 text-slate-950 font-semibold px-3 py-1.5 cursor-pointer">Create Case</button>
              </div>
              {activeCaseId && (
                <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 flex flex-wrap gap-2">
                  <input value={evTitle} onChange={e => setEvTitle(e.target.value)} placeholder="Evidence title..." className="flex-1 rounded bg-black/60 border border-white/[0.1] px-2 py-1 text-white" />
                  <input value={evUrl} onChange={e => setEvUrl(e.target.value)} placeholder="https://source-url..." className="flex-1 rounded bg-black/60 border border-white/[0.1] px-2 py-1 text-white" />
                  <button onClick={async () => { try { await apiPost(`/api/argos/cases/${encodeURIComponent(activeCaseId)}/evidence`, { title: evTitle, sourceUrl: evUrl }); setEvTitle(''); setEvUrl(''); flash('Evidence added with SHA-256 hash.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1 rounded bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 cursor-pointer">Add Evidence</button>
                </div>
              )}
              {cases.map(c => (
                <div key={c.caseId} className={`rounded-xl border p-2.5 flex justify-between items-center gap-2 ${activeCaseId === c.caseId ? 'border-amber-400/40 bg-amber-500/10' : 'border-white/[0.08] bg-black/40'}`}>
                  <button onClick={() => setActiveCaseId(c.caseId)} className="text-left cursor-pointer">
                    <div className="font-medium text-white">{c.title}</div>
                    <div className="text-[10px] font-mono text-slate-400">{c.status} · {(c.evidence || []).length} evidence items</div>
                  </button>
                  <button onClick={async () => { await fetch(`${getApiBase()}/api/argos/cases/${encodeURIComponent(c.caseId)}`, { method: 'DELETE' }); if (activeCaseId === c.caseId) setActiveCaseId(''); loadAll(); }} className="p-1.5 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}

          {tab === 'entities' && (
            <div className="space-y-2">
              <textarea value={entityText} onChange={e => setEntityText(e.target.value)} rows={3} placeholder="Paste public source text to extract entities & duplicate candidates..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2.5 text-white" />
              <button onClick={async () => { try { setEntityResult(await apiPost('/api/argos/entities/extract', { text: entityText })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-amber-500/25 border border-amber-500/40 text-amber-200 cursor-pointer">Extract Entities</button>
              {entityResult && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(entityResult, null, 2)}</pre>}
            </div>
          )}

          {tab === 'graph' && (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input value={nodeLabel} onChange={e => setNodeLabel(e.target.value)} placeholder="Add entity node to active case..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button disabled={!activeCaseId} onClick={async () => { try { await apiPost(`/api/argos/cases/${encodeURIComponent(activeCaseId)}/graph/nodes`, { label: nodeLabel }); const r = await fetch(`${getApiBase()}/api/argos/cases/${encodeURIComponent(activeCaseId)}/graph`); setGraphData(await r.json()); setNodeLabel(''); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-amber-500/25 border border-amber-500/40 text-amber-200 cursor-pointer disabled:opacity-40">Add Node</button>
              </div>
              {graphData && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(graphData.graph, null, 2)}</pre>}
            </div>
          )}

          {tab === 'geo' && (
            <div className="space-y-2">
              <textarea value={geoInput} onChange={e => setGeoInput(e.target.value)} rows={3} className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 font-mono text-[11px] text-white" />
              <button onClick={async () => { try { setGeoOut(await apiPost('/api/argos/geo/export', { markers: JSON.parse(geoInput) })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Export GeoJSON</button>
              {geoOut && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(geoOut.geojson, null, 2)}</pre>}
            </div>
          )}

          {tab === 'timeline' && <div className="text-slate-400">Timeline normalization runs via <code className="font-mono text-amber-300">POST /api/argos/timeline/sort</code>, separating explicit <code className="font-mono">eventDate</code> from <code className="font-mono">publicationDate</code>.</div>}

          {tab === 'reports' && (
            <div className="space-y-2.5">
              <div className="flex gap-2">
                <button disabled={!caseObjective && !activeCaseId} onClick={async () => { try { setPlanOut(await apiPost('/api/argos/plan', { objective: caseObjective || 'Active investigation' })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-white/[0.12] cursor-pointer">Build Research Plan</button>
                <button disabled={!activeCaseId} onClick={async () => { try { setReportOut(await apiPost(`/api/argos/cases/${encodeURIComponent(activeCaseId)}/report`)); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold cursor-pointer disabled:opacity-40">Generate 14-Section Report</button>
              </div>
              {planOut && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] overflow-auto">{JSON.stringify(planOut, null, 2)}</pre>}
              {reportOut && <pre className="rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] max-h-60 overflow-auto whitespace-pre-wrap">{reportOut.markdown}</pre>}
            </div>
          )}

          {tab === 'watchlists' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <input value={watchName} onChange={e => setWatchName(e.target.value)} placeholder="Watch name..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <input value={watchUrl} onChange={e => setWatchUrl(e.target.value)} placeholder="https://..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { try { await apiPost('/api/argos/watchlists', { name: watchName, url: watchUrl }); setWatchName(''); flash('Public watchlist created.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-semibold cursor-pointer">Add Watch</button>
              </div>
              {watchlists.map(w => (
                <div key={w.watchId} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 flex justify-between items-center gap-2">
                  <div className="font-mono text-[10px] text-slate-300">{w.name} · {w.url} · {w.status}</div>
                  <button onClick={async () => { await fetch(`${getApiBase()}/api/argos/watchlists/${encodeURIComponent(w.watchId)}`, { method: 'DELETE' }); loadAll(); }} className="p-1 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer"><Trash2 size={12} /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
