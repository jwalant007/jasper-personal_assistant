import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  AlertTriangle, Brain, CheckCircle2, Globe, Loader2,
  Mic, MicOff, Pause, Play, RefreshCw, Search, Square, Trash2, Upload,
  Volume2, X, Cpu, ShieldCheck
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';

const PROVIDER_BADGE = {
  HEALTHY:      'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  DEGRADED:     'bg-amber-500/15 text-amber-300 border-amber-500/30',
  REQUIRES_KEY: 'bg-slate-700/40 text-slate-300 border-slate-500/30',
  UNAVAILABLE:  'bg-rose-500/15 text-rose-300 border-rose-500/30'
};

export default function IntelligenceHubPanel({ open, onClose, onSubmitPrompt }) {
  const [tab, setTab] = useState('models'); // models | memory | conversations | voice | multimodal | research
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Models & Fallback
  const [modelData, setModelData] = useState(null);
  // Memory
  const [memories, setMemories] = useState([]);
  const [memQuery, setMemQuery] = useState('');
  const [memDraft, setMemDraft] = useState({ text: '', scope: 'long_term', category: 'fact', importance: 6 });
  // Conversations
  const [conversations, setConversations] = useState([]);
  const [convoSearch, setConvoSearch] = useState('');
  const [newConvoTitle, setNewConvoTitle] = useState('');
  const [activeConvo, setActiveConvo] = useState(null);
  // Preferences & Voice
  const [prefs, setPrefs] = useState(null);
  const [voiceStatus, setVoiceStatus] = useState(null);
  const [voices, setVoices] = useState([]);
  const [voiceMode, setVoiceMode] = useState('IDLE'); // IDLE | LISTENING | PROCESSING | SPEAKING
  const [transcript, setTranscript] = useState('');
  const [ttsSample, setTtsSample] = useState('JASPER Intelligence voice synthesis ready.');
  const recognitionRef = useRef(null);
  // Multimodal
  const [mmResult, setMmResult] = useState(null);
  const [mmBusy, setMmBusy] = useState(false);
  // Research
  const [researchQuery, setResearchQuery] = useState('');
  const [researchResult, setResearchResult] = useState(null);
  const [researchBusy, setResearchBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    const base = getApiBase();
    try {
      const [mRes, memRes, cRes, pRes, vRes] = await Promise.allSettled([
        fetch(`${base}/api/intelligence/models`).then(async r => ({ status: r.status, data: r.ok ? await r.json() : null })),
        fetch(`${base}/api/intelligence/memories`).then(async r => ({ status: r.status, data: r.ok ? await r.json() : null })),
        fetch(`${base}/api/intelligence/conversations`).then(async r => ({ status: r.status, data: r.ok ? await r.json() : null })),
        fetch(`${base}/api/intelligence/preferences`).then(async r => ({ status: r.status, data: r.ok ? await r.json() : null })),
        fetch(`${base}/api/intelligence/voice/status`).then(async r => ({ status: r.status, data: r.ok ? await r.json() : null }))
      ]);
      const any401 = [mRes, memRes, cRes, pRes, vRes].some(x => x.status === 'fulfilled' && x.value?.status === 401);
      if (any401) {
        setError('Session expired or unauthenticated — please sign in again to access Intelligence Studio.');
      }
      if (mRes.status === 'fulfilled' && mRes.value?.data?.success) setModelData(mRes.value.data);
      if (memRes.status === 'fulfilled' && Array.isArray(memRes.value?.data?.memories)) setMemories(memRes.value.data.memories);
      if (cRes.status === 'fulfilled' && Array.isArray(cRes.value?.data?.conversations)) setConversations(cRes.value.data.conversations);
      if (pRes.status === 'fulfilled' && pRes.value?.data?.preferences) setPrefs(pRes.value.data.preferences);
      if (vRes.status === 'fulfilled' && vRes.value?.data?.success) setVoiceStatus(vRes.value.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) loadAll();
  }, [open, loadAll]);

  // Browser TTS voice discovery
  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;
    const sync = () => {
      try { setVoices(window.speechSynthesis.getVoices() || []); } catch {}
    };
    sync();
    window.speechSynthesis.onvoiceschanged = sync;
  }, []);

  const flashNotice = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(n => (n === msg ? '' : n)), 4500);
  };

  // ── Models Config ──
  const saveModelConfig = async (patch) => {
    setError('');
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/models/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setModelData(prev => (prev ? { ...prev, config: d.config } : prev));
      flashNotice('Model configuration updated.');
    } catch (err) {
      setError(err.message);
    }
  };

  // ── Memory CRUD ──
  const addMemory = async (e) => {
    e?.preventDefault();
    if (!memDraft.text.trim()) return;
    setError('');
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/memories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...memDraft, source: 'user_verified' })
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setMemDraft(p => ({ ...p, text: '' }));
      flashNotice(d.conflictWarning ? 'Memory saved (possible conflict flagged).' : (d.duplicateWarning ? 'Memory saved (duplicate warning).' : 'Verified memory saved.'));
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const deleteMemory = async (id) => {
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/memories/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setMemories(prev => prev.filter(m => m.id !== id));
      flashNotice('Memory deleted.');
    } catch (err) {
      setError(err.message);
    }
  };

  const verifyMemory = async (id) => {
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/memories/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ verified: true })
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      loadAll();
      flashNotice('Memory marked user-verified.');
    } catch (err) {
      setError(err.message);
    }
  };

  // ── Conversations CRUD ──
  const createConvo = async (e) => {
    e?.preventDefault();
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/conversations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: newConvoTitle.trim() || 'New Conversation' })
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setNewConvoTitle('');
      setActiveConvo(d.conversation);
      loadAll();
    } catch (err) {
      setError(err.message);
    }
  };

  const openConvo = async (id) => {
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/conversations/${encodeURIComponent(id)}`);
      const d = await r.json();
      if (r.ok && d.success) setActiveConvo(d.conversation);
    } catch (err) {
      setError(err.message);
    }
  };

  const deleteConvo = async (id) => {
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/conversations/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      if (activeConvo?.id === id) setActiveConvo(null);
      setConversations(prev => prev.filter(c => c.id !== id));
      flashNotice('Conversation deleted (persistent long-term memories preserved).');
    } catch (err) {
      setError(err.message);
    }
  };

  // ── Preferences ──
  const savePrefs = async (patch) => {
    setError('');
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/preferences`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch)
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setPrefs(d.preferences);
      flashNotice(d.warning || 'Preferences saved.');
    } catch (err) {
      setError(err.message);
    }
  };

  // ── Real Browser STT (Part 6 & 8) ──
  const startListening = () => {
    const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
    if (!SR) {
      setError('Speech recognition is not supported by this browser.');
      return;
    }
    try {
      const rec = new SR();
      rec.lang = prefs?.language || 'en-IN';
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (evt) => {
        const text = Array.from(evt.results).map(r => r[0]?.transcript || '').join(' ');
        setTranscript(text);
      };
      rec.onerror = (evt) => {
        setError(`Microphone / STT error: ${evt.error}`);
        setVoiceMode('IDLE');
      };
      rec.onend = () => setVoiceMode(m => (m === 'LISTENING' ? 'IDLE' : m));
      recognitionRef.current = rec;
      setVoiceMode('LISTENING');
      rec.start();
    } catch (err) {
      setError(err.message);
      setVoiceMode('IDLE');
    }
  };

  const stopListening = () => {
    try { recognitionRef.current?.stop(); } catch {}
    setVoiceMode('IDLE');
  };

  const cancelListening = () => {
    try { recognitionRef.current?.abort(); } catch {}
    setTranscript('');
    setVoiceMode('IDLE');
  };

  // ── Real Browser TTS (Part 7 & 8) ──
  const speakText = (text) => {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      setError('Speech synthesis is unavailable in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(String(text || ttsSample).slice(0, 1200));
    utt.rate = prefs?.voiceSpeed || 1.0;
    const match = voices.find(v => v.name === prefs?.voiceName);
    if (match) utt.voice = match;
    utt.onstart = () => setVoiceMode('SPEAKING');
    utt.onend = () => setVoiceMode('IDLE');
    utt.onerror = () => setVoiceMode('IDLE');
    window.speechSynthesis.speak(utt);
  };

  const pauseTts = () => { try { window.speechSynthesis?.pause(); } catch {} };
  const resumeTts = () => { try { window.speechSynthesis?.resume(); } catch {} };
  const stopTts = () => { try { window.speechSynthesis?.cancel(); } catch {} setVoiceMode('IDLE'); };

  // ── Multimodal Validation & Analysis (Part 10) ──
  const handleFileCheck = async (file) => {
    if (!file) return;
    setMmBusy(true);
    setError('');
    setMmResult(null);
    try {
      // Cap inline text preview at 64 KB to stay well under Express's 100 KB JSON limit
      // while still passing true file.size for full server-side size policy enforcement.
      const isTextLike = file.type.startsWith('text/') || /\.(md|txt|csv|json)$/i.test(file.name);
      const textContent = isTextLike ? (await file.slice(0, 65536).text()) : null;
      const r = await fetch(`${getApiBase()}/api/intelligence/multimodal/analyze`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          mimeType: file.type,
          sizeBytes: file.size,
          textContent,
          targetProvider: modelData?.config?.defaultProvider || 'gemini',
          targetModel: modelData?.config?.defaultModel || 'gemini-2.5-flash'
        })
      });
      const d = await r.json();
      setMmResult(d);
      if (!r.ok || !d.success) setError(d.error || `HTTP ${r.status}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setMmBusy(false);
    }
  };

  // ── Verified Research (Part 11) ──
  const handleResearch = async (e) => {
    e?.preventDefault();
    if (!researchQuery.trim()) return;
    setResearchBusy(true);
    setError('');
    setResearchResult(null);
    try {
      const r = await fetch(`${getApiBase()}/api/intelligence/research`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: researchQuery.trim() })
      });
      const d = await r.json();
      if (!r.ok || !d.success) throw new Error(d.error || `HTTP ${r.status}`);
      setResearchResult(d);
    } catch (err) {
      setError(err.message);
    } finally {
      setResearchBusy(false);
    }
  };

  if (!open) return null;

  const filteredMemories = memories.filter(m => !memQuery.trim() || m.text.toLowerCase().includes(memQuery.toLowerCase()) || m.category.toLowerCase().includes(memQuery.toLowerCase()));
  const filteredConvos = conversations.filter(c => !convoSearch.trim() || c.title.toLowerCase().includes(convoSearch.toLowerCase()));

  return (
    <div className="fixed inset-0 z-[10025] bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
      <div className="w-full max-w-4xl max-h-[90vh] rounded-2xl border border-violet-500/35 bg-[#0A0E17] text-slate-100 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-white/[0.08] bg-[#0F1020]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Brain size={18} className="text-violet-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-white">JASPER Intelligence Studio</h2>
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30">
                  {modelData?.config?.defaultProvider || 'gemini'} · {modelData?.config?.defaultModel || 'gemini-2.5-flash'}
                </span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">Models, fallback, memory, conversations, voice, multimodal &amp; verified research</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button onClick={loadAll} disabled={loading} className="p-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 cursor-pointer"><RefreshCw size={13} className={loading ? 'animate-spin' : ''} /></button>
            <button onClick={onClose} className="p-2 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] text-slate-300 hover:text-rose-200 cursor-pointer"><X size={14} /></button>
          </div>
        </div>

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
            { id: 'models', label: 'Models & Fallback' },
            { id: 'memory', label: `Memory (${memories.length})` },
            { id: 'conversations', label: `Conversations (${conversations.length})` },
            { id: 'voice', label: 'Voice & Prefs' },
            { id: 'multimodal', label: 'Multimodal' },
            { id: 'research', label: 'Research' }
          ].map(t => (
            <button key={t.id} onClick={() => setTab(t.id)} className={`px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer whitespace-nowrap shrink-0 ${tab === t.id ? 'bg-violet-500/20 text-violet-200 border-violet-400/40' : 'bg-white/[0.03] text-slate-400 border-white/[0.07] hover:text-white'}`}>
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3">
          {tab === 'models' && (
            !modelData ? <div className="text-center py-8 text-xs text-slate-500">Loading model registry...</div> : (
              <div className="space-y-3">
                <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Cpu size={14} className="text-violet-400" />
                    <span className="text-slate-300">Default Provider:</span>
                    <select value={modelData.config?.defaultProvider} onChange={e => saveModelConfig({ defaultProvider: e.target.value })} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1 text-[11px] text-white">
                      {(modelData.providers || []).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                  <span className="text-[10px] font-mono text-slate-400">
                    Offline LLM: {modelData.offline?.offlineLlmAvailable ? 'READY' : 'UNAVAILABLE'}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {(modelData.providers || []).map(p => (
                    <div key={p.id} className="rounded-xl border border-white/[0.08] bg-black/35 p-3 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-white">{p.name} <span className="text-[10px] font-mono text-slate-500">({p.kind})</span></span>
                        <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${PROVIDER_BADGE[p.status] || PROVIDER_BADGE.UNAVAILABLE}`}>{p.status}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        Calls: {p.metrics.calls} • Fail: {p.metrics.failed} • Tokens: {p.metrics.estimatedTokens} • Avg: {p.metrics.avgLatencyMs ?? '—'}ms
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {p.models.map(m => (
                          <span key={m.id} className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.04] border border-white/[0.08] text-slate-300">
                            {m.id} · {m.multimodal.join('/')}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          )}

          {tab === 'memory' && (
            <div className="space-y-3">
              <form onSubmit={addMemory} className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2">
                <div className="text-[10px] font-mono uppercase tracking-wider text-violet-300">Save Verified Memory (secrets &amp; &ldquo;don&rsquo;t remember&rdquo; blocked)</div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input value={memDraft.text} onChange={e => setMemDraft(p => ({ ...p, text: e.target.value }))} placeholder="Enter fact, preference, or project note..." className="flex-1 rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1.5 text-xs text-white" />
                  <select value={memDraft.scope} onChange={e => setMemDraft(p => ({ ...p, scope: e.target.value }))} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                    <option value="long_term">Long-Term</option>
                    <option value="short_term">Short-Term</option>
                    <option value="project">Project</option>
                  </select>
                  <button type="submit" className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer">Save</button>
                </div>
              </form>
              <div className="relative">
                <Search size={13} className="absolute left-2.5 top-2 text-slate-500" />
                <input value={memQuery} onChange={e => setMemQuery(e.target.value)} placeholder="Search memories..." className="w-full rounded-lg bg-black/40 border border-white/[0.08] pl-8 pr-3 py-1.5 text-xs text-white" />
              </div>
              {filteredMemories.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">No memories stored yet.</div>
              ) : filteredMemories.map(m => (
                <div key={m.id} className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono">
                    <div className="flex gap-1.5 flex-wrap">
                      <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">{m.scope}</span>
                      <span className={`px-1.5 py-0.5 rounded border ${m.verified ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'}`}>
                        {m.verified ? 'user_verified' : 'ai_inferred'}
                      </span>
                      <span className="text-slate-500">imp {m.importance} · conf {Math.round(m.confidence * 100)}%</span>
                    </div>
                    <div className="flex gap-1.5">
                      {!m.verified && <button onClick={() => verifyMemory(m.id)} className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-200 cursor-pointer"><ShieldCheck size={11} className="inline mr-0.5" />Verify</button>}
                      <button onClick={() => deleteMemory(m.id)} className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 cursor-pointer"><Trash2 size={11} /></button>
                    </div>
                  </div>
                  <div className="text-xs text-slate-200">{m.text}</div>
                </div>
              ))}
            </div>
          )}

          {tab === 'conversations' && (
            <div className="space-y-3">
              <form onSubmit={createConvo} className="flex gap-2">
                <input value={newConvoTitle} onChange={e => setNewConvoTitle(e.target.value)} placeholder="New conversation title..." className="flex-1 rounded-lg bg-black/50 border border-white/[0.1] px-2.5 py-1.5 text-xs text-white" />
                <button type="submit" className="px-3 py-1.5 rounded-lg bg-cyan-500/20 border border-cyan-500/40 text-cyan-200 text-xs font-medium cursor-pointer">Create</button>
              </form>
              <input value={convoSearch} onChange={e => setConvoSearch(e.target.value)} placeholder="Search conversation history..." className="w-full rounded-lg bg-black/40 border border-white/[0.08] px-3 py-1.5 text-xs text-white" />
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="space-y-1.5">
                  {filteredConvos.map(c => (
                    <div key={c.id} className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${activeConvo?.id === c.id ? 'border-cyan-400/40 bg-cyan-500/10' : 'border-white/[0.07] bg-black/35'}`}>
                      <button onClick={() => openConvo(c.id)} className="text-left min-w-0 flex-1 cursor-pointer">
                        <div className="text-xs font-medium text-white truncate">{c.title}</div>
                        <div className="text-[10px] font-mono text-slate-500">{c.messageCount} msgs · {new Date(c.updatedAt).toLocaleDateString()}</div>
                      </button>
                      <button onClick={() => deleteConvo(c.id)} className="p-1.5 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer" title="Delete conversation (preserves long-term memories)"><Trash2 size={12} /></button>
                    </div>
                  ))}
                  {filteredConvos.length === 0 && <div className="text-xs text-slate-500 py-4 text-center">No saved conversations.</div>}
                </div>
                <div className="rounded-xl border border-white/[0.07] bg-black/35 p-3 space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">{activeConvo ? activeConvo.title : 'Select a conversation'}</div>
                  {(activeConvo?.messages || []).map(m => (
                    <div key={m.id} className="text-xs text-slate-200"><strong className="text-cyan-300 uppercase text-[10px]">{m.role}:</strong> {m.content}</div>
                  ))}
                  {activeConvo && (activeConvo.messages || []).length === 0 && <div className="text-[11px] text-slate-500">No messages in this conversation yet.</div>}
                </div>
              </div>
            </div>
          )}

          {tab === 'voice' && (
            <div className="space-y-3">
              {/* Real Voice State Machine (Parts 6-9) */}
              <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-cyan-300">Voice Controls · State: {voiceMode}</span>
                  <div className="flex items-center gap-1.5">
                    <button onClick={voiceMode === 'LISTENING' ? stopListening : startListening} className={`px-2.5 py-1 rounded-lg text-xs font-medium border flex items-center gap-1 cursor-pointer ${voiceMode === 'LISTENING' ? 'bg-rose-500/25 border-rose-500/40 text-rose-200' : 'bg-cyan-500/20 border-cyan-500/40 text-cyan-200'}`}>
                      {voiceMode === 'LISTENING' ? <><MicOff size={12} /> Stop Mic</> : <><Mic size={12} /> Start STT</>}
                    </button>
                    {voiceMode === 'LISTENING' && (
                      <button onClick={cancelListening} className="px-2.5 py-1 rounded-lg text-xs bg-white/[0.06] border border-white/[0.1] text-slate-300 cursor-pointer">Cancel</button>
                    )}
                    <button onClick={stopTts} className="px-2.5 py-1 rounded-lg text-xs bg-white/[0.06] border border-white/[0.1] text-slate-200 cursor-pointer">Interrupt</button>
                  </div>
                </div>
                <textarea value={transcript} onChange={e => setTranscript(e.target.value)} rows={2} placeholder="Transcribed speech appears here (editable before sending)..." className="w-full rounded-lg bg-black/60 border border-white/[0.1] p-2 text-xs text-white" />
                {transcript.trim() && onSubmitPrompt && (
                  <button onClick={() => { onSubmitPrompt(transcript.trim()); setTranscript(''); onClose(); }} className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold cursor-pointer">Send Transcript to CORE</button>
                )}
                <div className="pt-2 border-t border-white/[0.07] space-y-2">
                  <div className="text-[10px] font-mono text-slate-400">Text-to-Speech Test (Browser Synthesis)</div>
                  <div className="flex flex-wrap gap-1.5 items-center">
                    <input value={ttsSample} onChange={e => setTtsSample(e.target.value)} className="flex-1 min-w-[160px] rounded-lg bg-black/60 border border-white/[0.1] px-2.5 py-1 text-xs text-white" />
                    <button onClick={() => speakText(ttsSample)} className="px-2.5 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/35 text-emerald-200 text-xs cursor-pointer"><Play size={12} className="inline" /> Play</button>
                    <button onClick={pauseTts} className="px-2 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-slate-200 text-xs cursor-pointer"><Pause size={12} /></button>
                    <button onClick={resumeTts} className="px-2 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-slate-200 text-xs cursor-pointer"><Volume2 size={12} /></button>
                    <button onClick={stopTts} className="px-2 py-1 rounded-lg bg-rose-500/20 border border-rose-500/35 text-rose-200 text-xs cursor-pointer"><Square size={12} /></button>
                  </div>
                </div>
              </div>

              {/* Personalization & Wake-Word Config */}
              {prefs && (
                <div className="rounded-xl border border-white/[0.08] bg-black/35 p-3 space-y-2.5 text-xs">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-violet-300">Personalization &amp; Wake-Word (cannot override security)</div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select value={prefs.responseLength} onChange={e => savePrefs({ responseLength: e.target.value })} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                      <option value="concise">Length: Concise</option>
                      <option value="balanced">Length: Balanced</option>
                      <option value="detailed">Length: Detailed</option>
                    </select>
                    <select value={prefs.communicationStyle} onChange={e => savePrefs({ communicationStyle: e.target.value })} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                      <option value="professional">Style: Professional</option>
                      <option value="technical">Style: Technical</option>
                      <option value="casual">Style: Casual</option>
                    </select>
                    <select value={prefs.voiceName} onChange={e => savePrefs({ voiceName: e.target.value })} className="rounded-lg bg-black/60 border border-white/[0.1] px-2 py-1.5 text-[11px] text-slate-200">
                      <option value="default">Voice: System Default</option>
                      {voices.slice(0, 15).map(v => <option key={v.name} value={v.name}>{v.name}</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-center text-[11px]">
                    <label className="text-slate-300">Speed: {prefs.voiceSpeed}x <input type="range" min="0.6" max="1.8" step="0.1" value={prefs.voiceSpeed} onChange={e => savePrefs({ voiceSpeed: Number(e.target.value) })} className="w-full" /></label>
                    <label className="text-slate-300">Wake word: <input value={prefs.wakeWord} onChange={e => savePrefs({ wakeWord: e.target.value })} className="w-24 rounded bg-black/60 border border-white/[0.1] px-1.5 py-0.5 text-white ml-1" /></label>
                    <label className="flex items-center gap-2 text-slate-300 cursor-pointer"><input type="checkbox" checked={Boolean(prefs.wakeWordEnabled)} onChange={e => savePrefs({ wakeWordEnabled: e.target.checked })} /> Enable keyword monitor</label>
                  </div>
                  <div className="text-[10px] font-mono text-amber-300/90">{voiceStatus?.wakeWord?.note}</div>
                </div>
              )}
            </div>
          )}

          {tab === 'multimodal' && (
            <div className="space-y-3">
              <label className="block rounded-2xl border-2 border-dashed border-white/[0.15] hover:border-violet-400/50 bg-black/30 p-6 text-center cursor-pointer transition-colors">
                <input type="file" className="hidden" onChange={e => handleFileCheck(e.target.files?.[0])} />
                <Upload size={22} className="mx-auto mb-2 text-violet-400" />
                <div className="text-xs font-medium text-white">{mmBusy ? 'Validating upload...' : 'Select Image, PDF, Text, Audio, or Video'}</div>
                <div className="text-[10px] text-slate-500 mt-1">Validates MIME, size limits, SHA-256 fingerprint &amp; active model capability. Files are never executed.</div>
              </label>
              {mmResult && (
                <div className="rounded-xl border border-white/[0.08] bg-black/40 p-3 space-y-1.5 text-[11px] font-mono">
                  <div className={mmResult.success ? 'text-emerald-300' : 'text-rose-300'}>{mmResult.success ? 'VALIDATED & COMPATIBLE' : `REJECTED: ${mmResult.error_code}`}</div>
                  {mmResult.metadata && (
                    <div className="text-slate-300">
                      {mmResult.metadata.filename} • {mmResult.metadata.modality} • {mmResult.metadata.sizeBytes} bytes • executed: {String(mmResult.metadata.executed)}
                    </div>
                  )}
                  {mmResult.note && <div className="text-slate-400">{mmResult.note}</div>}
                  {mmResult.extractedPreview && <pre className="mt-2 max-h-40 overflow-auto rounded bg-black/60 p-2 text-[10px] text-slate-200 whitespace-pre-wrap">{mmResult.extractedPreview}</pre>}
                </div>
              )}
            </div>
          )}

          {tab === 'research' && (
            <div className="space-y-3">
              <form onSubmit={handleResearch} className="flex gap-2">
                <input value={researchQuery} onChange={e => setResearchQuery(e.target.value)} placeholder="Enter topic for multi-source verified research..." className="flex-1 rounded-lg bg-black/50 border border-white/[0.1] px-3 py-1.5 text-xs text-white" />
                <button type="submit" disabled={researchBusy} className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
                  {researchBusy ? <Loader2 size={12} className="animate-spin" /> : <Globe size={12} />} Research
                </button>
              </form>
              {researchResult && (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-mono text-slate-400">
                    Sources: <span className="text-cyan-300">{researchResult.sourceCount}</span> • Distinct domains: {researchResult.distinctDomains} • Retrieved: {new Date(researchResult.retrievedAt).toLocaleTimeString()}
                  </div>
                  {(researchResult.uncertaintyNotes || []).map((u, i) => (
                    <div key={i} className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">{u}</div>
                  ))}
                  {(researchResult.sources || []).map((s, i) => (
                    <div key={i} className="rounded-xl border border-white/[0.08] bg-black/40 p-2.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        {/^https?:\/\//i.test(s.url || '') ? (
                          <a href={s.url} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-cyan-300 hover:underline truncate">{s.title}</a>
                        ) : (
                          <span className="text-xs font-medium text-slate-300 truncate">{s.title}</span>
                        )}
                        <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">{s.credibility?.label}</span>
                      </div>
                      <div className="text-[10px] text-slate-400">{s.snippet}</div>
                      <div className="text-[9px] font-mono text-slate-500 truncate">{s.sourceType} · {s.url}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
