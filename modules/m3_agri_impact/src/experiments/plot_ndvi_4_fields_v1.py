"""M3 - NDVI chart of the 4 flooded paddy fields (Sentinel-2, Sep 2025 to Jan 2026), drawn from the CSV.
Input : outputs/results/M3_ndvi_series_v1.csv   (from src/gee/ee_ndvi_series_v1.js)
Output: outputs/figures/M3_ndvi_chart_4_fields_v1.png
Run from the module folder:  python src/experiments/plot_ndvi_4_fields_v1.py
"""
from pathlib import Path
import pandas as pd
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.dates as mdates

MOD = Path(__file__).resolve().parents[2]
FIELDS = ['COL_PAD_006', 'COL_PAD_007', 'GAM_PAD_009', 'GAM_PAD_011']
COLORS = {'COL_PAD_006': '#1f77b4', 'COL_PAD_007': '#d62728', 'GAM_PAD_009': '#ff9900', 'GAM_PAD_011': '#2ca02c'}
GAP_DAYS = 16        # longer gap = no line, only a dotted grey guide
MIN_PIX = 5          # ignore a date if fewer than 5 clear pixels were in the field

n = pd.read_csv(MOD / 'outputs' / 'results' / 'M3_ndvi_series_v1.csv', parse_dates=['date'])
n = n[(n.fid.isin(FIELDS)) & (n.n_pixels >= MIN_PIX)].sort_values('date')

fig, ax = plt.subplots(figsize=(10, 5.2), dpi=150)
ax.axhspan(-1, 0.1, color='#cfe3f5', alpha=0.5, lw=0)
ax.text(pd.Timestamp('2025-09-02'), -0.9, 'NDVI below 0.1 = open water', fontsize=9, color='#3b6ea5')
for f in FIELDS:
    d = n[n.fid == f]
    ax.plot(d.date, d.NDVI, 'o', color=COLORS[f], ms=4, label=f)
    # solid line between dates 16 days apart or less; dotted grey line across a gap (no clear image)
    for (d0, v0), (d1, v1) in zip(zip(d.date, d.NDVI), zip(d.date.iloc[1:], d.NDVI.iloc[1:])):
        if (d1 - d0).days <= GAP_DAYS:
            ax.plot([d0, d1], [v0, v1], '-', color=COLORS[f], lw=1.2)
        else:
            ax.plot([d0, d1], [v0, v1], ':', color='#aaaaaa', lw=0.9)
ax.axvline(pd.Timestamp('2025-11-27'), color='black', ls='--', lw=1)
ax.text(pd.Timestamp('2025-11-26'), 0.97, 'Flood\n27 Nov 2025', ha='right', va='top', fontsize=9)
ax.set_ylim(-1, 1)
ax.set_xlim(pd.Timestamp('2025-08-28'), pd.Timestamp('2026-02-03'))
ax.set_ylabel('NDVI (Sentinel-2, field mean)')
ax.set_title('NDVI of the four flooded paddy fields (flood 27 Nov 2025)', fontsize=12, loc='left')
ax.xaxis.set_major_locator(mdates.MonthLocator())
ax.xaxis.set_major_formatter(mdates.DateFormatter('%d %b'))
ax.grid(alpha=0.3)
ax.legend(loc='lower right', frameon=False, ncol=2)
fig.text(0.01, 0.01, 'Clear pixels only (Cloud Score+ 0.6); dates with fewer than 5 clear pixels left out. Dotted grey = gap with no clear image (6 to 29 Nov).', fontsize=7.5, color='#555')
fig.tight_layout(rect=(0, 0.03, 1, 1))
out = MOD / 'outputs' / 'figures'
out.mkdir(parents=True, exist_ok=True)
fig.savefig(out / 'M3_ndvi_chart_4_fields_v1.png')
print('written', out / 'M3_ndvi_chart_4_fields_v1.png')
