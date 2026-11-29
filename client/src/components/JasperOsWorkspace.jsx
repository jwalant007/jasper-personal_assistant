import React, { useState, useEffect, useRef } from 'react';
import {
  Globe,
  Shield,
  Cpu,
  Terminal,
  Activity,
  Wifi,
  Battery,
  Radio,
  Search,
  Mic,
  MicOff,
  Play,
  Pause,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Layers,
  Settings,
  Database,
  Sparkles,
  Code,
  Smartphone,
  Tv,
  Users,
  TrendingUp,
  Compass,
  Lock,
  Unlock,
  FileText,
  Volume2,
  VolumeX,
  ExternalLink,
  ChevronRight,
  Send,
  Zap,
  Clock,
  Check,
  X
} from 'lucide-react';
import { getApiBase } from '../utils/apiConfig';

export default function JasperOsWorkspace({ onClose }) {
  // Navigation: 'home' | 'core' | 'automation' | 'security' | 'lifestyle' | 'devices' | 'memory' | 'atlas' | 'creative' | 'finance' | 'settings'
  const [activeTab, setActiveTab] = useState('home');
  const [systemHealth, setSystemHealth] = useState(null);
  const [devices, setDevices] = useState([]);
  const [memories, setMemories] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatLog, setChatLog] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [pendingApproval, setPendingApproval] = useState(null);
  const [isListening, setIsListening] = useState(false);
  const [speechSynthesisActive, setSpeechSynthesisActive] = useState(false);
  const [isFloatingMode, setIsFloatingMode] = useState(false);
  const [searchFilter, setSearchFilter] = useState('');
  const [configData, setConfigData] = useState(null);
  const [activeTheme, setActiveTheme] = useState('dark');
  const [atlasData, setAtlasData] = useState(null);

  // Audio / Speech Synthesis Ref
  const recognitionRef = useRef(null);
  const chatEndRef = useRef(null);

  // Fetch initial telemetry
  useEffect(() => {
    fetchHealth();
    fetchDevices();
    fetchMemories();
    fetchConfig();
    const interval = setInterval(fetchHealth, 10000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [chatLog]);

  const apiRequest = async (path, options = {}) => {
    const token = localStorage.getItem('jasper_auth_token') || 'jasper-dev-token';
    const res = await fetch(`${getApiBase()}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        'x-jasper-token': token,
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: `HTTP ${res.status}` }));
      throw new Error(err.detail || `HTTP ${res.status}`);
    }
    return res.json();
  };

  const fetchHealth = async () => {
    try {
      const data = await apiRequest('/api/system/health');
      setSystemHealth(data);
    } catch (e) {
      console.warn('[JASPER OS] Health poll warning:', e.message);
    }
  };

  const fetchDevices = async () => {
    try {
      const data = await apiRequest('/api/devices');
      setDevices(data.devices || []);
    } catch (e) {
      console.warn('[JASPER OS] Device poll error:', e.message);
    }
  };

  const fetchMemories = async () => {
    try {
      const data = await apiRequest('/api/memory');
      setMemories(data.memories || []);
    } catch (e) {
      console.warn('[JASPER OS] Memory fetch error:', e.message);
    }
  };

  const fetchConfig = async () => {
    try {
      const data = await apiRequest('/api/config');
      setConfigData(data);
    } catch (e) {
      console.warn('[JASPER OS] Config fetch error:', e.message);
    }
  };

  const handleSendMessage = async (text = chatInput) => {
    const query = text.trim();
    if (!query) return;

    setChatLog(prev => [...prev, { role: 'user', content: query, time: new Date().toLocaleTimeString() }]);
    setChatInput('');
    setIsProcessing(true);

    try {
      const res = await apiRequest('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: query })
      });

      if (res.status === 'awaiting_confirmation') {
        const sub = res.subtasks?.find(s => s.status === 'awaiting_confirmation');
        setPendingApproval({
          token: sub?.confirmation_token,
          action: sub?.action,
          agent: sub?.assigned_agent,
          description: sub?.description,
          message: res.final_response
        });
      }

      setChatLog(prev => [
        ...prev,
        {
          role: 'assistant',
          content: res.final_response || 'Directive executed across subsystem nodes.',
          plan: res,
          time: new Date().toLocaleTimeString()
        }
      ]);

      if (speechSynthesisActive && res.final_response) {
        speakResponse(res.final_response);
      }
    } catch (e) {
      setChatLog(prev => [
        ...prev,
        { role: 'system', content: `Execution Error: ${e.message}`, time: new Date().toLocaleTimeString() }
      ]);
    } finally {
      setIsProcessing(false);
      fetchHealth();
      fetchMemories();
    }
  };

  const handleApproveAction = async () => {
    if (!pendingApproval?.token) return;
    try {
      await apiRequest('/api/permissions/confirm', {
        method: 'POST',
        body: JSON.stringify({ token: pendingApproval.token })
      });
      const token = pendingApproval.token;
      setPendingApproval(null);

      // Re-invoke with confirmed token
      setIsProcessing(true);
      const res = await apiRequest('/api/chat', {
        method: 'POST',
        body: JSON.stringify({ message: `Resume operation with authorization token: ${token}`, confirmation_token: token })
      });
      setChatLog(prev => [
        ...prev,
        { role: 'assistant', content: res.final_response || 'Authorized operation executed.', time: new Date().toLocaleTimeString() }
      ]);
    } catch (e) {
      alert(`Approval Error: ${e.message}`);
    } finally {
      setIsProcessing(false);
    }
  };

  const toggleVoice = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
    } else {
      const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SpeechRec) {
        alert('Web Speech API not supported in this browser.');
        return;
      }
      const rec = new SpeechRec();
      rec.continuous = false;
      rec.interimResults = false;
      rec.lang = 'en-US';
      rec.onresult = (e) => {
        const transcript = e.results[0][0].transcript;
        setIsListening(false);
        handleSendMessage(transcript);
      };
      rec.onerror = () => setIsListening(false);
      rec.onend = () => setIsListening(false);
      rec.start();
      recognitionRef.current = rec;
      setIsListening(true);
    }
  };

  const speakResponse = (text) => {
    if (!window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const clean = text.replace(/[*#_`]/g, '');
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.05;
    utter.pitch = 0.95;
    window.speechSynthesis.speak(utter);
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-slate-100 font-sans select-none overflow-hidden border border-cyan-500/30 shadow-2xl backdrop-blur-2xl">
      {/* ── TOP TACTICAL NAVIGATION BAR ────────────────────────────────────── */}
      <header className="h-14 border-b border-cyan-500/20 bg-slate-900/90 px-4 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/20 border border-cyan-400/50 flex items-center justify-center animate-pulse">
            <Globe className="w-4 h-4 text-cyan-400" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-orbitron font-black text-sm tracking-widest text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 via-sky-300 to-blue-400">
                J.A.S.P.E.R. OS
              </span>
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-950 border border-cyan-500/40 text-cyan-300 font-mono">
                v2.0 PROD
              </span>
            </div>
            <p className="text-[9px] text-slate-400 font-mono hidden sm:block">
              Intelligent Personal AI Operating Environment
            </p>
          </div>
        </div>

        {/* Central HUD Status Telemetry */}
        <div className="hidden md:flex items-center gap-4 text-xs font-mono text-slate-300">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/80 border border-slate-700">
            <Activity className="w-3.5 h-3.5 text-emerald-400 animate-spin" />
            <span className="text-[10px] text-slate-400">CORE:</span>
            <span className="text-emerald-400 font-bold">{systemHealth?.status || 'ONLINE'}</span>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/80 border border-slate-700">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span className="text-[10px] text-slate-400">MODEL:</span>
            <span className="text-cyan-300 font-bold">{systemHealth?.active_model || 'Gemini 2.5'}</span>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-800/80 border border-slate-700">
            <Radio className="w-3.5 h-3.5 text-blue-400" />
            <span className="text-[10px] text-slate-400">DEVICES:</span>
            <span className="text-blue-300 font-bold">{devices.length} Connected</span>
          </div>
        </div>

        {/* Right Action Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={toggleVoice}
            className={`p-2 rounded-lg border transition-all flex items-center gap-1 text-xs font-mono ${
              isListening
                ? 'bg-rose-500/30 border-rose-400 text-rose-300 animate-pulse'
                : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
            }`}
            title="Toggle Voice Activation"
          >
            {isListening ? <Mic className="w-4 h-4 text-rose-400" /> : <MicOff className="w-4 h-4" />}
          </button>

          <button
            onClick={() => setSpeechSynthesisActive(!speechSynthesisActive)}
            className={`p-2 rounded-lg border transition-all text-xs font-mono ${
              speechSynthesisActive
                ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
            title="Speech Audio Synthesizer Output"
          >
            {speechSynthesisActive ? <Volume2 className="w-4 h-4 text-cyan-300" /> : <VolumeX className="w-4 h-4" />}
          </button>

          {onClose && (
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800 hover:bg-rose-900/50 border border-slate-700 hover:border-rose-500/50 text-slate-300 hover:text-rose-200 transition-all text-xs font-bold"
            >
              ✕
            </button>
          )}
        </div>
      </header>

      {/* ── MAIN WORKSPACE BODY ────────────────────────────────────────────── */}
      <div className="flex-1 flex overflow-hidden">
        {/* Left Side Navigation Matrix */}
        <aside className="w-16 md:w-56 border-r border-slate-800 bg-slate-900/60 p-2 flex flex-col gap-1 shrink-0 overflow-y-auto custom-scrollbar">
          {[
            { id: 'home', label: 'Dashboard', icon: Globe },
            { id: 'core', label: 'Jasper Core', icon: Terminal },
            { id: 'automation', label: 'Automation & Code', icon: Code },
            { id: 'security', label: 'Security & Sentry', icon: Shield },
            { id: 'lifestyle', label: 'Lifestyle Companion', icon: Sparkles },
            { id: 'devices', label: 'Device Hub', icon: Smartphone },
            { id: 'memory', label: 'Memory Center', icon: Database },
            { id: 'atlas', label: 'Argos Atlas', icon: Compass },
            { id: 'creative', label: 'Creative Studio', icon: Layers },
            { id: 'finance', label: 'Financial Center', icon: TrendingUp },
            { id: 'settings', label: 'Settings', icon: Settings },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-mono transition-all ${
                  active
                    ? 'bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 shadow-md shadow-cyan-500/10'
                    : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
                }`}
                title={item.label}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-cyan-400' : 'text-slate-500'}`} />
                <span className="hidden md:inline truncate">{item.label}</span>
              </button>
            );
          })}
        </aside>

        {/* Center Workspace Content Area */}
        <main className="flex-1 flex flex-col overflow-hidden bg-slate-950 p-4 overflow-y-auto custom-scrollbar">
          {/* TAB 1: DASHBOARD OVERVIEW */}
          {activeTab === 'home' && (
            <div className="space-y-4 max-w-6xl mx-auto w-full">
              {/* Agent Trio Cockpit */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Agent 01 */}
                <div className="p-4 rounded-2xl bg-slate-900/70 border border-cyan-500/30 relative overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] font-mono text-cyan-400 tracking-widest">AGENT 01</span>
                      <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                    </div>
                    <h3 className="font-bold text-sm text-slate-100 font-orbitron">AUTOMATION & ENG</h3>
                    <p className="text-xs text-slate-400 mt-1">Autonomous coding sandbox, device coordination, workflow DAGs.</p>
                  </div>
                  <button
                    onClick={() => setActiveTab('automation')}
                    className="mt-4 px-3 py-1.5 rounded-lg bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 text-xs font-mono flex items-center justify-between"
                  >
                    Open Cockpit <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Agent 02 */}
                <div className="p-4 rounded-2xl bg-slate-900/70 border border-emerald-500/30 relative overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] font-mono text-emerald-400 tracking-widest">AGENT 02</span>
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    </div>
                    <h3 className="font-bold text-sm text-slate-100 font-orbitron">SECURITY & INTEL</h3>
                    <p className="text-xs text-slate-400 mt-1">Cyber Sentry, OSINT ARGOS ATLAS, health metrics, and savings audit.</p>
                  </div>
                  <button
                    onClick={() => setActiveTab('security')}
                    className="mt-4 px-3 py-1.5 rounded-lg bg-emerald-950 hover:bg-emerald-900 border border-emerald-500/40 text-emerald-300 text-xs font-mono flex items-center justify-between"
                  >
                    Open Cockpit <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Agent 03 */}
                <div className="p-4 rounded-2xl bg-slate-900/70 border border-blue-500/30 relative overflow-hidden flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] font-mono text-blue-400 tracking-widest">AGENT 03</span>
                      <span className="w-2 h-2 rounded-full bg-blue-400" />
                    </div>
                    <h3 className="font-bold text-sm text-slate-100 font-orbitron">LIFESTYLE & MEDIA</h3>
                    <p className="text-xs text-slate-400 mt-1">Assistant conversation, messaging auto-reply, media, and market tutor.</p>
                  </div>
                  <button
                    onClick={() => setActiveTab('lifestyle')}
                    className="mt-4 px-3 py-1.5 rounded-lg bg-blue-950 hover:bg-blue-900 border border-blue-500/40 text-blue-300 text-xs font-mono flex items-center justify-between"
                  >
                    Open Cockpit <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Quick Actions & Live Device Snapshot */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800">
                  <h4 className="text-xs font-mono text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-cyan-400" /> Registered Device Matrix ({devices.length})
                  </h4>
                  <div className="space-y-2">
                    {devices.map(d => (
                      <div key={d.device_id} className="p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/60 flex items-center justify-between text-xs">
                        <div>
                          <div className="font-bold text-slate-200">{d.name}</div>
                          <div className="text-[10px] text-slate-400 font-mono">{d.category.toUpperCase()} • IP: {d.ip_address || 'LAN Linked'}</div>
                        </div>
                        <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                          {d.status.toUpperCase()}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800">
                  <h4 className="text-xs font-mono text-slate-400 uppercase tracking-widest mb-3 flex items-center gap-2">
                    <Terminal className="w-4 h-4 text-amber-400" /> Executive Directives & Quick Triggers
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                    {[
                      'Run system security audit',
                      'Check device battery levels',
                      'Show ARGOS satellite imagery',
                      'Audit monthly subscriptions',
                      'Draft auto-reply message',
                      'Explain market technical analysis'
                    ].map(trigger => (
                      <button
                        key={trigger}
                        onClick={() => handleSendMessage(trigger)}
                        className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700 text-left text-slate-300 hover:text-white transition-all truncate"
                      >
                        ▶ {trigger}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: JASPER CORE & ORCHESTRATION CONSOLE */}
          {activeTab === 'core' && (
            <div className="flex-1 flex flex-col space-y-4 max-w-4xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/70 border border-cyan-500/30">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-sm font-orbitron text-cyan-300">JASPER CORE ORCHESTRATOR</h3>
                    <p className="text-xs text-slate-400 font-mono">Central Task Decomposition & 3-Tier Security Policy Gate</p>
                  </div>
                  <span className="px-2 py-1 rounded bg-cyan-950 border border-cyan-500/40 text-cyan-400 text-xs font-mono">
                    L1/L2/L3 Active
                  </span>
                </div>
              </div>

              {/* Chat / Terminal Log */}
              <div className="flex-1 min-h-[350px] p-4 rounded-2xl bg-slate-900/50 border border-slate-800 overflow-y-auto space-y-3 custom-scrollbar">
                {chatLog.length === 0 ? (
                  <div className="text-center py-16 text-slate-500 font-mono text-xs">
                    J.A.S.P.E.R. Core ready. Enter natural-language instructions or click voice to orchestrate agents.
                  </div>
                ) : (
                  chatLog.map((msg, i) => (
                    <div
                      key={i}
                      className={`p-3 rounded-xl max-w-[85%] text-xs ${
                        msg.role === 'user'
                          ? 'ml-auto bg-cyan-950/60 border border-cyan-500/40 text-cyan-100'
                          : msg.role === 'system'
                          ? 'mx-auto bg-rose-950/60 border border-rose-500/40 text-rose-200'
                          : 'bg-slate-800/80 border border-slate-700 text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-1">
                        <span>{msg.role.toUpperCase()}</span>
                        <span>{msg.time}</span>
                      </div>
                      <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Interactive Input Box */}
              <div className="flex gap-2">
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && handleSendMessage()}
                  placeholder="Ask JASPER Core to orchestrate code, devices, security, or lifestyle..."
                  className="flex-1 px-4 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono text-slate-100 outline-none focus:border-cyan-400"
                />
                <button
                  onClick={() => handleSendMessage()}
                  disabled={isProcessing}
                  className="px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-bold font-mono transition-all flex items-center gap-2"
                >
                  {isProcessing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  SEND
                </button>
              </div>
            </div>
          )}

          {/* TAB 3: AGENT 01 - AUTOMATION & ENGINEERING */}
          {activeTab === 'automation' && (
            <div className="space-y-4 max-w-5xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-cyan-500/40">
                <h3 className="font-bold text-sm text-cyan-300 font-orbitron">AGENT 01: AUTOMATION & ENGINEERING</h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">Software Development Pipeline, Universal Device Bridge & Automation DAGs</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-cyan-400 tracking-wider mb-2 flex items-center gap-2">
                    <Code className="w-4 h-4" /> Autonomous Software Pipeline
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Isolated code generation, test harness execution, and continuous debugging.</p>
                  <button
                    onClick={() => handleSendMessage('Build a modular REST API client in Python with retry logic and unit tests')}
                    className="w-full py-2 rounded-xl bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 text-xs font-mono"
                  >
                    Run Autonomous Coding Pipeline Test
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-cyan-400 tracking-wider mb-2 flex items-center gap-2">
                    <Tv className="w-4 h-4" /> Universal Device Control
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Paired with Living Room STB (192.168.29.230) & Android ADB Subsystem.</p>
                  <button
                    onClick={() => handleSendMessage('Send wake-on-lan packet and verify STB connection')}
                    className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono"
                  >
                    Verify Device Subsystem Handshake
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 4: AGENT 02 - SECURITY & INTELLIGENCE */}
          {activeTab === 'security' && (
            <div className="space-y-4 max-w-5xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-emerald-500/40">
                <h3 className="font-bold text-sm text-emerald-300 font-orbitron">AGENT 02: SECURITY & INTELLIGENCE</h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">Cyber Sentry, ARGOS ATLAS Geospatial Hub, Digital Health & Money Savings</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-emerald-400 tracking-wider mb-2 flex items-center gap-2">
                    <Shield className="w-4 h-4" /> Cybersecurity Sentinel
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Firewall status active. Real-time audit log of local ports and inbound requests.</p>
                  <button
                    onClick={() => handleSendMessage('Run full cybersecurity vulnerability audit on active host interfaces')}
                    className="w-full py-2 rounded-xl bg-emerald-950 hover:bg-emerald-900 border border-emerald-500/40 text-emerald-300 text-xs font-mono"
                  >
                    Initiate Security Vulnerability Audit
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-emerald-400 tracking-wider mb-2 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4" /> Money-Saving Intelligence
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Subscription anomaly detection and monthly budget optimization suggestions.</p>
                  <button
                    onClick={() => handleSendMessage('Analyze my active subscriptions and suggest budget optimizations')}
                    className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono"
                  >
                    Run Savings Intelligence Audit
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: AGENT 03 - LIFESTYLE & ENTERTAINMENT */}
          {activeTab === 'lifestyle' && (
            <div className="space-y-4 max-w-5xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-blue-500/40">
                <h3 className="font-bold text-sm text-blue-300 font-orbitron">AGENT 03: LIFESTYLE & COMPANION</h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">Conversational Assistant, Smart Messaging Auto-Reply, Media & Financial Tutor</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-blue-400 tracking-wider mb-2 flex items-center gap-2">
                    <Users className="w-4 h-4" /> Smart Messaging & Auto-Reply
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Configure whitelist rules and draft context-aware replies when busy.</p>
                  <button
                    onClick={() => handleSendMessage('Activate smart auto-reply mode for incoming client messages')}
                    className="w-full py-2 rounded-xl bg-blue-950 hover:bg-blue-900 border border-blue-500/40 text-blue-300 text-xs font-mono"
                  >
                    Configure Messaging Auto-Reply
                  </button>
                </div>

                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
                  <h4 className="text-xs font-mono text-blue-400 tracking-wider mb-2 flex items-center gap-2">
                    <TrendingUp className="w-4 h-4" /> Stock & Crypto Learning Tutor
                  </h4>
                  <p className="text-xs text-slate-400 mb-3">Structured, non-trading educational paths for technical and fundamental analysis.</p>
                  <button
                    onClick={() => handleSendMessage('Teach me the basics of technical analysis with moving averages and RSI')}
                    className="w-full py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono"
                  >
                    Start Market Education Lesson
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ARGOS ATLAS */}
          {activeTab === 'atlas' && (
            <div className="space-y-4 max-w-5xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-cyan-500/40">
                <h3 className="font-bold text-sm text-cyan-300 font-orbitron">ARGOS ATLAS — GEOSPATIAL INTELLIGENCE</h3>
                <p className="text-xs text-slate-400 font-mono mt-0.5">Open-Source Satellite & Geographic Analysis (NASA GIBS, Overpass, Open-Meteo)</p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
                <div className="text-xs text-slate-300 font-mono">
                  ARGOS ATLAS provides lawful open-source satellite overlays, coordinate conversion (DMS, MGRS, UTM, Geohash),
                  and infrastructure mapping. No classified or unauthorized data sources are accessed.
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => handleSendMessage('Show satellite analysis of Ahmedabad coordinates with NASA GIBS true color layer')}
                    className="px-4 py-2 rounded-xl bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 text-xs font-mono"
                  >
                    Analyze Ahmedabad Coordinates
                  </button>
                  <button
                    onClick={() => handleSendMessage('Generate an open-source geospatial report for New Delhi infrastructure')}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-mono"
                  >
                    Generate OSINT Geospatial Report
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 7: MEMORY CENTER */}
          {activeTab === 'memory' && (
            <div className="space-y-4 max-w-5xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-700 flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-sm text-slate-100 font-orbitron">SHARED MEMORY REPOSITORY</h3>
                  <p className="text-xs text-slate-400 font-mono">Multi-Agent Knowledge Base & Isolated Health Vault</p>
                </div>
                <button
                  onClick={fetchMemories}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono text-cyan-400 flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>

              <div className="space-y-2">
                {memories.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 font-mono text-xs">No memories stored yet.</div>
                ) : (
                  memories.map((m) => (
                    <div key={m.id} className="p-3 rounded-xl bg-slate-900/60 border border-slate-800 flex items-start justify-between gap-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-bold text-slate-200">{m.key}</span>
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-mono bg-cyan-950 text-cyan-300 border border-cyan-800">
                            {m.category}
                          </span>
                          <span className="text-[10px] text-slate-500 font-mono">by {m.author_agent}</span>
                        </div>
                        <div className="text-slate-400 font-mono text-[11px] truncate max-w-xl">
                          {typeof m.value === 'object' ? JSON.stringify(m.value) : String(m.value)}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* TAB 8: SETTINGS */}
          {activeTab === 'settings' && (
            <div className="space-y-4 max-w-4xl mx-auto w-full">
              <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-700">
                <h3 className="font-bold text-sm text-slate-100 font-orbitron">SETTINGS & CONFIGURATION</h3>
                <p className="text-xs text-slate-400 font-mono">Manage AI providers, local Ollama endpoints, and security policies.</p>
              </div>

              {configData && (
                <div className="p-4 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4 text-xs font-mono">
                  <div>
                    <span className="text-slate-400 block mb-1">PRIMARY AI PROVIDER</span>
                    <span className="font-bold text-cyan-300 uppercase">{configData.ai?.provider} ({configData.ai?.model_name})</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-1">LOCAL OLLAMA URL</span>
                    <span className="text-slate-300">{configData.ai?.local_ollama_url}</span>
                  </div>
                  <div>
                    <span className="text-slate-400 block mb-1">ACTIVE SPECIALISED AGENTS</span>
                    <span className="text-emerald-400">{configData.active_agents?.join(' • ')}</span>
                  </div>
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* ── LEVEL 2 / LEVEL 3 CONFIRMATION MODAL ───────────────────────────── */}
      {pendingApproval && (
        <div className="absolute inset-0 z-50 bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-4">
          <div className="w-full max-w-md p-6 rounded-2xl bg-slate-900 border border-amber-500/50 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-400 animate-pulse">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div>
                <h3 className="font-bold text-sm font-orbitron text-amber-300">AUTHORIZATION REQUIRED</h3>
                <p className="text-[10px] text-slate-400 font-mono">Level 2 / Level 3 Safety Confirmation Gate</p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-800/80 border border-slate-700 text-xs font-mono space-y-1.5">
              <div className="text-slate-300 font-semibold">{pendingApproval.message}</div>
              <div className="text-[10px] text-slate-400">Action: <span className="text-amber-300">{pendingApproval.action}</span></div>
              <div className="text-[10px] text-slate-400">Agent: <span className="text-cyan-300">{pendingApproval.agent}</span></div>
            </div>

            <div className="flex gap-2 justify-end">
              <button
                onClick={() => setPendingApproval(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-mono transition-all"
              >
                Reject & Abort
              </button>
              <button
                onClick={handleApproveAction}
                className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 text-xs font-bold font-mono transition-all flex items-center gap-1.5"
              >
                <Check className="w-4 h-4" /> Approve Execution
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
