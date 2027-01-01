/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 12: Structured 14-Section Intelligence Report Generator
 *
 * Reuses Sprint 03 documentEngine.buildPdfBuffer for real PDF export (zero new deps).
 */
'use strict';

const { correlateEvidence } = require('./researchPlanner');
const { buildPdfBuffer } = require('../automation/documents/documentEngine');

function generateCaseReport(investigation, { graph = null } = {}) {
  if (!investigation) return { ok: false, error: 'Investigation case is required.' };
  const correlation = correlateEvidence(investigation.evidence || []);
  const now = new Date().toISOString();

  const report = {
    generatedAt: now,
    classification: 'UNCLASSIFIED // OPEN SOURCE',
    sections: {
      1: { title: 'Investigation Overview', data: { caseId: investigation.caseId, title: investigation.title, status: investigation.status } },
      2: { title: 'Research Objective', data: investigation.objective || 'Not specified.' },
      3: { title: 'Executive Summary', data: `${investigation.evidence?.length || 0} cited evidence record(s) across ${correlation.distinctDomains} distinct domain(s).` },
      4: { title: 'Methodology', data: 'Strictly public-source open OSINT collection, provenance hashing (SHA-256), and deterministic correlation.' },
      5: { title: 'Entities Identified', data: investigation.entities || [] },
      6: { title: 'Geographic Findings', data: investigation.locations || [] },
      7: { title: 'Timeline', data: investigation.timeline || [] },
      8: { title: 'Relationship Analysis', data: graph ? { nodes: graph.nodes?.length || 0, edges: graph.edges?.length || 0, note: 'Associations do not imply wrongdoing.' } : { nodes: 0, edges: 0 } },
      9: { title: 'Evidence and Citations', data: (investigation.evidence || []).map(e => ({ title: e.title, url: e.sourceUrl, retrievedAt: e.retrievedAt, contentHash: e.contentHash })) },
      10: { title: 'Conflicting Information', data: correlation.conflictingClaims },
      11: { title: 'Confidence Assessment', data: correlation.distinctDomains >= 2 ? 'MODERATE (multi-domain)' : 'LOW (single/limited domain)' },
      12: { title: 'Limitations', data: ['Open-source availability may change.', 'Single-domain repetition is not independent corroboration.', 'No private or restricted sources accessed.'] },
      13: { title: 'Unresolved Questions', data: correlation.missingEvidenceNote ? [correlation.missingEvidenceNote] : [] },
      14: { title: 'Conclusion', data: 'Summary strictly reflects cited public evidence; analytical hypotheses remain separated from verified facts.' }
    },
    correlation
  };

  const markdown = Object.entries(report.sections)
    .map(([num, sec]) => `## ${num}. ${sec.title}\n${typeof sec.data === 'string' ? sec.data : JSON.stringify(sec.data, null, 2)}`)
    .join('\n\n');

  return { ok: true, report, markdown };
}

function exportReportPdf(investigation, options = {}) {
  const built = generateCaseReport(investigation, options);
  if (!built.ok) return built;
  const pdf = buildPdfBuffer(investigation.title || 'ARGOS Report', built.markdown);
  return { ok: true, format: 'pdf', sizeBytes: pdf.length, buffer: pdf };
}

module.exports = {
  generateCaseReport,
  exportReportPdf
};
