/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 01: Unified ARGOS ATLAS Manager
 */
'use strict';

const sources = require('./sourceRegistry');
const entities = require('./entityEngine');
const graph = require('./relationshipGraph');
const geo = require('./geoIntelligence');
const timeline = require('./timelineEngine');
const documents = require('./documentAnalysis');
const cases = require('./investigationStore');
const planner = require('./researchPlanner');
const reports = require('./reportBuilder');
const watchlists = require('./watchlistManager');

function getOverview({ ownerId } = {}) {
  return {
    engine: 'ARGOS ATLAS v5.0',
    sourceCount: sources.listSources().length,
    caseCount: cases.listCases({ ownerId }).length,
    watchCount: watchlists.listWatches({ ownerId }).length,
    mapLayers: geo.getDefaultLayers(),
    policy: 'Public open sources only. No paywall/CAPTCHA bypass, no private monitoring, no facial recognition.'
  };
}

module.exports = {
  sources,
  entities,
  graph,
  geo,
  timeline,
  documents,
  cases,
  planner,
  reports,
  watchlists,
  getOverview
};
