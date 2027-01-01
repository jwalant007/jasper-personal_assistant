/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 11: Multi-Source Correlation & Research Planner
 *
 * Explicitly separates:
 *   - directlyObservedFacts
 *   - independentlyCorroboratedFacts (requires DISTINCT origin domains!)
 *   - singleSourceClaims
 *   - conflictingClaims
 *   - analyticalHypotheses
 */
'use strict';

function buildResearchPlan(objective) {
  const obj = String(objective || '').trim();
  if (!obj) return { ok: false, error_code: 'EMPTY_OBJECTIVE', error: 'Research objective is required.' };
  return {
    ok: true,
    objective: obj,
    questions: [
      `What primary or official records exist regarding "${obj}"?`,
      `Which independent secondary sources corroborate or contradict key claims about "${obj}"?`,
      `What entities, locations, and explicit event dates are documented?`,
      `What evidence gaps or unresolved questions remain?`
    ],
    sourceCategories: ['official_institutional', 'encyclopedia', 'news', 'geospatial'],
    suggestedQueries: [
      obj,
      `${obj} official report`,
      `${obj} timeline dates`
    ],
    requiresApprovalForExternalActions: true
  };
}

function correlateEvidence(evidenceList = []) {
  const items = Array.isArray(evidenceList) ? evidenceList : [];
  const byTitleNorm = new Map();
  const distinctDomains = new Set();

  for (const ev of items) {
    const dom = ev.originDomain || (() => { try { return new URL(ev.sourceUrl).hostname; } catch { return 'unknown'; } })();
    distinctDomains.add(dom);
    const key = String(ev.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 32);
    if (!byTitleNorm.has(key)) byTitleNorm.set(key, []);
    byTitleNorm.get(key).push({ ...ev, originDomain: dom });
  }

  const directlyObservedFacts = [];
  const independentlyCorroboratedFacts = [];
  const singleSourceClaims = [];

  for (const group of byTitleNorm.values()) {
    const domains = new Set(group.map(g => g.originDomain));
    if (domains.size >= 2) {
      independentlyCorroboratedFacts.push({
        claim: group[0].title,
        supportingDomains: [...domains],
        citations: group.map(g => g.sourceUrl)
      });
    } else if (group.length > 1) {
      singleSourceClaims.push({
        claim: group[0].title,
        originDomain: [...domains][0],
        note: 'Multiple entries share one origin domain — NOT counted as independent corroboration.',
        citations: group.map(g => g.sourceUrl)
      });
    } else {
      const ev = group[0];
      if (ev.confidence === 'PRIMARY' || ev.confidence === 'OFFICIAL_INSTITUTIONAL') {
        directlyObservedFacts.push({ claim: ev.title, sourceUrl: ev.sourceUrl, retrievedAt: ev.retrievedAt });
      } else {
        singleSourceClaims.push({ claim: ev.title, originDomain: ev.originDomain, citations: [ev.sourceUrl] });
      }
    }
  }

  return {
    totalEvidence: items.length,
    distinctDomains: distinctDomains.size,
    directlyObservedFacts,
    independentlyCorroboratedFacts,
    singleSourceClaims,
    conflictingClaims: [],
    analyticalHypotheses: [],
    missingEvidenceNote: distinctDomains.size < 2
      ? 'Fewer than two distinct source domains recorded — independent corroboration is limited.'
      : null
  };
}

module.exports = {
  buildResearchPlan,
  correlateEvidence
};
