import React from 'react';
import {
  Activity, BarChart3, BookOpen, Bot, Box, Brain, Calculator, Camera,
  Compass, Cpu, FileCode, Globe, HardDrive, Headphones, Heart, Home,
  Languages, Laptop, Layout, MessageSquare, Monitor, Music, Newspaper,
  Palette, PhoneForwarded, Radio, Search, Shield, ShieldAlert, Smartphone,
  Sparkles, Store, Sun, Terminal, TrendingUp, Trophy, Tv, Video, Wallet,
  Workflow, Zap
} from 'lucide-react';

// Lazy-loaded existing J.A.S.P.E.R. components (all preserved, zero discarded)
const AgenticActionsWidget = React.lazy(() => import('../AgenticActionsWidget'));
const AiCostSentinelWidget = React.lazy(() => import('../AiCostSentinelWidget'));
const AiMasterHubWidget = React.lazy(() => import('../AiMasterHubWidget'));
const AiNewsDigestWidget = React.lazy(() => import('../AiNewsDigestWidget'));
const AnalyticsWidget = React.lazy(() => import('../AnalyticsWidget'));
const AutomationBuilderWidget = React.lazy(() => import('../AutomationBuilderWidget'));
const BlenderStudioModal = React.lazy(() => import('../BlenderStudioModal'));
const BrowserAgentWidget = React.lazy(() => import('../BrowserAgentWidget'));
const DevicesMasterHubWidget = React.lazy(() => import('../DevicesMasterHubWidget'));
const DiagnosticWidget = React.lazy(() => import('../DiagnosticWidget'));
const FocusMatrixWidget = React.lazy(() => import('../FocusMatrixWidget'));
const HabitMatrixWidget = React.lazy(() => import('../HabitMatrixWidget'));
const HardwareHudWidget = React.lazy(() => import('../HardwareHudWidget'));
const HealthFitbandWidget = React.lazy(() => import('../HealthFitbandWidget'));
const HolographicAnswerModal = React.lazy(() => import('../HolographicAnswerModal'));
const ImageGeneratorWidget = React.lazy(() => import('../ImageGeneratorWidget'));
const IntelligenceCommandCenterWidget = React.lazy(() => import('../IntelligenceCommandCenterWidget'));
const JasperAgentHubWidget = React.lazy(() => import('../JasperAgentHubWidget'));
const JasperBrowserApp = React.lazy(() => import('../JasperBrowserApp'));
const JasperCalculatorApp = React.lazy(() => import('../JasperCalculatorApp'));
const JasperCodeStudioApp = React.lazy(() => import('../JasperCodeStudioApp'));
const JasperFileManagerApp = React.lazy(() => import('../JasperFileManagerApp'));
const JasperNotesPlannerApp = React.lazy(() => import('../JasperNotesPlannerApp'));
const JasperSearchApp = React.lazy(() => import('../JasperSearchApp'));
const JasperVideoStudioApp = React.lazy(() => import('../JasperVideoStudioApp'));
const LiveTranslationWidget = React.lazy(() => import('../LiveTranslationWidget'));
const MapsWidget = React.lazy(() => import('../MapsWidget'));
const MarketIntelWidget = React.lazy(() => import('../MarketIntelWidget'));
const MediaControllerWidget = React.lazy(() => import('../MediaControllerWidget'));
const MemoryDashboardWidget = React.lazy(() => import('../MemoryDashboardWidget'));
const MissionControlWidget = React.lazy(() => import('../MissionControlWidget'));
const MorningBriefingWidget = React.lazy(() => import('../MorningBriefingWidget'));
const MusicMasterHubWidget = React.lazy(() => import('../MusicMasterHubWidget'));
const NetworkRadarWidget = React.lazy(() => import('../NetworkRadarWidget'));
const PaymentBalanceWidget = React.lazy(() => import('../PaymentBalanceWidget'));
const PcCommandCenterWidget = React.lazy(() => import('../PcCommandCenterWidget'));
const PcMasterHubWidget = React.lazy(() => import('../PcMasterHubWidget'));
const PersonalAssistantWidget = React.lazy(() => import('../PersonalAssistantWidget'));
const PhoneControlWidget = React.lazy(() => import('../PhoneControlWidget'));
const PhoneSentinelWidget = React.lazy(() => import('../PhoneSentinelWidget'));
const SecurityCenterWidget = React.lazy(() => import('../SecurityCenterWidget'));
const SiriWidgetSettingsModal = React.lazy(() => import('../SiriWidgetSettingsModal'));
const SkillsStoreWidget = React.lazy(() => import('../SkillsStoreWidget'));
const SmartHomeMatrixWidget = React.lazy(() => import('../SmartHomeMatrixWidget'));
const SocialAutoReplyWidget = React.lazy(() => import('../SocialAutoReplyWidget'));
const SportsHubWidget = React.lazy(() => import('../SportsHubWidget'));
const TelephonyReceptionistWidget = React.lazy(() => import('../TelephonyReceptionistWidget'));
const UniversalTvRemoteWidget = React.lazy(() => import('../UniversalTvRemoteWidget'));
const UserManualWidget = React.lazy(() => import('../UserManualWidget'));
const WeatherWidget = React.lazy(() => import('../WeatherWidget'));
const CameraIntelligencePanel = React.lazy(() => import('./CameraIntelligencePanel'));

export const AGENT_META = {
  core: {
    id: 'core',
    name: 'CORE',
    fullTitle: 'JASPER CORE',
    tagline: 'Central Orchestration & Governance',
    verbs: 'Classifies, delegates, guards and synthesizes',
    accent: '#22D3EE',
    accentClass: 'text-cyan-400',
    bgClass: 'bg-cyan-500/10',
    borderClass: 'border-cyan-500/30',
    dotClass: 'bg-cyan-400',
    badgeClass: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    icon: Cpu
  },
  automation: {
    id: 'automation',
    name: 'Automation',
    fullTitle: 'JASPER Automation',
    tagline: 'Engineering, Automation & System Operations',
    verbs: 'Builds, executes, organises and controls',
    accent: '#38BDF8',
    accentClass: 'text-sky-400',
    bgClass: 'bg-sky-500/10',
    borderClass: 'border-sky-500/30',
    dotClass: 'bg-sky-400',
    badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    icon: Terminal
  },
  intelligence: {
    id: 'intelligence',
    name: 'Intelligence',
    fullTitle: 'JASPER Intelligence',
    tagline: 'Personal AI, Knowledge, Creativity & Everyday Assistance',
    verbs: 'Thinks, researches, communicates, creates and assists',
    accent: '#9D8CFF',
    accentClass: 'text-violet-400',
    bgClass: 'bg-violet-500/10',
    borderClass: 'border-violet-500/30',
    dotClass: 'bg-violet-400',
    badgeClass: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
    icon: Brain
  },
  sentinel: {
    id: 'sentinel',
    name: 'Sentinel',
    fullTitle: 'JASPER Sentinel',
    tagline: 'Cybersecurity, Physical Security & OSINT Intelligence',
    verbs: 'Protects, monitors, investigates and analyses',
    accent: '#10B981',
    accentClass: 'text-emerald-400',
    bgClass: 'bg-emerald-500/10',
    borderClass: 'border-emerald-500/30',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    icon: Shield
  },
  argos_atlas: {
    id: 'argos_atlas',
    name: 'ARGOS ATLAS',
    fullTitle: 'ARGOS ATLAS Intelligence',
    tagline: 'Geospatial, Satellite & Public-Source Intelligence',
    verbs: 'Maps, tracks, monitors and investigates',
    accent: '#2DD4BF',
    accentClass: 'text-teal-400',
    bgClass: 'bg-teal-500/10',
    borderClass: 'border-teal-500/30',
    dotClass: 'bg-teal-400',
    badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
    icon: Compass
  }
};

export const OS3_TOOLS_REGISTRY = [
  // ── AGENT 1: AUTOMATION ────────────────────────────────────────────────────
  {
    id: 'codeStudio',
    agent: 'automation',
    group: 'Autonomous Coding',
    title: 'Code Studio & Terminal',
    desc: 'Code authoring, AI debugging, templates & fail-closed sandbox runner status.',
    level: 'L3',
    icon: FileCode,
    component: JasperCodeStudioApp,
    notice: 'Production code execution remains disabled fail-closed until a secured Docker/microVM sandbox runner is connected.'
  },
  {
    id: 'agentic',
    agent: 'automation',
    group: 'Autonomous Coding',
    title: 'Agentic Shell Actions',
    desc: 'Controlled tool execution, permission-gated actions & execution logs.',
    level: 'L3',
    icon: Terminal,
    component: AgenticActionsWidget
  },
  {
    id: 'pcHub',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'PC Command Center',
    desc: 'Workstation control, application launching, volume & system actions.',
    level: 'L2',
    icon: Monitor,
    component: PcMasterHubWidget
  },
  {
    id: 'pcCommand',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'PC Remote Controls',
    desc: 'Direct desktop commands, power controls & remote session actions.',
    level: 'L3',
    icon: Laptop,
    component: PcCommandCenterWidget
  },
  {
    id: 'devicesHub',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'Devices Ecosystem Hub',
    desc: 'Unified panel for paired PC, Android, Smart TV & connected devices.',
    level: 'L2',
    icon: Laptop,
    component: DevicesMasterHubWidget
  },
  {
    id: 'phoneControl',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'Android Device Link',
    desc: 'Authorized wireless ADB device pairing, notifications & actions.',
    level: 'L2',
    icon: Smartphone,
    component: PhoneControlWidget
  },
  {
    id: 'tvRemote',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'Smart TV & JioFiber STB',
    desc: 'LAN remote control, app switching & volume for authorized TVs/STB.',
    level: 'L2',
    icon: Tv,
    component: UniversalTvRemoteWidget
  },
  {
    id: 'smartHome',
    agent: 'automation',
    group: 'Desktop & Devices',
    title: 'Smart Home & IoT Matrix',
    desc: 'Authorized smart home & IoT device overview and controls.',
    level: 'L2',
    icon: Home,
    component: SmartHomeMatrixWidget
  },
  {
    id: 'automationBuilder',
    agent: 'automation',
    group: 'Workflows & Productivity',
    title: 'Workflow Automation Studio',
    desc: 'Build conditional triggers, routines & multi-step automations.',
    level: 'L2',
    icon: Workflow,
    component: AutomationBuilderWidget
  },
  {
    id: 'missionControl',
    agent: 'automation',
    group: 'Workflows & Productivity',
    title: 'Mission Control Tasks',
    desc: 'Cross-project tasks, operational tracker & routine coordination.',
    level: 'L1',
    icon: Layout,
    component: MissionControlWidget
  },
  {
    id: 'fileManager',
    agent: 'automation',
    group: 'Data & Files',
    title: 'File Explorer & Disk Manager',
    desc: 'Workspace-bounded file browsing, preview & disk telemetry.',
    level: 'L1',
    icon: HardDrive,
    component: JasperFileManagerApp
  },
  {
    id: 'browserAgent',
    agent: 'automation',
    group: 'Web Automation',
    title: 'Autonomous Web Browser Agent',
    desc: 'Guided web automation workflows & browser task runner.',
    level: 'L2',
    icon: Globe,
    component: BrowserAgentWidget
  },
  {
    id: 'jasperBrowser',
    agent: 'automation',
    group: 'Web Automation',
    title: 'JASPER Integrated Browser',
    desc: 'Built-in web navigation and preview workspace.',
    level: 'L1',
    icon: Compass,
    component: JasperBrowserApp
  },
  {
    id: 'socialAutoReply',
    agent: 'automation',
    group: 'Communication Automation',
    title: 'WhatsApp & Social Auto-Reply',
    desc: 'Contact rules, drafts, Busy Mode & authorized auto-reply sync.',
    level: 'L3',
    icon: MessageSquare,
    component: SocialAutoReplyWidget
  },
  {
    id: 'telephonyHub',
    agent: 'automation',
    group: 'Communication Automation',
    title: 'AI Telephony Receptionist',
    desc: 'Call screening, relay summaries & authorized Twilio integration.',
    level: 'L3',
    icon: PhoneForwarded,
    component: TelephonyReceptionistWidget
  },
  {
    id: 'skillsStore',
    agent: 'automation',
    group: 'Extensions',
    title: 'Modular Skills & Extensions',
    desc: 'Manage modular tools and assistant capability extensions.',
    level: 'L2',
    icon: Store,
    component: SkillsStoreWidget
  },

  // ── AGENT 2: INTELLIGENCE ──────────────────────────────────────────────────
  {
    id: 'personalAssistant',
    agent: 'intelligence',
    group: 'AI & Knowledge',
    title: 'Personal AI Companion',
    desc: 'Contextual reasoning, daily assistance & conversational tasks.',
    level: 'L1',
    icon: Bot,
    component: PersonalAssistantWidget
  },
  {
    id: 'agentHub',
    agent: 'intelligence',
    group: 'AI & Knowledge',
    title: 'AI Agent Hub',
    desc: 'Multi-agent planning, swarm status & tool inspection.',
    level: 'L1',
    icon: Brain,
    component: JasperAgentHubWidget
  },
  {
    id: 'aiMasterHub',
    agent: 'intelligence',
    group: 'AI & Knowledge',
    title: 'Model & Swarm Router',
    desc: 'Cloud Gemini / local Ollama routing & failover overview.',
    level: 'L1',
    icon: Sparkles,
    component: AiMasterHubWidget
  },
  {
    id: 'searchEngine',
    agent: 'intelligence',
    group: 'Knowledge & Research',
    title: 'AI Search Engine',
    desc: 'Web research, knowledge queries & cited summaries.',
    level: 'L1',
    icon: Search,
    component: JasperSearchApp
  },
  {
    id: 'aiNewsDigest',
    agent: 'intelligence',
    group: 'Knowledge & Research',
    title: 'AI News & Research Digest',
    desc: 'Curated intelligence summaries & technology updates.',
    level: 'L1',
    icon: Newspaper,
    component: AiNewsDigestWidget
  },
  {
    id: 'morningBriefing',
    agent: 'intelligence',
    group: 'Daily Assistant',
    title: 'Morning Executive Briefing',
    desc: 'Daily schedule, weather, alerts & spoken debrief.',
    level: 'L1',
    icon: Sun,
    component: MorningBriefingWidget
  },
  {
    id: 'weather',
    agent: 'intelligence',
    group: 'Daily Assistant',
    title: 'Weather & Atmospheric Intel',
    desc: 'Hyperlocal forecast, conditions & environmental alerts.',
    level: 'L1',
    icon: Sun,
    component: WeatherWidget
  },
  {
    id: 'notesPlanner',
    agent: 'intelligence',
    group: 'Everyday Productivity',
    title: 'Notes & Task Planner',
    desc: 'Markdown notes, checklists & daily planning.',
    level: 'L1',
    icon: BookOpen,
    component: JasperNotesPlannerApp
  },
  {
    id: 'calculator',
    agent: 'intelligence',
    group: 'Everyday Productivity',
    title: 'Scientific & Algebra Calculator',
    desc: 'Matrix math, unit conversions & equation solver.',
    level: 'L1',
    icon: Calculator,
    component: JasperCalculatorApp
  },
  {
    id: 'liveTranslation',
    agent: 'intelligence',
    group: 'Everyday Productivity',
    title: 'Live Translator',
    desc: 'Real-time multilingual text & speech translation.',
    level: 'L1',
    icon: Languages,
    component: LiveTranslationWidget
  },
  {
    id: 'focusMatrix',
    agent: 'intelligence',
    group: 'Everyday Productivity',
    title: 'Deep Work Focus Matrix',
    desc: 'Pomodoro sessions, binaural focus audio & flow tracking.',
    level: 'L1',
    icon: Headphones,
    component: FocusMatrixWidget
  },
  {
    id: 'habitMatrix',
    agent: 'intelligence',
    group: 'Everyday Productivity',
    title: 'Habit & Quest Matrix',
    desc: 'Daily streaks, goals & personal consistency tracking.',
    level: 'L1',
    icon: Trophy,
    component: HabitMatrixWidget
  },
  {
    id: 'imageStudio',
    agent: 'intelligence',
    group: 'Creative & 3D',
    title: 'Image Generator Studio',
    desc: 'Prompt-to-image synthesis using configured generation APIs.',
    level: 'L1',
    icon: Palette,
    component: ImageGeneratorWidget
  },
  {
    id: 'videoStudio',
    agent: 'intelligence',
    group: 'Creative & 3D',
    title: 'AI Video & YouTube Studio',
    desc: 'Scripting, procedural motion clips, thumbnails & workflow.',
    level: 'L1',
    icon: Video,
    component: JasperVideoStudioApp
  },
  {
    id: 'hologramStudio',
    agent: 'intelligence',
    group: 'Creative & 3D',
    title: '3D Hologram Studio',
    desc: 'Interactive Three.js 3D viewer, presets & visual models.',
    level: 'L1',
    icon: Box,
    component: HolographicAnswerModal
  },
  {
    id: 'blenderStudio',
    agent: 'intelligence',
    group: 'Creative & 3D',
    title: 'Blender 3D Bridge',
    desc: 'Local Blender script generation, GLTF/GLB viewing & export.',
    level: 'L2',
    icon: Box,
    component: BlenderStudioModal
  },
  {
    id: 'musicHub',
    agent: 'intelligence',
    group: 'Entertainment & Lifestyle',
    title: 'Music & Audio Hub',
    desc: 'Curated soundscapes, playback controls & Spotify bridge.',
    level: 'L1',
    icon: Music,
    component: MusicMasterHubWidget
  },
  {
    id: 'mediaPlayer',
    agent: 'intelligence',
    group: 'Entertainment & Lifestyle',
    title: 'System Media Controller',
    desc: 'Live playback telemetry and media controls.',
    level: 'L1',
    icon: Music,
    component: MediaControllerWidget
  },
  {
    id: 'sportsHub',
    agent: 'intelligence',
    group: 'Entertainment & Lifestyle',
    title: 'Sports Intelligence Hub',
    desc: 'Live football, cricket & sports scores and stats.',
    level: 'L1',
    icon: Trophy,
    component: SportsHubWidget
  },
  {
    id: 'payVault',
    agent: 'intelligence',
    group: 'Finance & Learning',
    title: 'Budget & Savings Vault',
    desc: 'Expense tracking, budgets, subscriptions & savings insights.',
    level: 'L1',
    icon: Wallet,
    component: PaymentBalanceWidget
  },
  {
    id: 'marketIntel',
    agent: 'intelligence',
    group: 'Finance & Learning',
    title: 'Stocks & Crypto Education',
    desc: 'Market monitoring & educational analytics (no auto-trading).',
    level: 'L1',
    icon: TrendingUp,
    component: MarketIntelWidget
  },
  {
    id: 'healthHub',
    agent: 'intelligence',
    group: 'Health & Fitness',
    title: 'Health & Fitband Assistant',
    desc: 'Activity tracking, wellness metrics & fitness progress.',
    level: 'L1',
    icon: Heart,
    component: HealthFitbandWidget
  },
  {
    id: 'aiCostSentinel',
    agent: 'intelligence',
    group: 'AI & Knowledge',
    title: 'LLM Token & Cost Monitor',
    desc: 'Track AI model token usage and quota posture.',
    level: 'L1',
    icon: Zap,
    component: AiCostSentinelWidget
  },
  {
    id: 'userManual',
    agent: 'intelligence',
    group: 'AI & Knowledge',
    title: 'JASPER Master Guide',
    desc: 'System documentation, shortcuts & architecture guide.',
    level: 'L1',
    icon: BookOpen,
    component: UserManualWidget
  },

  // ── AGENT 3: SENTINEL ──────────────────────────────────────────────────────
  {
    id: 'securityCenter',
    agent: 'sentinel',
    group: 'Cybersecurity',
    title: 'Security Center & Biometrics',
    desc: 'Biometric lock, trusted devices, encryption & access shield.',
    level: 'L3',
    icon: Shield,
    component: SecurityCenterWidget
  },
  {
    id: 'networkRadar',
    agent: 'sentinel',
    group: 'Cybersecurity',
    title: 'LAN Network Radar',
    desc: 'Authorized local network discovery & device monitoring.',
    level: 'L1',
    icon: Radio,
    component: NetworkRadarWidget
  },
  {
    id: 'hardwareHud',
    agent: 'sentinel',
    group: 'Hardware Security',
    title: 'Hardware Health HUD',
    desc: 'CPU, memory, thermal telemetry & hardware anomalies.',
    level: 'L1',
    icon: Cpu,
    component: HardwareHudWidget
  },
  {
    id: 'diagnostics',
    agent: 'sentinel',
    group: 'Hardware Security',
    title: 'System Diagnostics',
    desc: 'Live backend latency, uptime & runtime diagnostics.',
    level: 'L1',
    icon: Activity,
    component: DiagnosticWidget
  },
  {
    id: 'analytics',
    agent: 'sentinel',
    group: 'Hardware Security',
    title: 'Security & System Analytics',
    desc: 'Operational metrics, usage trends & telemetry insights.',
    level: 'L1',
    icon: BarChart3,
    component: AnalyticsWidget
  },
  {
    id: 'phoneSentinel',
    agent: 'sentinel',
    group: 'Personal Safety',
    title: 'Phone Sentinel & Alerts',
    desc: 'Emergency push alerts, lost-device & offline safety.',
    level: 'L2',
    icon: ShieldAlert,
    component: PhoneSentinelWidget
  },
  {
    id: 'cameras',
    agent: 'sentinel',
    group: 'Camera Intelligence',
    title: 'Authorized CCTV & Traffic Cameras',
    desc: 'Consent-gated webcam, user-owned CCTV & official public traffic feeds.',
    level: 'L2',
    icon: Camera,
    component: CameraIntelligencePanel
  },
  {
    id: 'intelligenceHub',
    agent: 'sentinel',
    group: 'OSINT & Geospatial',
    title: 'OSINT Intelligence Center',
    desc: 'Public OSINT research, satellite imagery, NDVI, wildfires & reports.',
    level: 'L1',
    icon: Globe,
    component: IntelligenceCommandCenterWidget
  },
  {
    id: 'argosAtlas',
    agent: 'sentinel',
    group: 'OSINT & Geospatial',
    title: 'ARGOS ATLAS Global Map',
    desc: 'Interactive satellite map, GPS analysis, routes & geospatial recon.',
    level: 'L1',
    icon: Compass,
    component: (props) => React.createElement(MapsWidget, { ...props, initialTab: 'argos' })
  }
];

export const SHARED_SYSTEM_COMPONENTS = {
  MemoryDashboardWidget,
  JasperFileManagerApp,
  SiriWidgetSettingsModal,
  MapsWidget,
  IntelligenceCommandCenterWidget,
  ImageGeneratorWidget,
  JasperVideoStudioApp,
  HolographicAnswerModal,
  BlenderStudioModal
};

export function getToolsByAgent(agentId) {
  return OS3_TOOLS_REGISTRY.filter(t => t.agent === agentId);
}

export function getToolById(toolId) {
  return OS3_TOOLS_REGISTRY.find(t => t.id === toolId) || null;
}
