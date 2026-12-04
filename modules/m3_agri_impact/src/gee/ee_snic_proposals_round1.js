// M3 - SNIC proposal polygons for the 20 round-1 points (blind IDs L01-L20).
// The system PROPOSES a patch around each point. YOU check it in QGIS: Accepted / Rejected / fix.

var YEAR = 2025;

// ---------- 1. The 20 points (shuffled blind IDs) ----------
var P = [
  ['L01', 80.302649, 6.447658],
  ['L02', 80.792231, 6.294944],
  ['L03', 80.423922, 6.546473],
  ['L04', 80.437396, 6.622829],
  ['L05', 80.540703, 6.456641],
  ['L06', 80.199343, 6.932748],
  ['L07', 80.379006, 6.847408],
  ['L08', 80.356548, 6.636304],
  ['L09', 80.635026, 6.434183],
  ['L10', 80.194851, 6.510540],
  ['L11', 80.693416, 6.447658],
  ['L12', 80.477821, 6.438675],
  ['L13', 80.774265, 6.380284],
  ['L14', 80.715874, 6.640796],
  ['L15', 80.576635, 6.492574],
  ['L16', 80.446379, 6.618338],
  ['L17', 80.477821, 6.586897],
  ['L18', 80.787739, 6.649779],
  ['L19', 80.347565, 6.636304],
  ['L20', 80.522736, 6.429692]
];
var pts = ee.FeatureCollection(P.map(function (r) {
  return ee.Feature(ee.Geometry.Point([r[1], r[2]]), {label_id: r[0]});
}));

// ---------- 2. Only work near the points (500 m boxes) ----------
var boxes = pts.map(function (f) { return f.buffer(500); });
var area = boxes.geometry();

// ---------- 3. Sentinel-2 composite for the patches (Oct-Nov 2025, cloud masked) ----------
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')
  .filterBounds(area)
  .filterDate('2025-10-01', '2025-11-14')
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 40))
  .map(function (im) {
    var scl = im.select('SCL');
    var ok = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(1));
    return im.updateMask(ok);
  });
var comp = s2.median().clip(area);
var ndvi = comp.normalizedDifference(['B8', 'B4']).rename('NDVI');
var img = comp.select(['B2', 'B3', 'B4', 'B8', 'B11']).divide(10000).addBands(ndvi).toFloat();
print('S2 images used:', s2.size());

// ---------- 4. SNIC superpixels (patches that follow field edges) ----------
var snic = ee.Algorithms.Image.Segmentation.SNIC({
  image: img, size: 6, compactness: 0, connectivity: 8, neighborhoodSize: 128
});
var clusters = snic.select('clusters').toInt();

// ---------- 5. Turn patches into polygons, keep the patch that contains each point ----------
var vec = clusters.reduceToVectors({
  reducer: ee.Reducer.countEvery(), geometry: area, scale: 10,
  geometryType: 'polygon', eightConnected: false, maxPixels: 1e9, tileScale: 4
});
var proposals = pts.map(function (p) {
  var hit = vec.filterBounds(p.geometry()).first();
  var g = ee.Feature(hit).geometry();
  return ee.Feature(g, {
    label_id: p.get('label_id'),
    area_ha: g.area(1).divide(10000),
    qc_status: 'Proposed',
    crop_type: '',
    notes: ''
  });
});
print('Proposed polygons (expect 20):', proposals.size());
print('Areas in hectares:', proposals.aggregate_array('area_ha'));

// ---------- 6. Show ----------
Map.centerObject(pts, 10);
Map.addLayer(comp, {bands: ['B8', 'B4', 'B3'], min: 0.02, max: 0.35}, 'S2 false colour');
Map.addLayer(proposals.style({color: 'yellow', fillColor: '00000000', width: 2}), {}, 'Proposed patches');
Map.addLayer(pts, {color: 'red'}, 'Points L01-L20');

// ---------- 7. Export for QGIS ----------
Export.table.toDrive({
  collection: proposals, description: 'M3_AL1_proposed_polygons',
  fileFormat: 'GeoJSON'
});