import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, Cloud, Cpu, Laptop, Loader2,
  RefreshCw, ShieldAlert, ShieldCheck, X, XCircle, Terminal
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const STATUS_STYLE = {
  RECEIVED:             'bg-slate-700/40 text-slate-300 border-slate-600/40',
  ANALYSING:            'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  WAITING_FOR_APPROVAL: 'bg-amber-500/20 text-amber-200 border-amber-500/40',
  APPROVED:             'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
  QUEUED:               'bg-violet-500/15 text-violet-300 border-violet-500/35',
  EXECUTING:            'bg-sky-500/20 text-sky-200 border-sky-500/40',
  COMPLETED:            'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  FAILED:               'bg-rose-500/15 text-rose-300 border-rose-500/35',
  CANCELLED:            'bg-slate-800/60 text-slate-400 border-slate-600/30',
  INTERRUPTED:          'bg-orange-500/20 text-orange-200 border-orange-500/40'
};

const RISK_STYLE = {
  LOW:      'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  MEDIUM:   'bg-amber-500/15 text-amber-300 border-amber-500/35',
  HIGH:     'bg-rose-500/20 text-rose-200 border-rose-500/40',
  CRITICAL: 'bg-red-600/25 text-red-100 border-red-500/60'
};

export default function CoreControlPanel({ open, onClose }) {
  const [tab, setTab] = useState('approvals'); // approvals | tasks | agents | logs
  const [health, setHealth] = useState(null);
  const [agents, setAgents] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [destructiveChecks, setDestructiveChecks] = useState({});
  const [permSettings, setPermSettings] = useState(null);
  const [taskStats, setTaskStats] = useState(null);
  const [taskFilter, setTaskFilter] = useState({ search: '', status: '', agentId: '', environment: '', riskLevel: '' });
  const [expandedTaskId, setExpandedTaskId] = useState(null);
  const [detailedHealth, setDetailedHealth] = useState(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hRes, aRes, tRes, pRes, lRes, sRes, dRes] = await Promise.allSettled([
        fetch(`${getApiBase()}/api/core/health`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/agents`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/tasks?limit=40`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/approvals?limit=40`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/logs?limit=50`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/permissions/settings`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/health/detailed`).then(r => r.ok ? r.json() : null)
      ]);
      if (hRes.status === 'fulfilled' && hRes.value?.success) setHealth(hRes.value);
      if (aRes.status === 'fulfilled' && Array.isArray(aRes.value?.agents)) setAgents(aRes.value.agents);
      if (tRes.status === 'fulfilled' && Array.isArray(tRes.value?.tasks)) {
        setTasks(tRes.value.tasks);
        if (tRes.value.stats) setTaskStats(tRes.value.stats);
      }
      if (pRes.status === 'fulfilled' && Array.isArray(pRes.value?.approvals)) setApprovals(pRes.value.approvals);
      if (lRes.status === 'fulfilled' && Array.isArray(lRes.value?.logs)) setLogs(lRes.value.logs);
      if (sRes.status === 'fulfilled' && sRes.value?.settings) setPermSettings(sRes.value.settings);
      if (dRes.status === 'fulfilled' && dRes.value?.success) setDetailedHealth(dRes.value);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadAll();
  }, [open, loadAll]);

  // Real-time WebSocket updates without reloading page
  useEffect(() => {
    const onCoreEvent = (e) => {
      const data = e.detail;
      if (!data?.type) return;
      if (data.type === 'CORE_TASK_UPDATED' && data.task) {
        setTasks(prev => {
          const rest = prev.filter(t => t.taskId !== data.task.taskId);
          return [data.task, ...rest].slice(0, 40);
        });
        if (data.task.status === 'FAILED' && data.task.error) {
          setError(`Task failed (${data.task.primaryAgent}): ${data.task.error}`);
        }
      } else if (data.type === 'CORE_APPROVAL_REQUIRED' && data.approval) {
        setApprovals(prev => [data.approval, ...prev.filter(a => a.approvalId !== data.approval.approvalId)].slice(0, 40));
        setNotice(`Approval required: ${data.approval.proposedAction} (${data.approval.riskLevel})`);
      }
    };
    window.addEventListener('jasper-core-event', onCoreEvent);
    return () => window.removeEventListener('jasper-core-event', onCoreEvent);
  }, []);

  const handleDecision = async (approval, decision) => {
    setBusyId(approval.approvalId);
    setError('');
    try {
      const confirmDestructive = approval.requiresStrongConfirm ? Boolean(destructiveChecks[approval.approvalId]) : false;
      const res = await fetch(`${getApiBase()}/api/core/approvals/${encodeURIComponent(approval.approvalId)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          decision,
          confirmDestructive,
          taskId: approval.taskId,
          action: approval.proposedAction,
          targetResource: approval.targetResource
        })
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setNotice(`Approval ${decision === 'approve' ? 'approved & processed' : 'rejected'}.`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelTask = async (taskId) => {
    setBusyId(taskId);
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/core/tasks/${encodeURIComponent(taskId)}/cancel`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleRetryTask = async (taskId) => {
    setBusyId(taskId);
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/core/tasks/${encodeURIComponent(taskId)}/retry`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      await loadAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const updatePermSetting = async (patch) => {
    setError('');
    try {
      const res = await fetch(`${getApiBase()}/api/core/permissions/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || `HTTP ${res.status}`);
      setPermSettings(data.settings);
      setNotice(data.warning || 'Permission policy updated.');
    } catch (err) {
      setError(err.message);
    }
  };

  if (!open) return null;

  const pendingApprovals = approvals.filter(a => a.status === 'PENDING');
  const runtimeMode = health?.runtimeMode || 'CLOUD';

  return (
    <div className="fixed inset-0 z-[10020] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl border border-cyan-500/30 bg-[#0A0E17] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#0D131F]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Cpu size={18} className="text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white">JASPER CORE Orchestrator</h2>
                <span className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                  runtimeMode === 'LOCAL'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                    : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                }`}>
                  {runtimeMode === 'LOCAL' ? <Laptop size={10} /> : <Cloud size={10} />}
                  {runtimeMode}
                </span>
                <span className="text-[10px] font-mono text-slate-400">
                  Bridge: {health?.localBridge?.connected ? 'CONNECTED' : 'OFFLINE'}
                </span>
                {health?.protocol && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/25">
                    Protocol v{health.protocol.protocolVersion} · {health.protocol.activeCount} active · {health.protocol.stats?.dispatched || 0} sent
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 truncate">Unified 5-agent registry, risk-tiered approvals &amp; persistent task lifecycle</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button onClick={loadAll} disabled={loading} className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer" title="Refresh">
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={onClose} className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-200 cursor-pointer" title="Close">
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Alerts */}
        {(error || notice) && (
          <div className="px-4 pt-3 space-y-2 shrink-0">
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

        {/* Tabs */}
        <div className="flex items-center gap-1.5 px-4 pt-3 pb-2 border-b border-white/[0.07] overflow-x-auto no-scrollbar shrink-0">
          {[
            { id: 'approvals', label: `Approvals (${pendingApprovals.length})` },
            { id: 'tasks', label: `Tasks (${tasks.length})` },
            { id: 'health', label: `Health${detailedHealth?.overall ? ` · ${detailedHealth.overall}` : ''}` },
            { id: 'agents', label: `Agents (${agents.length || 5})` },
            { id: 'logs', label: `Logs (${logs.length})` }
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 ${
                tab === t.id ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.07] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {tab === 'approvals' && (
            <div className="space-y-3">
              {permSettings && (
                <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400">Permission Policy Settings</div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-300">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={Boolean(permSettings.autoApproveLowRisk)} onChange={e => updatePermSetting({ autoApproveLowRisk: e.target.checked })} className="accent-emerald-500" />
                      Auto-execute LOW risk
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={Boolean(permSettings.requireApprovalMediumRisk)} onChange={e => updatePermSetting({ requireApprovalMediumRisk: e.target.checked })} className="accent-amber-500" />
                      Approval required (MEDIUM)
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="checkbox" checked={Boolean(permSettings.requireApprovalHighRisk)} onChange={e => updatePermSetting({ requireApprovalHighRisk: e.target.checked })} className="accent-rose-500" />
                      Approval required (HIGH)
                    </label>
                    <div className="flex items-center gap-2 text-red-300 font-mono text-[10px]">
                      <ShieldAlert size={12} /> CRITICAL: Manual confirm locked ON
                    </div>
                  </div>
                </div>
              )}
              {pendingApprovals.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  <ShieldCheck size={28} className="mx-auto mb-2 text-emerald-400/60" />
                  No pending approval requests. Restricted actions pause here for single-use token authorization.
                </div>
              ) : (
                pendingApprovals.map(a => (
                  <div key={a.approvalId} className={`rounded-xl border p-3.5 space-y-2.5 ${a.riskLevel === 'CRITICAL' ? 'border-red-500/50 bg-red-950/20' : 'border-amber-500/35 bg-amber-950/15'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldAlert size={14} className={a.riskLevel === 'CRITICAL' || a.riskLevel === 'HIGH' ? 'text-rose-400' : 'text-amber-400'} />
                        <span className="text-xs font-semibold text-white">{a.proposedAction}</span>
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${RISK_STYLE[a.riskLevel] || RISK_STYLE.MEDIUM}`}>
                          {a.riskLevel}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400">Agent: {String(a.agentId).toUpperCase()} · {a.executionEnvironment}</span>
                    </div>
                    <div className="text-xs text-slate-300">{a.description}</div>
                    <div className="text-[11px] font-mono text-slate-400">
                      Target: <span className="text-slate-200">{a.targetResource}</span> • Reason: {a.reason} • Expires: {new Date(a.expiresAt).toLocaleTimeString()}
                      {Array.isArray(a.requiredPermissions) && a.requiredPermissions.length > 0 && ` • Perms: ${a.requiredPermissions.join(', ')}`}
                    </div>
                    {a.requiresStrongConfirm && (
                      <label className="flex items-center gap-2 text-[11px] text-rose-200 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(destructiveChecks[a.approvalId])}
                          onChange={(e) => setDestructiveChecks(prev => ({ ...prev, [a.approvalId]: e.target.checked }))}
                          className="accent-rose-500"
                        />
                        I confirm this {a.riskLevel}-risk destructive/privileged action on &ldquo;{a.targetResource}&rdquo;.
                      </label>
                    )}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        disabled={busyId === a.approvalId || (a.requiresStrongConfirm && !destructiveChecks[a.approvalId])}
                        onClick={() => handleDecision(a, 'approve')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        {busyId === a.approvalId ? <Loader2 size={12} className="animate-spin" /> : <CheckCircle2 size={12} />}
                        Approve
                      </button>
                      <button
                        disabled={busyId === a.approvalId}
                        onClick={() => handleDecision(a, 'reject')}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-semibold text-rose-200 flex items-center gap-1.5 cursor-pointer"
                      >
                        <XCircle size={12} /> Reject
                      </button>
                      <button
                        disabled={busyId === a.approvalId}
                        onClick={() => handleDecision(a, 'cancel')}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-white/[0.1] text-xs font-medium text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'tasks' && (() => {
            const q = taskFilter.search.trim().toLowerCase();
            const filteredTasks = tasks.filter(t => {
              if (taskFilter.status && t.status !== taskFilter.status) return false;
              if (taskFilter.agentId && t.primaryAgent !== taskFilter.agentId) return false;
              if (taskFilter.environment && t.executionEnvironment !== taskFilter.environment) return false;
              if (taskFilter.riskLevel && t.riskLevel !== taskFilter.riskLevel) return false;
              if (q && !(
                String(t.userRequest || '').toLowerCase().includes(q) ||
                String(t.taskId || '').toLowerCase().includes(q) ||
                String(t.error || '').toLowerCase().includes(q)
              )) return false;
              return true;
            });
            return (
              <div className="space-y-3">
                {/* Real backend task counters */}
                {taskStats && (
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 text-center font-mono text-[10px]">
                    {[
                      { label: 'Active', val: taskStats.active, cls: 'text-sky-300 border-sky-500/25 bg-sky-500/10' },
                      { label: 'Queued', val: taskStats.queued, cls: 'text-violet-300 border-violet-500/25 bg-violet-500/10' },
                      { label: 'Approval', val: taskStats.waitingApproval, cls: 'text-amber-300 border-amber-500/25 bg-amber-500/10' },
                      { label: 'Done', val: taskStats.completed, cls: 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10' },
                      { label: 'Failed', val: (taskStats.failed || 0) + (taskStats.interrupted || 0), cls: 'text-rose-300 border-rose-500/25 bg-rose-500/10' },
                      { label: 'Cancelled', val: taskStats.cancelled, cls: 'text-slate-300 border-white/10 bg-white/[0.04]' }
                    ].map(c => (
                      <div key={c.label} className={`rounded-lg border py-1.5 px-1 ${c.cls}`}>
                        <div className="text-sm font-bold leading-none">{c.val ?? 0}</div>
                        <div className="text-[9px] opacity-80 mt-0.5">{c.label}</div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Search & filters */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
                  <input
                    value={taskFilter.search}
                    onChange={e => setTaskFilter(p => ({ ...p, search: e.target.value }))}
                    placeholder="Search tasks..."
                    className="col-span-2 sm:col-span-2 rounded-lg bg-black/50 border border-white/[0.1] px-2.5 py-1.5 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-cyan-400/50"
                  />
                  <select value={taskFilter.status} onChange={e => setTaskFilter(p => ({ ...p, status: e.target.value }))} className="rounded-lg bg-black/50 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                    <option value="">All Status</option>
                    {Object.keys(STATUS_STYLE).map(s => <option key={s} value={s}>{s}</option>)}
                  </select>
                  <select value={taskFilter.agentId} onChange={e => setTaskFilter(p => ({ ...p, agentId: e.target.value }))} className="rounded-lg bg-black/50 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                    <option value="">All Agents</option>
                    {['core', 'automation', 'intelligence', 'sentinel', 'argos_atlas'].map(a => <option key={a} value={a}>{a}</option>)}
                  </select>
                  <select value={taskFilter.environment} onChange={e => setTaskFilter(p => ({ ...p, environment: e.target.value }))} className="rounded-lg bg-black/50 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                    <option value="">All Env</option>
                    <option value="LOCAL">LOCAL</option>
                    <option value="CLOUD">CLOUD</option>
                    <option value="HYBRID">HYBRID</option>
                  </select>
                </div>

                {filteredTasks.length === 0 ? (
                  <div className="text-center py-8 text-xs text-slate-500">No matching persistent CORE tasks found.</div>
                ) : (
                  filteredTasks.map(t => {
                    const expanded = expandedTaskId === t.taskId;
                    return (
                      <div key={t.taskId} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap min-w-0">
                            <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${STATUS_STYLE[t.status] || STATUS_STYLE.RECEIVED}`}>{t.status}</span>
                            <span className="text-[10px] font-mono text-cyan-300">{String(t.primaryAgent || 'core').toUpperCase()}</span>
                            <span className="text-[10px] font-mono text-slate-500">{t.executionEnvironment}</span>
                            <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${RISK_STYLE[t.riskLevel] || RISK_STYLE.LOW}`}>{t.riskLevel}</span>
                          </div>
                          <span className="text-[10px] font-mono text-slate-500">{t.durationMs !== null ? `${t.durationMs}ms` : `${t.progress || 0}%`}</span>
                        </div>
                        <div className="text-xs text-white truncate">{t.userRequest}</div>
                        {t.error && <div className="text-[11px] font-mono text-rose-300">{t.error}</div>}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] font-mono text-slate-500">
                          <span className="truncate">{t.taskId}{t.startedAt ? ` • Started ${new Date(t.startedAt).toLocaleTimeString()}` : ''}</span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button onClick={() => setExpandedTaskId(expanded ? null : t.taskId)} className="px-2 py-0.5 rounded bg-white/[0.05] border border-white/[0.1] text-slate-300 cursor-pointer">
                              {expanded ? 'Hide' : 'Details'}
                            </button>
                            {!['COMPLETED', 'CANCELLED', 'FAILED'].includes(t.status) && (
                              <button onClick={() => handleCancelTask(t.taskId)} disabled={busyId === t.taskId} className="px-2 py-0.5 rounded bg-slate-800 border border-slate-600 text-slate-200 cursor-pointer">
                                Cancel
                              </button>
                            )}
                            {['FAILED', 'INTERRUPTED'].includes(t.status) && !['HIGH', 'CRITICAL'].includes(t.riskLevel) && (
                              <button onClick={() => handleRetryTask(t.taskId)} disabled={busyId === t.taskId} className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">
                                Retry
                              </button>
                            )}
                          </div>
                        </div>
                        {expanded && (
                          <div className="mt-2 pt-2 border-t border-white/[0.07] space-y-1.5 text-[10px] font-mono text-slate-400">
                            <div>Category: <span className="text-slate-200">{t.taskCategory || 'general'}</span> • Retries: {t.retries || 0}/{t.maxRetries ?? 3}</div>
                            {Array.isArray(t.events) && t.events.length > 0 && (
                              <div className="space-y-1 pt-1">
                                <div className="text-slate-500">Execution History:</div>
                                {t.events.slice(-6).map((ev, idx) => (
                                  <div key={idx} className="flex justify-between gap-2 text-slate-300">
                                    <span>{ev.type}: {ev.note}</span>
                                    <span className="text-slate-500 shrink-0">{new Date(ev.timestamp).toLocaleTimeString()}</span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            );
          })()}

          {tab === 'health' && (
            !detailedHealth ? (
              <div className="text-center py-10 text-xs text-slate-500">Probing system health...</div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-black/40 p-3">
                  <div className="flex items-center gap-2">
                    <Activity size={15} className="text-cyan-400" />
                    <span className="text-xs font-semibold text-white">Overall System Health:</span>
                    <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                      detailedHealth.overall === 'HEALTHY'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                        : detailedHealth.overall === 'DEGRADED'
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                    }`}>
                      {detailedHealth.overall}
                    </span>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    Last check: {detailedHealth.lastCheckedAt ? new Date(detailedHealth.lastCheckedAt).toLocaleTimeString() : '—'}
                  </span>
                </div>

                {/* Live Performance Metrics */}
                {detailedHealth.metrics && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[10px]">
                    <div className="rounded-lg border border-white/[0.07] bg-black/35 p-2">
                      <div className="text-slate-500">AVG EXEC TIME</div>
                      <div className="text-sm font-bold text-cyan-300 mt-0.5">{detailedHealth.metrics.avgTaskExecutionMs}ms</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-black/35 p-2">
                      <div className="text-slate-500">FAILURE RATE</div>
                      <div className="text-sm font-bold text-amber-300 mt-0.5">{detailedHealth.metrics.failureRatePct}%</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-black/35 p-2">
                      <div className="text-slate-500">QUEUE / RETRIES</div>
                      <div className="text-sm font-bold text-violet-300 mt-0.5">{detailedHealth.metrics.queueLength} / {detailedHealth.metrics.retryCount}</div>
                    </div>
                    <div className="rounded-lg border border-white/[0.07] bg-black/35 p-2">
                      <div className="text-slate-500">L / C / H TASKS</div>
                      <div className="text-xs font-bold text-emerald-300 mt-1">
                        {detailedHealth.metrics.runtimeDistribution?.LOCAL || 0} / {detailedHealth.metrics.runtimeDistribution?.CLOUD || 0} / {detailedHealth.metrics.runtimeDistribution?.HYBRID || 0}
                      </div>
                    </div>
                  </div>
                )}

                {/* 10-Component Health Matrix */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {(detailedHealth.components || []).map(c => (
                    <div key={c.id} className="rounded-xl border border-white/[0.07] bg-black/35 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-white">{c.name}</span>
                        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                          c.state === 'HEALTHY'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : c.state === 'DEGRADED'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : c.state === 'UNKNOWN'
                            ? 'bg-slate-700/40 text-slate-300 border-slate-500/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                        }`}>
                          {c.state}
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 break-words">{c.detail}</div>
                    </div>
                  ))}
                </div>

                {/* Recent Redacted Errors */}
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-rose-300">
                    Recent Errors ({(detailedHealth.recentErrors || []).length})
                  </div>
                  {(detailedHealth.recentErrors || []).length === 0 ? (
                    <div className="text-[11px] text-slate-500">No recent ERROR or CRITICAL events recorded.</div>
                  ) : (
                    detailedHealth.recentErrors.slice(0, 6).map((err, i) => (
                      <div key={i} className="text-[10px] font-mono text-rose-200 flex justify-between gap-2">
                        <span className="truncate">[{err.severity}] {err.event} · {err.agentId}</span>
                        <span className="text-slate-500 shrink-0">{new Date(err.timestamp).toLocaleTimeString()}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )
          )}

          {tab === 'agents' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {agents.map(a => (
                <div key={a.id} className="rounded-xl border border-white/[0.08] bg-black/40 p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white">{a.name}</span>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                      a.status === 'online' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                    }`}>{a.status}</span>
                  </div>
                  <div className="text-[11px] text-slate-400">{a.role}</div>
                  <div className="text-[10px] font-mono text-cyan-300/90">{a.detail}</div>
                  <div className="flex flex-wrap gap-1 pt-1">
                    {(a.capabilities || []).slice(0, 5).map(c => (
                      <span key={c} className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-slate-400">{c}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === 'logs' && (
            logs.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500">No structured CORE logs yet.</div>
            ) : (
              <div className="space-y-1.5 font-mono text-[10px]">
                {logs.map((l, i) => (
                  <div key={i} className="rounded-lg bg-black/45 border border-white/[0.06] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-slate-300">
                      <span className={l.level === 'error' ? 'text-rose-400' : l.level === 'warn' ? 'text-amber-400' : 'text-emerald-400'}>[{l.level.toUpperCase()}]</span>{' '}
                      <span className="text-cyan-300">{l.event}</span> · {l.agentId} {l.environment ? `(${l.environment})` : ''}
                    </span>
                    <span className="text-slate-500">{l.durationMs !== null ? `${l.durationMs}ms · ` : ''}{new Date(l.timestamp).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
