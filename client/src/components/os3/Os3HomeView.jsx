import React, { useState, useRef, useEffect } from 'react';
import {
  Activity, ArrowRight, Bell, Box, Camera, CheckCircle2, Clock, Compass,
  Cpu, FileCode, HardDrive, Mic, Monitor, Paperclip, Palette, Radio,
  Send, Shield, Sparkles, Sun, Terminal, Wifi, X, Zap, Brain, AlertTriangle,
  Layers, ChevronRight
} from 'lucide-react';
import ArcReactor from '../ArcReactor';
import { AGENT_META } from './agentRegistry';

function formatUptime(sec) {
  if (!sec || sec < 60) return `${Math.max(0, Math.round(sec || 0))}s`;
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export default function Os3HomeView({
  osStatus,
  devices,
  activity,
  briefing,
  jasperState,
  onMicClick,
  onOpenVoiceRoom,
  onNavigate,
  onLaunchTool,
  onOrchestrate,
  isOrchestrating,
  chatFeed,
  pendingAttachments,
  onFilesSelected,
  onRemoveAttachment,
  reminders,
  activeEmergency,
  isCloudColdStarting,
  pendingApprovalCount,
  coreHealth,
  onOpenCorePanel,
  currentUser
}) {
  const [command, setCommand] = useState('');
  const [manualAgent, setManualAgent] = useState('auto'); // 'auto' | 'automation' | 'intelligence' | 'sentinel'
  const fileInputRef = useRef(null);
  const feedContainerRef = useRef(null);
  const feedEndRef = useRef(null);
  const isNearBottomRef = useRef(true);
  const forceScrollRef = useRef(false);

  const orderedChatFeed = React.useMemo(() => {
    return Array.isArray(chatFeed) ? [...chatFeed].reverse() : [];
  }, [chatFeed]);

  const handleFeedScroll = () => {
    const el = feedContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distanceFromBottom < 96;
  };

  useEffect(() => {
    if (forceScrollRef.current || isNearBottomRef.current) {
      feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      forceScrollRef.current = false;
    }
  }, [orderedChatFeed.length, isOrchestrating]);

  const handleSubmit = (e) => {
    e?.preventDefault();
    if (!command.trim() && (!pendingAttachments || pendingAttachments.length === 0)) return;
    const text = command.trim();
    setCommand('');
    forceScrollRef.current = true;
    onOrchestrate(text, manualAgent === 'auto' ? null : manualAgent, pendingAttachments);
  };

  const agentOrder = ['automation', 'intelligence', 'sentinel'];
  const quickActions = [
    { label: 'Code Studio', sub: 'Automation', icon: FileCode, color: 'text-sky-400', action: () => onLaunchTool('automation', 'codeStudio') },
    { label: 'Creative Studio', sub: 'Image & Video', icon: Palette, color: 'text-violet-400', action: () => onNavigate('creative') },
    { label: '3D Studio', sub: 'Hologram & Blender', icon: Box, color: 'text-cyan-400', action: () => onNavigate('studio3d') },
    { label: 'ARGOS ATLAS', sub: 'Satellite & OSINT', icon: Compass, color: 'text-emerald-400', action: () => onNavigate('atlas') },
    { label: 'Camera Intel', sub: 'Authorized Feeds', icon: Camera, color: 'text-teal-400', action: () => onLaunchTool('sentinel', 'cameras') },
    { label: 'Memory Center', sub: 'Shared Knowledge', icon: Brain, color: 'text-indigo-400', action: () => onNavigate('memory') },
    { label: 'File Explorer', sub: 'Workspace Disk', icon: HardDrive, color: 'text-slate-300', action: () => onNavigate('files') },
    { label: 'Voice Room', sub: 'Live Audio Chat', icon: Radio, color: 'text-cyan-300', action: () => onOpenVoiceRoom() }
  ];

  const samplePrompts = [
    'Check my laptop security and organise my downloads',
    'Create a futuristic 3D model of a security drone',
    'Open ARGOS ATLAS satellite view',
    'Give me my daily briefing'
  ];

  const ramPct = osStatus?.system?.ramUsedPct;
  const sandboxEnabled = osStatus?.sandbox?.enabled;

  return (
    <div className="space-y-5 pb-10">
      {/* Status Banner Alerts */}
      {(isCloudColdStarting || activeEmergency || pendingApprovalCount > 0) && (
        <div className="space-y-2">
          {isCloudColdStarting && (
            <div className="flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <Sparkles size={14} className="text-amber-400 animate-spin" />
              <span>Waking Render Cloud instance — telemetry and backend endpoints will sync automatically in a few seconds.</span>
            </div>
          )}
          {pendingApprovalCount > 0 && (
            <div className="flex items-center justify-between gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle size={14} className="text-amber-400" />
                <span>{pendingApprovalCount} operation(s) awaiting permission review.</span>
              </div>
              <button onClick={() => onNavigate('settings')} className="text-[11px] font-semibold underline cursor-pointer">Manage Policy</button>
            </div>
          )}
          {activeEmergency && (
            <div className="flex items-center gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-xs text-rose-200">
              <Bell size={14} className="text-rose-400 animate-pulse" />
              <span><strong>Emergency Alert:</strong> {activeEmergency.message || activeEmergency.title || 'Active high-priority notification.'}</span>
            </div>
          )}
        </div>
      )}

      {/* Hero: Central JASPER CORE Conversation Workspace (Header → Messages → Bottom Input) */}
      <section className="rounded-2xl border border-white/[0.08] bg-gradient-to-br from-[#0E131D]/95 via-[#0B0F18]/95 to-[#090C14]/95 p-4 sm:p-5 lg:p-6 shadow-[0_20px_50px_rgba(0,0,0,0.45)] relative overflow-hidden flex flex-col min-h-[min(70dvh,640px)] max-h-[calc(100dvh-7.5rem)] sm:min-h-[min(68vh,680px)] sm:max-h-[calc(100vh-8rem)]">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-cyan-500/[0.06] blur-3xl pointer-events-none" />
        <div className="absolute -bottom-28 -left-20 w-72 h-72 rounded-full bg-violet-500/[0.06] blur-3xl pointer-events-none" />

        {/* 1. Header Row (ArcReactor + Status + Live Audio Chat) */}
        <div className="relative shrink-0 flex items-center justify-between gap-3 sm:gap-4 pb-3 border-b border-white/[0.07]">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0">
            <div
              title="Click to activate voice directive"
              className="w-11 h-11 sm:w-12 sm:h-12 lg:w-14 lg:h-14 aspect-square rounded-full relative flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 transition-transform"
            >
              <ArcReactor state={jasperState} onClick={onMicClick} compact showLabel={false} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-400">JASPER CORE · OS 4.0</span>
                <span className="inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-300">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  {osStatus?.status || 'READY'}
                </span>
              </div>
              <h1 className="os4-title-lg lg:text-xl font-semibold text-white truncate mt-0.5">
                Welcome, {currentUser?.name || 'Operator'}. All three agents stand ready.
              </h1>
              <p className="text-[11px] text-slate-400 capitalize sm:hidden">State: {jasperState || 'idle'}</p>
            </div>
          </div>

          <button
            onClick={onOpenVoiceRoom}
            className="hidden sm:flex px-3 py-1.5 rounded-xl border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 text-cyan-300 text-xs font-medium items-center gap-1.5 cursor-pointer shrink-0"
          >
            <Radio size={13} /> Live Audio Chat
          </button>
        </div>

        {/* 2. Conversation History & AI Responses (Independently Scrollable Upper Region) */}
        <div
          ref={feedContainerRef}
          onScroll={handleFeedScroll}
          className="relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-4 pr-1 space-y-3"
          aria-label="Conversation history"
        >
          {orderedChatFeed.length === 0 && !isOrchestrating ? (
            <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-3 space-y-3">
              <div className="w-10 h-10 rounded-full bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-300">
                <Sparkles size={18} />
              </div>
              <div className="space-y-1 max-w-md">
                <p className="text-sm font-medium text-slate-200">Conversation ready</p>
                <p className="text-xs text-slate-400">
                  Ask a question, delegate a task, or choose a quick directive below. Responses will appear here above the input bar.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-1.5 pt-1 max-w-2xl">
                {samplePrompts.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      forceScrollRef.current = true;
                      onOrchestrate(p, null, []);
                    }}
                    className="text-[11px] px-2.5 py-1.5 rounded-full bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-slate-400 hover:text-slate-200 cursor-pointer transition-colors"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {orderedChatFeed.map((item) => (
                <div key={item.id} className="rounded-xl bg-black/40 border border-white/[0.07] p-3.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-200 font-medium break-words">You: {item.query}</span>
                    <div className="flex items-center flex-wrap gap-1.5 shrink-0">
                      {(item.involvedAgents || [item.primaryAgent || 'intelligence']).map(ag => {
                        const meta = AGENT_META[ag];
                        return meta ? (
                          <span key={ag} className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${meta.badgeClass}`}>
                            {meta.name}
                          </span>
                        ) : null;
                      })}
                      {item.isMultiAgent && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                          MULTI-AGENT
                        </span>
                      )}
                      {item.executionEnvironment && (
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                          item.executionEnvironment === 'LOCAL'
                            ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                            : item.executionEnvironment === 'HYBRID'
                            ? 'bg-violet-500/15 text-violet-300 border-violet-500/30'
                            : 'bg-sky-500/10 text-sky-300 border-sky-500/25'
                        }`}>
                          {item.executionEnvironment}
                        </span>
                      )}
                      {item.status && item.status !== 'COMPLETED' && (
                        <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${
                          item.status === 'FAILED' || item.status === 'CANCELLED' || item.status === 'UNAVAILABLE'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : item.status === 'WAITING_FOR_APPROVAL'
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                        }`}>
                          {item.status}{item.errorCode ? ` · ${item.errorCode}` : ''}
                        </span>
                      )}
                      {typeof item.durationMs === 'number' && item.status === 'COMPLETED' && (
                        <span className="text-[10px] font-mono text-slate-500" title="Execution duration">
                          {item.durationMs}ms
                        </span>
                      )}
                      {item.taskId && (
                        <span className="text-[10px] font-mono text-slate-500" title={item.taskId}>
                          {item.taskId.slice(-6)}
                        </span>
                      )}
                      {item.timestamp && (
                        <span className="text-[10px] font-mono text-slate-500">{item.timestamp}</span>
                      )}
                    </div>
                  </div>
                  <div className="text-xs text-slate-200 leading-relaxed whitespace-pre-wrap break-words">{item.response}</div>
                  {item.handoff?.tab && (
                    <button
                      onClick={() => item.handoff.subview ? onLaunchTool(item.handoff.tab, item.handoff.subview) : onNavigate(item.handoff.tab)}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-300 text-[11px] font-medium cursor-pointer"
                    >
                      {item.handoff.label || 'Open Target Workspace'} <ArrowRight size={12} />
                    </button>
                  )}
                </div>
              ))}
              {isOrchestrating && (
                <div className="rounded-xl bg-black/30 border border-cyan-500/25 px-3.5 py-2.5 text-xs text-cyan-300 flex items-center gap-2 font-mono">
                  <Sparkles size={13} className="animate-spin shrink-0" />
                  <span>Routing directive across JASPER agents...</span>
                </div>
              )}
            </>
          )}
          <div ref={feedEndRef} />
        </div>

        {/* 3. Bottom-Anchored User Input Container (Visually Distinct from Conversation Area) */}
        <div className="relative shrink-0 mt-auto pt-3 border-t border-white/[0.08]">
          <div className="rounded-2xl border border-white/[0.1] bg-[#06090F]/90 p-2.5 sm:p-3 shadow-[0_-8px_24px_rgba(0,0,0,0.35)] space-y-2.5">
            {/* Agent Routing Mode Selector */}
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 mr-1 shrink-0">Route:</span>
              {[
                { id: 'auto', label: 'Auto (CORE)' },
                { id: 'automation', label: 'Automation' },
                { id: 'intelligence', label: 'Intelligence' },
                { id: 'sentinel', label: 'Sentinel' },
                { id: 'argos_atlas', label: 'ARGOS' }
              ].map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setManualAgent(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-all whitespace-nowrap shrink-0 ${
                    manualAgent === opt.id
                      ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40'
                      : 'bg-white/[0.03] text-slate-400 border-white/[0.07] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Universal Command Bar */}
            <form onSubmit={handleSubmit} className="relative">
              <div className="flex items-center gap-1 sm:gap-2 rounded-2xl border border-white/[0.12] bg-black/60 px-2 sm:px-3 py-1.5 sm:py-2 focus-within:border-cyan-400/50 transition-colors">
                <input
                  type="file"
                  ref={fileInputRef}
                  multiple
                  className="hidden"
                  onChange={(e) => onFilesSelected?.(e.target.files)}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach file, image, or document"
                  className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer shrink-0 os4-touch-btn flex items-center justify-center"
                >
                  <Paperclip size={16} />
                </button>
                <input
                  value={command}
                  onChange={(e) => setCommand(e.target.value)}
                  placeholder={manualAgent === 'auto' ? 'Ask JASPER CORE anything...' : `Command ${manualAgent}...`}
                  className="flex-1 bg-transparent text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none min-w-0"
                />
                <button
                  type="button"
                  onClick={onMicClick}
                  title="Voice activation"
                  className={`p-2 rounded-xl cursor-pointer shrink-0 os4-touch-btn flex items-center justify-center transition-colors ${
                    jasperState === 'listening'
                      ? 'bg-rose-500/25 text-rose-300 border border-rose-500/40 animate-pulse'
                      : 'text-slate-400 hover:text-cyan-300 hover:bg-white/[0.06]'
                  }`}
                >
                  <Mic size={16} />
                </button>
                <button
                  type="submit"
                  className="px-3 sm:px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 min-h-[40px]"
                >
                  <Send size={13} /> <span className="hidden sm:inline">{isOrchestrating ? 'Send +' : 'Run'}</span>
                </button>
              </div>

              {pendingAttachments && pendingAttachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {pendingAttachments.map((att, idx) => (
                    <span key={idx} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/[0.06] border border-white/[0.1] text-[11px] text-slate-200">
                      {att.name || 'Attachment'}
                      <button type="button" onClick={() => onRemoveAttachment?.(idx)} className="text-slate-400 hover:text-rose-400 cursor-pointer">
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </form>

            {/* Quick Prompt Chips (shown when history exists so shortcuts stay handy) */}
            {orderedChatFeed.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {samplePrompts.map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      forceScrollRef.current = true;
                      onOrchestrate(p, null, []);
                    }}
                    className="text-[10px] sm:text-[11px] px-2.5 py-1 rounded-full bg-white/[0.03] hover:bg-white/[0.08] border border-white/[0.07] text-slate-400 hover:text-slate-200 cursor-pointer transition-colors whitespace-nowrap shrink-0"
                  >
                    {p}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Live Unified JASPER CORE Status Strip (real /api/core/health data) */}
      {coreHealth && (
        <section className="rounded-2xl border border-white/[0.08] bg-[#0B1019]/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center flex-wrap gap-2 text-[11px] font-mono">
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
              <Cpu size={12} /> CORE {coreHealth.status}
            </span>
            <span className={`px-2 py-0.5 rounded-full border ${
              coreHealth.runtimeMode === 'LOCAL'
                ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                : 'bg-sky-500/10 text-sky-300 border-sky-500/30'
            }`}>
              {coreHealth.runtimeMode}
            </span>
            <div className="flex items-center flex-wrap gap-2 text-[10px] text-slate-300">
              {(coreHealth.agents || []).filter(a => a.id !== 'core').map(a => (
                <span key={a.id} className="inline-flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${a.status === 'online' ? 'bg-emerald-400' : 'bg-amber-400'}`} />
                  {a.name.split(' ')[0]}
                </span>
              ))}
            </div>
            <span className="text-slate-400">
              Tasks: {coreHealth.totalTasks ?? 0} · Approvals: {coreHealth.pendingApprovals ?? 0}
            </span>
          </div>
          {onOpenCorePanel && (
            <button
              type="button"
              onClick={onOpenCorePanel}
              className="px-3 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-[11px] font-medium cursor-pointer"
            >
              Open CORE Panel
            </button>
          )}
        </section>
      )}

      {/* Three Specialised Agent Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {agentOrder.map(id => {
          const meta = AGENT_META[id];
          const Icon = meta.icon;
          const info = osStatus?.agents?.[id] || {};
          const online = info.status !== 'paused';
          return (
            <button
              key={id}
              onClick={() => onNavigate(id)}
              className={`text-left rounded-2xl border ${meta.borderClass} bg-[#0D1119]/90 hover:bg-[#121826] p-4 transition-all cursor-pointer group flex flex-col justify-between gap-3`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className={`p-2 rounded-xl border ${meta.bgClass} ${meta.borderClass} ${meta.accentClass}`}>
                    <Icon size={18} />
                  </div>
                  <span className={`inline-flex items-center gap-1.5 text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${
                    online ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25' : 'bg-slate-700/30 text-slate-400 border-white/10'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full ${online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
                    {online ? 'Online' : 'Paused'}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-white mt-3 flex items-center justify-between">
                  {meta.fullTitle}
                  <ChevronRight size={14} className="text-slate-500 group-hover:text-white group-hover:translate-x-0.5 transition-all" />
                </h3>
                <p className="text-[11px] text-slate-400 mt-1">{meta.tagline}</p>
              </div>
              <div className="flex items-center justify-between pt-2.5 border-t border-white/[0.06] text-[10px] font-mono text-slate-400">
                <span>
                  {id === 'automation' && `${info.deviceCount ?? devices.length} devices · Sandbox ${info.sandboxEnabled ? 'ON' : 'OFF'}`}
                  {id === 'intelligence' && `${info.memoryCount ?? 0} memories · ${info.providerReady ? 'Cloud Key' : 'Client/Local'}`}
                  {id === 'sentinel' && `Posture: ${info.posture || 'NOMINAL'} · ${info.cameraCount ?? 1} cam(s)`}
                </span>
                <span className={meta.accentClass}>{info.recentTasks ?? 0} tasks</span>
              </div>
            </button>
          );
        })}
      </section>

      {/* Telemetry + Briefing + Quick Actions Grid */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* System Health & Connected Devices */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <Cpu size={14} className="text-cyan-400" /> System Health & Devices
            </h3>
            <span className="text-[10px] font-mono text-slate-500">{osStatus?.environment || 'live'}</span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-slate-500 font-mono">RAM Usage</div>
              <div className="text-base font-semibold text-white mt-0.5">{ramPct !== undefined ? `${ramPct}%` : '—'}</div>
              <div className="w-full h-1 rounded-full bg-white/[0.07] mt-1.5 overflow-hidden">
                <div className={`h-full rounded-full ${ramPct > 85 ? 'bg-rose-500' : 'bg-cyan-400'}`} style={{ width: `${Math.min(100, ramPct || 0)}%` }} />
              </div>
            </div>
            <div className="rounded-xl bg-black/40 border border-white/[0.06] p-2.5">
              <div className="text-[10px] text-slate-500 font-mono">Host Uptime</div>
              <div className="text-base font-semibold text-white mt-0.5">{osStatus?.system?.uptimeSec ? formatUptime(osStatus.system.uptimeSec) : '—'}</div>
              <div className="text-[10px] text-slate-400 mt-1">{osStatus?.system?.cpuCores ? `${osStatus.system.cpuCores} CPU cores` : 'Syncing...'}</div>
            </div>
          </div>

          <div className="space-y-1.5">
            {devices.slice(0, 3).map(d => (
              <div key={d.id || d.device_id} className="flex items-center justify-between px-2.5 py-1.5 rounded-lg bg-white/[0.025] border border-white/[0.05] text-[11px]">
                <span className="flex items-center gap-2 text-slate-200 truncate">
                  <Monitor size={12} className="text-sky-400 shrink-0" />
                  <span className="truncate">{d.name}</span>
                </span>
                <span className={`shrink-0 text-[10px] font-mono ${d.status === 'online' ? 'text-emerald-400' : 'text-amber-400'}`}>
                  {d.status}
                </span>
              </div>
            ))}
          </div>

          <div className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-[10px] font-mono ${
            sandboxEnabled ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300' : 'bg-amber-500/10 border-amber-500/25 text-amber-300'
          }`}>
            <span>Code Execution Sandbox</span>
            <span>{sandboxEnabled ? 'RUNNER CONNECTED' : 'DISABLED (FAIL-CLOSED)'}</span>
          </div>
        </div>

        {/* Daily Briefing & Notifications */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 flex flex-col justify-between gap-3">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                <Sun size={14} className="text-amber-400" /> Daily Briefing
              </h3>
              <button onClick={() => onLaunchTool('intelligence', 'morningBriefing')} className="text-[11px] text-cyan-400 hover:text-cyan-300 cursor-pointer">
                Full Brief →
              </button>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              {briefing || `Autonomy policy is set to Level ${osStatus?.permissions?.maxAutoExecuteLevel ?? 1} (Read-Only auto-execute). ${osStatus?.integrationsSummary?.configured ?? 0} integrations configured and ready.`}
            </p>

            <div className="pt-2 border-t border-white/[0.06] space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Reminders & Notifications</div>
              {reminders && reminders.length > 0 ? (
                reminders.slice(0, 3).map((r, i) => (
                  <div key={r.id || i} className="flex items-center gap-2 text-[11px] text-slate-200 bg-white/[0.03] px-2.5 py-1.5 rounded-lg">
                    <Clock size={12} className="text-amber-400 shrink-0" />
                    <span className="truncate">{r.task || r.text || 'Scheduled reminder'}</span>
                  </div>
                ))
              ) : (
                <div className="text-[11px] text-slate-500">No pending reminders scheduled.</div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 pt-2 border-t border-white/[0.06]">
            <span>Integrations Configured</span>
            <span className="text-emerald-300">{osStatus?.integrationsSummary?.configured ?? 0} / {osStatus?.counts?.integrationsTotal ?? 15}</span>
          </div>
        </div>

        {/* Recent Agent Activity Monitor */}
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
              <Activity size={14} className="text-emerald-400" /> Agent Activity Monitor
            </h3>
            <span className="text-[10px] font-mono text-slate-500">{activity.length} events</span>
          </div>

          <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
            {activity.length === 0 ? (
              <div className="text-xs text-slate-500 py-6 text-center">
                No agent activity logged yet. Issue a directive above to see live orchestration telemetry.
              </div>
            ) : (
              activity.slice(0, 6).map((act) => {
                const meta = AGENT_META[act.primaryAgent] || AGENT_META.intelligence;
                return (
                  <div key={act.id} className="rounded-lg bg-black/40 border border-white/[0.06] px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                      <span className={meta.accentClass}>[{meta.name.toUpperCase()}]</span>
                      <span className="text-slate-500">{new Date(act.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div className="text-[11px] text-slate-200 truncate">{act.message || act.summary}</div>
                    <div className="text-[10px] text-slate-500 truncate">{act.status} · L{act.highestLevel || 1}</div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Quick Actions Launcher Grid */}
      <section className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-2">
          <Layers size={14} className="text-cyan-400" /> Quick Actions & Studios
        </h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-2 sm:gap-2.5">
          {quickActions.map((qa) => {
            const Icon = qa.icon;
            return (
              <button
                key={qa.label}
                onClick={qa.action}
                className="rounded-xl border border-white/[0.07] bg-white/[0.025] hover:bg-white/[0.07] hover:border-white/[0.16] p-3 text-left transition-all cursor-pointer group flex flex-col gap-2"
              >
                <Icon size={18} className={`${qa.color} group-hover:scale-110 transition-transform`} />
                <div>
                  <div className="text-xs font-medium text-white leading-tight">{qa.label}</div>
                  <div className="text-[10px] text-slate-500 leading-tight mt-0.5">{qa.sub}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
