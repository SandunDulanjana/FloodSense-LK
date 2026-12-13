// M3 Step 3 check - Sentinel-2 NDVI per field, 1 Sep 2025 to 31 Jan 2026
// Purpose: an independent check of the crop stage (from radar) using greenness (NDVI), not by eye.
// What it does:
//   1. Reads your 100 accepted polygons (same assets as Step 3).
//   2. Removes cloudy pixels (Cloud Score+).
//   3. Gives ONE NDVI value per field per satellite date.
//   4. Draws a chart for the 4 fields you are checking (see the Console).
//   5. Exports ALL 100 fields to Google Drive: M3_ndvi_series_v1.csv (fid, crop, date, NDVI, n_pixels)
// The script does NOT decide anything. It only collects the evidence.

// ---------- 0. Settings ----------
var START = '2025-09-01';
var END   = '2026-02-01';
var FLOOD = '2025-11-27';                  // Ditwah
var CHECK = ['COL_PAD_006', 'COL_PAD_007', 'GAM_PAD_009', 'GAM_PAD_011'];

// ---------- 1. Your polygons (same as Step 3, shrunk by 10 m) ----------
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

// ---------- 2. Sentinel-2 with cloud removal ----------
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(region).filterDate(START, END);
var cs = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED')
  .filterBounds(region).filterDate(START, END);
var clean = s2.linkCollection(cs, ['cs_cdf']).map(function (img) {
  var ok = img.select('cs_cdf').gte(0.6);            // 0.6 = fairly clear pixel
  var ndvi = img.normalizedDifference(['B8', 'B4']).rename('NDVI');
  return ndvi.updateMask(ok).copyProperties(img, ['system:time_start']);
});
print('Sentinel-2 scenes:', clean.size());

var days = ee.List(clean.aggregate_array('system:time_start'))
  .map(function (t) { return ee.Date(t).format('YYYY-MM-dd'); }).distinct().sort();

// ---------- 3. One NDVI value per field per date ----------
var series = ee.FeatureCollection(days.map(function (d) {
  d = ee.String(d);
  var t0 = ee.Date(d);
  var img = clean.filterDate(t0, t0.advance(1, 'day')).mosaic().rename('NDVI');
  var both = img.addBands(img.mask().rename('n'));
  return both.reduceRegions({
    collection: polys.select(['fid', 'crop']),
    reducer: ee.Reducer.mean().unweighted()
      .combine(ee.Reducer.sum().unweighted(), '', true),
    scale: 10, tileScale: 8
  }).map(function (f) {
    return f.set({date: d, NDVI: f.get('NDVI_mean'), n_pixels: f.get('n_sum')});
  });
})).flatten().filter(ee.Filter.notNull(['NDVI']));

// ---------- 4. Chart for the 4 fields you are checking ----------
var four = series.filter(ee.Filter.inList('fid', CHECK));
var chart = ui.Chart.feature.groups({
  features: four.map(function (f) {
    return f.set({t: ee.Date(f.get('date')).millis()});
  }),
  xProperty: 't', yProperty: 'NDVI', seriesProperty: 'fid'
}).setChartType('ScatterChart').setOptions({
  title: 'NDVI per field (flood = 27 Nov 2025)',
  hAxis: {title: 'date', format: 'dd MMM'}, vAxis: {title: 'NDVI', viewWindow: {min: 0, max: 1}},
  pointSize: 4, lineWidth: 1
});
print(chart);
print('Table for the 4 fields (open it, sort by fid and date):', four.sort('date').limit(200));

// ---------- 5. Export ALL fields ----------
Export.table.toDrive({
  collection: series, description: 'M3_ndvi_series_v1', fileFormat: 'CSV',
  selectors: ['fid', 'crop', 'date', 'NDVI', 'n_pixels']
});
print('Now open the Tasks tab (top right) and click RUN for the export: M3_ndvi_series_v1.');
