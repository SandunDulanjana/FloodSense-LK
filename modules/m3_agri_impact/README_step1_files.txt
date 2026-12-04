M3 Step 1 (Paddy / Not-paddy crop map): files made on 3-4 Dec 2026.
Copy into modules/m3_agri_impact keeping the same folder names.

src/gee/ee_paddy_map_v2.js         first map (100 polygons)
src/gee/ee_paddy_map_v3.js         corrected map (adds sure not-paddy points)
src/gee/ee_season_check_v1.js      season check with Sentinel-1 radar and NDVI (experiment)
src/experiments/pp1_vs_alphaearth_fusion.py     PP1 vs AlphaEarth on the same fields
src/experiments/threshold_test_alphaearth.py    0.5 cut-off test
outputs/results/map_area_vs_DCS_Maha_2024_25.csv  map area compared with DCS (Table 2, acres converted to ha)
Data source for the DCS columns: DCS Paddy Statistics 2024/25 Maha, Table 2.
