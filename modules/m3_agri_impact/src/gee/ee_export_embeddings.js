// ===== M3: export AlphaEarth embeddings for the 100 labelled fields =====
// BEFORE RUNNING:
// 1. In the Code Editor: Assets > NEW > Table upload > pick M3_polygons_100_merged.geojson
//    Name the asset M3_polygons_100. Wait until the upload task finishes (Tasks tab).
// 2. Replace YOUR_ASSET_PATH below with the asset path shown in the Assets list.
// NOT TESTED by Claude (no Earth Engine access from the workspace). If an error appears, send it to me.

var base = 'projects/m3-flood-crop-classification/assets/';
var col = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1');
var gam = ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1');
var rat = ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1');
var polys = col.merge(gam).merge(rat);

// AlphaEarth annual embeddings, 64 bands (A00..A63), 10 m
var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL');
var latest = ee.Date(emb.aggregate_max('system:time_start'));
print('Latest embedding year in the catalogue:', latest.format('YYYY'));

var YEAR = 2025;   // change this if the catalogue has a newer year (see the print above)
var img = emb.filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01').mosaic();

// Shrink every polygon by 10 m (one pixel) to avoid mixed edge pixels.
// If a polygon is too small to shrink, keep the original so it is not lost.
var shrunk = polys.map(function (f) {
  var g = f.geometry();
  var b = g.buffer(-10, 1);
  var geom = ee.Geometry(ee.Algorithms.If(b.area(1).gt(0), b, g));
  var tooSmall = b.area(1).lte(0);
  return ee.Feature(geom).copyProperties(f, ['field_id', 'crop_type', 'district'])
           .set('kept_original', tooSmall);
});

// One row per 10 m pixel inside each polygon
var samples = img.sampleRegions({
  collection: shrunk,
  properties: ['field_id', 'crop_type', 'district', 'kept_original'],
  scale: 10,
  geometries: true,    // keeps the pixel location (needed for spatial clusters)
  tileScale: 4
});

print('Number of pixel rows:', samples.size());
print('First rows:', samples.limit(3));

Export.table.toDrive({
  collection: samples,
  description: 'M3_alphaearth_samples_' + YEAR,
  fileNamePrefix: 'M3_alphaearth_samples_' + YEAR,
  fileFormat: 'CSV'
});
// Then: Tasks tab (top right) > Run next to the export > Run. The CSV goes to your Google Drive.