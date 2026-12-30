"""Builds data/snowbird/world.json + world.bin from USGS lidar terrain, NAIP colour + infrared photo and an OpenStreetMap extract.
Local frame: x = metres east of 442600 E, z = metres south of 4493000 N (UTM 12N, NAD83). One pixel = one metre. W 4300 x D 4150.
usage: python3 prep_snowbird.py <sources> <out dir>    Needs numpy, scipy, opencv."""
import sys, os, json, zlib, math, numpy as np, cv2
from scipy import ndimage as nd
from scipy.spatial import cKDTree
src, out = sys.argv[1:3]; W, D, E0, N0 = 4300, 4150, 442600, 4493000; here=os.path.dirname(os.path.abspath(__file__))
OV=json.load(open(here+'/snowbird_overrides.json')); LB=json.load(open(here+'/snowbird_labels.json'))
H=np.load(src+'/dem.npy').astype(np.float32)
G=lambda a,s:cv2.GaussianBlur(a,(0,0),s); u8=lambda m:m.astype(np.uint8)
dist=lambda m:cv2.distanceTransform(u8(m),cv2.DIST_L2,5)                 # metres to the nearest False
disk=lambda r:(np.hypot(*np.mgrid[-r:r+1,-r:r+1])<=r+.2).astype(np.uint8)
ss=lambda a,b,v:(lambda t:t*t*(3-2*t))(np.clip((v-a)/(b-a),0,1))
hAt=lambda x,z:float(H[min(D-1,max(0,int(round(z)))),min(W-1,max(0,int(round(x))))])
L=lambda p:sum(math.dist(p[i],p[i+1]) for i in range(len(p)-1))
def utm(lat,lon):
    a=6378137;f=1/298.257222101;e=f*(2-f);p=math.radians(lat);k=.9996;N=a/math.sqrt(1-e*math.sin(p)**2);T=math.tan(p)**2;ep=e/(1-e);C=ep*math.cos(p)**2;A=math.radians(lon+111)*math.cos(p)
    M=a*((1-e/4-3*e*e/64-5*e**3/256)*p-(3*e/8+3*e*e/32+45*e**3/1024)*math.sin(2*p)+(15*e*e/256+45*e**3/1024)*math.sin(4*p)-(35*e**3/3072)*math.sin(6*p))
    return 500000+k*N*(A+(1-T+C)*A**3/6), k*(M+N*math.tan(p)*(A*A/2+(5-T+9*C+4*C*C)*A**4/24))
# ---------- OpenStreetMap
el={}
for i in range(1,5):
    for e in json.load(open(f'{src}/osm{i}.json'))['elements']: el[(e['type'],e['id'])]=e
P_={}
def xy(i):
    if i not in P_: n=el[('node',i)]; E,N=utm(n['lat'],n['lon']); P_[i]=[round(E-E0,1),round(N0-N,1)]
    return P_[i]
def line(w):
    n=[n for n in w['nodes'] if ('node',n) in el]
    if w.get('tags',{}).get('aerialway') in('chair_lift','cable_car'): n=[k for j,k in enumerate(n) if j in(0,len(n)-1) or el[('node',k)].get('tags',{}).get('aerialway')=='pylon']   # real towers only
    return [xy(k) for k in n]
inside=lambda p:any(0<=a<W and 0<=b<D for a,b in p)
ways={i:(e['tags'],line(e)) for (t,i),e in el.items() if t=='way' and e.get('tags')}
ways={i:v for i,v in ways.items() if len(v[1])>1 and inside(v[1])}
def rings(rel,role='outer'):
    """outer ways of a multipolygon joined into closed rings"""
    S=[line(el[('way',m['ref'])]) for m in rel['members'] if m['type']=='way' and m['role']==role and ('way',m['ref']) in el]; R=[]
    while S:
        r=S.pop(0)
        while r[0]!=r[-1]:
            for s in S:
                if s[0]==r[-1]: r=r+s[1:]
                elif s[-1]==r[-1]: r=r+s[::-1][1:]
                else: continue
                S.remove(s); break
            else: break
        R.append(r[:-1] if r[0]==r[-1] else r)
    return R
rels=[e for (t,i),e in el.items() if t=='relation' and e.get('tags')]
LEVEL={n:k for k,v in OV['level'].items() for n in v}; LV={'novice':'novice','easy':'novice','intermediate':'intermediate','advanced':'advanced','expert':'expert','extreme':'expert','freeride':'expert'}
ren=lambda n:OV['rename'].get(n,n)
wd=dict(lifts=[],trails=[],bowls=[],buildings=[],water=[],parking=[],roads=[],streams=[]); scenery=[]
def poly_has(poly,p): return cv2.pointPolygonTest(np.array(poly,np.float32),(float(p[0]),float(p[1])),False)>=0
def alta(p): return np.mean([poly_has(LB['alta'],q) for q in p])>.5
# lifts, bottom first
LN={'Chickadee Lift':'Chickadee','Mid-Gad Lift':'Mid-Gad','Conveyor #3':'Chickadee Conveyor'}
for i,(t,p) in ways.items():
    a=t.get('aerialway'); n=t.get('name','')
    if a not in('chair_lift','magic_carpet','cable_car') : continue
    if a!='magic_carpet' and hAt(*p[0])>hAt(*p[-1]) : p=p[::-1]
    f=dict(name=LN.get(n,n),type='tram' if a=='cable_car' else 'tunnel' if n=='Peruvian Tunnel' else a,seats=t.get('aerialway:occupancy',t.get('aerialway:capacity','0')) if a!='magic_carpet' else '1',pts=p)
    if f['name'] not in OV['lifts'] and n!='Conveyor #3': scenery.append(f)
    elif n=='Conveyor #3': continue
    else: wd['lifts'].append(f)
for f in wd['lifts']:
    if f['name'] in LB['lift_lines']: f['pts']=LB['lift_lines'][f['name']]
    if f['name']=='Chickadee': f['seats']='4'
wd['lifts'].append(dict(name='Chickadee Conveyor',type='magic_carpet',seats='1',pts=LB['lift_lines']['Chickadee Conveyor']))
order=['Aerial Tram','Gadzoom','Gad 2','Little Cloud','Peruvian','Mineral Basin','Baldy','Mid-Gad','Wilbere','Baby Thunder','Chickadee','Peruvian Tunnel','Thunder Tube','Chickadee Conveyor']
wd['lifts'].sort(key=lambda l:order.index(l['name'])); chairs=[l for l in wd['lifts'] if l['type']=='chair_lift']
# trails
seg=[]; used=set()
def add(n,p,t,i,exact=False):
    if hAt(*p[0])<hAt(*p[-1]): p=p[::-1]
    seg.append(dict(name=n,level=OV['way_level'].get(str(i)) or LEVEL.get(n) or LV.get(t.get('piste:difficulty',''),'intermediate'),pts=p,id=i))
for r in rels:                                                           # routes drawn over roads: one line through all their pieces
    t=r['tags']
    if t.get('route')!='piste' or t['piste:type']!='downhill': continue
    ids=[m['ref'] for m in r['members'] if m['ref'] in ways]
    if not ids: continue
    S=[ways[i][1] for i in ids]; P=S.pop(0)
    while S:
        k,s,f=min(((min(math.dist(P[-1],s[0]),math.dist(P[-1],s[-1]),math.dist(P[0],s[0]),math.dist(P[0],s[-1])),j,s) for j,s in enumerate(S)),key=lambda v:v[0])
        S.pop(s); q=[math.dist(P[-1],f[0]),math.dist(P[-1],f[-1]),math.dist(P[0],f[0]),math.dist(P[0],f[-1])]; q=q.index(min(q))
        P=P+f if q==0 else P+f[::-1] if q==1 else f[::-1]+P if q==2 else f+P
    P=[p for k,p in enumerate(P) if k==0 or p!=P[k-1]]; used|=set(ids); add(ren(t['piste:name']),P,t,r['id'])
for i,(t,p) in ways.items():
    if t.get('piste:type')not in('downhill','yes','downhill;skitour') or i in OV['drop']: continue
    n=OV['way_name'].get(str(i)) or ren(t.get('piste:name') or t.get('name','')); closed=p[0]==p[-1] and len(p)>3
    if t.get('piste:type')=='downhill;skitour' and not n: continue
    if closed or t.get('area')=='yes':
        if not alta(p): wd['bowls'].append(dict(name=n,level=LEVEL.get(n) or LV.get(t.get('piste:difficulty',''),'expert'),pts=p[:-1]))
        continue
    if (alta(p) and i not in OV['keep_alta']) or (i in used and n in {s['name'] for s in seg}|{''}): continue
    add(n,p,t,i)
for r in rels:
    if r['tags'].get('area')=='yes' and r['tags'].get('piste:type')=='downhill' and r['tags']['name'] not in OV['drop_areas']:
        for q in rings(r):
            if inside(q): wd['bowls'].append(dict(name=r['tags']['name'],level='expert',pts=q))
ch=True
while ch:                                                                # pieces of one named run, end to end, top to bottom
    ch=False
    for a in seg:
        for b in seg:
            if a is not b and a['name'] and a['name']==b['name'] and math.dist(a['pts'][-1],b['pts'][0])<14:
                a['pts']=a['pts']+b['pts'][1 if a['pts'][-1]==b['pts'][0] else 0:]; seg.remove(b); ch=True; break
        if ch: break
for n,q,m,l in LB['split']:                                              # one line on OpenStreetMap, two runs on the resort's map
    a=next(a for a in seg if a['name']==n and min(math.dist(q,p) for p in a['pts'])<25); i=min(range(len(a['pts'])),key=lambda i:math.dist(q,a['pts'][i])); seg.append(dict(a,name=m,level=l,pts=a['pts'][i:])); a['pts']=a['pts'][:i+1]
for t in LB['add_trails']: seg.append(dict(t,id=0))                       # on the resort's map but not in OpenStreetMap: read off the photo
wd['bowls']+=LB['add_bowls']
def zone(p):
    q=[(p[k][0]*(1-f)+p[k+1][0]*f,p[k][1]*(1-f)+p[k+1][1]*f) for k in range(len(p)-1) for f in(.25,.75)]
    c={k:np.mean([poly_has(v,a) for a in q]) for k,v in LB['zones'].items()}; b=max(c,key=c.get); return b if c[b]>0 else 'Gad Valley'
for s in seg:
    z=OV.get('zone',{}).get(s['name']) or zone(s['pts']); n=s['name']; t=dict(name=n,level=s['level'],pts=s['pts'],zone=z)
    k='road' if n in OV['road'] else 'groomed' if n in OV['groomed'] else 'traverse' if 'Traverse' in n else 'chute' if any(q in n for q in('Chute','Gully','Couloir')) and s['level'] in('advanced','expert') else ''
    if k: t['kind']=k
    wd['trails'].append(t)
for b in wd['bowls']: b['zone']=zone(b['pts']+b['pts'][:1])
# everything else on the map
def bld(p,t,kind): wd['buildings'].append(dict(name=ren(t.get('name','')),kind=kind,levels=t.get('building:levels',''),pts=p))
c_in=lambda p:0<np.mean([q[0] for q in p])<W and 0<np.mean([q[1] for q in p])<D
for i,(t,p) in ways.items():
    if 'building' in t and p[0]==p[-1] and c_in(p) and i not in LB['drop_buildings'] and not t.get('layer','0').startswith('-'): bld(LB['reshape'].get(str(i),p[:-1]),t,'station' if t.get('aerialway')=='station' else t['building'])
    elif t.get('amenity')=='parking': wd['parking'].append(dict(pts=p[:-1]))
    elif t.get('natural')=='water' and p[0]==p[-1] and hAt(*p[0])<LB['snowed_over']: wd['water'].append(dict(name=t.get('name',''),pts=p[:-1]))
    elif t.get('waterway') in('stream','river'): wd['streams'].append(dict(kind=t['waterway'],pts=p,**({'covered':1} if t.get('layer','0').startswith('-') or t.get('covered') else {})))
    elif t.get('highway') in('primary','secondary','tertiary','residential','service','unclassified') and not t.get('tunnel'):
        wd['roads'].append(dict(kind=t['highway'],name=t.get('name',''),pts=p,**({'bridge':1} if t.get('bridge') else {}),**({'aisle':1} if t.get('service')=='parking_aisle' else {})))
    elif t.get('highway')=='pedestrian' and t.get('bridge'): wd.setdefault('footbridges',[]).append(dict(pts=p))
for r in rels:
    t=r['tags']
    if 'building' in t:
        for q in rings(r):
            if len(q)>2 and c_in(q): bld(q,{**t,'name':'The Summit' if r['id']==17920768 else t.get('name','')},t['building'])
    elif t.get('amenity')=='parking':
        for q in rings(r):
            if len(q)>2 and inside(q): wd['parking'].append(dict(pts=q))
for b in LB['add_buildings']: wd['buildings'].append(b)
def raster(items,width=None):
    m=np.zeros((D,W),np.uint8)
    for f in items:
        q=np.round(np.array(f['pts'] if isinstance(f,dict) else f)*8).astype(np.int32)
        if width: cv2.polylines(m,[q],False,1,width(f) if callable(width) else width,cv2.LINE_8,3)
        else: cv2.fillPoly(m,[q],1,cv2.LINE_8,3)
    return m>0
# ---------- masks
water=raster(wd['water']); bldm=raster(wd['buildings']); park=raster(wd['parking'])
road=raster(wd['roads'],lambda f:{'secondary':10,'tertiary':8}.get(f['kind'],5)); hard=water|park|road|cv2.dilate(u8(bldm),disk(3))>0
gz=cv2.Sobel(G(H,1.5),cv2.CV_32F,0,1,scale=1/8); gx=cv2.Sobel(G(H,1.5),cv2.CV_32F,1,0,scale=1/8); slope=np.degrees(np.arctan(np.hypot(gx,gz)))
aer=cv2.imread(src+'/aerial_1m.jpg')
yy=np.arange(D)[:,None]; north=yy<np.interp(np.arange(W),*np.array(LB['creek']).T)[None]       # the sunny side of the canyon, across the creek
# ---------- trees seen in the photo. Winter picture, low sun: crowns in the sun shine in the infrared; crowns in the shade are darker than the shaded snow around
# them; long shadows on lit snow are blue, but as bright as any other shaded snow, and so they do not count
def tree_score():
    c=cv2.imread(src+'/cir_1m.jpg'); nir,red=[c[...,k].astype(np.float32) for k in(2,1)]; nd_=G((nir-red)/(nir+red+12),.6); g=G(red,.5); sh=(nd_<-.13).astype(np.float32); m=sh
    for k in(.93,.97,1,.95): mu=G(m*g,18)/(G(m,18)+1e-4); m=sh*(g>mu*k)
    w=G(m,18); a=G(m*g,18)/(w+1e-4); b=G(m*g,60)/(G(m,60)+1e-4); t=ss(.02,.12,w); s0=np.maximum(a*t+b*(1-t),.85*b); rel=g/np.maximum(s0,25)
    lit=np.maximum(ss(-.06,.03,nd_)*ss(192,165,g),ss(.05,.12,nd_)); blue=ss(-.05,-.12,nd_); blue=np.maximum.reduce([np.roll(blue,k,0) for k in range(2,10)])   # a tree's shadow begins just north of it
    lit=np.maximum(lit,np.minimum(1,1.9*ss(-.014,.02,nd_)*ss(222,206,g)*blue)); lit=np.where(north,lit*ss(172,148,g),lit); d=ss(125,95,s0)*.08   # deep shade: less contrast between the trees
    return G(np.maximum(lit,np.maximum(ss(.88,.74,rel+d)*ss(-.30,-.2,nd_),ss(.72,.62,rel+d))*ss(150,125,g)*ss(0,-.06,nd_)),.6),g,nd_
score,lum,ndv=tree_score(); tree=score>.45
rk=tree&((slope>47)|(raster([w[1] for w in ways.values() if w[0].get('natural')=='bare_rock' and w[1][0]==w[1][-1]])&(slope>38)&(H>2850)))   # dark and steep: rock, not wood
tree&=~rk
# ---------- mapped lines slide sideways to the middle of the opening (runs) or of the bench cut into the slope (roads). Shared junctions stay shared
room=np.minimum(dist(~(tree|(slope>49))),12); room=G(room,1.2); cliff=G(ss(44,54,slope),1); H1=G(H,1.2)
at=lambda M,q:cv2.remap(M,q[...,0].astype(np.float32),q[...,1].astype(np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
from collections import Counter
isroad=lambda t:t.get('kind')=='road'; use=Counter(tuple(p) for t in wd['trails'] for p in {tuple(q) for q in t['pts']}); ends={tuple(t['pts'][k]) for t in wd['trails'] for k in(0,-1)}; onroad={tuple(p) for t in wd['trails'] if isroad(t) for p in t['pts']}
oy,ox=np.mgrid[-8:9,-8:9]; off=np.stack([ox,oy],-1).reshape(-1,2); off=off[np.hypot(*off.T)<=8.2]; node={}; tops=[l['pts'][k] for l in wd['lifts'] for k in(0,-1)]
for p,n in use.items():
    if n<2 and p not in ends: continue
    c=at(room,np.array(p)+off[None])[0]-.55*np.hypot(*off.T); node[p]=np.array(p,float)+(0 if p in onroad or min(math.dist(p,a) for a in tops)<15 else off[int(np.argmax(c))])
def snap(P,rd,lv):
    """best sideways offset every 5 m along the line between two fixed junctions (dynamic programming)"""
    A,Z=node[tuple(P[0])],node[tuple(P[-1])]; q=np.array(P,float); s=np.r_[0,np.cumsum(np.hypot(*np.diff(q,axis=0).T))]
    if s[-1]<14: return [A,Z]
    n=max(3,int(s[-1]/5)+1); u=np.linspace(0,s[-1],n); c=np.stack([np.interp(u,s,q[:,k]) for k in(0,1)],1)
    c=c+np.outer(np.clip(1-u/50,0,1),A-q[0])+np.outer(np.clip(1-(s[-1]-u)/50,0,1),Z-q[-1])
    t=np.gradient(nd.gaussian_filter1d(c,1.2,axis=0,mode='nearest'),axis=0); t/=np.hypot(*t.T)[:,None]+1e-9; nrm=np.stack([-t[:,1],t[:,0]],1)
    m=7 if rd else {'expert':24,'advanced':17}.get(lv,13); o=np.arange(-m,m+.1,1.); pos=c[:,None]+nrm[:,None]*o[None,:,None]
    if rd: h=lambda k:at(H1,pos+nrm[:,None]*k); C=1.6*np.abs(h(2.2)-h(-2.2))+.10*np.abs(o)-.12*at(room,pos)       # flat across = the bench
    else: k=.55 if lv=='expert' else 1; C=-at(room,pos)+5*at(cliff,pos)+k*(.2*np.abs(o)+.014*o*o)
    J=1.1*np.abs(o[:,None]-o[None])+.3*(o[:,None]-o[None])**2; C[0]=C[-1]=1e6; C[0,m]=C[-1,m]=0; best=C[0]; back=[]
    for i in range(1,n): k_=best[:,None]+J; k=np.argmin(k_,0); back.append(k); best=k_[k,np.arange(len(o))]+C[i]
    k=int(np.argmin(best)); ks=[k]
    for b_ in back[::-1]: k=int(b_[k]); ks.append(k)
    d=nd.gaussian_filter1d(o[ks[::-1]],1.2,mode='nearest'); d[0]=d[-1]=0; e=c+nrm*d[:,None]; e=nd.gaussian_filter1d(e,.7,axis=0,mode='nearest'); e[0]=A; e[-1]=Z; return list(e)
moved=[]
for t in wd['trails']:
    P=t['pts']; cut=[0]+[i for i in range(1,len(P)-1) if tuple(P[i]) in node]+[len(P)-1]; R=[node[tuple(P[0])]]
    for i,j in zip(cut,cut[1:]): R+=snap(P[i:j+1],isroad(t),t['level'])[1:]
    moved.append(float(np.mean([np.min(np.hypot(*(np.array(R)-p).T)) for p in np.array(P,float)]))); fix={tuple(np.round(node[tuple(p)],1)) for p in P if tuple(p) in node}
    R=[tuple(np.round(p,1)) for p in R]; keep=[]; st=0
    for i in range(1,len(R)):                                            # drop points that add nothing, but never a junction
        if R[i] in fix or i==len(R)-1: keep+=[tuple(p[0]) for p in cv2.approxPolyDP(np.array(R[st:i+1],np.float32)[:,None],.5,False)][:-1] if i-st>1 else [R[st]]; st=i
    keep.append(R[-1]); t['pts']=[[round(float(a),1),round(float(b),1)] for a,b in keep]
rng=np.random.default_rng(11); nz0=rng.standard_normal((D,W)).astype(np.float32)
for n,p in LB['cut_end'].items():                                       # ends on a run, not in the creek beyond it
    t=next(t for t in wd['trails'] if t['name']==n); q=t['pts']; i=min(range(len(q)),key=lambda i:math.dist(q[i],p)); t['pts']=q[:i+1]
HF=G(H,5)
for n in LB['run_on']:                                                   # the map lets these fade out on an open slope: follow the slope to the next run
    t=next(t for t in wd['trails'] if t['name']==n); O=cKDTree(np.vstack([np.stack([np.interp(np.arange(0,L(u['pts']),3),np.r_[0,np.cumsum(np.hypot(*np.diff(np.array(u['pts'],float),axis=0).T))],np.array(u['pts'],float)[:,k]) for k in(0,1)],1) for u in wd['trails'] if u is not t]))
    p=np.array(t['pts'][-1],float); d=p-np.array(t['pts'][-2],float); d/=np.hypot(*d)
    for k in range(60):
        q=O.query(p)
        if q[0]<11: t['pts'].append([round(float(v),1) for v in O.data[q[1]]]); break
        g=-np.array([float(at(HF,(p+a)[None,None])[0,0]-at(HF,(p-a)[None,None])[0,0]) for a in np.eye(2)*3]); g/=np.hypot(*g)+1e-9; d=d*.5+g; d/=np.hypot(*d); p=p+d*6; t['pts'].append([round(float(v),1) for v in p])
import heapq
ks,kt=G(slope,.8),G(tree.astype(np.float32),1.5)
def way_down(a,b,wide=70):
    """the easiest line between two points on a face with cliffs: short, but round everything steeper than about 45 degrees, trees and climbs"""
    x0,z0=(np.minimum(a,b)-wide).astype(int)//2*2; x1,z1=(np.maximum(a,b)+wide).astype(int); h=H1[z0:z1,x0:x1][::2,::2]; k=ks[z0:z1,x0:x1][::2,::2]; c=1+(np.maximum(0,k-41)/4)**2.5+3*kt[z0:z1,x0:x1][::2,::2]
    n,m=h.shape; at_=lambda p:(int(round((p[1]-z0)/2)),int(round((p[0]-x0)/2))); A,B=at_(a),at_(b); best={A:0}; back={}; Q=[(0,A)]
    while Q:
        q,p=heapq.heappop(Q)
        if p==B: break
        if q>best[p]: continue
        for dz,dx in((1,0),(-1,0),(0,1),(0,-1),(1,1),(1,-1),(-1,1),(-1,-1),(1,2),(2,1),(-1,2),(-2,1),(1,-2),(2,-1),(-1,-2),(-2,-1)):
            r=(p[0]+dz,p[1]+dx)
            if not(0<=r[0]<n and 0<=r[1]<m): continue
            e=math.hypot(dz,dx)*(c[p]+c[r])/2+4*max(0,float(h[r]-h[p])); v=q+e
            if v<best.get(r,1e18): best[r]=v; back[r]=p; heapq.heappush(Q,(v,r))
    P=[B]
    while P[-1]!=A: P.append(back[P[-1]])
    P=np.array(P[::-1],float)[:,::-1]*2+(x0,z0); P=nd.gaussian_filter1d(P,1.5,axis=0,mode='nearest'); P[0]=a; P[-1]=b; return P
for n,a,b in LB['way_down']:                                             # chutes that the map draws straight through a cliff
    t=min((t for t in wd['trails'] if t['name']==n),key=lambda t:min(math.dist(a,q) for q in t['pts'])); q=t['pts']; i,j=[min(range(len(q)),key=lambda i:math.dist(q[i],p)) for p in(a,b)]
    P=way_down(np.array(q[i]),np.array(q[j])); P=cv2.approxPolyDP(P.astype(np.float32)[:,None],.6,False)[:,0]; t['pts']=q[:i]+[[round(float(v),1) for v in p] for p in P]+q[j+1:]
# ---------- what is open, what is forest
WIDE={'road':9,'groomed':11}; wide=lambda t:WIDE.get(t.get('kind'),{'novice':10,'intermediate':9,'advanced':6,'expert':5}[t['level']])
core=raster(wd['trails'],wide); belts=[l for l in wd['lifts'] if l['type']=='magic_carpet']; liftc=raster(chairs,15)|raster(belts,12); pads=np.zeros((D,W),np.uint8)
for l in wd['lifts']:
    for k in(0,-1): cv2.circle(pads,tuple(int(round(v)) for v in l['pts'][k]),16 if l['type']=='chair_lift' else 9,1,-1)
river=raster([s for s in wd['streams'] if s['kind']=='river' and not s.get('covered')],5)&~road&~park&~bldm
walks=raster(wd.get('footbridges',[])+LB['covered_bridge'],8); spots=np.zeros((D,W),np.uint8)
for x,z,r in LB['fell']: cv2.circle(spots,(int(x),int(z)),int(r),1,-1)     # trees in the way of the tram cabins
clear=hard|core|liftc|(pads>0)|river|walks|(spots>0); tree&=~clear
# bare aspen groves: a fine grey stipple on sunlit snow, low on the hill, no infrared
s2=cv2.erode(u8(G(ndv,.6)>-.045),disk(2)).astype(np.float32); w=G(s2,5); tex=G(np.abs(lum-G(lum,1.6))*s2,5)/(w+.02); green=G(tree.astype(np.float32),7); low=(H<LB['aspen'][1])&(slope<44)&(green<.5)&~tree&~clear; aspen=(tex>LB['aspen'][0])&(w>.4)&low
wood=raster([w[1] for w in ways.values() if w[0].get('natural')=='wood' and w[1][0]==w[1][-1]]); aspen=np.where(north,wood&low&(G(nz0,3)>0),aspen); aspen=cv2.morphologyEx(cv2.morphologyEx(u8(aspen),cv2.MORPH_CLOSE,disk(4)),cv2.MORPH_OPEN,disk(4))>0; aspen&=~clear&~tree&~raster([dict(pts=p) for p in LB['no_aspen']])
canopy=cv2.morphologyEx(u8(tree|aspen),cv2.MORPH_CLOSE,disk(3))>0; canopy&=~clear; n_,lb,st,_=cv2.connectedComponentsWithStats(u8(canopy),connectivity=4); big=st[:,4]>=40; big[0]=False; canopy=big[lb]; del lb
# ---------- trees, one by one
rng=np.random.default_rng(11); near=dist(~core)<110; nz=rng.random((D,W)).astype(np.float32)
def picks(m,sc,rad): return np.argwhere(m&(sc==cv2.dilate(np.where(m,sc,-1).astype(np.float32),disk(rad))))
crown=score*.6+ss(-.2,.15,ndv)*.8+nz*.12                                 # sunlit tops first, so a tree stands where its crown is seen
A=picks(tree&near,crown,LB['spacing'][0]); B=picks(tree&~near,crown,LB['spacing'][1]); Q=picks(aspen&near,nz,2); Q=np.vstack([Q,picks(aspen&~near,nz,3)]); 
# The photo shows islands of trees: dark and closed inside, ragged outside. In the shade single crowns cannot be told apart, so the closed parts are filled up in uneven clumps, and small trees crowd the lee edges
d8=G(tree.astype(np.float32),5); lump=G(rng.standard_normal((D,W)).astype(np.float32),5); lump/=lump.std(); inside_=dist(canopy); has=np.ones((D,W),np.uint8); has[tuple(A.T)]=0; has[tuple(B.T)]=0; free=cv2.distanceTransform(has,cv2.DIST_L2,5)
F=picks(canopy&~aspen&(d8>.42)&(lump>-.35)&(free>=1.9)&(slope<46),nz,2); F=F[rng.permutation(len(F))]; F=F[np.argsort(~near[tuple(F.T)],kind='stable')][:LB['fill'][0]]
rim=(dist(~canopy)<3.2)&(inside_<2.5)&(d8>.12)&(lump>.1)&(free>=1.4)&~clear&~aspen&(slope<44); E_=picks(rim,nz,1); E_=E_[rng.permutation(len(E_))][:LB['fill'][1]]
P=np.vstack([A,B,F,E_,Q]); isa=np.arange(len(P))>=len(P)-len(Q); small=np.zeros(len(P),bool); small[len(A)+len(B)+len(F):len(P)-len(Q)]=True
z_,x_=P.T; e_=H[z_,x_]; dens=G((tree|aspen).astype(np.float32),8)[z_,x_]; u=rng.random(len(P)); lone=np.clip(1-dens*1.6,0,1)
# spruce and fir share the hill: fir takes the edges and the upper forest, limber pine the wind-swept ribs near the tree line
rib=np.clip((G(H,6)-G(H,30))[z_,x_]/4,0,1); pk=ss(3000,3250,e_)*(.35+.5*rib+.25*lone); pf=np.interp(e_,[2350,2700,3000,3200],[.38,.45,.55,.6]); kind=np.where(u<pk,7,np.where(rng.random(len(P))<pf,5,6)); kind[isa]=4
hgt=np.interp(e_,[2350,2600,2850,3050,3200,3300,3400],[20,18.5,15,10.5,6,3.5,2.2])*np.clip(rng.normal(1,.2,len(P)),.5,1.5)*(.72+.33*np.clip(dens*1.5,0,1))*np.where(kind==6,1.1,1.)
tall=rng.random(len(P))<.09; hgt*=np.clip(1+.16*lump[z_,x_],.65,1.4)*np.where(tall&(dens>.4),1.28,1)*np.interp(inside_[z_,x_],[0,1.5,5],[.74,.86,1.03]); hgt[small]*=rng.uniform(.18,.5,small.sum())
hgt[isa]=np.interp(e_[isa],[2350,2750],[11,7])*np.clip(rng.normal(1,.2,isa.sum()),.5,1.4); hgt[kind==7]*=.6; hgt[north[z_,0*x_+x_]&(kind!=4)]*=.8; hgt=np.clip(hgt,1.4,32)
j=rng.uniform(.1,.9,(len(P),2)); T=np.stack([(x_+j[:,0])*14,(z_+j[:,1])*14,hgt*100,kind],1); T=T[(x_>1)&(z_>1)&(x_<W-2)&(z_<D-2)].astype(np.uint16)
def line_pts(P):
    P=np.array(P,float); s=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))]; u=np.linspace(0,s[-1],max(2,int(s[-1])+1)); return np.stack([np.interp(u,s,P[:,k]) for k in(0,1)],1)
away=lambda pts,r:cKDTree(pts).query(T[:,:2]/14,distance_upper_bound=r)[0]>=r       # nobody meets a tree on a lift, in a queue or in the middle of a run
keep=np.ones(len(T),bool)
for l in wd['lifts']:
    if l['type'] in('chair_lift','magic_carpet'): keep&=away(line_pts(l['pts']),7 if l['type']=='chair_lift' else 5.5)
    for k in(0,-1): keep&=away(np.array([l['pts'][k]]),{'chair_lift':18 if k==0 else 16,'tram':14}.get(l['type'],10))
for t in wd['trails']: keep&=away(line_pts(t['pts']),3.4)
print('trees taken out of the way',int((~keep).sum())); T=T[keep]
# ---------- snow surface: two to three metres of snow bury brush and boulders and round the small hollows; cliffs, chutes and rolls stay as they are
base=G(H,6); R=H-base; E=np.sqrt(np.maximum(G(R*R,4),0)); w=np.maximum(ss(1.0,2.6,E),ss(46,54,slope)); Z=base+G(R,.8)*w+G(R,2.6)*(1-w); del E
fill=np.clip(G(H,5)-Z,0,3)*.5*(1-ss(40,50,slope)); Z+=G(fill,1.5); del fill,R,base
hillrun=raster([t for t in wd['trails'] if t.get('kind')=='groomed'],lambda t:64 if t['name'] in LB['broad'] else 40); gone=dist(~tree)
hillrun|=raster([dict(pts=p) for p in LB['groom_area']]); hillrun&=(gone>2.4)&~hard&(slope<36); rdm=raster([t for t in wd['trails'] if isroad(t)],8)&~hard
hw=hillrun.astype(np.float32); wt=G(hw,4)+1e-3; b9=G(H,9); smooth=b9+G((H-b9)*hw,4)/wt; q=G(hw,2.5); Z=Z*(1-q)+smooth*q; del smooth,b9,wt,hw
def dense(P,st=1.):
    P=np.array(P,float); s=np.r_[0,np.cumsum(np.hypot(*np.diff(P,axis=0).T))]; u=np.linspace(0,s[-1],max(2,int(s[-1]/st)+1)); return np.stack([np.interp(u,s,P[:,k]) for k in(0,1)],1)
soft=G(hillrun.astype(np.float32),2)
even=lambda d,a,f:np.clip(1-(d-a)/np.maximum(d,a)*(1+a/f),0,1)           # leaves a level strip and meets a plain slope again at the least possible steepness
def bench(P,half,fade,sg=5,soft=None,drift=False):
    """a road: smooth along, level across, with soft banks"""
    q=dense(P); h=nd.gaussian_filter1d(at(H1,q[None])[0],sg,mode='nearest'); m=np.zeros((D,W),np.uint8); cv2.polylines(m,[np.round(q).astype(np.int32)],False,1,int(2*(half+fade+10)+3)); z,x=np.nonzero(m)
    d,i=cKDTree(q).query(np.stack([x,z],1),workers=2); k=d<half+fade+10; z,x,d,i=z[k],x[k],d[k],i[k]; w=1-ss(half,half+fade,d)
    if drift:                                                            # winter road: snow has drifted over cut and fill; two legs of a hairpin do not reach into each other
        f=11; w=even(d,half,f); x0,z0=x.min(),z.min(); I=np.full((z.max()-z0+1,x.max()-x0+1),-1,np.float32); I[z-z0,x-x0]=i; ok=I>=0; gap=((cv2.dilate(I,np.ones((3,3),np.uint8))-cv2.erode(np.where(ok,I,1e6).astype(np.float32),np.ones((3,3),np.uint8)))>14)&ok
        w=w*np.maximum(ss(0,5,dist(~gap)[z-z0,x-x0]),1-ss(half,half+1.5,d))
    elif soft is not None: k=soft[z,x]; f=fade+9; w=w*(1-k)+even(d,half,f)*k      # across a groomed run the banks are drawn out, hardly steeper than the hill
    w=w*np.clip(np.minimum(i,len(q)-1-i)/8+.25,0,1); Z[z,x]=Z[z,x]*(1-w)+h[i]*w
rl=raster([t for t in wd['trails'] if isroad(t)],1); dr=dist(~rl); g6=G(H,6); broad=np.degrees(np.arctan(np.hypot(cv2.Sobel(g6,cv2.CV_32F,1,0,scale=1/8),cv2.Sobel(g6,cv2.CV_32F,0,1,scale=1/8)))); q=(1-ss(9,17,dr))*(1-ss(42,50,broad))*.8; Z=Z*(1-q)+G(H,4.5)*q     # the bare cut and fill of the summer road disappear under the snow
for t in sorted((t for t in wd['trails'] if isroad(t)),key=lambda t:L(t['pts'])): bench(t['pts'],3.2,8,12 if t['level']=='novice' else 6,None,True)
q=G(raster([t for t in wd['trails'] if isroad(t)],7).astype(np.float32),1.2); Z=Z*(1-q)+G(Z,1.3)*q
q=ss(1.5,4.5,dr)*(1-ss(13,19,dr))*(1-ss(44,52,broad)); Z=Z*(1-q)+G(Z,2.6)*q          # round shoulders, no edges
for r in wd['roads']:
    if r['kind'] in('secondary','tertiary') and not r.get('bridge'): bench(r['pts'],4.6,3,8)
zz,xx=np.arange(D)[:,None]+np.zeros((1,W),np.float32),np.arange(W)[None]+np.zeros((D,1),np.float32)
def pad(x0,z0,flat,fade,mx):
    r=int(flat+fade+2); sl=np.s_[max(0,int(z0)-r):int(z0)+r,max(0,int(x0)-r):int(x0)+r]; X=xx[sl]-x0; Y=zz[sl]-z0; d=np.hypot(X,Y); m=d<flat
    c=np.linalg.lstsq(np.stack([X[m],Y[m],np.ones(m.sum())],1),Z[sl][m],rcond=None)[0]; s=math.hypot(c[0],c[1]); c[:2]*=min(1,mx/max(s,1e-6)); w=even(d,flat,fade); q=Z[sl]*(1-w)+(c[0]*X+c[1]*Y+c[2])*w; k=1-ss(flat+fade-4,flat+fade,d); Z[sl]=q*(1-k)+G(q.astype(np.float32),1.6)*k
for l in wd['lifts']:
    for k in(0,-1):
        if l['type']=='tram' and k==0: continue                          # the valley dock is inside the Snowbird Center
        pad(*l['pts'][k],*{'chair_lift':(10,20 if k==0 else 32),'tram':(9,12),'tunnel':(6,7)}.get(l['type'],(5,9)),.05 if k==0 else .13)
for x0,z0,fl,fa,mx in LB['pads']: pad(x0,z0,fl,fa,mx)
lb,n_=nd.label(water)
for k,sl in enumerate(nd.find_objects(lb),1): q=lb[sl]==k; Z[sl][q]=np.percentile(H[sl][q],15) if q.sum()>20 else Z[sl][q]
# ---------- ground classes
steep=np.degrees(np.arctan(np.hypot(cv2.Sobel(G(Z,.8),cv2.CV_32F,1,0,scale=1/8),cv2.Sobel(G(Z,.8),cv2.CV_32F,0,1,scale=1/8)))); nz2=G(rng.standard_normal((D,W)).astype(np.float32),2.2); nz2/=nz2.std()
rock=(steep+nz2*3>53)|(rk&(steep+nz2*3>46)); rock&=~raster(wd['trails'],5)&~hard&~(pads>0)&(~raster([r for r in wd['roads'] if r['kind']!='service'],22)|(slope>54))&((dr>17)|(broad>50)); n_,lb,st,_=cv2.connectedComponentsWithStats(u8(rock),connectivity=4); big=st[:,4]>=8; big[0]=False; rock=big[lb]; del lb
cls=np.zeros((D,W),np.uint8); cls[canopy]=1; cls[rock]=7; cls[(hillrun|(rdm&(gone>1.5)))&~rock]=5; cls[road]=2; cls[park]=3; cls[water]=4; cls[river]=6
print('lines moved on average %.1f m, most %.1f m'%(np.mean(moved),max(moved)),'aspen %',round(aspen.mean()*100,2))
# ---------- write
for k in('room','cliff','crown','nz','nz2','d8','lump','inside_','free','has','F_','E','tex','green','s2','w','dr','broad','g6','soft','steep','rock','lum','ndv','score','ks','kt','HF','H1','wood','low','zz','xx','gone'): globals().pop(k,None)      # room for the packing
for t in wd['trails']:                                                   # on the map or the ground, but not a name the resort uses
    if t['name'] in OV['unname']: t['name']=''
wd['places']=LB['places']
for b in wd['buildings']:                                                # ground heights under the walls, and the level most of the building stands on
    h=[float(Z[min(D-1,max(0,int(z))),min(W-1,max(0,int(x)))]) for x,z in b['pts']]; b['g']=[round(min(h),1),round(float(np.median(h)),1),round(max(h),1)]
lo=float(math.floor(Z.min())-1); q=np.round((Z-lo)/.02).astype(np.uint16)
def packh(q): d=np.diff(q.astype(np.int32),axis=1,prepend=0); d=np.diff(d,axis=0,prepend=0).astype(np.int16).view(np.uint8).reshape(-1,2).T.tobytes(); return d
parts={'height':packh(q),'cls':cls.tobytes(),'trees':T.tobytes()}; far={}
for k,ext in(('mid',(438750,4496925,12000)),('far',(414750,4520925,60000))):
    a=G(np.load(f'{src}/{k}.npy').astype(np.float32),.7); parts[k]=packh(np.round(a*10).astype(np.uint16)); far[k]=dict(n=800,x0=ext[0]-E0,z0=N0-ext[1],cell=ext[2]/800,unit=.1,min=0)
off=0;blob=b'';idx={}
for k,v in parts.items(): idx[k]=[off,len(v)]; blob+=v; off+=len(v)
zb=zlib.compress(blob,9)
for n in('trails','bowls'): wd[n].sort(key=lambda t:-L(t['pts']))
wd.update(id='snowbird',name='Snowbird',W=W,D=D,sections=idx,horizon=far,treeCount=len(T),treeScale=14,minElev=lo,unit=.02,origin=[E0,N0],scenery=dict(lifts=scenery),attribution='Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL.')
os.makedirs(out,exist_ok=True)
for n,b in(('world.bin',zb),('world.json',json.dumps(wd,separators=(',',':'),ensure_ascii=False).encode())): open(f'{out}/.{n}.tmp','wb').write(b)
for n in('world.bin','world.json'): os.replace(f'{out}/.{n}.tmp',f'{out}/{n}')
print({k:len(v) for k,v in wd.items() if isinstance(v,list)},'trees',len(T),np.bincount(T[:,3]),'bin MB',len(zb)/1e6,'z',Z.min(),Z.max(),'cls %',np.round(np.bincount(cls.ravel(),minlength=8)/cls.size*100,1))
for l in wd['lifts']: print(l['name'],l['type'],l['seats'],l['pts'][0]+l['pts'][-1],'rise',round(hAt(*l['pts'][-1])-hAt(*l['pts'][0])),'len',round(L(l['pts'])),'n',len(l['pts']))
if os.environ.get('SB_CHECK'):
    c=os.environ['SB_CHECK']; v=aer.copy(); v[cls==7]=(60,60,200); v[cls==5]=(v[cls==5]*.7+np.array([80,40,0])).astype(np.uint8)
    for t in wd['trails']: cv2.polylines(v,[np.round(np.array(t['pts'])).astype(np.int32)],False,{'novice':(0,200,0),'intermediate':(255,80,0),'advanced':(20,20,20),'expert':(0,0,220)}[t['level']],3)
    for l in wd['lifts']+scenery: cv2.polylines(v,[np.round(np.array(l['pts'])).astype(np.int32)],False,(0,220,255),3)
    v[aspen]=(v[aspen]*.6+np.array([0,100,100])).astype(np.uint8); v[z_,x_]=np.where(isa[:,None],(0,150,255),(0,255,255)); cv2.imwrite(c,v,[1,88])
