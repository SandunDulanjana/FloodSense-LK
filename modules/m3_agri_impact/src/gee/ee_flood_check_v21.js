// M3 flood check v2.1 - time series + terrain for the 90 blind label points
// Run in the Earth Engine Code Editor, click Run, then open the Tasks tab and press RUN on both exports.
// Output 1: M3_flood_check_VH_series.csv  (VH radar value, in dB, for every Sentinel-1 date, Jan 2025 - mid Jan 2026)
// Output 2: M3_flood_check_static.csv     (height above nearest river HAND, elevation, slope, land cover, JRC water occurrence)
var pts = [
  ['FC001', 6.577420, 80.829915],
  ['FC002', 6.932613, 79.966185],
  ['FC003', 6.840985, 80.082068],
  ['FC004', 6.691955, 80.758499],
  ['FC005', 6.346193, 80.884623],
  ['FC006', 7.149287, 80.054849],
  ['FC007', 6.711628, 80.366923],
  ['FC008', 6.317896, 80.892707],
  ['FC009', 6.731032, 80.375008],
  ['FC010', 6.639942, 80.011730],
  ['FC011', 7.125033, 79.937619],
  ['FC012', 6.957137, 79.981007],
  ['FC013', 6.934500, 79.942470],
  ['FC014', 7.132039, 80.045955],
  ['FC015', 6.600327, 79.994751],
  ['FC016', 6.948244, 80.017120],
  ['FC017', 6.739116, 80.245920],
  ['FC018', 6.908628, 80.103088],
  ['FC019', 6.336491, 80.820483],
  ['FC020', 6.481749, 80.816710],
  ['FC021', 6.944202, 80.054040],
  ['FC022', 6.886530, 80.072096],
  ['FC023', 6.476898, 80.065090],
  ['FC024', 6.709741, 80.341591],
  ['FC025', 6.921025, 80.067785],
  ['FC026', 6.882487, 80.032211],
  ['FC027', 7.161145, 79.892074],
  ['FC028', 6.729684, 80.113868],
  ['FC029', 6.738577, 80.274217],
  ['FC030', 7.278375, 79.988823],
  ['FC031', 7.007533, 80.101741],
  ['FC032', 6.920217, 80.053232],
  ['FC033', 7.273524, 79.894230],
  ['FC034', 7.183243, 80.083685],
  ['FC035', 6.692224, 80.095542],
  ['FC036', 6.893537, 80.080990],
  ['FC037', 7.198605, 80.083685],
  ['FC038', 7.103743, 80.062125],
  ['FC039', 6.608950, 80.001489],
  ['FC040', 6.946088, 80.040835],
  ['FC041', 6.625929, 80.726160],
  ['FC042', 7.096466, 80.052423],
  ['FC043', 6.630510, 80.002028],
  ['FC044', 6.470161, 80.794072],
  ['FC045', 6.996484, 80.169923],
  ['FC046', 6.648836, 80.094195],
  ['FC047', 6.396319, 80.707834],
  ['FC048', 6.294720, 80.920196],
  ['FC049', 6.615688, 80.570931],
  ['FC050', 6.633474, 80.020353],
  ['FC051', 6.571221, 80.592490],
  ['FC052', 6.431623, 80.762272],
  ['FC053', 7.091885, 79.985050],
  ['FC054', 7.124494, 80.083685],
  ['FC055', 6.472586, 80.010921],
  ['FC056', 6.738308, 80.170192],
  ['FC057', 6.708663, 80.340783],
  ['FC058', 6.944741, 79.984780],
  ['FC059', 6.928032, 80.066976],
  ['FC060', 6.898388, 79.946242],
  ['FC061', 6.519748, 80.840425],
  ['FC062', 6.614071, 80.042991],
  ['FC063', 6.501692, 80.794072],
  ['FC064', 6.729684, 80.095542],
  ['FC065', 6.617305, 80.092039],
  ['FC066', 6.639942, 80.096351],
  ['FC067', 6.730493, 80.331081],
  ['FC068', 6.707855, 80.117910],
  ['FC069', 6.462076, 80.780598],
  ['FC070', 6.621078, 80.089344],
  ['FC071', 6.922642, 80.091500],
  ['FC072', 6.288521, 80.878963],
  ['FC073', 6.654495, 80.069132],
  ['FC074', 6.764179, 80.292812],
  ['FC075', 6.715131, 80.149441],
  ['FC076', 7.149826, 80.063742],
  ['FC077', 6.750974, 79.986936],
  ['FC078', 6.902700, 80.020623],
  ['FC079', 6.689260, 80.018467],
  ['FC080', 6.633744, 80.850127],
  ['FC081', 6.725642, 80.102010],
  ['FC082', 7.281609, 79.874018],
  ['FC083', 6.623773, 80.546676],
  ['FC084', 6.923720, 80.034637],
  ['FC085', 6.602752, 80.049998],
  ['FC086', 7.168152, 79.898542],
  ['FC087', 6.303613, 80.897019],
  ['FC088', 7.218817, 79.905549],
  ['FC089', 6.631049, 80.018198],
  ['FC090', 6.689529, 80.087997]
];
var fc = ee.FeatureCollection(pts.map(function(p) {
  return ee.Feature(ee.Geometry.Point([p[2], p[1]]), {label_id: p[0]});
}));
var fcb = fc.map(function(f) { return f.buffer(45); });   // 3 x 3 pixel window (30 m) around the point

// 1) VH time series. A real flood: normal, then very dark on 2 or 8 Dec, then normal again.
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))
  .filterDate('2025-01-01', '2026-01-17')
  .filterBounds(fc.geometry().bounds())
  .select('VH');
var series = s1.map(function(img) {
  var d = img.date().format('YYYY-MM-dd');
  var orb = img.get('relativeOrbitNumber_start');
  var pass = img.get('orbitProperties_pass');
  return img.reduceRegions({collection: fcb, reducer: ee.Reducer.mean(), scale: 10})
    .filter(ee.Filter.notNull(['mean']))
    .map(function(f) {
      return ee.Feature(null, {label_id: f.get('label_id'), date: d, orbit: orb, pass: pass, vh_db: f.get('mean')});
    });
}).flatten();
Export.table.toDrive({collection: series, description: 'M3_flood_check_VH_series', fileFormat: 'CSV',
  selectors: ['label_id', 'date', 'orbit', 'pass', 'vh_db']});

// 2) Terrain and land facts
var hand = ee.Image('MERIT/Hydro/v1_0_1').select('hnd').rename('hand_m');
var dem = ee.Image('USGS/SRTMGL1_003');
var slope = ee.Terrain.slope(dem).rename('slope_deg');
var wc = ee.ImageCollection('ESA/WorldCover/v200').first().rename('worldcover');
var jrc = ee.Image('JRC/GSW1_4/GlobalSurfaceWater').select('occurrence').unmask(0).rename('jrc_occ');
var stat = ee.Image.cat([hand, dem.rename('elev_m'), slope, wc, jrc]);
var st = stat.reduceRegions({collection: fc, reducer: ee.Reducer.first(), scale: 30});
Export.table.toDrive({collection: st, description: 'M3_flood_check_static', fileFormat: 'CSV',
  selectors: ['label_id', 'hand_m', 'elev_m', 'slope_deg', 'worldcover', 'jrc_occ']});
print('points', fc.size());
