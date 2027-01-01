import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, AlertTriangle, AppWindow, Bot, Calendar, CheckCircle2, Code2,
  FileText, FolderOpen, Globe, History, Loader2, Play, RefreshCw, RotateCcw,
  Settings, ShieldAlert, ShieldCheck, Table2, Terminal, Trash2, X, XCircle
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', icon: Activity },
  { id: 'composer', label: 'New Task', icon: Play },
  { id: 'tasks', label: 'Running Tasks', icon: Loader2 },
  { id: 'schedules', label: 'Scheduled', icon: Calendar },
  { id: 'approvals', label: 'Approvals', icon: ShieldAlert },
  { id: 'history', label: 'History', icon: History },
  { id: 'files', label: 'Files', icon: FolderOpen },
  { id: 'browser', label: 'Browser', icon: Globe },
  { id: 'apps', label: 'Apps', icon: AppWindow },
  { id: 'dev', label: 'Dev Tools', icon: Code2 },
  { id: 'terminal', label: 'Terminal', icon: Terminal },
  { id: 'docs', label: 'Docs & Sheets', icon: FileText },
  { id: 'settings', label: 'Settings', icon: Settings }
];

const RISK_BADGE = {
  LOW: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  MEDIUM: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  HIGH: 'bg-rose-500/20 text-rose-200 border-rose-500/40'
};

export default function AutomationCenter({ open, onClose }) {
  const [tab, setTab] = useState('dashboard');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [dashboard, setDashboard] = useState(null);
  const [tasks, setTasks] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [schedules, setSchedules] = useState([]);
  const [history, setHistory] = useState([]);
  const [apps, setApps] = useState([]);
  const [runningApps, setRunningApps] = useState([]);
  const [settings, setSettings] = useState(null);
  const [termHistory, setTermHistory] = useState([]);
  const [confirmChecks, setConfirmChecks] = useState({});

  // Composer / Planner
  const [taskInput, setTaskInput] = useState('');
  const [taskDir, setTaskDir] = useState('');
  const [planPreview, setPlanPreview] = useState(null);
  // Files
  const [fileDir, setFileDir] = useState('');
  const [fileEntries, setFileEntries] = useState([]);
  const [orgPreview, setOrgPreview] = useState(null);
  // Browser
  const [browserUrl, setBrowserUrl] = useState('https://example.com');
  const [browserResult, setBrowserResult] = useState(null);
  const [browserEngine, setBrowserEngine] = useState(null);
  // Dev tools
  const [codeSnippet, setCodeSnippet] = useState('');
  const [devResult, setDevResult] = useState(null);
  // Terminal
  const [termCmd, setTermCmd] = useState('git');
  const [termArgs, setTermArgs] = useState('status --short');
  const [termOut, setTermOut] = useState(null);
  // Docs & Sheets
  const [docContent, setDocContent] = useState('');
  const [docSummary, setDocSummary] = useState(null);
  const [sheetRows, setSheetRows] = useState('Item,Qty,Price\nServer,2,500\nDisk,4,');
  const [sheetOut, setSheetOut] = useState(null);
  // Schedules
  const [schedDraft, setSchedDraft] = useState({ name: '', action: 'desktop:status', frequency: 'daily', timezone: 'Asia/Kolkata' });

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(n => (n === msg ? '' : n)), 4500);
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    const base = getApiBase();
    try {
      const get = (p) => fetch(`${base}${p}`).then(async r => ({ status: r.status, ok: r.ok, data: await r.json().catch(() => null) }));
      const [dRes, tRes, aRes, sRes, hRes, appRes, setRes, thRes, bRes] = await Promise.allSettled([
        get('/api/automation/dashboard'),
        get('/api/automation/tasks'),
        get('/api/automation/approvals'),
        get('/api/automation/schedules'),
        get('/api/automation/history'),
        get('/api/automation/apps/registry'),
        get('/api/automation/settings'),
        get('/api/automation/terminal/history'),
        get('/api/automation/browser/status')
      ]);
      const vals = [dRes, tRes, aRes, sRes, hRes, appRes, setRes, thRes, bRes];
      if (vals.some(v => v.status === 'fulfilled' && v.value.status === 401)) {
        setError('Session expired — please sign in again to access Automation Center.');
      }
      if (dRes.status === 'fulfilled' && dRes.value.ok) setDashboard(dRes.value.data);
      if (tRes.status === 'fulfilled' && tRes.value.ok) setTasks(tRes.value.data.tasks || []);
      if (aRes.status === 'fulfilled' && aRes.value.ok) setApprovals(aRes.value.data.approvals || []);
      if (sRes.status === 'fulfilled' && sRes.value.ok) setSchedules(sRes.value.data.schedules || []);
      if (hRes.status === 'fulfilled' && hRes.value.ok) setHistory(hRes.value.data.history || []);
      if (appRes.status === 'fulfilled' && appRes.value.ok) setApps(appRes.value.data.apps || []);
      if (setRes.status === 'fulfilled' && setRes.value.ok) setSettings(setRes.value.data.settings || null);
      if (thRes.status === 'fulfilled' && thRes.value.ok) setTermHistory(thRes.value.data.history || []);
      if (bRes.status === 'fulfilled' && bRes.value.ok) setBrowserEngine(bRes.value.data.engine || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadAll();
  }, [open, loadAll]);

  const apiPost = async (path, body = {}) => {
    setError('');
    const r = await fetch(`${getApiBase()}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok && !d.awaitingApproval) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  };

  if (!open) return null;

  const pendingApprovals = approvals.filter(a => a.status === 'PENDING');

  return (
    <div className="fixed inset-0 z-[10030] bg-black/75 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl max-h-[92vh] rounded-2xl border border-cyan-500/35 bg-[#080C14] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#0D1322]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Bot size={18} className="text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white">JASPER Automation Center</h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                  {dashboard?.environment?.adapter || 'local'} · {pendingApprovals.length} pending approvals
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">Approval-gated desktop, files, browser, apps, terminal, docs, sheets &amp; schedules</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={loadAll} disabled={loading} className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={onClose} className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-200 cursor-pointer">
              <X size={14} />
            </button>
          </div>
        </div>

        {(error || notice) && (
          <div className="px-4 pt-2.5 space-y-1.5 shrink-0">
            {error && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                <span className="flex items-center gap-2"><AlertTriangle size={13} /> {error}</span>
                <button onClick={() => setError('')} className="cursor-pointer">✕</button>
              </div>
            )}
            {notice && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                <span className="flex items-center gap-2"><CheckCircle2 size={13} /> {notice}</span>
                <button onClick={() => setNotice('')} className="cursor-pointer">✕</button>
              </div>
            )}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex items-center gap-1 px-3 py-2 border-b border-white/[0.07] overflow-x-auto no-scrollbar shrink-0">
          {TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${tab === id ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.06] hover:text-white'}`}
            >
              <Icon size={12} /> {label}
              {id === 'approvals' && pendingApprovals.length > 0 && (
                <span className="ml-0.5 px-1.5 rounded-full bg-rose-500 text-white text-[9px] font-bold">{pendingApprovals.length}</span>
              )}
            </button>
          ))}
        </div>

        {/* Main Content */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
          {tab === 'dashboard' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Total Tasks', val: dashboard?.counts?.tasksTotal ?? 0 },
                  { label: 'Running', val: dashboard?.counts?.tasksRunning ?? 0 },
                  { label: 'Pending Approvals', val: dashboard?.counts?.pendingApprovals ?? 0 },
                  { label: 'Active Schedules', val: dashboard?.counts?.activeSchedules ?? 0 }
                ].map(k => (
                  <div key={k.label} className="rounded-xl border border-white/[0.08] bg-black/40 p-3">
                    <div className="text-[10px] font-mono text-slate-400 uppercase">{k.label}</div>
                    <div className="text-xl font-bold text-cyan-300 mt-1">{k.val}</div>
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 space-y-1.5">
                <div className="text-[10px] font-mono uppercase text-slate-400">Runtime Environment &amp; Capabilities</div>
                <div className="text-slate-200">
                  OS: <strong>{dashboard?.environment?.platform || '—'}</strong> ({dashboard?.environment?.arch}) • RAM: {dashboard?.environment?.ramUsedPct ?? '—'}% used • Headless: {String(dashboard?.environment?.isCloudHeadless ?? false)}
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {Object.entries(dashboard?.environment?.capabilities || {}).map(([cap, ok]) => (
                    <span key={cap} className={`text-[10px] font-mono px-2 py-0.5 rounded border ${ok ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-slate-800/70 text-slate-400 border-slate-700'}`}>
                      {cap}: {ok ? 'ON' : 'OFF'}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'composer' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                <div className="text-[10px] font-mono uppercase text-cyan-300">Natural-Language Automation Planner</div>
                <textarea value={taskInput} onChange={e => setTaskInput(e.target.value)} rows={3} placeholder='e.g. "Open Chrome and search for Python tutorials" or "Find my project files, organize them and create a summary"' className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2.5 text-xs text-white" />
                <input value={taskDir} onChange={e => setTaskDir(e.target.value)} placeholder="Optional authorized target directory path..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-xs text-white" />
                <div className="flex flex-wrap gap-2">
                  <button onClick={async () => { try { const d = await apiPost('/api/automation/tasks/plan', { request: taskInput, directory: taskDir || null }); setPlanPreview(d.plan); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-white/[0.12] text-white font-medium cursor-pointer">Preview Plan</button>
                  <button onClick={async () => { try { const d = await apiPost('/api/automation/tasks/submit', { request: taskInput, directory: taskDir || null }); setPlanPreview(d.plan); flash(`Task ${d.task?.status || 'submitted'}.`); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold cursor-pointer">Execute Plan</button>
                </div>
              </div>
              {planPreview && (
                <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="font-mono text-[11px] text-cyan-300">Plan {planPreview.planId} · {planPreview.stepCount} steps</span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${RISK_BADGE[planPreview.highestRisk] || RISK_BADGE.MEDIUM}`}>{planPreview.highestRisk} RISK</span>
                  </div>
                  {(planPreview.missingInfo || []).map((m, i) => <div key={i} className="text-[11px] text-amber-300">• {m}</div>)}
                  {(planPreview.conflicts || []).map((c, i) => <div key={i} className="text-[11px] text-rose-300">⚠ {c}</div>)}
                  {(planPreview.steps || []).map(s => (
                    <div key={s.stepId} className="rounded-lg border border-white/[0.07] bg-black/50 p-2 flex items-center justify-between gap-2">
                      <span><strong>{s.order}.</strong> {s.name} <span className="font-mono text-[10px] text-slate-400">({s.action})</span></span>
                      <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${RISK_BADGE[s.riskLevel] || RISK_BADGE.MEDIUM}`}>{s.requiresApproval ? 'APPROVAL' : s.riskLevel}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'tasks' && (
            <div className="space-y-2">
              {tasks.length === 0 ? <div className="text-center py-8 text-slate-500">No automation tasks yet.</div> : tasks.map(t => (
                <div key={t.taskId} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-white">{t.name}</div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">{t.status} · {t.progress}%</span>
                      {!['Completed', 'Failed', 'Cancelled'].includes(t.status) && (
                        <button onClick={async () => { try { await apiPost(`/api/automation/tasks/${encodeURIComponent(t.taskId)}/cancel`); flash('Task cancelled.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 cursor-pointer">Cancel</button>
                      )}
                    </div>
                  </div>
                  <div className="text-[10px] font-mono text-slate-400">{t.taskId} • {t.currentOperation}</div>
                  <div className="w-full h-1.5 rounded bg-white/[0.08] overflow-hidden"><div className="h-full bg-cyan-400" style={{ width: `${t.progress || 0}%` }} /></div>
                </div>
              ))}
            </div>
          )}

          {tab === 'schedules' && (
            <div className="space-y-3">
              <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input value={schedDraft.name} onChange={e => setSchedDraft(p => ({ ...p, name: e.target.value }))} placeholder="Schedule name..." className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <input value={schedDraft.action} onChange={e => setSchedDraft(p => ({ ...p, action: e.target.value }))} placeholder="Action (e.g. desktop:status)" className="rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <select value={schedDraft.frequency} onChange={e => setSchedDraft(p => ({ ...p, frequency: e.target.value }))} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-slate-200">
                  <option value="once">Once</option><option value="interval">Interval</option><option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
                </select>
                <button onClick={async () => { try { await apiPost('/api/automation/schedules', schedDraft); setSchedDraft(p => ({ ...p, name: '' })); flash('Schedule created.'); loadAll(); } catch (e) { setError(e.message); } }} className="rounded-lg bg-cyan-500 text-slate-950 font-semibold px-3 py-1.5 cursor-pointer">Add Schedule</button>
              </div>
              {schedules.length === 0 ? <div className="text-center py-6 text-slate-500">No schedules configured.</div> : schedules.map(s => (
                <div key={s.scheduleId} className="rounded-xl border border-white/[0.08] bg-black/35 p-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-medium text-white">{s.name} <span className={`ml-1 text-[9px] font-mono px-1.5 py-0.5 rounded border ${RISK_BADGE[s.riskLevel] || RISK_BADGE.MEDIUM}`}>{s.riskLevel}</span></div>
                    <div className="text-[10px] font-mono text-slate-400">{s.action} · {s.frequency} ({s.timezone}) · {s.status}</div>
                  </div>
                  <div className="flex gap-1.5">
                    {s.status === 'ACTIVE' && <button onClick={async () => { await fetch(`${getApiBase()}/api/automation/schedules/${encodeURIComponent(s.scheduleId)}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'PAUSED' }) }); loadAll(); }} className="px-2 py-1 rounded bg-amber-500/20 text-amber-200 cursor-pointer">Pause</button>}
                    {s.status === 'PAUSED' && <button onClick={async () => { await fetch(`${getApiBase()}/api/automation/schedules/${encodeURIComponent(s.scheduleId)}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'ACTIVE' }) }); loadAll(); }} className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-200 cursor-pointer">Resume</button>}
                    {s.status !== 'CANCELLED' && <button onClick={async () => { await fetch(`${getApiBase()}/api/automation/schedules/${encodeURIComponent(s.scheduleId)}/status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'CANCELLED' }) }); loadAll(); }} className="px-2 py-1 rounded bg-rose-500/20 text-rose-200 cursor-pointer">Cancel</button>}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'approvals' && (
            <div className="space-y-2.5">
              {approvals.length === 0 ? <div className="text-center py-8 text-slate-500">No approval requests.</div> : approvals.map(a => (
                <div key={a.approvalId} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-white">{a.proposedAction} → <span className="font-mono text-cyan-300">{a.targetResource}</span></div>
                    <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${RISK_BADGE[a.riskLevel] || RISK_BADGE.MEDIUM}`}>{a.riskLevel} · {a.status}</span>
                  </div>
                  <div className="text-slate-300">{a.description}</div>
                  {a.status === 'PENDING' && (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {a.riskLevel === 'HIGH' && (
                        <label className="flex items-center gap-1.5 text-[11px] text-rose-200 cursor-pointer">
                          <input type="checkbox" checked={Boolean(confirmChecks[a.approvalId])} onChange={e => setConfirmChecks(p => ({ ...p, [a.approvalId]: e.target.checked }))} />
                          Confirm HIGH-risk execution
                        </label>
                      )}
                      <button onClick={async () => { try { const d = await apiPost(`/api/automation/approvals/${encodeURIComponent(a.approvalId)}/decision`, { decision: 'APPROVED', confirmedDestructive: Boolean(confirmChecks[a.approvalId]) }); flash(d.ok ? 'Approved & executed.' : (d.execution?.error || 'Completed with notice.')); loadAll(); } catch (e) { setError(e.message); } }} className="px-2.5 py-1 rounded bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 cursor-pointer"><ShieldCheck size={12} className="inline mr-1" />Approve</button>
                      <button onClick={async () => { try { await apiPost(`/api/automation/approvals/${encodeURIComponent(a.approvalId)}/decision`, { decision: 'REJECTED' }); flash('Rejected.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2.5 py-1 rounded bg-rose-500/20 border border-rose-500/35 text-rose-200 cursor-pointer"><XCircle size={12} className="inline mr-1" />Reject</button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-2">
              {history.length === 0 ? <div className="text-center py-8 text-slate-500">No automation history yet.</div> : history.map(h => (
                <div key={h.historyId} className="rounded-xl border border-white/[0.08] bg-black/35 p-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-white font-medium">{h.summary || h.action}</div>
                    <div className="text-[10px] font-mono text-slate-400">{h.action} · {h.status} · {h.approvalStatus} · {new Date(h.timestamp).toLocaleString()}</div>
                  </div>
                  {h.rollbackAvailable && h.backupIds?.[0] && (
                    <button onClick={async () => { try { await apiPost(`/api/automation/rollback/${encodeURIComponent(h.backupIds[0])}`); flash('Rolled back from SHA-256 backup.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-500/35 text-amber-200 cursor-pointer"><RotateCcw size={11} className="inline mr-1" />Rollback</button>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === 'files' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <input value={fileDir} onChange={e => setFileDir(e.target.value)} placeholder="Authorized directory (blank = workspace root)..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { try { const r = await fetch(`${getApiBase()}/api/automation/files/list?dir=${encodeURIComponent(fileDir)}`); const d = await r.json(); if (!r.ok) throw new Error(d.error); setFileEntries(d.entries || []); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">List</button>
                <button onClick={async () => { try { const d = await apiPost('/api/automation/files/preview-organize', { dirPath: fileDir || null }); setOrgPreview(d); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-violet-500/20 border border-violet-500/40 text-violet-200 cursor-pointer">Preview Organize</button>
              </div>
              {orgPreview && <div className="rounded-xl border border-violet-500/30 bg-violet-500/10 p-2.5 text-[11px] font-mono">Proposed moves: {orgPreview.totalMoves} (conflicts: {orgPreview.conflicts})</div>}
              <div className="space-y-1">
                {fileEntries.map(f => (
                  <div key={f.path} className="rounded-lg border border-white/[0.06] bg-black/35 px-3 py-1.5 flex items-center justify-between gap-2">
                    <span className="truncate">{f.type === 'dir' ? '📁' : '📄'} {f.name}</span>
                    <span className="font-mono text-[10px] text-slate-400 shrink-0">{f.category || 'dir'} · {f.sizeBytes}B</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'browser' && (
            <div className="space-y-3">
              <div className="text-[10px] font-mono text-amber-300">{browserEngine?.note}</div>
              <div className="flex gap-2">
                <input value={browserUrl} onChange={e => setBrowserUrl(e.target.value)} placeholder="https://example.com" className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-white" />
                <button onClick={async () => { try { const d = await apiPost('/api/automation/browser/navigate', { url: browserUrl }); setBrowserResult(d); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold cursor-pointer">Read Page</button>
              </div>
              {browserResult && (
                <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-1.5">
                  <div className="font-semibold text-white">{browserResult.title || browserResult.url}</div>
                  {browserResult.promptInjectionWarning && <div className="text-rose-300 font-mono text-[10px]">⚠ Prompt-injection phrase detected — content marked UNTRUSTED_EXTERNAL_DATA.</div>}
                  <div className="text-slate-300 max-h-40 overflow-auto whitespace-pre-wrap">{browserResult.text?.slice(0, 1200)}</div>
                </div>
              )}
            </div>
          )}

          {tab === 'apps' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {apps.map(a => (
                  <div key={a.id} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-white">{a.label}</div>
                      <div className="text-[10px] font-mono text-slate-400">{a.installed ? 'INSTALLED' : 'NOT FOUND'} {a.protectedFromClose ? '· PROTECTED' : ''}</div>
                    </div>
                    <div className="flex gap-1.5">
                      <button onClick={async () => { try { const d = await apiPost('/api/automation/apps/action', { action: 'launch', appName: a.id }); flash(d.awaitingApproval ? 'Launch queued for approval.' : 'Launched.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2 py-1 rounded bg-cyan-500/20 text-cyan-200 cursor-pointer">Launch</button>
                      {!a.protectedFromClose && <button onClick={async () => { try { const d = await apiPost('/api/automation/apps/action', { action: 'close', appName: a.id }); flash(d.awaitingApproval ? 'Close queued for HIGH-risk approval.' : 'Closed.'); loadAll(); } catch (e) { setError(e.message); } }} className="px-2 py-1 rounded bg-rose-500/20 text-rose-200 cursor-pointer"><Trash2 size={11} /></button>}
                    </div>
                  </div>
                ))}
              </div>
              <button onClick={async () => { const r = await fetch(`${getApiBase()}/api/automation/apps/running`); const d = await r.json(); setRunningApps(d.processes || []); }} className="px-3 py-1.5 rounded-lg bg-white/[0.06] border border-white/[0.1] cursor-pointer">List Running Processes</button>
              {runningApps.length > 0 && <div className="max-h-40 overflow-auto rounded-lg border border-white/[0.07] bg-black/50 p-2 font-mono text-[10px] space-y-0.5">{runningApps.slice(0, 30).map((p, i) => <div key={i}>{p.name} (PID {p.pid}) {p.protected ? '[PROTECTED]' : ''}</div>)}</div>}
            </div>
          )}

          {tab === 'dev' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <button onClick={async () => { const r = await fetch(`${getApiBase()}/api/automation/dev/git-status`); setDevResult(await r.json()); }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Git Status</button>
                <button onClick={async () => { const r = await fetch(`${getApiBase()}/api/automation/dev/git-diff`); setDevResult(await r.json()); }} className="px-3 py-1.5 rounded-lg bg-white/[0.08] border border-white/[0.12] cursor-pointer">Git Diff Stat</button>
              </div>
              <textarea value={codeSnippet} onChange={e => setCodeSnippet(e.target.value)} rows={4} placeholder="Paste code snippet for static bug & security scan..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 font-mono text-[11px] text-white" />
              <button onClick={async () => { try { setDevResult(await apiPost('/api/automation/dev/analyze', { code: codeSnippet })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-violet-500/25 border border-violet-500/40 text-violet-200 cursor-pointer">Analyze Code</button>
              {devResult && <pre className="max-h-48 overflow-auto rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] text-slate-200 whitespace-pre-wrap">{JSON.stringify(devResult, null, 2)}</pre>}
            </div>
          )}

          {tab === 'terminal' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <input value={termCmd} onChange={e => setTermCmd(e.target.value)} className="w-28 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 font-mono text-white" />
                <input value={termArgs} onChange={e => setTermArgs(e.target.value)} placeholder="space-separated args" className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 font-mono text-white" />
                <button onClick={async () => { try { const d = await apiPost('/api/automation/terminal/execute', { command: termCmd, args: termArgs.trim() ? termArgs.trim().split(/\s+/) : [] }); setTermOut(d); loadAll(); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold cursor-pointer">Run Safe Cmd</button>
              </div>
              {termOut && <pre className="max-h-40 overflow-auto rounded-lg bg-black/60 border border-white/[0.08] p-2.5 font-mono text-[10px] text-emerald-200 whitespace-pre-wrap">{termOut.stdout || termOut.stderr || JSON.stringify(termOut, null, 2)}</pre>}
              <div className="space-y-1">
                {termHistory.slice(0, 10).map(h => <div key={h.execId} className="text-[10px] font-mono text-slate-400">{h.command} {h.args.join(' ')} → exit {h.exitCode} ({h.durationMs}ms)</div>)}
              </div>
            </div>
          )}

          {tab === 'docs' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                <div className="font-mono text-[10px] text-cyan-300 uppercase flex items-center gap-1.5"><FileText size={12} /> Document Summary</div>
                <textarea value={docContent} onChange={e => setDocContent(e.target.value)} rows={4} placeholder="Paste TXT/MD content to summarize..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 text-white" />
                <button onClick={async () => { try { setDocSummary(await apiPost('/api/automation/docs/summarize', { content: docContent })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">Summarize</button>
                {docSummary && <div className="text-[11px] font-mono text-slate-300">{docSummary.wordCount} words · {docSummary.lineCount} lines — {docSummary.preview}</div>}
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                <div className="font-mono text-[10px] text-violet-300 uppercase flex items-center gap-1.5"><Table2 size={12} /> Spreadsheet Analysis</div>
                <textarea value={sheetRows} onChange={e => setSheetRows(e.target.value)} rows={4} className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 font-mono text-[11px] text-white" />
                <button onClick={async () => { try { const rows = sheetRows.trim().split(/\r?\n/).map(l => l.split(',')); setSheetOut(await apiPost('/api/automation/sheets/analyze', { rows })); } catch (e) { setError(e.message); } }} className="px-3 py-1.5 rounded-lg bg-violet-500/20 border border-violet-500/40 text-violet-200 cursor-pointer">Analyze CSV</button>
                {sheetOut && <pre className="max-h-36 overflow-auto rounded bg-black/60 p-2 font-mono text-[10px] text-slate-200">{JSON.stringify(sheetOut.calculatedMetrics, null, 2)}</pre>}
              </div>
            </div>
          )}

          {tab === 'settings' && settings && (
            <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2.5">
              <div className="font-mono text-[10px] uppercase text-cyan-300">Automation Safety Settings (hard-locked invariants enforced)</div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(settings.schedulerDisabledAll)} onChange={async e => { const r = await fetch(`${getApiBase()}/api/automation/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ schedulerDisabledAll: e.target.checked }) }); const d = await r.json(); if (r.ok) { setSettings(d.settings); flash('Settings updated.'); } else setError(d.error); }} />
                Disable all scheduled automation (global kill-switch)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={Boolean(settings.requireApprovalForMedium)} onChange={async e => { const r = await fetch(`${getApiBase()}/api/automation/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requireApprovalForMedium: e.target.checked }) }); const d = await r.json(); if (r.ok) { setSettings(d.settings); flash('Settings updated.'); } else setError(d.error); }} />
                Require explicit approval for MEDIUM-risk operations
              </label>
              <div className="text-[10px] font-mono text-emerald-300 pt-1">
                Locked ON: HIGH-risk approval ({String(settings.requireApprovalForHigh)}) • Locked OFF: arbitrary shell ({String(settings.allowArbitraryShell)}), financial auto-submit ({String(settings.allowFinancialAutoSubmit)}), CAPTCHA bypass ({String(settings.allowCaptchaBypass)})
              </div>
              <div className="text-[10px] font-mono text-slate-400">Allowed domains: {(settings.allowedDomains || []).join(', ')}</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
