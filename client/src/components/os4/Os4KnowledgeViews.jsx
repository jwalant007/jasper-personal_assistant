import React, { useState, useEffect, useRef, Suspense } from 'react';
import * as THREE from 'three';
import {
  Brain, Database, Download, FileText, Plus, RefreshCw, Search, Trash2,
  Volume2, Sparkles, AlertTriangle
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';
import { SHARED_SYSTEM_COMPONENTS } from '../os3/agentRegistry';

const { MemoryDashboardWidget } = SHARED_SYSTEM_COMPONENTS;

const api = (path, opts = {}) =>
  fetch(`${getApiBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...opts
  }).then(async (r) => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  });

// ── Feature 2: Memory 2.0 (Plus Legacy Vector Store Tab) ─────────────────────
export function Os4Memory2View({ onClose }) {
  const [tab, setTab] = useState('v2'); // 'v2' | 'legacy'
  const [memories, setMemories] = useState([]);
  const [stats, setStats] = useState({});
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState('');
  const [newText, setNewText] = useState('');
  const [newScope, setNewScope] = useState('long_term');
  const [newCategory, setNewCategory] = useState('preference');
  const [newImportance, setNewImportance] = useState(6);
  const [approved, setApproved] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    try {
      const qs = new URLSearchParams();
      if (query) qs.set('q', query);
      if (scope) qs.set('scope', scope);
      const data = await api(`/api/os4/memory?${qs.toString()}`);
      setMemories(data.memories || []);
      setStats(data.stats || {});
    } catch (e) { setError(e.message); }
  };

  useEffect(() => { load(); }, [scope]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!newText.trim()) return;
    setError(''); setNotice('');
    try {
      const res = await api('/api/os4/memory', {
        method: 'POST',
        body: JSON.stringify({
          text: newText.trim(),
          scope: newScope,
          category: newCategory,
          importance: Number(newImportance),
          userApproved: approved
        })
      });
      setNewText('');
      if (res.duplicateWarning) setNotice('Saved — similar duplicate memory detected.');
      else if (res.conflictWarning) setNotice('Saved — possible conflict with an existing memory flagged.');
      else setNotice('Memory saved to Memory 2.0.');
      load();
    } catch (e2) { setError(e2.message); }
  };

  const handleExport = async () => {
    try {
      const data = await api('/api/os4/memory/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jasper_memory_v2_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) { setError(e.message); }
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-500/25 bg-[#0D1119]/95 p-4">
        <div>
          <h1 className="text-base font-semibold text-white flex items-center gap-2"><Brain size={18} className="text-violet-400" /> JASPER Memory 2.0</h1>
          <p className="text-[11px] text-slate-400">Scoped memory, importance scoring, duplicate/conflict detection & existing vector RAG store</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => setTab('v2')} className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${tab === 'v2' ? 'bg-violet-500/20 text-violet-200 border-violet-400/40' : 'text-slate-400 border-white/10'}`}>Memory 2.0 ({stats.total || 0})</button>
          <button onClick={() => setTab('legacy')} className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${tab === 'legacy' ? 'bg-violet-500/20 text-violet-200 border-violet-400/40' : 'text-slate-400 border-white/10'}`}>Semantic Vector Store</button>
          <button onClick={handleExport} className="px-3 py-1.5 rounded-lg text-xs bg-white/[0.05] border border-white/10 text-slate-200 flex items-center gap-1 cursor-pointer"><Download size={12} /> Export JSON</button>
        </div>
      </div>

      {tab === 'legacy' ? (
        <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400 font-mono">Loading Vector Store...</div>}>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-3">
            <MemoryDashboardWidget onClose={onClose} />
          </div>
        </Suspense>
      ) : (
        <div className="space-y-4">
          {notice && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">{notice}</div>}
          {error && <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">{error}</div>}

          <form onSubmit={handleAdd} className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <select value={newScope} onChange={(e) => setNewScope(e.target.value)} className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white">
                <option value="short_term">Short-Term</option>
                <option value="long_term">Long-Term</option>
                <option value="project">Project</option>
                <option value="agent_working">Agent Working</option>
              </select>
              <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)} className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white">
                <option value="preference">Preference</option>
                <option value="goal">Goal</option>
                <option value="project">Project</option>
                <option value="task">Task</option>
                <option value="workflow">Workflow</option>
                <option value="device">Device</option>
                <option value="document">Document</option>
                <option value="personal_approved">Personal (Consent Required)</option>
              </select>
              <input type="number" min="1" max="10" value={newImportance} onChange={(e) => setNewImportance(e.target.value)} className="px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white" title="Importance (1-10)" />
            </div>
            {newCategory === 'personal_approved' && (
              <label className="flex items-center gap-2 text-[11px] text-amber-200 cursor-pointer">
                <input type="checkbox" checked={approved} onChange={(e) => setApproved(e.target.checked)} className="accent-amber-400" />
                I explicitly approve saving this personal information into long-term memory.
              </label>
            )}
            <div className="flex gap-2">
              <input required value={newText} onChange={(e) => setNewText(e.target.value)} placeholder="Add structured memory entry..." className="flex-1 px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-violet-400" />
              <button type="submit" className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"><Plus size={13} /> Save</button>
            </div>
          </form>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2">
            <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search Memory 2.0..." className="w-full sm:flex-1 px-3 py-2 rounded-xl bg-[#0D1119] border border-white/10 text-xs text-white" />
            <select value={scope} onChange={(e) => setScope(e.target.value)} className="px-3 py-2 rounded-xl bg-[#0D1119] border border-white/10 text-xs text-white">
              <option value="">All Scopes</option>
              <option value="short_term">Short-Term</option>
              <option value="long_term">Long-Term</option>
              <option value="project">Project</option>
              <option value="agent_working">Agent Working</option>
            </select>
            <button onClick={load} className="px-3 py-2 rounded-xl bg-white/[0.06] border border-white/10 text-xs text-white cursor-pointer">Search</button>
          </div>

          <div className="space-y-2">
            {memories.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 rounded-2xl border border-white/[0.06] bg-[#0D1119]/70">No Memory 2.0 entries match.</div>
            ) : (
              memories.map(m => (
                <div key={m.id} className="rounded-xl border border-white/[0.07] bg-[#0D1119]/90 p-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono mb-1">
                      <span className="px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">{m.scope}</span>
                      <span className="px-1.5 py-0.5 rounded bg-white/[0.06] text-slate-300 border border-white/10">{m.category}</span>
                      <span className="text-cyan-400">★ {m.importance}/10</span>
                      {m.duplicateOf && <span className="text-amber-400">DUP</span>}
                      {m.possibleConflictWith && <span className="text-rose-400">CONFLICT</span>}
                    </div>
                    <div className="text-xs text-slate-100">{m.text}</div>
                  </div>
                  <button onClick={async () => { await api(`/api/os4/memory/${m.id}`, { method: 'DELETE' }); load(); }} className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer shrink-0"><Trash2 size={13} /></button>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Feature 8: Personal Knowledge Vault ──────────────────────────────────────
export function Os4KnowledgeVaultView() {
  const [vault, setVault] = useState({ results: [], totalIndexed: 0, duplicates: 0, graph: { nodes: [] } });
  const [query, setQuery] = useState('');
  const [topic, setTopic] = useState('all');
  const [indexing, setIndexing] = useState(false);

  const load = async (q = query, t = topic) => {
    try {
      const data = await api(`/api/os4/vault?q=${encodeURIComponent(q)}&topic=${encodeURIComponent(t)}`);
      setVault(data);
    } catch {}
  };

  useEffect(() => { load('', 'all'); }, []);

  const handleReindex = async () => {
    setIndexing(true);
    try {
      await api('/api/os4/vault/reindex', { method: 'POST' });
      await load(query, topic);
    } finally { setIndexing(false); }
  };

  const topics = ['all', ...(vault.graph?.nodes?.filter(n => n.type === 'topic').map(n => n.label) || [])];

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Knowledge Graph</div>
          <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Database size={18} className="text-cyan-400" /> Personal Knowledge Vault</h1>
          <p className="text-xs text-slate-400">{vault.totalIndexed} indexed workspace documents · {vault.duplicates} duplicate(s) detected (secrets strictly excluded)</p>
        </div>
        <button onClick={handleReindex} disabled={indexing} className="px-3 py-1.5 rounded-xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50">
          <RefreshCw size={13} className={indexing ? 'animate-spin' : ''} /> Re-index Vault
        </button>
      </div>

      {vault.ocrNote && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/25 bg-amber-500/10 px-4 py-2 text-[11px] text-amber-200">
          <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-400" /> <span>{vault.ocrNote}</span>
        </div>
      )}

      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        <div className="relative w-full sm:flex-1">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load()} placeholder="Search documents, architecture, code..." className="w-full pl-9 pr-3 py-2 rounded-xl bg-[#0D1119] border border-white/10 text-xs text-white" />
        </div>
        <select value={topic} onChange={(e) => { setTopic(e.target.value); load(query, e.target.value); }} className="px-3 py-2 rounded-xl bg-[#0D1119] border border-white/10 text-xs text-white">
          {topics.map(t => <option key={t} value={t}>{t === 'all' ? 'All Topics' : t}</option>)}
        </select>
        <button onClick={() => load()} className="px-4 py-2 rounded-xl bg-cyan-500 text-[#05080F] text-xs font-semibold cursor-pointer">Search</button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {(vault.results || []).map(doc => (
          <div key={doc.id} className="rounded-xl border border-white/[0.08] bg-[#0D1119]/90 p-3.5 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={14} className="text-cyan-400 shrink-0" />
                <span className="text-xs font-semibold text-white truncate">{doc.name}</span>
              </div>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-300 shrink-0">{doc.topic}</span>
            </div>
            <div className="text-[10px] font-mono text-slate-500 truncate">{doc.path}</div>
            <p className="text-[11px] text-slate-400 line-clamp-2">{doc.snippet}</p>
            {doc.duplicateOf && <div className="text-[10px] text-amber-400">Duplicate content of {doc.duplicateOf}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Feature 15: Personalized 3D AI Avatar (Real Three.js WebGL Engine) ───────
export function Os4AvatarView({ jasperState = 'idle', onSpeakBriefing }) {
  const mountRef = useRef(null);
  const [primaryColor, setPrimaryColor] = useState('#38BDF8');
  const [mood, setMood] = useState('idle'); // 'idle' | 'listening' | 'speaking' | 'processing'
  const [sampleText, setSampleText] = useState('Greetings. J.A.S.P.E.R. OS 4.0 avatar interface is online and synchronized.');
  const stateRef = useRef({ mood: 'idle', color: '#38BDF8' });

  const effectiveMood = jasperState && jasperState !== 'idle' ? jasperState : mood;

  useEffect(() => {
    stateRef.current = { mood: effectiveMood, color: primaryColor };
  }, [effectiveMood, primaryColor]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    const width = el.clientWidth || 480;
    const height = el.clientHeight || 360;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 0.2, 4.6);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.innerHTML = '';
    el.appendChild(renderer.domElement);

    const amb = new THREE.AmbientLight(0xffffff, 0.8);
    scene.add(amb);
    const key = new THREE.DirectionalLight(0xffffff, 1.5);
    key.position.set(2, 3, 4);
    scene.add(key);

    const group = new THREE.Group();
    scene.add(group);

    // Core head sphere (sleek frosted obsidian glass aesthetic)
    const headGeo = new THREE.SphereGeometry(0.95, 48, 48);
    const headMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, metalness: 0.75, roughness: 0.25 });
    const head = new THREE.Mesh(headGeo, headMat);
    group.add(head);

    // Outer orbital halo ring
    const ringGeo = new THREE.TorusGeometry(1.38, 0.025, 16, 100);
    const ringMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(primaryColor), emissive: new THREE.Color(primaryColor), emissiveIntensity: 0.6 });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = Math.PI * 0.42;
    group.add(ring);

    const ring2 = new THREE.Mesh(new THREE.TorusGeometry(1.62, 0.014, 12, 100), ringMat.clone());
    ring2.rotation.y = Math.PI * 0.35;
    group.add(ring2);

    // Eyes
    const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(primaryColor) });
    const eyeGeo = new THREE.SphereGeometry(0.11, 20, 20);
    const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    leftEye.position.set(-0.32, 0.16, 0.86);
    const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    rightEye.position.set(0.32, 0.16, 0.86);
    group.add(leftEye, rightEye);

    // Lip-sync mouth bar
    const mouthGeo = new THREE.BoxGeometry(0.46, 0.06, 0.08);
    const mouth = new THREE.Mesh(mouthGeo, eyeMat);
    mouth.position.set(0, -0.28, 0.86);
    group.add(mouth);

    let rafId;
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          const nw = el.clientWidth || 320;
          const nh = el.clientHeight || 280;
          camera.aspect = nw / nh;
          camera.updateProjectionMatrix();
          renderer.setSize(nw, nh);
        })
      : null;
    if (resizeObserver) resizeObserver.observe(el);

    const startTime = performance.now();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const t = (performance.now() - startTime) * 0.001;
      const cur = stateRef.current;
      const col = new THREE.Color(cur.mood === 'listening' ? '#10B981' : cur.mood === 'processing' ? '#F59E0B' : cur.color);
      ring.material.color.copy(col);
      ring.material.emissive.copy(col);
      ring2.material.color.copy(col);
      ring2.material.emissive.copy(col);
      eyeMat.color.copy(col);

      group.position.y = Math.sin(t * 1.4) * 0.09;
      group.rotation.y = Math.sin(t * 0.5) * 0.18;
      ring.rotation.z = t * (cur.mood === 'processing' ? 1.8 : 0.4);
      ring2.rotation.x = t * 0.35;

      // Natural blinking
      const blink = Math.sin(t * 1.1) > 0.985 ? 0.12 : 1;
      leftEye.scale.y = blink;
      rightEye.scale.y = blink;

      // Lip sync modulation
      if (cur.mood === 'speaking') {
        mouth.scale.y = 1 + Math.abs(Math.sin(t * 15)) * 3.8;
        mouth.scale.x = 0.85 + Math.abs(Math.cos(t * 9)) * 0.35;
      } else if (cur.mood === 'listening') {
        mouth.scale.y = 1.6;
        mouth.scale.x = 0.65;
      } else {
        mouth.scale.y = 1;
        mouth.scale.x = 1;
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      if (resizeObserver) resizeObserver.disconnect();
      renderer.dispose();
    };
  }, []);

  const handleSpeakTest = () => {
    setMood('speaking');
    if (onSpeakBriefing) onSpeakBriefing(sampleText);
    else if (typeof window !== 'undefined' && window.speechSynthesis) {
      const u = new SpeechSynthesisUtterance(sampleText);
      u.onend = () => setMood('idle');
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
    }
    setTimeout(() => setMood('idle'), 4500);
  };

  return (
    <div className="space-y-4 pb-10">
      <div className="rounded-2xl border border-cyan-500/25 bg-[#0D1119]/95 p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">OS 4.0 · Three.js Interactive Avatar</div>
          <h1 className="text-lg font-semibold text-white mt-0.5 flex items-center gap-2"><Sparkles size={18} className="text-cyan-400" /> J.A.S.P.E.R. 3D Avatar</h1>
          <p className="text-xs text-slate-400">Real WebGL 3D avatar with eye blinks, orbital rings, expressions & voice lip-sync (optional — never required for chat)</p>
        </div>
        <span className="text-[10px] font-mono uppercase px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">State: {effectiveMood}</span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl border border-white/[0.08] bg-gradient-to-b from-[#0C1220] to-[#070A10] h-[clamp(260px,50dvh,460px)] w-full overflow-hidden" ref={mountRef} />
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-4">
          <div className="space-y-2">
            <label className="text-[11px] font-mono uppercase text-slate-400">Expression State</label>
            <div className="grid grid-cols-2 gap-1.5">
              {['idle', 'listening', 'speaking', 'processing'].map(m => (
                <button key={m} onClick={() => setMood(m)} className={`py-2 rounded-lg text-xs border capitalize cursor-pointer ${effectiveMood === m ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-black/40 text-slate-400 border-white/10'}`}>{m}</button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[11px] font-mono uppercase text-slate-400">Accent Palette</label>
            <div className="flex gap-2">
              {['#38BDF8', '#9D8CFF', '#10B981', '#F59E0B', '#F43F5E'].map(c => (
                <button key={c} onClick={() => setPrimaryColor(c)} style={{ backgroundColor: c }} className={`w-7 h-7 rounded-full cursor-pointer border-2 ${primaryColor === c ? 'border-white scale-110' : 'border-transparent'}`} />
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-[11px] font-mono uppercase text-slate-400">Voice Lip-Sync Test</label>
            <textarea value={sampleText} onChange={(e) => setSampleText(e.target.value)} rows={3} className="w-full px-3 py-2 rounded-xl bg-black/50 border border-white/10 text-xs text-white focus:outline-none focus:border-cyan-400" />
            <button onClick={handleSpeakTest} className="w-full py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer">
              <Volume2 size={14} /> Speak with Lip-Sync
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
