import sys
from pathlib import Path
import pandas as pd, numpy as np
# Usage (from the module folder, no arguments needed):
#   python src/experiments/threshold_test_alphaearth.py
# Optional: python src/experiments/threshold_test_alphaearth.py <alphaearth csv>
MOD = Path(__file__).resolve().parents[2]
AE_CSV = sys.argv[1] if len(sys.argv) > 1 else MOD / 'outputs' / 'results' / 'M3_alphaearth_samples_2025.csv'
from sklearn.ensemble import RandomForestClassifier
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.metrics import f1_score, precision_score, recall_score
b=pd.read_csv(AE_CSV); A=[f'A{i:02d}' for i in range(64)]
b=b.dropna(subset=A); b['y']=(b.crop_type=='Paddy').astype(int)
fl=b.groupby('field_id').agg(y=('y','first'),d=('district','first')).reset_index()
oof=pd.Series(index=b.index,dtype=float)
sg=StratifiedGroupKFold(5,shuffle=True,random_state=0)
strat=fl.y*3+pd.factorize(fl.d)[0]
for tr,te in sg.split(fl,strat,groups=fl.field_id):
    ftr=set(fl.field_id[tr]); m=b.field_id.isin(ftr)
    rf=RandomForestClassifier(300,random_state=0,n_jobs=-1,class_weight='balanced').fit(b[m][A],b[m].y)
    oof[~m]=rf.predict_proba(b[~m][A])[:,1]
b['p']=oof
fp=b.groupby('field_id').agg(y=('y','first'),p=('p','mean'))
print('thr  pixF1  prec  rec | field_acc  fields_wrong | pixel paddy share')
for t in [.2,.3,.4,.5,.6,.7,.8]:
    pr=(b.p>=t).astype(int); fa=((fp.p>=t).astype(int)==fp.y)
    print(f'{t:.1f}  {f1_score(b.y,pr):.3f} {precision_score(b.y,pr):.3f} {recall_score(b.y,pr):.3f} | {fa.mean():.3f}  {(~fa).sum()} | {pr.mean():.3f}')
print('true paddy pixel share',round(b.y.mean(),3),' expected (mean prob)',round(b.p.mean(),3))
print('uncertain pixels (0.3-0.7):',round(((b.p>.3)&(b.p<.7)).mean(),3))
