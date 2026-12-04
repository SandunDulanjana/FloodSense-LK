// M3 Step 2a - Flood evidence per field (Cyclone Ditwah, flood date 27 Nov 2025)
// What this script does:
//   1. For each of your 100 accepted polygons it reads Sentinel-1 radar (VV and VH) on EVERY satellite date
//      from 1 Oct 2025 to 15 Feb 2026 (before the flood, during it, and while the water goes away).
//   2. It reads three flood-risk numbers for each polygon: HAND (height above nearest river),
//      elevation, and how often the place already had water in the past (JRC permanent water).
//   3. It exports two CSV files to your Google Drive. I will do the flood decision and the
//      "days under water" count in Python, so you can see and check every rule.
// The script does NOT decide anything yet. It only collects the evidence.

// ---------- 0. Settings ----------
var START = '2025-10-01';
var END   = '2026-02-15';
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
  collection: series, description: 'M3_flood_series_v1', fileFormat: 'CSV',
  selectors: ['fid', 'crop', 'date', 'pass', 'orbit', 'VV', 'VH']
});

// ---------- 4. Flood-risk numbers for each field ----------
var hand = ee.Image('MERIT/Hydro/v1_0_1').select('hnd').rename('hand');                 // metres above nearest river (about 90 m pixel)
var elv  = ee.Image('MERIT/Hydro/v1_0_1').select('elv').rename('elv');                  // elevation (m)
var occ  = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0).rename('occ');  // % of time with water in the past
var stat = ee.Image.cat([hand, elv, occ]).reduceRegions({
  collection: polys.select(['fid', 'crop']), reducer: ee.Reducer.mean(), scale: 30, tileScale: 8});

Export.table.toDrive({
  collection: stat, description: 'M3_flood_static_v1', fileFormat: 'CSV',
  selectors: ['fid', 'crop', 'hand', 'elv', 'occ']
});

// ---------- 5. Quick look on the map ----------
// Radar drop = (level before the flood) minus (lowest level in the 15 days after).
// Bright = the ground got much darker in the radar picture = probably water.
var pre  = s1.filterDate('2025-11-10', FLOOD).select('VH').median();
var post = s1.filterDate(FLOOD, '2025-12-12').select('VH').min();
Map.centerObject(region, 9);
Map.addLayer(pre.subtract(post).rename('drop_dB'), {min: 0, max: 8, palette: ['000000', '3b4cc0', 'ffffbf', 'ff0000']}, 'VH drop after flood (dB)');
Map.addLayer(polys, {color: 'white'}, 'Your polygons', false);

print('Now open the Tasks tab (top right) and click RUN for both exports: M3_flood_series_v1 and M3_flood_static_v1.');