// M3 - Crop map v1 (Paddy / Tea / Other) for Colombo, Gampaha, Kalutara, Ratnapura
// AlphaEarth 2025 embeddings + Random Forest trained on your 100 accepted polygons.

var YEAR = 2025;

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

// ---------- 4. Class codes: 1 Paddy, 2 Tea, 3 Other ----------
var polys2 = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var t = ee.String(f.get('crop_type'));
  var code = ee.Number(ee.Algorithms.If(t.equals('Paddy'), 1,
                ee.Algorithms.If(t.equals('Tea'), 2, 3)));
  return ee.Feature(g).set('cls', code);
});
var train = emb.sampleRegions({collection: polys2, properties: ['cls'], scale: 10, tileScale: 4});
print('Training pixels:', train.size());
print('Pixels per class (1 Paddy, 2 Tea, 3 Other):', train.aggregate_histogram('cls'));

// ---------- 5. Train and classify ----------
var rf = ee.Classifier.smileRandomForest({numberOfTrees: 200, seed: 1})
  .train({features: train, classProperty: 'cls', inputProperties: bands});
var cropMap = emb.classify(rf).rename('crop').toByte().clip(region);

// Confidence = highest class probability from the same forest
var rfP = rf.setOutputMode('MULTIPROBABILITY');
var conf = emb.classify(rfP).arrayReduce(ee.Reducer.max(), [0]).arrayGet([0])
  .rename('confidence').clip(region);

// ---------- 6. Show ----------
Map.centerObject(region, 9);
Map.addLayer(cropMap, {min: 1, max: 3, palette: ['2b83ba', '1a9641', 'bdbdbd']}, 'Crop map: 1 Paddy blue, 2 Tea green, 3 Other grey');
Map.addLayer(conf, {min: 0.4, max: 1, palette: ['red', 'yellow', 'white']}, 'Confidence (red = low)', false);
Map.addLayer(polys, {color: 'black'}, 'Your polygons', false);

// ---------- 7. Area per district and class (hectares) ----------
var areaImg = ee.Image.pixelArea().divide(10000).addBands(cropMap);
var rows = districts.map(function (d) {
  var res = areaImg.reduceRegion({
    reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'class'}),
    geometry: d.geometry(), scale: 10, maxPixels: 1e13, tileScale: 8
  });
  return ee.Feature(null, {district: d.get('ADM2_NAME'), groups: res.get('groups')});
});
print('Area per district and class (hectares, 1 Paddy 2 Tea 3 Other):', rows);

// ---------- 8. Exports (Tasks tab) ----------
Export.image.toDrive({
  image: cropMap, description: 'M3_crop_map_v1_2025', region: region,
  scale: 10, maxPixels: 1e13, fileFormat: 'GeoTIFF'
});
Export.image.toDrive({
  image: conf.multiply(100).toByte(), description: 'M3_crop_map_v1_confidence', region: region,
  scale: 10, maxPixels: 1e13, fileFormat: 'GeoTIFF'
});
