// M3 Step 2 - flood map v2 (Cyclone Ditwah, flood date 27 Nov 2025). Four districts.
// What is new compared with v1 (each change answers something we SAW in Check 1, Check 2 or the NDVI series):
//   1. Isolated blue squares removed: a flood pixel stays only if it touches at least MIN_CONN other flood pixels.   (Check 1: squares on houses and gardens)
//   2. Better permanent-water mask: pixels that were dark in most radar dates AND/OR water in most clear
//      Sentinel-2 images from Sep to 26 Nov 2025, plus JRC water occurrence 25 percent or more.                    (Check 1: river channel and pond were blue)
//   3. Tree cover (WorldCover 10) and built-up (50) are not analysed, UNLESS the pixel is paddy in map v3.           (Check 1: blue on forest slope, factory roof)
//   4. Second sensor: Sentinel-2 water on 30 Nov 2025 (MNDWI above 0 and NDVI below 0.2), the first clear
//      image after the flood. Flood = radar OR optical. We keep which sensor saw it.                                  (NDVI series: 9 paddy fields under water on 30 Nov, radar saw only 4)
//   5. "Already dark before the flood" is no longer silently dropped. It is a separate band (uncertain_dark).        (3 paddy fields were wet before the flood and the radar rule was blind there)
//   6. The rule still needs the dark signal on ONLY ONE of 2 Dec or 8 Dec. We do NOT require both,
//      because 3 of the 4 flooded paddy fields were already back to normal on 8 Dec.
//   7. Per-field export: share of each of your 100 polygons that is flooded, so Check 2 is a number, not by eye.
// Radar rule is unchanged: BEFORE = mean VH of 14 Nov and 26 Nov, flooded if at least 4 dB darker on 2 Dec or 8 Dec.
// NOT TESTED in Earth Engine yet: if the Console shows a red error, send me the message.
//
// BEFORE you run: the paddy map asset M3_paddy_map_v3_2025 must exist (you uploaded it for v1).

// ---------- 0. Settings ----------
var DROP_DB = 4.0;
var PRE_WATER_DB = -22;          // already this dark before the flood = water or dark surface (kept as uncertain_dark)
var HAND_MAX = 15, SLOPE_MAX = 5;
var MIN_CONN = 5;                // keep a flood pixel only if it is in a connected group of at least 5 flood pixels (30 m pixels)
var OCC_MAX = 25;                // JRC occurrence in percent, v1 used 50
var DARK_SHARE = 0.7;            // share of pre-flood radar dates that were dark (VH below -20 dB) = permanent water-like
var S2_WATER_SHARE = 0.5;        // share of clear pre-flood Sentinel-2 images that show water
var OPT_DATE = '2025-11-30';     // first clear Sentinel-2 image after the flood in our fields
var PADDY_ASSET = 'projects/m3-flood-crop-classification/assets/M3_paddy_map_v3_2025';
var DATES = ['2025-11-14', '2025-11-26', '2025-12-02', '2025-12-08', '2025-12-20', '2026-01-01', '2026-01-13'];

var P30 = ee.Projection('EPSG:4326').atScale(30);

// ---------- 1. Districts ----------
var districts = ee.FeatureCollection('FAO/GAUL/2015/level2')
  .filter(ee.Filter.eq('ADM0_NAME', 'Sri Lanka'))
  .filter(ee.Filter.inList('ADM2_NAME', ['Colombo', 'Gampaha', 'Kalutara', 'Ratnapura']));
var region = districts.geometry();

// ---------- 2. Radar (same as v1) ----------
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
var darkBefore = pre.lte(PRE_WATER_DB).unmask(0);
function dropOn(img) { return pre.subtract(img).gte(DROP_DB).unmask(0); }
var f = [dropOn(v[2]), dropOn(v[3]), dropOn(v[4]), dropOn(v[5]), dropOn(v[6])];
var run1 = f[0], run2 = run1.and(f[1]), run3 = run2.and(f[2]), run4 = run3.and(f[3]), run5 = run4.and(f[4]);
var lastLow = run1.multiply(5).max(run2.multiply(11)).max(run3.multiply(23)).max(run4.multiply(35)).max(run5.multiply(47));
var firstNormal = run1.multiply(11).max(run2.multiply(23)).max(run3.multiply(35)).max(run4.multiply(47)).max(run5.multiply(59));
var daysBest = lastLow.add(firstNormal).divide(2).round();
var daysMax = firstNormal;
var lateOnly = f[1].and(run1.not());
var radarRaw = run1.or(lateOnly).and(darkBefore.not());     // v1 rule: not already dark before the flood

// ---------- 3. Sentinel-2 (clear pixels only, Cloud Score+) ----------
function s2Clear(start, end) {
  var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(region).filterDate(start, end);
  var cs = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED').filterBounds(region).filterDate(start, end);
  return s2.linkCollection(cs, ['cs_cdf']).map(function (img) {
    var ok = img.select('cs_cdf').gte(0.6);
    var ndvi = img.normalizedDifference(['B8', 'B4']).rename('ndvi');
    var mndwi = img.normalizedDifference(['B3', 'B11']).rename('mndwi');
    var water = mndwi.gt(0).and(ndvi.lt(0.2)).rename('water');
    return ee.Image.cat([ndvi, mndwi, water]).updateMask(ok);
  });
}
// 3a. Before the flood: how often was each pixel water?
var preS2 = s2Clear('2025-09-01', '2025-11-26');
var s2WaterShare = preS2.select('water').mean();
var s2Count = preS2.select('water').count();
var s2PermWater = s2WaterShare.gte(S2_WATER_SHARE).and(s2Count.gte(3)).unmask(0);
// 3b. First clear image after the flood
var post = s2Clear(OPT_DATE, ee.Date(OPT_DATE).advance(1, 'day')).mosaic();
var optValid = post.select('water').mask().unmask(0);
var optWater = post.select('water').unmask(0).eq(1);

// 3c. Radar pre-flood: how often was each pixel dark (permanent water-like)?
var preS1 = s1.filterDate('2025-09-01', '2025-11-26').map(function (i) {
  return i.focalMedian(30, 'circle', 'meters').lt(-20).rename('dark');
});
var darkShare = preS1.mean().unmask(0);
var s1PermWater = darkShare.gte(DARK_SHARE);

// ---------- 4. Where we can trust the answer ----------
var hand = ee.Image('MERIT/Hydro/v1_0_1').select('hnd');
var occ = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0);
var slope = ee.Terrain.slope(ee.Image('USGS/SRTMGL1_003'));
var wc = ee.Image('ESA/WorldCover/v200/2021').select('Map');
var paddy = ee.Image(PADDY_ASSET).select(0).gt(0).unmask(0).rename('paddy');
var permWater = occ.gte(OCC_MAX).or(wc.eq(80)).or(s2PermWater).or(s1PermWater).rename('perm_water');
var landOK = paddy.or(wc.neq(10).and(wc.neq(50)));           // tree cover and built-up out, unless paddy in map v3
var geomOK = hand.lt(HAND_MAX).and(slope.lt(SLOPE_MAX)).and(landOK).and(permWater.not()).unmask(0);
var radarOK = pre.mask().and(v[2].mask()).unmask(0);
var analysed = geomOK.and(radarOK.or(optValid)).rename('analysed');

// ---------- 5. Flood from each sensor, then remove isolated pixels ----------
var radarFlood = radarRaw.and(geomOK).and(radarOK);
var optFlood = optWater.and(optValid).and(geomOK)
  .reproject(ee.Projection('EPSG:4326').atScale(10))
  .reduceResolution({reducer: ee.Reducer.mean(), maxPixels: 16}).gte(0.5).reproject(P30);
var union = radarFlood.reproject(P30).or(optFlood);
var connected = union.selfMask().connectedPixelCount(25, true).unmask(0);
var floodAny = union.and(connected.gte(MIN_CONN)).rename('flood_any');
var floodBoth = floodAny.and(radarFlood.reproject(P30)).and(optFlood).rename('flood_both');
var floodRadarOnly = floodAny.and(radarFlood.reproject(P30)).and(optFlood.not()).rename('flood_radar_only');
var floodOptOnly = floodAny.and(optFlood).and(radarFlood.reproject(P30).not()).rename('flood_optical_only');
// 'uncertain dark': dark before the flood, no flood evidence, so planting water, drain or flood cannot be told apart
var uncertainDark = darkBefore.and(geomOK).and(floodAny.not()).rename('uncertain_dark');

var dBest = daysBest.updateMask(run1).unmask(0).multiply(floodAny).rename('days_best');
var dMax = daysMax.updateMask(run1).unmask(0).multiply(floodAny).rename('days_max');
var outImg = ee.Image.cat([floodAny, floodBoth, floodRadarOnly, floodOptOnly, uncertainDark, permWater, dBest, dMax, analysed])
  .unmask(0).toByte().clip(region);

// ---------- 6. Look at it ----------
Map.centerObject(region, 9);
Map.addLayer(floodRadarOnly.selfMask().clip(region), {palette: ['0000ff']}, 'Flood: radar only');
Map.addLayer(floodOptOnly.selfMask().clip(region), {palette: ['00bcd4']}, 'Flood: optical only');
Map.addLayer(floodBoth.selfMask().clip(region), {palette: ['000080']}, 'Flood: radar and optical');
Map.addLayer(uncertainDark.selfMask().clip(region), {palette: ['ffa500']}, 'Uncertain dark (already dark before)', false);
Map.addLayer(permWater.selfMask().clip(region), {palette: ['888888']}, 'Permanent water (not analysed)', false);

// ---------- 7. Area per district ----------
var ha = ee.Image.pixelArea().divide(10000);
var statImg = ee.Image.cat([
  analysed.multiply(ha).rename('analysed_ha'),
  floodAny.multiply(ha).rename('flood_ha'),
  floodBoth.multiply(ha).rename('flood_both_ha'),
  analysed.multiply(paddy).multiply(ha).rename('paddy_analysed_ha'),
  floodAny.multiply(paddy).multiply(ha).rename('paddy_flood_ha'),
  floodBoth.multiply(paddy).multiply(ha).rename('paddy_flood_both_ha'),
  floodRadarOnly.multiply(paddy).multiply(ha).rename('paddy_flood_radar_only_ha'),
  floodOptOnly.multiply(paddy).multiply(ha).rename('paddy_flood_optical_only_ha'),
  uncertainDark.multiply(paddy).multiply(ha).rename('paddy_uncertain_dark_ha'),
  dBest.multiply(paddy).multiply(ha).rename('paddy_days_x_ha'),
  dMax.multiply(paddy).multiply(ha).rename('paddy_daysmax_x_ha')
]);
var stats = statImg.reduceRegions({collection: districts.select(['ADM2_NAME']), reducer: ee.Reducer.sum(), scale: 30, tileScale: 8});

// ---------- 8. Share of each of your 100 fields that is flooded (Check 2 as numbers) ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'))
  .map(function (g) {
    var small = g.geometry().buffer(-10, 1);
    var geom = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, g.geometry()));
    var fid = ee.Algorithms.If(g.propertyNames().contains('field_id'), g.get('field_id'), g.get('system:index'));
    return ee.Feature(geom).set({fid: fid, crop: g.get('crop_type')});
  });
var shares = ee.Image.cat([floodAny, floodBoth, floodRadarOnly, floodOptOnly, uncertainDark, permWater, analysed]).toFloat();
var fieldShare = shares.reduceRegions({collection: polys, reducer: ee.Reducer.mean(), scale: 30, tileScale: 8});

// ---------- 9. Exports (Tasks tab, then Run all three) ----------
Export.image.toDrive({image: outImg, description: 'M3_flood_map_v2', region: region,
  scale: 30, crs: 'EPSG:4326', maxPixels: 1e13, fileFormat: 'GeoTIFF'});
Export.table.toDrive({collection: stats, description: 'M3_flood_area_by_district_v2', fileFormat: 'CSV'});
Export.table.toDrive({collection: fieldShare, description: 'M3_field_flood_share_v2', fileFormat: 'CSV',
  selectors: ['fid', 'crop', 'flood_any', 'flood_both', 'flood_radar_only', 'flood_optical_only', 'uncertain_dark', 'perm_water', 'analysed']});

print('Bands in the GeoTIFF (all 0/1 except days): flood_any, flood_both, flood_radar_only, flood_optical_only, uncertain_dark, perm_water, days_best, days_max, analysed.');
print('Open the Tasks tab and click RUN for: M3_flood_map_v2, M3_flood_area_by_district_v2, M3_field_flood_share_v2.');
