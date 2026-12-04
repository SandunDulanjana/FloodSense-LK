// M3 - Paddy map v2 (Paddy = 1, Not-paddy = 0; tea is inside Not-paddy)
// AlphaEarth 2025 embeddings + Random Forest trained on your 100 accepted polygons.
// Districts: Colombo, Gampaha, Kalutara, Ratnapura.
// NOTE: Kalutara has NO training polygons. Treat its result as "not tested" in the report.

var YEAR = 2025;
var THRESHOLD = 0.5;   // paddy if probability >= this

// ---------- 1. Your polygons ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'));

// ---------- 2. Districts ----------
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']));
var region = districts.geometry();

// ---------- 3. Embeddings ----------
var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
  .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01').mosaic();
var bands = emb.bandNames();

// ---------- 4. Labels: Paddy 1, everything else 0 ----------
var polys2 = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);              // remove 10 m edge (mixed pixels)
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var isPaddy = ee.String(f.get('crop_type')).equals('Paddy');
  return ee.Feature(g).set('paddy', ee.Number(ee.Algorithms.If(isPaddy, 1, 0)));
});
var train = emb.sampleRegions({collection: polys2, properties: ['paddy'], scale: 10, tileScale: 4});
print('Training pixels:', train.size());
print('Pixels per class (1 Paddy, 0 Not-paddy):', train.aggregate_histogram('paddy'));

// ---------- 5. Train, give paddy probability ----------
var rf = ee.Classifier.smileRandomForest({numberOfTrees: 300, seed: 1})
  .train({features: train, classProperty: 'paddy', inputProperties: bands});
var prob = emb.classify(rf.setOutputMode('PROBABILITY')).rename('paddy_prob').clip(region);
var paddy = prob.gte(THRESHOLD).rename('paddy').toByte();

// ---------- 6. Show ----------
Map.centerObject(region, 9);
Map.addLayer(prob, {min: 0, max: 1, palette: ['ffffff', 'ffffb2', '41b6c4', '0c2c84']}, 'Paddy probability');
Map.addLayer(paddy.selfMask(), {palette: ['0c2c84']}, 'Paddy (probability >= ' + THRESHOLD + ')', false);
Map.addLayer(polys, {color: 'black'}, 'Your polygons', false);

// ---------- 7. Area per district (hectares) ----------
var px = ee.Image.pixelArea().divide(10000);
var rows = districts.map(function (d) {
  var geom = d.geometry();
  var hard = px.updateMask(paddy).reduceRegion({reducer: ee.Reducer.sum(), geometry: geom, scale: 10, maxPixels: 1e13, tileScale: 8}).get('area');
  var soft = px.multiply(prob).reduceRegion({reducer: ee.Reducer.sum(), geometry: geom, scale: 10, maxPixels: 1e13, tileScale: 8}).get('area');
  return ee.Feature(null, {district: d.get('ADM2_NAME'), paddy_ha_threshold: hard, paddy_ha_expected: soft});
});
print('Paddy area per district (ha). threshold = pixels above cut-off; expected = sum of probability x area:', rows);

// ---------- 8. Exports (Tasks tab, then Run) ----------
Export.image.toDrive({
  image: paddy, description: 'M3_paddy_map_v2_2025', region: region,
  scale: 10, maxPixels: 1e13, fileFormat: 'GeoTIFF'
});
Export.image.toDrive({
  image: prob.multiply(100).toByte(), description: 'M3_paddy_prob_v2_2025', region: region,
  scale: 10, maxPixels: 1e13, fileFormat: 'GeoTIFF'
});
Export.table.toDrive({
  collection: rows, description: 'M3_paddy_area_by_district_v2', fileFormat: 'CSV'
});