import React, { createContext, useContext, useState, useEffect } from 'react';
import geminiClient from '../utils/geminiClient';
import { getServerIp } from '../utils/apiConfig.js';
import { getPhoneBrainMode } from '../utils/mobileBrain.js';

const JasperAppContext = createContext(null);

export function JasperAppProvider({ children }) {
  // Theme State (Modern Obsidian Bento & Frosted Glass Default)
  const [currentTheme, setCurrentTheme] = useState(() => {
    const saved = localStorage.getItem('jasper_theme');
    if (!saved || saved === 'matte-gold' || saved === 'obsidian-gold') {
      try { localStorage.setItem('jasper_theme', 'obsidian-modern'); } catch(_) {}
      return 'obsidian-modern';
    }
    return saved;
  });

  useEffect(() => {
    localStorage.setItem('jasper_theme', currentTheme);
    document.documentElement.setAttribute('data-theme', currentTheme);
  }, [currentTheme]);

  // AI Assistant Operational State
  const [jasperState, setJasperState] = useState('idle'); // idle | listening | processing | speaking
  const [speakingText, setSpeakingText] = useState('');
  const [voiceTranscript, setVoiceTranscript] = useState('');
  const [showAudioPage, setShowAudioPage] = useState(false);

  // Security & Lock State — keep unlocked across refreshes ONLY when a real server token is present
  const [isLocked, setIsLocked] = useState(() => {
    try {
      const authed = localStorage.getItem('jasper_is_authenticated') === 'true';
      const tok = (localStorage.getItem('jasper_auth_token') || '').trim();
      return !(authed && tok && tok !== 'jasper');
    } catch {
      return true;
    }
  });

  // Validate saved token against backend once on mount (only lock on explicit 401, never on network/cold-start errors)
  useEffect(() => {
    let cancelled = false;
    try {
      const authed = localStorage.getItem('jasper_is_authenticated') === 'true';
      const tok = (localStorage.getItem('jasper_auth_token') || '').trim();
      if (!authed || !tok || tok === 'jasper') return;
      fetch('/api/core/health')
        .then((res) => {
          if (!cancelled && res.status === 401) {
            try {
              localStorage.removeItem('jasper_is_authenticated');
              localStorage.removeItem('jasper_auth_token');
            } catch {}
            setIsLocked(true);
          }
        })
        .catch(() => {});
    } catch {}
    return () => { cancelled = true; };
  }, []);
  const [biometricMode, setBiometricMode] = useState('idle'); // idle | face_scan | voice_scan | success | failed | face_enroll
  const [lastScanMode, setLastScanMode] = useState(null);
  const [scanStatusText, setScanStatusText] = useState('');
  const [scanProgress, setScanProgress] = useState(0);

  // Reminders & Clock Tick
  const [reminders, setReminders] = useState([]);
  const [showReminderAlert, setShowReminderAlert] = useState(null);
  const [tick, setTick] = useState(0);

  // Layout & Device View
  const [viewMode, setViewMode] = useState(() => {
    // If on a laptop/desktop screen (>= 1024px), automatically force and reset to 'pc' mode
    if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
      try { localStorage.setItem('jasper_view_mode', 'pc'); } catch(_) {}
      return 'pc';
    }
    return localStorage.getItem('jasper_view_mode') || 'pc'; // 'pc' | 'mobile'
  });
  const [isMobileScreen, setIsMobileScreen] = useState(false);

  useEffect(() => {
    localStorage.setItem('jasper_view_mode', viewMode);
  }, [viewMode]);

  // AI Providers & Brain Settings (Clean Dual Architecture: Cloud Gemini & Local Ollama)
  const [apiKey, setApiKey] = useState(geminiClient.apiKey);
  const [aiProvider, setAiProvider] = useState(() => geminiClient.provider || 'gemini');
  const [ollamaModel, setOllamaModel] = useState(() => geminiClient.ollamaModel || 'llama3.2:latest');
  const [availableOllamaModels, setAvailableOllamaModels] = useState(['llama3.2:latest', 'llama3.2', 'qwen2.5', 'mistral', 'gemma2']);
  const [serverIp, setServerIpState] = useState(getServerIp);
  const [isPhoneBrainMode, setIsPhoneBrainModeState] = useState(() => getPhoneBrainMode());

  useEffect(() => {
    geminiClient.fetchLocalOllamaModels().then(models => {
      if (models && models.length > 0) {
        setAvailableOllamaModels(models);
        if (models.includes('llama3.2:latest')) {
          setOllamaModel('llama3.2:latest');
        } else {
          setOllamaModel(models[0]);
        }
      }
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const handleBrainChange = (e) => {
      if (e?.detail?.enabled !== undefined) {
        setIsPhoneBrainModeState(e.detail.enabled);
      }
    };
    window.addEventListener('jasper_phone_brain_change', handleBrainChange);
    return () => window.removeEventListener('jasper_phone_brain_change', handleBrainChange);
  }, []);

  const value = {
    // Theme
    currentTheme,
    setCurrentTheme,
    // Assistant state
    jasperState,
    setJasperState,
    speakingText,
    setSpeakingText,
    voiceTranscript,
    setVoiceTranscript,
    showAudioPage,
    setShowAudioPage,
    // Security & Lock
    isLocked,
    setIsLocked,
    biometricMode,
    setBiometricMode,
    lastScanMode,
    setLastScanMode,
    scanStatusText,
    setScanStatusText,
    scanProgress,
    setScanProgress,
    // Reminders
    reminders,
    setReminders,
    showReminderAlert,
    setShowReminderAlert,
    tick,
    setTick,
    // Layout
    viewMode,
    setViewMode,
    isMobileScreen,
    setIsMobileScreen,
    isMobileLayout: viewMode === 'mobile' || isMobileScreen,
    // AI Settings
    apiKey,
    setApiKey,
    aiProvider,
    setAiProvider,
    ollamaModel,
    setOllamaModel,
    availableOllamaModels,
    setAvailableOllamaModels,
    serverIp,
    setServerIpState,
    isPhoneBrainMode,
    setIsPhoneBrainModeState
  };

  return (
    <JasperAppContext.Provider value={value}>
      {children}
    </JasperAppContext.Provider>
  );
}

export function useJasperApp() {
  const context = useContext(JasperAppContext);
  if (!context) {
    throw new Error('useJasperApp must be used within a JasperAppProvider');
  }
  return context;
}
