/* FloodSense-LK M3 web app v2. Plain JS + Leaflet. No build step, no server code.
   All numbers come from data/summary.json (made by src/m3_export_web_v2.py). */
(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var D = {};            // data: summary, fields, series, districts
  var map, overlays = {}, fieldLayer, distLayer, baseLayer, state = { district: "All" };
  var FLOOD_DAY = "2025-11-27";

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function n0(x) { return x == null || isNaN(x) ? "-" : Math.round(x).toLocaleString("en-US"); }
  function n2(x) { return x == null || isNaN(x) ? "-" : (+x).toFixed(2); }
  function pct(x) { return x == null || isNaN(x) ? "-" : Math.round(x * 100) + "%"; }
  function showError(m) { var e = $("#error"); e.innerHTML = m; e.hidden = false; }

  function get(u) { return fetch(u).then(function (r) { if (!r.ok) throw new Error(u + " " + r.status); return r.json(); }); }
  Promise.all([get("data/summary.json"), get("data/fields.geojson"), get("data/ndvi_series.json"), get("data/districts.geojson")])
    .then(function (a) { D.s = a[0]; D.f = a[1]; D.series = a[2]; D.d = a[3]; init(); })
    .catch(function (e) {
      showError("<b>Could not load the data files.</b><br>Open this page through a small web server, not by double-click.<br>" +
        "In a terminal: <code>cd web_v2</code> then <code>python -m http.server 8000</code>, then open <code>http://localhost:8000</code>.<br><small>" + esc(e.message) + "</small>");
    });

  /* ---------------- tabs ---------------- */
  function init() {
    document.querySelectorAll("#tabs button").forEach(function (b) {
      b.onclick = function () {
        document.querySelectorAll("#tabs button").forEach(function (x) { x.classList.toggle("on", x === b); });
        document.querySelectorAll(".tab").forEach(function (t) { t.classList.toggle("on", t.id === "tab-" + b.dataset.tab); });
        if (b.dataset.tab === "map") setTimeout(function () { map.invalidateSize(); }, 50);
      };
    });
    initMap(); renderAreas(); renderFields(); renderValid(); renderMethod();
    $("#panel-toggle").onclick = function () { $("#panel").classList.toggle("closed"); };
  }

  /* ---------------- map ---------------- */
  var BASES = {
    osm: ["https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", "© OpenStreetMap"],
    sat: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", "Imagery © Esri"]
  };
  function setBase(k) {
    if (baseLayer) { map.removeLayer(baseLayer); baseLayer = null; }
    if (BASES[k]) { baseLayer = L.tileLayer(BASES[k][0], { attribution: BASES[k][1], maxZoom: 18 }).addTo(map); baseLayer.bringToBack(); }
    document.querySelectorAll("#basemap button").forEach(function (b) { b.classList.toggle("on", b.dataset.b === k); });
  }
  function fieldColour(p) {
    if (p.crop !== "Paddy") return "#8a8f8c";
    if (p.flood_evidence && p.flood_evidence.indexOf("Yes") === 0) return "#e31a1c";
    if (p.flood_evidence && p.flood_evidence.indexOf("Probable") === 0) return "#ff7f00";
    return "#ffffff";
  }
  function initMap() {
    map = L.map("map", { zoomControl: true, preferCanvas: false }).setView([6.85, 80.25], 9);
    setBase("osm");
    $("#basemap").onclick = function (e) { if (e.target.dataset.b) setBase(e.target.dataset.b); };

    // district outlines
    distLayer = L.geoJSON(D.d, {
      style: function (f) {
        var on = D.s.districts.indexOf(f.properties.name) >= 0;
        return on ? { color: "#0b3d91", weight: 2.5, fill: false } : { color: "#888", weight: 0.6, fill: false, opacity: 0.5 };
      },
      onEachFeature: function (f, l) { if (D.s.districts.indexOf(f.properties.name) >= 0) l.bindTooltip(f.properties.name, { sticky: true }); }
    }).addTo(map);

    // raster layers
    var groups = {};
    D.s.layers.forEach(function (l) { (groups[l.group] = groups[l.group] || []).push(l); });
    var html = "";
    Object.keys(groups).forEach(function (g) {
      html += '<div class="layer-group"><h4>' + esc(g) + "</h4>";
      groups[g].forEach(function (l) {
        html += '<label class="layer-row"><input type="checkbox" data-id="' + l.id + '"' + (l.on ? " checked" : "") + '><i class="dot" style="background:' + l.color + '"></i>' + esc(l.name) + "</label>";
      });
      html += "</div>";
    });
    $("#layers").innerHTML = html;
    D.s.layers.forEach(function (l) {
      var z = l.id === "flooded_paddy" ? 450 : (l.group.indexOf("Flood map") === 0 ? 350 : 250);
      overlays[l.id] = L.imageOverlay(l.file, l.bounds, { opacity: 0.85, zIndex: z, interactive: false });
      if (l.on) overlays[l.id].addTo(map);
    });
    $("#layers").onchange = function (e) {
      var id = e.target.dataset.id; if (!id) return;
      if (e.target.checked) overlays[id].addTo(map); else map.removeLayer(overlays[id]);
    };
    $("#opacity").oninput = function () { var o = this.value / 100; Object.keys(overlays).forEach(function (k) { overlays[k].setOpacity(o); }); };

    // reference fields
    drawFields();
    $("#show-fields").onchange = function () { if (this.checked) fieldLayer.addTo(map); else map.removeLayer(fieldLayer); };
    $("#only-paddy").onchange = function () { map.removeLayer(fieldLayer); drawFields(); if ($("#show-fields").checked) fieldLayer.addTo(map); };

    // district select
    var sel = $("#district");
    sel.innerHTML = '<option>All</option>' + D.s.districts.map(function (d) { return "<option>" + d + "</option>"; }).join("");
    sel.onchange = function () { state.district = this.value; zoomDistrict(); renderStats(); };
    zoomDistrict(); renderStats();
    legend();
  }
  function drawFields() {
    var onlyPaddy = $("#only-paddy").checked;
    fieldLayer = L.geoJSON(D.f, {
      filter: function (f) { return !onlyPaddy || f.properties.crop === "Paddy"; },
      style: function (f) { var c = fieldColour(f.properties); return { color: c === "#ffffff" ? "#111" : c, weight: 2.5, fillColor: c, fillOpacity: 0.25 }; },
      onEachFeature: function (f, l) { l.bindPopup(function () { return popup(f.properties); }, { maxWidth: 300 }); }
    });
    if (!$("#show-fields") || $("#show-fields").checked) fieldLayer.addTo(map);
  }
  function zoomDistrict() {
    var b = null;
    D.d.features.forEach(function (f) {
      if (state.district === "All" ? D.s.districts.indexOf(f.properties.name) >= 0 : f.properties.name === state.district) {
        var lb = L.geoJSON(f).getBounds(); b = b ? b.extend(lb) : lb;
      }
    });
    if (b) map.fitBounds(b, { padding: [20, 20] });
  }
  function legend() {
    // small legend appended to the panel
    var h = '<div class="lbl">Field outline</div>' +
      '<div class="legend-line"><i class="ring" style="border-color:#e31a1c"></i>Paddy, flood evidence: radar and optical</div>' +
      '<div class="legend-line"><i class="ring" style="border-color:#ff7f00"></i>Paddy, probable flood (optical only)</div>' +
      '<div class="legend-line"><i class="ring" style="border-color:#111"></i>Paddy, no flood evidence</div>' +
      '<div class="legend-line"><i class="ring" style="border-color:#8a8f8c"></i>Other crop (not modelled)</div>';
    $("#panel-body").insertAdjacentHTML("beforeend", h);
  }
  function sum(rows, k) { return rows.reduce(function (a, r) { return a + (r[k] || 0); }, 0); }
  function renderStats() {
    var rows = D.s.areas.filter(function (r) { return state.district === "All" || r.district === state.district; });
    var t = { map: sum(rows, "map_ha_at_0_5"), dcs: sum(rows, "dcs_gross_sown_ha"), an: sum(rows, "paddy_analysed_ha"), any: sum(rows, "paddy_flood_ha"), both: sum(rows, "paddy_flood_both_ha") };
    $("#stats").innerHTML = "<h3>" + (state.district === "All" ? "4 districts together" : state.district) + "</h3>" +
      "<table><tr><th></th><th>ha</th></tr>" +
      "<tr><td>Paddy mapped (likely, 50%+)</td><td>" + n0(t.map) + "</td></tr>" +
      "<tr><td>Official gross sown, Maha 2024/25</td><td>" + n0(t.dcs) + "</td></tr>" +
      "<tr><td>Mapped paddy that could be checked for flood</td><td>" + n0(t.an) + "</td></tr>" +
      "<tr><td>Flooded paddy, both sensors</td><td>" + n0(t.both) + "</td></tr>" +
      "<tr><td>Flooded paddy, any evidence</td><td>" + n0(t.any) + "</td></tr></table>" +
      '<p class="hint" style="margin:0">Flooded paddy is mapped paddy that was flooded. It is not yet corrected for map errors. Damage and income loss are not calculated yet.</p>';
  }

  /* ---------------- NDVI line chart (SVG, no library) ---------------- */
  function day(s) { return Date.parse(s + "T00:00:00Z") / 864e5; }
  function chart(fid, w, h) {
    var s = D.series[fid];
    if (!s || !s.length) return '<p class="hint">No clear Sentinel-2 images for this field.</p>';
    var d0 = day("2025-09-01"), d1 = day("2026-02-10"), ymin = -0.6, ymax = 1;
    var pl = 34, pr = 8, pt = 8, pb = 22;
    function X(d) { return pl + (d - d0) / (d1 - d0) * (w - pl - pr); }
    function Y(v) { return pt + (ymax - v) / (ymax - ymin) * (h - pt - pb); }
    var o = '<svg viewBox="0 0 ' + w + " " + h + '" xmlns="http://www.w3.org/2000/svg" font-size="10" fill="currentColor">';
    o += '<rect x="' + pl + '" y="' + Y(0.1) + '" width="' + (w - pl - pr) + '" height="' + (Y(ymin) - Y(0.1)) + '" fill="#2171b5" opacity="0.12"/>';
    [-0.5, 0, 0.5, 1].forEach(function (v) { o += '<line x1="' + pl + '" x2="' + (w - pr) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#999" stroke-opacity=".3"/><text x="' + (pl - 4) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + v + "</text>"; });
    ["2025-10-01", "2025-11-01", "2025-12-01", "2026-01-01", "2026-02-01"].forEach(function (m) {
      o += '<text x="' + X(day(m)) + '" y="' + (h - 6) + '" text-anchor="middle">' + m.slice(2, 7) + "</text>";
    });
    o += '<line x1="' + X(day(FLOOD_DAY)) + '" x2="' + X(day(FLOOD_DAY)) + '" y1="' + pt + '" y2="' + (h - pb) + '" stroke="#e31a1c" stroke-width="1.5" stroke-dasharray="4 3"/>';
    o += '<text x="' + (X(day(FLOOD_DAY)) + 3) + '" y="' + (pt + 9) + '" fill="#e31a1c">flood 27 Nov</text>';
    for (var i = 1; i < s.length; i++) {
      var gap = day(s[i][0]) - day(s[i - 1][0]);
      o += '<line x1="' + X(day(s[i - 1][0])) + '" y1="' + Y(s[i - 1][1]) + '" x2="' + X(day(s[i][0])) + '" y2="' + Y(s[i][1]) + '" stroke="#1b7f3a" stroke-width="1.6"' + (gap > 16 ? ' stroke-dasharray="2 3" opacity=".6"' : "") + "/>";
    }
    s.forEach(function (p) { o += '<circle cx="' + X(day(p[0])) + '" cy="' + Y(p[1]) + '" r="2.4" fill="' + (p[1] < 0.1 ? "#2171b5" : "#1b7f3a") + '"><title>' + p[0] + "  NDVI " + p[1] + "</title></circle>"; });
    return o + "</svg>";
  }

  function popup(p) {
    var rows = [["Crop", p.crop], ["District", p.district]];
    if (p.crop === "Paddy") {
      rows.push(["Flood evidence", p.flood_evidence], ["Planting stage on 27 Nov", p.stage + (p.stage_conf ? " (" + p.stage_conf + ")" : "")],
        ["Planting date (estimate, ±6 days)", p.planting_date || "-"],
        ["Flooded share of field (map v2)", pct(p.share_flood)], ["Both sensors", pct(p.share_both)],
        ["NDVI before / after", (p.ndvi_before == null ? "-" : p.ndvi_before) + " / " + (p.ndvi_after == null ? "-" : p.ndvi_after)],
        ["NDVI check of radar stage", p.ndvi_check || "-"]);
    } else {
      rows.push(["Flooded share (map v2)", pct(p.share_flood)], ["Note", "Other crops are not modelled yet"]);
    }
    return '<div class="pop"><h4>' + esc(p.fid) + "</h4><table>" +
      rows.map(function (r) { return "<tr><td>" + esc(r[0]) + "</td><td>" + esc(r[1]) + "</td></tr>"; }).join("") + "</table>" +
      (p.has_series ? chart(p.fid, 270, 120) + '<div class="hint" style="margin-top:2px">Sentinel-2 NDVI. Blue dots = open water (below 0.1).</div>' : "") + "</div>";
  }

  /* ---------------- areas ---------------- */
  function rangeBar(lo, hi, mx) {
    return '<div class="range"><i style="left:' + (lo / mx * 100) + "%;width:" + Math.max(2, (hi - lo) / mx * 100) + '%"></i></div>';
  }
  function renderAreas() {
    var S = D.s, A = S.areas, T = S.areas_total;
    var an = sum(A, "paddy_analysed_ha"), both = sum(A, "paddy_flood_both_ha"), any = sum(A, "paddy_flood_ha");
    var c0 = S.corrected_area[0];
    var h = "<h2>Areas</h2><p>Paddy area from the map, the official figure, and flooded paddy. All numbers come from the files in <code>outputs/results</code>.</p>";
    h += '<div class="kpis">' +
      '<div class="kpi"><b>' + n0(T.map_ha_at_0_5) + ' ha</b><span>Paddy in the map (likely paddy, 50%+). Official gross sown: ' + n0(T.dcs_gross_sown_ha) + " ha (ratio " + n2(T.ratio_at_0_5) + ")</span></div>" +
      '<div class="kpi"><b>' + n0(c0.ha) + ' ha</b><span>Paddy area corrected with my 150 blind labels. Range ' + n0(c0.low) + " to " + n0(c0.high) + " (95%)</span></div>" +
      '<div class="kpi"><b>' + n0(both) + " to " + n0(any) + ' ha</b><span>Mapped paddy flooded: both sensors agree, up to any evidence. About ' + pct(both / an) + " to " + pct(any / an) + " of the " + n0(an) + " ha that could be checked</span></div>" +
      "</div>";
    h += "<h3>1. Paddy in the map and the official figure (Maha 2024/25)</h3>";
    h += '<div class="tblwrap"><table class="t"><tr><th>District</th><th>Official gross sown (ha)</th><th>Official net harvested (ha)</th><th>Map at 0.5 (ha)</th><th>Map at 0.7 (ha)</th><th>Map expected (ha)</th><th>Map 0.5 / official</th></tr>';
    A.forEach(function (r) { h += "<tr><td>" + r.district + "</td><td>" + n0(r.dcs_gross_sown_ha) + "</td><td>" + n0(r.dcs_net_harvested_ha) + "</td><td>" + n0(r.map_ha_at_0_5) + "</td><td>" + n0(r.map_ha_at_0_7) + "</td><td>" + n0(r.map_ha_expected) + "</td><td>" + n2(r.ratio_at_0_5) + "</td></tr>"; });
    h += "<tr><td><b>Total</b></td><td><b>" + n0(T.dcs_gross_sown_ha) + "</b></td><td>" + n0(sum(A, "dcs_net_harvested_ha")) + "</td><td><b>" + n0(T.map_ha_at_0_5) + "</b></td><td>" + n0(T.map_ha_at_0_7) + "</td><td>" + n0(T.map_ha_expected) + "</td><td><b>" + n2(T.ratio_at_0_5) + "</b></td></tr></table></div>";
    h += '<div class="note">The map is close to the official figure for the 4 districts together (ratio ' + n2(T.ratio_at_0_5) + "). Ratnapura is lower (0.87) and the three western districts are higher (1.14 to 1.27). The official figure is a sown area, the map is a one-time picture, so they are not expected to match exactly.</div>";
    h += "<h3>2. Flooded paddy by district (flood map v2)</h3>";
    var mx = Math.max.apply(null, A.map(function (r) { return r.paddy_flood_ha; })) * 1.05;
    h += '<div class="tblwrap"><table class="t"><tr><th>District</th><th>Paddy that could be checked (ha)</th><th>Both sensors (ha)</th><th>Radar only (ha)</th><th>Optical only (ha)</th><th>Any evidence (ha)</th><th>Range</th><th>Dark before the flood (ha)</th></tr>';
    A.forEach(function (r) { h += "<tr><td>" + r.district + "</td><td>" + n0(r.paddy_analysed_ha) + "</td><td>" + n0(r.paddy_flood_both_ha) + "</td><td>" + n0(r.paddy_flood_radar_only_ha) + "</td><td>" + n0(r.paddy_flood_optical_only_ha) + "</td><td><b>" + n0(r.paddy_flood_ha) + "</b></td><td>" + rangeBar(r.paddy_flood_both_ha, r.paddy_flood_ha, mx) + "</td><td>" + n0(r.paddy_uncertain_dark_ha) + "</td></tr>"; });
    h += "<tr><td><b>Total</b></td><td>" + n0(an) + "</td><td>" + n0(both) + "</td><td>" + n0(sum(A, "paddy_flood_radar_only_ha")) + "</td><td>" + n0(sum(A, "paddy_flood_optical_only_ha")) + "</td><td><b>" + n0(any) + "</b></td><td></td><td>" + n0(sum(A, "paddy_uncertain_dark_ha")) + "</td></tr></table></div>";
    h += '<div class="note">Safe wording: <b>about ' + n0(Math.round(both / 100) * 100) + " ha (both sensors) up to about " + n0(Math.round(any / 100) * 100) + " ha (any evidence)</b> of mapped paddy was flooded. These are areas of mapped paddy, not yet corrected for map errors. Optical-only area uses one clear image (30 Nov). Fields that were already dark before the flood cannot be judged by radar.</div>";
    h += "<h3>3. Paddy area corrected with the 150 blind labels</h3>";
    h += '<div class="tblwrap"><table class="t"><tr><th>Way of counting</th><th>Paddy (ha)</th><th>95% range (ha)</th></tr>';
    S.corrected_area.forEach(function (r) { h += '<tr><td class="l">' + esc(r.label) + "</td><td>" + n0(r.ha) + "</td><td>" + n0(r.low) + " to " + n0(r.high) + "</td></tr>"; });
    h += "</table></div><p>This is for the 4 districts together. A per-district corrected area is not reliable yet, because the sample strata were built for the combined area.</p>";
    $("#areas-page").innerHTML = h;
  }

  /* ---------------- fields ---------------- */
  function badgeFor(ev) {
    if (!ev) return "";
    if (ev.indexOf("Yes") === 0) return '<span class="badge bad">' + esc(ev) + "</span>";
    if (ev.indexOf("Probable") === 0) return '<span class="badge warn">' + esc(ev) + "</span>";
    return '<span class="badge good">' + esc(ev) + "</span>";
  }
  function renderFields() {
    var rows = D.s.paddy_fields;
    var h = "<h2>Reference paddy fields</h2><p>34 paddy fields I drew and checked by hand. For each one: flood evidence (radar + Sentinel-2), planting stage on 27 Nov and the NDVI check. The other 66 fields are other crops and are shown on the map only.</p>";
    h += '<div class="filters"><select id="f-dist"><option value="">All districts</option>' + D.s.districts.filter(function (d) { return rows.some(function (r) { return r.district === d; }); }).map(function (d) { return "<option>" + d + "</option>"; }).join("") + "</select>" +
      '<select id="f-ev"><option value="">All flood evidence</option><option>Yes</option><option>Probable</option><option>No</option></select></div>';
    h += '<div class="tblwrap"><table class="t" id="ftab"></table></div><h3 id="ch-title">Click a row to see its NDVI line</h3><div id="chart-wrap"></div>';
    $("#fields-page").innerHTML = h;
    function draw() {
      var d = $("#f-dist").value, e = $("#f-ev").value;
      var rs = rows.filter(function (r) { return (!d || r.district === d) && (!e || (r.flood_evidence_v2 || "").indexOf(e) === 0); });
      var t = "<tr><th>Field</th><th>District</th><th>Flood evidence</th><th>Flooded share (map)</th><th>Both sensors</th><th>Stage on 27 Nov</th><th>Planting date</th><th>NDVI before</th><th>NDVI after</th><th>NDVI check</th></tr>";
      rs.forEach(function (r) {
        t += '<tr data-f="' + r.fid + '" style="cursor:pointer"><td>' + r.fid + "</td><td>" + r.district + '</td><td class="l">' + badgeFor(r.flood_evidence_v2) + "</td><td>" + pct(r.flood_any) + "</td><td>" + pct(r.flood_both) + '</td><td class="l">' + esc((r.stage_v2 || "").replace(" (dark, no growth signal yet)", "")) + "</td><td>" + (r.planting_date || "-") + "</td><td>" + (r.ndvi_before == null ? "-" : r.ndvi_before) + "</td><td>" + (r.ndvi_after == null ? "-" : r.ndvi_after) + '</td><td class="l">' + esc(r.ndvi_check || "") + "</td></tr>";
      });
      $("#ftab").innerHTML = t + (rs.length ? "" : '<tr><td colspan="10" class="empty">No fields</td></tr>');
    }
    draw();
    $("#f-dist").onchange = draw; $("#f-ev").onchange = draw;
    $("#ftab").onclick = function (e) {
      var tr = e.target.closest("tr[data-f]"); if (!tr) return;
      var f = tr.dataset.f; $("#ch-title").textContent = f + ": Sentinel-2 NDVI. Red dashed line = flood (27 Nov 2025). Blue band = open water (NDVI below 0.1).";
      $("#chart-wrap").innerHTML = chart(f, 760, 280);
    };
  }

  /* ---------------- validation ---------------- */
  function renderValid() {
    var S = D.s, h = "<h2>Validation</h2><p>How we checked each part. Checks marked pending are not finished yet.</p>";
    h += "<h3>1. Blind check of the paddy map (150 points)</h3><p>I labelled 150 random points from satellite images without seeing the map. Points were chosen from 4 classes of map probability.</p>";
    h += '<div class="tblwrap"><table class="t"><tr><th>Map class</th><th>Probability</th><th>Area (ha)</th><th>Points</th><th>Paddy</th><th>Not paddy</th><th>Not sure</th><th>Paddy share (without Not sure)</th></tr>';
    S.strata.forEach(function (r) { var m = r.paddy + r.not_paddy; h += "<tr><td>" + r.id + " " + r.name + "</td><td>" + r.prob + "</td><td>" + n0(r.area_ha) + "</td><td>" + r.points + "</td><td>" + r.paddy + "</td><td>" + r.not_paddy + "</td><td>" + r.not_sure + "</td><td>" + (m ? pct(r.paddy / m) : "-") + "</td></tr>"; });
    h += "</table></div>";
    h += '<div class="note ok">Class 1 (likely paddy) was right for about 81% of the points that I could label. Class 4 had 0 paddy in 30 points. Overall about 97% of points agreed with the map. One label (#93) was my mistake; the corrected sheet is pending, which would raise class 1 to about 83%.</div>';
    h += "<h3>2. Map against official numbers</h3><p>For the 4 districts together the map has " + n0(S.areas_total.map_ha_at_0_5) + " ha against the official gross sown area of " + n0(S.areas_total.dcs_gross_sown_ha) + " ha (ratio " + n2(S.areas_total.ratio_at_0_5) + "). See the Areas tab for each district.</p>";
    h += "<h3>3. Flood map against fields I checked by hand</h3><p>The share of each paddy field that the flood map v2 marks as flooded:</p>";
    var yes = D.s.paddy_fields.filter(function (r) { return (r.flood_evidence_v2 || "").indexOf("Yes") === 0 || (r.flood_evidence_v2 || "").indexOf("Probable") === 0; });
    h += '<div class="tblwrap"><table class="t"><tr><th>Field</th><th>District</th><th>Evidence</th><th>Flooded share in map v2</th><th>Both sensors</th></tr>';
    yes.forEach(function (r) { h += "<tr><td>" + r.fid + "</td><td>" + r.district + '</td><td class="l">' + badgeFor(r.flood_evidence_v2) + "</td><td>" + pct(r.flood_any) + "</td><td>" + pct(r.flood_both) + "</td></tr>"; });
    h += "</table></div>";
    h += "<p>The 4 fields confirmed by radar are 74% to 100% flooded in map v2 (about 40% to 60% in v1). Two of the 5 optical-only fields look like standing water that was already there or a permanent water body (RAT_PAD_006 has 46% permanent water, COL_PAD_005 has 0% in the map). They stay labelled as probable.</p>";
    h += "<h3>4. Radar planting stage against NDVI</h3>";
    var c = S.fields.ndvi_check;
    h += '<p>For paddy fields, Sentinel-2 NDVI supported the radar planting stage in <b>' + (c.supports || 0) + " of " + S.fields.n_paddy + "</b> fields. " + (c["radar found no planting"] || 0) + " field had no planting found by radar; its stage was set from NDVI. Stage counts on 27 Nov: " +
      Object.keys(S.fields.stage).map(function (k) { return S.fields.stage[k] + " " + k.replace(" (dark, no growth signal yet)", ""); }).join(", ") + ".</p>";
    h += '<div class="note warnbox"><b>Pending:</b> visual check of flood map v2 in QGIS (town, river and pond, Kalutara paddy, the 4 fields), a second labeller, per-district corrected area, and the damage check.</div>';
    $("#valid-page").innerHTML = h;
  }

  /* ---------------- method ---------------- */
  function renderMethod() {
    var steps = [
      ["done", "Step 1", "Reference fields", "100 fields drawn by hand with satellite images, NDVI and water index (34 paddy, 66 other crops) in Colombo, Gampaha and Ratnapura."],
      ["done", "Step 2", "Paddy map v3", "Random Forest (300 trees) on Google AlphaEarth 2025 embeddings, 10 m. The probability is the share of trees that vote paddy. Checked with 150 blind labels."],
      ["done", "Step 3", "Planting stage per field", "Sentinel-1 radar VH curve gives the planting date (±6 days), then stage on 27 Nov: seedling, tillering, booting, ripening. Checked with Sentinel-2 NDVI. Field level only."],
      ["done", "Step 4", "Flood map v2", "Sentinel-1 drop of 4 dB or more on 2 or 8 Dec, plus Sentinel-2 water on 30 Nov. Small patches, permanent water, trees and built-up are removed. Visual checks pending."],
      ["todo", "Step 5", "Crop damage", "Not available yet. NDVI recovery after the flood may be used as a clue (flooded fields recovered late: 0.25 to 0.53 on 25 Dec against 0.8 to 0.9)."],
      ["todo", "Step 6", "Livelihood exposure", "Not available yet. Planned: farmers, income and months of work affected, using official data."],
      ["todo", "Steps 7 to 10", "Joining, checking, writing", "Not available yet."]
    ];
    var h = "<h2>Method and limits</h2><p>What is built, what is not built yet, and what can go wrong.</p><h3>Steps</h3><div class='steps'>";
    steps.forEach(function (s) { h += '<div class="step"><span class="badge ' + (s[0] === "done" ? "good" : "warn") + '">' + (s[0] === "done" ? "Done" : "Not yet") + "</span><div><b>" + s[1] + ": " + s[2] + "</b><p>" + s[3] + "</p></div></div>"; });
    h += "</div><h3>Scope</h3><ul><li>Kelani basin, four whole districts: Colombo, Gampaha, Kalutara, Ratnapura.</li><li>Flood only (Cyclone Ditwah, 27 Nov 2025). Landslide is not included.</li><li>Crop: paddy. Tea is out of scope; it is part of Not paddy in the map.</li></ul>";
    h += "<h3>Limits to say out loud</h3><ul>" +
      "<li>One person made all the 150 labels and the 100 reference fields. A second labeller is planned.</li>" +
      "<li>Labels were made from images taken after the flood, so a flooded paddy field may look different.</li>" +
      "<li>In map class 4 (0 to 4%) there was no paddy in 30 points, so the area estimate for this class is uncertain at the low end.</li>" +
      "<li>The corrected area is for the 4 districts together, not per district.</li>" +
      "<li>There is no clear Sentinel-2 image from 6 to 29 Nov (clouds), so the optical flood area uses one image on 30 Nov.</li>" +
      "<li>Radar cannot judge fields that were already dark (wet) before the flood.</li>" +
      "<li>NDVI cannot tell a damaged crop from a replanted one.</li>" +
      "<li>Planting stage is for 34 reference fields only. A district-wide stage map is not built yet.</li>" +
      "<li>Flooded paddy is mapped paddy that was flooded. It is not yet corrected for map errors.</li></ul>";
    h += "<h3>Data and tools</h3><ul><li>Sentinel-1 radar, Sentinel-2 optical (Google Earth Engine), Google AlphaEarth embeddings, JRC water, ESA WorldCover, official paddy statistics (DCS, Maha 2024/25).</li><li>Developed with AI assistance (Claude). All labels and checks were made by the student.</li></ul>";
    $("#method-page").innerHTML = h;
  }
})();
