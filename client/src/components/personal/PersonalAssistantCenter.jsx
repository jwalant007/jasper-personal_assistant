import React, { useState, useEffect, useCallback } from 'react';
import {
  Brain, Briefcase, Eye, FileUp, Mic, RefreshCw, Sparkles, Sun, UserCog, X, Trash2
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const TABS = [
  { id: 'overview', label: 'Overview', icon: Sparkles },
  { id: 'memory', label: 'Memory', icon: Brain },
  { id: 'projects', label: 'Projects', icon: Briefcase },
  { id: 'voice', label: 'Voice', icon: Mic },
  { id: 'context', label: 'Context', icon: Eye },
  { id: 'briefing', label: 'Briefing', icon: Sun },
  { id: 'personality', label: 'Personality', icon: UserCog },
  { id: 'multimodal', label: 'Multimodal', icon: FileUp }
];

export default function PersonalAssistantCenter({ open, onClose }) {
  const [tab, setTab] = useState('overview');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [overview, setOverview] = useState(null);
  const [memories, setMemories] = useState([]);
  const [newMemory, setNewMemory] = useState('');
  const [newMemoryCat, setNewMemoryCat] = useState('personal_context');
  const [projects, setProjects] = useState([]);
  const [newProjName, setNewProjName] = useState('');
  const [voice, setVoice] = useState(null);
  const [ctxState, setCtxState] = useState(null);
  const [briefing, setBriefing] = useState(null);
  const [newReminder, setNewReminder] = useState('');
  const [personality, setPersonality] = useState(null);
  const [formats, setFormats] = useState(null);

  const api = useCallback(async (path, opts = {}) => {
    const res = await fetch(`${getApiBase()}/api/personal${path}`, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [ov, mem, prj, vc, cx, br, per, fmt] = await Promise.all([
        api('/overview'),
        api('/memories'),
        api('/projects'),
        api('/voice'),
        api('/context'),
        api('/briefing'),
        api('/personality'),
        api('/multimodal/formats')
      ]);
      setOverview(ov);
      setMemories(mem.memories || []);
      setProjects(prj.projects || []);
      setVoice(vc);
      setCtxState(cx);
      setBriefing(br.briefing || null);
      setPersonality(per.personality || null);
      setFormats(fmt);
    } catch (e) {
      setError(e.message || 'Failed to load Personal Intelligence Center.');
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  if (!open) return null;

  const handleAddMemory = async (e) => {
    e.preventDefault();
    if (!newMemory.trim()) return;
    try {
      await api('/memories', { method: 'POST', body: JSON.stringify({ category: newMemoryCat, content: newMemory.trim() }) });
      setNewMemory('');
      load();
    } catch (err) { setError(err.message); }
  };

  const handleDeleteMemory = async (id) => {
    try {
      await api(`/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      load();
    } catch (err) { setError(err.message); }
  };

  const handleClearTemp = async () => {
    try {
      await api('/memories/temporary', { method: 'DELETE' });
      load();
    } catch (err) { setError(err.message); }
  };

  const handleAddProject = async (e) => {
    e.preventDefault();
    if (!newProjName.trim()) return;
    try {
      await api('/projects', { method: 'POST', body: JSON.stringify({ name: newProjName.trim() }) });
      setNewProjName('');
      load();
    } catch (err) { setError(err.message); }
  };

  const handleAddReminder = async (e) => {
    e.preventDefault();
    if (!newReminder.trim()) return;
    try {
      await api('/reminders', { method: 'POST', body: JSON.stringify({ title: newReminder.trim() }) });
      setNewReminder('');
      load();
    } catch (err) { setError(err.message); }
  };

  const handleToggleVoice = async () => {
    try {
      await api('/voice/config', { method: 'PUT', body: JSON.stringify({ enabled: !voice?.config?.enabled }) });
      load();
    } catch (err) { setError(err.message); }
  };

  const handleSavePersonality = async (patch) => {
    try {
      const out = await api('/personality', { method: 'PUT', body: JSON.stringify(patch) });
      setPersonality(out.personality);
    } catch (err) { setError(err.message); }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 backdrop-blur-sm p-2 sm:p-4" onClick={onClose}>
      <div
        className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl border border-indigo-500/25 bg-[#0A0E17] text-slate-100 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#0D1220]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Sparkles size={16} className="text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">Personal Intelligence Center</div>
              <div className="text-[10px] text-slate-400 font-mono truncate">Sprint 07 · Memory · Projects · Voice · Context · Briefing · Personality · Multimodal</div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={load} className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.08] text-slate-300 cursor-pointer" title="Refresh">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
            <button onClick={onClose} className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-rose-500/20 text-slate-300 hover:text-rose-200 cursor-pointer" title="Close">
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="flex overflow-x-auto gap-1 px-3 py-2 border-b border-white/[0.08] bg-[#0B101B]">
          {TABS.map(t => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs whitespace-nowrap cursor-pointer ${
                  active ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-500/40' : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon size={13} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mx-4 mt-3 px-3 py-2 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">{error}</div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {tab === 'overview' && overview && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Assistant</div>
                <div className="mt-1 text-sm font-medium text-white">{overview.greeting}</div>
                <div className="mt-1 text-slate-400">Tone: {overview.personality?.tone} · Style: {overview.personality?.style}</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Voice Activation</div>
                <div className="mt-1 text-sm font-medium text-indigo-300">{overview.voice?.state}</div>
                <div className="mt-1 text-slate-400">Wake word: {overview.voice?.wakeWord} (not hardware-verified)</div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="text-[10px] uppercase tracking-wider text-slate-400">Memory & Projects</div>
                <div className="mt-1 text-sm font-medium text-white">{overview.recentMemoriesCount} memories · {overview.activeProjects?.length || 0} active projects</div>
                <div className="mt-1 text-slate-400">{overview.openReminders?.length || 0} open reminders</div>
              </div>
            </div>
          )}

          {tab === 'memory' && (
            <div className="space-y-3">
              <form onSubmit={handleAddMemory} className="flex flex-col sm:flex-row gap-2">
                <select value={newMemoryCat} onChange={e => setNewMemoryCat(e.target.value)} className="px-2.5 py-2 rounded-lg bg-[#0F1524] border border-white/[0.1] text-slate-200">
                  <option value="personal_preference">Personal Preference</option>
                  <option value="personal_context">Personal Context</option>
                  <option value="project_memory">Project Memory</option>
                  <option value="conversational_memory">Conversational Memory</option>
                  <option value="temporary_context">Temporary Context</option>
                </select>
                <input value={newMemory} onChange={e => setNewMemory(e.target.value)} placeholder="Save a verified memory..." className="flex-1 px-3 py-2 rounded-lg bg-[#0F1524] border border-white/[0.1] text-white" />
                <button type="submit" className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium cursor-pointer">Save</button>
                <button type="button" onClick={handleClearTemp} className="px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-rose-500/20 text-slate-200 cursor-pointer">Clear Temp</button>
              </form>
              <div className="space-y-2">
                {memories.length === 0 && <div className="text-slate-500">No memories stored for this user yet.</div>}
                {memories.map(m => (
                  <div key={m.id} className="flex items-start justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                    <div className="min-w-0">
                      <div className="text-slate-200 break-words">{m.content}</div>
                      <div className="mt-1 text-[10px] text-slate-500">{m.category} · {m.source} · {m.scope}</div>
                    </div>
                    <button onClick={() => handleDeleteMemory(m.id)} className="text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"><Trash2 size={14} /></button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'projects' && (
            <div className="space-y-3">
              <form onSubmit={handleAddProject} className="flex gap-2">
                <input value={newProjName} onChange={e => setNewProjName(e.target.value)} placeholder="New project name..." className="flex-1 px-3 py-2 rounded-lg bg-[#0F1524] border border-white/[0.1] text-white" />
                <button type="submit" className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium cursor-pointer">Create</button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {projects.length === 0 && <div className="text-slate-500">No projects registered yet.</div>}
                {projects.map(pr => (
                  <div key={pr.id} className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                    <div className="font-medium text-white">{pr.name}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">Phase: {pr.phase} · Status: {pr.status}</div>
                    {pr.description && <div className="text-slate-300 mt-1">{pr.description}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'voice' && voice && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-between">
                <div>
                  <div className="font-medium text-white">State: {voice.session?.state}</div>
                  <div className="text-[10px] text-slate-400">Wake word: {voice.config?.wakeWord} · Local preferred · Raw audio never stored</div>
                </div>
                <button onClick={handleToggleVoice} className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white cursor-pointer">
                  {voice.config?.enabled ? 'Disable' : 'Enable'}
                </button>
              </div>
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px]">
                {voice.hardwareVerification?.note}
              </div>
            </div>
          )}

          {tab === 'context' && ctxState && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="font-medium text-white mb-2">Authorized Sources (Zero covert monitoring)</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {Object.entries(ctxState.permissions?.sources || {}).map(([k, v]) => (
                    <div key={k} className="px-2.5 py-1.5 rounded-lg bg-black/30 border border-white/[0.06] flex justify-between">
                      <span className="text-slate-300">{k}</span>
                      <span className={v ? 'text-emerald-400' : 'text-slate-500'}>{v ? 'ON' : 'OFF'}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="font-medium text-white">Active Context</div>
                <div className="mt-1 text-slate-400">{ctxState.activeContext ? JSON.stringify(ctxState.activeContext, null, 2) : 'No active authorized context.'}</div>
              </div>
            </div>
          )}

          {tab === 'briefing' && briefing && (
            <div className="space-y-3">
              <form onSubmit={handleAddReminder} className="flex gap-2">
                <input value={newReminder} onChange={e => setNewReminder(e.target.value)} placeholder="Add a reminder..." className="flex-1 px-3 py-2 rounded-lg bg-[#0F1524] border border-white/[0.1] text-white" />
                <button type="submit" className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium cursor-pointer">Add</button>
              </form>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                  <div className="font-medium text-white">Weather</div>
                  <div className="text-slate-400 mt-1">{briefing.sections?.weather?.status} — {briefing.sections?.weather?.message}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                  <div className="font-medium text-white">News</div>
                  <div className="text-slate-400 mt-1">{briefing.sections?.news?.status} — {briefing.sections?.news?.message}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                  <div className="font-medium text-white">Calendar (Local)</div>
                  <div className="text-slate-400 mt-1">{briefing.sections?.calendar?.today?.length || 0} today · {briefing.sections?.calendar?.upcoming?.length || 0} upcoming</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                  <div className="font-medium text-white">Reminders</div>
                  <div className="text-slate-400 mt-1">{briefing.sections?.reminders?.open?.length || 0} open</div>
                </div>
              </div>
            </div>
          )}

          {tab === 'personality' && personality && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-1">
                <div className="text-slate-400">Communication Style</div>
                <select value={personality.communicationStyle} onChange={e => handleSavePersonality({ communicationStyle: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#0F1524] border border-white/[0.1] text-white">
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </label>
              <label className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08] space-y-1">
                <div className="text-slate-400">Personality Tone</div>
                <select value={personality.personality} onChange={e => handleSavePersonality({ personality: e.target.value })} className="w-full px-2.5 py-1.5 rounded-lg bg-[#0F1524] border border-white/[0.1] text-white">
                  <option value="professional">Professional</option>
                  <option value="friendly">Friendly</option>
                  <option value="analytical">Analytical</option>
                  <option value="casual">Casual</option>
                  <option value="direct">Direct</option>
                  <option value="supportive">Supportive</option>
                </select>
              </label>
              <div className="sm:col-span-2 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-200 text-[11px]">
                Security invariants locked: personality can never override SENTINEL, privacy, tool permissions, approvals, or factual accuracy.
              </div>
            </div>
          )}

          {tab === 'multimodal' && formats && (
            <div className="space-y-3">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.08]">
                <div className="font-medium text-white mb-1">Supported Formats (SENTINEL-checked)</div>
                <div className="text-slate-300">Documents: {formats.documents?.join(', ')}</div>
                <div className="text-slate-300 mt-1">Images: {formats.images?.join(', ')}</div>
                <div className="text-slate-300 mt-1">Audio: {formats.audio?.join(', ')}</div>
                <div className="text-slate-300 mt-1">Video: {formats.video?.join(', ')}</div>
              </div>
              <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-[11px]">
                Local OCR engine installed: {String(formats.localOcrEngineInstalled)} · Local Whisper installed: {String(formats.localWhisperEngineInstalled)}. Cloud multimodal processing requires explicit consent.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
