"""M3 Step 3 - planting date and crop stage at flood time, per field (Cyclone Ditwah, flood date 27 Nov 2025).

Input  (made by src/gee/ee_stage_series_v1.js):
    outputs/results/M3_stage_series_v1.csv   Sentinel-1 VV and VH per field per satellite date, Aug 2025 to Mar 2026
Output:
    outputs/results/M3_field_stage_table_v1.csv

Run from the module folder, no arguments needed:
    python src/experiments/stage_at_flood_v1.py
(For a test you can give another file: python src/experiments/stage_at_flood_v1.py <series.csv>)

Rule (simple, every number can be checked):
  1. Use one orbit only (the orbit with most dates), so the angle of view does not change.
  2. A planting looks like a DIP then a RISE in VH: a flooded, newly planted field is dark (low VH),
     then VH rises as the plants grow. Look for a local low point in VH between 1 Oct 2025 and 15 Jan 2026
     (version 3: September dips are ignored. They came from the end of the Yala crop and fooled version 2.)
     that is followed, within the next 3 satellite dates (about 36 days), by a rise of at least MIN_RISE_DB.
  3. Planting date = the date of the low point. The error is about plus or minus 6 days (revisit is 12 days).
  4. Days after planting (DAP) on the flood date = 27 Nov 2025 minus planting date.
  5. Stage: DAP < 0 not yet planted at flood time (or planted after it); 0-20 seedling; 21-50 tillering;
     51-80 booting; 81 or more ripening. (Cut-offs are for a 3.5-month Maha rice, tune them with DCS/DOA.)
  6. Confidence: high = rise 4 dB or more and low point on or before 14 Nov; medium = rise 2.5-4 dB;
     low = low point on or after 26 Nov (planting can be mixed with flood water) or rise under 2.5 dB.
     A low point on or after 26 Nov (flood water or later planting) is NOT used. Then the search is repeated on the
     curve BEFORE the flood only (dates up to 26 Nov), with confidence 'low', because only 1-2 dates follow the low point.
     If no dip-then-rise is found but the last two pre-flood passes (14 and 26 Nov) are at least 3 dB darker than the
     Aug-21 Oct level, the field is called 'prepared or just planted (dark, no growth signal yet)', confidence low.
     Stage is meant for PADDY fields (column use_for_stage); tea and other crops have no such planting cycle.
     No dip then rise = 'no clear cycle'.
"""
import sys
from pathlib import Path
import pandas as pd
import numpy as np

MOD = Path(__file__).resolve().parents[2]
RES = MOD / 'outputs' / 'results'
SERIES = sys.argv[1] if len(sys.argv) > 1 else RES / 'M3_stage_series_v1.csv'
OUT = RES / 'M3_field_stage_table_v1.csv'

FLOOD = pd.Timestamp('2025-11-27')
SEARCH_FROM, SEARCH_TO = pd.Timestamp('2025-10-01'), pd.Timestamp('2026-01-15')   # v3: Maha main planting window; Sep dips (Yala end) ignored
BASE_FROM, BASE_TO = pd.Timestamp('2025-08-01'), pd.Timestamp('2025-10-21')       # 'before' level for the dark-but-no-growth rule
DARK_DROP_DB = 3.0
LOOK_AHEAD = 3          # satellite dates after the low point
MIN_RISE_DB = 2.0       # smallest rise that counts as a planting signal (then graded by confidence)
STAGES = [(21, 'seedling'), (51, 'tillering'), (81, 'booting')]   # DAP upper limits; above = ripening

s = pd.read_csv(SERIES, parse_dates=['date'])
orbit = s.groupby('orbit').date.nunique().idxmax()
s = s[s.orbit == orbit]
print('using orbit', orbit, 'dates:', s.date.nunique())
vh = s.pivot(index='fid', columns='date', values='VH').sort_index(axis=1)
crop = s.drop_duplicates('fid').set_index('fid').crop
dates = list(vh.columns)

def stage_of(dap):
    if dap <= 0:
        return 'planted at or after the flood'
    for lim, name in STAGES:
        if dap < lim:
            return name
    return 'ripening'

def find_planting(y, last_date=None):
    """Best dip-then-rise in the series y (one value per date). Returns (i, date, rise) or None."""
    best = None
    for i, d in enumerate(dates):
        if not (SEARCH_FROM <= d <= SEARCH_TO) or np.isnan(y[i]):
            continue
        if last_date is not None and d > last_date:
            continue
        prev = y[i - 1] if i > 0 else np.inf
        nxt = y[i + 1] if i + 1 < len(y) else np.inf
        if not (y[i] <= prev and y[i] <= nxt):       # local low point
            continue
        after = y[i + 1:i + 1 + LOOK_AHEAD]
        ad = dates[i + 1:i + 1 + LOOK_AHEAD]
        if last_date is not None:
            keep = [k for k, dd in enumerate(ad) if dd <= last_date]
            after = after[keep]
        after = after[~np.isnan(after)]
        if len(after) == 0:
            continue
        rise = after.max() - y[i]
        if rise >= MIN_RISE_DB and (best is None or rise > best[2]):
            best = (i, d, rise)
    return best

LAST_PRE = pd.Timestamp('2025-11-26')   # last satellite date before the flood water
rows = []
for fid, y in vh.iterrows():
    y = y.values.astype(float)
    best = find_planting(y)
    source = 'full curve'
    if best is not None and best[1] >= LAST_PRE:
        # the low point is flood water or a later planting: use only the curve BEFORE the flood
        best = find_planting(y, last_date=LAST_PRE)
        source = 'pre-flood curve only'
    dark_no_growth = False
    if best is None:
        base = np.nanmean([y[k] for k, d in enumerate(dates) if BASE_FROM <= d <= BASE_TO])
        last2 = [y[k] for k, d in enumerate(dates) if pd.Timestamp('2025-11-14') <= d <= LAST_PRE]
        dark_no_growth = (base - np.nanmin(last2)) >= DARK_DROP_DB
    r = {'fid': fid, 'crop': crop[fid], 'use_for_stage': 'yes' if crop[fid] == 'Paddy' else 'no (stage rule is for paddy)',
         'district': {'COL': 'Colombo', 'GAM': 'Gampaha', 'RAT': 'Ratnapura', 'KAL': 'Kalutara'}.get(fid[:3])}
    if best is None and dark_no_growth:
        r.update(planting_date=None, low_date=None, dap_at_flood=np.nan,
                 stage_at_flood='prepared or just planted (dark, no growth signal yet)',
                 confidence='low', rise_db=np.nan, low_vh=np.nan, curve_used=source)
    elif best is None:
        r.update(planting_date=None, low_date=None, dap_at_flood=np.nan,
                 stage_at_flood='no clear planting before the flood' if source != 'full curve' else 'no clear cycle',
                 confidence='none', rise_db=np.nan, low_vh=np.nan, curve_used=source)
    else:
        i, d, rise = best
        dap = (FLOOD - d).days
        if source == 'full curve':
            conf = 'high' if (rise >= 4 and d <= pd.Timestamp('2025-11-14')) else ('medium' if rise >= 2.5 else 'low')
        else:
            conf = 'low'     # only one or two dates after the low point
        r.update(planting_date=d.date(), low_date=d.date(), dap_at_flood=dap, stage_at_flood=stage_of(dap),
                 confidence=conf, rise_db=round(rise, 2), low_vh=round(y[i], 2), curve_used=source)
    rows.append(r)
out = pd.DataFrame(rows)
out.to_csv(OUT, index=False)
print('written', OUT, len(out), 'fields')
pad = out[out.crop == 'Paddy']
print(pad.groupby(['stage_at_flood', 'confidence']).size())
print(pad[['fid', 'planting_date', 'dap_at_flood', 'stage_at_flood', 'confidence', 'rise_db', 'curve_used']].to_string(index=False))
