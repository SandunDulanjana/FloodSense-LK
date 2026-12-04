// M3 - Paddy map v3 (Paddy = 1, Not-paddy = 0)
// What is new compared with v2:
//   v2 trained on only 100 polygons (about 70% paddy), so it called too much land paddy.
//   v3 ADDS "sure not-paddy" pixels: forest/tree cover, built-up land and water.
//   These come from two independent land-cover maps (ESA WorldCover and Google Dynamic World).
//   A pixel is used only when BOTH maps agree. They are taken in all 4 districts (so Kalutara is covered too).
// Model: Random Forest on AlphaEarth 2025 embeddings.

var YEAR = 2025;
var THRESHOLD = 0.5;
var N_PER_CLASS = 500;      // sure not-paddy points per class (tree, built, water) per district

// ---------- 1. Your polygons (paddy = 1, tea/other = 0) ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'))
  .randomColumn('r', 7);                      // one random number per FIELD (keeps fields together in the test)

var polys2 = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var isPaddy = ee.String(f.get('crop_type')).equals('Paddy');
  return ee.Feature(g).set({paddy: ee.Number(ee.Algorithms.If(isPaddy, 1, 0)), r: f.get('r'), src: 'polygon'});
});

// ---------- 2. Districts ----------
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']));
var region = districts.geometry();

// ---------- 3. Embeddings ----------
var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
  .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01').mosaic();
var bands = emb.bandNames();

// ---------- 4. "Sure not-paddy" pixels from two land-cover maps ----------
var wc = ee.Image('ESA/WorldCover/v200/2021').select('Map');          // 10 tree, 50 built, 80 water
var dw = ee.ImageCollection('GOOGLE/DYNAMICWORLD/V1')
  .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01').filterBounds(region)
  .select('label').mode();                                            // 0 water, 1 trees, 6 built
var cls = ee.Image(0)
  .where(wc.eq(10).and(dw.eq(1)), 1)      // tree cover (forest, rubber, coconut, homestead trees)
  .where(wc.eq(50).and(dw.eq(6)), 2)      // built-up
  .where(wc.eq(80).and(dw.eq(0)), 3)      // water
  .rename('cls');
// keep only the middle of big areas (all neighbours the same), to avoid mixed pixels
var uniform = cls.focalMin(2, 'square', 'pixels').eq(cls.focalMax(2, 'square', 'pixels'));
cls = cls.updateMask(cls.gt(0).and(uniform));

var negPoints = ee.FeatureCollection(districts.toList(4).map(function (d) {
  var g = ee.Feature(d).geometry();
  return cls.stratifiedSample({
    numPoints: N_PER_CLASS, classBand: 'cls', region: g, scale: 30, seed: 3,
    classValues: [1, 2, 3], classPoints: [N_PER_CLASS, N_PER_CLASS, N_PER_CLASS],
    geometries: true, tileScale: 4})
    .map(function (f) { return f.set('district', ee.Feature(d).get('ADM2_NAME')); });
})).flatten().randomColumn('r', 11).map(function (f) {
  return f.set({paddy: 0, src: 'landcover'});
});
print('Sure not-paddy points (tree, built, water) per class:', negPoints.aggregate_histogram('cls'));

// ---------- 5. Training table ----------
var trainPoly = emb.sampleRegions({collection: polys2, properties: ['paddy', 'r', 'src'], scale: 10, tileScale: 4});
var trainNeg  = emb.sampleRegions({collection: negPoints, properties: ['paddy', 'r', 'src'], scale: 10, tileScale: 4});
var all = trainPoly.merge(trainNeg);
print('Pixels per class (1 Paddy, 0 Not-paddy):', all.aggregate_histogram('paddy'));
print('Pixels by source:', all.aggregate_histogram('src'));

// ---------- 6. Honest test: hold out 30% of FIELDS and 30% of land-cover points ----------
var trainSet = all.filter(ee.Filter.lt('r', 0.7));
var testSet  = all.filter(ee.Filter.gte('r', 0.7));
var rfTest = ee.Classifier.smileRandomForest({numberOfTrees: 300, seed: 1})
  .train({features: trainSet, classProperty: 'paddy', inputProperties: bands});
var cm = testSet.classify(rfTest, 'pred').errorMatrix('paddy', 'pred');
print('HELD-OUT test (all): confusion matrix [rows = truth 0/1, cols = predicted 0/1]:', cm);
print('Held-out accuracy:', cm.accuracy(), ' Paddy producers (recall):', cm.producersAccuracy(), ' Users (precision):', cm.consumersAccuracy());
var cmPoly = testSet.filter(ee.Filter.eq('src', 'polygon')).classify(rfTest, 'pred').errorMatrix('paddy', 'pred');
print('HELD-OUT test (your polygons only):', cmPoly, 'accuracy', cmPoly.accuracy());

// ---------- 7. Final model on everything ----------
var rf = ee.Classifier.smileRandomForest({numberOfTrees: 300, seed: 1})
  .train({features: all, classProperty: 'paddy', inputProperties: bands});
var prob = emb.classify(rf.setOutputMode('PROBABILITY')).rename('paddy_prob').clip(region);
var paddy = prob.gte(THRESHOLD).rename('paddy').toByte();

Map.centerObject(region, 9);
Map.addLayer(prob, {min: 0, max: 1, palette: ['ffffff', 'ffffb2', '41b6c4', '0c2c84']}, 'Paddy probability v3');
Map.addLayer(paddy.selfMask(), {palette: ['0c2c84']}, 'Paddy (>= ' + THRESHOLD + ')', false);
Map.addLayer(cls.randomVisualizer().clip(region), {}, 'Sure not-paddy classes', false);

// ---------- 8. Area per district (ha) and comparison with DCS Maha 2024/25 gross sown ----------
var dcs = {Colombo: 3310, Gampaha: 9926, Kalutara: 9634, Ratnapura: 12004};   // ha, DCS Table 2
var px = ee.Image.pixelArea().divide(10000);
var rows = districts.map(function (d) {
  var geom = d.geometry();
  var name = d.get('ADM2_NAME');
  var a05 = px.updateMask(prob.gte(0.5)).reduceRegion({reducer: ee.Reducer.sum(), geometry: geom, scale: 10, maxPixels: 1e13, tileScale: 8}).get('area');
  var a07 = px.updateMask(prob.gte(0.7)).reduceRegion({reducer: ee.Reducer.sum(), geometry: geom, scale: 10, maxPixels: 1e13, tileScale: 8}).get('area');
  var soft = px.multiply(prob).reduceRegion({reducer: ee.Reducer.sum(), geometry: geom, scale: 10, maxPixels: 1e13, tileScale: 8}).get('area');
  var dc = ee.Number(ee.Dictionary(dcs).get(name));
  return ee.Feature(null, {district: name, ha_prob_ge_0_5: a05, ha_prob_ge_0_7: a07, ha_expected: soft,
                           dcs_sown_ha: dc, ratio_0_5_to_dcs: ee.Number(a05).divide(dc), ratio_expected_to_dcs: ee.Number(soft).divide(dc)});
});
print('Paddy area per district v3 (ha) and ratio to DCS Maha 2024/25 sown area (v2 ratios at 0.5 were 2.27, 1.75, 1.82, 1.27):', rows);

// ---------- 9. Exports (Tasks tab, then Run) ----------
Export.image.toDrive({image: paddy, description: 'M3_paddy_map_v3_2025',
  region: region, scale: 10, crs: 'EPSG:4326', maxPixels: 1e13});
Export.image.toDrive({image: prob.multiply(100).toByte(), description: 'M3_paddy_prob_v3_2025',
  region: region, scale: 10, crs: 'EPSG:4326', maxPixels: 1e13});
Export.table.toDrive({collection: rows, description: 'M3_paddy_area_by_district_v3', fileFormat: 'CSV'});