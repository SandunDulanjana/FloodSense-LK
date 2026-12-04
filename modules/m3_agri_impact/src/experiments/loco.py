import sys
# Usage: python loco.py <path to M3_alphaearth_samples_2025.csv>
P = sys.argv[1] if len(sys.argv) > 1 else 'M3_alphaearth_samples_2025.csv'
import pandas as pd, numpy as np, json
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import roc_auc_score, average_precision_score, f1_score
from scipy.cluster.hierarchy import fcluster, linkage
d=pd.read_csv(P)
b=[f'A{i:02d}' for i in range(64)]
g=d['.geo'].apply(lambda s: json.loads(s)['coordinates'])
d['lon']=g.str[0]; d['lat']=g.str[1]
f=d.groupby('field_id').agg(lat=('lat','mean'),lon=('lon','mean'),crop=('crop_type','first'),dist=('district','first')).reset_index()
# cluster fields within ~2 km (single linkage)
xy=np.c_[f.lat*111.0, f.lon*111.0*np.cos(np.radians(f.lat))]
f['cl']=fcluster(linkage(xy,'single'),2.0,'distance')
print('clusters total',f.cl.nunique(),'tea clusters',f[f.crop=='Tea'].cl.nunique())
d=d.merge(f[['field_id','cl']],on='field_id')
d['y']=(d.crop_type=='Tea').astype(int)
X=d[b].values; y=d.y.values; cl=d.cl.values
# weights: each field equal weight within class
fw=1.0/d.groupby('field_id')['y'].transform('size')
res=[]
def run(name,fit):
    p=np.zeros(len(d))
    for c in np.unique(cl):
        te=cl==c; tr=~te
        if y[tr].sum()==0 or y[te].size==0: continue
        p[te]=fit(tr,te)
    ok=np.ones(len(d),bool)
    auc=roc_auc_score(y,p); ap=average_precision_score(y,p)
    # field-level: mean prob per field
    fp=pd.DataFrame({'f':d.field_id,'p':p,'y':y}).groupby('f').agg(p=('p','mean'),y=('y','first'))
    print(f'{name}: pixel AUC {auc:.3f} PR-AUC {ap:.3f} (tea share {y.mean():.3f}) | field AUC {roc_auc_score(fp.y,fp.p):.3f}')
    return p
def lr(C):
    def fit(tr,te):
        m=LogisticRegression(C=C,max_iter=2000,class_weight='balanced')
        m.fit(X[tr],y[tr],sample_weight=fw[tr]*1000); return m.predict_proba(X[te])[:,1]
    return fit
def proto(tr,te):
    pt=X[tr&(y==1)].mean(0); pt/=np.linalg.norm(pt)
    return X[te]@pt/np.linalg.norm(X[te],axis=1)
p0=run('prototype cosine',proto)
for C in (0.01,0.1,1): p=run(f'logistic C={C}',lr(C))
p=run('logistic C=0.1',lr(0.1))
d['p']=p
# per-cluster recall of tea at threshold 0.5 and 0.3
for th in (0.5,0.3):
    t=d[d.y==1]; print('th',th,'tea pixel recall',(t.p>th).mean().round(3),'non-tea pixels flagged',(d[d.y==0].p>th).mean().round(3))
t=d[d.y==1].groupby('cl').agg(n=('p','size'),mean_p=('p','mean'),dist=('district','first'))
print(t.round(2))
print('false alarms by crop (p>0.5):',d[d.y==0].groupby('crop_type').p.apply(lambda s:(s>0.5).mean()).round(3).to_dict())
f.to_csv('fields.csv',index=False)
