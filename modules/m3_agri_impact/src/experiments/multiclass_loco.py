import sys
# Usage: python multiclass_loco.py <path to M3_alphaearth_samples_2025.csv>
P = sys.argv[1] if len(sys.argv) > 1 else 'M3_alphaearth_samples_2025.csv'
import json, numpy as np, pandas as pd
from scipy.cluster.hierarchy import linkage, fcluster
from sklearn.linear_model import LogisticRegression
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import confusion_matrix, f1_score, accuracy_score, classification_report
d=pd.read_csv(P); b=[f'A{i:02d}' for i in range(64)]
xy=d['.geo'].apply(lambda s: json.loads(s)['coordinates']); d['lon']=xy.str[0]; d['lat']=xy.str[1]
f=d.groupby('field_id').agg(lat=('lat','mean'),lon=('lon','mean')).reset_index()
km=np.c_[f.lat*111,f.lon*111*np.cos(np.radians(f.lat))]
f['cl']=fcluster(linkage(km,'single'),2.0,'distance'); d=d.merge(f[['field_id','cl']],on='field_id')
X=d[b].values; y=d.crop_type.values; cl=d.cl.values
w=1.0/d.groupby('field_id')['crop_type'].transform('size').values
classes=['Paddy','Tea','Other']
def loco(make):
    pred=np.empty(len(d),dtype=object)
    for c in np.unique(cl):
        te=cl==c; tr=~te
        m=make(); m.fit(X[tr],y[tr],sample_weight=w[tr]*1000)
        pred[te]=m.predict(X[te])
    return pred
for name,mk in [('Logistic',lambda:LogisticRegression(C=0.1,max_iter=2000,class_weight='balanced')),
                ('RandomForest',lambda:RandomForestClassifier(n_estimators=200,class_weight='balanced',random_state=1,n_jobs=-1))]:
    p=loco(mk)
    print('\n==',name,'| pixel accuracy %.3f | macro-F1 %.3f'%(accuracy_score(y,p),f1_score(y,p,average='macro',labels=classes)))
    print(pd.DataFrame(confusion_matrix(y,p,labels=classes),index=['true '+c for c in classes],columns=['pred '+c for c in classes]))
    print(classification_report(y,p,labels=classes,digits=3))
    # field-level: majority vote
    fp=pd.DataFrame({'f':d.field_id,'y':y,'p':p}).groupby('f').agg(y=('y','first'),p=('p',lambda s:s.value_counts().index[0]))
    print('field-level accuracy %.3f (n=%d fields)'%((fp.y==fp.p).mean(),len(fp)))
    print(pd.crosstab(fp.y,fp.p))
