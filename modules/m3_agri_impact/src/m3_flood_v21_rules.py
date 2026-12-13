# M3 flood map v2.1 - rules and checks (run in order: agree -> rules -> build). Inputs: flood map v2 tif, paddy map v3, UNOSAT FL20251128LKA shapefile, SriLanka_districts.geojson.
# Paths point to the sandbox copies; change them to your own folders to re-run.
# ---- step 1: agreement with UNOSAT ----
import numpy as np, rasterio, geopandas as gpd, pandas as pd
from rasterio import features
from scipy import ndimage as ndi
P='/home/claude/unosat/FL20251128LKA_SHP/'
fr=rasterio.open('/mnt/user-data/uploads/c3ae8717-M3_flood_map_v2.tif')
b=fr.read(); fa,both,rad,opt=[b[i]>0 for i in range(4)]
print(fr.descriptions, b.shape)
def rast(n):
    g=gpd.read_file(P+n+'.shp').to_crs(fr.crs)
    return features.rasterize(((geom,1) for geom in g.geometry),out_shape=fr.shape,transform=fr.transform,all_touched=False,dtype='uint8')>0
un=rast('Multisensors_20251126_20251202_FloodExtent_SriLanka')
try: cloud=rast('S2_20251130_20251202_CloudObstruction')
except Exception as e: cloud=np.zeros_like(un); print(e)
ana=b[list(fr.descriptions).index('analysed')]>0 if 'analysed' in fr.descriptions else None
np.save('un.npy',un); np.save('cloud.npy',cloud)
print('unosat px',un.sum(),'cloud px',cloud.sum(),'flood_any',fa.sum())
lab,n=ndi.label(fa,structure=np.ones((3,3)))
size=ndi.sum(fa,lab,np.arange(1,n+1))
sz=np.zeros(n+1);sz[1:]=size; PS=sz[lab]
def rep(mask,name):
    m=mask&fa; k=m.sum(); 
    nc=m&~cloud
    print(f'{name:28s} px={k:8d}  inside UNOSAT={ (m&un).sum()/k*100:5.1f}%   (excluding cloud-masked: {(nc&un).sum()/max(nc.sum(),1)*100:5.1f}%)')
rep(fa,'all flood_any')
rep(both,'both sensors'); rep(rad&~both,'radar only'); rep(opt&~both,'optical only')
for lo,hi in [(1,5),(5,10),(10,15),(15,30),(30,100),(100,10**9)]:
    rep((PS>=lo)&(PS<hi),f'patch {lo}-{hi-1 if hi<10**9 else "+"} px')

# ---- step 2: test rules ----
import numpy as np, rasterio, geopandas as gpd, pandas as pd
from rasterio import features
from rasterio.warp import reproject, Resampling
from scipy import ndimage as ndi
fr=rasterio.open('/mnt/user-data/uploads/c3ae8717-M3_flood_map_v2.tif'); b=fr.read()
fa,both,rad,opt=[b[i]>0 for i in range(4)]
un=np.load('un.npy')
pm=rasterio.open('/mnt/user-data/uploads/FloodSense-LK/modules/m3_agri_impact/outputs/rasters/paddy maps/M3_paddy_map_v3_2025.tif')
d=np.zeros(fr.shape,'float32'); reproject(rasterio.band(pm,1),d,dst_transform=fr.transform,dst_crs=fr.crs,resampling=Resampling.average)
pad=d>=0.5
dg=gpd.read_file('/mnt/user-data/uploads/Downloads/SriLanka_districts.geojson').to_crs(fr.crs)
dg=dg[dg.ADM2_NAME.isin(['Colombo','Gampaha','Kalutara','Ratnapura'])]
dist=np.zeros(fr.shape,'uint8'); names=list(dg.ADM2_NAME)
for i,g in enumerate(dg.geometry): 
    m=features.rasterize([(g,i+1)],out_shape=fr.shape,transform=fr.transform,dtype='uint8'); dist[m>0]=i+1
lab,n=ndi.label(fa,structure=np.ones((3,3)))
idx=np.arange(1,n+1)
sz=np.r_[0,ndi.sum(fa,lab,idx)]; PS=sz[lab]
nb=np.r_[0,ndi.sum(both,lab,idx)]; no=np.r_[0,ndi.sum(opt,lab,idx)]; nr=np.r_[0,ndi.sum(rad,lab,idx)]
ndn=np.r_[0,ndi.sum(un&fa,lab,idx)]
# patch type: has any both/optical px => 'optical-supported' else radar-only
sup=(nb+no)[lab]>0
R={'v2 (now)':fa,
 'A  size>=10':fa&(PS>=10),
 'B  size>=15':fa&(PS>=15),
 'C  radar-only patch needs >=30':fa&~((~sup)&(PS<30)),
 'D  A + C':fa&(PS>=10)&~((~sup)&(PS<30)),
 'E  B + C':fa&(PS>=15)&~((~sup)&(PS<30))}
rows=[]
for k,m in R.items():
    kept=m; rem=fa&~m
    r={'rule':k,'flood px kept':int(kept.sum()),'kept inside UNOSAT %':round((kept&un).sum()/max(kept.sum(),1)*100,1),
       'removed px':int(rem.sum()),'removed inside UNOSAT %':round((rem&un).sum()/max(rem.sum(),1)*100,1) if rem.sum() else None,
       'paddy flood ha (local calc)':round((kept&pad).sum()*.09)}
    for i,nme in enumerate(names): r[nme]=round((kept&pad&(dist==i+1)).sum()*.09)
    rows.append(r)
df=pd.DataFrame(rows); pd.set_option('display.width',250); print(df.to_string(index=False))
df.to_csv('rules_summary.csv',index=False)
print('paddy flood inside UNOSAT %',(fa&pad&un).sum()/(fa&pad).sum()*100)
for e,m in [('both',both),('radar only',rad&~both),('optical only',opt&~both)]:
    mm=m&pad; print(e,'paddy px',mm.sum(),'inside UNOSAT %',round((mm&un).sum()/mm.sum()*100,1))
np.save('dist.npy',dist); np.save('pad.npy',pad); np.save('PS.npy',PS); np.save('sup.npy',sup)

# ---- step 3: build v2.1 + label sheet ----
import numpy as np, rasterio, pandas as pd, json
from scipy import ndimage as ndi
fr=rasterio.open('/mnt/user-data/uploads/c3ae8717-M3_flood_map_v2.tif'); b=fr.read()
fa,both,rad,opt=[b[i]>0 for i in range(4)]
un=np.load('un.npy'); PS=np.load('PS.npy'); sup=np.load('sup.npy'); pad=np.load('pad.npy'); dist=np.load('dist.npy')
keep=fa&(PS>=10)&~((~sup)&(PS<30))
rem=fa&~keep
both21=both&keep; opt21=opt&~both&keep; rad21=rad&~both&keep
bands=[('flood_any',keep),('flood_both',both21),('flood_radar_only',rad21),('flood_optical_only',opt21),
 ('removed_by_v21',rem),('unosat_flood_ref',un),('uncertain_dark',b[4]>0),('perm_water',b[5]>0),('analysed',b[8]>0)]
prof=fr.profile; prof.update(count=len(bands),dtype='uint8',compress='lzw',nodata=None)
with rasterio.open('out21/M3_flood_map_v2_1.tif','w',**prof) as dst:
    for i,(n,a) in enumerate(bands,1): dst.write(a.astype('uint8'),i); dst.set_band_description(i,n)
# district table (local calc, scaled to the official v2 Earth Engine numbers)
names=['Colombo','Gampaha','Kalutara','Ratnapura']  # order used in rules2 (dg order may differ)
import geopandas as gpd
dg=gpd.read_file('/mnt/user-data/uploads/Downloads/SriLanka_districts.geojson'); dg=dg[dg.ADM2_NAME.isin(names)]; order=list(dg.ADM2_NAME)
official={'Ratnapura':(1356,90,827,439),'Colombo':(1060,659,67,334),'Gampaha':(3086,1134,104,1848),'Kalutara':(822,342,166,315)}
v2={'any':fa,'both':both,'radar':rad&~both,'optical':opt&~both}
v21={'any':keep,'both':both21,'radar':rad21,'optical':opt21}
rows=[]
for i,nm in enumerate(order):
    m=(dist==i+1)&pad
    r={'district':nm}
    for j,k in enumerate(['any','both','radar','optical']):
        a=(v2[k]&m).sum()*.09; c=(v21[k]&m).sum()*.09
        r[f'{k}_v2_local_ha']=round(a); r[f'{k}_v21_local_ha']=round(c)
        r[f'{k}_v2_official_ha']=official[nm][j]
        r[f'{k}_v21_scaled_ha']=round(official[nm][j]*c/a) if a>0 else 0
        r[f'{k}_change_pct']=round((c/a-1)*100,1) if a>0 else None
    rows.append(r)
t=pd.DataFrame(rows).set_index('district'); tot=t.sum(numeric_only=True)
for k in ['any','both','radar','optical']:
    tot[f'{k}_change_pct']=round((tot[f'{k}_v21_local_ha']/tot[f'{k}_v2_local_ha']-1)*100,1)
t.loc['Total']=tot
t.to_csv('out21/M3_flood_area_by_district_v2_1.csv'); pd.set_option('display.width',250)
print(t[[c for c in t.columns if 'scaled' in c or 'official' in c or 'change' in c]].T.to_string())
# blind label sheet
rng=np.random.default_rng(21)
lab,n=ndi.label(fa,structure=np.ones((3,3)))
idx=np.arange(1,n+1)
nb=np.r_[0,ndi.sum(both,lab,idx)];no=np.r_[0,ndi.sum(opt&~both,lab,idx)];nr=np.r_[0,ndi.sum(rad&~both,lab,idx)]
nk=np.r_[0,ndi.sum(keep,lab,idx)]; nu=np.r_[0,ndi.sum(un&fa,lab,idx)]; npd=np.r_[0,ndi.sum(pad&fa,lab,idx)]
szs=np.r_[0,ndi.sum(fa,lab,idx)]
ev=np.where(nb>=0.5*szs,'both',np.where(nr>=no,'radar_only','optical_only'))
pk=nk>0
cand=pd.DataFrame({'pid':np.arange(n+1),'px':szs,'ev':ev,'kept_v21':pk,'unosat_frac':np.where(szs>0,nu/np.maximum(szs,1),0),'paddy_frac':np.where(szs>0,npd/np.maximum(szs,1),0)}).iloc[1:]
cand=cand[cand.px>=5]
picks=[]
for (e,k),g in cand.groupby(['ev','kept_v21']):
    picks.append(g.sample(min(15,len(g)),random_state=21))
S=pd.concat(picks).sample(frac=1,random_state=3).reset_index(drop=True)
rowsl=[]
for i,r in S.iterrows():
    ys,xs=np.nonzero(lab==r.pid); cy,cx=ys.mean(),xs.mean(); j=np.argmin((ys-cy)**2+(xs-cx)**2)
    lon,lat=fr.xy(ys[j],xs[j]); rowsl.append((lat,lon,ys[j],xs[j]))
S['lat']=[a[0] for a in rowsl]; S['lon']=[a[1] for a in rowsl]
S['label_id']=[f'FC{i+1:03d}' for i in range(len(S))]
S['district']=[order[dist[a[2],a[3]]-1] if dist[a[2],a[3]]>0 else 'outside4' for a in rowsl]
S.to_csv('out21/_key_dont_open_until_labelled.csv',index=False)
print(len(S), S.groupby(['ev','kept_v21']).size().to_dict())
