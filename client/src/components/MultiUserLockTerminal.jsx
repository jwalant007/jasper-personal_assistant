import React, { useState, useEffect } from 'react';
import { useJasperUser } from '../context/JasperUserContext';
import ArcReactor from './ArcReactor';
import {
  KeyRound, Camera, Eye, EyeOff, ArrowLeft, AlertCircle,
  Cpu, Terminal, Brain, Shield, Lock, Fingerprint, ChevronRight
} from 'lucide-react';

const AVATAR_OPTIONS = ['👑', '🚀', '💻', '🧠', '⚡', '👤', '🎨', '🔬', '🛡️', '🌟'];

export default function MultiUserLockTerminal({
  onUnlockSuccess,
  biometricMode = 'idle',
  onTriggerFaceScan,
  onTriggerFaceEnroll,
  videoRef,
  canvasRef,
  scanProgress = 0,
  scanStatusText = '',
  failedAuthAttempts = 0,
  intrusionAlertDispatched = false,
  onFailedAttempt
}) {
  const { usersList, currentUser, login, register } = useJasperUser();
  const [activeTab, setActiveTab] = useState('login'); // 'login' | 'register'
  const [now, setNow] = useState(() => new Date());

  // Login form state
  const [selectedUserId, setSelectedUserId] = useState(() => {
    return currentUser?.userId || 'jwalant';
  });
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [errorText, setErrorText] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Register form state
  const [regUserId, setRegUserId] = useState('');
  const [regName, setRegName] = useState('');
  const [regPin, setRegPin] = useState('');
  const [regAvatar, setRegAvatar] = useState('👤');
  const [regRole, setRegRole] = useState('Personal Assistant');

  // Live OS clock
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Sync selected user with list
  useEffect(() => {
    if (usersList.length > 0 && !usersList.some(u => u.userId === selectedUserId)) {
      setSelectedUserId(usersList[0].userId);
    }
  }, [usersList, selectedUserId]);

  const selectedUserObj = usersList.find(u => u.userId === selectedUserId) || currentUser || {
    userId: 'jwalant',
    name: 'Jwalant',
    avatar: '👑',
    hasPin: true
  };

  const handleLoginSubmit = async (e) => {
    if (e) e.preventDefault();
    setErrorText('');
    setIsSubmitting(true);

    const res = await login(selectedUserId, pin);
    setIsSubmitting(false);

    if (res.success) {
      setErrorText('');
      setPin('');
      if (onUnlockSuccess) onUnlockSuccess(res.user);
    } else {
      const errMsg = res.error || 'Incorrect passcode';
      setErrorText(errMsg);
      if (onFailedAttempt) onFailedAttempt('wrong_password');
    }
  };

  const handleRegisterSubmit = async (e) => {
    if (e) e.preventDefault();
    setErrorText('');
    const cleanId = regUserId.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanId) {
      setErrorText('Please enter a valid user ID (letters and numbers only)');
      return;
    }
    if (!regName.trim()) {
      setErrorText('Please enter your name');
      return;
    }

    setIsSubmitting(true);
    const res = await register({
      userId: cleanId,
      name: regName.trim(),
      pin: regPin.trim(),
      avatar: regAvatar,
      role: regRole.trim() || 'User'
    });
    setIsSubmitting(false);

    if (res.success) {
      setErrorText('');
      if (onUnlockSuccess) onUnlockSuccess(res.user);
    } else {
      setErrorText(res.error || 'Could not create account');
    }
  };

  const renderAvatarContent = (avatar, name) => {
    if (avatar && (avatar.startsWith('http') || avatar.startsWith('data:'))) {
      return <img src={avatar} alt={name} className="w-full h-full object-cover rounded-2xl" />;
    }
    if (!avatar || avatar.length > 2 || avatar === 'cyan' || avatar === 'blue') {
      return (
        <span className="font-semibold text-2xl text-cyan-300 font-sans tracking-wide">
          {name ? name.charAt(0).toUpperCase() : 'J'}
        </span>
      );
    }
    return <span className="text-3xl">{avatar}</span>;
  };

  const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  const dateStr = now.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
  const isScanning = biometricMode === 'face_scan' || biometricMode === 'face_enroll';

  const agents = [
    { name: 'Automation', role: 'Engineering & Devices', icon: Terminal, color: 'text-sky-400', dot: 'bg-sky-400', border: 'border-sky-500/20' },
    { name: 'Intelligence', role: 'AI, Knowledge & Studios', icon: Brain, color: 'text-violet-400', dot: 'bg-violet-400', border: 'border-violet-500/20' },
    { name: 'Sentinel', role: 'Security, OSINT & Atlas', icon: Shield, color: 'text-emerald-400', dot: 'bg-emerald-400', border: 'border-emerald-500/20' }
  ];

  return (
    <div className="fixed inset-0 z-[9999] flex flex-col items-center justify-center p-4 sm:p-6 bg-[#070A10] overflow-y-auto select-none font-sans text-slate-100 safe-pt safe-pb">
      {/* Subtle Architectural Grid */}
      <div
        className="fixed inset-0 pointer-events-none opacity-[0.04]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(255,255,255,0.6) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.6) 1px, transparent 1px)',
          backgroundSize: '48px 48px'
        }}
      />
      {/* Restrained Dual Atmospheric Light */}
      <div className="fixed -top-40 -left-32 w-[520px] h-[520px] rounded-full bg-cyan-500/[0.07] blur-[140px] pointer-events-none" />
      <div className="fixed -bottom-40 -right-32 w-[520px] h-[520px] rounded-full bg-violet-500/[0.07] blur-[140px] pointer-events-none" />

      {/* Top Minimal Status Bar */}
      <div className="fixed top-0 left-0 right-0 h-12 px-5 flex items-center justify-between text-[10px] font-mono text-slate-500 pointer-events-none z-10">
        <div className="flex items-center gap-2">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
          <span className="tracking-[0.2em] uppercase text-slate-400">J.A.S.P.E.R. OS 3.0</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline">{dateStr}</span>
          <span className="text-slate-300">{timeStr}</span>
        </div>
      </div>

      {/* Main Split OS 3.0 Auth Layout */}
      <div className="relative z-10 w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-center my-auto pt-10 pb-6">
        {/* Left Identity & Agent Readiness Column (Desktop) */}
        <div className="hidden lg:flex lg:col-span-7 flex-col gap-6 pr-2">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl border border-cyan-400/25 bg-[#0D1119]/80 flex items-center justify-center shrink-0 overflow-hidden">
              <ArcReactor state={isScanning ? 'processing' : 'idle'} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <Cpu size={13} className="text-cyan-400" />
                <span className="text-[10px] font-mono uppercase tracking-[0.24em] text-cyan-400">
                  JASPER CORE · OS 3.0
                </span>
              </div>
              <h1 className="text-3xl font-semibold tracking-tight text-white mt-1">
                Personal AI Operating Environment
              </h1>
            </div>
          </div>

          {/* Clock Display */}
          <div className="pl-1">
            <div className="text-5xl font-light tracking-tight text-white/95 font-mono leading-none">
              {timeStr}
            </div>
            <div className="text-xs text-slate-400 mt-2 tracking-wide">{dateStr}</div>
          </div>

          {/* 3 Specialised Agent Readiness Cards */}
          <div className="grid grid-cols-3 gap-2.5 pt-2">
            {agents.map((ag) => {
              const Icon = ag.icon;
              return (
                <div
                  key={ag.name}
                  className={`rounded-2xl border ${ag.border} bg-[#0D1119]/75 backdrop-blur-xl p-3.5 space-y-2`}
                >
                  <div className="flex items-center justify-between">
                    <Icon size={15} className={ag.color} />
                    <span className={`w-1.5 h-1.5 rounded-full ${ag.dot}`} />
                  </div>
                  <div>
                    <div className="text-xs font-semibold text-white">{ag.name}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5 leading-snug">{ag.role}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Security Posture Footer */}
          <div className="flex items-center gap-4 text-[11px] font-mono text-slate-500 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <Lock size={12} className="text-emerald-400" /> 4-Level Autonomy Gate
            </span>
            <span className="text-slate-700">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Fingerprint size={12} className="text-cyan-400" /> Biometric + PIN Auth
            </span>
          </div>
        </div>

        {/* Right Glass Authentication Terminal Card */}
        <div className="lg:col-span-5 w-full max-w-sm mx-auto rounded-3xl bg-[#0D1119]/90 border border-white/[0.09] p-6 sm:p-7 backdrop-blur-2xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] flex flex-col gap-5">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden items-center justify-center gap-2 pb-1">
            <Cpu size={14} className="text-cyan-400" />
            <span className="text-[11px] font-mono uppercase tracking-[0.22em] text-cyan-300">
              JASPER CORE · OS 3.0
            </span>
          </div>

          {/* VIEW 1: SIGN IN / UNLOCK */}
          {activeTab === 'login' && (
            <div className="flex flex-col items-center text-center gap-4">
              {/* User Avatar */}
              <div className="relative">
                <div className="w-20 h-20 rounded-2xl bg-gradient-to-b from-[#161D2C] to-[#0A0E16] border border-cyan-400/30 flex items-center justify-center shadow-lg">
                  {renderAvatarContent(selectedUserObj.avatar, selectedUserObj.name)}
                </div>
                {selectedUserObj.hasPin && (
                  <div className="absolute -bottom-1.5 -right-1.5 w-6 h-6 rounded-full bg-[#070A10] border border-cyan-400/40 flex items-center justify-center text-cyan-300 shadow">
                    <KeyRound size={11} />
                  </div>
                )}
              </div>

              {/* Identity Label */}
              <div className="space-y-0.5">
                <h2 className="text-lg font-semibold tracking-tight text-white">
                  {selectedUserObj.name || 'Operator'}
                </h2>
                <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 font-mono">
                  <span>@{selectedUserObj.userId}</span>
                  {selectedUserObj.role && (
                    <>
                      <span className="text-slate-600">·</span>
                      <span className="font-sans text-slate-400">{selectedUserObj.role}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Multi-Profile Switcher */}
              {usersList.length > 1 && (
                <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-black/50 border border-white/[0.06] max-w-full overflow-x-auto no-scrollbar">
                  {usersList.map((u) => {
                    const isSelected = u.userId.toLowerCase() === selectedUserId.toLowerCase();
                    return (
                      <button
                        key={u.userId}
                        type="button"
                        onClick={() => {
                          setSelectedUserId(u.userId);
                          setErrorText('');
                          setPin('');
                        }}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-medium transition-all cursor-pointer whitespace-nowrap border ${
                          isSelected
                            ? 'bg-cyan-500/15 text-cyan-200 border-cyan-400/35'
                            : 'text-slate-400 border-transparent hover:text-slate-200 hover:bg-white/[0.04]'
                        }`}
                        title={u.name}
                      >
                        <span className="text-xs">{u.avatar && u.avatar.length <= 2 ? u.avatar : '👤'}</span>
                        <span className="text-[11px] truncate max-w-[80px]">{u.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Biometric Face Scan Live Preview */}
              {isScanning && (
                <div className="w-full flex flex-col items-center gap-2.5 py-1">
                  <div className="relative w-36 h-36 rounded-2xl overflow-hidden border border-cyan-400/50 bg-black shadow-lg">
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="w-full h-full object-cover transform scale-x-[-1]"
                    />
                    <canvas ref={canvasRef} className="hidden" />
                    <div className="absolute inset-0 border-2 border-cyan-400/20 rounded-2xl pointer-events-none" />
                  </div>
                  <div className="w-full text-center">
                    <span className="text-[11px] font-mono text-cyan-300 animate-pulse">
                      {scanStatusText || 'Verifying Biometric Identity...'}
                    </span>
                    <div className="w-36 h-1 bg-white/[0.08] rounded-full mx-auto mt-1.5 overflow-hidden">
                      <div
                        className="h-full bg-cyan-400 transition-all duration-300"
                        style={{ width: `${scanProgress}%` }}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Passcode Form */}
              <form onSubmit={handleLoginSubmit} className="w-full flex flex-col gap-3 mt-1">
                <div className="relative flex items-center">
                  <input
                    type={showPin ? 'text' : 'password'}
                    value={pin}
                    onChange={(e) => {
                      setPin(e.target.value);
                      if (errorText) setErrorText('');
                    }}
                    placeholder={selectedUserObj.hasPin ? 'Enter Passcode' : 'Press Unlock (No PIN set)'}
                    autoFocus
                    className="w-full px-3.5 py-2.5 rounded-xl bg-black/55 border border-white/[0.1] text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/70 focus:ring-1 focus:ring-cyan-400/25 transition-all pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin(!showPin)}
                    className="absolute right-3 text-slate-400 hover:text-slate-200 cursor-pointer p-1"
                    aria-label={showPin ? 'Hide passcode' : 'Show passcode'}
                  >
                    {showPin ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>

                {errorText && (
                  <div className="flex items-center justify-center gap-1.5 text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 py-2 px-3 rounded-xl">
                    <AlertCircle size={13} className="shrink-0 text-rose-400" />
                    <span>{errorText}</span>
                  </div>
                )}

                {failedAuthAttempts > 0 && (
                  <div className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/25 py-1.5 px-3 rounded-xl font-mono">
                    {failedAuthAttempts >= 3 || intrusionAlertDispatched
                      ? 'Security alert dispatched to linked phone'
                      : `Attempts: ${failedAuthAttempts}/3`}
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  {onTriggerFaceScan && (
                    <button
                      type="button"
                      onClick={() => onTriggerFaceScan(selectedUserObj)}
                      className="p-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.1] text-cyan-300 hover:text-white transition-all cursor-pointer"
                      title="Unlock using Face ID"
                    >
                      <Camera size={16} />
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="flex-1 py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] font-semibold text-xs tracking-wide transition-all cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
                  >
                    <span>{isSubmitting ? 'Authenticating...' : 'Unlock OS 3.0'}</span>
                    {!isSubmitting && <ChevronRight size={14} />}
                  </button>
                </div>
              </form>

              {/* Footer Register Toggle */}
              <div className="pt-3 border-t border-white/[0.06] w-full flex items-center justify-between text-[11px] text-slate-400">
                <span>New operator?</span>
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('register');
                    setErrorText('');
                  }}
                  className="text-cyan-400 hover:text-cyan-300 font-medium transition-colors cursor-pointer"
                >
                  Create Profile →
                </button>
              </div>
            </div>
          )}

          {/* VIEW 2: CREATE NEW PROFILE */}
          {activeTab === 'register' && (
            <div className="flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('login');
                    setErrorText('');
                  }}
                  className="text-xs text-slate-400 hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
                >
                  <ArrowLeft size={14} /> Sign In
                </button>
                <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-300">
                  New Profile
                </span>
              </div>

              <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-3 text-xs">
                <div>
                  <label className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-1.5">Avatar</label>
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                    {AVATAR_OPTIONS.map(av => (
                      <button
                        key={av}
                        type="button"
                        onClick={() => setRegAvatar(av)}
                        className={`w-8 h-8 rounded-xl flex items-center justify-center text-sm transition-all border cursor-pointer shrink-0 ${
                          regAvatar === av
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                            : 'bg-black/45 border-white/[0.08] hover:border-white/[0.2]'
                        }`}
                      >
                        {av}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-1">User ID</label>
                  <input
                    type="text"
                    value={regUserId}
                    onChange={(e) => setRegUserId(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ''))}
                    placeholder="e.g. alex"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/[0.1] text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70 font-mono"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-1">Display Name</label>
                  <input
                    type="text"
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Your Full Name"
                    required
                    className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/[0.1] text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-1">Role / Label</label>
                  <input
                    type="text"
                    value={regRole}
                    onChange={(e) => setRegRole(e.target.value)}
                    placeholder="Personal, Work, Guest"
                    className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/[0.1] text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70"
                  />
                </div>

                <div>
                  <label className="text-[10px] font-mono uppercase tracking-wider text-slate-400 block mb-1">Passcode / PIN (Optional)</label>
                  <input
                    type="password"
                    value={regPin}
                    onChange={(e) => setRegPin(e.target.value)}
                    placeholder="Optional PIN"
                    className="w-full px-3 py-2 rounded-xl bg-black/55 border border-white/[0.1] text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-cyan-400/70"
                  />
                </div>

                {errorText && (
                  <div className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-500/25 py-2 px-3 rounded-xl">
                    {errorText}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#05080F] font-semibold text-xs tracking-wide transition-all mt-1 cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? 'Creating Profile...' : 'Create Profile & Enter OS 3.0'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
