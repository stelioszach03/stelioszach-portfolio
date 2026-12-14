"""Prepare only transaction-local columns and directed links, excluding IDs as predictors."""
from pathlib import Path
from zipfile import ZipFile
import numpy as np
import sys,hashlib

def read(archive, dest):
    print("Source SHA256",hashlib.sha256(Path(archive).read_bytes()).hexdigest(),flush=True)
    with ZipFile(archive) as src:
        def get(name):
            return src.open("elliptic_bitcoin_dataset/elliptic_txs_"+name+".csv")
        labels=np.loadtxt(get("classes"),delimiter=",",dtype=str,skiprows=1)
        links=np.loadtxt(get("edgelist"),delimiter=",",dtype=np.int64,skiprows=1)
        # Column 0 is the transaction identifier. Column 1 is time.
        f=np.loadtxt(get("features"),delimiter=",",dtype=np.float64,usecols=range(95))
    ids=f[:,0].astype(np.int64)
    ix={n:i for i,n in enumerate(ids)}
    times=f[:,1].astype(np.int16)
    mapping={"1":1,"2":0,"unknown":-1}
    y=np.full(len(ids),-2,np.int8)
    for row in labels:
        y[ix[int(row[0])]]=mapping[row[1]]
    u,v=np.array([[ix[a],ix[b]] for a,b in links],np.int64).T
    print("Nodes, edges, positives, unknown, cross-period edges",len(ids),len(links),(y==1).sum(),(y==-1).sum(),(times[u]!=times[v]).sum(),flush=True)
    if len(ids)!=203769 or (y==-2).any() or len(ix)!=len(ids) or np.any(times[u]!=times[v]) or not np.isfinite(f).all():
        raise ValueError("Unexpected Elliptic schema")
    np.savez_compressed(dest,steps=times,labels=y,x=f[:,2:95].astype("f4"),u=u,v=v)
if __name__=="__main__":
    read(*sys.argv[1:])
