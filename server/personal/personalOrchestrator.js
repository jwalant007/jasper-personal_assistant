/**
 * J.A.S.P.E.R. OS — Sprint 07 Part 08: Unified Personal Intelligence Orchestrator
 * Combines Memory + Project Context + Authorized Context + Personality + Briefing + Voice + Multimodal
 * into one cohesive per-user isolated facade guarded by SENTINEL.
 */
'use strict';

const memoryCenter = require('./memoryCenter');
const projects = require('./projectContextManager');
const voice = require('./voiceSessionManager');
const context = require('./contextAwarenessManager');
const briefing = require('./dailyBriefingEngine');
const personality = require('./personalityEngine');
const multimodal = require('./multimodalIntelligence');

function buildPromptContext({ ownerId, userText = '', provider = 'gemini' }) {
  const projMatch = projects.matchProjectFromText({ ownerId, text: userText });
  const activeCtx = context.getActiveContext({ ownerId });
  const activeProject = projMatch.matched || (activeCtx?.activeProjectId ? projects.getProject({ ownerId, projectId: activeCtx.activeProjectId }).project || null : null);

  const relevantMemories = memoryCenter.listMemories({
    ownerId,
    query: userText,
    projectId: activeProject ? activeProject.id : null,
    limit: 6
  });

  const sysInstruction = personality.buildSystemInstruction({ ownerId, provider });
  const memoryCandidates = memoryCenter.extractMemoryCandidates(userText);

  return {
    ownerId,
    systemInstruction: sysInstruction.instruction,
    invariantsLocked: true,
    activeProject: activeProject ? { id: activeProject.id, name: activeProject.name, phase: activeProject.phase } : null,
    ambiguousProjects: projMatch.ambiguous ? projMatch.candidates : [],
    authorizedContext: activeCtx,
    relevantMemories: relevantMemories.map(m => ({ id: m.id, category: m.category, content: m.content, source: m.source })),
    memoryCandidates
  };
}

function getDashboardOverview({ ownerId }) {
  const p = personality.getPersonality({ ownerId });
  const activeCtx = context.getActiveContext({ ownerId });
  const activeProjects = projects.listProjects({ ownerId });
  const openReminders = briefing.listReminders({ ownerId });
  const memories = memoryCenter.listMemories({ ownerId, limit: 10 });
  const voiceStatus = voice.getVoiceStatus({ ownerId });
  const todayBrief = briefing.buildBriefing({ ownerId, kind: 'morning' });

  return {
    greeting: `${p.preferredGreeting} — ${p.assistantName} is ready.`,
    personality: { name: p.assistantName, style: p.communicationStyle, tone: p.personality },
    voice: { state: voiceStatus.session.state, enabled: voiceStatus.config.enabled, wakeWord: voiceStatus.config.wakeWord },
    activeContext: activeCtx,
    activeProjects: activeProjects.slice(0, 5),
    openReminders: openReminders.slice(0, 8),
    recentMemoriesCount: memories.length,
    briefingSummary: todayBrief.sections
  };
}

module.exports = {
  memoryCenter,
  projects,
  voice,
  context,
  briefing,
  personality,
  multimodal,
  buildPromptContext,
  getDashboardOverview
};
