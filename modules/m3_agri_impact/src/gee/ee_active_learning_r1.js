// M3 - Active learning round 1: pick 20 places for YOU to check by eye.
// Uses AlphaEarth 2025 embeddings + a Random Forest (probability mode).

var YEAR = 2025;

// ---------- 1. Your polygons (same merge as before) ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'));

// ---------- 2. The four study districts ----------
// If this layer is missing, upload district_boundaries_4.geojson as an asset and use it here.
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']));
var region = districts.geometry();
print('Districts found (expect 4):', districts.size());

// ---------- 3. AlphaEarth image for the year ----------
var emb = ee.ImageCollection('GOOGLE/SATELLITE_EMBEDDING/V1/ANNUAL')
  .filterDate(YEAR + '-01-01', (YEAR + 1) + '-01-01')
  .mosaic();
var bands = emb.bandNames();

// ---------- 4. Training pixels from your polygons (shrunk by 10 m) ----------
var polys2 = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var isTea = ee.Number(ee.Algorithms.If(ee.String(f.get('crop_type')).equals('Tea'), 1, 0));
  return ee.Feature(g).set('is_tea', isTea);
});
var train = emb.sampleRegions({
  collection: polys2, properties: ['is_tea'], scale: 10, tileScale: 4
});
print('Training pixels:', train.size());

// ---------- 5. Train and make the tea probability map ----------
var rf = ee.Classifier.smileRandomForest({numberOfTrees: 200, seed: 1})
  .setOutputMode('PROBABILITY')
  .train({features: train, classProperty: 'is_tea', inputProperties: bands});
var prob = emb.classify(rf).rename('p');

// ---------- 6. Candidate pixels: skip places you already labelled ----------
var elev = ee.Image('USGS/SRTMGL1_003').rename('elev');
var known = ee.Image(0).byte().paint(polys, 1).focalMax(3);   // ~30 m around your polygons
// Rubber probability (Forest Data Partnership, 2024 is the latest year in the catalogue).
// This model is built from AlphaEarth too, so it is a HINT, not proof.
// unmask(-1) means -1 = no data. It keeps the point from being dropped.
var rubber = ee.ImageCollection('projects/forestdatapartnership/assets/rubber/model_2026a')
  .filterDate('2024-01-01', '2024-12-31').mosaic().select(0).rename('rubber_2024').unmask(-1);

// Palm probability (same publisher, same 2024 year). Also a HINT only.
var palm = ee.ImageCollection('projects/forestdatapartnership/assets/palm/model_2026a')
  .filterDate('2024-01-01', '2024-12-31').mosaic().select(0).rename('palm_2024').unmask(-1);

// Global Oil Palm Extent v1.2 (BIOPAMA): 0 = not oil palm, 1 = industrial, 2 = smallholder, -1 = no data.
// Closed-canopy oil palm only; young plantations are often missing.
var oilpalm = ee.ImageCollection('BIOPAMA/GlobalOilPalm/v1_2')
  .select('classification').mosaic().rename('oilpalm_class').unmask(-1);

var cand = prob.addBands(elev).addBands(rubber).addBands(palm).addBands(oilpalm).addBands(ee.Image.pixelLonLat())
  .updateMask(known.eq(0));

var pts = cand.sample({
  region: region, scale: 500, numPixels: 20000, seed: 7,
  geometries: true, tileScale: 4
}).randomColumn('r', 11);
print('Candidate points:', pts.size());

// ---------- 7. Pick 20 points in 3 groups ----------
// C: LOW-LAND look-alikes (model says tea, but below 150 m: maybe rubber / oil palm)
var C = pts.filter(ee.Filter.and(ee.Filter.gte('p', 0.6), ee.Filter.lt('elev', 150)))
  .sort('r').limit(6).map(function (f) { return f.set('group', 'C_lowland_lookalike'); });
// A: model is sure it is tea (hills)
var A = pts.filter(ee.Filter.and(ee.Filter.gte('p', 0.8), ee.Filter.gte('elev', 150)))
  .sort('r').limit(8).map(function (f) { return f.set('group', 'A_tea_likely'); });
// B: model is unsure
var B = pts.filter(ee.Filter.and(ee.Filter.gte('p', 0.35), ee.Filter.lte('p', 0.65)))
  .sort('r').limit(6).map(function (f) { return f.set('group', 'B_uncertain'); });

var all = A.merge(B).merge(C);
var lst = all.toList(all.size());
var numbered = ee.FeatureCollection(
  ee.List.sequence(0, lst.size().subtract(1)).map(function (i) {
    i = ee.Number(i);
    return ee.Feature(lst.get(i)).set('pt_id', ee.String('AL1_').cat(i.add(1).format('%02d')));
  }));
print('Picked points (expect 20):', numbered.size());
print('Per group:', numbered.aggregate_histogram('group'));
print('First rows:', numbered.limit(5));

// ---------- 8. Show on the map ----------
Map.centerObject(region, 9);
Map.addLayer(prob.clip(region), {min: 0, max: 1, palette: ['white', 'yellow', 'green']}, 'Tea probability');
Map.addLayer(rubber.updateMask(rubber.gte(0.35)).clip(region), {min: 0.35, max: 1, palette: ['white', 'brown']}, 'Rubber probability 2024', false);
Map.addLayer(palm.updateMask(palm.gte(0.47)).clip(region), {min: 0.47, max: 1, palette: ['white', 'purple']}, 'Palm probability 2024', false);
Map.addLayer(polys, {color: 'blue'}, 'Your polygons');
Map.addLayer(numbered, {color: 'red'}, 'Check these 20');

// ---------- 9. Export the 20 points to Google Drive ----------
Export.table.toDrive({
  collection: numbered,
  description: 'M3_active_learning_round1_points',
  fileFormat: 'CSV',
  selectors: ['pt_id', 'group', 'p', 'elev', 'rubber_2024', 'palm_2024', 'oilpalm_class', 'longitude', 'latitude']
});
