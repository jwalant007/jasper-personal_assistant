import React, { useState, useEffect, useRef } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, Copy, Cpu, GitBranch, Play,
  Plus, RefreshCw, Send, ShieldCheck, Sparkles, Target, Trash2, Pause
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const api = (path, opts = {}) =>
  fetch(`${getApiBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  });

// ── Feature 1 + 12: JASPER CORE (Agent-to-Agent Collaboration + Predictive) ──
export function Os4JasperCoreView({ onNavigate }) {
  const [messages, setMessages] = useState([]);
  const [insights, setInsights] = useState([]);
  const [from, setFrom] = useState('intelligence');
  const [to, setTo] = useState('sentinel');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    setError('');
    try {
      const [c, p] = await Promise.all([
        api('/api/os4/collaboration'),
        api('/api/os4/predictive')
      ]);
      setMessages(c.messages || []);
      setInsights(p.insights || []);
    } catch (e) {
      setError(e.message);
    }
  };

  useEffect(() => { load(); }, []);

  const handleDispatch = async (e) => {
    e.preventDefault();
    if (!summary.trim()) return;
    try {
      await api('/api/os4/collaboration', {
        method: 'POST',
        body: JSON.stringify({ from, to, type: 'assistance_request', summary: summary.trim() })
      });
      setSummary('');
      load();
    } catch (e2) { setError(e2.message); }
  };

  return (
    <div className="space-y-5 pb-10">
      <div className="rounded-2xl border border-cyan-500/25 bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Central Intelligence</div>
          <h1 className="text-lg font-semibold text-white mt-0.5">JASPER CORE — Agent-to-Agent Collaboration & Predictive Feed</h1>
          <p className="text-xs text-slate-400">Inter-agent messaging, independent cross-verification, conflict tracking & fact-tagged proactive alerts</p>
        </div>
        <button onClick={load} className="px-3 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs text-slate-200 flex items-center gap-1.5 cursor-pointer">
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Predictive Assistant */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
            <Sparkles size={14} className="text-amber-400" /> Predictive Assistant
          </h2>
          {insights.length === 0 ? (
            <div className="text-xs text-slate-500 py-6 text-center">No proactive alerts right now. All metrics nominal.</div>
          ) : (
            insights.map(ins => (
              <div key={ins.id} className="rounded-xl border border-white/[0.07] bg-black/40 p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${ins.kind === 'FACT' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                    {ins.kind}
                  </span>
                  <span className="text-[10px] text-slate-500">{ins.severity}</span>
                </div>
                <div className="text-xs font-medium text-white">{ins.title}</div>
                <div className="text-[11px] text-slate-400">{ins.detail}</div>
              </div>
            ))
          )}
        </div>

        {/* Inter-Agent Collaboration Bus */}
        <div className="lg:col-span-2 rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-4">
          <form onSubmit={handleDispatch} className="flex flex-wrap items-center gap-2 bg-black/40 border border-white/[0.08] p-2.5 rounded-xl">
            <select value={from} onChange={(e) => setFrom(e.target.value)} className="px-2 py-1.5 rounded-lg bg-[#0A0E16] border border-white/10 text-xs text-white">
              <option value="core">CORE</option>
              <option value="automation">Automation</option>
              <option value="intelligence">Intelligence</option>
              <option value="sentinel">Sentinel</option>
            </select>
            <span className="text-xs text-slate-500">→</span>
            <select value={to} onChange={(e) => setTo(e.target.value)} className="px-2 py-1.5 rounded-lg bg-[#0A0E16] border border-white/10 text-xs text-white">
              <option value="sentinel">Sentinel</option>
              <option value="automation">Automation</option>
              <option value="intelligence">Intelligence</option>
              <option value="core">CORE</option>
            </select>
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Send inter-agent handoff or verification note..."
              className="w-full sm:w-auto sm:flex-1 px-3 py-1.5 bg-transparent text-xs text-white focus:outline-none"
            />
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#05080F] text-xs font-semibold flex items-center gap-1 cursor-pointer">
              <Send size={12} /> Relay
            </button>
          </form>

          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {messages.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No inter-agent collaboration events logged yet. Create a mission or send a relay above.</div>
            ) : (
              messages.map(m => (
                <div key={m.id} className="rounded-xl border border-white/[0.06] bg-black/40 p-3 space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-mono">
                    <span className="text-cyan-300">{m.from.toUpperCase()} → {m.to.toUpperCase()} · {m.type}</span>
                    <span className={m.verified ? 'text-emerald-400' : m.conflict ? 'text-amber-400' : 'text-slate-500'}>
                      {m.verified ? 'VERIFIED' : m.conflict ? 'CONFLICT' : 'PENDING'}
                    </span>
                  </div>
                  <div className="text-xs text-slate-200">{m.summary}</div>
                  {m.conflict && <div className="text-[11px] text-amber-300">⚠ {m.conflict}</div>}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Feature 5: Mission Control ───────────────────────────────────────────────
export function Os4MissionControlView() {
  const [missions, setMissions] = useState([]);
  const [title, setTitle] = useState('');
  const [objective, setObjective] = useState('');
  const [priority, setPriority] = useState('normal');
  const [deadline, setDeadline] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const data = await api('/api/os4/missions');
      setMissions(data.missions || []);
    } catch (e) { setError(e.message); }
  };

  useEffect(() => { load(); }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!objective.trim()) return;
    setError('');
    try {
      await api('/api/os4/missions', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim() || undefined, objective: objective.trim(), priority, deadline: deadline || null })
      });
      setTitle(''); setObjective(''); setDeadline('');
      load();
    } catch (e2) { setError(e2.message); }
  };

  const handleAdvance = async (id) => {
    setBusyId(id);
    setError('');
    try {
      await api(`/api/os4/missions/${id}/advance`, { method: 'POST' });
      load();
    } catch (e) { setError(e.message); }
    finally { setBusyId(null); }
  };

  const handleApprove = async (id, stepId) => {
    setError('');
    try {
      await api(`/api/os4/missions/${id}/status`, { method: 'POST', body: JSON.stringify({ status: 'active', approveStepId: stepId }) });
      load();
    } catch (e) { setError(e.message); }
  };

  const handleDelete = async (id) => {
    try {
      await api(`/api/os4/missions/${id}`, { method: 'DELETE' });
      load();
    } catch (e) { setError(e.message); }
  };

  return (
    <div className="space-y-5 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5">
        <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Autonomous Planning</div>
        <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Target size={18} className="text-cyan-400" /> Mission Control</h1>
        <p className="text-xs text-slate-400">Assign complex objectives — JASPER CORE decomposes steps across Automation, Intelligence & Sentinel with independent verification.</p>
      </div>

      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}

      <form onSubmit={handleCreate} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Mission title (optional)" className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400" />
          <select value={priority} onChange={(e) => setPriority(e.target.value)} className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white">
            <option value="low">Priority: Low</option>
            <option value="normal">Priority: Normal</option>
            <option value="high">Priority: High</option>
            <option value="critical">Priority: Critical</option>
          </select>
          <input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white" />
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input required value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="Objective (e.g. Research European football coaching courses, compare costs and prepare a report)" className="flex-1 min-w-0 px-3 py-2.5 sm:py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400" />
          <button type="submit" className="px-4 py-2.5 sm:py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer shrink-0">
            <Plus size={14} /> Launch Mission
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {missions.length === 0 ? (
          <div className="lg:col-span-2 rounded-2xl border border-white/[0.08] bg-[#0D1119]/80 p-10 text-center text-xs text-slate-500">
            No missions yet. Launch an objective above to see multi-agent decomposition and verification.
          </div>
        ) : (
          missions.map(m => (
            <div key={m.id} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">{m.title}</h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">{m.objective}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-white/[0.06] border border-white/10 text-cyan-300">{m.status}</span>
                  <button onClick={() => handleDelete(m.id)} className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"><Trash2 size={13} /></button>
                </div>
              </div>

              <div className="w-full h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                <div className="h-full bg-cyan-400 rounded-full transition-all" style={{ width: `${m.progressPct}%` }} />
              </div>

              <div className="space-y-1.5">
                {m.steps.map(st => (
                  <div key={st.id} className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/[0.05]">
                    <span className="truncate text-slate-200">{st.title}</span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[9px] font-mono uppercase text-slate-400">{st.agent}</span>
                      {st.status === 'awaiting_approval' ? (
                        <button onClick={() => handleApprove(m.id, st.id)} className="text-[10px] px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-amber-300 cursor-pointer">Approve</button>
                      ) : (
                        <span className={`text-[10px] font-mono ${st.status === 'completed' ? 'text-emerald-400' : 'text-slate-500'}`}>{st.status}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-white/[0.06]">
                <span className="text-[10px] font-mono text-slate-500">{m.progressPct}% · Priority: {m.priority}{m.deadline ? ` · Due ${m.deadline}` : ''}</span>
                {m.status !== 'completed' && (
                  <button
                    disabled={busyId === m.id}
                    onClick={() => handleAdvance(m.id)}
                    className="px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-400/35 text-cyan-300 text-[11px] font-medium flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Play size={11} /> {busyId === m.id ? 'Executing...' : 'Advance Next Step'}
                  </button>
                )}
              </div>
              {m.report && (
                <details className="text-[11px] text-slate-300 bg-black/40 border border-white/[0.06] rounded-xl p-2.5">
                  <summary className="cursor-pointer text-emerald-300 font-medium">View Synthesized Mission Report</summary>
                  <pre className="whitespace-pre-wrap mt-2 font-sans text-slate-300 leading-relaxed">{m.report}</pre>
                </details>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

// ── Feature 4: Visual Workflow Builder (Drag-and-Drop Node Graph) ────────────
const NODE_TYPES = ['trigger', 'action', 'condition', 'ai', 'api', 'agent', 'delay', 'error', 'output'];

export function Os4WorkflowBuilderView() {
  const [workflows, setWorkflows] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [nlPrompt, setNlPrompt] = useState('');
  const [error, setError] = useState('');
  const [runResult, setRunResult] = useState(null);
  const dragRef = useRef(null);

  const load = async () => {
    try {
      const data = await api('/api/os4/workflows');
      setWorkflows(data.workflows || []);
      if (!selectedId && data.workflows?.[0]) setSelectedId(data.workflows[0].id);
    } catch (e) { setError(e.message); }
  };

  useEffect(() => { load(); }, []);

  const selected = workflows.find(w => w.id === selectedId) || workflows[0] || null;

  const handleGenerate = async (e) => {
    e.preventDefault();
    if (!nlPrompt.trim()) return;
    setError('');
    try {
      const data = await api('/api/os4/workflows/generate', { method: 'POST', body: JSON.stringify({ prompt: nlPrompt.trim() }) });
      setNlPrompt('');
      await load();
      if (data.workflow?.id) setSelectedId(data.workflow.id);
    } catch (e2) { setError(e2.message); }
  };

  const handleAddNode = async (type) => {
    if (!selected) return;
    const newNode = {
      id: `n_${Date.now().toString(36)}`,
      type,
      label: `${type.toUpperCase()} Step`,
      x: 60 + ((selected.nodes.length * 170) % 520),
      y: 60 + Math.floor(selected.nodes.length / 3) * 90,
      config: {}
    };
    const nextEdges = selected.nodes.length > 0
      ? [...selected.edges, { from: selected.nodes[selected.nodes.length - 1].id, to: newNode.id }]
      : selected.edges;
    const updated = { ...selected, nodes: [...selected.nodes, newNode], edges: nextEdges };
    await api('/api/os4/workflows', { method: 'POST', body: JSON.stringify(updated) });
    load();
  };

  const handleToggleStatus = async () => {
    if (!selected) return;
    const nextStatus = selected.status === 'active' ? 'paused' : 'active';
    await api('/api/os4/workflows', { method: 'POST', body: JSON.stringify({ ...selected, status: nextStatus }) });
    load();
  };

  const handleRun = async () => {
    if (!selected) return;
    try {
      const res = await api(`/api/os4/workflows/${selected.id}/run`, { method: 'POST' });
      setRunResult(res.run);
      load();
    } catch (e) { setError(e.message); }
  };

  const handleDuplicate = async () => {
    if (!selected) return;
    const res = await api(`/api/os4/workflows/${selected.id}/duplicate`, { method: 'POST' });
    await load();
    if (res.workflow?.id) setSelectedId(res.workflow.id);
  };

  const onNodePointerDown = (e, nodeId) => {
    const node = selected?.nodes?.find(n => n.id === nodeId);
    if (!node) return;
    dragRef.current = { nodeId, startX: e.clientX, startY: e.clientY, origX: node.x, origY: node.y };
  };

  const onCanvasMove = (e) => {
    if (!dragRef.current || !selected) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setWorkflows(prev => prev.map(w => w.id !== selected.id ? w : {
      ...w,
      nodes: w.nodes.map(n => n.id !== dragRef.current.nodeId ? n : { ...n, x: Math.max(10, dragRef.current.origX + dx), y: Math.max(10, dragRef.current.origY + dy) })
    }));
  };

  const onCanvasUp = async () => {
    if (!dragRef.current || !selected) return;
    dragRef.current = null;
    try {
      await api('/api/os4/workflows', { method: 'POST', body: JSON.stringify(selected) });
    } catch {}
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-sky-400">OS 4.0 · Visual Automation</div>
          <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><GitBranch size={18} className="text-sky-400" /> Visual Workflow Builder</h1>
          <p className="text-xs text-slate-400">Drag-and-drop nodes, natural-language generation, scheduling, safe dry-run & execution history</p>
        </div>
        <div className="flex items-center gap-2">
          {selected && (
            <>
              <button onClick={handleToggleStatus} className="px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 flex items-center gap-1 cursor-pointer">
                {selected.status === 'active' ? <Pause size={12} /> : <Play size={12} />} {selected.status === 'active' ? 'Pause' : 'Activate'}
              </button>
              <button onClick={handleDuplicate} className="px-3 py-1.5 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-slate-200 flex items-center gap-1 cursor-pointer"><Copy size={12} /> Duplicate</button>
              <button onClick={handleRun} className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-[#05080F] text-xs font-semibold flex items-center gap-1 cursor-pointer"><Play size={12} /> Safe Dry-Run</button>
            </>
          )}
        </div>
      </div>

      {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}

      <form onSubmit={handleGenerate} className="flex flex-col sm:flex-row gap-2 rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-3">
        <input value={nlPrompt} onChange={(e) => setNlPrompt(e.target.value)} placeholder='Describe a workflow (e.g. "Every morning, check the weather, summarise news")' className="flex-1 min-w-0 px-3 py-2.5 sm:py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-sky-400" />
        <button type="submit" className="px-4 py-2.5 sm:py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-[#05080F] text-xs font-semibold cursor-pointer shrink-0">Generate</button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
        <div className="space-y-2">
          {workflows.map(w => (
            <button key={w.id} onClick={() => setSelectedId(w.id)} className={`w-full text-left p-3 rounded-xl border cursor-pointer ${selected?.id === w.id ? 'bg-sky-500/15 border-sky-400/40 text-white' : 'bg-[#0D1119] border-white/[0.08] text-slate-300'}`}>
              <div className="text-xs font-semibold truncate">{w.name}</div>
              <div className="text-[10px] font-mono text-slate-500 mt-0.5">{w.status} · {w.nodes.length} nodes · {w.schedule}</div>
            </button>
          ))}
        </div>

        <div className="lg:col-span-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {NODE_TYPES.map(t => (
              <button key={t} onClick={() => handleAddNode(t)} className="px-2.5 py-1 rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-[10px] font-mono uppercase text-slate-300 cursor-pointer">
                + {t}
              </button>
            ))}
          </div>

          <div
            onPointerMove={onCanvasMove}
            onPointerUp={onCanvasUp}
            onPointerLeave={onCanvasUp}
            className="relative h-[320px] sm:h-[360px] rounded-2xl border border-white/[0.1] bg-[#070A10] overflow-auto select-none os4-scroll-x"
            style={{ backgroundImage: 'radial-gradient(rgba(255,255,255,0.08) 1px, transparent 1px)', backgroundSize: '20px 20px' }}
          >
            {selected && (
              <div className="relative min-w-[720px] min-h-[300px] w-full h-full">
                <svg className="absolute inset-0 w-full h-full pointer-events-none">
                  {(selected.edges || []).map((e, i) => {
                    const a = selected.nodes.find(n => n.id === e.from);
                    const b = selected.nodes.find(n => n.id === e.to);
                    if (!a || !b) return null;
                    return <line key={i} x1={a.x + 80} y1={a.y + 28} x2={b.x + 80} y2={b.y + 28} stroke="rgba(56,189,248,0.45)" strokeWidth="2" />;
                  })}
                </svg>
                {(selected.nodes || []).map(n => (
                  <div
                    key={n.id}
                    onPointerDown={(e) => onNodePointerDown(e, n.id)}
                    style={{ left: n.x, top: n.y }}
                    className="absolute w-40 rounded-xl border border-sky-400/35 bg-[#0D1119]/95 p-2.5 shadow-lg cursor-grab active:cursor-grabbing touch-none"
                  >
                    <div className="text-[9px] font-mono uppercase text-sky-400">{n.type}</div>
                    <div className="text-[11px] font-medium text-white truncate mt-0.5">{n.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {runResult && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <strong>Dry-Run {runResult.status}:</strong> {runResult.stepsExecuted.length} node(s) verified.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
