// M3 - "Was this field sown before the flood?" (Maha 2025/26, before 27 Nov 2025)
// The SYSTEM decides from Sentinel-1 radar (VH) and Sentinel-2 NDVI curves.
// You only CHECK 30 pictures (Yes / No / Not sure).
// Runs on all 100 of your accepted polygons (paddy and not-paddy). Not-paddy fields are a control:
// the rule should say "Sown" for most paddy fields and almost never for not-paddy fields.
//
// NOTE: the rule numbers (RISE_DB, ...) are my first guess. I will tune them after I see your output.

// ---------- 0. Settings ----------
var START = '2025-08-01';          // first window starts here
var FLOOD = '2025-11-27';          // Ditwah. Nothing after this day is used.
var STEP_DAYS = 12;                // one value every 12 days
var N_WIN = 10;                    // 10 windows: 1 Aug to 27 Nov
var DROP_DB = 3.0;                 // sown/prepared = radar falls at least this much below the Aug-Sep level (flooded field)
var RISE_DB = 2.5;                 // already growing = radar ends at least this much ABOVE the Aug-Sep level
var HIGH_DB = -16.5;               // average VH above this all season = "unclear" (maybe growing since before Aug, or not paddy)
var N_CHECK = 30;                  // pictures for you to check

// ---------- 1. Your polygons ----------
var base = 'projects/m3-flood-crop-classification/assets/';
var polys = ee.FeatureCollection(base + 'M3_polygons_Colombo_accepted_v1')
  .merge(ee.FeatureCollection(base + 'M3_polygons_Gampaha_accepted_v1'))
  .merge(ee.FeatureCollection(base + 'M3_polygons_Ratnapura_accepted_v1'));
print('Property names in your polygons (check the id name):', ee.Feature(polys.first()).propertyNames());
polys = polys.map(function (f) {
  var small = f.geometry().buffer(-10, 1);
  var g = ee.Geometry(ee.Algorithms.If(small.area(1).gt(0), small, f.geometry()));
  var fid = ee.Algorithms.If(f.propertyNames().contains('field_id'), f.get('field_id'), f.get('system:index'));
  return ee.Feature(g).set({fid: fid, crop: f.get('crop_type')});
});
var region = polys.geometry().bounds();

// ---------- 2. Data (S1 radar and S2 NDVI) ----------
var s1 = ee.ImageCollection('COPERNICUS/S1_GRD')
  .filter(ee.Filter.eq('instrumentMode', 'IW'))
  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))
  .filterBounds(region).select('VH');

function maskS2(img) {
  var scl = img.select('SCL');
  var ok = scl.neq(3).and(scl.neq(8)).and(scl.neq(9)).and(scl.neq(10)).and(scl.neq(11));
  return img.updateMask(ok).normalizedDifference(['B8', 'B4']).rename('NDVI').copyProperties(img, ['system:time_start']);
}
var s2 = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(region)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 80)).map(maskS2);

// ---------- 3. One window at a time (keeps Earth Engine memory small) ----------
var DAY = 86400000;
var winStarts = [], winEnds = [], winNames = [];
for (var w = 0; w < N_WIN; w++) {
  var st = new Date(Date.parse(START) + w * STEP_DAYS * DAY);
  var en = new Date(Math.min(st.getTime() + STEP_DAYS * DAY, Date.parse(FLOOD)));
  winStarts.push(st.toISOString().substr(0, 10));
  winEnds.push(en.toISOString().substr(0, 10));
  winNames.push(st.toISOString().substr(0, 10).replace(/-/g, ''));
}

var results = [];   // results[w] = list of feature properties for window w
var done = 0;
print('Working... 10 windows, about 1 to 3 minutes. Please wait.');

winNames.forEach(function (nm, w) {
  var c1 = s1.filterDate(winStarts[w], winEnds[w]);
  var c2 = s2.filterDate(winStarts[w], winEnds[w]);
  var vhImg = ee.Image(ee.Algorithms.If(c1.size().gt(0), c1.mean(), ee.Image.constant(0).updateMask(0).rename('VH'))).select([0]).rename('vh');
  var ndImg = ee.Image(ee.Algorithms.If(c2.size().gt(0), c2.median(), ee.Image.constant(0).updateMask(0).rename('NDVI'))).select([0]).rename('nd');
  var t = ee.Image.cat([vhImg, ndImg]).reduceRegions({
    collection: polys.select(['fid', 'crop']), reducer: ee.Reducer.mean(), scale: 20, tileScale: 16});
  t.getInfo(function (fc, err) {
    if (!fc) { print('ERROR in window ' + nm + ' (send me this line):', err); return; }
    results[w] = fc.features.map(function (f) { return f.properties; });
    done++;
    if (done === N_WIN) { assemble(); }
  });
});

function assemble() {
  var byId = {};
  var order = [];
  results[0].forEach(function (p) { byId[p.fid] = {fid: p.fid, crop: p.crop, vh: [], nd: []}; order.push(p.fid); });
  for (var w = 0; w < N_WIN; w++) {
    var m = {};
    results[w].forEach(function (p) { m[p.fid] = p; });
    order.forEach(function (id) {
      var p = m[id] || {};
      byId[id].vh.push(p.vh === undefined ? null : p.vh);
      byId[id].nd.push(p.nd === undefined ? null : p.nd);
    });
  }
  var keys = winNames.map(function (n) { return 'vh_' + n; });
  var rows = order.map(function (id) {
    return decide(id, byId[id].crop, keys, byId[id].vh, byId[id].nd);
  });
  report(rows);
}

function smooth(a) {
  return a.map(function (v, i) {
    var s = 0, n = 0;
    for (var j = i - 1; j <= i + 1; j++) {
      if (j >= 0 && j < a.length && a[j] !== null && a[j] !== undefined) { s += a[j]; n++; }
    }
    return n ? s / n : null;
  });
}

function decide(fid, crop, keys, vh, nd) {
  var s = smooth(vh), i;
  // Aug-Sep level (windows 0 to 4): the median
  var b = [];
  for (i = 0; i < 5; i++) { if (s[i] !== null) { b.push(s[i]); } }
  b.sort(function (x, y) { return x - y; });
  var base = b.length ? b[Math.floor(b.length / 2)] : null;
  // lowest value in the last 4 windows (Oct 12 to 27 Nov) and mean of the last 3
  var mn = 1e9, last = 0, lc = 0;
  for (i = 6; i < s.length; i++) { if (s[i] !== null && s[i] < mn) { mn = s[i]; } }
  for (i = s.length - 3; i < s.length; i++) { if (s[i] !== null) { last += s[i]; lc++; } }
  last = lc ? last / lc : null;
  var label, date = '', drop = null, rise = null;
  if (base === null || last === null || mn === 1e9) { label = 'Not sure (no radar data)'; }
  else {
    drop = base - mn;
    rise = last - base;
    if (drop >= DROP_DB) {
      label = 'Sown (field flooded or prepared, crop young)';
      for (i = 5; i < s.length; i++) { if (s[i] !== null && s[i] <= base - 2.5) { break; } }
      var d0 = keys[Math.min(i, keys.length - 1)].substr(3);
      date = d0.substr(0, 4) + '-' + d0.substr(4, 2) + '-' + d0.substr(6, 2);
    } else if (rise >= RISE_DB) { label = 'Sown (already growing, radar rising)'; }
    else { label = 'Not sown (no flooding or growth signal)'; }
  }
  var ndRise = null;
  var ndv = nd.filter(function (x) { return x !== null && x !== undefined; });
  if (ndv.length > 1) { ndRise = Math.max.apply(null, ndv) - ndv[0]; }
  return {fid: fid, crop: crop, decision: label, low_point_window: date,
          vh_rise_db: drop === null ? null : Math.round(drop * 10) / 10,
          ndvi_rise: ndRise === null ? null : Math.round(ndRise * 100) / 100,
          vh: vh, nd: nd, keys: keys};
}

// ---------- 5. Report ----------
function report(rows) {
  // 5a. counts by crop and decision
  var counts = {};
  rows.forEach(function (r) {
    var k = r.crop + ' | ' + r.decision;
    counts[k] = (counts[k] || 0) + 1;
  });
  print('Count by crop type and decision (paddy should be mostly "Sown", other crops almost never):', counts);

  // 5c. 30 random pictures to check
  var order = rows.map(function (r, i) { return i; });
  var seed = 7;
  for (var i = order.length - 1; i > 0; i--) {            // simple seeded shuffle
    seed = (seed * 9301 + 49297) % 233280;
    var j = Math.floor(seed / 233280 * (i + 1));
    var t = order[i]; order[i] = order[j]; order[j] = t;
  }
  var pick = order.slice(0, N_CHECK);
  // 5b. full table to Drive (with all curve numbers and the check flag)
  var isCheck = {};
  pick.forEach(function (idx) { isCheck[idx] = 1; });
  var fcOut = ee.FeatureCollection(rows.map(function (r, idx) {
    var props = {fid: r.fid, crop: r.crop, decision: r.decision, low_point_window: r.low_point_window,
                 vh_drop_db: r.vh_rise_db, ndvi_rise: r.ndvi_rise, in_check_set: isCheck[idx] ? 1 : 0};
    r.keys.forEach(function (k, q) {
      props[k] = r.vh[q];
      props['nd_' + k.substr(3)] = (r.nd[q] === undefined ? null : r.nd[q]);
    });
    return ee.Feature(null, props);
  }));
  Export.table.toDrive({collection: fcOut, description: 'M3_season_check_v1', fileFormat: 'CSV'});

  print('=== CHECK THESE ' + N_CHECK + ' FIELDS ===');
  print('Question: Was this field sown with paddy before 27 Nov 2025?  Answer Yes / No / Not sure.');
  print('Tip: look at the curve first, then read the system proposal in the title.');
  pick.forEach(function (idx, n) {
    var r = rows[idx];
    var data = {cols: [{label: 'Window', type: 'string'}, {label: 'Radar VH (dB)', type: 'number'}, {label: 'NDVI', type: 'number'}], rows: []};
    r.keys.forEach(function (k, q) {
      var nv = (r.nd[q] === undefined ? null : r.nd[q]);
      data.rows.push({c: [{v: k.substr(3)}, {v: r.vh[q]}, {v: nv}]});
    });
    var chart = ui.Chart(data, 'LineChart', {
      title: (n + 1) + '. ' + r.fid + '   [system says: ' + r.decision + (r.low_point_window ? ', low point ' + r.low_point_window : '') + ']',
      series: {0: {targetAxisIndex: 0, color: '1f77b4'}, 1: {targetAxisIndex: 1, color: '2ca02c'}},
      vAxes: {0: {title: 'VH dB'}, 1: {title: 'NDVI', viewWindow: {min: 0, max: 1}}},
      hAxis: {title: 'Window start (Aug to 27 Nov 2025)', slantedText: true},
      pointSize: 3, interpolateNulls: true, legend: {position: 'bottom'}, height: 230
    });
    print(chart);
  });

  // 5d. check list to copy
  print('Copy this list into your sheet (id, system says):',
        pick.map(function (idx, n) { return (n + 1) + ',' + rows[idx].fid + ',' + rows[idx].decision; }));
}

// ---------- 6. Map: look at the fields ----------
Map.centerObject(region, 9);
Map.addLayer(polys, {color: 'red'}, 'Your polygons');
var s2img = s2.filterDate('2025-10-01', FLOOD).median();
Map.addLayer(ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(region).filterDate('2025-10-01', FLOOD)
  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 40)).median(), {bands: ['B4', 'B3', 'B2'], min: 0, max: 3000}, 'Sentinel-2 Oct-Nov true colour', false);
