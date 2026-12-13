"""M3 web app v2: make the data files for web_v2/ from the finished maps and tables.

Run from the module folder (modules/m3_agri_impact):
    python src/m3_export_web_v2.py
Needs: numpy, pandas, pillow, rasterio  (pip install numpy pandas pillow rasterio)

Reads  (nothing is changed):
    outputs/rasters/paddy maps/M3_paddy_prob_v3_2025.tif      paddy probability 0 to 99, 10 m
    outputs/rasters/flood/M3_flood_map_v2.tif                 9 bands, 30 m
    outputs/results/M3_field_flood_stage_v2.csv               100 reference fields: flood evidence, stage, NDVI check
    outputs/results/M3_field_flood_share_v2.csv               share of each field flooded (flood map v2)
    outputs/results/M3_ndvi_series_v1.csv                     Sentinel-2 NDVI per field and date
    outputs/results/M3_flood_area_by_district_v2.csv          flood and paddy areas per district
    outputs/results/map_area_vs_DCS_Maha_2024_25.csv          paddy map area against official figures
    outputs/reference_dataset/qgis_polygons/data/polygons/accepted/<District>/GeoJSON/*.geojson
    web/data/districts.geojson                                district outlines (from the PP1 web app)
Writes (new, only inside web_v2/data):
    web_v2/data/summary.json, fields.geojson, ndvi_series.json, districts.geojson, img/*.png

The paddy map is drawn at 20 m (2 x 2 pixels of the 10 m map) and the flood map at 30 m, so the pictures stay light.
Numbers in the tables come from the CSV files, not from the pictures.
"""
import json
import sys
from datetime import date
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from PIL import Image

MOD = Path(__file__).resolve().parents[1]
if len(sys.argv) > 1:
    MOD = Path(sys.argv[1]).resolve()
RES = MOD / "outputs" / "results"
RAS = MOD / "outputs" / "rasters"
OUT = MOD / "web_v2" / "data"
IMG = OUT / "img"
IMG.mkdir(parents=True, exist_ok=True)

DISTRICTS = ["Colombo", "Gampaha", "Kalutara", "Ratnapura"]

# ---------------------------------------------------------------- blind check of the paddy map (150 points)
# Labels made by Kaveesha on 9 to 10 Dec 2026 without seeing the map. Original labels; one correction (#93) is pending.
STRATA = [  # id, name, probability range, area ha (4 districts combined), points, paddy, not paddy, not sure
    (1, "Likely paddy", "50 to 99%", 38081.0, 50, 34, 8, 8),
    (2, "Possible paddy", "20 to 49%", 25625.3, 35, 11, 21, 3),
    (3, "Unlikely paddy", "5 to 19%", 64164.9, 35, 2, 29, 4),
    (4, "Very unlikely", "0 to 4%", 572865.7, 30, 0, 30, 0),
]


def stratified_area(mode):
    """Share of paddy in each class from the labels, times the class area (Olofsson style). mode: excl, notpaddy, paddy."""
    tot = 0.0
    var = 0.0
    wsum = sum(s[3] for s in STRATA)
    for _, _, _, a, n, p, q, ns in STRATA:
        if mode == "excl":
            m = p + q
            pp = p / m if m else 0
        elif mode == "notpaddy":
            m = p + q + ns
            pp = p / m
        else:
            m = p + q + ns
            pp = (p + ns) / m
        tot += pp * a
        w = a / wsum
        var += w * w * pp * (1 - pp) / (m - 1)
    se = (var ** 0.5) * wsum
    return tot, 1.96 * se


def corrected_area():
    out = []
    for key, label in [("excl", "Without the 'Not sure' points"), ("notpaddy", "'Not sure' counted as Not paddy"),
                       ("paddy", "'Not sure' counted as Paddy")]:
        t, h = stratified_area(key)
        out.append({"label": label, "ha": round(t), "low": round(t - h), "high": round(t + h)})
    return out


# ---------------------------------------------------------------- pictures
def save_png(mask_rgba, name):
    """mask_rgba: array (h, w, 4) uint8. Paletted PNG keeps the file small."""
    img = Image.fromarray(mask_rgba, "RGBA")
    img.save(IMG / name, optimize=False)
    return (IMG / name).stat().st_size / 1e6


def hex_rgba(h, a=255):
    h = h.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)


def layer_img(mask, colour, name, alpha=235):
    h, w = mask.shape
    rgba = np.zeros((h, w, 4), dtype=np.uint8)
    rgba[mask] = hex_rgba(colour, alpha)
    mb = save_png(rgba, name)
    return mb


def make_pictures():
    layers = []
    # ---- paddy probability at 20 m
    with rasterio.open(RAS / "paddy maps" / "M3_paddy_prob_v3_2025.tif") as r:
        p = r.read(1).astype(np.float32)
        tr = r.transform
        W = r.width // 2 * 2
        H = r.height // 2 * 2
        p = p[:H, :W]
        p20 = p.reshape(H // 2, 2, W // 2, 2).mean(axis=(1, 3))
        res10 = tr.a
        left, top = tr.c, tr.f
        right = left + W * res10
        bottom = top - H * res10
        paddy_bounds = [[bottom, left], [top, right]]
        # check against the strata areas
        pix_ha = (10 * 10) / 1e4
        for lo, hi, nm in [(50, 100, "class 1"), (20, 50, "class 2"), (5, 20, "class 3")]:
            n = int(((p >= lo) & (p < hi)).sum())
            print(f"  paddy prob {lo}-{hi}: {n * pix_ha:,.0f} ha (approx, 10 m = 0.01 ha)  {nm}")
    classes = [
        ("paddy_likely", "Likely paddy (50 to 99%)", (p20 >= 50), "#1b9e3a"),
        ("paddy_possible", "Possible paddy (20 to 49%)", (p20 >= 20) & (p20 < 50), "#f0c419"),
        ("paddy_unlikely", "Unlikely paddy (5 to 19%)", (p20 >= 5) & (p20 < 20), "#d9d2a0"),
    ]
    for lid, nm, m, col in classes:
        mb = layer_img(m, col, lid + ".png", 225 if lid != "paddy_unlikely" else 150)
        print(f"  {lid}.png {mb:.2f} MB, pixels {int(m.sum()):,}")
        layers.append({"id": lid, "name": nm, "group": "Paddy map (v3)", "file": "data/img/" + lid + ".png",
                       "bounds": paddy_bounds, "on": lid == "paddy_likely", "color": col})

    # ---- flood at 30 m
    with rasterio.open(RAS / "flood" / "M3_flood_map_v2.tif") as r:
        f = r.read()
        ftr = r.transform
        fh, fw = r.height, r.width
        fres = ftr.a
        fb = [[ftr.f - fh * fres, ftr.c], [ftr.f, ftr.c + fw * fres]]
    names = ["flood_any", "flood_both", "flood_radar_only", "flood_optical_only", "uncertain_dark", "perm_water",
             "days_best", "days_max", "analysed"]
    b = dict(zip(names, f))
    flood_layers = [
        ("flood_both", "Flood: radar and optical agree", b["flood_both"] > 0, "#08306b", True),
        ("flood_radar_only", "Flood: radar only", b["flood_radar_only"] > 0, "#2171b5", True),
        ("flood_optical_only", "Flood: optical only (one image, 30 Nov)", b["flood_optical_only"] > 0, "#41b6c4", True),
        ("uncertain_dark", "Dark before the flood (cannot tell)", b["uncertain_dark"] > 0, "#ff9800", False),
        ("perm_water", "Permanent water (not analysed)", b["perm_water"] > 0, "#9e9e9e", False),
    ]
    for lid, nm, m, col, on in flood_layers:
        mb = layer_img(m, col, lid + ".png", 235)
        print(f"  {lid}.png {mb:.2f} MB, pixels {int(m.sum()):,}")
        layers.append({"id": lid, "name": nm, "group": "Flood map (v2), Cyclone Ditwah 27 Nov 2025",
                       "file": "data/img/" + lid + ".png", "bounds": fb, "on": on, "color": col})

    # ---- flooded paddy: paddy (20 m, prob >= 50) that falls on a flood pixel
    H2, W2 = p20.shape
    rows = ((np.arange(H2) + 0.5) * 20 / 111320.0)  # not used, kept simple below
    lon = paddy_bounds[0][1] + (np.arange(W2) + 0.5) * (2 * res10)
    lat = paddy_bounds[1][0] - (np.arange(H2) + 0.5) * (2 * res10)
    ci = np.floor((lon - ftr.c) / fres).astype(int)
    ri = np.floor((ftr.f - lat) / fres).astype(int)
    okc = (ci >= 0) & (ci < fw)
    okr = (ri >= 0) & (ri < fh)
    fl = np.zeros((H2, W2), dtype=bool)
    sub = b["flood_any"][np.ix_(np.clip(ri, 0, fh - 1), np.clip(ci, 0, fw - 1))] > 0
    fl[:] = sub & okr[:, None] & okc[None, :]
    fp = fl & (p20 >= 50)
    mb = layer_img(fp, "#e31a1c", "flooded_paddy.png", 245)
    print(f"  flooded_paddy.png {mb:.2f} MB, pixels {int(fp.sum()):,} (20 m)")
    layers.insert(0, {"id": "flooded_paddy", "name": "Flooded paddy (likely paddy and flood)", "group": "Flood and paddy together",
                      "file": "data/img/flooded_paddy.png", "bounds": paddy_bounds, "on": True, "color": "#e31a1c"})
    return layers, paddy_bounds


# ---------------------------------------------------------------- tables
def read(name):
    return pd.read_csv(RES / name)


def make_fields():
    st = read("M3_field_flood_stage_v2.csv")
    sh = read("M3_field_flood_share_v2.csv")
    nd = read("M3_ndvi_series_v1.csv")
    nd["date"] = pd.to_datetime(nd["date"]).dt.strftime("%Y-%m-%d")
    series = {}
    for fid, g in nd.sort_values("date").groupby("fid"):
        series[fid] = [[d, round(float(v), 3), int(n)] for d, v, n in zip(g["date"], g["NDVI"], g["n_pixels"])]
    m = st.merge(sh.drop(columns=["crop"]), on="fid", how="left")
    feats = []
    base = MOD / "outputs" / "reference_dataset" / "qgis_polygons" / "data" / "polygons" / "accepted"
    for d in ["Colombo", "Gampaha", "Ratnapura"]:
        p = next((base / d / "GeoJSON").glob("*.geojson"))  # Gampaha file is named *.shp.geojson, also matches
        g = json.loads(p.read_text(encoding="utf-8"))
        for ft in g["features"]:
            fid = ft["properties"]["field_id"]
            r = m[m.fid == fid]
            if r.empty:
                continue
            r = r.iloc[0]

            def val(k, nd_=3):
                v = r[k]
                if pd.isna(v):
                    return None
                if isinstance(v, (float, np.floating)):
                    return round(float(v), nd_)
                return v.item() if hasattr(v, "item") else v

            props = {
                "fid": fid, "crop": r["crop"], "district": r["district"],
                "flood_evidence": val("flood_evidence_v2"), "radar_flood": val("flood_evidence"),
                "optical_water": val("optical_water"), "wet_before": val("wet_before"),
                "stage": val("stage_v2"), "stage_conf": val("stage_confidence"), "stage_source": val("stage_source"),
                "planting_date": val("planting_date"), "dap": val("dap_at_flood", 0),
                "ndvi_before": val("ndvi_before"), "ndvi_before_date": val("ndvi_before_date"),
                "ndvi_after": val("ndvi_after"), "ndvi_after_date": val("ndvi_after_date"),
                "ndvi_check": val("ndvi_check"),
                "share_flood": val("flood_any", 2), "share_both": val("flood_both", 2),
                "share_optical_only": val("flood_optical_only", 2), "share_radar_only": val("flood_radar_only", 2),
                "share_perm_water": val("perm_water", 2), "share_analysed": val("analysed", 2),
                "has_series": fid in series,
            }
            feats.append({"type": "Feature", "properties": props, "geometry": ft["geometry"]})
    (OUT / "fields.geojson").write_text(json.dumps({"type": "FeatureCollection", "features": feats}), encoding="utf-8")
    (OUT / "ndvi_series.json").write_text(json.dumps(series), encoding="utf-8")
    pad = m[m.crop == "Paddy"]
    summary = {
        "n_fields": int(len(m)), "n_paddy": int(len(pad)),
        "flood_evidence": pad["flood_evidence_v2"].value_counts().to_dict(),
        "stage": pad["stage_v2"].value_counts().to_dict(),
        "ndvi_check": pad["ndvi_check"].fillna("").value_counts().to_dict(),
    }
    cols = ["fid", "district", "flood_evidence_v2", "flood_any", "flood_both", "stage_v2", "stage_confidence",
            "planting_date", "ndvi_before", "ndvi_after", "ndvi_check"]
    table = []
    for _, r in pad.iterrows():
        row = {}
        for c in cols:
            v = r[c]
            row[c] = None if pd.isna(v) else (round(float(v), 3) if isinstance(v, (float, np.floating)) else v)
        table.append(row)
    return summary, table


def make_areas():
    fl = read("M3_flood_area_by_district_v2.csv")
    fl = fl.set_index("ADM2_NAME")
    dcs = read("map_area_vs_DCS_Maha_2024_25.csv").set_index("district")
    rows = []
    for d in DISTRICTS:
        f = fl.loc[d]
        c = dcs.loc[d]
        rows.append({
            "district": d,
            "dcs_gross_sown_ha": float(c["dcs_gross_sown_ha"]), "dcs_net_harvested_ha": float(c["dcs_net_harvested_ha"]),
            "map_ha_at_0_5": float(c["map_v3_ha_at_0.5"]), "map_ha_at_0_7": float(c["map_v3_ha_at_0.7"]),
            "map_ha_expected": float(c["map_v3_ha_expected"]), "ratio_at_0_5": float(c["ratio_v3_at_0.5"]),
            "paddy_analysed_ha": float(f["paddy_analysed_ha"]), "paddy_flood_ha": float(f["paddy_flood_ha"]),
            "paddy_flood_both_ha": float(f["paddy_flood_both_ha"]),
            "paddy_flood_radar_only_ha": float(f["paddy_flood_radar_only_ha"]),
            "paddy_flood_optical_only_ha": float(f["paddy_flood_optical_only_ha"]),
            "paddy_uncertain_dark_ha": float(f["paddy_uncertain_dark_ha"]),
        })
    tot = dcs.loc["Total"]
    total = {"dcs_gross_sown_ha": float(tot["dcs_gross_sown_ha"]), "map_ha_at_0_5": float(tot["map_v3_ha_at_0.5"]),
             "map_ha_at_0_7": float(tot["map_v3_ha_at_0.7"]), "map_ha_expected": float(tot["map_v3_ha_expected"]),
             "ratio_at_0_5": float(tot["ratio_v3_at_0.5"])}
    return rows, total


def make_districts():
    src = MOD / "web" / "data" / "districts.geojson"
    g = json.loads(src.read_text(encoding="utf-8"))
    for ft in g["features"]:
        ft["properties"]["studied"] = ft["properties"].get("name") in DISTRICTS
    (OUT / "districts.geojson").write_text(json.dumps(g), encoding="utf-8")


def main():
    print("pictures ...")
    layers, paddy_bounds = make_pictures()
    print("fields ...")
    fsum, ftable = make_fields()
    print("areas ...")
    areas, total = make_areas()
    make_districts()
    summary = {
        "generated": date.today().isoformat(),
        "title": "Agricultural and Livelihood Impact Assessment",
        "scope": "Kelani basin: Colombo, Gampaha, Kalutara, Ratnapura. Cyclone Ditwah, 27 Nov 2025. Flood only.",
        "districts": DISTRICTS,
        "layers": layers,
        "areas": areas, "areas_total": total,
        "strata": [{"id": s[0], "name": s[1], "prob": s[2], "area_ha": s[3], "points": s[4], "paddy": s[5],
                    "not_paddy": s[6], "not_sure": s[7]} for s in STRATA],
        "corrected_area": corrected_area(),
        "fields": fsum, "paddy_fields": ftable,
    }
    (OUT / "summary.json").write_text(json.dumps(summary, indent=1), encoding="utf-8")
    print("corrected area:", summary["corrected_area"])
    print("done ->", OUT)


if __name__ == "__main__":
    main()
