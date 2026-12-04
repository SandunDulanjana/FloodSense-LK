import sys
# Usage: python same_tests.py <path to M3_alphaearth_samples_2025.csv>
P = sys.argv[1] if len(sys.argv) > 1 else 'M3_alphaearth_samples_2025.csv'
import numpy as np, pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.model_selection import StratifiedGroupKFold
from sklearn.metrics import f1_score, accuracy_score, cohen_kappa_score, recall_score
d=pd.read_csv(P); b=[f'A{i:02d}' for i in range(64)]
X=d[b].values; y=d.crop_type.values; g=d.field_id.values; dist=d.district.values
cls=['Other','Paddy','Tea']
def rf(): return RandomForestClassifier(n_estimators=300,class_weight='balanced',random_state=42,n_jobs=-1)
def lr(): return LogisticRegression(C=0.1,max_iter=3000,class_weight='balanced')
def cv(mk):
    p=np.empty(len(d),dtype=object)
    for tr,te in StratifiedGroupKFold(5,shuffle=True,random_state=42).split(X,y,g):
        m=mk(); m.fit(X[tr],y[tr]); p[te]=m.predict(X[te])
    return p
for name,mk in [('RandomForest',rf),('Logistic',lr)]:
    p=cv(mk)
    f=f1_score(y,p,average=None,labels=cls)
    fp=pd.DataFrame({'g':g,'y':y,'p':p}).groupby('g').agg(y=('y','first'),p=('p',lambda s:s.value_counts().index[0]))
    print(f"\n[{name}] field-grouped 5-fold: acc {accuracy_score(y,p):.3f} macroF1 {f1_score(y,p,average='macro'):.3f} kappa {cohen_kappa_score(y,p):.3f} | F1 Other {f[0]:.3f} Paddy {f[1]:.3f} Tea {f[2]:.3f} | fields right {(fp.y==fp.p).sum()}/{len(fp)}")
    # leave-one-district-out
    for dd in ['Colombo','Gampaha','Ratnapura']:
        te=dist==dd; tr=~te
        m=mk(); m.fit(X[tr],y[tr]); q=m.predict(X[te])
        labs=[c for c in cls if c in set(y[te])]
        tea_rec=recall_score(y[te]=='Tea',q=='Tea') if (y[te]=='Tea').any() else float('nan')
        print(f"   hold out {dd:9s}: macroF1 {f1_score(y[te],q,average='macro',labels=labs):.3f} acc {accuracy_score(y[te],q):.3f} tea recall {tea_rec:.2f} (tea px {(y[te]=='Tea').sum()})")
