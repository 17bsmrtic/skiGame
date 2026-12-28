"""Builds data/attitash/world.json + world.bin from the USGS terrain, NAIP aerial photo and OpenStreetMap extract.
Local frame: x = metres east of 319200 E, z = metres south of 4883950 N (UTM 19N, NAD83). One pixel = one metre. W 3500 x D 2750.
Open ground is found by a small classifier trained on the photo itself plus the hand-drawn hints in attitash_labels.json; its result is
kept beside the sources (open_p.npy) and rebuilt when the labels change. Needs numpy, scipy, opencv and scikit-learn."""
import sys, os, json, zlib, math, numpy as np, cv2
from scipy import ndimage as nd
src, out = sys.argv[1:3]; W, D = 3500, 2750
H=np.load(src+'/dem.npy'); aer=cv2.imread(src+'/aerial_1m.jpg')
def utm(lat,lon):
    a=6378137;f=1/298.257222101;e=f*(2-f);p=math.radians(lat);k=.9996;N=a/math.sqrt(1-e*math.sin(p)**2);T=math.tan(p)**2;ep=e/(1-e);C=ep*math.cos(p)**2;A=math.radians(lon+69)*math.cos(p)
    M=a*((1-e/4-3*e*e/64-5*e**3/256)*p-(3*e/8+3*e*e/32+45*e**3/1024)*math.sin(2*p)+(15*e*e/256+45*e**3/1024)*math.sin(4*p)-(35*e**3/3072)*math.sin(6*p))
    return 500000+k*N*(A+(1-T+C)*A**3/6), k*(M+N*math.tan(p)*(A*A/2+(5-T+9*C+4*C*C)*A**4/24))
el={}
for i in range(1,5):
    for e in json.load(open(f'{src}/osm{i}.json'))['elements']: el[(e['type'],e['id'])]=e
nd_={k[1]:e for k,e in el.items() if k[0]=='node'}
def xy(i):
    n=nd_[i]; E,N=utm(n['lat'],n['lon']); return [round(E-319200,1),round(4883950-N,1)]
ways=[]
for (t,i),e in el.items():
    if t=='way' and e.get('tags'):
        p=[xy(n) for n in e['nodes'] if n in nd_]
        if len(p)>1 and any(0<a<W and 0<b<D for a,b in p): ways.append((e['tags'],p,i))
hAt=lambda x,z:float(H[min(D-1,max(0,int(round(z)))),min(W-1,max(0,int(round(x))))])
OV=json.load(open('attitash_overrides.json')) if os.path.exists('attitash_overrides.json') else {}
LB=json.load(open('attitash_labels.json'))
wd=dict(lifts=[],trails=[],glades=[],buildings=[],water=[],parking=[],roads=[],rails=[],streams=[],power=[])
LV={'novice':'novice','easy':'novice','intermediate':'intermediate','advanced':'advanced','expert':'advanced','freeride':'advanced'}
seg=[]
for t,p,i in ways:
    n=OV.get('rename',{}).get(t.get('name',''),t.get('name','')); closed=p[0]==p[-1] and len(p)>3
    if t.get('aerialway') in('chair_lift','magic_carpet','rope_tow'):
        if hAt(*p[0])>hAt(*p[-1]): p=p[::-1]
        wd['lifts'].append(dict(name=n,type=t['aerialway'],seats=t.get('aerialway:occupancy','0'),pts=p))
    elif t.get('piste:type')=='downhill':
        lv=OV.get('level',{}).get(n) or LV.get(t.get('piste:difficulty',''),'intermediate')
        if closed or t.get('area')=='yes': wd['glades'].append(dict(name=n,level=lv,pts=p[:-1]))
        else:
            if hAt(*p[0])<hAt(*p[-1]): p=p[::-1]
            seg.append(dict(name=n,level=lv,pts=p,id=i,glade=n in OV.get('glade_lines',[]) or t.get('gladed')=='yes'))
    elif 'building' in t: wd['buildings'].append(dict(name=n,kind=t['building'],levels=t.get('building:levels',''),pts=p[:-1] if closed else p))
    elif t.get('amenity')=='parking': wd['parking'].append(dict(pts=p[:-1]))
    elif t.get('natural')=='water' and closed: wd['water'].append(dict(name=n,pts=p[:-1]))
    elif t.get('waterway') in('stream','river'): wd['streams'].append(dict(kind=t['waterway'],pts=p))
    elif t.get('railway')=='rail': wd['rails'].append(dict(pts=p))
    elif t.get('power')=='line': wd['power'].append(dict(pts=p))
    elif t.get('highway') in('primary','secondary','tertiary','residential','service','unclassified','track'): wd['roads'].append(dict(kind=t['highway'],name=n,pts=p))
# join pieces of one named run end to end (top to bottom)
def near(a,b,r=14): return math.hypot(a[0]-b[0],a[1]-b[1])<r
ch=True
while ch:
    ch=False
    for a in seg:
        for b in seg:
            if a is not b and a['name'] and a['name']==b['name'] and near(a['pts'][-1],b['pts'][0]):
                a['pts']=a['pts']+b['pts'][1 if a['pts'][-1]==b['pts'][0] else 0:]; seg.remove(b); ch=True; break
        if ch: break
wd['trails']=[{k:v for k,v in s.items() if k!='id' and (k!='glade' or v)} for s in seg]
L=lambda p:sum(math.hypot(p[i+1][0]-p[i][0],p[i+1][1]-p[i][1]) for i in range(len(p)-1))
def raster(items,width=None):
    m=np.zeros((D,W),np.uint8)
    for f in items:
        q=np.round(np.array(f['pts'])).astype(np.int32)
        if width: cv2.polylines(m,[q],False,255,width(f) if callable(width) else width)
        else: cv2.fillPoly(m,[q],255)
    return m>0
disk=lambda r:(np.hypot(*np.mgrid[-r:r+1,-r:r+1])<=r+.2).astype(np.uint8)
for x,z,dx,dz in LB['move_buildings']:                                   # footprints that sit beside the roof seen in the photo
    b=min(wd['buildings'],key=lambda b:math.hypot(*(np.mean(b['pts'],0)-(x,z)))); b['pts']=[[round(a+dx,1),round(c+dz,1)] for a,c in b['pts']]
water=raster(wd['water']); bld=raster(wd['buildings']); park=raster(wd['parking'])
road=raster(wd['roads'],lambda f:{'primary':11,'secondary':8,'tertiary':7}.get(f['kind'],5))
ski=[t for t in wd['trails'] if not t.get('glade')]; chairs=[l for l in wd['lifts'] if l['type']=='chair_lift']
G=lambda a,s:cv2.GaussianBlur(a,(0,0),s); u8=lambda m:m.astype(np.uint8)
f=aer.astype(np.float32); b,g,r=cv2.split(f); lum=(r+g+b)/3; valley=H<235
def features():
    F=[G(lum,s) for s in(1,2.5,5)]; l1=G(lum,.7)
    for s in(1.5,4): F+=[G(r-b,s),G(g-r,s),G(g-b,s)]
    for s in(1.5,3,6): F.append(np.sqrt(np.maximum(G(l1*l1,s)-G(l1,s)**2,0)))
    d=np.abs(l1-G(l1,2)); e=d/(G(lum,3)+15); F+=[G(d,1.5),G(d,3),G(d,6),G(e,2),G(e,4)]
    k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(7,7)); F+=[G(cv2.dilate(l1,k),1),G(cv2.erode(l1,k),1)]
    gr=np.hypot(cv2.Sobel(l1,cv2.CV_32F,1,0),cv2.Sobel(l1,cv2.CV_32F,0,1)); F+=[G(gr,2),G(gr,5),G(lum,12)]
    for dx,dz in((8,0),(-8,0),(0,8),(0,-8)): F.append(np.roll(F[1],(dz,dx),(0,1)))
    return np.stack(F,-1).astype(np.float16).reshape(D*W,-1)
def open_probability():
    """chance that a pixel is open ground (tree shadow on grass included), learned from the mapped runs, deep forest and the hand-drawn hints"""
    c=src+'/open_p.npy'
    if os.path.exists(c) and os.path.getmtime(c)>os.path.getmtime('attitash_labels.json'): return np.load(c).astype(np.float32)
    from sklearn.ensemble import RandomForestClassifier
    F=features(); away=nd.distance_transform_edt(~raster(wd['trails']+wd['lifts']+wd['roads'],1)); y=np.zeros((D,W),np.uint8)
    y[(away>85)&~valley]=1; y[raster(wd['trails'],5)&(H>200)]=2; hard=np.zeros((D,W),bool)
    for k in(1,2):
        m=raster([dict(pts=p) for p in LB['forest' if k==1 else 'open']]); y[m]=k; hard|=m
    rn=np.random.default_rng(1); I=[]; w=[]
    for k in(1,2):
        for m,n,q in((~hard,60000,1.),(hard,40000,4.)):
            i=np.flatnonzero((y==k)&m); i=rn.choice(i,min(n,len(i)),False); I.append(i); w+=[q]*len(i)
    I=np.concatenate(I); rf=RandomForestClassifier(60,min_samples_leaf=40,max_features=6,n_jobs=2,random_state=1,max_samples=.5).fit(F[I].astype(np.float32),y.ravel()[I],w)
    P=np.concatenate([rf.predict_proba(F[i:i+500000].astype(np.float32))[:,1] for i in range(0,D*W,500000)]).reshape(D,W)
    np.save(c,P.astype(np.float16)); return P
wd['glades']+=[dict(name=a,level=v,pts=p) for a,v,p in LB['glades']]
raw=G(open_probability(),1.2)>.5
def drop(m,small):
    """clear pieces of mask m smaller than `small` square metres"""
    n,lb,st,_=cv2.connectedComponentsWithStats(u8(m),connectivity=4); keep=st[:,4]>=small; keep[0]=False; return keep[lb]
raw=~drop(~raw,45); raw=cv2.morphologyEx(u8(raw),cv2.MORPH_OPEN,disk(2))>0
# ---- mapped lines are up to 10 m or so off the photo: slide them sideways, gently, to the middle of the opening. Shared junctions stay shared
room=np.minimum(nd.distance_transform_edt(raw|road&(H>200)),18).astype(np.float32); room=G(room,1.5)
at=lambda M,q:cv2.remap(M,q[...,0].astype(np.float32),q[...,1].astype(np.float32),cv2.INTER_LINEAR)
from collections import Counter
use=Counter(tuple(p) for t in wd['trails'] for p in {tuple(q) for q in t['pts']}); ends={tuple(t['pts'][k]) for t in wd['trails'] for k in(0,-1)}
oy,ox=np.mgrid[-9:10,-9:10]; off=np.stack([ox,oy],-1).reshape(-1,2); off=off[np.hypot(*off.T)<=9.2]; node={}
tops=[l['pts'][k] for l in chairs for k in(0,-1)]
for p,n in use.items():
    if n<2 and p not in ends: continue
    c=at(room,np.array(p)+off[None])[0]-.45*np.hypot(*off.T); o=off[int(np.argmax(c))]
    node[p]=np.array(p,float) if min(math.hypot(p[0]-a[0],p[1]-a[1]) for a in tops)<12 else np.array(p)+o
def snap(P):
    """best sideways offset at every 6 m along the line between two fixed junctions (dynamic programming)"""
    A,Z=node[tuple(P[0])],node[tuple(P[-1])]; q=np.array(P,float); s=np.r_[0,np.cumsum(np.hypot(*np.diff(q,axis=0).T))]
    if s[-1]<12: return [A,Z]
    n=max(3,int(s[-1]/6)+1); u=np.linspace(0,s[-1],n); c=np.stack([np.interp(u,s,q[:,k]) for k in(0,1)],1)
    c=c+np.outer(np.clip(1-u/60,0,1),A-q[0])+np.outer(np.clip(1-(s[-1]-u)/60,0,1),Z-q[-1])
    t=np.gradient(nd.gaussian_filter1d(c,1.5,axis=0,mode='nearest'),axis=0); t/=np.hypot(*t.T)[:,None]+1e-9; nrm=np.stack([-t[:,1],t[:,0]],1)
    o=np.arange(-15,15.1,1.); C=-at(room,c[:,None]+nrm[:,None]*o[None,:,None])+.16*np.abs(o)+.012*o*o; J=1.1*np.abs(o[:,None]-o[None])+.25*(o[:,None]-o[None])**2
    C[0]=C[-1]=1e6; C[0,15]=C[-1,15]=0; best=C[0]; back=[]
    for i in range(1,n): m=best[:,None]+J; k=np.argmin(m,0); back.append(k); best=m[k,np.arange(len(o))]+C[i]
    k=int(np.argmin(best)); ks=[k]
    for b_ in back[::-1]: k=int(b_[k]); ks.append(k)
    d=nd.gaussian_filter1d(o[ks[::-1]],1.2,mode='nearest'); d[0]=d[-1]=0; e=c+nrm*d[:,None]; m=nd.gaussian_filter1d(e,.8,axis=0,mode='nearest'); m[0]=A; m[-1]=Z; return list(m)
moved=[]
for t in wd['trails']:
    P=t['pts']; cut=[0]+[i for i in range(1,len(P)-1) if tuple(P[i]) in node]+[len(P)-1]; R=[node[tuple(P[0])]]
    for i,j in zip(cut,cut[1:]): R+=snap(P[i:j+1])[1:]
    R=np.array(R); moved.append(float(np.mean([np.min(np.hypot(*(R-p).T)) for p in np.array(P,float)])))
    # drop points that add nothing, but never a junction
    fix={tuple(np.round(node[tuple(p)],1)) for p in P if tuple(p) in node}; R=[tuple(np.round(p,1)) for p in R]; keep=[]; st=0
    for i in range(1,len(R)):
        if R[i] in fix or i==len(R)-1:
            keep+= [tuple(p[0]) for p in cv2.approxPolyDP(np.array(R[st:i+1],np.float32)[:,None],.6,False)][:-1] if i-st>1 else [R[st]]; st=i
    keep.append(R[-1]); t['pts']=[[round(float(a),1),round(float(b),1)] for a,b in keep]
# short stretches redrawn by hand from the photo; both ends join the line that is there
def dense(P,st=1.):
    P=np.array(P,float); s=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))]; u=np.arange(0,s[-1],st); return np.stack([np.interp(u,s,P[:,k]) for k in(0,1)],1)
def nearest(name,p):
    c=[(math.hypot(q[0]-p[0],q[1]-p[1]),i,t) for t in wd['trails'] if t['name']==name for i,q in enumerate(t['pts'])]; return min(c,key=lambda v:v[0])
for name,q,top in LB['paths']:
    d1,j,t=nearest(name,q[-1]); i=0 if top else nearest(name,q[0])[1]; P=t['pts']; t['pts']=(P[:i] if not top else [])+([] if top else [P[i]])+(q if top else q[1:])[:-1]+P[j:]
# bridges: 'under' = the street is on a bridge and the run passes below it, 'over' = the run is on the bridge. Both stay smooth snow
decks=[]; cross=np.zeros((D,W),bool); H1=G(H,1.1); yy,xx=np.mgrid[:D,:W]
for name,p,kind_,span,half in LB['crossings']:
    q=dense(nearest(name,p)[2]['pts']); k=int(np.argmin(np.hypot(*(q-p).T))); q=q[max(0,k-span):k+span+1]; h=cv2.remap(H1,q[:,0].astype(np.float32),q[:,1].astype(np.float32),1).ravel()
    h=np.linspace(h[0],h[-1],len(h)) if kind_=='under' else nd.gaussian_filter1d(h,4,mode='nearest')
    x0,z0=(q.min(0)-15).astype(int); x1,z1=(q.max(0)+15).astype(int); sl=np.s_[z0:z1,x0:x1]; d=np.hypot(xx[sl][...,None]-q[:,0],yy[sl][...,None]-q[:,1]); i=d.argmin(-1); d=d.min(-1)
    w=np.clip((half+4-d)/4,0,1); w=w*w*(3-2*w)*np.clip(np.minimum(i,len(q)-1-i)/6,0,1); decks.append((sl,w,h[i])); cross[sl]|=(d<half+1)&(i>0)&(i<len(q)-1)
road&=~cross
# ---- open snow
extra=[dict(pts=e[2],w=e[1]) for e in LB['cuts']]                      # cut lanes that are plain in the photo but not on the map
core=raster(ski,10)|raster(extra,lambda e:e['w']); liftc=raster(chairs,18)
for l in wd['lifts']:
    for k in(0,-1): cv2.circle(q_:=np.zeros((D,W),np.uint8),tuple(int(round(v)) for v in l['pts'][k]),16 if l['type']=='chair_lift' else 8,1,-1); liftc|=q_>0
opn=raw|core|liftc|cross; lab,n=nd.label(opn,np.ones((3,3))); hit=np.zeros(n+1,bool); hit[np.unique(lab[core])]=True; hit[0]=False
size=np.bincount(lab.ravel()); homes=nd.distance_transform_edt(~(road|bld|park))<45
hit|=np.bincount(lab.ravel(),(valley|homes).ravel())/size>.5; hit&=size>70; hit[0]=False; opn=hit[lab]
opn=~drop(~opn,45); near_mid=raster(ski,18); lab,n=nd.label(~opn); sz=np.bincount(lab.ravel()); mid=np.bincount(lab.ravel(),near_mid.ravel())
opn|=((sz<130)&(mid>.35*sz))[lab]                                        # specks in the middle of a run are bumps and boulders, not trees
opn|=raster([dict(pts=p) for p in LB['clear']])                        # tall grass that reads as trees
wc=raster([t for t in wd['streams'] if t['kind']=='river'],150); river=wc&(H<196)&(lum<LB['river'][0])&(G(r-b,2)>LB['river'][1])&raw
river|=drop(~river,1)&~drop(~river,250); river=drop(cv2.morphologyEx(cv2.morphologyEx(u8(river),cv2.MORPH_CLOSE,disk(4)),cv2.MORPH_OPEN,disk(3))>0,400)&~water
bld4=cv2.dilate(u8(bld),disk(4))>0; road&=~river
canopy=~(opn|water|river|park|road|bld4|raster(wd['rails'],12))
canopy=drop(cv2.morphologyEx(u8(canopy),cv2.MORPH_OPEN,disk(1))>0,20)
# ---- trees
rng=np.random.default_rng(11); edge=nd.distance_transform_edt(canopy); glade=raster(wd['glades'])&canopy
sc=G(lum,1.3)+rng.random((D,W)).astype(np.float32)*16+7*np.minimum(edge,3).astype(np.float32)   # crowns meet at the tree line, trunks stand behind it
# a way down through each glade: two winding lines that follow the slope
gz,gx=np.gradient(G(H,6)); line=np.zeros((D,W),np.uint8)
for gl in wd['glades']:
    m=raster([gl]); zz,xx=np.nonzero(m); hh=H[zz,xx]; ax=np.array([xx.mean(),zz.mean()]); down=-np.array([gx[m].mean(),gz[m].mean()]); down/=np.hypot(*down)+1e-9; side=np.array([-down[1],down[0]])
    s=(xx-ax[0])*side[0]+(zz-ax[1])*side[1]
    for q in(.33,.67):
        w=np.abs(s-np.quantile(s,q))<6; i=np.flatnonzero(w)[np.argmax(hh[w])]; p=np.array([xx[i],zz[i]],float); L_=[p.copy()]
        for k in range(160):
            c=tuple(np.clip(np.round(p).astype(int),1,[W-2,D-2])); d=-np.array([gx[c[1],c[0]],gz[c[1],c[0]]]); d/=np.hypot(*d)+1e-9; d=d+down*.8+side*.75*math.sin(k*.62+q*9); p=p+d/np.hypot(*d)*5; L_.append(p.copy())
            if not(0<p[0]<W and 0<p[1]<D) or(k>6 and not m[int(p[1]),int(p[0])]): break
        cv2.polylines(line,[np.round(np.array(L_)).astype(np.int32)],False,1,5)
line=(line>0)&glade
def picks(m,rad):
    mx=cv2.dilate(np.where(m,sc,-1).astype(np.float32),disk(rad)); return np.argwhere(m&(sc==mx))
nearski=nd.distance_transform_edt(~(core|liftc))<80
P=np.vstack([picks(canopy&~glade&nearski,3),picks(canopy&~glade&~nearski,5),picks(glade&~line,4)])
slope=np.degrees(np.arctan(np.hypot(gx,gz))); P=P[~((slope[P[:,0],P[:,1]]>41)&(rng.random(len(P))<.7))]          # ledges carry few trees
z_=P[:,0];x_=P[:,1]; el_=H[z_,x_]
# colour: dark blue-green crowns are spruce, fir, hemlock and pine, yellow-green crowns are birch, beech and maple
warm=G(r-b,2.2)[z_,x_]; dk=G(lum,2.2)[z_,x_]; gully=np.clip((G(H,30)-G(H,6))[z_,x_]/5,-1,1)
loc=G(lum,40)[z_,x_]; score=(warm-np.median(warm))/warm.std()+0.9*(dk-loc)/dk.std()-.5*gully+rng.normal(0,.35,len(P))
p_con=np.interp(el_,[180,320,520,700],[.40,.34,.52,.88]); con=np.zeros(len(P),bool)
for lo,hi in[(0,280),(280,400),(400,500),(500,600),(600,900)]:
    m=(el_>=lo)&(el_<hi)
    if m.any(): con[m]=score[m]<np.quantile(score[m],float(p_con[m].mean()))
u=rng.random(len(P)); kind=np.where(con,np.where(u<np.interp(el_,[200,330,480],[.55,.2,0]),1,2),np.where(u<np.interp(el_,[200,400,600],[.18,.36,.62]),3,0))
hgt=np.interp(el_,[180,400,600,760],[18.5,17,12.5,7])*np.clip(rng.normal(1,.15,len(P)),.6,1.35)*np.clip(.62+edge[z_,x_]*.08,0,1)
hgt[kind==1]*=1.18; hgt=np.clip(hgt,3.5,28)
j=rng.uniform(-.45,.45,(len(P),2)); tx,tz=x_+.5+j[:,0],z_+.5+j[:,1]
ok=(tx>1)&(tz>1)&(tx<W-2)&(tz<D-2); P=P[ok]; T=np.stack([tx[ok]*16,tz[ok]*16,hgt[ok]*100,kind[ok]],1).astype(np.uint16)
# ---- snow surface
# groomed runs: ditches, water bars and road banks are filled and rolled out inside the run only (so the woods beside it do not bleed in); real rolls stay
hill=opn&~park&(nd.distance_transform_edt(~core)<34); groom=G((hill&~(road&(H<200))).astype(np.float32),2.5)
base=G(H,9); wt=G((hill|liftc).astype(np.float32),SM:=4.2)+1e-3; run=base+G((H-base)*(hill|liftc),SM)/wt; Z=G(H,1.1)*(1-groom)+run*groom
# loading and unloading pads are graded nearly level
zz,xx=np.mgrid[:D,:W]
for l in chairs:
    for k,mx in((0,.05),(-1,.12)):
        x0,z0=l['pts'][k]; sl=np.s_[max(0,int(z0)-40):int(z0)+40,max(0,int(x0)-40):int(x0)+40]; X=xx[sl]-x0; Y=zz[sl]-z0; d=np.hypot(X,Y); m=d<11
        c=np.linalg.lstsq(np.stack([X[m],Y[m],np.ones(m.sum())],1),Z[sl][m],rcond=None)[0]; s=math.hypot(c[0],c[1]); c[:2]*=min(1,mx/max(s,1e-6)); w=np.clip((38-d)/28,0,1); w=w*w*(3-2*w)
        Z[sl]=Z[sl]*(1-w)+(c[0]*X+c[1]*Y+c[2])*w
for m in(water,river):
    lb,n=nd.label(m)
    for k,sl in enumerate(nd.find_objects(lb),1):
        q=lb[sl]==k
        if q.sum()>30 and m is water: Z[sl][q]=np.percentile(H[sl][q],15)
for sl,w,h in decks: Z[sl]=Z[sl]*(1-w)+h*w
lo=float(math.floor(Z.min())-1); q=np.round((Z-lo)/.02).astype(np.uint16)
# the groomer leaves a strip of loose snow along the trees on wider runs, and does not visit the narrow old expert runs
gone=nd.distance_transform_edt(~canopy); wild=raster([t for t in ski if t['name'] in LB['ungroomed']],26)&~raster([t for t in ski if t['name'] not in LB['ungroomed']],12)
packed=((gone>2.6)|raster(ski,8))&~wild&(raster(ski,56)|~raster(chairs,20))
cls=np.zeros((D,W),np.uint8); cls[canopy]=1; cls[(groom>.5)&~canopy&packed]=5; cls[road]=2; cls[park]=3; cls[water]=4; cls[river]=6
dq=np.diff(q.astype(np.int32),axis=1,prepend=0); dq=np.diff(dq,axis=0,prepend=0).astype(np.int16).view(np.uint8).reshape(-1,2).T.tobytes()
# ---- horizon: real mountains, 15 m and 75 m cells
parts={'height':dq,'cls':cls.tobytes(),'trees':T.tobytes()}; far={}
for k,ext in(('mid',(314950,4888575,12000)),('far',(290950,4912575,60000))):
    a=np.load(f'{src}/{k}.npy'); a=cv2.GaussianBlur(a,(0,0),.7); qq=np.round(a*10).astype(np.uint16)
    d=np.diff(qq.astype(np.int32),axis=1,prepend=0); d=np.diff(d,axis=0,prepend=0).astype(np.int16).view(np.uint8).reshape(-1,2).T.tobytes()
    parts[k]=d; far[k]=dict(n=800,x0=ext[0]-319200,z0=4883950-ext[1],cell=ext[2]/800,unit=.1,min=0)
off=0;blob=b'';idx={}
for k,v in parts.items(): idx[k]=[off,len(v)]; blob+=v; off+=len(v)
zb=zlib.compress(blob,9); open(out+'/world.bin','wb').write(zb)
for n in('trails','glades'): wd[n].sort(key=lambda t:-L(t['pts']))
wd.update(id='attitash',name='Attitash',W=W,D=D,sections=idx,horizon=far,treeCount=len(T),treeScale=16,minElev=lo,unit=.02,origin=[319200,4883950],attribution='Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL.')
json.dump(wd,open(out+'/world.json','w'),separators=(',',':'))
print('lines moved on average %.1f m, most %.1f m'%(np.mean(moved),max(moved)))
print({k:len(v) for k,v in wd.items() if isinstance(v,list)},'trees',len(T),np.bincount(T[:,3]),'bin MB',len(zb)/1e6,'z',Z.min(),Z.max())
for l in wd['lifts']: print(l['name'],l['seats'],[round(v) for v in l['pts'][0]+l['pts'][-1]],'rise ft',round((hAt(*l['pts'][-1])-hAt(*l['pts'][0]))*3.281),'len ft',round(L(l['pts'])*3.281))
v=aer.copy(); v[canopy]=(v[canopy]*.55+np.array([0,0,255])*.45).astype(np.uint8); v[glade]=(v[glade]*.5+np.array([255,0,255])*.5).astype(np.uint8); v[river]=(255,120,0)
for t in wd['trails']: cv2.polylines(v,[np.array(t['pts']).astype(np.int32)],False,{'novice':(0,255,0),'intermediate':(255,120,0),'advanced':(20,20,20),}[t['level']],3)
for l in wd['lifts']: cv2.polylines(v,[np.array(l['pts']).astype(np.int32)],False,(255,255,255),3)
cv2.imwrite(src+'/check.jpg',cv2.resize(v,(1750,1375),interpolation=cv2.INTER_AREA)); cv2.imwrite(src+'/check_1m.jpg',v)
