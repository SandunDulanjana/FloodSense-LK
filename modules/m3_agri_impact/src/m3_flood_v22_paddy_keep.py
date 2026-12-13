import numpy as np, rasterio, pandas as pd
fr=rasterio.open('/mnt/user-data/uploads/c3ae8717-M3_flood_map_v2.tif'); b=fr.read()
fa,both,rad,opt=[b[i]>0 for i in range(4)]
un=np.load('un.npy'); PS=np.load('PS.npy'); sup=np.load('sup.npy'); pad=np.load('pad.npy'); dist=np.load('dist.npy')
print('flood_any px total',fa.sum(),' in paddy',(fa&pad).sum(),' outside paddy',(fa&~pad).sum())
strict=fa&(PS>=10)&~((~sup)&(PS<30))
keep=fa&(pad|strict)             # paddy: keep everything; non-paddy: strict rule
small_pad=keep&pad&~strict       # paddy pixels kept only because of the paddy exception
print('v2.2 keep',keep.sum(),'small-in-paddy flagged',small_pad.sum())
print('UNOSAT agreement: v2',round((fa&un).sum()/fa.sum()*100,1),' v2.1',round((strict&un).sum()/strict.sum()*100,1),' v2.2',round((keep&un).sum()/keep.sum()*100,1))
print('small-in-paddy inside UNOSAT %',round((small_pad&un).sum()/max(small_pad.sum(),1)*100,1))
print('paddy only: v2',round((fa&pad&un).sum()/(fa&pad).sum()*100,1))
bands=[('flood_any',keep),('flood_both',both&keep),('flood_radar_only',rad&~both&keep),('flood_optical_only',opt&~both&keep),
 ('paddy_small_patch_flag',small_pad),('removed_nonpaddy',fa&~keep),('unosat_flood_ref',un),('uncertain_dark',b[4]>0),('perm_water',b[5]>0),('analysed',b[8]>0),('paddy_map_v3',pad)]
prof=fr.profile; prof.update(count=len(bands),dtype='uint8',compress='lzw',nodata=None)
with rasterio.open('out21/M3_flood_map_v2_2.tif','w',**prof) as d:
    for i,(n,a) in enumerate(bands,1): d.write(a.astype('uint8'),i); d.set_band_description(i,n)
import geopandas as gpd
names=['Colombo','Gampaha','Kalutara','Ratnapura']
dg=gpd.read_file('/mnt/user-data/uploads/Downloads/SriLanka_districts.geojson'); order=list(dg[dg.ADM2_NAME.isin(names)].ADM2_NAME)
off={'Ratnapura':(1356,90,827,439),'Colombo':(1060,659,67,334),'Gampaha':(3086,1134,104,1848),'Kalutara':(822,342,166,315)}
v2={'any':fa,'both':both,'radar':rad&~both,'optical':opt&~both}; v22={'any':keep,'both':both&keep,'radar':rad&~both&keep,'optical':opt&~both&keep}
rows=[]
for i,nm in enumerate(order):
    m=(dist==i+1)&pad; r={'district':nm}
    for j,k in enumerate(v2):
        a=(v2[k]&m).sum()*.09; c=(v22[k]&m).sum()*.09
        r[f'{k}_v2_official_ha']=off[nm][j]; r[f'{k}_v22_scaled_ha']=round(off[nm][j]*c/a) if a else 0
    r['small_patch_in_paddy_scaled_ha']=round(off[nm][0]*(small_pad&m).sum()/max((fa&m).sum(),1))
    rows.append(r)
t=pd.DataFrame(rows).set_index('district'); t.loc['Total']=t.sum(); t.to_csv('out21/M3_flood_area_by_district_v2_2.csv'); pd.set_option('display.width',250); print(t.T.to_string())
