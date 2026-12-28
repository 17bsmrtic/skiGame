"""Builds data/world.json + data/world.bin from the USGS elevation file, OSM extract and NAIP aerial crops.
Local frame: x = metres east of 298310 E, z = metres south of 4713850 N (UTM 19N). One pixel = one metre."""
import sys, json, zlib, numpy as np, cv2
from PIL import Image
from scipy import ndimage as nd
tif, work, out = sys.argv[1:4]
H = np.array(Image.open(tif)).astype(np.float32); S = 2000
# ---- aerial, resampled to 1 m
full = cv2.imread(work+'/full.jpg')[103:880]; aer = cv2.resize(full,(S,S),interpolation=cv2.INTER_CUBIC)
for f,x in(('tube.jpg',12),('hill.jpg',556)): aer[650:1338, x:x+544] = cv2.resize(cv2.imread(work+'/'+f),(544,688),interpolation=cv2.INTER_AREA)
cv2.imwrite(work+'/aerial_1m.jpg',aer)
feats=[l.strip().split('|') for l in open('nashoba_osm.txt') if l.strip()]
pts=lambda s:[[float(v) for v in p.split(',')] for p in s.split()]
def raster(kind,width=None,cond=lambda f:True):
    m=np.zeros((S,S),np.uint8)
    for f in feats:
        if f[0]!=kind or not cond(f): continue
        p=np.round(np.array(pts(f[-1]))).astype(np.int32)
        if width: cv2.polylines(m,[p],False,255,width if isinstance(width,int) else width(f))
        else: cv2.fillPoly(m,[p],255)
    return m>0
water=raster('W'); bld=raster('B'); park=raster('P'); road=raster('R',lambda f:{'primary':10,'secondary':8}.get(f[1],6))
f=aer.astype(np.float32); b,g,r=f[...,0],f[...,1],f[...,2]
lum=(r+g+b)/3; L=cv2.GaussianBlur(lum,(0,0),1.6); sd=np.sqrt(np.maximum(cv2.GaussianBlur(lum*lum,(0,0),3)-cv2.GaussianBlur(lum,(0,0),3)**2,0))
canopy=(L<92)&~water
canopy=nd.binary_opening(canopy,iterations=1); canopy=nd.binary_closing(canopy,iterations=2)
canopy=nd.binary_dilation(canopy,iterations=1)&~water&~nd.binary_dilation(bld,iterations=2)&~park&~road
lab,n=nd.label(canopy); sz=nd.sum(canopy,lab,range(1,n+1)); canopy=np.isin(lab,1+np.where(sz>=9)[0])
# sunlit crowns read as gaps: fill narrow or strongly textured openings that are away from runs, roads and yards
disk=lambda r:np.hypot(*np.mgrid[-r:r+1,-r:r+1])<=r+.2
used=raster('T',26)|raster('L',26)|road|park|bld|water
far=nd.distance_transform_edt(~used)>9
gap=~canopy&~cv2.morphologyEx((~canopy).astype(np.uint8),cv2.MORPH_OPEN,disk(6).astype(np.uint8)).astype(bool)
rough=cv2.GaussianBlur(sd,(0,0),4)>15.5
canopy|=far&(gap|(rough&(cv2.GaussianBlur(lum,(0,0),4)<116)&(g>b+4)))
canopy&=~raster('T',7,lambda f:f[1]=='Nashoba Trail')      # narrow run under closed canopy
canopy[944:984,930:964]=False                               # lodge shadow, not trees
canopy&=~nd.binary_dilation(bld,iterations=3)
# lift corridors stay clear
lift=raster('L',lambda f:15 if f[2]=='chair_lift' else 7); canopy&=~lift      # chairs hang 2.3 m either side of the line, plus room for branches
# ---- trees: brightest crown in each neighbourhood (sunlit tops), Poisson spacing
rng=np.random.default_rng(7); hilln=np.zeros((S,S),bool); hilln[620:1350,0:1120]=True
sc=cv2.GaussianBlur(lum,(0,0),1.2)+rng.random((S,S))*14
def picks(m,rad):
    mx=nd.maximum_filter(np.where(m,sc,-1),footprint=np.hypot(*np.mgrid[-rad:rad+1,-rad:rad+1])<=rad+.2)
    return np.argwhere(m&(sc==mx))
P=np.vstack([picks(canopy&hilln,3),picks(canopy&~hilln,4)])
gd=cv2.GaussianBlur(g-b,(0,0),3)[P[:,0],P[:,1]]; ll=cv2.GaussianBlur(lum,(0,0),3)[P[:,0],P[:,1]]
conif=(ll+rng.normal(0,5,len(P)))<np.percentile(ll,52)
edge=nd.distance_transform_edt(canopy)[P[:,0],P[:,1]]
hgt=np.clip(rng.normal(15.5,2.8,len(P))-np.clip(5-edge,0,5)*.7+conif*2.0,6,23)
j=rng.uniform(-.45,.45,(len(P),2))
T=np.stack([P[:,1]+.5+j[:,0],P[:,0]+.5+j[:,1],hgt,conif.astype(float)],1).astype(np.float32)
# ---- snow surface: groomed runs lose their small bumps, water is flat
trail=raster('T',22)|raster('L',12)
openg=~canopy&~road&~park&~bld
groom=cv2.GaussianBlur((openg&(nd.distance_transform_edt(~trail)<30)).astype(np.float32),(0,0),3)
s1=cv2.GaussianBlur(H,(0,0),1.0); s3=cv2.GaussianBlur(H,(0,0),2.6)
Z=s1*(1-groom)+s3*groom
Zw=np.round((Z-50)*100/2)*2/100+50
for f in feats:
    if f[0]=='W':
        m=np.zeros((S,S),np.uint8); cv2.fillPoly(m,[np.round(np.array(pts(f[-1]))).astype(np.int32)],255); m=m>0
        if m.any(): Zw[m]=np.percentile(H[m],10)
q=np.round((Zw-50)*50).astype(np.uint16)
# ---- surface classes 0 snow 1 forest floor 2 road 3 parking 4 ice 5 groomed
cls=np.zeros((S,S),np.uint8); cls[canopy]=1; cls[groom>.5]=5; cls[(groom>.5)&canopy]=1; cls[road]=2; cls[park]=3; cls[water]=4
dq=np.diff(q.astype(np.int32),axis=1,prepend=0); dq=np.diff(dq,axis=0,prepend=0).astype(np.int16)
dq=dq.view(np.uint8).reshape(-1,2).T.tobytes()          # byte planes
tr=np.zeros((len(T),4),np.uint16); tr[:,0]=T[:,0]*32; tr[:,1]=T[:,1]*32; tr[:,2]=T[:,2]*100; tr[:,3]=T[:,3]
parts={'height':dq,'cls':cls.tobytes(),'trees':tr.tobytes()}; off=0; blob=b''; idx={}
for k,v in parts.items(): idx[k]=[off,len(v)]; blob+=v; off+=len(v)
z=zlib.compress(blob,9); open(out+'/world.bin','wb').write(z)
K={'L':('lifts',['name','type','seats']),'T':('trails',['name','level']),'B':('buildings',['name']),'W':('water',[]),'P':('parking',[]),'R':('roads',['kind']),'S':('streams',[])}
W={v[0]:[] for v in K.values()}
for f in feats:
    n,ks=K[f[0]]; d=dict(zip(ks,f[1:-1])) if ks else {}
    d['pts']=pts(f[-1]); W[n].append(d)
W.update(id='nashoba',name='Nashoba Valley',W=S,D=S,sections=idx,treeCount=len(T),minElev=50,unit=.02,attribution='Elevation and imagery: USGS (public domain). Map data (c) OpenStreetMap contributors, ODbL.')
json.dump(W,open(out+'/world.json','w'),separators=(',',':'))
print('trees',len(T),'conifer',conif.mean(),'near hill',((T[:,0]<1100)&(T[:,1]>620)&(T[:,1]<1350)).sum(),'bin MB',len(z)/1e6, 'z',Zw.min(),Zw.max())
v=aer.copy(); v[canopy]=(v[canopy]*.4+np.array([0,0,255])*.6); 
for t in T: v[int(t[1]),int(t[0])]=(0,255,255) if t[3] else (255,255,0)
for f in feats:
    if f[0] in 'TL': cv2.polylines(v,[np.array(pts(f[-1])).astype(np.int32)],False,(255,0,255) if f[0]=='T' else (255,255,255),1)
cv2.imwrite(work+'/check.jpg',cv2.resize(v[650:1330,0:1100],None,fx=1.5,fy=1.5))
