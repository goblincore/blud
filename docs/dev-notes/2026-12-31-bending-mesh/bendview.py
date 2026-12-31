import json,sys,numpy as np
from PIL import Image
d=json.load(open(sys.argv[1]));y=d['yaw'];S=520
def rend(t,ang):
    t=np.array(t).reshape(-1,3,3);c,s=np.cos(-y+ang),np.sin(-y+ang);R=np.array([[c,0,s],[0,1,0],[-s,0,c]]);ctr=(t.reshape(-1,3).min(0)+t.reshape(-1,3).max(0))/2;v=(t-ctr)@R.T
    n=np.cross(v[:,1]-v[:,0],v[:,2]-v[:,0]);n/=np.linalg.norm(n,axis=1)[:,None]+1e-12
    im=np.zeros((S,S,3));z=np.full((S,S),-9.);k=S/1.95;P=np.stack([S/2+v[:,:,0]*k,S/2-v[:,:,1]*k],2)
    for i in range(len(v)):
        p=P[i];x0,y0=np.floor(p.min(0)).astype(int).clip(0,S-1);x1,y1=np.ceil(p.max(0)).astype(int).clip(0,S-1);a,b,q=p
        D=(b[0]-a[0])*(q[1]-a[1])-(b[1]-a[1])*(q[0]-a[0])
        if abs(D)<1e-9: continue
        X,Y=np.meshgrid(np.arange(x0,x1+1),np.arange(y0,y1+1));w1=((X-a[0])*(q[1]-a[1])-(Y-a[1])*(q[0]-a[0]))/D;w2=((b[0]-a[0])*(Y-a[1])-(b[1]-a[1])*(X-a[0]))/D;w0=1-w1-w2
        m=(w0>=-.01)&(w1>=-.01)&(w2>=-.01);Z=w0*v[i,0,2]+w1*v[i,1,2]+w2*v[i,2,2];m&=Z>z[y0:y1+1,x0:x1+1]
        l=.25+.75*max(0,n[i]@np.array([.4,.5,.77]));col=np.array([l,l*.92,l*.85]) if n[i,2]>-.02 else np.array([.9,.1,.6])
        z[y0:y1+1,x0:x1+1][m]=Z[m];im[y0:y1+1,x0:x1+1][m]=col
    return im
rows=[np.concatenate([rend(d[k],a) for a in (0,1.2)],1) for k in ('truth','bent')]
Image.fromarray((np.concatenate(rows,1)*255).astype('uint8')).save(sys.argv[2])
