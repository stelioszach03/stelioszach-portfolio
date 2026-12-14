"""A retrospective directed snapshot benchmark, separate from the interactive payment simulator."""
import json
import math
from pathlib import Path
import sys

import numpy as np
import sklearn
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score
import torch
from torch import nn

METHODS = ("Logistic", "Random forest", "MLP", "GraphSAGE", "Temporal GraphSAGE")
SEEDS = (19, 41)
EPOCHS = 24


def split(t, y):
    valid = y >= 0
    return (valid & (t <= 28), valid & (t > 28) & (t <= 34), valid & (t > 34))


def summarize(p, y, steps):
    if not np.isfinite(p).all() or len(y) == 0 or np.any(y < 0):
        raise ValueError("Require observed labels and finite scores")
    k = hits = 0
    for t in np.unique(steps):
        ix = np.flatnonzero(steps == t)
        budget = math.ceil(len(ix)*.05)
        selected = ix[np.argsort(-p[ix],kind="stable")[:budget]]
        hits += int(y[selected].sum())
        k += budget
    pos = int(y.sum())
    return dict(n=len(y), positives=pos, ap=float(average_precision_score(y,p)) if pos else None,
        auc=float(roc_auc_score(y,p)) if 0<pos<len(y) else None,
        reviewed=k, found=hits, precision=hits/k, recall=hits/pos if pos else None)


def mean_messages(x, src, dst):
    out = torch.zeros_like(x)
    out.index_add_(0,dst,x[src])
    return out / torch.bincount(dst,minlength=x.shape[0]).clamp_min(1)[:,None]


def build(x, t, src, dst, y):
    if not (t[src]==t[dst]).all():
        raise ValueError("Cross-period edges are outside this protocol")
    x=torch.tensor(x,dtype=torch.float32)
    # No label or ID enters the node representation.
    z=torch.cat((x,mean_messages(x,src,dst),mean_messages(x,dst,src)),dim=1)
    return [(x[t==i].mean(0),z[(t==i)&(y>=0)],torch.tensor(y[(t==i)&(y>=0)],dtype=torch.float32)) for i in range(1,50)]


class Net(nn.Module):
    """One mean-aggregation layer. A shared GRU adds prior graph-level context."""
    def __init__(self, variant):
        super().__init__()
        self.variant=variant
        self.memory=nn.GRUCell(93,16) if variant==4 else None
        dim=(93 if variant==2 else 279)+(16 if self.memory else 0)
        self.head=nn.Sequential(nn.Linear(dim,64),nn.ReLU(),nn.Dropout(.15),nn.Linear(64,24),nn.ReLU(),nn.Linear(24,1))

    def forward(self,frames):
        state=frames[0][0].new_zeros(16)
        rows=[]
        for mean, feature, _ in frames:
            if self.variant==2:
                feature=feature[:,:93]
            if self.memory is not None:
                feature=torch.cat((feature,state.expand(len(feature),-1)),1)
                state=self.memory(mean,state)
            rows.append(feature)
        return self.head(torch.cat(rows)).flatten()


def fit(frames,variant,seed):
    torch.manual_seed(seed)
    model=Net(variant)
    opt=torch.optim.AdamW(model.parameters(),lr=.003)
    labels=torch.cat([y for _,_,y in frames[:28]])
    validation=torch.cat([y for _,_,y in frames[28:34]])
    loss=nn.BCEWithLogitsLoss(pos_weight=(len(labels)-labels.sum())/labels.sum())
    best=-1
    for epoch in range(1,EPOCHS+1):
        model.train()
        opt.zero_grad()
        metric=loss(model(frames[:28]),labels)
        metric.backward()
        nn.utils.clip_grad_norm_(model.parameters(),5.)
        opt.step()
        model.eval()
        with torch.inference_mode():
            scores=model(frames[:34])[len(labels):].sigmoid().numpy()
            ap=float(average_precision_score(validation.numpy(),scores))
            if ap>best:
                best=ap
                best_epoch=epoch
                weights={k:v.clone() for k,v in model.state_dict().items()}
    model.load_state_dict(weights)
    with torch.inference_mode():
        return model(frames).sigmoid().numpy(),best_epoch


def main(data,destination):
    torch.set_num_threads(2)
    with np.load(data,allow_pickle=False) as d:
        t,y,x,u,v=(d[k] for k in ("steps","labels","x","u","v"))
    training,valid,test=split(t,y)
    train_x=x[t<=28]
    mean=train_x.mean(0,dtype='f8')
    scale=train_x.std(0,dtype='f8')
    x=((x-mean)/np.where(scale>1e-6,scale,1.)).clip(-10,10).astype("f4")
    frames=build(x,t,torch.from_numpy(u),torch.from_numpy(v),y)
    order=np.concatenate([np.flatnonzero((t==step)&(y>=0)) for step in range(1,50)])
    result={}
    models=[LogisticRegression(max_iter=2000,class_weight="balanced",random_state=19),
            RandomForestClassifier(n_estimators=180,min_samples_leaf=2,n_jobs=3,random_state=19,class_weight='balanced_subsample')]
    for j,name in enumerate(METHODS):
        epochs=[]
        if j<2:
            scores=models[j].fit(x[training],y[training]).predict_proba(x[order])[:,1]
        else:
            out=[fit(frames,j,seed) for seed in SEEDS]
            scores=np.stack([p for p,e in out]).mean(0)
            epochs=[e for p,e in out]
        p=np.full(len(t),np.nan)
        p[order]=scores
        def score(mask):
            return summarize(p[mask],y[mask],t[mask])
        result[name]=dict(epochs=epochs,validation=score(valid),test=score(test),
            by_step=[dict(step=i,**score(test&(t==i))) for i in range(35,50)])
        print(name,result[name]["validation"]["ap"],result[name]["test"],flush=True)
    selected=max(METHODS,key=lambda n:result[n]['validation']['ap'])
    summary=dict(schema=1,nodes=len(y),edges=len(u),unknown=int((y<0).sum()),train=int(training.sum()),
                 seeds=SEEDS,epochs=EPOCHS,selected=selected,methods=result,
                 versions=dict(numpy=np.__version__,sklearn=sklearn.__version__,torch=torch.__version__))
    Path(destination).write_text(json.dumps(summary,indent=2,allow_nan=False)+'\n')

if __name__=='__main__':
    main(*sys.argv[1:])
