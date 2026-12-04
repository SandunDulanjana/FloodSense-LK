import sys
from pathlib import Path
import pandas as pd, numpy as np
# Usage (from the module folder, no arguments needed):
#   python src/experiments/pp1_vs_alphaearth_fusion.py
# Optional: python src/experiments/pp1_vs_alphaearth_fusion.py <alphaearth csv> <pp1 csv>
MOD = Path(__file__).resolve().parents[2]
AE_CSV = sys.argv[1] if len(sys.argv) > 1 else MOD / 'outputs' / 'results' / 'M3_alphaearth_samples_2025.csv'
PP1_CSV = sys.argv[2] if len(sys.argv) > 2 else MOD / 'outputs' / 'results' / 'experiment_inputs' / 'pp1.csv'
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.metrics import f1_score
a=pd.read_csv(PP1_CSV); b=pd.read_csv(AE_CSV)
F15=['B2','B3','B4','B5','B6','B7','B8','B8A','B11','B12','NDVI','NDWI','elevation','slope','aspect']
A64=[f'A{i:02d}' for i in range(64)]
common=sorted(set(a.field_id)&set(b.field_id)); print('fields',len(common))
a=a[a.field_id.isin(common)].dropna(subset=F15); b=b[b.field_id.isin(common)].dropna(subset=A64)
lab=a.groupby('field_id').crop_type.first().map(lambda c:int(c=='Paddy'))
dist=a.groupby('field_id').district.first()
fields=lab.index.values; y=lab.values
def run(seed):
    out={k:{} for k in ['pp1','ae','fused']}
    sgkf=StratifiedGroupKFold(5,shuffle=True,random_state=seed)
    strat=y*3+pd.factorize(dist.loc[fields])[0]
    for tr,te in sgkf.split(fields,strat,groups=fields):
        ftr,fte=set(fields[tr]),set(fields[te])
        P={}
        for name,df,cols in [('pp1',a,F15),('ae',b,A64)]:
            d=df.copy(); d['y']=d.field_id.map(lab)
            m=RandomForestClassifier(300,random_state=seed,n_jobs=-1,class_weight='balanced').fit(d[d.field_id.isin(ftr)][cols],d[d.field_id.isin(ftr)].y)
            t=d[d.field_id.isin(fte)]; t=t.assign(p=m.predict_proba(t[cols])[:,1])
            P[name]=t.groupby('field_id').p.mean()
        P['fused']=(P['pp1']+P['ae'])/2
        for k in P: out[k].update(P[k].to_dict())
    return out
res=[];wrong={'pp1':{},'ae':{},'fused':{}}
for s in range(10):
    o=run(s)
    for k in o:
        p=pd.Series(o[k]).loc[fields]; pred=(p>=.5).astype(int)
        res.append((s,k,(pred==y).mean(),f1_score(y,pred,average='macro')))
        for f in fields[pred.values!=y]: wrong[k][f]=wrong[k].get(f,0)+1
r=pd.DataFrame(res,columns=['seed','model','field_acc','macroF1'])
print(r.groupby('model')[['field_acc','macroF1']].agg(['mean','min','max']).round(3))
for k in wrong: print(k,'fields wrong (times out of 10):',dict(sorted(wrong[k].items(),key=lambda x:-x[1])))
