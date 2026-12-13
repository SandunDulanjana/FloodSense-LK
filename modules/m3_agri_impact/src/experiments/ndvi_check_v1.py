"""M3 Step 2 + Step 3 fix - add the Sentinel-2 NDVI check to the field flood table and the crop stage table.

Why: the Check 1 / Check 2 work and the NDVI series showed three things.
  1. On 30 Nov 2025 (3 days after the flood) the 4 radar-flooded paddy fields have NDVI below 0 = open water.
     So Sentinel-2 confirms the radar flood. It also shows 5 more paddy fields under water that the radar rule missed
     (3 of them were already dark before the flood, so the radar rule 'new drop of 4 dB' cannot see a flood there).
  2. NDVI cannot give the planting date (no clear image between 6 and 29 Nov), but it can support or question the radar stage.
  3. For fields where radar found no planting, NDVI before and after the flood still tells us if a crop was there.

Inputs (outputs/results):
    M3_ndvi_series_v1.csv           from src/gee/ee_ndvi_series_v1.js      (fid, crop, date, NDVI, n_pixels)
    M3_field_flood_stage_v1.csv     from join_stage_flood_v1.py            (radar flood evidence + radar stage)
Output:
    M3_field_flood_stage_v2.csv     same rows, plus NDVI columns, flood_evidence_v2, stage_v2, ndvi_check

Run from the module folder, no arguments:
    python src/experiments/ndvi_check_v1.py

Rules (every number can be checked):
  optical water  = field mean NDVI below WATER_NDVI on the first clear image 27 Nov - 5 Dec (30 Nov in our data)
  flood_evidence_v2:
     radar Yes  + optical water        -> 'Yes (radar and optical)'
     radar Yes  + no optical water     -> 'Yes (radar only)'
     radar No   + optical water + NDVI fell by 0.30 or more since the last clear image before the flood
                                       -> 'Probable (optical only)'   (check: cloud shadow or a pond is still possible)
     radar No   + optical water, but no clear before image or a small change
                                       -> 'Uncertain (no clear before image, or small change)'
     Note: a field that was already dark in radar before the flood (wet_before = Yes) is kept as Probable when NDVI shows the jump
     to open water, because Ditwah was on 27 Nov. The wet_before column stays in the table so you can see it.
     radar No   + no optical water     -> 'No'     ('No (no optical image)' if there is no clear image)
  ndvi_before = last clear NDVI on or before 26 Nov (at least MIN_PIX pixels).
  stage_v2 keeps the radar stage, except where radar found no planting (or only 'prepared'):
     ndvi_before < 0.45 and NDVI after the flood >= 0.5   -> 'seedling' (planted in Nov, NDVI based, low confidence)
     ndvi_before < 0.45 and water or no image after       -> 'prepared or just planted (dark, no growth signal yet)'
     ndvi_before >= 0.6                                   -> 'established crop, stage unclear'
  ndvi_check (for fields that have a radar stage):
     'conflicts'  if radar says seedling / prepared but ndvi_before >= 0.6 (crop was already dense),
                  or radar says booting / ripening but ndvi_before < 0.45 (no crop yet)
     'supports'   otherwise, when ndvi_before exists;   'no clear image' when it does not.
"""
from pathlib import Path
import numpy as np
import pandas as pd

pd.set_option('display.width', 250)
pd.set_option('display.max_columns', 30)
RES = Path(__file__).resolve().parents[2] / 'outputs' / 'results'
WATER_NDVI = 0.10
DROP_NDVI = 0.30      # NDVI must fall by at least this much from the last clear image before the flood
MIN_PIX = 5
FLOOD = pd.Timestamp('2025-11-27')
LAST_PRE = pd.Timestamp('2025-11-26')
POST_END = pd.Timestamp('2025-12-05')
LOW, HIGH, GREEN = 0.45, 0.60, 0.50

n = pd.read_csv(RES / 'M3_ndvi_series_v1.csv', parse_dates=['date'])
m = pd.read_csv(RES / 'M3_field_flood_stage_v1.csv')

def pick(fid, lo, hi, last=True):
    r = n[(n.fid == fid) & (n.date >= lo) & (n.date <= hi) & (n.n_pixels >= MIN_PIX)].sort_values('date')
    if r.empty:
        return (None, np.nan)
    r = r.iloc[-1] if last else r.iloc[0]
    return (r.date.date(), float(r.NDVI))

rows = []
for _, r in m.iterrows():
    fid = r.fid
    d_b, v_b = pick(fid, pd.Timestamp('2025-09-01'), LAST_PRE, last=True)
    d_a, v_a = pick(fid, FLOOD, POST_END, last=False)
    water = (not np.isnan(v_a)) and v_a < WATER_NDVI
    radar = (r.flood_evidence == 'Yes')
    if np.isnan(v_a):
        ev = 'Yes (radar only)' if radar else 'No (no optical image)'
    elif radar:
        ev = 'Yes (radar and optical)' if water else 'Yes (radar only)'
    else:
        if water:
            # Ditwah was on 27 Nov, so strong water on 30 Nov is most likely flood water.
            # Support: NDVI before the flood was NOT open water, and fell by at least DROP_NDVI to the 30 Nov value.
            if (not np.isnan(v_b)) and (v_b - v_a) >= DROP_NDVI:
                ev = 'Probable (optical only)'
            else:
                ev = 'Uncertain (no clear before image, or small change)'
        else:
            ev = 'No'
    out = {'fid': fid, 'ndvi_before_date': d_b, 'ndvi_before': round(v_b, 3) if not np.isnan(v_b) else np.nan,
           'ndvi_after_date': d_a, 'ndvi_after': round(v_a, 3) if not np.isnan(v_a) else np.nan,
           'optical_water': 'Yes' if water else ('No' if not np.isnan(v_a) else 'no image'),
           'flood_evidence_v2': ev}
    st = r.stage_at_flood
    stage_v2, source, check = st, 'radar', ''
    if r.crop == 'Paddy':
        weak = (isinstance(st, str)) and (st.startswith('no clear') or st.startswith('prepared') or st.startswith('planted at or after'))
        if weak and not np.isnan(v_b):
            if v_b < LOW:
                if (not np.isnan(v_a)) and (not water) and v_a >= GREEN:
                    stage_v2, source = 'seedling', 'ndvi (low confidence)'
                else:
                    stage_v2, source = 'prepared or just planted (dark, no growth signal yet)', 'radar and ndvi'
            elif v_b >= HIGH:
                stage_v2, source = 'established crop, stage unclear', 'ndvi'
        if np.isnan(v_b):
            check = 'no clear image'
        elif st in ('seedling', 'prepared or just planted (dark, no growth signal yet)') and v_b >= HIGH:
            check = 'conflicts'
        elif st in ('booting', 'ripening') and v_b < LOW:
            check = 'conflicts'
        elif isinstance(st, str) and (st.startswith('no clear')):
            check = 'radar found no planting'
        else:
            check = 'supports'
    out.update(stage_v2=stage_v2, stage_source=source, ndvi_check=check)
    rows.append(out)

res = m.merge(pd.DataFrame(rows), on='fid', how='left')
res.to_csv(RES / 'M3_field_flood_stage_v2.csv', index=False)
print('written', RES / 'M3_field_flood_stage_v2.csv', len(res), 'fields')
pad = res[res.crop == 'Paddy']
print('\nFlood evidence, paddy fields (radar v1 vs v2):')
print(pd.crosstab(pad.flood_evidence, pad.flood_evidence_v2))
print('\nNDVI check of the radar stage (paddy):')
print(pad.ndvi_check.value_counts().to_string())
print('\nStage changed by NDVI:')
ch = pad[pad.stage_v2 != pad.stage_at_flood]
print(ch[['fid', 'stage_at_flood', 'stage_v2', 'ndvi_before', 'ndvi_after']].to_string(index=False))
print('\nFlooded paddy fields (v2):')
y = pad[pad.flood_evidence_v2.str.startswith(('Yes', 'Probable'))]
print(y[['fid', 'flood_evidence_v2', 'wet_before', 'stage_v2', 'stage_source', 'ndvi_before', 'ndvi_after']].to_string(index=False))
print('\nOther crops with optical water:')
o = res[(res.crop != 'Paddy') & (res.optical_water == 'Yes')]
print(o[['fid', 'crop', 'ndvi_after', 'flood_evidence', 'flood_evidence_v2']].to_string(index=False))
