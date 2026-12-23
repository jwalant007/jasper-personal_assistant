import React, { useState, useMemo, Suspense } from 'react';
import {
  Activity, ArrowLeft, Lock, Mic, Search, Send, ShieldAlert,
  Sparkles, CheckCircle2, Clock, ChevronRight
} from 'lucide-react';
import { AGENT_META, getToolsByAgent, getToolById } from './agentRegistry';

export default function Os3AgentWorkspace({
  agentId,
  activeToolId,
  onSelectTool,
  onClearTool,
  activity,
  osStatus,
  onOrchestrate,
  isOrchestrating,
  chatFeed,
  onMicClick,
  onLockSystem,
  hasFaceProfile,
  onTriggerFaceEnroll,
  onSpeakBriefing,
  onNavigate
}) {
  const meta = AGENT_META[agentId] || AGENT_META.intelligence;
  const Icon = meta.icon;
  const tools = useMemo(() => getToolsByAgent(agentId), [agentId]);
  const [search, setSearch] = useState('');
  const [agentPrompt, setAgentPrompt] = useState('');
  const [subTab, setSubTab] = useState('tools'); // 'tools' | 'chat' | 'history' | 'permissions'

  const activeTool = activeToolId ? getToolById(activeToolId) : null;
  const ActiveComponent = activeTool?.component || null;

  const groupedTools = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tools.filter(t =>
      !q ||
      t.title.toLowerCase().includes(q) ||
      t.desc.toLowerCase().includes(q) ||
      t.group.toLowerCase().includes(q)
    );
    const groups = {};
    filtered.forEach(t => {
      if (!groups[t.group]) groups[t.group] = [];
      groups[t.group].push(t);
    });
    return groups;
  }, [tools, search]);

  const agentActivity = useMemo(() => {
    return (activity || []).filter(a => a.primaryAgent === agentId || (Array.isArray(a.involvedAgents) && a.involvedAgents.includes(agentId)));
  }, [activity, agentId]);

  const agentChats = useMemo(() => {
    return (chatFeed || []).filter(c => c.primaryAgent === agentId || (Array.isArray(c.involvedAgents) && c.involvedAgents.includes(agentId)));
  }, [chatFeed, agentId]);

  const handleAgentSubmit = (e) => {
    e.preventDefault();
    if (!agentPrompt.trim()) return;
    const text = agentPrompt.trim();
    setAgentPrompt('');
    onOrchestrate(text, agentId, []);
    setSubTab('chat');
  };

  // If a specific migrated widget/app is active, mount it cleanly inside the Agent Workspace!
  if (activeTool && ActiveComponent) {
    return (
      <div className="space-y-4 pb-10">
        <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border ${meta.borderClass} bg-[#0D1119]/95 px-4 py-3`}>
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={onClearTool}
              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
            >
              <ArrowLeft size={13} /> {meta.name}
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-white truncate">{activeTool.title}</h2>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.1] text-slate-300">{activeTool.level}</span>
              </div>
              <p className="text-[11px] text-slate-400 truncate">{activeTool.desc}</p>
            </div>
          </div>
          <span className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${meta.badgeClass}`}>
            {meta.fullTitle}
          </span>
        </div>

        {activeTool.notice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
            <ShieldAlert size={15} className="shrink-0 mt-0.5 text-amber-400" />
            <span>{activeTool.notice}</span>
          </div>
        )}

        <Suspense fallback={
          <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119] p-12 text-center text-xs text-slate-400 font-mono">
            Loading {activeTool.title}...
          </div>
        }>
          <div className="rounded-2xl border border-white/[0.08] bg-[#0A0E16]/80 p-2 sm:p-3 md:p-4 overflow-x-auto min-h-[55dvh] lg:min-h-[520px]">
            <ActiveComponent
              onClose={onClearTool}
              onLockSystem={onLockSystem}
              hasFaceProfile={hasFaceProfile}
              onTriggerFaceEnroll={onTriggerFaceEnroll}
              onSpeakBriefing={onSpeakBriefing}
            />
          </div>
        </Suspense>
      </div>
    );
  }

  const agentInfo = osStatus?.agents?.[agentId] || {};

  return (
    <div className="space-y-5 pb-10">
      {/* Agent Hero Header */}
      <div className={`rounded-2xl border ${meta.borderClass} bg-gradient-to-br from-[#0E131D] to-[#0A0E16] p-5`}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className={`p-3 rounded-2xl border ${meta.bgClass} ${meta.borderClass} ${meta.accentClass}`}>
              <Icon size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className={`text-[10px] font-mono uppercase tracking-[0.2em] ${meta.accentClass}`}>
                  Specialized Agent Workspace
                </span>
                <span className={`inline-flex items-center gap-1 text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                  agentInfo.status === 'paused' ? 'bg-slate-700/30 text-slate-400 border-white/10' : 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${agentInfo.status === 'paused' ? 'bg-slate-500' : 'bg-emerald-400 animate-pulse'}`} />
                  {agentInfo.status === 'paused' ? 'PAUSED' : 'ONLINE'}
                </span>
              </div>
              <h1 className="text-xl font-semibold text-white mt-1">{meta.fullTitle}</h1>
              <p className="text-xs text-slate-400 mt-0.5">{meta.tagline} · {meta.verbs}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400">
            <span className="px-2.5 py-1 rounded-lg bg-black/40 border border-white/[0.08]">{tools.length} Tools</span>
            <span className="px-2.5 py-1 rounded-lg bg-black/40 border border-white/[0.08]">{agentActivity.length} Tasks</span>
          </div>
        </div>

        {/* Direct Agent Command Input */}
        <form onSubmit={handleAgentSubmit} className="mt-4 flex items-center gap-2 rounded-xl border border-white/[0.1] bg-black/50 px-3 py-2 focus-within:border-cyan-400/50">
          <input
            value={agentPrompt}
            onChange={(e) => setAgentPrompt(e.target.value)}
            placeholder={`Send a direct command to ${meta.fullTitle}...`}
            className="flex-1 bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none min-w-0"
          />
          <button type="button" onClick={onMicClick} className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-300 cursor-pointer" title="Voice input">
            <Mic size={14} />
          </button>
          <button type="submit" disabled={isOrchestrating} className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer bg-white/10 hover:bg-white/20 text-white disabled:opacity-50`}>
            <Send size={12} /> Dispatch
          </button>
        </form>

        {/* Sub-navigation */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-3 mt-4 pt-3 border-t border-white/[0.07]">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {[
              { id: 'tools', label: `Tools (${tools.length})` },
              { id: 'chat', label: `Chat (${agentChats.length})` },
              { id: 'history', label: `History (${agentActivity.length})` },
              { id: 'permissions', label: 'Permissions' }
            ].map(tab => (
              <button
                key={tab.id}
                onClick={() => setSubTab(tab.id)}
                className={`px-3 py-2 sm:py-1.5 rounded-lg text-xs font-medium cursor-pointer border transition-all whitespace-nowrap shrink-0 min-h-[38px] sm:min-h-0 ${
                  subTab === tab.id
                    ? `${meta.bgClass} ${meta.accentClass} ${meta.borderClass}`
                    : 'bg-transparent text-slate-400 border-transparent hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {subTab === 'tools' && (
            <div className="relative w-full sm:w-52">
              <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={`Filter ${meta.name} tools...`}
                className="pl-8 pr-3 py-2 sm:py-1.5 rounded-lg bg-black/40 border border-white/[0.08] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-white/25 w-full"
              />
            </div>
          )}
        </div>
      </div>

      {/* Subview: Tools Grid */}
      {subTab === 'tools' && (
        <div className="space-y-5">
          {agentId === 'automation' && !osStatus?.sandbox?.enabled && (
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
              <ShieldAlert size={15} className="shrink-0 mt-0.5 text-amber-400" />
              <span>
                <strong>Sandbox Safety Boundary:</strong> Production arbitrary code execution is disabled fail-closed until a separately hosted, secured Docker-capable sandbox runner is configured and verified.
              </span>
            </div>
          )}

          {Object.entries(groupedTools).map(([groupName, groupTools]) => (
            <div key={groupName} className="space-y-2.5">
              <h3 className="text-[11px] font-mono uppercase tracking-wider text-slate-400 px-1">{groupName}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {groupTools.map(tool => {
                  const ToolIcon = tool.icon;
                  return (
                    <button
                      key={tool.id}
                      onClick={() => onSelectTool(tool.id)}
                      className="text-left rounded-xl border border-white/[0.08] bg-[#0D1119]/90 hover:bg-[#131926] hover:border-white/[0.16] p-4 transition-all cursor-pointer group flex flex-col justify-between gap-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className={`p-2 rounded-lg border ${meta.bgClass} ${meta.borderClass} ${meta.accentClass}`}>
                          <ToolIcon size={16} />
                        </div>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/[0.05] text-slate-400 border border-white/[0.08]">
                          {tool.level}
                        </span>
                      </div>
                      <div>
                        <h4 className="text-xs font-semibold text-white flex items-center justify-between gap-2">
                          <span>{tool.title}</span>
                          <ChevronRight size={13} className="text-slate-500 group-hover:text-white transition-colors shrink-0" />
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">{tool.desc}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Subview: Agent Conversation */}
      {subTab === 'chat' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
          {agentChats.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No conversations routed to {meta.fullTitle} yet. Use the dispatch box above.
            </div>
          ) : (
            agentChats.map(c => (
              <div key={c.id} className="rounded-xl bg-black/40 border border-white/[0.07] p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-medium text-white">{c.query}</span>
                  <span className="font-mono text-[10px]">{c.timestamp}</span>
                </div>
                <div className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">{c.response}</div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Subview: Task History */}
      {subTab === 'history' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-2">
          {agentActivity.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">No recorded task history for {meta.fullTitle}.</div>
          ) : (
            agentActivity.map(act => (
              <div key={act.id} className="flex items-start justify-between gap-3 rounded-xl bg-black/40 border border-white/[0.06] px-3.5 py-2.5 text-xs">
                <div className="min-w-0">
                  <div className="text-slate-200 font-medium truncate">{act.message || act.summary}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">{act.summary}</div>
                </div>
                <div className="shrink-0 text-right font-mono text-[10px]">
                  <div className="text-emerald-300">{act.status}</div>
                  <div className="text-slate-500">L{act.highestLevel || 1} · {new Date(act.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Subview: Permissions Matrix */}
      {subTab === 'permissions' && (
        <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-white">Assigned Capabilities & Permission Tiers</h3>
            <button onClick={() => onNavigate('settings')} className="text-xs text-cyan-400 hover:text-cyan-300 cursor-pointer">Edit Global Policy →</button>
          </div>
          <div className="divide-y divide-white/[0.06]">
            {tools.map(t => (
              <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="text-slate-200 font-medium">{t.title}</div>
                  <div className="text-[11px] text-slate-500">{t.group}</div>
                </div>
                <span className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                  t.level === 'L1' ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/25'
                  : t.level === 'L2' ? 'bg-sky-500/10 text-sky-300 border-sky-500/25'
                  : t.level === 'L3' ? 'bg-amber-500/10 text-amber-300 border-amber-500/25'
                  : 'bg-rose-500/10 text-rose-300 border-rose-500/25'
                }`}>
                  {t.level} {t.level === 'L1' ? 'Read-Only' : t.level === 'L2' ? 'Reversible' : t.level === 'L3' ? 'Sensitive' : 'Critical'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
