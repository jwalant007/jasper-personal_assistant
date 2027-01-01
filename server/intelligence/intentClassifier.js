/**
 * J.A.S.P.E.R. OS — Sprint 02 Part 2
 * Structured Intent Recognition & Request Classification Engine
 *
 * Recognizes 13 intent categories, complexity, urgency, risk, execution requirement,
 * confidence score, and ambiguity/clarification needs.
 * Security invariant: Low-confidence classifications NEVER authorize execution.
 */
'use strict';

const INTENT_RULES = [
  {
    intent: 'security',
    targetAgent: 'sentinel',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'MEDIUM',
    urgency: 'HIGH',
    patterns: [/\b(security|audit|malware|phishing|breach|firewall|threat|vulnerability|port scan|intrusion|antivirus|defender)\b/i],
    highRiskPatterns: [/\b(disable security|turn off defender|disable firewall|reset permissions|change password|rotate api key)\b/i]
  },
  {
    intent: 'argos_atlas',
    targetAgent: 'argos_atlas',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'MEDIUM',
    urgency: 'NORMAL',
    patterns: [/\b(argos|atlas|satellite|ndvi|geospatial|gps|coordinates|wildfire|cctv|public cameras?|traffic cams?|surveillance|iss|space station|osint|recon)\b/i]
  },
  {
    intent: 'desktop_automation',
    targetAgent: 'automation',
    requiresExecution: true,
    riskLevel: 'MEDIUM',
    complexity: 'MEDIUM',
    urgency: 'NORMAL',
    patterns: [/\b(open notepad|open calculator|open app|launch app|open chrome|open explorer|open terminal|run workflow|automate|shutdown|restart pc|reboot)\b/i],
    highRiskPatterns: [/\b(shutdown|restart pc|reboot|power off|install software)\b/i]
  },
  {
    intent: 'file_document',
    targetAgent: 'automation',
    requiresExecution: true,
    riskLevel: 'MEDIUM',
    complexity: 'MEDIUM',
    urgency: 'NORMAL',
    patterns: [/\b(delete file|remove file|move file|create file|organi[sz]e downloads|sort downloads|list files|workspace files|read pdf|summari[sz]e .*document|private local document)\b/i],
    highRiskPatterns: [/\b(delete file|remove file|erase|wipe|private local document|upload private)\b/i]
  },
  {
    intent: 'software_coding',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'HIGH',
    urgency: 'NORMAL',
    patterns: [/\b(write code|debug|refactor|javascript|python|react|express|sql|api endpoint|bug fix|unit test|code studio|compile|execute code|run script)\b/i],
    highRiskPatterns: [/\b(execute code|run script|rm -rf)\b/i]
  },
  {
    intent: 'image_video_generation',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'MEDIUM',
    urgency: 'NORMAL',
    patterns: [/\b(generate image|create image|text[- ]to[- ]image|generate video|text[- ]to[- ]video|thumbnail|3d model|blender|render)\b/i]
  },
  {
    intent: 'creative_generation',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'LOW',
    urgency: 'LOW',
    patterns: [/\b(write a story|poem|song lyrics|brainstorm|creative|slogan|draft an essay|script idea)\b/i]
  },
  {
    intent: 'data_analysis',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'HIGH',
    urgency: 'NORMAL',
    patterns: [/\b(analy[sz]e data|csv|spreadsheet|statistics|correlation|chart|trend|forecast|compare numbers|calculate)\b/i]
  },
  {
    intent: 'research_retrieval',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'MEDIUM',
    urgency: 'NORMAL',
    patterns: [/\b(research|find sources|cite|verify fact|compare sources|online article|latest news|look up|search the web)\b/i]
  },
  {
    intent: 'voice_interaction',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'LOW',
    urgency: 'NORMAL',
    patterns: [/\b(speak slower|speak faster|change voice|read aloud|voice mode|wake word|stop speaking|mute mic)\b/i]
  },
  {
    intent: 'personal_planning',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'LOW',
    urgency: 'NORMAL',
    patterns: [/\b(remind me|schedule|agenda|morning briefing|daily plan|todo|to-do|habit|budget|workout plan)\b/i]
  },
  {
    intent: 'question_explanation',
    targetAgent: 'intelligence',
    requiresExecution: false,
    riskLevel: 'LOW',
    complexity: 'LOW',
    urgency: 'LOW',
    patterns: [/^(what|who|where|when|why|how|explain|define|tell me about)\b/i]
  }
];

const SIMPLE_CHAT_RX = /^(hi|hello|hey|good morning|good afternoon|good evening|thanks|thank you|ok|okay|cool|great|bye|how are you)[!.? ]*$/i;
const AMBIGUOUS_ACTION_RX = /^(do it|fix it|run it|handle that|delete it|send it|clean it|change it|update it)[!.? ]*$/i;

function classifyIntent(rawInput) {
  const text = String(rawInput || '').trim();
  if (!text) {
    return {
      intent: 'general_conversation',
      targetAgent: 'intelligence',
      complexity: 'LOW',
      urgency: 'LOW',
      riskLevel: 'LOW',
      requiresExecution: false,
      confidence: 0,
      needsClarification: true,
      clarificationPrompt: 'Please provide a question or directive so I know how to help.',
      skippedForChat: false
    };
  }

  // Fast path: ordinary greetings/small talk skip deep classification
  if (SIMPLE_CHAT_RX.test(text)) {
    return {
      intent: 'general_conversation',
      targetAgent: 'intelligence',
      complexity: 'LOW',
      urgency: 'LOW',
      riskLevel: 'LOW',
      requiresExecution: false,
      confidence: 0.96,
      needsClarification: false,
      clarificationPrompt: null,
      skippedForChat: true
    };
  }

  // Explicit ambiguous pronouns without context — refuse blind execution
  if (AMBIGUOUS_ACTION_RX.test(text)) {
    return {
      intent: 'desktop_automation',
      targetAgent: 'core',
      complexity: 'LOW',
      urgency: 'NORMAL',
      riskLevel: 'MEDIUM',
      requiresExecution: true,
      confidence: 0.25,
      needsClarification: true,
      clarificationPrompt: `I'm not sure what "${text}" refers to. Please specify the exact file, application, or task before I execute anything.`,
      skippedForChat: false
    };
  }

  // Pure 3D/image design disambiguation (e.g., "3D model of a security drone")
  if (/\b(3d model|generate image|create image|draw |render)\b/i.test(text) && !/\b(check|audit|scan|disable|firewall)\b/i.test(text)) {
    return {
      intent: 'image_video_generation',
      targetAgent: 'intelligence',
      complexity: 'MEDIUM',
      urgency: 'NORMAL',
      riskLevel: 'LOW',
      requiresExecution: false,
      confidence: 0.9,
      needsClarification: false,
      clarificationPrompt: null,
      skippedForChat: false
    };
  }

  // Score all rule matches
  let best = null;
  let bestScore = 0;
  for (const rule of INTENT_RULES) {
    let matches = 0;
    for (const rx of rule.patterns) {
      if (rx.test(text)) matches += 1;
    }
    const highHit = rule.highRiskPatterns?.some(rx => rx.test(text)) || false;
    if (matches > 0 || highHit) {
      const score = matches + (highHit ? 1.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { rule, highHit };
      }
    }
  }

  if (!best) {
    return {
      intent: text.includes('?') ? 'question_explanation' : 'general_conversation',
      targetAgent: 'intelligence',
      complexity: text.length > 180 ? 'MEDIUM' : 'LOW',
      urgency: 'LOW',
      riskLevel: 'LOW',
      requiresExecution: false,
      confidence: text.includes('?') ? 0.68 : 0.62,
      needsClarification: false,
      clarificationPrompt: null,
      skippedForChat: false
    };
  }

  const confidence = Math.min(0.97, +(0.72 + bestScore * 0.1).toFixed(2));
  const isCritical = /\b(disable security|turn off defender|change password|rotate api key|format drive|wipe system)\b/i.test(text);
  const riskLevel = isCritical ? 'CRITICAL' : (best.highHit ? 'HIGH' : best.rule.riskLevel);
  const needsExecution = best.rule.requiresExecution || best.highHit;
  const lowConfExec = needsExecution && confidence < 0.55;

  return {
    intent: best.rule.intent,
    targetAgent: best.rule.targetAgent,
    complexity: best.rule.complexity,
    urgency: isCritical ? 'HIGH' : best.rule.urgency,
    riskLevel,
    requiresExecution: needsExecution,
    confidence,
    needsClarification: lowConfExec,
    clarificationPrompt: lowConfExec
      ? `Please confirm exactly what you would like me to execute for "${text.slice(0, 100)}".`
      : null,
    skippedForChat: false
  };
}

module.exports = {
  INTENT_RULES,
  classifyIntent
};
