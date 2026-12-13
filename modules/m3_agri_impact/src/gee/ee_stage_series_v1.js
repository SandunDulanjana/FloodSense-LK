// M3 Step 3 - Sentinel-1 radar series per field, Aug 2025 to Mar 2026 (for planting date and crop stage)
// What this script does:
//   For each of your 100 accepted polygons it reads Sentinel-1 VV and VH on EVERY satellite date
//   from 1 Aug 2025 to 31 Mar 2026 (before planting, growth, the flood, and the second planting if any).
//   It exports ONE file to Google Drive: M3_stage_series_v1.csv (fid, crop, date, pass, orbit, VV, VH).
//   The planting date and the stage are found later in Python (stage_at_flood_v1.py), so every rule can be checked.
// The script does NOT decide anything. It only collects the evidence.

// ---------- 0. Settings ----------
var START = '2025-08-01';
var END   = '2026-04-01';
var FLOOD = '2025-11-27';      // Ditwah

// ---------- 1. Your polygons (same ones as before) ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'));
polys = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var fid = ee.Algorithms.If(f.propertyNames().contains('field_id'), f.get('field_id'), f.get('system:index'));
  return ee.Feature(g).set({fid: fid, crop: f.get('crop_type')});
});
var region = polys.geometry().bounds();
print('Number of polygons:', polys.size());

// ---------- 2. Sentinel-1 radar (dB). VV and VH both needed ----------
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))
  .filterBounds(region).filterDate(START, END).select(['VV', 'VH']);
print('Sentinel-1 scenes in the period:', s1.size());

var days = ee.List(s1.aggregate_array('system:time_start'))
  .map(function (t) { return ee.Date(t).format('YYYY-MM-dd'); }).distinct().sort();
print('Satellite dates (each one is a row group in the CSV):', days);

// ---------- 3. One radar value per field per date ----------
var series = ee.FeatureCollection(days.map(function (d) {
  d = ee.String(d);
  var t0 = ee.Date(d);
  var c = s1.filterDate(t0, t0.advance(1, 'day'));
  var img = c.mosaic();
  var pass = c.first().get('orbitProperties_pass');
  var orbit = c.first().get('relativeOrbitNumber_start');
  return img.reduceRegions({
    collection: polys.select(['fid', 'crop']),
    reducer: ee.Reducer.mean(), scale: 20, tileScale: 8
  }).map(function (f) { return f.set({date: d, pass: pass, orbit: orbit}); });
})).flatten();

Export.table.toDrive({
  collection: series, description: 'M3_stage_series_v1', fileFormat: 'CSV',
  selectors: ['fid', 'crop', 'date', 'pass', 'orbit', 'VV', 'VH']
});

print('Now open the Tasks tab (top right) and click RUN for the export: M3_stage_series_v1.');2