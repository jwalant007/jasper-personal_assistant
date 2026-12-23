import React, { useState, Suspense } from 'react';
import { Box, Compass, Globe, Info, Palette, Video } from 'lucide-react';
import { SHARED_SYSTEM_COMPONENTS } from './agentRegistry';

const {
  ImageGeneratorWidget,
  JasperVideoStudioApp,
  HolographicAnswerModal,
  BlenderStudioModal,
  MapsWidget,
  IntelligenceCommandCenterWidget
} = SHARED_SYSTEM_COMPONENTS;

export function Os3CreativeStudioView({ onClose, handoffPrompt }) {
  const [mode, setMode] = useState('image'); // 'image' | 'video'

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-violet-500/25 bg-[#0D1119]/95 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-400">
            <Palette size={20} />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">Creative AI Studio</h1>
            <p className="text-[11px] text-slate-400">Image generation, AI video production & YouTube workflow (Intelligence Agent)</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMode('image')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'image' ? 'bg-violet-500/20 text-violet-200 border-violet-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Palette size={13} /> Image Studio
          </button>
          <button
            onClick={() => setMode('video')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'video' ? 'bg-violet-500/20 text-violet-200 border-violet-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Video size={13} /> Video & YouTube Studio
          </button>
        </div>
      </div>

      {handoffPrompt && (
        <div className="flex items-center gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-200">
          <Info size={14} className="shrink-0 text-cyan-400" />
          <span>Active Creative Brief from JASPER CORE: <strong>{handoffPrompt}</strong></span>
        </div>
      )}

      <Suspense fallback={<div className="rounded-2xl border border-white/[0.08] bg-[#0D1119] p-12 text-center text-xs text-slate-400 font-mono">Loading Creative Studio...</div>}>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0A0E16]/80 p-2 sm:p-3 md:p-4 min-h-[55dvh] lg:min-h-[560px] os4-scroll-x">
          {mode === 'image' ? (
            <ImageGeneratorWidget onClose={onClose} />
          ) : (
            <JasperVideoStudioApp onClose={onClose} />
          )}
        </div>
      </Suspense>
    </div>
  );
}

export function Os3ThreeDStudioView({ onClose, handoffPrompt }) {
  const [mode, setMode] = useState('hologram'); // 'hologram' | 'blender'

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-cyan-500/25 bg-[#0D1119]/95 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-500/15 border border-cyan-500/30 text-cyan-400">
            <Box size={20} />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">3D Studio</h1>
            <p className="text-[11px] text-slate-400">Interactive Three.js hologram canvas, GLB inspection & local Blender bridge</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMode('hologram')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'hologram' ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Box size={13} /> 3D Hologram Canvas
          </button>
          <button
            onClick={() => setMode('blender')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'blender' ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Box size={13} /> Blender 3D Bridge
          </button>
        </div>
      </div>

      {handoffPrompt && (
        <div className="flex items-center gap-2 rounded-xl border border-cyan-500/25 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-200">
          <Info size={14} className="shrink-0 text-cyan-400" />
          <span>Active 3D Design Brief from JASPER CORE: <strong>{handoffPrompt}</strong></span>
        </div>
      )}

      <Suspense fallback={<div className="rounded-2xl border border-white/[0.08] bg-[#0D1119] p-12 text-center text-xs text-slate-400 font-mono">Loading 3D Studio...</div>}>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0A0E16]/80 p-2 sm:p-3 md:p-4 min-h-[58dvh] lg:min-h-[600px] os4-scroll-x">
          {mode === 'hologram' ? (
            <HolographicAnswerModal onClose={onClose} />
          ) : (
            <BlenderStudioModal onClose={onClose} />
          )}
        </div>
      </Suspense>
    </div>
  );
}

export function Os3ArgosAtlasView({ onClose }) {
  const [mode, setMode] = useState('atlas'); // 'atlas' | 'osint'

  return (
    <div className="space-y-4 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-[#0D1119]/95 p-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Compass size={20} />
          </div>
          <div>
            <h1 className="text-base font-semibold text-white">ARGOS ATLAS · Geospatial & OSINT</h1>
            <p className="text-[11px] text-slate-400">Authorized public satellite imagery, GPS intelligence, infrastructure & reports (Sentinel Agent)</p>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setMode('atlas')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'atlas' ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Compass size={13} /> Global Map & Atlas
          </button>
          <button
            onClick={() => setMode('osint')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 border cursor-pointer ${
              mode === 'osint' ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40' : 'bg-white/[0.04] text-slate-400 border-white/[0.08] hover:text-white'
            }`}
          >
            <Globe size={13} /> OSINT Command Center
          </button>
        </div>
      </div>

      <Suspense fallback={<div className="rounded-2xl border border-white/[0.08] bg-[#0D1119] p-12 text-center text-xs text-slate-400 font-mono">Loading Geospatial Engine...</div>}>
        <div className="rounded-2xl border border-white/[0.08] bg-[#0A0E16]/80 p-1.5 sm:p-2 md:p-3 min-h-[65dvh] lg:min-h-[680px] os4-scroll-x">
          {mode === 'atlas' ? (
            <MapsWidget onClose={onClose} initialTab="argos" />
          ) : (
            <IntelligenceCommandCenterWidget onClose={onClose} />
          )}
        </div>
      </Suspense>
    </div>
  );
}
