// M3 Step 2c - Sentinel-1 flood map and "days under water" map (Cyclone Ditwah, flood date 27 Nov 2025)
// Four districts: Colombo, Gampaha, Kalutara, Ratnapura.
//
// Idea (same rule that gave the per-field table, now for every pixel):
//   BEFORE level = average radar (VH) of 14 Nov and 26 Nov, which is the ground's own level before the flood.
//   A pixel is FLOODED on a date when the radar is at least 4 dB darker than its BEFORE level.
//   "Days under water" = how long the dark signal lasts from 2 Dec. Satellite dates are 6 to 12 days apart,
//   so the answer is a range: days_best (middle) and days_max (first date back to normal).
// Not analysed (shown as 0 in "analysed"): permanent water, steep or high land (HAND over 15 m or slope over 5 degrees),
//   places that were already dark before the flood (water or dark surface), and places without radar data.
//
// BEFORE you run: upload your paddy map v3 as an Earth Engine asset (Assets tab, NEW, Image upload,
//   file M3_paddy_map_v3_2025.tif, asset name M3_paddy_map_v3_2025). It is only about 2 MB.

// ---------- 0. Settings ----------
var FLOOD_DATE_TEXT = '2025-11-27';
var DROP_DB = 4.0;                 // darker by this much = flood evidence
var PRE_WATER_DB = -22;            // already this dark before the flood = water or dark surface, not analysed
var HAND_MAX = 15;                 // m, higher than this is not river flood land
var SLOPE_MAX = 5;                 // degrees
var PADDY_ASSET = 'projects/m3-flood-crop-classification/assets/M3_paddy_map_v3_2025';

var DATES = ['2025-11-14', '2025-11-26', '2025-12-02', '2025-12-08', '2025-12-20', '2026-01-01', '2026-01-13'];
// days after 27 Nov for each date index 2..6 = [5, 11, 23, 35, 47]

// ---------- 1. Districts ----------
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']));
var region = districts.geometry();

// ---------- 2. Radar images, one per date, lightly smoothed (reduces speckle) ----------
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))
  .filterBounds(region).select('VH');

function vhOn(d) {
  var t = ee.Date(d);
  return s1.filterDate(t, t.advance(1, 'day')).mosaic().focalMedian(30, 'circle', 'meters').rename('vh');
}
var v = DATES.map(vhOn);
var pre = v[0].add(v[1]).divide(2).rename('pre');

function flooded(img) {
  return pre.subtract(img).gte(DROP_DB).and(pre.gt(PRE_WATER_DB)).unmask(0);
}
var f = [flooded(v[2]), flooded(v[3]), flooded(v[4]), flooded(v[5]), flooded(v[6])];   // 2 Dec, 8 Dec, 20 Dec, 1 Jan, 13 Jan

// A flood "run" starts on 2 Dec and continues while the next dates are still dark
var run1 = f[0];
var run2 = run1.and(f[1]);
var run3 = run2.and(f[2]);
var run4 = run3.and(f[3]);
var run5 = run4.and(f[4]);
var lastLow = run1.multiply(5).max(run2.multiply(11)).max(run3.multiply(23)).max(run4.multiply(35)).max(run5.multiply(47));
var firstNormal = run1.multiply(11).max(run2.multiply(23)).max(run3.multiply(35)).max(run4.multiply(47)).max(run5.multiply(59));
var daysBest = lastLow.add(firstNormal).divide(2).round();
var daysMax = firstNormal;
var lateOnly = f[1].and(run1.not());           // dark on 8 Dec but not on 2 Dec

// ---------- 3. Where we can trust the answer ----------
var hand = ee.Image('MERIT/Hydro/v1_0_1').select('hnd');
var occ = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0);
var slope = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003'));
var wc = ee.Image('ESA/WorldCover/v200/2021').select('Map');
var hasData = pre.mask().and(v[2].mask());
var analysed = hand.lt(HAND_MAX).and(slope.lt(SLOPE_MAX)).and(occ.lt(50)).and(wc.neq(80))
  .and(pre.gt(PRE_WATER_DB)).and(hasData).unmask(0).rename('analysed');

var floodAny = run1.or(lateOnly).and(analysed).rename('flood_any');
var dBest = daysBest.updateMask(run1).unmask(0).multiply(floodAny).rename('days_best');
var dMax = daysMax.updateMask(run1).unmask(0).multiply(floodAny).rename('days_max');
var late = lateOnly.and(analysed).rename('late_only');

var outImg = ee.Image.cat([floodAny, dBest, dMax, late, analysed]).toByte().clip(region);

// ---------- 4. Look at it ----------
Map.centerObject(region, 9);
Map.addLayer(floodAny.selfMask().clip(region), {palette: ['0000ff']}, 'Flood (blue)');
Map.addLayer(dBest.selfMask().clip(region), {min: 5, max: 35, palette: ['ffffb2', 'fd8d3c', 'bd0026']}, 'Days under water (best guess)', false);
Map.addLayer(analysed.selfMask().clip(region), {palette: ['00aa00'], opacity: 0.25}, 'Analysed area', false);

// ---------- 5. Areas per district: all land, and paddy land (needs the uploaded paddy asset) ----------
var paddy = ee.Image(PADDY_ASSET).select(0).gt(0).unmask(0).rename('paddy');
var ha = ee.Image.pixelArea().divide(10000);
var statImg = ee.Image.cat([
  analysed.multiply(ha).rename('analysed_ha'),
  floodAny.multiply(ha).rename('flood_ha'),
  analysed.multiply(paddy).multiply(ha).rename('paddy_analysed_ha'),
  floodAny.multiply(paddy).multiply(ha).rename('paddy_flood_ha'),
  dBest.multiply(paddy).multiply(ha).rename('paddy_days_x_ha'),
  dMax.multiply(paddy).multiply(ha).rename('paddy_daysmax_x_ha')
]);
var stats = statImg.reduceRegions({collection: districts.select(['ADM2_NAME']), reducer: ee.Reducer.sum(), scale: 30, tileScale: 8});

// ---------- 6. Exports (Tasks tab, then Run both) ----------
Export.image.toDrive({image: outImg, description: 'M3_flood_map_v1', region: region,
  scale: 30, crs: 'EPSG:4326', maxPixels: 1e13, fileFormat: 'GeoTIFF'});
Export.table.toDrive({collection: stats, description: 'M3_flood_area_by_district_v1', fileFormat: 'CSV'});

print('Bands in the GeoTIFF: flood_any, days_best, days_max, late_only, analysed (all 0 or small whole numbers).');
print('Open the Tasks tab and click RUN for: M3_flood_map_v1 and M3_flood_area_by_district_v1.');