import React, { useState, useEffect, useCallback, useMemo, Suspense } from 'react';
import {
  Activity, Box, Brain, Compass, Cpu, Database, FlaskConical, GitBranch,
  Globe, HardDrive, Home, Lock, Menu, Mic, Network, Palette, PanelLeftClose,
  PanelLeftOpen, Plug, Radio, Search, Settings, Shield, Smartphone, Sparkles,
  Target, Terminal, X, ChevronRight
} from 'lucide-react';
import { getApiBase } from '../../utils/apiConfig';
import {
  AGENT_META,
  OS3_TOOLS_REGISTRY,
  SHARED_SYSTEM_COMPONENTS,
  getToolById
} from './agentRegistry';
import Os3HomeView from './Os3HomeView';
import Os3AgentWorkspace from './Os3AgentWorkspace';
import {
  Os3CreativeStudioView,
  Os3ThreeDStudioView,
  Os3ArgosAtlasView
} from './Os3StudioViews';
import Os3SettingsView from './Os3SettingsView';
import PermissionGateModal from './PermissionGateModal';
const CoreControlPanel = React.lazy(() => import('./CoreControlPanel'));
const IntelligenceHubPanel = React.lazy(() => import('./IntelligenceHubPanel'));
const AutomationCenter = React.lazy(() => import('../automation/AutomationCenter'));
const SentinelCenter = React.lazy(() => import('../sentinel/SentinelCenter'));
const ArgosAtlasCenter = React.lazy(() => import('../argos/ArgosAtlasCenter'));
const EcosystemControlCenter = React.lazy(() => import('../ecosystem/EcosystemControlCenter'));
const PersonalAssistantCenter = React.lazy(() => import('../personal/PersonalAssistantCenter'));
import {
  Os4JasperCoreView,
  Os4MissionControlView,
  Os4WorkflowBuilderView
} from '../os4/Os4CoreViews';
import {
  Os4Memory2View,
  Os4KnowledgeVaultView,
  Os4AvatarView
} from '../os4/Os4KnowledgeViews';
import {
  Os4WatchtowerView,
  Os4DigitalTwinView,
  Os4JasperLabView,
  Os4PluginMarketplaceView,
  Os4DeviceManagerView,
  Os4LocalAiAndBackupPanels
} from '../os4/Os4PlatformViews';

const { JasperFileManagerApp } = SHARED_SYSTEM_COMPONENTS;

// Exact 20-Item J.A.S.P.E.R. OS 4.0 Main Navigation Structure
const NAV_ITEMS = [
  { id: 'home', label: 'Home', icon: Home, group: 'Core' },
  { id: 'core', label: 'JASPER CORE', icon: Cpu, group: 'Core', accent: 'text-cyan-400' },
  { id: 'automation', label: 'Automation', icon: Terminal, group: 'Agents', accent: 'text-sky-400' },
  { id: 'intelligence', label: 'Intelligence', icon: Brain, group: 'Agents', accent: 'text-violet-400' },
  { id: 'sentinel', label: 'Sentinel', icon: Shield, group: 'Agents', accent: 'text-emerald-400' },
  { id: 'missions', label: 'Mission Control', icon: Target, group: 'Operations', accent: 'text-cyan-300' },
  { id: 'workflows', label: 'Workflow Builder', icon: GitBranch, group: 'Operations', accent: 'text-sky-300' },
  { id: 'vault', label: 'Knowledge Vault', icon: Database, group: 'Operations', accent: 'text-indigo-300' },
  { id: 'browser', label: 'AI Browser', icon: Globe, group: 'Operations', accent: 'text-cyan-300' },
  { id: 'creative', label: 'Creative Studio', icon: Palette, group: 'Studios', accent: 'text-violet-300' },
  { id: 'studio3d', label: '3D Studio', icon: Box, group: 'Studios', accent: 'text-cyan-400' },
  { id: 'avatar', label: 'Avatar', icon: Sparkles, group: 'Studios', accent: 'text-violet-300' },
  { id: 'atlas', label: 'Argos Atlas', icon: Compass, group: 'Intelligence', accent: 'text-emerald-300' },
  { id: 'watchtower', label: 'Watchtower', icon: Activity, group: 'Intelligence', accent: 'text-emerald-400' },
  { id: 'lab', label: 'JASPER Lab', icon: FlaskConical, group: 'Platform', accent: 'text-violet-300' },
  { id: 'plugins', label: 'Plugin Marketplace', icon: Plug, group: 'Platform', accent: 'text-sky-300' },
  { id: 'memory', label: 'Memory', icon: Brain, group: 'System', accent: 'text-violet-300' },
  { id: 'twin', label: 'Digital Twin', icon: Network, group: 'System', accent: 'text-cyan-300' },
  { id: 'devices', label: 'Device Manager', icon: Smartphone, group: 'System', accent: 'text-sky-300' },
  { id: 'settings', label: 'Settings', icon: Settings, group: 'System' }
];

export default function JasperOs3Shell({
  jasperState = 'idle',
  onMicClick,
  onOpenVoiceRoom,
  onFallbackCommand,
  pastChats = [],
  pendingAttachments = [],
  onFilesSelected,
  onRemoveAttachment,
  reminders = [],
  activeEmergency = null,
  isCloudColdStarting = false,
  currentUser,
  onLockSystem,
  hasFaceProfile = false,
  onTriggerFaceEnroll,
  onSpeakBriefing,
  apiKey,
  aiProvider,
  ollamaModel,
  availableOllamaModels,
  onSaveAiConfig,
  currentTheme,
  setCurrentTheme,
  onOpenDownloads,
  onToggleClassicDesktop
}) {
  const [activeNav, setActiveNav] = useState('home');
  const [activeToolId, setActiveToolId] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => {
    try { return localStorage.getItem('jasper_os4_sidebar_collapsed') === 'true'; } catch { return false; }
  });
  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try { localStorage.setItem('jasper_os4_sidebar_collapsed', next ? 'true' : 'false'); } catch {}
      return next;
    });
  };
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');

  // Live Backend State
  const [osStatus, setOsStatus] = useState(null);
  const [devices, setDevices] = useState([]);
  const [activity, setActivity] = useState([]);
  const [briefing, setBriefing] = useState('');
  const [handoffPrompt, setHandoffPrompt] = useState('');

  // Orchestration & Permission Gate State (supports multiple concurrent requests without mixing state)
  const [inFlightCount, setInFlightCount] = useState(0);
  const isOrchestrating = inFlightCount > 0;
  const [pendingApproval, setPendingApproval] = useState(null);
  const [isConfirming, setIsConfirming] = useState(false);
  const [os3Feed, setOs3Feed] = useState([]);
  const [corePanelOpen, setCorePanelOpen] = useState(false);
  const [intelPanelOpen, setIntelPanelOpen] = useState(false);
  const [autoPanelOpen, setAutoPanelOpen] = useState(false);
  const [sentinelPanelOpen, setSentinelPanelOpen] = useState(false);
  const [argosPanelOpen, setArgosPanelOpen] = useState(false);
  const [ecoPanelOpen, setEcoPanelOpen] = useState(false);
  const [personalPanelOpen, setPersonalPanelOpen] = useState(false);
  const [coreHealth, setCoreHealth] = useState(null);

  useEffect(() => {
    const syncCoreHealth = () => {
      fetch(`${getApiBase()}/api/core/health`)
        .then(r => r.ok ? r.json() : null)
        .then(d => { if (d?.success) setCoreHealth(d); })
        .catch(() => {});
    };
    syncCoreHealth();
    const onCoreEvent = (e) => {
      const evt = e.detail;
      if (!evt?.type?.startsWith('CORE_')) return;
      syncCoreHealth();
      if (evt.type === 'CORE_TASK_UPDATED' && evt.task?.taskId) {
        setOs3Feed(prev => prev.map(item =>
          item.taskId === evt.task.taskId
            ? {
                ...item,
                status: evt.task.status,
                progress: evt.task.progress ?? item.progress,
                primaryAgent: evt.task.primaryAgent || item.primaryAgent,
                involvedAgents: evt.task.involvedAgents || item.involvedAgents,
                executionEnvironment: evt.task.executionEnvironment || item.executionEnvironment,
                durationMs: evt.task.durationMs ?? item.durationMs,
                errorCode: evt.task.errorCode || item.errorCode || null,
                isMultiAgent: Boolean(evt.task.isMultiAgent),
                response: evt.task.response || evt.task.error || item.response,
                handoff: evt.task.handoff || item.handoff
              }
            : item
        ));
      } else if (evt.type === 'CORE_COMM_EVENT' && evt.event?.task_id) {
        const ce = evt.event;
        setOs3Feed(prev => prev.map(item =>
          item.taskId === ce.task_id
            ? {
                ...item,
                primaryAgent: ce.agent_id || item.primaryAgent,
                executionEnvironment: ce.execution_environment || item.executionEnvironment,
                errorCode: ce.error_code || item.errorCode || null,
                commStatus: ce.status || item.commStatus || null,
                durationMs: ce.execution_time ?? item.durationMs
              }
            : item
        ));
      }
    };
    window.addEventListener('jasper-core-event', onCoreEvent);
    return () => window.removeEventListener('jasper-core-event', onCoreEvent);
  }, []);

  const fetchOsTelemetry = useCallback(async () => {
    const base = getApiBase();
    try {
      const [statusRes, devRes, actRes] = await Promise.allSettled([
        fetch(`${base}/api/os3/status`).then(r => r.ok ? r.json() : null),
        fetch(`${base}/api/os3/devices`).then(r => r.ok ? r.json() : null),
        fetch(`${base}/api/os3/activity?limit=40`).then(r => r.ok ? r.json() : null)
      ]);
      if (statusRes.status === 'fulfilled' && statusRes.value?.success) {
        setOsStatus(statusRes.value);
      }
      if (devRes.status === 'fulfilled' && Array.isArray(devRes.value?.devices)) {
        setDevices(devRes.value.devices);
      }
      if (actRes.status === 'fulfilled' && Array.isArray(actRes.value?.activity)) {
        setActivity(actRes.value.activity);
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchOsTelemetry();
    const timer = setInterval(fetchOsTelemetry, 15000);
    return () => clearInterval(timer);
  }, [fetchOsTelemetry]);

  // Fetch optional daily briefing summary
  useEffect(() => {
    let active = true;
    fetch(`${getApiBase()}/api/briefing`)
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (!active || !data) return;
        const summary = data.summary || data.briefing || data.text || '';
        if (typeof summary === 'string' && summary.trim()) {
          setBriefing(summary.trim().slice(0, 260));
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // Keyboard shortcut: Ctrl+K Command Palette
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen(o => !o);
      } else if (e.key === 'Escape') {
        setPaletteOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleNavigate = useCallback((navId) => {
    setActiveNav(navId);
    setActiveToolId(null);
    setMobileMenuOpen(false);
  }, []);

  const handleLaunchTool = useCallback((agentId, toolId) => {
    setActiveNav(agentId);
    setActiveToolId(toolId);
    setMobileMenuOpen(false);
  }, []);

  // Central JASPER CORE Orchestration Handler (supports simultaneous independent requests)
  const handleOrchestrate = useCallback(async (message, manualAgent = null, attachments = []) => {
    const clean = (message || '').trim();
    if (!clean && (!attachments || attachments.length === 0)) return;
    const displayQuery = clean || `[Attached ${attachments.length} file(s)]`;
    const clientReqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    // Create isolated feed entry immediately so concurrent requests never overwrite each other
    setOs3Feed(prev => [{
      id: clientReqId,
      taskId: null,
      query: displayQuery,
      primaryAgent: manualAgent || 'core',
      involvedAgents: [manualAgent || 'core'],
      isMultiAgent: false,
      status: 'EXECUTING',
      executionEnvironment: null,
      response: 'Routing through JASPER CORE...',
      timestamp: nowTime
    }, ...prev]);
    setInFlightCount(c => c + 1);

    const updateEntry = (patch) => {
      setOs3Feed(prev => prev.map(item => (item.id === clientReqId ? { ...item, ...patch } : item)));
    };

    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const res = await fetch(`${getApiBase()}/api/core/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: displayQuery,
          manualAgent: manualAgent || null,
          idempotencyKey: clientReqId,
          timezone: tz
        })
      });

      // Unauthenticated remote device fallback routes through /api/chat (which ALSO uses central CORE)
      if (res.status === 401) {
        let answered = '';
        let pubData = null;
        try {
          const pubRes = await fetch(`${getApiBase()}/api/chat`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: displayQuery,
              manual_agent: manualAgent || null,
              idempotency_key: clientReqId,
              timezone: tz
            })
          });
          if (pubRes.ok) {
            pubData = await pubRes.json();
            answered = (pubData.final_response || pubData.response || '').trim();
          }
        } catch (_) {}

        if (!answered && onFallbackCommand) {
          await onFallbackCommand(displayQuery, attachments);
        }

        updateEntry({
          taskId: pubData?.task_id || null,
          primaryAgent: pubData?.primary_agent || manualAgent || 'intelligence',
          involvedAgents: pubData?.involved_agents || [pubData?.primary_agent || manualAgent || 'intelligence'],
          isMultiAgent: Boolean(pubData?.is_multi_agent),
          executionEnvironment: pubData?.execution_environment || null,
          status: pubData?.task_status || 'COMPLETED',
          durationMs: pubData?.duration_ms ?? null,
          handoff: pubData?.handoff || null,
          response: answered || 'Processed via local client intelligence gateway (enter your backend auth token in Settings to enable full CORE task persistence & approvals).'
        });
        return;
      }

      const data = await res.json();
      if (!res.ok || data.success === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }

      const task = data.task || {};

      // Permission gate pause (MEDIUM / HIGH risk)
      if (task.status === 'WAITING_FOR_APPROVAL' && data.approval) {
        updateEntry({
          taskId: task.taskId,
          primaryAgent: task.primaryAgent || 'core',
          involvedAgents: task.involvedAgents || [task.primaryAgent || 'core'],
          isMultiAgent: Boolean(task.isMultiAgent),
          executionEnvironment: task.executionEnvironment || null,
          status: 'WAITING_FOR_APPROVAL',
          response: task.response || 'Awaiting user permission review.'
        });
        setPendingApproval({
          source: 'core',
          approval_id: data.approval.approvalId,
          task_id: task.taskId,
          action: data.approval.proposedAction,
          target_resource: data.approval.targetResource,
          risk_level: data.approval.riskLevel,
          execution_environment: data.approval.executionEnvironment,
          required_permissions: data.approval.requiredPermissions || [],
          primary_agent: task.primaryAgent,
          involved_agents: task.involvedAgents || [task.primaryAgent],
          is_multi_agent: Boolean(task.isMultiAgent),
          highest_level: (data.approval.riskLevel === 'HIGH' || data.approval.riskLevel === 'CRITICAL') ? 4 : 3,
          requires_critical_verification: Boolean(data.approval.requiresStrongConfirm),
          final_response: `${data.approval.description}\n\nReason: ${data.approval.reason}`,
          subtasks: (task.subtasks || []).map((st, idx) => ({
            id: `${task.taskId}_${idx}`,
            description: `${st.action} on ${st.targetResource}`,
            agent: st.agent,
            level: (st.riskLevel === 'HIGH' || st.riskLevel === 'CRITICAL') ? 4 : (st.riskLevel === 'MEDIUM' ? 3 : 1)
          }))
        });
        fetchOsTelemetry();
        return;
      }

      updateEntry({
        taskId: task.taskId || null,
        primaryAgent: task.primaryAgent || manualAgent || 'intelligence',
        involvedAgents: task.involvedAgents || [task.primaryAgent || 'intelligence'],
        isMultiAgent: Boolean(task.isMultiAgent),
        executionEnvironment: task.executionEnvironment || null,
        status: task.status || 'COMPLETED',
        durationMs: task.durationMs ?? null,
        response: task.response || task.error || 'Directive completed.',
        handoff: task.handoff || null
      });

      if (task.handoff?.prompt) {
        setHandoffPrompt(task.handoff.prompt);
      }

      fetchOsTelemetry();
    } catch (err) {
      updateEntry({
        status: 'FAILED',
        primaryAgent: manualAgent || 'core',
        involvedAgents: [manualAgent || 'core'],
        response: `JASPER CORE could not complete this directive (${err.message}). Verify your backend connection or API key in Settings.`
      });
    } finally {
      setInFlightCount(c => Math.max(0, c - 1));
    }
  }, [fetchOsTelemetry, onFallbackCommand]);

  const handleConfirmDecision = async (decision, criticalVerified = false) => {
    if (!pendingApproval) return;
    setIsConfirming(true);
    try {
      let data;
      if (pendingApproval.source === 'core' && pendingApproval.approval_id) {
        const res = await fetch(`${getApiBase()}/api/core/approvals/${encodeURIComponent(pendingApproval.approval_id)}/decision`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            decision: decision === 'approve' ? 'approve' : (decision === 'cancel' ? 'cancel' : 'reject'),
            confirmDestructive: Boolean(criticalVerified),
            taskId: pendingApproval.task_id,
            action: pendingApproval.action,
            targetResource: pendingApproval.target_resource
          })
        });
        data = await res.json();
        const task = data.task;
        if (task?.taskId) {
          setOs3Feed(prev => prev.map(item =>
            item.taskId === task.taskId
              ? {
                  ...item,
                  status: task.status,
                  executionEnvironment: task.executionEnvironment || item.executionEnvironment,
                  durationMs: task.durationMs ?? item.durationMs,
                  response: task.response || task.error || data.error || 'Decision processed.'
                }
              : item
          ));
        }
      } else if (pendingApproval.confirmation_token) {
        const res = await fetch(`${getApiBase()}/api/os3/confirm`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: pendingApproval.confirmation_token,
            decision,
            critical_verified: criticalVerified
          })
        });
        data = await res.json();
        setOs3Feed(prev => [{
          id: data.plan_id || `conf_${Date.now()}`,
          query: pendingApproval.final_response?.slice(0, 60) || 'Permission decision',
          primaryAgent: pendingApproval.primary_agent || 'sentinel',
          involvedAgents: pendingApproval.involved_agents || ['sentinel'],
          isMultiAgent: Boolean(pendingApproval.is_multi_agent),
          status: 'COMPLETED',
          response: data.final_response || data.error || 'Decision processed.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        }, ...prev]);
      }
      setPendingApproval(null);
      fetchOsTelemetry();
    } catch {
      setPendingApproval(null);
    } finally {
      setIsConfirming(false);
    }
  };

  // Merge existing pastChats (from voice/client gateway) with OS 3.0 orchestrated feed
  const combinedChatFeed = useMemo(() => {
    const legacyMapped = (pastChats || []).slice(0, 12).map(c => ({
      id: `legacy_${c.id}`,
      query: c.query,
      response: c.response,
      primaryAgent: 'intelligence',
      involvedAgents: ['intelligence'],
      isMultiAgent: false,
      timestamp: c.timestamp || ''
    }));
    return [...os3Feed, ...legacyMapped];
  }, [os3Feed, pastChats]);

  // Command palette matches
  const paletteItems = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    const navResults = NAV_ITEMS.filter(n => !q || n.label.toLowerCase().includes(q)).map(n => ({
      id: `nav_${n.id}`,
      title: n.label,
      subtitle: 'Navigation',
      icon: n.icon,
      run: () => { handleNavigate(n.id); setPaletteOpen(false); setPaletteQuery(''); }
    }));
    const toolResults = OS3_TOOLS_REGISTRY.filter(t =>
      !q || t.title.toLowerCase().includes(q) || t.desc.toLowerCase().includes(q) || t.agent.toLowerCase().includes(q)
    ).map(t => ({
      id: `tool_${t.id}`,
      title: t.title,
      subtitle: `${AGENT_META[t.agent]?.name || t.agent} · ${t.group}`,
      icon: t.icon,
      run: () => { handleLaunchTool(t.agent, t.id); setPaletteOpen(false); setPaletteQuery(''); }
    }));
    return [...navResults, ...toolResults].slice(0, 18);
  }, [paletteQuery, handleNavigate, handleLaunchTool]);

  const activeNavObj = NAV_ITEMS.find(n => n.id === activeNav) || NAV_ITEMS[0];

  const renderSidebarContent = (compact = false) => (
    <div className="flex flex-col h-full">
      {/* Brand Header */}
      <div className={`${compact ? 'px-2.5 justify-center' : 'px-4 justify-between'} py-3.5 border-b border-white/[0.06] flex items-center gap-2`}>
        <button onClick={() => handleNavigate('home')} className="flex items-center gap-2.5 cursor-pointer text-left min-w-0" title="J.A.S.P.E.R. OS 4.0 Home">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500/30 to-violet-500/30 border border-cyan-400/40 flex items-center justify-center shrink-0">
            <Cpu size={16} className="text-cyan-300" />
          </div>
          {!compact && (
            <div className="min-w-0">
              <div className="text-xs font-semibold tracking-[0.16em] text-white truncate">J.A.S.P.E.R.</div>
              <div className="text-[9px] font-mono text-cyan-400/90 tracking-widest">OS 4.0 · CORE</div>
            </div>
          )}
        </button>
        {!compact && (
          <button onClick={() => setMobileMenuOpen(false)} className="lg:hidden p-2 text-slate-400 hover:text-white cursor-pointer os4-touch-btn flex items-center justify-center" aria-label="Close navigation menu">
            <X size={18} />
          </button>
        )}
      </div>

      {/* 20-Item Grouped Navigation */}
      <nav className={`flex-1 overflow-y-auto ${compact ? 'px-2' : 'px-2.5'} py-2.5 space-y-0.5`}>
        {NAV_ITEMS.map((item, idx) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          const prevGroup = idx > 0 ? NAV_ITEMS[idx - 1].group : null;
          const showGroupLabel = !compact && item.group !== prevGroup;
          const agentPaused = ['automation', 'intelligence', 'sentinel'].includes(item.id) && osStatus?.agents?.[item.id]?.status === 'paused';

          return (
            <React.Fragment key={item.id}>
              {showGroupLabel && (
                <div className={`${idx > 0 ? 'mt-3 pt-2 border-t border-white/[0.05]' : ''} px-3 pb-1 text-[9px] font-mono uppercase tracking-[0.18em] text-slate-500`}>
                  {item.group}
                </div>
              )}
              {compact && idx > 0 && item.group !== prevGroup && (
                <div className="my-1.5 mx-1 border-t border-white/[0.06]" />
              )}
              <button
                onClick={() => handleNavigate(item.id)}
                title={item.label}
                aria-label={item.label}
                className={`w-full flex items-center ${compact ? 'justify-center px-2 py-2.5' : 'justify-between gap-2 px-3 py-2 lg:py-1.5'} rounded-xl text-xs font-medium tracking-wide transition-all cursor-pointer border relative ${
                  active
                    ? 'bg-cyan-500/15 text-white border-cyan-400/35 shadow-[0_0_16px_rgba(56,189,248,0.08)]'
                    : 'bg-transparent text-slate-400 border-transparent hover:bg-white/[0.04] hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon size={compact ? 17 : 14} className={active ? 'text-cyan-300' : (item.accent || 'text-slate-400')} />
                  {!compact && <span className="truncate">{item.label}</span>}
                </span>
                {['automation', 'intelligence', 'sentinel'].includes(item.id) && (
                  <span className={`${compact ? 'absolute top-1.5 right-1.5' : ''} w-1.5 h-1.5 rounded-full shrink-0 ${agentPaused ? 'bg-slate-600' : AGENT_META[item.id].dotClass}`} />
                )}
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Footer Status & Expand/Collapse */}
      <div className="p-2.5 border-t border-white/[0.06] space-y-2">
        {!compact ? (
          <>
            <button
              onClick={() => { setPaletteOpen(true); setMobileMenuOpen(false); }}
              className="w-full px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-[11px] text-slate-400 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2"><Search size={12} /> Command Palette</span>
              <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 border border-white/10">Ctrl+K</span>
            </button>
            <div className="flex items-center justify-between px-1 text-[10px] font-mono text-slate-500">
              <span>{osStatus?.environment || 'connecting'}</span>
              <span className="text-emerald-400">{osStatus ? 'SYNCED' : 'LOCAL'}</span>
            </div>
          </>
        ) : (
          <button
            onClick={() => setPaletteOpen(true)}
            title="Command Palette (Ctrl+K)"
            className="w-full py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 flex items-center justify-center cursor-pointer"
          >
            <Search size={15} />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 h-[100dvh] w-full flex bg-[#070A10] text-slate-100 overflow-hidden font-sans select-none">
      {/* Desktop Expandable / Collapsible Sidebar */}
      <aside className={`hidden lg:flex ${sidebarCollapsed ? 'w-[68px]' : 'w-60 xl:w-64'} shrink-0 flex-col border-r border-white/[0.07] bg-[#0A0E16]/95 backdrop-blur-xl transition-[width] duration-200`}>
        {renderSidebarContent(sidebarCollapsed)}
      </aside>

      {/* Mobile / Tablet Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-[70] lg:hidden flex">
          <div className="w-72 max-w-[85vw] h-[100dvh] bg-[#0A0E16] border-r border-white/[0.1] shadow-2xl pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]">
            {renderSidebarContent(false)}
          </div>
          <div className="flex-1 bg-black/70 backdrop-blur-sm" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 h-[100dvh] overflow-hidden">
        {/* Top Command Header */}
        <header className="shrink-0 min-h-[3.5rem] os4-safe-header lg:px-6 border-b border-white/[0.07] bg-[#090D15]/90 backdrop-blur-xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button onClick={() => setMobileMenuOpen(true)} className="lg:hidden p-2 rounded-xl text-slate-300 hover:bg-white/[0.06] cursor-pointer os4-touch-btn flex items-center justify-center" aria-label="Open menu">
              <Menu size={18} />
            </button>
            <button onClick={toggleSidebar} className="hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer" title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-label="Toggle sidebar">
              {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
            </button>
            <div className="flex items-center gap-2 text-xs min-w-0">
              <span className="font-mono text-[10px] text-slate-500 hidden sm:inline">JASPER OS 4.0</span>
              <ChevronRight size={12} className="text-slate-600 hidden sm:inline" />
              <span className="font-semibold text-white tracking-wide truncate">{activeNavObj.label}</span>
            </div>
          </div>

          {/* Right Header Controls */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Live 3-Agent Status Strip */}
            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/[0.03] border border-white/[0.07] text-[10px] font-mono">
              {['automation', 'intelligence', 'sentinel'].map(id => (
                <button
                  key={id}
                  onClick={() => handleNavigate(id)}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full hover:bg-white/[0.06] cursor-pointer text-slate-300"
                  title={`Open ${AGENT_META[id].fullTitle}`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${osStatus?.agents?.[id]?.status === 'paused' ? 'bg-slate-600' : AGENT_META[id].dotClass}`} />
                  <span className="uppercase">{id.slice(0, 4)}</span>
                </button>
              ))}
            </div>

            <button
              onClick={onMicClick}
              title="Voice activation"
              className={`p-2 rounded-xl border cursor-pointer transition-colors ${
                jasperState === 'listening'
                  ? 'bg-rose-500/20 border-rose-500/40 text-rose-300 animate-pulse'
                  : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.08] text-cyan-300'
              }`}
            >
              <Mic size={14} />
            </button>

            {typeof onToggleClassicDesktop === 'function' && (
              <button
                onClick={onToggleClassicDesktop}
                className="hidden lg:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-violet-500/15 border border-white/[0.08] hover:border-violet-500/35 text-slate-200 hover:text-violet-200 text-xs font-medium cursor-pointer"
                title="Switch to Spatial Desktop (Air Gestures: Close All Apps, Scroll Up/Down, Tao Shield & Point-to-Click)"
              >
                <Sparkles size={13} className="text-violet-400" />
                <span className="font-mono text-[10px]">GESTURES</span>
              </button>
            )}

            <button
              onClick={() => setPersonalPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-indigo-500/15 border border-white/[0.08] hover:border-indigo-500/35 text-slate-200 hover:text-indigo-200 text-xs font-medium cursor-pointer"
              title="Open Personal Intelligence Center (Memory, Projects, Voice, Context, Daily Briefing, Personality & Multimodal)"
            >
              <Sparkles size={13} className="text-indigo-400" />
              <span className="font-mono text-[10px]">ME</span>
            </button>

            <button
              onClick={() => setEcoPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-teal-500/15 border border-white/[0.08] hover:border-teal-500/35 text-slate-200 hover:text-teal-200 text-xs font-medium cursor-pointer"
              title="Open JASPER Ecosystem Control Center (Android, Desktop, Smart TV, MQTT/IoT, Home Assistant & Wearables)"
            >
              <Plug size={13} className="text-teal-400" />
              <span className="font-mono text-[10px]">ECO</span>
            </button>

            <button
              onClick={() => setArgosPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-amber-500/15 border border-white/[0.08] hover:border-amber-500/35 text-slate-200 hover:text-amber-200 text-xs font-medium cursor-pointer"
              title="Open ARGOS ATLAS Intelligence Engine (OSINT, Cases, Evidence, Graphs, GeoJSON & Watchlists)"
            >
              <Globe size={13} className="text-amber-400" />
              <span className="font-mono text-[10px]">ARGOS</span>
            </button>

            <button
              onClick={() => setSentinelPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/35 text-slate-200 hover:text-rose-200 text-xs font-medium cursor-pointer"
              title="Open SENTINEL Security Center (Monitoring, Threats, Sessions, RBAC, Privacy & Incidents)"
            >
              <Shield size={13} className="text-rose-400" />
              <span className="font-mono text-[10px]">SENTINEL</span>
            </button>

            <button
              onClick={() => setAutoPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-emerald-500/15 border border-white/[0.08] hover:border-emerald-500/35 text-slate-200 hover:text-emerald-200 text-xs font-medium cursor-pointer"
              title="Open JASPER Automation Center (Desktop, Files, Browser, Apps, Terminal, Docs, Sheets & Schedules)"
            >
              <Terminal size={13} className="text-emerald-400" />
              <span className="font-mono text-[10px]">AUTO</span>
            </button>

            <button
              onClick={() => setIntelPanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-violet-500/15 border border-white/[0.08] hover:border-violet-500/35 text-slate-200 hover:text-violet-200 text-xs font-medium cursor-pointer"
              title="Open JASPER Intelligence Studio (Models, Memory, Voice, Multimodal & Research)"
            >
              <Brain size={13} className="text-violet-400" />
              <span className="font-mono text-[10px]">INTEL</span>
            </button>

            <button
              onClick={() => setCorePanelOpen(true)}
              className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/[0.04] hover:bg-cyan-500/15 border border-white/[0.08] hover:border-cyan-500/35 text-slate-200 hover:text-cyan-200 text-xs font-medium cursor-pointer"
              title="Open Unified JASPER CORE Monitor & Approvals"
            >
              <Cpu size={13} className="text-cyan-400" />
              <span className="font-mono text-[10px]">{coreHealth?.runtimeMode || 'CORE'}</span>
              {(coreHealth?.pendingApprovals || 0) > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 text-[9px] font-bold">
                  {coreHealth.pendingApprovals}
                </span>
              )}
            </button>

            <button
              onClick={onOpenVoiceRoom}
              className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 text-xs font-medium cursor-pointer"
              title="Real-time audio conversation"
            >
              <Radio size={13} /> Voice
            </button>

            <button
              onClick={() => setPaletteOpen(true)}
              className="p-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.08] text-slate-300 cursor-pointer"
              title="Quick Search (Ctrl+K)"
            >
              <Search size={14} />
            </button>

            <button
              onClick={onLockSystem}
              className="p-2 rounded-xl bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] hover:border-rose-500/30 text-slate-300 hover:text-rose-300 cursor-pointer"
              title="Lock Terminal"
            >
              <Lock size={14} />
            </button>

            {currentUser && (
              <div className="hidden sm:flex items-center gap-1.5 pl-2 border-l border-white/[0.08] text-xs text-slate-300">
                <span>{currentUser.avatar || '👤'}</span>
                <span className="max-w-[80px] truncate">{currentUser.name}</span>
              </div>
            )}
          </div>
        </header>

        {/* Scrollable View Stage */}
        <main className="flex-1 overflow-y-auto overflow-x-hidden px-[var(--os4-gutter)] pt-4 sm:pt-5 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] lg:pb-6 select-text">
          <div className="os4-stage-inner">
            {activeNav === 'home' && (
              <Os3HomeView
                osStatus={osStatus}
                devices={devices}
                activity={activity}
                briefing={briefing}
                jasperState={jasperState}
                onMicClick={onMicClick}
                onOpenVoiceRoom={onOpenVoiceRoom}
                onNavigate={handleNavigate}
                onLaunchTool={handleLaunchTool}
                onOrchestrate={handleOrchestrate}
                isOrchestrating={isOrchestrating}
                chatFeed={combinedChatFeed}
                pendingAttachments={pendingAttachments}
                onFilesSelected={onFilesSelected}
                onRemoveAttachment={onRemoveAttachment}
                reminders={reminders}
                activeEmergency={activeEmergency}
                isCloudColdStarting={isCloudColdStarting}
                pendingApprovalCount={coreHealth?.pendingApprovals ?? osStatus?.permissions?.pendingApprovals ?? 0}
                coreHealth={coreHealth}
                onOpenCorePanel={() => setCorePanelOpen(true)}
                currentUser={currentUser}
              />
            )}

            {['automation', 'intelligence', 'sentinel'].includes(activeNav) && (
              <Os3AgentWorkspace
                agentId={activeNav}
                activeToolId={activeToolId}
                onSelectTool={(id) => setActiveToolId(id)}
                onClearTool={() => setActiveToolId(null)}
                activity={activity}
                osStatus={osStatus}
                onOrchestrate={handleOrchestrate}
                isOrchestrating={isOrchestrating}
                chatFeed={combinedChatFeed}
                onMicClick={onMicClick}
                onLockSystem={onLockSystem}
                hasFaceProfile={hasFaceProfile}
                onTriggerFaceEnroll={onTriggerFaceEnroll}
                onSpeakBriefing={onSpeakBriefing}
                onNavigate={handleNavigate}
              />
            )}

            {activeNav === 'creative' && (
              <Os3CreativeStudioView onClose={() => handleNavigate('home')} handoffPrompt={handoffPrompt} />
            )}

            {activeNav === 'studio3d' && (
              <Os3ThreeDStudioView onClose={() => handleNavigate('home')} handoffPrompt={handoffPrompt} />
            )}

            {activeNav === 'atlas' && (
              <Os3ArgosAtlasView onClose={() => handleNavigate('home')} />
            )}

            {activeNav === 'core' && (
              <Os4JasperCoreView onNavigate={handleNavigate} />
            )}

            {activeNav === 'missions' && (
              <Os4MissionControlView />
            )}

            {activeNav === 'workflows' && (
              <Os4WorkflowBuilderView />
            )}

            {activeNav === 'vault' && (
              <Os4KnowledgeVaultView />
            )}

            {activeNav === 'browser' && (() => {
              const BrowserComp = getToolById('jasperBrowser')?.component;
              return (
                <Suspense fallback={<div className="p-10 text-center text-xs text-slate-400 font-mono">Loading AI Browser...</div>}>
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-2 sm:p-3 md:p-4 min-h-[60dvh] lg:min-h-[600px] os4-scroll-x">
                    {BrowserComp ? <BrowserComp /> : null}
                  </div>
                </Suspense>
              );
            })()}

            {activeNav === 'avatar' && (
              <Os4AvatarView jasperState={jasperState} onSpeakBriefing={onSpeakBriefing} />
            )}

            {activeNav === 'watchtower' && (
              <Os4WatchtowerView />
            )}

            {activeNav === 'lab' && (
              <Os4JasperLabView />
            )}

            {activeNav === 'plugins' && (
              <Os4PluginMarketplaceView />
            )}

            {activeNav === 'twin' && (
              <Os4DigitalTwinView />
            )}

            {activeNav === 'devices' && (
              <Os4DeviceManagerView />
            )}

            {activeNav === 'memory' && (
              <Os4Memory2View onClose={() => handleNavigate('home')} />
            )}

            {activeNav === 'files' && (
              <Suspense fallback={<div className="p-10 text-center text-xs text-slate-400 font-mono">Loading File Explorer...</div>}>
                <div className="rounded-2xl border border-white/[0.08] bg-[#0D1119]/90 p-3 md:p-4">
                  <JasperFileManagerApp />
                </div>
              </Suspense>
            )}

            {activeNav === 'settings' && (
              <div className="space-y-4">
                <Os3SettingsView
                  apiKey={apiKey}
                  aiProvider={aiProvider}
                  ollamaModel={ollamaModel}
                  availableOllamaModels={availableOllamaModels}
                  onSaveAiConfig={onSaveAiConfig}
                  currentTheme={currentTheme}
                  setCurrentTheme={setCurrentTheme}
                  onOpenDownloads={onOpenDownloads}
                  onLockSystem={onLockSystem}
                  onToggleClassicDesktop={onToggleClassicDesktop}
                  onRefreshStatus={fetchOsTelemetry}
                  osStatus={osStatus}
                />
                <Os4LocalAiAndBackupPanels />
              </div>
            )}
          </div>
        </main>

        {/* Mobile & Tablet Bottom Quick Navigation (Touch-Friendly + Safe Area) */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 os4-safe-bottom-nav bg-[#0A0E16]/95 border-t border-white/[0.08] backdrop-blur-xl flex items-center justify-around px-1 z-40">
          {[
            { id: 'home', label: 'Home', icon: Home },
            { id: 'core', label: 'Core', icon: Cpu },
            { id: 'automation', label: 'Auto', icon: Terminal },
            { id: 'intelligence', label: 'Intel', icon: Brain },
            { id: 'sentinel', label: 'Sentinel', icon: Shield }
          ].map(item => {
            const Icon = item.icon;
            const active = activeNav === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNavigate(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-w-[52px] min-h-[44px] px-1.5 py-1 text-[10px] rounded-xl cursor-pointer transition-colors ${
                  active ? 'text-cyan-300 bg-cyan-500/10' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon size={17} />
                <span className="leading-none">{item.label}</span>
              </button>
            );
          })}
          <button
            onClick={() => setMobileMenuOpen(true)}
            className="flex flex-col items-center justify-center gap-0.5 min-w-[52px] min-h-[44px] px-1.5 py-1 text-[10px] rounded-xl cursor-pointer text-slate-400 hover:text-white"
            aria-label="More apps"
          >
            <Menu size={17} />
            <span className="leading-none">More</span>
          </button>
        </nav>
      </div>

      {/* Global Command Palette (Ctrl+K) */}
      {paletteOpen && (
        <div className="fixed inset-0 z-[80] flex items-start justify-center pt-[12vh] bg-black/75 backdrop-blur-sm p-4" onClick={() => setPaletteOpen(false)}>
          <div className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#0D1119] shadow-2xl overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/[0.08]">
              <Search size={15} className="text-cyan-400" />
              <input
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Jump to any view, agent, or tool..."
                className="flex-1 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
              />
              <button onClick={() => setPaletteOpen(false)} className="text-slate-400 hover:text-white cursor-pointer"><X size={15} /></button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-1">
              {paletteItems.map(item => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    onClick={item.run}
                    className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl hover:bg-white/[0.06] text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon size={15} className="text-cyan-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">{item.title}</div>
                        <div className="text-[10px] text-slate-500 truncate">{item.subtitle}</div>
                      </div>
                    </div>
                    <ChevronRight size={13} className="text-slate-600 shrink-0" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* 4-Level Permission Gate Modal */}
      <PermissionGateModal
        approval={pendingApproval}
        isSubmitting={isConfirming}
        onApprove={(criticalVerified) => handleConfirmDecision('approve', criticalVerified)}
        onDeny={() => handleConfirmDecision('reject', false)}
        onCancel={() => handleConfirmDecision('cancel', false)}
      />

      {/* Sprint 01 Unified JASPER CORE Control Panel */}
      {corePanelOpen && (
        <Suspense fallback={null}>
          <CoreControlPanel
            open={corePanelOpen}
            onClose={() => setCorePanelOpen(false)}
            onReauthenticate={() => {
              setCorePanelOpen(false);
              if (typeof onLockSystem === 'function') onLockSystem();
            }}
          />
        </Suspense>
      )}

      {/* Sprint 02 Unified JASPER Intelligence Studio */}
      {intelPanelOpen && (
        <Suspense fallback={null}>
          <IntelligenceHubPanel
            open={intelPanelOpen}
            onClose={() => setIntelPanelOpen(false)}
            onSubmitPrompt={(text) => handleOrchestrate(text, 'intelligence', [])}
          />
        </Suspense>
      )}

      {/* Sprint 03 Unified JASPER Automation Center */}
      {autoPanelOpen && (
        <Suspense fallback={null}>
          <AutomationCenter
            open={autoPanelOpen}
            onClose={() => setAutoPanelOpen(false)}
          />
        </Suspense>
      )}

      {/* Sprint 04 Unified SENTINEL Security Center */}
      {sentinelPanelOpen && (
        <Suspense fallback={null}>
          <SentinelCenter
            open={sentinelPanelOpen}
            onClose={() => setSentinelPanelOpen(false)}
          />
        </Suspense>
      )}

      {/* Sprint 05 Unified ARGOS ATLAS Intelligence Engine */}
      {argosPanelOpen && (
        <Suspense fallback={null}>
          <ArgosAtlasCenter
            open={argosPanelOpen}
            onClose={() => setArgosPanelOpen(false)}
          />
        </Suspense>
      )}

      {/* Sprint 06 Unified JASPER Ecosystem Control Center */}
      {ecoPanelOpen && (
        <Suspense fallback={null}>
          <EcosystemControlCenter
            open={ecoPanelOpen}
            onClose={() => setEcoPanelOpen(false)}
          />
        </Suspense>
      )}

      {/* Sprint 07 Unified Personal Intelligence Center */}
      {personalPanelOpen && (
        <Suspense fallback={null}>
          <PersonalAssistantCenter
            open={personalPanelOpen}
            onClose={() => setPersonalPanelOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
