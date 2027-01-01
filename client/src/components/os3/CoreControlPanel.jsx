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
  EXECUTING:            'bg-sky-500/20 text-sky-200 border-sky-500/40',
  COMPLETED:            'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  FAILED:               'bg-rose-500/15 text-rose-300 border-rose-500/35',
  CANCELLED:            'bg-slate-800/60 text-slate-400 border-slate-600/30'
};

const RISK_STYLE = {
  LOW:    'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  MEDIUM: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  HIGH:   'bg-rose-500/20 text-rose-200 border-rose-500/40'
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

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [hRes, aRes, tRes, pRes, lRes] = await Promise.allSettled([
        fetch(`${getApiBase()}/api/core/health`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/agents`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/tasks?limit=40`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/approvals?limit=40`).then(r => r.ok ? r.json() : null),
        fetch(`${getApiBase()}/api/core/logs?limit=50`).then(r => r.ok ? r.json() : null)
      ]);
      if (hRes.status === 'fulfilled' && hRes.value?.success) setHealth(hRes.value);
      if (aRes.status === 'fulfilled' && Array.isArray(aRes.value?.agents)) setAgents(aRes.value.agents);
      if (tRes.status === 'fulfilled' && Array.isArray(tRes.value?.tasks)) setTasks(tRes.value.tasks);
      if (pRes.status === 'fulfilled' && Array.isArray(pRes.value?.approvals)) setApprovals(pRes.value.approvals);
      if (lRes.status === 'fulfilled' && Array.isArray(lRes.value?.logs)) setLogs(lRes.value.logs);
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
            pendingApprovals.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500">
                <ShieldCheck size={28} className="mx-auto mb-2 text-emerald-400/60" />
                No pending approval requests. MEDIUM and HIGH risk actions pause here before execution.
              </div>
            ) : (
              pendingApprovals.map(a => (
                <div key={a.approvalId} className="rounded-xl border border-amber-500/35 bg-amber-950/15 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldAlert size={14} className={a.riskLevel === 'HIGH' ? 'text-rose-400' : 'text-amber-400'} />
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
                  </div>
                  {a.requiresStrongConfirm && (
                    <label className="flex items-center gap-2 text-[11px] text-rose-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(destructiveChecks[a.approvalId])}
                        onChange={(e) => setDestructiveChecks(prev => ({ ...prev, [a.approvalId]: e.target.checked }))}
                        className="accent-rose-500"
                      />
                      I confirm this HIGH-risk destructive/privileged action on &ldquo;{a.targetResource}&rdquo;.
                    </label>
                  )}
                  <div className="flex items-center gap-2 pt-1">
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
                  </div>
                </div>
              ))
            )
          )}

          {tab === 'tasks' && (
            tasks.length === 0 ? (
              <div className="text-center py-10 text-xs text-slate-500">No persistent CORE tasks recorded yet.</div>
            ) : (
              tasks.map(t => (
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
                  <div className="flex items-center justify-between gap-2 pt-1 text-[10px] font-mono text-slate-500">
                    <span>{t.taskId}</span>
                    <div className="flex items-center gap-1.5">
                      {!['COMPLETED', 'CANCELLED', 'FAILED'].includes(t.status) && (
                        <button onClick={() => handleCancelTask(t.taskId)} disabled={busyId === t.taskId} className="px-2 py-0.5 rounded bg-slate-800 border border-slate-600 text-slate-200 cursor-pointer">
                          Cancel
                        </button>
                      )}
                      {['FAILED', 'CANCELLED'].includes(t.status) && t.riskLevel !== 'HIGH' && (
                        <button onClick={() => handleRetryTask(t.taskId)} disabled={busyId === t.taskId} className="px-2 py-0.5 rounded bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 cursor-pointer">
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))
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
