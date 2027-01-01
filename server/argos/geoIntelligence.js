/**
 * J.A.S.P.E.R. OS — Sprint 05 Part 06: Geospatial Intelligence Helpers
 *
 * Preserves existing Leaflet + NASA GIBS integrations.
 * Validates coordinates strictly; never invents precision for uncertain locations.
 */
'use strict';

function validateCoordinates(lat, lon) {
  const la = Number(lat);
  const lo = Number(lon);
  if (!Number.isFinite(la) || !Number.isFinite(lo) || la < -90 || la > 90 || lo < -180 || lo > 180) {
    return { ok: false, error_code: 'INVALID_COORDINATES', error: 'Latitude must be -90..90 and longitude must be -180..180.' };
  }
  return { ok: true, lat: la, lon: lo };
}

function toGeoJson(markers = []) {
  const features = [];
  for (const m of (Array.isArray(markers) ? markers : [])) {
    const c = validateCoordinates(m.lat, m.lon);
    if (!c.ok) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [c.lon, c.lat] },
      properties: {
        title: String(m.title || 'Location').slice(0, 120),
        layer: String(m.layer || 'default').slice(0, 40),
        sourceUrl: m.sourceUrl || null,
        approximate: Boolean(m.approximate),
        uncertaintyRadiusKm: Number(m.uncertaintyRadiusKm) || (m.approximate ? 25 : 0)
      }
    });
  }
  return { type: 'FeatureCollection', features };
}

function fromGeoJson(geo) {
  if (!geo || geo.type !== 'FeatureCollection' || !Array.isArray(geo.features)) {
    return { ok: false, error_code: 'INVALID_GEOJSON', error: 'Expected GeoJSON FeatureCollection.' };
  }
  const markers = [];
  const rejected = [];
  for (const f of geo.features.slice(0, 500)) {
    const coords = f?.geometry?.type === 'Point' ? f.geometry.coordinates : null;
    if (!Array.isArray(coords) || coords.length < 2) { rejected.push('non-point'); continue; }
    const check = validateCoordinates(coords[1], coords[0]);
    if (!check.ok) { rejected.push(check.error); continue; }
    markers.push({
      lat: check.lat,
      lon: check.lon,
      title: String(f.properties?.title || 'Imported Point').slice(0, 120),
      layer: String(f.properties?.layer || 'imported').slice(0, 40),
      sourceUrl: f.properties?.sourceUrl || null,
      approximate: Boolean(f.properties?.approximate)
    });
  }
  return { ok: true, markers, importedCount: markers.length, rejectedCount: rejected.length };
}

function getDefaultLayers() {
  return [
    { id: 'osm_base', name: 'OpenStreetMap Base', provider: 'OSM', license: 'ODbL', enabled: true },
    { id: 'nasa_gibs', name: 'NASA GIBS True Color', provider: 'NASA Earthdata', license: 'Public Domain', enabled: false },
    { id: 'case_markers', name: 'Investigation Markers', provider: 'ARGOS ATLAS', license: 'User Data', enabled: true }
  ];
}

module.exports = {
  validateCoordinates,
  toGeoJson,
  fromGeoJson,
  getDefaultLayers
};
