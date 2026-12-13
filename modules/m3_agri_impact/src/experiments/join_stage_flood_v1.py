"""M3 Step 3 - join crop stage to the Step 2 flood table, per field.

Inputs  (both made by earlier scripts, in outputs/results):
    M3_field_flood_table_v1.csv   from flood_table_v1.py       (Step 2: flooded yes/no, days under water)
    M3_field_stage_table_v1.csv   from stage_at_flood_v1.py    (Step 3: planting date and stage on 27 Nov 2025)
Output:
    M3_field_flood_stage_v1.csv   one row per field with both

Run from the module folder, no arguments needed:
    python src/experiments/join_stage_flood_v1.py
"""
from pathlib import Path
import pandas as pd

RES = Path(__file__).resolve().parents[2] / 'outputs' / 'results'
flood = pd.read_csv(RES / 'M3_field_flood_table_v1.csv')
stage = pd.read_csv(RES / 'M3_field_stage_table_v1.csv')
keep = ['fid', 'use_for_stage', 'planting_date', 'dap_at_flood', 'stage_at_flood', 'confidence', 'curve_used']
m = flood.merge(stage[keep].rename(columns={'confidence': 'stage_confidence'}), on='fid', how='left')
m.to_csv(RES / 'M3_field_flood_stage_v1.csv', index=False)
print('written', RES / 'M3_field_flood_stage_v1.csv', len(m), 'fields')
y = m[(m.flood_evidence == 'Yes') & (m.crop == 'Paddy')]
print('Flooded paddy fields and their stage:')
print(y[['fid', 'max_drop_db', 'days_best', 'days_max', 'planting_date', 'dap_at_flood', 'stage_at_flood', 'stage_confidence']].to_string(index=False))
print()
print(m[m.crop == 'Paddy'].groupby(['district', 'stage_at_flood']).size().unstack(fill_value=0))
