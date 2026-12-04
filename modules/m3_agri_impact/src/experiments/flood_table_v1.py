"""M3 Step 2b - per-field flood table from Sentinel-1 (Cyclone Ditwah, flood date 27 Nov 2025).

Input  (made by src/gee/ee_flood_series_v1.js):
    outputs/results/M3_flood_series_v1.csv   radar VV/VH per field per satellite date
    outputs/results/M3_flood_static_v1.csv   HAND, elevation, past water occurrence per field
Output:
    outputs/results/M3_field_flood_table_v1.csv

Run from the module folder, no arguments needed:
    python src/experiments/flood_table_v1.py

Rule (simple, every number can be checked):
  1. BEFORE level  = mean VH of the two dates before the flood (14 Nov and 26 Nov).
  2. DROP on a date = BEFORE level minus VH on that date (positive = darker = more water).
  3. Flood evidence = YES if the drop is at least FLOOD_DB on 2 Dec or 8 Dec.
  4. A date is "under water" when its drop is at least LOW_DB (a bit lower, to follow the recession).
  5. Days under water are a RANGE, because the satellite passes only every 6 to 12 days:
        days_max  = first date back to normal minus the flood date
        days_min  = last low date minus first low date (0 means seen on one date only)
        days_best = middle of (last low date, first normal date) minus the flood date
"""
import sys
from pathlib import Path
import pandas as pd
import numpy as np

MOD = Path(__file__).resolve().parents[2]
RES = MOD / 'outputs' / 'results'
SERIES = sys.argv[1] if len(sys.argv) > 1 else RES / 'M3_flood_series_v1.csv'
STATIC = sys.argv[2] if len(sys.argv) > 2 else RES / 'M3_flood_static_v1.csv'
OUT = sys.argv[3] if len(sys.argv) > 3 else RES / 'M3_field_flood_table_v1.csv'

FLOOD_DATE = pd.Timestamp('2025-11-27')
PRE_DATES = ['2025-11-14', '2025-11-26']
POST_DATES = ['2025-12-02', '2025-12-08', '2025-12-20', '2026-01-01', '2026-01-13', '2026-01-25', '2026-02-06']
FLOOD_DB = 4.0      # drop needed to say "flood evidence"
LOW_DB = 3.0        # drop needed to say "still under water" on a date
WET_BEFORE_DB = -20.0   # VH already this dark before the flood = field already wet (planned paddy water)

s = pd.read_csv(SERIES)
st = pd.read_csv(STATIC).set_index('fid')
vh = s.pivot(index='fid', columns='date', values='VH')
vv = s.pivot(index='fid', columns='date', values='VV')
meta = s.drop_duplicates('fid').set_index('fid')[['crop']]
meta['district'] = meta.index.str[:3].map({'COL': 'Colombo', 'GAM': 'Gampaha', 'RAT': 'Ratnapura', 'KAL': 'Kalutara'})
meta = meta.join(st[['hand', 'elv', 'occ']])

pre = vh[PRE_DATES].mean(axis=1)
meta['vh_before'] = pre.round(2)
for d in POST_DATES:
    meta['drop_' + d[5:].replace('-', '')] = (pre - vh[d]).round(2)
meta['max_drop_db'] = pd.concat([pre - vh['2025-12-02'], pre - vh['2025-12-08']], axis=1).max(axis=1).round(2)
meta['flood_evidence'] = np.where(meta.max_drop_db >= FLOOD_DB, 'Yes', 'No')
meta['wet_before'] = np.where(meta.vh_before <= WET_BEFORE_DB, 'Yes', 'No')

first_low, last_low, first_ok, dmin, dbest, dmax = [], [], [], [], [], []
for fid in meta.index:
    if meta.at[fid, 'flood_evidence'] != 'Yes':
        for L in (first_low, last_low, first_ok, dmin, dbest, dmax):
            L.append(np.nan)
        continue
    low = [d for d in POST_DATES if pre[fid] - vh.at[fid, d] >= LOW_DB]
    # keep the first run of low dates that starts at the first post-flood date seen low
    run = []
    for d in POST_DATES:
        if d in low and (not run or POST_DATES.index(d) == POST_DATES.index(run[-1]) + 1):
            run.append(d)
        elif run:
            break
    fl, ll = pd.Timestamp(run[0]), pd.Timestamp(run[-1])
    nxt = POST_DATES.index(run[-1]) + 1
    ok = pd.Timestamp(POST_DATES[nxt]) if nxt < len(POST_DATES) else pd.NaT
    first_low.append(fl.date()); last_low.append(ll.date()); first_ok.append(ok.date() if pd.notna(ok) else None)
    dmin.append((ll - fl).days)
    dmax.append((ok - FLOOD_DATE).days if pd.notna(ok) else np.nan)
    dbest.append(((ll - FLOOD_DATE).days + (ok - FLOOD_DATE).days) / 2 if pd.notna(ok) else np.nan)
meta['first_low_date'] = first_low
meta['last_low_date'] = last_low
meta['first_normal_date'] = first_ok
meta['days_min_seen'] = dmin
meta['days_best'] = dbest
meta['days_max'] = dmax

def note(r):
    if r.flood_evidence == 'No':
        return 'no new drop after the flood date'
    n = 'new drop after the flood date'
    if r.wet_before == 'Yes':
        n += '; field was already dark before the flood (planned paddy water?), so treat with care'
    return n
meta['note'] = meta.apply(note, axis=1)

meta = meta.reset_index().rename(columns={'index': 'fid'})
meta.to_csv(OUT, index=False)
print('written', OUT, len(meta), 'fields')
print(meta.groupby(['crop', 'flood_evidence']).size().unstack(fill_value=0))
print(meta[meta.flood_evidence == 'Yes'][['fid', 'crop', 'hand', 'max_drop_db', 'wet_before', 'first_low_date',
                                        'last_low_date', 'first_normal_date', 'days_min_seen', 'days_best', 'days_max']].to_string(index=False))
