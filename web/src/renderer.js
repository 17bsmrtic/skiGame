// WebGL2 renderer: snow terrain, trees, lifts, sky, baked and near shadows. No libraries.
(() => {
  const NV = (window.NV = window.NV || {});
  const TAU = Math.PI * 2, clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (a, b, v) => { v = clamp((v - a) / (b - a), 0, 1); return v * v * (3 - 2 * v); };
  // map size in metres, and the cell of the coarse maps (sun bake, occluders, groomer lines): 1 m on a small map, 2 m on a big one. Set by createRenderer.
  let W = 2000, H_ = 2000, Q = 1, QW = 2000, QH = 2000;
  // Long start-up work is written as generators that yield between pieces: createRenderer runs them through, createRendererAsync lets the page breathe.
  const drain = (g) => { let r; do r = g.next(); while (!r.done); return r.value; };
  const riding = (sk) => sk.mode === 'lift' || sk.mode === 'tram' || sk.mode === 'tunnel';
  const rngOf = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const sunVec = (az, el) => { const a = az * Math.PI / 180, e = el * Math.PI / 180; return [Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)]; };

  // ---------- light presets (azimuth is where the light comes from, clockwise from north)
  const PRESETS = {
    day:   { sun: sunVec(232, 30), sunCol: [1.62, 1.44, 1.2], ambUp: [0.2, 0.28, 0.41], ambDn: [0.17, 0.185, 0.215], zenith: [0.075, 0.2, 0.5], horizon: [0.42, 0.57, 0.76], glow: [0.3, 0.26, 0.19], fog: 1 / 3300, exposure: 0.80, stars: 0, lamps: 0, emi: 0, cloud: 0.55, disc: 14 },
    dusk:  { sun: sunVec(243, 7.5), sunCol: [2.3, 1.02, 0.46], ambUp: [0.21, 0.2, 0.33], ambDn: [0.19, 0.135, 0.15], zenith: [0.07, 0.1, 0.26], horizon: [0.72, 0.37, 0.27], glow: [1.15, 0.45, 0.14], fog: 1 / 2100, exposure: 0.98, stars: 0.12, lamps: 0.32, emi: 1.1, cloud: 0.9, disc: 10 },
    night: { sun: sunVec(200, 46), sunCol: [0.036, 0.048, 0.08], ambUp: [0.02, 0.029, 0.056], ambDn: [0.014, 0.017, 0.028], zenith: [0.004, 0.0075, 0.021], horizon: [0.021, 0.03, 0.058], glow: [0.012, 0.015, 0.02], fog: 1 / 2300, exposure: 1.15, stars: 1, lamps: 1, emi: 2.6, cloud: 0.12, disc: 0.9 },
  };

  const AZEL = { day: [232, 30], dusk: [243, 7.5], night: [200, 46] };
  // presets for one mountain. site.light: {dayAz, dayEl, duskAz, ... , day: {any preset key, az, el}, ...}
  function lightsFor(site, wide, high) {
    const l = (site && site.light) || {}, out = {}, moonlit = site && site.night && site.night.lamps === false;
    for (const k of Object.keys(PRESETS)) {
      const o = l[k] && typeof l[k] === 'object' && !Array.isArray(l[k]) ? l[k] : {}, p = (out[k] = { ...PRESETS[k] }), base = wide ? WIDE[k] : null; if (base) Object.assign(p, base); if (high) Object.assign(p, HIGH[k]);
      if (k === 'night' && moonlit) Object.assign(p, MOONLIT);
      const d = (base && base.azel) || AZEL[k], az = o.az ?? l[k + 'Az'], el = o.el ?? l[k + 'El']; if (base || az != null || el != null) p.sun = sunVec(az ?? d[0], el ?? d[1]);
      for (const q of Object.keys(PRESETS[k])) if (o[q] != null) p[q] = o[q];
    }
    return out;
  }
  // big mountains: clear cold air (fog is haze per metre, see AIR in the shaders) and the New Hampshire sun of a mid-February afternoon, about 2.30
  const WIDE = {
    day: { azel: [222, 23], fog: 1 / 36000 },
    dusk: { azel: [244, 7], fog: 1 / 26000 },
    night: { azel: [212, 42], fog: 1 / 24000 },
  };
  // above 2300 m: a quarter of the air is gone. Deeper blue overhead, harder sun, less haze; site.light gives the sun's place
  const HIGH = {
    day: { sunCol: [1.42, 1.31, 1.15], ambUp: [0.255, 0.315, 0.415], ambDn: [0.215, 0.23, 0.255], zenith: [0.032, 0.115, 0.375], horizon: [0.36, 0.53, 0.76], glow: [0.26, 0.235, 0.19], fog: 1 / 58000, cloud: 0.32, exposure: 0.67 },
    dusk: { zenith: [0.045, 0.075, 0.24], fog: 1 / 40000 },
    night: { fog: 1 / 36000 },
  };
  // no floodlights: a bright moon on snow, so that the runs can still be read
  const MOONLIT = { sunCol: [0.088, 0.112, 0.168], ambUp: [0.034, 0.047, 0.082], ambDn: [0.026, 0.032, 0.05], disc: 1.1, lamps: 0.55 };

  const overcast = (p) => { // falling snow: greyer sky, weaker sun, closer haze
    const g = p.horizon.map((c) => (p.horizon[0] + p.horizon[1] + p.horizon[2]) / 3 * 0.85 + c * 0.38);
    return { ...p, sunCol: p.sunCol.map((c) => c * 0.42), ambUp: p.ambUp.map((c, i) => c * 0.9 + g[i] * 0.33), ambDn: p.ambDn.map((c) => c * 1.25), zenith: p.zenith.map((c, i) => c * 0.25 + g[i] * 0.62), horizon: g, glow: p.glow.map((c) => c * 0.12), fog: p.fog * 2.1, stars: 0, disc: 0, cloud: p.cloud * 0.4, ...(p.azel ? { fog: 1 / 1500 } : null) };
  };

  // ---------- matrices (column major)
  const mul = (o, a, b) => { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const viewFrom = (o, r, u, f, p) => { // rows: right, up, back
    o[0] = r[0]; o[4] = r[1]; o[8] = r[2]; o[1] = u[0]; o[5] = u[1]; o[9] = u[2]; o[2] = -f[0]; o[6] = -f[1]; o[10] = -f[2]; o[3] = o[7] = o[11] = 0;
    o[12] = -(r[0] * p[0] + r[1] * p[1] + r[2] * p[2]); o[13] = -(u[0] * p[0] + u[1] * p[1] + u[2] * p[2]); o[14] = f[0] * p[0] + f[1] * p[1] + f[2] * p[2]; o[15] = 1; return o;
  };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

  // ================================================================= shaders
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DShadow;
`;
  const COMMON = `
uniform vec3 uCam,uSun,uSunCol,uAmbUp,uAmbDn,uZenith,uHorizon,uGlow;
uniform vec4 uP;   // fog density, exposure, lamp strength, emissive strength
uniform vec4 uQ;   // stars, cloud, sun disc, time
uniform vec4 uCasc;// cascade centre xyz, half size (0 = off)
uniform mat4 uCascM;
uniform sampler2D uNoise,uBake,uLamp; uniform sampler2DShadow uShadow,uPShadow;
uniform vec4 uFp;   // first person on, skier shadow on, ground height at the skier, speed
uniform mat4 uPM;   // skier shadow map
uniform float uFoc; // half cotangent of the half field of view
const vec3 WARM=vec3(1.0,.80,.54);
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 skyBase(vec3 d){float h=max(d.y,0.);float s=max(dot(d,uSun),0.);
 vec3 c=mix(uHorizon,uZenith,1.-exp(-h*3.6));
 return c+uGlow*(.55*pow(s,5.)*exp(-h*1.5)+.7*pow(s,48.));}
vec3 fogCol(vec3 d){return skyBase(normalize(vec3(d.x,.025,d.z)));}
vec3 fog(vec3 c,vec3 wp){vec3 v=wp-uCam;float d=length(v);
 #ifdef AIR
 vec3 T=exp(-d*uP.x*vec3(.62,.88,1.32));return mix(fogCol(v/d),c,T);}
 #else
 float f=1.-exp(-pow(d*uP.x,1.55));f=max(f,smoothstep(2500.,3500.,d));return mix(c,fogCol(v/d),f);}
 #endif
vec2 wuv(vec2 p){return (p+.5)/MAP;}
vec3 bakeRel(vec2 p){return textureLod(uBake,wuv(p),0.).rgb*32.-4.;}
float inWorld(vec2 p){vec2 q=abs(p-MAP*.5);return step(q.x,MAP.x*.5-1.)*step(q.y,MAP.y*.5-1.);}
float cascFade(vec3 wp){if(uCasc.w<=0.)return 0.;vec3 q=(uCascM*vec4(wp,1.)).xyz;return 1.-smoothstep(.82,.98,max(abs(q.x),abs(q.y)));}
float cascTap(vec3 wp){vec3 q=(uCascM*vec4(wp,1.)).xyz*.5+.5;return texture(uShadow,q);}
float cascSoft(vec3 wp){vec3 q=(uCascM*vec4(wp,1.)).xyz*.5+.5;float t=1.1/2048.;
 if(uFp.x>.5){float a=hash(fract(wp.xz*.37)*911.)*6.283,s=0.;for(int i=0;i<7;i++){float r=sqrt((float(i)+.5)/7.)*1.9*t,k=a+float(i)*2.4;s+=texture(uShadow,q+vec3(cos(k)*r,sin(k)*r,0.));}return s/7.;}
 return .25*(texture(uShadow,q+vec3(-t,-.4*t,0.))+texture(uShadow,q+vec3(.4*t,-t,0.))+texture(uShadow,q+vec3(t,.4*t,0.))+texture(uShadow,q+vec3(-.4*t,t,0.)));}
#ifdef ROOMS
// rooms without sun or sky: x,z,sin,cos | half width, half length, floor, ceiling | rise per metre along the length
uniform vec4 uRmA[ROOMS],uRmB[ROOMS],uRmC[ROOMS];float gRoom=0.;const vec3 ROOML=vec3(.60,.54,.45);
float roomAt(vec3 p){float r=0.;for(int i=0;i<ROOMS;i++){vec2 d=p.xz-uRmA[i].xy;float l=dot(d,vec2(uRmA[i].z,-uRmA[i].w)),w=dot(d,vec2(uRmA[i].w,uRmA[i].z)),y=p.y-l*uRmC[i].x;
 r=max(r,smoothstep(-.4,1.2,uRmB[i].y-abs(l))*step(abs(w),uRmB[i].x+.3)*step(uRmB[i].z-.5,y)*step(y,uRmB[i].w+.3));}return r;}
#define ENTER gRoom=roomAt(vP);
#define INDOORS(v) v*=1.-gRoom;
#else
#define ENTER
#define INDOORS(v)
#endif
#ifdef HOLES
uniform vec4 uHoA[HOLES],uHoB[HOLES],uHoC[HOLES];
bool holeAt(vec3 p){for(int i=0;i<HOLES;i++){vec2 d=p.xz-uHoA[i].xy;float l=dot(d,vec2(uHoA[i].z,-uHoA[i].w)),w=dot(d,vec2(uHoA[i].w,uHoA[i].z)),y=p.y-l*uHoC[i].x;if(abs(w)<uHoB[i].x&&abs(l)<uHoB[i].y&&y>uHoB[i].z&&y<uHoB[i].w)return true;}return false;}
#endif
#ifdef ALPINE
// high Wasatch: rock, bare south slopes and snow, the same on the map and on the mountains around it, so that no edge shows
uniform sampler2D uAlp; // map only: r ridge 1 .. gully 0, g old ski tracks down the slope, b moguls, a how much it is skied
vec4 tn(vec2 q,float s,float d){return textureLod(uNoise,q/s,max(0.,log2(d*.85/s)));}
// quartzite and limestone in beds that dip a little: grey to tan, dark seams, rusty stains. a = how readily snow lies on it
vec4 rockAt(vec3 p,vec3 N,float d,out vec3 bump){
 vec3 w=N*N;w/=w.x+w.y+w.z;
 vec4 a=tn(p.zy+17.,71.,d)*w.x+tn(p.xy,71.,d)*w.z+tn(p.xz,71.,d)*w.y,b=tn(p.zy,13.,d)*w.x+tn(p.xy+3.,13.,d)*w.z+tn(p.xz,13.,d)*w.y;
 float s=dot(p,vec3(.30,.84,-.45))+(textureLod(uNoise,p.xz/310.,4.5).r-.5)*46.+(textureLod(uNoise,p.zx/83.,4.5).g-.5)*7.,h=dot(p.xz,vec2(.71,.70));
 vec4 e=tn(vec2(s,h*.16),47.,d),f=tn(vec2(s,h*.24+9.),11.,d);
 float bed=e.r*.40+f.r*.28+a.b*.12+b.g*.20;
 vec3 c=mix(vec3(.088,.083,.080),vec3(.255,.237,.212),smoothstep(.32,.68,bed));
 c=mix(c,vec3(.27,.205,.14),smoothstep(.48,.74,a.g)*.6);c=mix(c,vec3(.235,.115,.06),smoothstep(.56,.74,b.g*.45+e.g*.55)*.6);
 c*=(.62+.76*b.r)*(1.-.5*smoothstep(.58,.76,f.g));float jt=dot(p,vec3(.62,.12,.77))+(b.r-.5)*3.;c*=1.-.35*smoothstep(.60,.74,tn(vec2(jt,p.y*.12),17.,d).r);bump=vec3(b.b-.5,(f.b-.5)*1.3,b.a-.5)*1.5;float lie=(f.b-.5)*.6+(b.a-.5)*.65+(e.b-.5)*.5;
 if(d<260.){float k=1.-smoothstep(70.,260.,d);vec4 g=tn(p.zy,2.3,d)*w.x+tn(p.xy,2.3,d)*w.z+tn(p.xz,2.3,d)*w.y,i=tn(vec2(s*.8+(b.g-.5)*.5,h*.35),2.6,d);vec4 m=tn(p.zy+5.,6.7,d)*w.x+tn(p.xy+5.,6.7,d)*w.z+tn(p.xz+5.,6.7,d)*w.y;vec3 c1=mix(vec3(.105,.099,.094),vec3(.245,.226,.202),smoothstep(.30,.70,m.r*.6+a.b*.2+bed*.2));c1=mix(c1,vec3(.215,.118,.07),smoothstep(.60,.80,m.g*.6+b.g*.4)*.5);
  float cr=(1.-smoothstep(.0,.028,abs(m.g-.47)))*.55+(1.-smoothstep(.0,.035,abs(g.g-.55)))*.30;c=mix(c,c1*(.7+.6*b.r),k*.72)*mix(1.,(.6+.8*g.r)*(1.-cr)*(1.-.12*smoothstep(.55,.72,i.g)),k);bump*=1.-.45*k;bump+=vec3(m.b-.5,0.,m.a-.5)*1.5*k;lie=mix(lie,(b.a-.5)*.7+(m.b-.5)*.8,k*.7);bump+=vec3(g.b-.5,(i.b-.5)*.35,g.a-.5)*1.6*k;lie+=(g.r-.5)*.5*k;}
 return vec4(c,lie);}
// sunny slopes low down have lost much of their snow by March: oak brush, grass and scree
float brushAt(vec3 N,vec3 p,vec4 big){float y=p.y;float s=smoothstep(.06,.40,N.z*.95-N.x*.22),t=1.-smoothstep(2400.,2590.,y+(big.r-.5)*150.);
 if(s*t<=.01)return 0.;
 // three unrelated sizes, each turned its own way, or the patches would stand in rows
 vec2 q=p.xz;float n=texture(uNoise,mat2(.81,.59,-.59,.81)*q/107.).r*.42+texture(uNoise,mat2(.34,-.94,.94,.34)*q/271.+.3).g*.33+mix(texture(uNoise,mat2(.97,-.23,.23,.97)*q/43.+.6).r,.5,smoothstep(500.,1800.,distance(p,uCam)))*.25;
 return smoothstep(.44,.66,s*t*.52+(big.g-.5)*.40+(n-.5)*1.5+.06)*smoothstep(0.,.25,s*t);}
vec3 brushCol(vec4 a,vec4 b){return mix(vec3(.105,.083,.064),vec3(.215,.172,.122),a.r)*(.60+.8*b.r);}
#endif
vec3 amb(vec3 n){vec2 s=normalize(uSun.xz);vec3 a=mix(uAmbDn,uAmbUp,n.y*.5+.5)*(1.+.38*dot(n.xz,s));
#ifdef ROOMS
 a=mix(a,ROOML*(.85+.25*n.y),gRoom);
#endif
 return a;}
float lampAt(vec2 p){float l=textureLod(uLamp,wuv(p),0.).r;return l*l*4.*uP.z*inWorld(p);}
`;
  const FRAG = `float playerSh(vec3 wp){if(uFp.y<.5)return 1.;vec3 q=(uPM*vec4(wp,1.)).xyz;if(max(abs(q.x),abs(q.y))>.97||q.z<-.02)return 1.;
 float w=(.9+9.*smoothstep(.004,.09,q.z))/1024.;float a=hash(gl_FragCoord.xy)*6.283,s=0.;q=q*.5+.5;q.z=min(q.z,1.);
 for(int i=0;i<8;i++){float r=sqrt((float(i)+.5)/8.)*1.5,t=a+float(i)*2.4;s+=texture(uPShadow,q+vec3(cos(t)*r*w,sin(t)*r*w,0.));}return s*.125;}
vec4 finish(vec3 c,float a){c*=uP.y;c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);
 c=pow(clamp(c,0.,1.),vec3(1./2.2));return vec4(c+(hash(gl_FragCoord.xy)-.5)/255.,a);}`;
  const VS_TERRAIN = `layout(location=0) in vec3 aPos;uniform mat4 uVP;uniform vec4 uPatch;out vec3 vP;void main(){vP=aPos;if(uPatch.w>.5){vec2 q=abs(aPos.xz-uPatch.xy);if(max(q.x,q.y)<uPatch.z-.01)vP.y-=.8;}gl_Position=uVP*vec4(vP,1.);}`;
  const FS_TERRAIN = `
uniform sampler2D uNormal,uSplat,uGroom,uTrk;uniform vec4 uTrkR,uSk[2],uSkS;in vec3 vP;out vec4 o;
float trkH(vec4 t){return t.g*.040-t.r*.055;}
void main(){
 #ifdef HOLES
 if(holeAt(vP))discard;
 #endif
 vec2 p=vP.xz;float dist=distance(vP,uCam);vec3 V=(uCam-vP)/dist;
 vec4 n1=texture(uNoise,p/61.),n2=texture(uNoise,p/11.3+.37),n3=texture(uNoise,p/2.3+.71);
 vec4 w=texture(uSplat,wuv(p+(n2.rg-.5)*1.7+(n1.gr-.5)*1.4));
 float riv=0.;
 #ifdef ALPINE
 float rock=min(w.r,w.g);w.rg-=rock;
 #endif
 #ifdef RIVER
 {float r0=min(w.g,w.b);w.gb-=r0;float shelf=n1.r*.6+n2.g*.4;riv=smoothstep(.0,.10,r0-.46-.50*smoothstep(.40,.62,shelf))*(1.-.9*smoothstep(.70,.74,n1.g*.55+n2.r*.45));w.b=max(w.b,smoothstep(.42,.54,r0)*(1.-riv)*.52);}
 #endif
 float asph=smoothstep(.42,.58,w.g),ice=smoothstep(.4,.6,w.b),forest=smoothstep(.3,.72,w.r)*(1.-asph)*(1.-ice),groom=smoothstep(.35,.65,w.a)*(1.-forest)*(1.-asph)*(1.-ice);
 vec2 g=texture(uNormal,wuv(p)).rg;vec3 gN=normalize(vec3(g.x,sqrt(max(.02,1.-dot(g,g))),g.y));
 float near=1.-smoothstep(30.,260.,dist),nearer=1.-smoothstep(8.,55.,dist);
 float rough=mix(1.,.3,groom)*(1.-asph*.8)*(1.-ice*.9)*(1.-riv);
 vec2 b=(n1.ba-.5)*.16+(n2.ba-.5)*.30*near+(n3.ba-.5)*.30*nearer;

 #ifdef ALPINE
 vec4 al=texture(uAlp,wuv(p)),nb=texture(uNoise,mat2(.6,.8,-.8,.6)*p/29.);vec2 g4=textureLod(uNormal,wuv(p),4.).rg;float open=(1.-groom)*(1.-forest)*(1.-asph)*(1.-ice),pow1=1.-smoothstep(.42,.60,al.r),worn=0.;
 if(open>.01){
  // wind from the west: long drifts seen from afar, ripples close by, both strongest where the ridges stand in it
  vec2 wd=vec2(dot(p,vec2(.94,.34)),dot(p,vec2(-.34,.94)))+(n1.rg-.5)*7.;float wf=1.-smoothstep(300.,1800.,dist),wn=1.-smoothstep(25.,140.,dist),k=mix(1.,.35,pow1);
  vec4 w1=texture(uNoise,wd/vec2(34.,120.)),w2=texture(uNoise,wd/vec2(3.4,13.)+.3);
  b=b*mix(1.,.7,pow1)+(vec2(.94,.34)*(w1.b-.5)*.80*wf+(texture(uNoise,p/230.+.4).ba-.5)*.55+vec2(.94,.34)*(w2.b-.5)*.62*wn)*k*open;
  // moguls: rounded humps about four metres apart with sharp troughs between, on the steep runs people ski most
  float mg=al.b*open,mf=1.-smoothstep(170.,560.,dist);if(mg>.02){if(mf>0.){vec2 m=p/4.1+(n1.rg-.5)*1.6,c=floor(m),q=vec2(0.);float h=9.;
    for(int i=0;i<9;i++){vec2 k=c+vec2(i%3-1,i/3-1),j=k+.5+(vec2(hash(k),hash(k+71.3))-.5)*.62-m;float e=dot(j,j);if(e<h){h=e;q=-j;}}
    b+=q*(.62+.40*n2.r)*(1.-.85*smoothstep(.13,.42,h))*mg*mf;worn+=mg*mf*(smoothstep(.10,.55,h)*1.1-.15);}worn+=mg*.25*(1.-mf);}
  // chopped snow: lumps and old edges everywhere people ski, most near the runs
  float cw=1.-smoothstep(60.,330.,dist),cs=smoothstep(.15,.9,al.a)*open;if(cw*cs>.01){vec4 k1=texture(uNoise,mat2(.8,.6,-.6,.8)*p/19.),k2=texture(uNoise,mat2(.5,-.866,.866,.5)*p/6.1+.2);
   b+=((k1.ba-.5)*.75+(k2.ba-.5)*.80*(1.-smoothstep(40.,150.,dist)))*cs*cw;worn+=(smoothstep(.45,.80,k2.r)*.4+smoothstep(.45,.75,k1.g)*.4-.2)*cs*cw;}
  worn+=(al.g-.5)*.9*al.a*open*smoothstep(60.,400.,dist);
 }
 float steep=.70-gN.y; // steeper than 45 degrees the snow slides off
 float bare=max(smoothstep(.30,.62,rock*1.05+(n2.r-.5)*.55+(n1.g-.5)*.3),smoothstep(.02,.16,steep+(n1.r-.5)*.22+(n2.r-.5)*.24+(al.r-.5)*.22))*(1.-asph)*(1.-groom);
 vec3 rb=vec3(0.);vec4 rc=vec4(0.);if(bare>.01){rc=rockAt(vP,gN,dist,rb);float lie=smoothstep(-.02,.20,rc.a+(gN.y-.56)*.75);bare*=1.-lie*.92;}
 float brush=brushAt(normalize(vec3(g4.x,sqrt(max(.02,1.-dot(g4,g4))),g4.y)),vP,texture(uNoise,p/1650.+.21))*open*(1.-bare);
 brush*=1.-smoothstep(.46,.68,n2.r*.25+nb.r*.30+n3.g*.2+(1.-al.r)*.35);
 #endif
 vec3 N=normalize(vec3(gN.xz*1.55+b*rough,gN.y).xzy);
 vec2 tb=vec2(0.);vec4 tk=vec4(0.);float fine=0.;
 if(uFp.x>.5){fine=1.-smoothstep(5.,17.,dist);
  if(uTrkR.w>.5){vec2 tu=(p-uTrkR.xy)/(2.*uTrkR.z)+.5;vec2 q=abs(p-uTrkR.xy);float in1=(1.-smoothstep(15.,19.,dist))*step(max(q.x,q.y),uTrkR.z-.1);float e=max(uTrkR.z/1024.,.0012*dist);float du=e/(2.*uTrkR.z);
   tk=texture(uTrk,tu)*in1;vec4 tx=texture(uTrk,tu+vec2(du,0.)),ty=texture(uTrk,tu+vec2(0.,du)),sx=texture(uTrk,tu-vec2(du,0.)),sy=texture(uTrk,tu-vec2(0.,du));
   tb=-vec2(trkH(tx)-trkH(sx),trkH(ty)-trkH(sy))/(2.*e)*in1;tb*=1.3/(1.+.5*length(tb));}
  // crumbs and wind texture you only see from standing height
  vec4 n4=texture(uNoise,p/.61+.13),n5=texture(uNoise,p/.17+.4);float loose=(1.-asph)*(1.-ice);
  tb+=(1.-riv)*((n4.ba-.5)*.62+(n5.ba-.5)*.42*(1.-smoothstep(2.,8.,dist)))*fine*loose*mix(1.,.55,groom)*(1.-.75*tk.b);
  N=normalize(vec3(gN.xz*1.55+b*rough+tb,gN.y).xzy);}
 // snow
 vec3 alb=vec3(.86,.885,.915)*(.955+.09*n1.r)*(.97+.06*n2.g);
 #ifdef ALPINE
 alb*=mix(vec3(1.),vec3(.95,.965,.985),smoothstep(.05,.45,length(gN.xz)));
 #else
 alb*=mix(vec3(1.),vec3(.88,.92,.97),smoothstep(.05,.45,length(gN.xz)));
 #endif
 if(groom>.01){
  vec2 gr=texture(uGroom,wuv(p)).rg;float d=gr.x+100.,ok=smoothstep(.75,1.,gr.y);
  float ph=d*5.6,fw=fwidth(ph);
  float cord=(1.-smoothstep(.18,.5,fw))*(1.-smoothstep(22.,75.,dist))*ok;
  if(uFp.x>.5){ // real corduroy: ridges 4 cm apart, lit by their slope
   float pf=d*24.,ff=fwidth(pf);vec2 px=dFdx(p),py=dFdy(p);float dt=px.x*py.y-px.y*py.x;vec2 gd=abs(dt)>1e-12?vec2(dFdx(d)*py.y-dFdy(d)*px.y,dFdy(d)*px.x-dFdx(d)*py.x)/dt:vec2(0.);
   gd=length(gd)>.2?normalize(gd):vec2(0.);float keep=ok*(1.-max(smoothstep(.02,.25,tk.r+tk.g),tk.b))*smoothstep(.22,.42,n2.r*.6+n3.g*.4),fa=keep*groom*(1.-smoothstep(.22,.62,ff));
   pf+=(n3.r-.5)*.5;tb-=gd*cos(pf*6.2832)*.34*fa;N=normalize(vec3(gN.xz*1.55+b*rough+tb,gN.y).xzy);
   alb*=1.-.075*fa*(.5-.5*sin(pf*6.2832));cord*=smoothstep(6.,24.,dist)*.55;
  }
  float rid=abs(fract(ph)-.5)*2.;
  alb*=1.-groom*cord*.17*(1.-smoothstep(.08,.6,rid))*(.65+.7*n2.r);
  float pass=d/5.2,fp=fwidth(pass),lane=floor(pass);
  float seam=(1.-smoothstep(.0,.05+fp,min(fract(pass),1.-fract(pass))))*(1.-smoothstep(.1,.4,fp));
  alb*=1.-ok*groom*(.06*seam*(.4+n2.g)+.035*(hash(vec2(lane,3.))-.5)*(1.-smoothstep(.3,.9,fp)));
  alb*=1.+groom*.02;
 }
 alb*=1.-.10*tk.r*(1.-tk.b)+.03*tk.b;
 // skied-out chatter on open snow
 alb*=1.-(1.-groom)*(1.-forest)*near*.07*smoothstep(.55,.8,n2.r);
 // forest floor: thin snow, leaf litter and twigs
 float lit=smoothstep(.44,.66,n2.r*.6+n3.g*.4+(n1.g-.5)*.35);
 vec3 floorC=mix(alb*.8,mix(vec3(.20,.145,.095),vec3(.13,.105,.08),n3.r),lit*.62);
 alb=mix(alb,floorC,forest);
 #ifdef AIR
 alb=mix(alb,vec3(.225,.195,.175)*(.75+.5*n1.g),forest*.62*smoothstep(260.,1500.,dist)
 #ifdef ALPINE
 *.0
 #endif
 ); // from afar bare crowns hide the snow under them
 #endif
 #ifdef ALPINE
 alb*=mix(vec3(1.),mix(vec3(.93+.10*n1.g),vec3(.955,.98,1.01),pow1)*mix(.84,1.07,smoothstep(.36,.62,al.r)),open);alb*=1.-clamp(worn,-.6,1.2)*vec3(.115,.085,.05);
 alb=mix(alb,brushCol(nb,n3),brush*.86);alb=mix(alb,rc.rgb,bare);
 N=normalize(mix(N,gN,bare*.7)+rb*bare*.75);
 #endif
 // asphalt with salt, tyre-packed snow and ploughed banks
 float bank=smoothstep(.06,.3,w.g)*(1.-asph);
 alb=mix(alb,alb*mix(vec3(.97),vec3(.74,.72,.7),smoothstep(.4,.7,n3.r)),bank*.7);
 vec3 as=vec3(.115,.118,.125)*(.8+.5*n2.g)+.05*n3.b*nearer;
 as=mix(as,vec3(.55,.57,.6),.55*smoothstep(.52,.72,n1.r*.45+n2.r*.55)+.35*(1.-smoothstep(.55,.85,w.g)));
 alb=mix(alb,as,asph);
 vec3 ic=mix(vec3(.36,.47,.56),vec3(.72,.78,.83),smoothstep(.38,.62,n1.r*.6+n2.g*.4));
 alb=mix(alb,ic,ice);
 #ifdef RIVER
 alb=mix(alb,vec3(.020,.030,.032),riv);
 #endif
 // light
 vec4 bk=texture(uBake,wuv(p));vec3 rel=bk.rgb*32.-4.;float ed=.35+.9*uSun.y;
 float terr=1.-smoothstep(-.2*ed,.5*ed,rel.r);
 float far=(1.-.9*smoothstep(-.4*ed,.6*ed,rel.g))*(1.-.42*smoothstep(-.4*ed,1.2*ed,rel.b));
 float cf=cascFade(vP);if(cf>0.)far=mix(far,cascSoft(vP+gN*.12+uSun*.1),cf);
 float vis=terr*far,ps=1.;
 if(uFp.y>.5&&dist<40.){ps=playerSh(vP+vec3(0.,.012,0.));vis*=ps;}
 float nl=max(dot(N,uSun),0.);nl=mix(nl,(nl+.04)/1.04,.5);
 float ao=bk.a;ao=mix(ao,1.-(1.-ao)*.7,groom);
 if(uFp.x>.5&&dist<9.){for(int i=0;i<2;i++){vec2 q=p-uSk[i].xy;float a=clamp(dot(q,uSk[i].zw),-uSkS.z,uSkS.z);float e=length(q-uSk[i].zw*a);float k=1.-uSkS[i]*.62*exp(-max(e-uSkS.w,0.)*13.);ao*=k;vis*=.35+.65*k;}ao*=1.-.30*tk.r*(1.-.6*tk.b);}
 vec3 c=alb*(uSunCol*nl*vis+amb(N)*ao);
 float lp=lampAt(p);
 c+=alb*WARM*lp*max(1.+1.6*dot(b*rough,vec2(.6,.4))+.8*dot(tb,vec2(.6,.4)),.2)*(uFp.x>.5?mix(1.,ao,.6):1.);
 vec3 H=normalize(V+uSun);
 float fr=pow(1.-max(dot(V,vec3(0.,1.,0.)),0.),5.);
 c+=ice*(uSunCol*vis*pow(max(dot(normalize(vec3(b.x*.3,1.,b.y*.3)),H),0.),180.)*1.6+skyBase(reflect(-V,vec3(0.,1.,0.)))*(.06+.55*fr));
 #ifdef RIVER
 if(riv>.01){vec2 fl=texture(uNoise,p/7.+vec2(uQ.w*.05,uQ.w*.02)).ba+texture(uNoise,p/2.9-vec2(uQ.w*.09,-uQ.w*.03)).ba-1.;fl*=.16/(1.+dist*.006);vec3 wn=normalize(vec3(fl.x,1.,fl.y));float wf=.02+.98*pow(1.-max(dot(V,wn),0.),5.);vec3 rd=reflect(-V,wn);rd.y=abs(rd.y);
  c=mix(c,c+skyBase(rd)*wf*.9*mix(.55,1.,terr)+uSunCol*vis*pow(max(dot(wn,H),0.),240.)*2.2,riv);}
 #endif
 // sparkle
 float sn=(1.-asph)*(1.-ice)
 #ifdef ALPINE
 *(1.-bare)*(1.-brush)
 #endif
 *(1.-riv)*(1.-forest*.7)*(1.-smoothstep(10.,42.,dist));
 if(sn>.01){vec2 q=floor(p*exp2(floor(log2(520./dist))));float h=hash(mod(q,4096.));if(h>.991){float t=sin(h*4100.+dot(V,vec3(31.,17.,23.)));if(uFp.x>.5){vec2 fq=fract(p*exp2(floor(log2(520./dist))))-.5;t*=1.-smoothstep(.02,.24,dot(fq,fq));}c+=sn*pow(max(t,0.),24.)*(uSunCol*vis*1.3+WARM*lp*1.2);}}
 o=finish(fog(c,vP),1.);
}`;
  const VS_RING = `layout(location=0) in vec3 aPos;layout(location=1) in vec4 aN;uniform mat4 uVP;out vec3 vP;out vec4 vN;void main(){vP=aPos;vN=aN;gl_Position=uVP*vec4(aPos,1.);}`;
  const FS_RING = `in vec3 vP;in vec4 vN;out vec4 o;void main(){
 vec3 N=normalize(vN.xyz);vec4 a=texture(uNoise,vP.xz/173.),b=texture(uNoise,vP.xz/29.);
 vec3 snow=vec3(.84,.87,.9)*(.95+.1*a.r);
 vec3 wood=mix(vec3(.10,.088,.08),vec3(.045,.062,.045),smoothstep(.42,.6,a.g))*(.55+.9*b.r)+vec3(.10)*smoothstep(.52,.75,b.g);
 float f=clamp(vN.w+(b.r-.5)*.5,0.,1.);f=smoothstep(.35,.6,f);
 vec3 al=mix(snow,wood,f);N=normalize(N+vec3(b.b-.5,0.,b.a-.5)*(1.2*f+.15));
 vec3 c=al*(uSunCol*max(dot(N,uSun),0.)*mix(1.,.75,f)+amb(N)*mix(.95,.8,f));
 o=finish(fog(c,vP),1.);}`;
  const VS_SKY = `out vec2 vC;void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.;vC=p;gl_Position=vec4(p,1.,1.);}`;
  const FS_SKY = `uniform vec3 uR,uU,uF;uniform vec2 uTan;in vec2 vC;out vec4 o;
void main(){vec3 d=normalize(uF+uR*vC.x*uTan.x+uU*vC.y*uTan.y);
 vec3 c=skyBase(d);float s=max(dot(d,uSun),0.);
 if(d.y>.0){
  vec2 q=d.xz/(d.y+.16);
  if(uQ.x>0.){vec3 a=d*210.;vec3 ip=floor(a);float h=hash(ip.xy+ip.z*17.3);
   if(h>.9955){vec3 f=fract(a)-.5;float m=smoothstep(.42,.05,length(f));c+=uQ.x*m*(.12+1.4*pow(fract(h*991.),6.))*mix(vec3(.7,.8,1.),vec3(1.,.9,.75),fract(h*317.))*smoothstep(.02,.25,d.y);}}
  float cl=texture(uNoise,q*vec2(.11,.17)+uQ.w*.0006).r*.62+texture(uNoise,q*vec2(.41,.33)-uQ.w*.0008).g*.38;
  cl=smoothstep(.5,.78,cl)*uQ.y*smoothstep(.01,.22,d.y);
  c=mix(c,uHorizon*.75+uSunCol*(.2+.5*pow(s,6.))+uGlow*.15,cl*.62);
 }
 c+=uSunCol*uQ.z*smoothstep(.99992,.99997,dot(d,uSun))+uSunCol*.25*pow(s,900.);
 // far ridges in haze
 #ifdef AIR
 c=mix(c,fogCol(d),smoothstep(.004,-.02,d.y));o=finish(c,1.);
 #else
 vec2 a=normalize(d.xz+1e-5);
 float r1=.010+.030*texture(uNoise,a*.23+.1).r+.0035*texture(uNoise,a*1.9).g,r2=.002+.024*texture(uNoise,a*.41+.6).r+.004*texture(uNoise,a*3.1).g;
 vec3 fc=fogCol(d);
 c=mix(c,mix(fc,uZenith*.8+fc*.1,.34),smoothstep(r1+.0012,r1-.0012,d.y));
 c=mix(c,mix(fc,uZenith*.5+fc*.05,.30),smoothstep(r2+.0012,r2-.0012,d.y));
 c=mix(c,fc,smoothstep(.006,-.03,d.y));
 o=finish(c,1.);
 #endif
}`;

  // tree mesh; CAPTURE writes albedo + view-space normal into the impostor atlas
  const TREE_IN = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec4 aUv;// u,v,material,occlusion
layout(location=3) in vec4 iPos;layout(location=4) in vec2 iVar;`;
  const TREE_ALB = NV.trees.glsl.alb; // bark, foliage and leaf atlas belong together: trees.js
  const VS_TREE = TREE_IN + `
uniform mat4 uVP;uniform float uMeshR;out vec3 vP,vN;out vec4 vUv;out vec4 vL;out vec2 vS;// fade,rnd
uniform mat4 uLightVP;
void main(){float a=iVar.y*39.7,s=sin(a),c=cos(a);vec3 q=aPos*iPos.w;float wd=WD0+WD1*fract(iVar.y*7.3);q.xz=mat2(c,s,-s,c)*q.xz*wd;vec3 n=aNrm;n.xz=mat2(c,s,-s,c)*n.xz;
 vP=iPos.xyz+q;vN=n;vUv=aUv;
#ifdef DEPTH
 gl_Position=uLightVP*vec4(vP,1.);
#else
 float d=distance(uCam.xz,iPos.xz);vS=vec2(1.-smoothstep(uMeshR-14.,uMeshR,d),fract(iVar.y*13.7));
 vec2 o=iPos.xz+normalize(uSun.xz)*iPos.w*.24;vec3 r=bakeRel(o);float drop=iPos.w*.24*uSun.y/length(uSun.xz);
 float dens=1.-textureLod(uBake,wuv(iPos.xz),BLOD(2.)).a;
 vL=vec4(max(r.r,r.g)-drop+iPos.y,r.b-drop+iPos.y,lampAt(iPos.xz),dens);
 gl_Position=uVP*vec4(vP,1.);
#endif
}`;
  const TREE_LIGHT = `
vec3 treeLight(vec3 al,vec3 N,vec3 wp,vec4 L,float occ,float hrel,float foliage){
 float v=smoothstep(L.x-1.2,L.x+1.6,wp.y)*(1.-.4*(1.-smoothstep(L.y-1.,L.y+2.,wp.y)));

#ifndef CARD
 float cf=cascFade(wp);if(cf>0.)v=mix(v,cascTap(wp+uSun*.35+N*.1),cf);
#endif
 float nl=dot(N,uSun);nl=mix(max(nl,0.),clamp(nl*.6+.4,0.,1.),.45*foliage);
 float ao=occ*(1.-L.w*1.1*(1.-smoothstep(.1,.95,hrel)));
 vec3 c=al*(uSunCol*nl*v*mix(1.,occ,.5)+amb(N)*ao);
 vec3 V=normalize(wp-uCam);c+=al*uSunCol*v*foliage*.16*pow(max(dot(V,uSun),0.),6.);
 return c+al*WARM*L.z*(.85-.55*hrel);}
`;
  const FS_TREE = `in vec3 vP,vN;in vec4 vUv;in vec4 vL;in vec2 vS;out vec4 o;uniform float uA2C;` + TREE_ALB + TREE_LIGHT + `
void main(){vec3 N=normalize(vN);vec4 t=treeAlb(vUv,N,gl_FrontFacing?1.:0.,vS.y,vP);float a=t.a*vS.x;
 if(uFp.x>.5&&vUv.z<.5){float k=1.-smoothstep(12.,32.,distance(vP,uCam));vec4 q=texture(uNoise,vec2(vUv.x*1.,vP.y*.13+vS.y)),r=texture(uNoise,vec2(vUv.x*2.,vP.y*.55+vS.y));
  float f=smoothstep(.34,.62,q.r*.55+r.g*.45);vec3 bk=mix(vec3(.040,.034,.030),mix(vec3(.17,.145,.125),vec3(.27,.255,.235),r.r),f);
  vec2 w=normalize(vec2(-.6,.8));float sn=smoothstep(.62,.95,dot(N.xz,w)*.6+(q.g-.4)*1.2);bk=mix(bk,vec3(.74,.78,.82),sn*.75);
  t.rgb=mix(t.rgb,bk,k);vec3 T=normalize(vec3(-N.z,.001,N.x));N=normalize(N+(T*(q.b-.5)*1.5+vec3(0.,1.,0.)*(r.a-.5)*.7)*k);}
 if(a<mix(.5,.12,uA2C))discard;
 float gy=vL.w;vec3 c=treeLight(t.rgb,N,vP,vL,vUv.w,clamp(vUv.w,0.,1.),mix(.3,1.,treeLeafy(vUv.z)));
 o=finish(fog(c,vP),clamp(a,0.,1.));}`;
  const FS_TREE_DEPTH = NV.trees.glsl.depth;
  const VS_CAP = TREE_IN + `uniform vec4 uCell;uniform float uEl;out vec3 vN;out vec4 vUv;
void main(){float s=sin(uEl),c=cos(uEl);vec3 q=aPos-vec3(0.,.5,0.);vec3 U=vec3(0.,c,-s),F=vec3(0.,s,c);
 vec3 r=vec3(q.x/.36,dot(q,U)/.56,-dot(q,F)*.8);vN=vec3(aNrm.x,dot(aNrm,U),dot(aNrm,F));vUv=aUv;gl_Position=vec4(r.xy*uCell.zw+uCell.xy,r.z,1.);}`;
  const FS_CAP = `in vec3 vN;in vec4 vUv;uniform float uEl;layout(location=0) out vec4 o0;layout(location=1) out vec4 o1;uniform sampler2D uNoise;` + TREE_ALB + `
void main(){vec3 N=normalize(vN);float s=sin(uEl),c=cos(uEl);vec4 t=treeAlb(vUv,vec3(N.x,N.y*c+N.z*s,N.z*c-N.y*s),gl_FrontFacing?1.:0.,.4,vec3(0.));
 if(t.a<(treeCard(vUv.z)>.5&&treeLeafy(vUv.z)<.5?.22+.5*fract(dot(floor(gl_FragCoord.xy),vec2(.7548777,.5698403))):.5))discard;o0=vec4(sqrt(t.rgb),1.);o1=vec4(N*.5+.5,vUv.w);}`;
  const VS_IMP = `layout(location=0) in vec2 aQ;layout(location=3) in vec4 iPos;layout(location=4) in vec2 iVar;
uniform mat4 uVP;uniform float uMeshR,uKinds;uniform int uCon;out vec3 vP;out vec3 vUv;flat out float vRow,vPine;out vec4 vL;flat out vec3 vR,vU,vF;out vec3 vS;
void main(){vec3 ctr=iPos.xyz+vec3(0.,iPos.w*.5,0.);vec3 v=uCam-ctr;float dh=distance(uCam.xz,iPos.xz);
 float fade=smoothstep(uMeshR-32.,uMeshR-16.,dh);if(fade<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
 vec3 F=normalize(v);float lh=max(length(F.xz),.05);vec3 R=vec3(F.z,0.,-F.x)/max(length(F.xz),1e-4);vec3 U=normalize(cross(F,R));
 float el=clamp(atan(F.y,lh)/.43633,0.,2.999);vRow=floor(el);vPine=((uCon>>int(iVar.x+.5))&1)==1?1.:0.;float m=fract(iVar.y*91.3)>.5?1.:-1.;float wd=WD0+WD1*fract(iVar.y*7.3);
 vP=ctr+(R*aQ.x*.36*wd+U*aQ.y*.56)*iPos.w;
 vUv=vec3((iVar.x+.5+.5*aQ.x*m*.985)/uKinds,.5+.5*aQ.y*.985,el-vRow);vR=R*m;vU=U;vF=F;
 vec2 o=iPos.xz+normalize(uSun.xz)*iPos.w*.24;vec4 bk=textureLod(uBake,wuv(o),BLOD(1.));vec3 r=bk.rgb*32.-4.;float drop=iPos.w*.24*uSun.y/length(uSun.xz),iw=inWorld(o);
 float dens=mix(.3,1.-textureLod(uBake,wuv(iPos.xz),BLOD(2.)).a,iw);
 vL=vec4(iPos.y+mix(iPos.w*.35,max(r.r,r.g)-drop,iw),iPos.y+mix(0.,r.b-drop,iw),lampAt(iPos.xz),dens);
 vS=vec3(fade,fract(iVar.y*13.7),(vP.y-iPos.y)/iPos.w);gl_Position=uVP*vec4(vP,1.);}`;
  const FS_IMP = `uniform sampler2D uImpC,uImpN;uniform float uA2C;in vec3 vP;in vec3 vUv;flat in float vRow,vPine;in vec4 vL;flat in vec3 vR,vU,vF;in vec3 vS;out vec4 o;` + TREE_LIGHT + `
void main(){vec2 a=vec2(vUv.x,(vRow+vUv.y)*.25),b=vec2(vUv.x,(vRow+1.+vUv.y)*.25);float k=smoothstep(.3,.7,vUv.z);
 vec4 c=mix(texture(uImpC,a),texture(uImpC,b),k);
 float lod=max(0.,log2(max(length(dFdx(vUv.xy)*vec2(ATLAS,512.)),length(dFdy(vUv.xy)*vec2(ATLAS,512.)))));
 float al=clamp(c.a*mix(1.35+.1*lod,1.05+.2*lod,vPine),0.,1.)*vS.x;if(al<mix(.4,.1,uA2C))discard;
 vec4 n=mix(texture(uImpN,a),texture(uImpN,b),k);vec3 q=c.rgb/c.a;q*=q;n/=c.a;vec3 m=n.xyz*2.-1.;
 vec3 N=normalize(vR*m.x+vU*m.y+vF*m.z+1e-4);q*=.86+.32*vS.y;
 vec3 col=treeLight(q,N,vP,vL,n.w,clamp(vS.z,0.,1.),.7);
 o=finish(fog(col,vP),al);}`;

  const VS_MODEL = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aCol;layout(location=3) in float aEmi;layout(location=4) in vec4 iPos;
uniform mat4 uVP,uLightVP;out vec3 vP,vN,vC;out float vE;
void main(){float s=sin(iPos.w),c=cos(iPos.w);mat2 m=mat2(c,-s,s,c);vec3 p=aPos,n=aNrm;p.xz=m*p.xz;n.xz=m*n.xz;vP=p+iPos.xyz;vN=n;vC=aCol;vE=aEmi;
#ifdef DEPTH
 gl_Position=uLightVP*vec4(vP,1.);
#else
 gl_Position=uVP*vec4(vP,1.);
#endif
}`;
  const FS_MODEL = `in vec3 vP,vN,vC;in float vE;out vec4 o;void main(){vec3 N=normalize(vN);if(!gl_FrontFacing)N=-N;
 vec3 r=bakeRel(vP.xz+normalize(uSun.xz)*2.5);float v=1.;
 float cf=cascFade(vP);if(cf>0.)v=mix(1.,cascSoft(vP+N*.09+uSun*.06),cf);if(uFp.y>.5)v*=playerSh(vP+N*.02+uSun*.02);
 float ao=.72+.28*smoothstep(-.6,.5,N.y);
 vec3 V=normalize(uCam-vP);
 vec3 c=vC*(uSunCol*max(dot(N,uSun),0.)*v+amb(N)*ao+WARM*lampAt(vP.xz)*(.45+.35*max(N.y,0.)));
 float gl=clamp(vE,0.,1.);c+=gl*(1.-min(uP.w,1.))*skyBase(reflect(-V,N))*.22;
 c+=gl*uP.w*mix(vC,vec3(1.,.72,.4),.65)*(.7+.5*texture(uNoise,vP.xz*.07+vP.y*.05).r);
 #ifdef ALPINE
 c+=vC*max(-vE,0.)*vec3(1.,.93,.82)*mix(1.,.6,min(uP.w,1.)); // negative glow = lamp light worked out beforehand (indoor halls), on at every hour
 #endif
 o=finish(fog(c,vP),1.);}`;
  const FS_DEPTH = `void main(){}`;
  // moving things that are neither chairs nor people (tram cabins, belts, ropes): one matrix each. uGy = height of the ground below
  const VS_MOVER = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aCol;layout(location=3) in float aEmi;
uniform mat4 uVP,uLightVP,uM;out vec3 vP,vN,vC;out float vE;
void main(){vec4 w=uM*vec4(aPos,1.);vP=w.xyz;vN=mat3(uM)*aNrm;vC=aCol;vE=aEmi;
#ifdef DEPTH
 gl_Position=uLightVP*w;
#else
 gl_Position=uVP*w;
#endif
}`;
  const FS_MOVER = `uniform float uGy;in vec3 vP,vN,vC;in float vE;out vec4 o;void main(){vec3 N=normalize(vN),V=normalize(uCam-vP);if(!gl_FrontFacing)N=-N;ENTER
 vec3 r=bakeRel(vP.xz)-max(vP.y-uGy,0.);float v=mix(1.,(1.-smoothstep(-1.,2.,r.r))*(1.-.9*smoothstep(-1.,2.,r.g))*(1.-.42*smoothstep(-1.,2.,r.b)),inWorld(vP.xz));
 float cf=cascFade(vP);if(cf>0.)v=mix(v,cascSoft(vP+N*.09+uSun*.06),cf);if(uFp.y>.5)v*=playerSh(vP+N*.02+uSun*.02);INDOORS(v)
 #ifdef GLASS
 float fr=.04+.96*pow(1.-abs(dot(N,V)),5.);vec3 R=reflect(-V,N);vec3 sky=mix(vec3(.78,.82,.88)*(uAmbUp+uSunCol*max(uSun.y,0.)*.8),skyBase(R),smoothstep(-.08,.10,R.y));
 vec3 c=vC*(amb(N)+uSunCol*.25*v)*.6+sky*fr+uSunCol*v*pow(max(dot(N,normalize(V+uSun)),0.),300.)*4.;o=finish(fog(c,vP),clamp(.14+fr,0.,1.));
 #else
 float ao=.72+.28*smoothstep(-.6,.5,N.y);vec3 c=vC*(uSunCol*max(dot(N,uSun),0.)*v+amb(N)*ao+WARM*lampAt(vP.xz)*(.45+.35*max(N.y,0.)));
 c+=vC*uSunCol*max(uSun.y,0.)*v*.22*(.5-.5*N.y); // light thrown up by the snow
 float gl=clamp(vE,0.,1.);c+=gl*vC*max(uP.w,.0)*1.1;
 #ifdef ROOMS
 c+=gl*vC*gRoom*1.4;
 #endif
 o=finish(fog(c,vP),1.);
 #endif
}`;
  // closed rooms: light from their own lamps, worked out per corner beforehand, and what daylight comes in at the portals
  const VS_ROOM = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aCol;layout(location=3) in float aEmi;layout(location=4) in vec3 aLit;
uniform mat4 uVP;out vec3 vP,vN,vC,vI;out float vE;void main(){vP=aPos;vN=aNrm;vC=aCol;vE=aEmi;vI=aLit;gl_Position=uVP*vec4(aPos,1.);}`;
  const FS_ROOM = `in vec3 vP,vN,vC,vI;in float vE;out vec4 o;void main(){vec3 N=normalize(vN);if(!gl_FrontFacing)N=-N;
 float day=0.;
 #ifdef HOLES
 for(int i=0;i<HOLES;i++){vec3 d=vP-vec3(uHoA[i].x,(uHoB[i].z+uHoB[i].w)*.5,uHoA[i].y);day=max(day,exp(-max(length(d)-uHoB[i].x,0.)/5.5));}
 #endif
 vec4 n=texture(uNoise,vec2(vP.x+vP.z,vP.y*1.3)*.31);vec3 c=vC*(.90+.2*n.r)*(vI+day*(uAmbUp*1.1+uSunCol*max(uSun.y,0.)*.30));
 c+=clamp(vE,0.,1.)*vC*1.7;o=finish(fog(c,vP),1.);}`;

  const VS_LINE = `layout(location=0) in vec3 aA;layout(location=1) in vec3 aB;uniform mat4 uVP;uniform vec2 uRes;uniform float uNear;out float vA;out float vX;out vec3 vP;
void main(){vec4 a=uVP*vec4(aA,1.),b=uVP*vec4(aB,1.);float e=float(gl_VertexID&1),s=float((gl_VertexID>>1)&1)*2.-1.;
 float n=uNear;if(a.w<n&&b.w<n){gl_Position=vec4(2.,2.,2.,1.);return;}
 if(a.w<n)a=mix(b,a,(b.w-n)/(b.w-a.w));else if(b.w<n)b=mix(a,b,(a.w-n)/(a.w-b.w));
 vec2 d=(b.xy/b.w-a.xy/a.w)*uRes;d=length(d)>1e-4?normalize(d):vec2(1.,0.);vec4 p=mix(a,b,e);
 float px=.045*uRes.y*uFoc/p.w;float w=max(px,1.1);vA=clamp(px/w,.3,1.);vX=s;vP=mix(aA,aB,e);
 p.xy+=vec2(-d.y,d.x)*s*(w*.5+.5)/uRes*2.*p.w;p.z-=.0002*p.w;gl_Position=p;}`;
  const FS_LINE = `in float vA;in float vX;in vec3 vP;out vec4 o;void main(){vec3 c=vec3(.045,.048,.055)*(amb(vec3(0.,1.,0.))+uSunCol*.5+WARM*lampAt(vP.xz));o=finish(fog(c,vP),vA*(1.-smoothstep(.5,1.,abs(vX))*.6)*(1.-smoothstep(500.,1500.,distance(vP,uCam))*.6));}`;
  const VS_RIB = `layout(location=0) in vec3 aPos;layout(location=1) in vec4 aS;layout(location=2) in vec3 aCol;uniform mat4 uVP;out vec3 vP,vD;out vec2 vS;
void main(){float d=distance(aPos,uCam);float w=max(1.15,d*.0042);vP=aPos+aS.xyz*aS.w*w;vP.y+=.0012*d;vD=aCol;vS=vec2(aS.w,d);gl_Position=uVP*vec4(vP,1.);}`;
  const FS_RIB = `in vec3 vP,vD;in vec2 vS;out vec4 o;void main(){float e=abs(vS.x);vec3 vC=vD;if(vC.r<-.5){vC.r=.012;e=abs(e-.92)/.56;} // double black: two lines side by side
 float a=(1.-smoothstep(.55,1.,e))*.86*smoothstep(1.5,8.,vS.y);
 vec3 c=vC/max(uP.y,.01)*mix(1.,.8,e);float dk=1.-step(.05,max(vC.r,max(vC.g,vC.b)));c=mix(c,vec3(.55),dk*smoothstep(.45,.62,e)*(1.-smoothstep(.8,1.,e)));o=finish(c,a);}`;
  const VS_GLOW = `layout(location=0) in vec2 aQ;layout(location=1) in vec3 iP;uniform mat4 uVP;uniform vec2 uRes;out vec2 vQ;out float vD;
void main(){vec4 p=uVP*vec4(iP,1.);vQ=aQ;vD=distance(iP,uCam);float r=max(2.6*uRes.y*uFoc/max(p.w,.5),7.);r=min(r,uRes.y*.22);p.xy+=aQ*r/uRes*2.*p.w;p.z-=.0006*p.w;gl_Position=p;}`;
  const FS_GLOW = `in vec2 vQ;in float vD;out vec4 o;void main(){float r=length(vQ);if(r>1.)discard;float a=.9*smoothstep(.15,.04,r)+.42*pow(1.-r,3.);a*=min(1.,uP.z*1.5)*exp(-vD*uP.x*.8);o=vec4(mix(WARM,vec3(1.,.96,.88),smoothstep(.3,.05,r))*a,1.);}`;
  const VS_FLAKE = `uniform mat4 uVP;uniform vec2 uRes;out float vA;float h1(float n){return fract(sin(n)*43758.5453);}
void main(){float i=float(gl_VertexID);vec3 r=vec3(h1(i*1.13+.7),h1(i*2.71+3.1),h1(i*3.97+9.2));float t=uQ.w,sp=1.1+.8*h1(i*5.3);
 vec3 B=vec3(44.,30.,44.);vec3 q=r*B+vec3(t*.9+sin(t*.8+i)*.5,-t*sp,t*.4+cos(t*.7+i*1.7)*.5);
 vec3 p=uCam+mod(q-uCam,B)-B*.5;vec4 c=uVP*vec4(p,1.);float d=max(c.w,.1);gl_Position=c;float s=.055*uRes.y*uFoc/d;gl_PointSize=clamp(s,2.,12.);
 vA=clamp(s/1.5,.25,1.)*smoothstep(.7,2.,d)*(1.-smoothstep(16.,22.,length(p-uCam)));}`;
  const FS_FLAKE = `in float vA;out vec4 o;void main(){float r=length(gl_PointCoord-.5)*2.;vec3 c=(uAmbUp*2.6+uSunCol*.6+WARM*lampAt(uCam.xz)*.5);o=finish(c,vA*.85*(1.-smoothstep(.3,1.,r)));}`;

  // ---------- first person: the skier's body, ski tracks, spray, streaming snow
  const VS_BODY = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aCol;layout(location=3) in float aMat;
uniform mat4 uVP,uLightVP,uM;uniform float uNear;out vec3 vP,vN,vC,vL;flat out float vM;
void main(){vec4 w=uM*vec4(aPos,1.);vP=w.xyz;mat3 m=mat3(uM);vN=m*(aNrm/vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2])));vC=aCol;vL=aPos;vM=aMat;
#ifdef DEPTH
 gl_Position=uLightVP*w;
#else
 // same depth as the world beyond its near plane; a thin slice in front of it holds what is closer than that
 vec4 c=uVP*w;float d=c.w>uNear?.02+(DFAR-.02)*(.5+.5*c.z/c.w):.02*(c.w-.06)/(uNear-.06);c.z=(2.*d-1.)*c.w;gl_Position=c;
#endif
}`;
  const FS_BODY = `in vec3 vP,vN,vC,vL;flat in float vM;out vec4 o;
vec3 topsheet(vec3 l){ // contour lines of a hill on deep green, mustard tip and tail
 float z=l.z,x=l.x;vec3 c=vec3(.012,.070,.056);float n=texture(uNoise,vec2(x*.55+.3,z*.24+.21)).r*7.+z*.8+x*2.,f=abs(fract(n)-.5),w=fwidth(n);
 c=mix(vec3(.62,.60,.50),c,smoothstep(.03,.03+w+.02,f)*.94+.06);
 float t=z+abs(x)*1.4;float aw=fwidth(t)+.0005;float tip=smoothstep(.62-aw,.62+aw,t),tail=smoothstep(.60-aw,.60+aw,-z+abs(x)*1.4);
 c=mix(c,vec3(.80,.76,.66),max(smoothstep(.585-aw,.585+aw,t),smoothstep(.575-aw,.575+aw,-z+abs(x)*1.4)));c=mix(c,vec3(.56,.24,.022),max(tip,tail));
 float c2=smoothstep(.70-aw,.70+aw,t)*(1.-smoothstep(.72-aw,.72+aw,t));return mix(c,vec3(.012,.05,.042),c2);}
void main(){vec3 N=normalize(vN),V=normalize(uCam-vP),al=vC;float dist=distance(vP,uCam),near=1.-smoothstep(1.2,4.,dist),rough=1.,sp=0.;ENTER
 vec3 q=vL*vec3(1.);vec4 a=texture(uNoise,q.zx*1.9+q.y*.7),b=texture(uNoise,q.zy*5.3+q.x*1.7);
 if(vM<.5){N=normalize(N+((a.bab-.5)*.30+(b.bab-.5)*.34*near)*vec3(1.,.8,1.));al*=.88+.24*b.r;vec2 w=fract(vec2(q.z+q.x,q.z-q.x+q.y)*260.);al*=1.-.10*near*step(.5,w.x)*step(.5,w.y)*(1.-smoothstep(.2,.5,fwidth(q.z)*260.));
  float rim=pow(1.-max(dot(N,V),0.),3.);sp=.03;al*=1.+.35*rim;rough=18.;}
 else if(vM<1.5){vec4 g=texture(uNoise,q.zx*9.+q.y*7.);N=normalize(N+((a.bab-.5)*.22+(g.bab-.5)*.34*near));al*=.80+.36*a.r*.6+.18*g.r;sp=.10;rough=26.;}
 else if(vM<2.5){sp=.30;rough=70.;al*=.95+.1*a.r;}
 else if(vM<3.5){al=topsheet(vL);sp=.34;rough=140.;}
 else{sp=.55;rough=60.;}
 float v=1.;{vec2 p=vP.xz+normalize(uSun.xz)*.4;vec3 r=bakeRel(p)-max(vP.y-uFp.z,0.);v=(1.-smoothstep(-.4,.6,r.r))*(1.-.9*smoothstep(-.4,.6,r.g))*(1.-.42*smoothstep(-.4,1.2,r.b));if(inWorld(p)<.5)v=1.;
  float cf=cascFade(vP);if(cf>0.)v=mix(v,cascSoft(vP+N*.09+uSun*.10),cf);}
 v*=playerSh(vP+N*.010+uSun*.008);INDOORS(v)
 float nl=dot(N,uSun),wrap=vM<1.5?.18:0.;nl=max((nl+wrap)/(1.+wrap),0.);
 float ao=.70+.30*smoothstep(-.7,.5,N.y);vec3 H=normalize(V+uSun);float lp=lampAt(vP.xz);
 // light bounced up from the snow
 vec3 bounce=(uSunCol*max(uSun.y,.0)*v*.34+WARM*lp*.20)*(.5-.5*N.y);
 vec3 c=al*(uSunCol*nl*v+amb(N)*ao*1.08+bounce+WARM*lp*(.42+.45*max(dot(N,normalize(vec3(.35,.9,.25))),0.)));
 float fr=.05+.95*pow(1.-max(dot(N,V),0.),5.);
 c+=sp*(uSunCol*v*pow(max(dot(N,H),0.),rough)*(rough*.045)*step(0.,nl)+(vM>1.5?1.:.35)*fr*skyBase(reflect(-V,N))*.8+WARM*lp*pow(max(dot(N,normalize(V+vec3(.25,.95,.15))),0.),rough)*.9);
 if(vM>3.5)c+=al*skyBase(reflect(-V,N))*.45;
 o=finish(fog(c,vP),1.);}`;
  // one instance per piece of track: the two edges at its start and its end, then kind, depth, scrape, half width
  const TRK_IN = `layout(location=0) in vec3 aL0;layout(location=1) in vec3 aR0;layout(location=2) in vec3 aL1;layout(location=3) in vec3 aR1;layout(location=4) in vec4 aK;`;
  // a ring of pieces that fades out towards its oldest: first instance drawn, newest slot, size (0 = no fading)
  const RING = `uniform vec3 uRing;float ringAge(){if(uRing.z<1.)return 1.;float a=mod(uRing.y-uRing.x-float(gl_InstanceID)-1.+2.*uRing.z,uRing.z)/uRing.z;return 1.-smoothstep(.7,.97,a);}`;
  const VS_TRK = TRK_IN + RING + `uniform vec4 uTrkR;out vec2 vS;flat out vec4 vK;out vec2 vW;out float vH;void main(){float s=float(gl_VertexID&1),e=float(gl_VertexID>>1);vec3 l=mix(aL0,aL1,e),r=mix(aR0,aR1,e),c=(l+r)*.5,h=(r-l)*.5;float w=length(h.xz);
 vec3 p=c+h*(s*2.-1.)*(1.+(aK.x<.5?.045:.03)/max(w,.005));vS=vec2((s*2.-1.)*(w+(aK.x<.5?.045:.03)),e);vK=vec4(aK.xyz,w);vK.y*=ringAge();vH=w;vW=p.xz;gl_Position=vec4((p.xz-uTrkR.xy)/uTrkR.z,0.,1.);}`;
  const FS_TRK = `in vec2 vS;flat in vec4 vK;in vec2 vW;in float vH;uniform sampler2D uNoise;out vec4 o;void main(){float x=abs(vS.x),w=vH,n=texture(uNoise,vW*1.7).r;
 if(vK.x<.5){float streak=texture(uNoise,vec2(vS.x*2.3,vW.x*.05+vW.y*.05)).g;float in1=1.-smoothstep(w-.012,w+.010,x);float berm=exp(-pow((x-w-.018)/.013,2.))*(.35+.9*n);
  o=vec4(in1*vK.y*mix(1.,.45+1.1*streak,vK.z),berm*vK.y*mix(.55,1.,vK.z),in1*vK.z,1.);}
 else{float v=vS.y;float hw=w*(.80+.22*smoothstep(.30,.62,v)-.55*pow(max(v-.72,0.)/.28,2.)-.35*pow(max(.14-v,0.)/.14,2.));float e=1.-smoothstep(hw-.010,hw+.006,x);e*=smoothstep(0.,.03,v)*smoothstep(1.,.97,v);
  float arch=1.-.55*smoothstep(.36,.42,v)*smoothstep(.56,.50,v);float lug=.82+.18*step(.45,fract(v*9.));float berm=exp(-pow((x-hw-.016)/.012,2.))*(.4+.8*n)*smoothstep(-.02,.1,v)*smoothstep(1.02,.9,v);o=vec4(e*vK.y*arch*lug,berm*vK.y*.8,e*.55,1.);}}`;
  const VS_STRIP = TRK_IN + RING + `uniform mat4 uVP;uniform vec2 uRes;out float vX;out float vA;out vec3 vP;void main(){float s=float(gl_VertexID&1)*2.-1.,e=float(gl_VertexID>>1);vec3 l=mix(aL0,aL1,e),r=mix(aR0,aR1,e),c=(l+r)*.5,h=(r-l)*.5;
 float d=distance(c,uCam),w=max(length(h),.004),m=.75*d/(uRes.y*uFoc),W=max(w+.02,m);vP=c+h/w*s*W;vX=s;vA=min(1.,(w+.02)/W)*(aK.x<.5?1.:.7)*(uFp.x>.5?smoothstep(14.5,19.,d):mix(.35,1.,smoothstep(5.,24.,d)))*(1.-smoothstep(260.,600.,d))*mix(.24,.17,aK.z)*ringAge();if(vA<=0.){gl_Position=vec4(2.,2.,2.,1.);return;}
 vP.y+=.03+.0042*d;gl_Position=uVP*vec4(vP,1.);}`;
  const FS_STRIP = `in float vX;in float vA;in vec3 vP;out vec4 o;void main(){float a=vA*(1.-smoothstep(.55,1.,abs(vX)));o=vec4(mix(vec3(1.),vec3(.0,.18,.45),a),1.);}`;
  const VS_SPRAY = `layout(location=0) in vec2 aQ;layout(location=1) in vec4 iP;layout(location=2) in vec3 iK;uniform mat4 uVP;uniform vec2 uRes;uniform vec3 uR,uU;out vec2 vQ;out vec3 vK;out vec3 vP;
void main(){float d=distance(iP.xyz,uCam);float r=max(iP.w,.8*d/(uRes.y*uFoc));vK=vec3(iK.x*min(1.,iP.w*iP.w/(r*r)*1.5)*smoothstep(.35,1.5+iP.w,d),iK.yz);vQ=aQ;vP=iP.xyz+(uR*aQ.x+uU*aQ.y)*r;gl_Position=uVP*vec4(vP,1.);}`;
  const FS_SPRAY = `in vec2 vQ;in vec3 vK;in vec3 vP;out vec4 o;void main(){float r=length(vQ);if(r>1.)discard;float n=texture(uNoise,vQ*.11+vK.z).r;float soft=pow(1.-r,1.4)*smoothstep(.18,.75,n+.45*(1.-r)),hard=1.-smoothstep(.35,1.,r);float a=vK.x*mix(hard,soft,vK.y);
 vec3 V=normalize(vP-uCam);float s=max(dot(V,uSun),0.);float v=playerSh(vP);vec3 r3=bakeRel(vP.xz);v*=1.-smoothstep(-.4,1.4,max(r3.r,r3.g)-max(vP.y-uFp.z,0.));vec3 c=vec3(.9,.93,.97)*(uSunCol*v*(.42+.55*pow(s,4.))+amb(vec3(0.,.6,0.))*1.05+WARM*lampAt(vP.xz)*.95);o=finish(fog(c,vP),a);}`;
  const VS_STREAM = `uniform mat4 uVP;uniform vec2 uRes;uniform vec3 uVel;out float vA;out float vX;out vec3 vP;float h1(float n){return fract(sin(n)*43758.5453);}
void main(){float i=float(gl_InstanceID),s=float(gl_VertexID&1)*2.-1.,e=float(gl_VertexID>>1)-.5;vec3 r=vec3(h1(i*1.31+.3),h1(i*2.17+4.1),h1(i*3.71+7.7));vec3 B=vec3(18.,6.,18.);float t=uQ.w;
 vec3 p=uCam+mod(r*B+vec3(t*.8+sin(t*1.3+i)*.2,-t*.35+sin(t*.9+i*2.)*.15,t*.5)-uCam,B)-B*.5;vec3 q=p-uCam;float d=length(q);p+=uVel*e*.015;vec4 c=uVP*vec4(p,1.);vP=p;vX=s;
 vec4 f=uVP*vec4(p+uVel*.05,1.);vec2 dr=f.w>.1&&c.w>.1?(f.xy/f.w-c.xy/c.w)*uRes:vec2(0.,1.);dr=length(dr)>1e-3?normalize(dr):vec2(0.,1.);float px=.0045*uRes.y*uFoc/max(c.w,.1),w=max(px,.8);c.xy+=vec2(-dr.y,dr.x)*s*w/uRes*2.*c.w;
 vA=min(1.,px/w+.15)*smoothstep(.8,2.2,d)*(1.-smoothstep(6.5,8.8,d))*smoothstep(6.,17.,uFp.w)*.42*(1.-smoothstep(-.2,1.6,q.y));gl_Position=vA>.01&&c.w>.1?c:vec4(2.,2.,2.,1.);}`;
  const FS_STREAM = `in float vA;in float vX;in vec3 vP;out vec4 o;void main(){vec3 c=uAmbUp*2.4+uSunCol*.55+WARM*lampAt(uCam.xz)*.6;o=finish(c,vA*(1.-smoothstep(.3,1.,abs(vX))));}`;

  // ---------- the crowd: skinned people, one row of a float texture each: bones (3 x 4, three texels a bone), palette, then
  // ground point + opacity | middle of the body + enlargement | seed, pattern, height, detail
  const CROWD_IN = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec4 aSkin;
uniform highp sampler2D uBones;uniform int uRow;uniform mat4 uVP,uLightVP;
vec4 bt(int i){return texelFetch(uBones,ivec2(i,uRow+gl_InstanceID),0);}
void skin(out vec4 a,out vec4 b,out vec4 c){int i=int(aSkin.x+.5)*3,j=int(aSkin.y+.5)*3;float w=clamp(aSkin.z,0.,1.);a=bt(i);b=bt(i+1);c=bt(i+2);if(w<.999){a=mix(bt(j),a,w);b=mix(bt(j+1),b,w);c=mix(bt(j+2),c,w);}}
`;
  const VS_CROWDD = CROWD_IN + `void main(){vec4 a,b,c,p=vec4(aPos,1.);skin(a,b,c);gl_Position=uLightVP*vec4(dot(a,p),dot(b,p),dot(c,p),1.);}`;
  const VS_CROWD = CROWD_IN + `uniform float uMat[NSLOT];out vec3 vP,vN,vL;out vec4 vC,vS;flat out vec4 vI;flat out float vM,vG;
void main(){vec4 a,b,c,p=vec4(aPos,1.);skin(a,b,c);vec4 g=bt(META),m=bt(META+1);vI=vec4(g.w,bt(META+2).xyz);vG=g.y;
 vec3 w=vec3(dot(a,p),dot(b,p),dot(c,p)),l2=a.xyz*a.xyz+b.xyz*b.xyz+c.xyz*c.xyz,n=aNrm/max(l2,vec3(1e-6));vN=vec3(dot(a.xyz,n),dot(b.xyz,n),dot(c.xyz,n))+vec3(0.,1e-5,0.);
 w=m.xyz+(w-m.xyz)*m.w;vP=w;vL=aPos;int s=int(aSkin.w+.004);vC=bt(NBONE*3+s);vC.rgb*=1.-clamp(aSkin.w-float(s),0.,.5);vM=uMat[s];
 // sun and sky as they reach the snow under the feet, lifted to this height
 vec2 q=g.xz+normalize(uSun.xz)*.4;float h=max(w.y-g.y,0.),in1=inWorld(q);vec4 k=textureLod(uBake,wuv(q),0.);vec3 r=k.rgb*32.-4.-h;
 vS=vec4(mix(1.,1.-smoothstep(-.4,.6,r.r),in1),mix(1.,(1.-.9*smoothstep(-.4,.6,r.g))*(1.-.42*smoothstep(-.4,1.2,r.b)),in1),lampAt(g.xz),mix(1.,k.a,.75*in1));
 gl_Position=uVP*vec4(w,1.);
 float d=distance(w,uCam),e=max(d-60.,0.)*.004;if(e>0.){vec4 f=uVP*vec4(w+(uCam-w)/d*e,1.);gl_Position.z=f.z/f.w*gl_Position.w;} // coarse far snow must not swallow the legs
}`;
  const FS_CROWD = `uniform float uA2C;in vec3 vP,vN,vL;in vec4 vC,vS;flat in vec4 vI;flat in float vM,vG;out vec4 o;
void main(){vec3 N=normalize(vN),V=uCam-vP,al=max(vC.rgb,vec3(0.));float dist=length(V);V/=dist;if(!gl_FrontFacing)N=-N;ENTER
 float fade=vI.x*smoothstep(.20,.42,dist);if(fade<.999&&(uA2C<.5||fade<.02||dist<1.)&&fade<=hash(gl_FragCoord.xy+vI.y*31.))discard;
 float near=1.-smoothstep(2.5,11.,dist),sp=.0,rough=1.,wrap=0.,refl=0.;bool cloth=vM<.5;
 vec4 a=vec4(.5),b=vec4(.5);if(near>0.){a=texture(uNoise,vL.xy*1.3+vL.z*.9+vI.y*7.);b=texture(uNoise,vL.zy*4.1+vL.x*2.3+vI.y*3.);}
 if(cloth){ // soft shells and padding: folds, a little fuzz of light at the rim
  N=normalize(N+((a.bab-.5)*.42+(b.bab-.5)*.30)*near*vec3(1.,.6,1.));al*=1.+(.30*(b.r-.5)+.16*(a.r-.5))*near;float rim=pow(1.-max(dot(N,V),0.),3.);al*=1.+.45*rim;al+=.012*rim;wrap=.24;sp=.03;rough=16.;}
 else if(vM<1.5){wrap=.32;sp=.04;rough=20.;}                         // skin and hair
 else if(vM<2.5){sp=.16+.4*clamp(vC.a,0.,1.);rough=80.;refl=1.;al*=.96+.08*a.r;}          // helmets, boots, skis
 else if(vM<3.5){sp=.9;rough=220.;refl=1.;}                          // goggles
 else{sp=.55;rough=60.;refl=1.;}
 float far=vS.y,cf=cascFade(vP);if(cf>0.)far=mix(far,dist<45.?cascSoft(vP+N*.09+uSun*.10):cascTap(vP+N*.09+uSun*.10),cf);
 float v=vS.x*far;if(uFp.y>.5&&dist<6.)v*=playerSh(vP+N*.02+uSun*.02);INDOORS(v)
 float nl=dot(N,uSun);nl=max((nl+wrap)/(1.+wrap),0.);float h=vP.y-vG;
 float ao=(.68+.32*smoothstep(-.7,.5,N.y))*vS.w*(.72+.28*smoothstep(0.,.55,h));vec3 H=normalize(V+uSun);
 vec3 bounce=(uSunCol*max(uSun.y,0.)*v*.34+WARM*vS.z*.20)*(.5-.5*N.y);
 vec3 c=al*(uSunCol*nl*v+amb(N)*ao*1.08+bounce+WARM*vS.z*(.42+.45*max(dot(N,normalize(vec3(.35,.9,.25))),0.)));
 float fr=.05+.95*pow(1.-max(dot(N,V),0.),5.);
 c+=sp*(uSunCol*v*pow(max(dot(N,H),0.),rough)*(rough*.045)*step(0.,nl)+(refl>.5?1.:.35)*fr*skyBase(reflect(-V,N))*.8+WARM*vS.z*pow(max(dot(N,normalize(V+vec3(.25,.95,.15))),0.),rough)*.9);
 if(vM>2.5&&vM<3.5){vec3 r=reflect(-V,N);vec3 e=mix(vec3(.80,.84,.90)*(amb(vec3(0.,1.,0.))+uSunCol*max(uSun.y,0.)*v),skyBase(r),smoothstep(-.10,.12,r.y)); // the lens shows snow below, sky above
  c+=e*mix(al*2.2+.10,vec3(1.),fr)*.55;}
 o=finish(fog(c,vP),fade);}`;
  // darkening of the snow under people: kind 0 where they touch it, kind 1 their shadow beyond the near shadow map
  const VS_BLOB = `layout(location=0) in vec2 aQ;layout(location=1) in vec4 aA;layout(location=2) in vec4 aB;layout(location=3) in vec4 aC;uniform mat4 uVP;out vec2 vQ;out vec3 vP;flat out vec3 vN;flat out vec4 vK;flat out vec2 vA;
void main(){vec2 d=aB.xy*aQ.x+aB.zw*aQ.y;vP=aA.xyz+vec3(d.x,dot(aC.xy,d),d.y);vQ=aQ;vN=normalize(vec3(-aC.x,1.,-aC.y));vec4 k=textureLod(uBake,wuv(aA.xz),0.);vec3 r=k.rgb*32.-4.;float in1=inWorld(aA.xz);
 float v=mix(1.,(1.-smoothstep(-.3,.4,r.r))*(1.-.9*smoothstep(-.3,.5,r.g))*(1.-.42*smoothstep(-.3,.9,r.b)),in1);vK=vec4(aC.z,aA.w*(aC.z>.5?v*(1.-cascFade(aA.xyz)):1.),v,mix(1.,k.a,in1));vA=vec2(lampAt(aA.xz),0.);
 float e=distance(vP,uCam);vec3 q=vP+vec3(0.,.015,0.)+(uCam-vP)/e*(.02+.006*e);vec4 f=uVP*vec4(q,1.);gl_Position=uVP*vec4(vP,1.);if(gl_Position.w>.25&&f.w>.25)gl_Position.z=f.z/f.w*gl_Position.w;}`;
  const FS_BLOB = `in vec2 vQ;in vec3 vP;flat in vec3 vN;flat in vec4 vK;flat in vec2 vA;out vec4 o;
void main(){float a;if(vK.x<.5){float r=dot(vQ,vQ);a=max(1.-r,0.);a*=a;}else{float u=vQ.x*.5+.5,w=mix(.62,.88,smoothstep(0.,.45,u))*mix(1.,.55,smoothstep(.72,.95,u));a=(1.-smoothstep(w*.55,w,abs(vQ.y)))*smoothstep(0.,.06,u)*(1.-smoothstep(.86,1.,u));}
 a*=vK.y;if(a<.004)discard;float nl=max(dot(vN,uSun),0.);vec3 al=vec3(.85,.88,.91),s=uSunCol*nl*vK.z,m=amb(vN)*vK.w,l=WARM*vA.x;
 vec3 c0=al*(s+m+l),c1=vK.x<.5?al*(s*(1.-a*.55)+m*(1.-a)+l*(1.-a*.7)):al*(s*(1.-a)+m*(1.-.12*a)+l);
 vec3 x=finish(fog(c0,vP),1.).rgb,y=finish(fog(c1,vP),1.).rgb;o=vec4(min(y/max(x,vec3(.004)),vec3(1.)),1.);}`;
  // chairs with people on them have a safety bar that moves: aBar 1 marks the vertices of the bar
  const VS_BAR = `layout(location=0) in vec3 aPos;layout(location=1) in vec3 aNrm;layout(location=2) in vec3 aCol;layout(location=3) in float aBar;layout(location=4) in vec4 iPos;layout(location=5) in float iBar;
uniform mat4 uVP,uLightVP;uniform vec4 uHinge;out vec3 vP,vN,vC;out float vE;
void main(){vec3 p=aPos,n=aNrm;if(aBar>.5){float q=-uHinge.w*(1.-smoothstep(0.,1.,iBar)),c=cos(q),s=sin(q);p.yz=vec2(c*p.y-s*p.z,s*p.y+c*p.z);n.yz=vec2(c*n.y-s*n.z,s*n.y+c*n.z);p+=uHinge.xyz;}
 float s=sin(iPos.w),c=cos(iPos.w);mat2 m=mat2(c,-s,s,c);p.xz=m*p.xz;n.xz=m*n.xz;vP=p+iPos.xyz;vN=n;vC=aCol;vE=0.;
#ifdef DEPTH
 gl_Position=uLightVP*vec4(vP,1.);
#else
 gl_Position=uVP*vec4(vP,1.);
#endif
}`;

  // ================================================================= CPU-side preparation (independent of the GL context)
  function noiseField(N, seed, base, oct, gain) {
    const out = new Float32Array(N * N), R = rngOf(seed); let amp = 1, tot = 0;
    for (let o = 0, P = base; o < oct; o++, P *= 2, amp *= gain) {
      const L = new Float32Array(P * P); for (let i = 0; i < L.length; i++) L[i] = R();
      tot += amp; const st = P / N;
      for (let y = 0; y < N; y++) {
        const fy = y * st, y0 = fy | 0, ty = fy - y0, sy = ty * ty * (3 - 2 * ty), r0 = (y0 % P) * P, r1 = ((y0 + 1) % P) * P;
        for (let x = 0; x < N; x++) {
          const fx = x * st, x0 = fx | 0, tx = fx - x0, sx = tx * tx * (3 - 2 * tx), x1 = (x0 + 1) % P;
          const a = L[r0 + x0], b = L[r0 + x1], c = L[r1 + x0], d = L[r1 + x1];
          out[y * N + x] += amp * (a + (b - a) * sx + (c - a + (a - b - c + d) * sx) * sy);
        }
      }
    }
    let lo = 1e9, hi = -1e9; for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
    for (let i = 0; i < out.length; i++) out[i] = (out[i] - lo) / (hi - lo);
    return out;
  }
  function boxBlur(src, r) { // two running passes over a coarse map, clamped edges
    const w = QW, h = QH, tmp = new Float32Array(w * h), out = new Float32Array(w * h), k = 1 / (2 * r + 1);
    for (let z = 0; z < h; z++) { const o = z * w; let s = src[o] * r; for (let i = 0; i <= r; i++) s += src[o + i];
      for (let x = 0; x < w; x++) { tmp[o + x] = s * k; s += src[o + (x + r + 1 < w ? x + r + 1 : w - 1)] - src[o + (x - r > 0 ? x - r : 0)]; } }
    const col = new Float32Array(w); for (let x = 0; x < w; x++) col[x] = tmp[x] * r;
    for (let i = 0; i <= r; i++) for (let x = 0; x < w; x++) col[x] += tmp[i * w + x];
    for (let z = 0; z < h; z++) { const a = (z + r + 1 < h ? z + r + 1 : h - 1) * w, b = (z - r > 0 ? z - r : 0) * w, o = z * w;
      for (let x = 0; x < w; x++) { out[o + x] = col[x] * k; col[x] += tmp[a + x] - tmp[b + x]; } }
    return out;
  }

  // The large per-metre maps are made in strips of rows straight into the texture upload, and made again if the context is lost,
  // so that no copy of them stays in memory.
  function normalRows(H, z0, z1, nr) { // x and z of the unit normal
    let i = 0;
    for (let z = z0; z < z1; z++) {
      const u = (z ? z - 1 : 0) * W, d = (z < H_ - 1 ? z + 1 : z) * W, m = z * W;
      for (let x = 0; x < W; x++) {
        const l = x ? x - 1 : 0, r = x < W - 1 ? x + 1 : x;
        const gx = (H[u + r] - H[u + l] + 2 * (H[m + r] - H[m + l]) + H[d + r] - H[d + l]) * 0.125, gz = (H[d + l] - H[u + l] + 2 * (H[d + x] - H[u + x]) + H[d + r] - H[u + r]) * 0.125;
        const k = -1 / Math.sqrt(1 + gx * gx + gz * gz); nr[i++] = gx * k; nr[i++] = gz * k;
      }
    }
  }
  // class weights as r forest, g asphalt, b ice, a groomed, each softened over 3 x 3 m; open water is g and b together
  const CHAN = [0, 1, 2, 2, 4, 8, 6, 3]; // bare rock = r and g together
  function surfaceCodes(world, cls) {
    const c = cls.map((v) => CHAN[v] || 0);
    for (const s of world.streams || []) if (s.kind !== 'river') for (let i = 1; i < s.pts.length; i++) { // brooks, frozen over
      const [ax, az] = s.pts[i - 1], [bx, bz] = s.pts[i], n = Math.ceil(Math.hypot(bx - ax, bz - az));
      for (let j = 0; j <= n; j++) { const x = Math.round(lerp(ax, bx, j / n)), z = Math.round(lerp(az, bz, j / n)); if (x > 0 && z > 0 && x < W - 1 && z < H_ - 1) for (const q of [0, 1]) { const k = z * W + x + q; if (!(c[k] & 2)) c[k] = 4; } }
    }
    return c;
  }
  function splatRows(c, z0, z1, sp) {
    let i = 0;
    for (let z = z0; z < z1; z++) { const u = (z ? z - 1 : 0) * W, m = z * W, d = (z < H_ - 1 ? z + 1 : z) * W;
      for (let x = 0; x < W; x++, i += 4) { const l = x ? x - 1 : 0, r = x < W - 1 ? x + 1 : x, e = c[m + x], a0 = c[u + l], a1 = c[u + x], a2 = c[u + r], b0 = c[m + l], b2 = c[m + r], d0 = c[d + l], d1 = c[d + x], d2 = c[d + r];
        if (a0 === e && a1 === e && a2 === e && b0 === e && b2 === e && d0 === e && d1 === e && d2 === e) { sp[i] = e & 1 ? 255 : 0; sp[i + 1] = e & 2 ? 255 : 0; sp[i + 2] = e & 4 ? 255 : 0; sp[i + 3] = e & 8 ? 255 : 0; continue; }
        for (let k = 0; k < 4; k++) sp[i + k] = (255 * (((a0 >> k) & 1) + 2 * ((a1 >> k) & 1) + ((a2 >> k) & 1) + 2 * ((b0 >> k) & 1) + 4 * ((e >> k) & 1) + 2 * ((b2 >> k) & 1) + ((d0 >> k) & 1) + 2 * ((d1 >> k) & 1) + ((d2 >> k) & 1))) >> 4; } }
  }
  // groomer coordinate: distance to the nearest run centreline, so corduroy lies along each run
  function* groomMap(world) {
    const N = QW * QH, gd = new Float32Array(N).fill(60), R = 46, c0 = (Q - 1) / 2, cell = (v) => (v - c0) / Q;
    const sweep = (list, fillOnly) => { const best = fillOnly ? gd.slice() : gd; for (const t of list || []) for (let i = 1; i < t.pts.length; i++) {
      const [ax, az] = t.pts[i - 1], [bx, bz] = t.pts[i], dx = bx - ax, dz = bz - az, q = 1 / (dx * dx + dz * dz || 1);
      const x0 = clamp(Math.floor(cell(Math.min(ax, bx) - R)), 0, QW - 1), x1 = clamp(Math.ceil(cell(Math.max(ax, bx) + R)), 0, QW - 1), z0 = clamp(Math.floor(cell(Math.min(az, bz) - R)), 0, QH - 1), z1 = clamp(Math.ceil(cell(Math.max(az, bz) + R)), 0, QH - 1);
      for (let j = z0; j <= z1; j++) { const z = j * Q + c0; for (let o = x0; o <= x1; o++) { const k = j * QW + o; if (fillOnly && gd[k] !== 60) continue; const x = o * Q + c0, s = clamp(((x - ax) * dx + (z - az) * dz) * q, 0, 1), ex = x - ax - dx * s, ez = z - az - dz * s, e2 = ex * ex + ez * ez, b = best[k]; if (e2 < b * b) { const e = Math.sqrt(e2); if (e < Math.abs(b)) best[k] = (x - ax) * dz - (z - az) * dx < 0 ? -e : e; } } }
    } return best; };
    yield; sweep(world.trails); yield; const g2 = sweep(world.lifts, true), gr = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) { const x = i % QW; let ok = 0; if (x && x < QW - 1 && i >= QW && i < N - QW && g2[i] !== 60) { const c = g2[i], a = (g2[i + 1] - c) / Q, b = (c - g2[i - 1]) / Q, e = (g2[i + QW] - c) / Q, f = (c - g2[i - QW]) / Q, m = Math.hypot(a, e); if (Math.abs(a - b) < 0.06 && Math.abs(e - f) < 0.06 && Math.abs(m - 1) < 0.05) ok = 1; } gr[i * 2] = g2[i]; gr[i * 2 + 1] = ok; }
    return gr;
  }

  function* prepare(world, engine, models) {
    const D = { kinds: 0 }, N = QW * QH, T = engine.trees, isCon = NV.trees.conifer, kindOf = NV.trees.kindOf, c0 = (Q - 1) / 2;
    // heights on the coarse grid; its cells lie centred on 2 x 2 height samples
    let H = engine.heights; if (Q === 2) { const F = H; H = new Float32Array(N); for (let z = 0, i = 0; z < QH; z++) for (let x = 0, p = z * 2 * W; x < QW; x++, i++, p += 2) H[i] = (F[p] + F[p + 1] + F[p + W] + F[p + W + 1]) * 0.25; }
    D.H = H; const evergreen = (t) => isCon(kindOf(t, 0.5));
    // occluder heights above ground: conifers + buildings, bare trees; and canopy density
    const occC = (D.occC = new Float32Array(N)), occD = (D.occD = new Float32Array(N)), dens = new Float32Array(N);
    for (let i = 0; i < T.length; i += 5) {
      const x = (T[i] - c0) / Q, z = (T[i + 2] - c0) / Q, h = T[i + 3], con = evergreen(T[i + 4]), r = (h * (con ? 0.17 : 0.18)) / Q, a = con ? occC : occD, q = Math.ceil(r);
      const cx = Math.round(x), cz = Math.round(z);
      for (let j = Math.max(0, cz - q); j <= Math.min(QH - 1, cz + q); j++) for (let k = Math.max(0, cx - q); k <= Math.min(QW - 1, cx + q); k++) {
        const e = Math.sqrt((k - x) * (k - x) + (j - z) * (j - z)) / r; if (e > 1.1) continue;
        const y = con ? h * (1 - 0.8 * e) : h * (1 - 0.45 * e * e), m = j * QW + k; if (y > a[m]) a[m] = y; dens[m] = Math.max(dens[m], con ? 1 : 0.5);
      }
    }
    yield;
    const M = models.mesh;
    if (M && M.idx && M.idx.length) for (let t = 0; t < M.idx.length; t += 3) {
      const a = M.idx[t] * 3, b = M.idx[t + 1] * 3, c = M.idx[t + 2] * 3, P = M.pos, ax = (P[a] - c0) / Q, az = (P[a + 2] - c0) / Q, bx = (P[b] - c0) / Q, bz = (P[b + 2] - c0) / Q, cx = (P[c] - c0) / Q, cz = (P[c + 2] - c0) / Q;
      const ar = (bx - ax) * (cz - az) - (bz - az) * (cx - ax); if (Math.abs(ar) * Q * Q < 6) continue; // roofs and decks only
      for (let z = Math.max(0, Math.ceil(Math.min(az, bz, cz))); z <= Math.min(QH - 1, Math.max(az, bz, cz)); z++) for (let x = Math.max(0, Math.ceil(Math.min(ax, bx, cx))); x <= Math.min(QW - 1, Math.max(ax, bx, cx)); x++) {
        const u = ((x - ax) * (cz - az) - (z - az) * (cx - ax)) / ar, v = ((bx - ax) * (z - az) - (bz - az) * (x - ax)) / ar; if (u < 0 || v < 0 || u + v > 1) continue;
        const y = P[a + 1] + (P[b + 1] - P[a + 1]) * u + (P[c + 1] - P[a + 1]) * v - H[z * QW + x], m = z * QW + x; if (y > occC[m] && y < 30) occC[m] = y;
      }
    }
    yield; const [r0, r1, r2, r3] = Q === 1 ? [2, 3, 9, 9] : [1, 1, 4, 5], db = boxBlur(boxBlur(dens, r0), r1); yield; const hb = boxBlur(boxBlur(H, r2), r3); yield; const ao = (D.ao = new Uint8Array(N));
    for (let i = 0; i < N; i++) ao[i] = 255 * clamp(1 - 0.62 * db[i] - clamp((hb[i] - H[i]) * 0.09, -0.05, 0.22), 0.25, 1);

    // land outside the surveyed map: real mountains when the site has them (horizon.js), otherwise low wooded hills made up here
    let hz = null; try { hz = !NV.buildHorizon ? null : NV.buildHorizon.steps ? yield* NV.buildHorizon.steps(world, engine) : NV.buildHorizon(world, engine); } catch (e) { console.warn('horizon', e); }
    D.horizon = hz && hz.idx && hz.idx.length ? hz : null; yield;
    const nf = noiseField(256, 91, 4, 5, 0.5), nAt = (x, z) => { x = ((x % 256) + 256) % 256; z = ((z % 256) + 256) % 256; const xi = x | 0, zi = z | 0, fx = x - xi, fz = z - zi, a = nf[zi * 256 + xi], b = nf[zi * 256 + ((xi + 1) & 255)], c = nf[((zi + 1) & 255) * 256 + xi], d = nf[((zi + 1) & 255) * 256 + ((xi + 1) & 255)]; return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz; };
    const outD = (x, z) => Math.hypot(Math.max(0, -x, x - W), Math.max(0, -z, z - H_)), low = (world.minElev ?? 50) + 12;
    const woods = (x, z) => nAt(x / 9 + 40, z / 9 + 90) + 0.10;
    const outerH = (x, z) => { const d = outD(x, z), e = engine.heightAt(x, z), hill = low + 58 * Math.pow(nAt(x / 34 + 11, z / 34 + 57), 1.6) + smooth(900, 2800, d) * 55 * nAt(x / 40, z / 40); return lerp(e, hill, smooth(0, 700, d)); };
    if (!D.horizon) D.ring = (() => {
      const E = [], n = 80; for (let i = 0; i < n; i++) E.push([i / n, 0]); for (let i = 0; i < n; i++) E.push([1, i / n]); for (let i = n; i > 0; i--) E.push([i / n, 1]); for (let i = n; i > 0; i--) E.push([0, i / n]);
      const rad = [-8, 0, 25, 60, 110, 180, 260, 330, 380, 430, 520, 650, 820, 1050, 1350, 1750, 2250, 2900], w = E.length, v = [], idx = [];
      const hAt = (x, z) => { const d = outD(x, z), f = smooth(0.46, 0.58, woods(x, z)) ; return outerH(x, z) + smooth(330, 440, d) * f * (9 + 7 * nAt(x / 2.3, z / 2.3)); };
      for (const r of rad) for (const [ex, ez] of E) { const x = W / 2 + (ex - 0.5) * W * (1 + (2 * r) / W), z = H_ / 2 + (ez - 0.5) * H_ * (1 + (2 * r) / H_), y = r < 0 ? engine.heightAt(x, z) - 3 : r === 0 ? engine.heightAt(x, z) - 0.25 : hAt(x, z), e = 12, N = norm([hAt(x - e, z) - hAt(x + e, z), 2 * e, hAt(x, z - e) - hAt(x, z + e)]);
        v.push(x, y, z, N[0], N[1], N[2], r < 380 ? 0.45 * smooth(0.46, 0.56, woods(x, z)) + smooth(300, 380, r) * 0.6 * smooth(0.46, 0.56, woods(x, z)) : smooth(0.42, 0.56, woods(x, z))); }
      for (let j = 0; j < rad.length - 1; j++) for (let i = 0; i < w; i++) { const a = j * w + i, b = j * w + (i + 1) % w; idx.push(a, b, a + w, b, b + w, a + w); }
      return { v: new Float32Array(v), idx: new Uint32Array(idx) };
    })();
    // tree instances (x,y,z,height,kind,random) sorted into cells
    const X = D.horizon && D.horizon.trees, rnd = rngOf(5), CELL = Q === 1 ? 70 : 90, C0 = -420, CX = Math.ceil((W + 840) / CELL), CZ = Math.ceil((H_ + 840) / CELL);
    const used = [], ALP = engine.cls.includes(7); let rec = new Float32Array(T.length / 5 * 6 + (X ? X.length / 5 * 6 : 40000)), at = [], nr = 0;
    const add = (x, y, z, h, type) => { const r = rnd(), k = kindOf(type, rnd(), ALP ? 0.3 * smooth(2700, 3400, y) : Q > 1 ? 0.7 * smooth(590, 715, y) : 0); if (k >= D.kinds) D.kinds = k + 1; used[k] = 1; at.push(clamp(((z - C0) / CELL) | 0, 0, CZ - 1) * CX + clamp(((x - C0) / CELL) | 0, 0, CX - 1)); if (nr + 6 > rec.length) { const b = new Float32Array(rec.length * 2); b.set(rec); rec = b; } rec[nr++] = x; rec[nr++] = y; rec[nr++] = z; rec[nr++] = h; rec[nr++] = k; rec[nr++] = r; };
    for (let i = 0; i < T.length; i += 5) add(T[i], T[i + 1], T[i + 2], T[i + 3], T[i + 4]);
    if (X) for (let i = 0; i < X.length; i += 5) add(X[i], X[i + 1], X[i + 2], X[i + 3], X[i + 4]);
    else if (!D.horizon) for (let z = -400; z < H_ + 400; z += 9) for (let x = -400; x < W + 400; x += 9) {
      const px = x + rnd() * 8.5, pz = z + rnd() * 8.5, d = outD(px, pz); if (d < 1 || d > 400 || woods(px, pz) < 0.5 + rnd() * 0.05) continue;
      add(px, outerH(px, pz) - 0.6, pz, 11 + rnd() * 8, rnd() < 0.5 ? 1 : 0);
    }
    D.kinds = Math.max(6, D.kinds); D.kindList = Array.from({ length: D.kinds }, (_, k) => k);
    if (ALP) { D.kindList = D.kindList.filter((k) => used[k]); D.kinds = Math.max(1, D.kindList.length); const to = []; D.kindList.forEach((k, i) => { to[k] = i; }); for (let i = 4; i < nr; i += 6) rec[i] = to[rec[i]]; } // only the meshes that stand here
    yield; const n = nr / 6, NC = CX * CZ, two = ALP && n > 60000, CN = two ? NC * 2 : NC, first = new Uint32Array(CN + 1);
    if (two) for (let i = 0; i < n; i++) if (rec[i * 6 + 5] > 0.6) at[i] += NC; // a very big forest: two trees in five are kept apart and left out in the far distance
    for (let i = 0; i < n; i++) first[at[i] + 1]++; for (let c = 0; c < CN; c++) first[c + 1] += first[c];
    const inst = (D.inst = new Float32Array(nr)), put = first.slice(); D.cells = [];
    for (let i = 0; i < n; i++) { let o = put[at[i]]++ * 6; for (let k = i * 6; k < i * 6 + 6; k++) inst[o++] = rec[k]; }
    for (let c = 0; c < CN; c++) { const s = first[c], e = first[c + 1]; if (s === e) continue; let lo = 1e9, hi = -1e9, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = s * 6; i < e * 6; i += 6) { const x = inst[i], y = inst[i + 1], z = inst[i + 2]; lo = Math.min(lo, y); hi = Math.max(hi, y + inst[i + 3]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
      D.cells.push({ thin: c >= NC, s, n: e - s, x: (x0 + x1) / 2, y: (lo + hi) / 2, z: (z0 + z1) / 2, r: Math.hypot(x1 - x0, hi - lo, z1 - z0) / 2 + 4 }); }
    yield; return D;
  }

  // Sun visibility for the whole map by sweeping rays across the height field, one line at a time. Stores, per cell, how far the
  // ground lies below the shadow ray of terrain / conifers+buildings / bare trees, so any object can also test its own height.
  function* bakeSun(D, sun, engine) {
    const H = D.H, out = new Uint8Array(QW * QH * 4), ax = Math.abs(sun[0]) >= Math.abs(sun[2]), maj = ax ? sun[0] : sun[2], min = ax ? sun[2] : sun[0], NJ = ax ? QW : QH, NI = ax ? QH : QW; // NJ lines along the main direction, NI cells in each
    const k = min / Math.abs(maj), tan = sun[1] / Math.hypot(sun[0], sun[2]), drop = tan * Math.sqrt(1 + k * k) * Q, L = NI + NJ + 8, a = new Float32Array(L).fill(-1e6), b = new Float32Array(L).fill(-1e6), c = new Float32Array(L).fill(-1e6);
    const sMaj = ax ? 1 : QW, sMin = ax ? QW : 1, base = k >= 0 ? 2 : NJ + 4, occC = D.occC, occD = D.occD, ao = D.ao, hz = engine.horizon && engine.horizon.mid;
    // mountains beyond the map throw shadows into it: height of their shadow ray where a line enters
    const hl = Math.hypot(sun[0], sun[2]), ux = sun[0] / hl, uz = sun[2] / hl, enter = (p) => { let top = -1e5; const x = (p % QW) * Q, z = ((p / QW) | 0) * Q; for (let s = 30; s < 9000 && s * tan < 1600; s += 30) { const i = Math.round((x + ux * s - hz.x0) / hz.cell), j = Math.round((z + uz * s - hz.z0) / hz.cell); if (i < 0 || j < 0 || i >= hz.n || j >= hz.n) break; const y = hz.h[j * hz.n + i] - s * tan; if (y > top) top = y; } return top; };
    for (let i = 0; i < NJ; i++) {
      if (i % 200 === 199) yield;
      const m = maj > 0 ? NJ - 1 - i : i, sh = Math.round(i * k); // stepping away from the light moves the minor axis by -k
      for (let j = 0, p = m * sMaj, q = base + sh; j < NI; j++, p += sMin, q++) {
        if (hz && a[q] < -9e5) a[q] = enter(p);
        const h = H[p], u = a[q] - drop, v = b[q] - drop, w = c[q] - drop, o = p * 4;
        let r = u - h; out[o] = r < -4 ? 0 : r > 27.8 ? 255 : (r + 4) * 7.96875;
        r = v - h; out[o + 1] = r < -4 ? 0 : r > 27.8 ? 255 : (r + 4) * 7.96875;
        r = w - h; out[o + 2] = r < -4 ? 0 : r > 27.8 ? 255 : (r + 4) * 7.96875;
        out[o + 3] = ao[p];
        a[q] = u > h ? u : h; const y = occC[p], g = occD[p]; b[q] = y > 0 && h + y > v ? h + y : v; c[q] = g > 0 && h + g > w ? h + g : w;
      }
    }
    return out;
  }
  function bakeLamps(H, engine, lamps) { // 2 m cells
    const NX = W >> 1, NZ = H_ >> 1, e = new Float32Array(NX * NZ), out = new Uint8Array(NX * NZ);
    for (const [lx, ly, lz] of lamps || []) {
      const R = 58; for (let j = Math.max(0, ((lz - R) / 2) | 0); j < Math.min(NZ, (lz + R) / 2); j++) for (let i = Math.max(0, ((lx - R) / 2) | 0); i < Math.min(NX, (lx + R) / 2); i++) {
        const x = i * 2 + 0.5, z = j * 2 + 0.5, xi = clamp(x | 0, 1, W - 2), zi = clamp(z | 0, 1, H_ - 2), p = zi * W + xi, dx = lx - x, dz = lz - z, dy = Math.max(1, ly - H[p]), d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2); if (d > R) continue;
        const gx = (H[p + 1] - H[p - 1]) / 2, gz = (H[p + W] - H[p - W]) / 2, nl = (dy - gx * dx - gz * dz) / (d * Math.sqrt(1 + gx * gx + gz * gz)); if (nl <= 0) continue;
        const f = 1 - d / R; e[j * NX + i] += (nl * 215 * f * f) / (d2 + 60) * (engine.cls[p] === 1 ? 0.6 : 1);
      }
    }
    for (let i = 0; i < NX * NZ; i++) out[i] = 255 * Math.sqrt(Math.min(1, (e[i] / (1 + e[i] * 0.3)) / 4));
    return out;
  }

  // ================================================================= GL
  function* build(canvas, gl, D, world, engine, models) {
    const H = engine.heights, floatOK = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic'), maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE), a2c = gl.getParameter(gl.SAMPLES) > 1;
    // a map wider than the textures this device can hold (4096 on many laptops and phones) is drawn from maps resampled to fit; small devices get 2 m cells
    const little = W > 4096 && (navigator.deviceMemory || 8) <= 3, TW = Math.min(W, maxTex, little ? W >> 1 : W), TH = Math.min(H_, maxTex, little ? H_ >> 1 : H_), need = W > 4096 ? 2048 : W > 2048 || H_ > 2048 ? 4096 : 2048; if (maxTex < need) throw new Error('This graphics driver cannot hold the terrain textures (needs ' + need + ' px, has ' + maxTex + ').');
    const HZ = D.horizon, DFAR = HZ ? 0.985 : 1; // with real mountains the last slice of the depth range belongs to them, with its own projection
    const T = gl.TEXTURE_2D, UNIT = { uNormal: 0, uSplat: 1, uNoise: 2, uBake: 3, uLamp: 4, uGroom: 5, uShadow: 6, uLeaf: 7, uImpC: 8, uImpN: 9, uPShadow: 10, uTrk: 11, uBones: 13, uAlp: 14, uMid: 15 };

    // openings in the ground and the rooms behind them, as oriented boxes: {x,z,yaw,halfW,halfL,y0,y1,slope}; slope = rise per metre along the length
    const boxes = (list) => { const n = list.length, a = new Float32Array(n * 4), b = new Float32Array(n * 4), c = new Float32Array(n * 4); list.forEach((q, i) => { a.set([q.x, q.z, Math.sin(q.yaw || 0), Math.cos(q.yaw || 0)], i * 4); b.set([q.halfW, q.halfL, q.y0, q.y1], i * 4); c[i * 4] = q.slope || 0; }); return { length: n, a, b, c }; };
    const holes = boxes((models.terrainHoles || []).slice(0, 4)), rooms = boxes((models.interiors || []).flatMap((q) => q.boxes || (q.box ? [q.box] : [])).filter((q) => q.halfW > 0).slice(0, 6));
    const ALPINE = engine.cls.includes(7);
    const SITE = `#define MAP vec2(${W}.,${H_}.)\n#define BLOD(x) max((x)-${Q - 1}.,0.)\n#define ATLAS ${256 * D.kinds}.\n#define DFAR ${DFAR.toFixed(3)}\n` + (HZ ? '#define AIR\n' : '') + (engine.cls.includes(6) ? '#define RIVER\n' : '') + (ALPINE ? '#define ALPINE\n#define WD0 .80\n#define WD1 .55\n' : '#define WD0 .86\n#define WD1 .3\n') + (rooms.length ? `#define ROOMS ${rooms.length}\n` : '') + (holes.length ? `#define HOLES ${holes.length}\n` : '');
    function program(vs, fs, defs = '', bare = false) {
      defs = SITE + defs;
      const p = gl.createProgram(), mk = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s; };
      const v = mk(gl.VERTEX_SHADER, HEAD + defs + (bare ? '' : COMMON) + vs), f = mk(gl.FRAGMENT_SHADER, HEAD + defs + (bare ? '' : COMMON + FRAG) + fs); gl.linkProgram(p);
      const u = {}; let ready = false;
      return { p, use() { // link status is read on first use so that the driver can compile in parallel
        if (!ready) { if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Shader failed: ' + (gl.getShaderInfoLog(v) || gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p)));
          gl.useProgram(p); const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); if (a.name in UNIT) gl.uniform1i(u[a.name], UNIT[a.name]); } ready = true; }
        gl.useProgram(p); return u; } };
    }
    const P = {
      terrain: program(VS_TERRAIN, FS_TERRAIN), ring: program(VS_RING, FS_RING), sky: program(VS_SKY, FS_SKY), tree: program(VS_TREE, FS_TREE), treeD: program(VS_TREE, FS_TREE_DEPTH, '#define DEPTH\n'),
      cap: program(VS_CAP, FS_CAP, '', true), imp: program(VS_IMP, FS_IMP, '#define CARD\n'), model: program(VS_MODEL, FS_MODEL), modelD: program(VS_MODEL, FS_DEPTH, '#define DEPTH\n'),
      line: program(VS_LINE, FS_LINE), rib: program(VS_RIB, FS_RIB), glow: program(VS_GLOW, FS_GLOW), flake: program(VS_FLAKE, FS_FLAKE),
    };
    // first-person programs are compiled when ski mode is first used
    const lazy = {}, fpProg = (k) => lazy[k] || (lazy[k] = k === 'body' ? program(VS_BODY, FS_BODY) : k === 'bodyD' ? program(VS_BODY, FS_DEPTH, '#define DEPTH\n') : k === 'trk' ? program(VS_TRK, FS_TRK, '', true) : k === 'strip' ? program(VS_STRIP, FS_STRIP) : k === 'spray' ? program(VS_SPRAY, FS_SPRAY) : program(VS_STREAM, FS_STREAM));
    function tex(unit, ifmt, w, h, fmt, type, data, { mip = false, wrap = gl.CLAMP_TO_EDGE, nearest = false, an = 1 } = {}) {
      const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(T, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (data instanceof HTMLCanvasElement) gl.texImage2D(T, 0, ifmt, fmt, type, data); else gl.texImage2D(T, 0, ifmt, w, h, 0, fmt, type, data);
      gl.texParameteri(T, gl.TEXTURE_WRAP_S, wrap); gl.texParameteri(T, gl.TEXTURE_WRAP_T, wrap); gl.texParameteri(T, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR); gl.texParameteri(T, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : nearest ? gl.NEAREST : gl.LINEAR);
      if (mip && data) gl.generateMipmap(T); if (an > 1 && aniso) gl.texParameterf(T, aniso.TEXTURE_MAX_ANISOTROPY_EXT, an);
      return t;
    }
    // full-resolution maps go up in strips so that they never exist whole in memory
    function* rows(unit, ifmt, fmt, type, comps, Arr, fill, opt) {
      if (TW !== W || TH !== H_) { // resampled: the nearest metre of every cell
        const t = tex(unit, ifmt, TW, TH, fmt, type, null, opt), step = 128, a = new Arr(TW * step * comps), one = new Arr(W * comps), xs = Int32Array.from({ length: TW }, (_, i) => Math.floor((i + 0.5) * W / TW) * comps);
        for (let z = 0; z < TH; z += step) { const n = Math.min(step, TH - z); let o = 0; for (let j = 0; j < n; j++) { const q = Math.floor((z + j + 0.5) * H_ / TH); fill(q, q + 1, one); for (let i = 0; i < TW; i++) for (let k = 0, p = xs[i]; k < comps; k++) a[o++] = one[p + k]; } gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(T, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(T, 0, 0, z, TW, n, fmt, type, a); yield; }
        if (opt.mip) gl.generateMipmap(T); return t;
      }
      const t = tex(unit, ifmt, W, H_, fmt, type, null, opt), step = 250, a = new Arr(W * step * comps); for (let z = 0; z < H_; z += step) { const n = Math.min(step, H_ - z); fill(z, z + n, a); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(T, t); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(T, 0, 0, z, W, n, fmt, type, a); yield; }
      if (opt.mip) gl.generateMipmap(T); return t;
    }
    if (floatOK) yield* rows(0, gl.RG16F, gl.RG, gl.FLOAT, 2, Float32Array, (a, b, o) => normalRows(H, a, b, o), { mip: true, an: 4 });
    else { const f = new Float32Array(W * 500); yield* rows(0, gl.RG8_SNORM, gl.RG, gl.BYTE, 2, Int8Array, (a, b, o) => { normalRows(H, a, b, f); for (let i = 0; i < (b - a) * W * 2; i++) o[i] = Math.round(f[i] * 127); }, {}); }
    { const code = surfaceCodes(world, engine.cls); yield; yield* rows(1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, 4, Uint8Array, (a, b, o) => splatRows(code, a, b, o), { mip: true, an: 4 }); }
    // ---------- open alpine snow: a 2 m map drawn once by the graphics card (see uAlp in the shaders)
    function alpineMap() {
      const t = tex(14, gl.RGBA8, QW, QH, gl.RGBA, gl.UNSIGNED_BYTE, null, { mip: true, an: 4 }), f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, t, 0); gl.viewport(0, 0, QW, QH); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
      const base = program(`void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0.,1.);}`, `uniform sampler2D uNormal,uNoise;out vec4 o;vec2 G(vec2 p,float l){return textureLod(uNormal,(p+.5)/MAP,l).rg;}
void main(){vec2 p=gl_FragCoord.xy*${Q}.-.5;float c=0.;for(int i=0;i<2;i++){float e=i==0?9.:36.,l=i==0?2.5:4.5;c+=(G(p+vec2(e,0.),l).x-G(p-vec2(e,0.),l).x+G(p+vec2(0.,e),l).y-G(p-vec2(0.,e),l).y)*(i==0?.45:.55);}
 vec2 q=p,r=p;float s=0.;for(int i=0;i<14;i++){s+=texture(uNoise,q/29.).r+texture(uNoise,r/29.).r;vec2 a=G(q,3.),b=G(r,3.);q+=a/max(length(a),.05)*3.5;r-=b/max(length(b),.05)*3.5;}
 o=vec4(clamp(.5+c*.9,0.,1.),clamp(.5+(s/28.-.5)*2.6,0.,1.),0.,.22);}`, '', true);
      base.use(); const e = gl.createVertexArray(); gl.bindVertexArray(e); gl.drawArrays(gl.TRIANGLES, 0, 3);
      // the runs: skied more the nearer to the line; moguls on black and double black ones where it is steep but not a cliff
      const v = [], strip = (pts, half, m, k) => { for (let i = 1; i < pts.length; i++) { const [ax, az] = pts[i - 1], [bx, bz] = pts[i], l = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / l * half, uz = (bz - az) / l * half; const c = [[ax - ux + uz, az - uz - ux], [ax - ux - uz, az - uz + ux], [bx + ux + uz, bz + uz - ux], [bx + ux - uz, bz + uz + ux]]; for (const j of [0, 1, 2, 2, 1, 3]) v.push(c[j][0], c[j][1], ax, az, bx, bz, half, m, k); } };
      for (const r of world.trails || []) { const hard = r.level === 'advanced' || r.level === 'expert', path = r.kind === 'road' || r.kind === 'traverse'; strip(r.pts, path ? 20 : 48, hard && !path && r.kind !== 'groomed' ? (r.level === 'expert' ? 0.7 : 1) : 0, path ? 0.6 : 1); }
      if (v.length) { const pr = program(`layout(location=0) in vec2 aP;layout(location=1) in vec4 aS;layout(location=2) in vec3 aK;out vec2 vP;flat out vec4 vS;flat out vec3 vK;void main(){vP=aP;vS=aS;vK=aK;gl_Position=vec4((aP+.5)/MAP*2.-1.,0.,1.);}`,
        `uniform sampler2D uNormal,uNoise;in vec2 vP;flat in vec4 vS;flat in vec3 vK;out vec4 o;void main(){vec2 d=vS.zw-vS.xy;float t=clamp(dot(vP-vS.xy,d)/max(dot(d,d),.01),0.,1.),e=length(vP-vS.xy-d*t)/vK.x;vec4 n=texture(uNoise,vP/90.),n2=texture(uNoise,vP/27.);e+=(n.r-.5)*.5;
 vec2 g=textureLod(uNormal,(vP+.5)/MAP,3.).rg;float s=length(g),st=smoothstep(.27,.38,s)*(1.-smoothstep(.60,.70,s));o=vec4(0.,0.,vK.y*st*(1.-smoothstep(.45,.75,e))*smoothstep(.30,.52,n.g*.6+n2.r*.4),vK.z*(1.-smoothstep(.5,1.,e)));}`, '', true); pr.use();
        gl.bindVertexArray(vao(() => { buf(new Float32Array(v)); attr(0, 2, 36, 0); attr(1, 4, 36, 8); attr(2, 3, 36, 24); })); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.drawArrays(gl.TRIANGLES, 0, v.length / 9); gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); }
      gl.bindVertexArray(null); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.activeTexture(gl.TEXTURE14); gl.bindTexture(T, t); gl.generateMipmap(T);
    }
    yield; { const gm = yield* groomMap(world); tex(5, gl.getExtension('OES_texture_float_linear') ? gl.RG32F : gl.RG16F, QW, QH, gl.RG, gl.FLOAT, gm); } yield;
    { const N = 512, a = noiseField(N, 1, 8, 6, 0.55), b = noiseField(N, 2, 12, 5, 0.6), d = new Uint8Array(N * N * 4);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const i = y * N + x, r = y * N + ((x + 1) & 511), l = y * N + ((x + 511) & 511), u = ((y + 511) & 511) * N + x, w = ((y + 1) & 511) * N + x;
        d[i * 4] = a[i] * 255; d[i * 4 + 1] = b[i] * 255; d[i * 4 + 2] = clamp(0.5 - (a[r] - a[l]) * 6, 0, 1) * 255; d[i * 4 + 3] = clamp(0.5 - (a[w] - a[u]) * 6, 0, 1) * 255; }
      tex(2, gl.RGBA8, N, N, gl.RGBA, gl.UNSIGNED_BYTE, d, { mip: true, wrap: gl.REPEAT, an: 4 }); }
    yield; tex(4, gl.R8, W >> 1, H_ >> 1, gl.RED, gl.UNSIGNED_BYTE, bakeLamps(H, engine, models.lamps));
    yield; tex(7, gl.RGBA8, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, NV.trees.leafCanvas(ALPINE ? 13 : D.kinds), { mip: true, an: 2 });

    const buf = (data, target = gl.ARRAY_BUFFER, usage = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(target, b); gl.bufferData(target, data, usage); return b; };
    const attr = (loc, n, stride = 0, off = 0, div = 0) => { gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, n, gl.FLOAT, false, stride, off); if (div) gl.vertexAttribDivisor(loc, div); };
    const vao = (fn) => { const v = gl.createVertexArray(); gl.bindVertexArray(v); fn(); gl.bindVertexArray(null); return v; };
    const EL = gl.ELEMENT_ARRAY_BUFFER;

    if (ALPINE) { alpineMap(); yield; }

    // trees
    let conMask = 0; const NK = D.kinds, AC = NK > 6 ? 192 : 256, kinds = []; for (let k = 0; k < NK; k++) if (NV.trees.conifer(D.kindList[k])) conMask |= 1 << k; yield; const instBuf = buf(D.inst);
    for (let k = 0; k < NK; k++) {
      const m = NV.trees.mesh(D.kindList[k]), vb = buf(m.v), ib = buf(m.idx, EL), dyn = buf(4096 * 24, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), dynS = buf(4096 * 24, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW);
      const mk = (d) => vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, vb); attr(0, 3, 40, 0); attr(1, 3, 40, 12); attr(2, 4, 40, 24); gl.bindBuffer(gl.ARRAY_BUFFER, d); attr(3, 4, 24, 0, 1); attr(4, 2, 24, 16, 1); gl.bindBuffer(EL, ib); });
      kinds.push({ n: m.idx.length, tris: m.idx.length / 3, dyn, dynS, vaoV: mk(dyn), vaoS: mk(dynS), listV: new Float32Array(4096 * 6), listS: new Float32Array(4096 * 6), cV: 0, cS: 0 });
    }
    const quad = buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    const impVao = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf); attr(3, 4, 24, 0, 1); attr(4, 2, 24, 16, 1); });
    { // impostor atlas: columns = kinds, rows = view elevations 0, 25, 50, 75 degrees
      const AW = AC * NK, Hh = AC * 8, c = tex(8, gl.RGBA8, AW, Hh, gl.RGBA, gl.UNSIGNED_BYTE, null, { mip: true }), n = tex(9, gl.RGBA8, AW, Hh, gl.RGBA, gl.UNSIGNED_BYTE, null, { mip: true }), f = gl.createFramebuffer(), z = gl.createRenderbuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, c, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, T, n, 0);
      gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, AW, Hh); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.clearColor(0, 0, 0, 0); gl.viewport(0, 0, AW, Hh); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.enable(gl.SCISSOR_TEST);
      const u = P.cap.use();
      for (let k = 0; k < NK; k++) for (let r = 0; r < 4; r++) { gl.scissor(k * AC, r * AC * 2, AC, AC * 2); gl.uniform4f(u.uCell, (2 * k + 1) / NK - 1, (2 * r + 1) / 4 - 1, 1 / NK, 1 / 4); gl.uniform1f(u.uEl, r * 0.43633); gl.bindVertexArray(kinds[k].vaoV); gl.disableVertexAttribArray(3); gl.disableVertexAttribArray(4); gl.drawElements(gl.TRIANGLES, kinds[k].n, gl.UNSIGNED_SHORT, 0); gl.enableVertexAttribArray(3); gl.enableVertexAttribArray(4); }
      gl.bindVertexArray(null); gl.disable(gl.SCISSOR_TEST); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(f); gl.deleteRenderbuffer(z);
      for (const [un, t] of [[8, c], [9, n]]) { gl.activeTexture(gl.TEXTURE0 + un); gl.bindTexture(T, t); gl.generateMipmap(T); gl.texParameteri(T, gl.TEXTURE_MAX_LEVEL, 6); }
    }
    yield;
    // near shadow map
    const SM = 2048, smTex = tex(6, gl.DEPTH_COMPONENT24, SM, SM, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null), smF = gl.createFramebuffer();
    gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(T, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, smF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, T, smTex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    // the skier's own shadow map: small and sharp, redrawn every frame
    const PSM = 1024, psTex = tex(10, gl.DEPTH_COMPONENT24, PSM, PSM, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null), psF = gl.createFramebuffer();
    gl.texParameteri(T, gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE); gl.texParameteri(T, gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL);
    gl.bindFramebuffer(gl.FRAMEBUFFER, psF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, T, psTex, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    tex(11, gl.RGBA8, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // stands in for the track map until there is one

    // models
    const meshVao = (m, inst) => /* emi: has glow */ { if (!m || !m.idx || !m.idx.length) return null; const n = m.pos.length / 3, vb = [m.pos, m.nrm, m.col, m.emi || null].map((d) => d && buf(d instanceof Float32Array ? d : new Float32Array(d))), ib = buf(m.idx instanceof Uint32Array ? m.idx : new Uint32Array(m.idx), EL);
      return { n: m.idx.length, emi: !!vb[3], v: vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, vb[0]); attr(0, 3); gl.bindBuffer(gl.ARRAY_BUFFER, vb[1]); attr(1, 3); gl.bindBuffer(gl.ARRAY_BUFFER, vb[2]); attr(2, 3); if (vb[3]) { gl.bindBuffer(gl.ARRAY_BUFFER, vb[3]); attr(3, 1); } if (inst) { gl.bindBuffer(gl.ARRAY_BUFFER, inst); attr(4, 4, 0, 0, 1); } gl.bindBuffer(EL, ib); }) }; };
    const statics = meshVao(models.mesh, null); yield;
    const fleets = [], fleetOf = {};
    for (const cp of models.chairPaths || []) {
      const own = models.chairs && cp.chair != null && models.chairs[cp.chair], m = own || (cp.seats === 2 && models.chair2) || (cp.seats === 3 && models.chair3) || models.chair || models.chair3 || models.chair2; if (!m) continue;
      const key = own ? 'c' + cp.chair : cp.seats; let f = fleetOf[key]; if (!f) { const ib = buf(2048 * 16, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), mv = meshVao(m, ib); if (!mv) continue; f = fleetOf[key] = { ib, ...mv, data: new Float32Array(2048 * 4), c: 0, seats: cp.seats, chair: own ? cp.chair : undefined, paths: [] }; fleets.push(f); }
      if (NV.liftMotion && cp.up && cp.down) { f.paths.push({ m: NV.liftMotion(cp), name: cp.name }); continue; }
      for (const pts of [cp.up, cp.down]) if (pts && pts.length > 1) { const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2])); f.paths.push({ pts, s, len: s[s.length - 1], gap: cp.spacing || 16, v: cp.speed || 2.3 }); }
    }
    const lineN = models.lines && models.lines.pos ? models.lines.pos.length / 6 : 0, lineVao = lineN && vao(() => { buf(models.lines.pos instanceof Float32Array ? models.lines.pos : new Float32Array(models.lines.pos)); attr(0, 3, 24, 0, 1); attr(1, 3, 24, 12, 1); });
    const lampN = (models.lamps || []).length, glowVao = lampN && vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2); buf(new Float32Array(models.lamps.flat())); attr(1, 3, 0, 0, 1); });
    const ring = D.ring && { n: D.ring.idx.length, v: vao(() => { buf(D.ring.v); attr(0, 3, 28, 0); attr(1, 4, 28, 12); buf(D.ring.idx, EL); }) }, land = HZ && surroundings(), empty = gl.createVertexArray();
    yield;
    // trail ribbons
    const rib = (() => { const v = [], idx = [], C = { novice: [0.02, 0.42, 0.1], intermediate: [0.02, 0.16, 0.75], advanced: [0.012, 0.012, 0.016], expert: [-1, 0.012, 0.016], sled: [0.95, 0.27, 0.02] };
      for (const t of world.trails || []) { const q = []; for (let i = 1; i < t.pts.length; i++) { const [ax, az] = t.pts[i - 1], [bx, bz] = t.pts[i], n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 3)); for (let j = i > 1 ? 1 : 0; j <= n; j++) q.push([lerp(ax, bx, j / n), lerp(az, bz, j / n)]); }
        for (let r = 0; r < 3; r++) for (let i = 1; i < q.length - 1; i++) { q[i][0] = (q[i - 1][0] + 2 * q[i][0] + q[i + 1][0]) / 4; q[i][1] = (q[i - 1][1] + 2 * q[i][1] + q[i + 1][1]) / 4; }
        const c = C[t.level] || C.intermediate; q.forEach(([x, z], i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(q.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, sx = -(b[1] - a[1]) / d, sz = (b[0] - a[0]) / d, e = 1.5, y = engine.heightAt(x, z), sl = (engine.heightAt(x + sx * e, z + sz * e) - engine.heightAt(x - sx * e, z - sz * e)) / (2 * e);
          for (const s of t.level === 'expert' ? [-1.5, 1.5] : [-1, 1]) v.push(x, y + 0.6, z, sx, sl, sz, s, ...c); if (i) { const k = v.length / 10 - 4; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }); }
      return idx.length ? { n: idx.length, v: vao(() => { buf(new Float32Array(v)); attr(0, 3, 40, 0); attr(1, 4, 40, 12); attr(2, 3, 40, 28); buf(new Uint32Array(idx), EL); }) } : null; })();

    // terrain chunks: three detail levels, built when first needed
    // On a map that 125 does not divide, the pieces are a little larger and not quite square, so that they end exactly at its edges
    const whole = W % 125 === 0 && H_ % 125 === 0, NCX = whole ? W / 125 : Math.round(W / 172), NCZ = whole ? H_ / 125 : Math.round(H_ / 172), CW = W / NCX, CD = H_ / NCZ, CH = Math.max(CW, CD);
    const LOD = whole ? [{ step: 1, skirt: 1.5 }, { step: 2.5, skirt: 3 }, { step: 5, skirt: 6 }].concat(Q > 1 ? [{ step: 12.5, skirt: 16 }] : []) : [{ n: 172, skirt: 2 }, { n: 68, skirt: 4 }, { n: 34, skirt: 8 }, { n: 14, skirt: 24 }], ibs = [], chunks = []; let fine = 0;
    for (let j = 0; j < NCZ; j++) for (let i = 0; i < NCX; i++) { let lo = 1e9, hi = -1e9; for (let z = Math.floor(j * CD); z < (j + 1) * CD && z < H_; z += 3) for (let x = Math.floor(i * CW); x < (i + 1) * CW && x < W; x += 3) { const h = H[z * W + x]; if (h < lo) lo = h; if (h > hi) hi = h; } chunks.push({ x0: i * CW, z0: j * CD, x: (i + 0.5) * CW, z: (j + 0.5) * CD, y: (lo + hi) / 2, r: Math.hypot(CH * 0.71, (hi - lo) / 2 + 3), m: LOD.map(() => null), used: 0 }); }
    function patch(c, l) { // like engine.gridMesh, for pieces that are not square; the triangles are the same for all of them
      const n = LOD[l].n, w = n + 1, ring = 4 * n, pos = new Float32Array((w * w + ring) * 3), at = engine.heightAt; let p = 0;
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) { const x = c.x0 + (i * CW) / n, z = c.z0 + (j * CD) / n; pos[p++] = x; pos[p++] = at(x, z); pos[p++] = z; }
      const edge = []; for (let i = 0; i < n; i++) edge.push(i); for (let i = 0; i < n; i++) edge.push(i * w + n); for (let i = n; i > 0; i--) edge.push(n * w + i); for (let i = n; i > 0; i--) edge.push(i * w);
      for (const e of edge) { pos[p++] = pos[e * 3]; pos[p++] = pos[e * 3 + 1] - LOD[l].skirt; pos[p++] = pos[e * 3 + 2]; }
      if (ibs[l]) return { pos }; const idx = new Uint32Array(n * n * 6 + ring * 6), base = w * w; let k = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * w + i; idx[k++] = a; idx[k++] = a + w; idx[k++] = a + 1; idx[k++] = a + 1; idx[k++] = a + w; idx[k++] = a + w + 1; }
      for (let i = 0; i < ring; i++) { const j = (i + 1) % ring; idx[k++] = edge[i]; idx[k++] = edge[j]; idx[k++] = base + i; idx[k++] = edge[j]; idx[k++] = base + j; idx[k++] = base + i; }
      return { pos, idx };
    }
    function mesh(c, l) { gl.bindVertexArray(null); const g = whole ? engine.gridMesh(c.x0, c.z0, CH, LOD[l].step, LOD[l].skirt) : patch(c, l); if (!ibs[l]) ibs[l] = { b: buf(g.idx, EL), n: g.idx.length }; const vb = buf(g.pos); c.m[l] = { vb, v: vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, vb); attr(0, 3); gl.bindBuffer(EL, ibs[l].b); }) }; if (!l) fine++; }
    { let i = 0; for (const c of chunks) { for (let l = 2; l < LOD.length; l++) mesh(c, l); if (++i % 60 === 0) yield; } }

    // ---------- real mountains around the map. The nearest pieces share the map's depth; the rest have a projection of their own.
    function surroundings() {
      const v = HZ.v, st = HZ.stride || 7, near = [], far = [], X = HZ.glsl || NV.buildHorizon.glsl, n0 = 250, f0 = 95000;
      for (const c of HZ.chunks || [{ start: 0, count: HZ.idx.length, x: W / 2, y: 0, z: H_ / 2, r: 1e6 }]) { let d = 1e9; for (let i = c.start; i < c.start + c.count; i++) { const o = HZ.idx[i] * st; d = Math.min(d, Math.max(-v[o], v[o] - W, -v[o + 2], v[o + 2] - H_)); } (d > 500 ? far : near).push(c); }
      const pr = X && X.vs ? program(X.vs, X.fs) : P.ring, va = vao(() => { buf(v); attr(0, 3, st * 4, 0); attr(1, 4, st * 4, 12); if (st > 7) attr(2, Math.min(4, st - 7), st * 4, 28); buf(HZ.idx, EL); }), PF = new Float32Array(16), VPF = new Float32Array(16);
      const maps = new Map(); let lit = ''; // normals and mountain shadows on the 15 m grid, one picture for each place of the sun
      const relief = (L) => { const k = L.sun.join(); if (k === lit) return; lit = k; if (!maps.has(k)) maps.set(k, tex(15, gl.RGBA8, HZ.mid.n, HZ.mid.n, gl.RGBA, gl.UNSIGNED_BYTE, HZ.mid.map(L.sun), { mip: true, an: 4 })); gl.activeTexture(gl.TEXTURE15); gl.bindTexture(T, maps.get(k)); };
      return { draw(L, cam, t, casc, fp, V, th, asp) { let tr = 0;
        const run = (list) => { for (const q of list) { let ok = true; for (let i = 0; i < 4 && ok; i++) { const p = planes[i]; ok = p[0] * q.x + p[1] * q.y + p[2] * q.z + p[3] >= -q.r; } if (ok) { gl.drawElements(gl.TRIANGLES, q.count, gl.UNSIGNED_INT, q.start * 4); tr += q.count / 3; } } };
        const u = common(pr, L, cam, t, casc); if (HZ.mid) { relief(L); if (u.uMidR) gl.uniform4f(u.uMidR, HZ.mid.x0, HZ.mid.z0, 1 / HZ.mid.size, 0); } gl.bindVertexArray(va); gl.enable(gl.CULL_FACE); run(near);
        PF.fill(0); PF[0] = 1 / (th * asp); PF[5] = 1 / th; PF[10] = -(f0 + n0) / (f0 - n0); PF[11] = -1; PF[14] = (-2 * f0 * n0) / (f0 - n0); mul(VPF, PF, V); gl.uniformMatrix4fv(u.uVP, false, VPF); gl.depthRange(DFAR, 1); run(far); gl.depthRange(fp ? 0.02 : 0, DFAR); gl.disable(gl.CULL_FACE); return tr; } };
    }

    // ---------- per frame
    const LIGHT = lightsFor(world.site, !!HZ, ALPINE), viewProj = new Float32Array(16), V = new Float32Array(16), PR = new Float32Array(16), LV = new Float32Array(16), LP = new Float32Array(16), LVP = new Float32Array(16), planes = Array.from({ length: 6 }, () => [0, 0, 0, 0]), bakes = {}, wet = {}, stats = {}, FAR = Math.max(4000, W > 4096 ? Math.hypot(W, H_) + 1800 : 0); let mrNow = 0;
    let frame = 0, curTime = '', quality = 'high', smKey = '', foc = 0.866, near0 = 0.5;
    const fpU = new Float32Array(4), PM = new Float32Array(16), fpv = firstPerson(), crw = crowdView();
    const cullPlanes = () => { const m = viewProj; for (let i = 0; i < 6; i++) { const a = i >> 1, s = i & 1 ? -1 : 1, p = planes[i]; for (let k = 0; k < 4; k++) p[k] = m[k * 4 + 3] + s * m[k * 4 + a]; const l = Math.hypot(p[0], p[1], p[2]); for (let k = 0; k < 4; k++) p[k] /= l; } };
    const seen = (o, r = o.r) => { for (let i = 0; i < 6; i++) { const p = planes[i]; if (p[0] * o.x + p[1] * o.y + p[2] * o.z + p[3] < -r) return false; } return true; };
    function common(pr, L, cam, t, casc) { const u = pr.use();
      gl.uniform3f(u.uCam, cam.x, cam.y, cam.z); gl.uniform3fv(u.uSun, L.sun); if (u.uSunCol) gl.uniform3fv(u.uSunCol, L.sunCol); if (u.uAmbUp) gl.uniform3fv(u.uAmbUp, L.ambUp); if (u.uAmbDn) gl.uniform3fv(u.uAmbDn, L.ambDn);
      if (u.uZenith) gl.uniform3fv(u.uZenith, L.zenith); if (u.uHorizon) gl.uniform3fv(u.uHorizon, L.horizon); if (u.uGlow) gl.uniform3fv(u.uGlow, L.glow);
      if (u.uP) gl.uniform4f(u.uP, L.fog, L.exposure, L.lamps, L.emi); if (u.uQ) gl.uniform4f(u.uQ, L.stars, L.cloud, L.disc, t % 3600); if (u.uCasc) gl.uniform4fv(u.uCasc, casc); if (u.uCascM) gl.uniformMatrix4fv(u.uCascM, false, LVP);
      if (u.uVP) gl.uniformMatrix4fv(u.uVP, false, viewProj); if (u.uA2C) gl.uniform1f(u.uA2C, a2c ? 1 : 0); if (u.uRes) gl.uniform2f(u.uRes, canvas.width, canvas.height);
      if (u.uFoc) gl.uniform1f(u.uFoc, foc); if (u.uNear) gl.uniform1f(u.uNear, near0 * 1.02); if (u.uFp) gl.uniform4fv(u.uFp, fpU); if (u.uPM) gl.uniformMatrix4fv(u.uPM, false, PM);
      if (u['uHoA[0]']) { gl.uniform4fv(u['uHoA[0]'], holes.a); gl.uniform4fv(u['uHoB[0]'], holes.b); gl.uniform4fv(u['uHoC[0]'], holes.c); } if (u['uRmA[0]']) { gl.uniform4fv(u['uRmA[0]'], rooms.a); gl.uniform4fv(u['uRmB[0]'], rooms.b); gl.uniform4fv(u['uRmC[0]'], rooms.c); } return u; }
    const push = (k, key, cnt, i) => { let a = k[key]; if (k[cnt] * 6 + 6 > a.length) { const b = new Float32Array(a.length * 2); b.set(a); k[key] = a = b; } const I = D.inst, o = k[cnt]++ * 6; i *= 6; a[o] = I[i]; a[o + 1] = I[i + 1]; a[o + 2] = I[i + 2]; a[o + 3] = I[i + 3]; a[o + 4] = I[i + 4]; a[o + 5] = I[i + 5]; };
    const upload = (k, b, key, cnt) => { if (!k[cnt]) return; gl.bindBuffer(gl.ARRAY_BUFFER, k[b]); gl.bufferData(gl.ARRAY_BUFFER, k[key].subarray(0, k[cnt] * 6), gl.DYNAMIC_DRAW); };

    // ---------- first person: body, skier shadow, tracks, spray, rider's chair
    function firstPerson() {
      const TN = 24576, TR = 22, TS = 2048, PN = 1300, G = engine.heightAt, rnd = rngOf(77);
      const trk = D.tracks || (D.tracks = { data: new Float32Array(TN * 16), n: 0, head: 0 }); // kept outside the GL context
      const ps = { d: new Float32Array(PN * 7), x: new Float32Array(PN * 10), n: 0, head: 0 }; // x: pos, vel, age, life, size, kind
      const foot = [null, null], M4 = () => new Float32Array(16), pView = M4(), pProj = M4(), vel = [0, 0, 0];
      let res = null, chair = null, last = null, lastT = 0, dt = 0, air = 0, dirtyFrom = 0, dirtyN = 0, cx = 1e9, cz = 1e9, mipAge = 0, liftT = -99, patchKey = '', carry = 0, burst = 0, skU = new Float32Array(8), skS = [0, 0, 0, 0];

      function init() { // GL objects, made the first time ski mode is drawn
        gl.bindVertexArray(null);
        const r = { mesh: {}, chairs: {} };
        r.up = (m) => { gl.bindVertexArray(null); const n = m.pos.length / 3, vb = [m.pos, m.nrm, m.col].map((d) => buf(d)), mb = buf(m.mat || new Float32Array(n)), ib = buf(m.idx, EL); return { n: m.idx.length, v: vao(() => { vb.forEach((b, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); attr(i, 3); }); gl.bindBuffer(gl.ARRAY_BUFFER, mb); attr(3, 1); gl.bindBuffer(EL, ib); }) }; };
        r.trkB = buf(trk.data, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); r.trkV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, r.trkB); for (let i = 0; i < 4; i++) attr(i, 3, 64, i * 12, 1); attr(4, 4, 64, 48, 1); });
        r.trkT = tex(11, gl.RGBA8, TS, TS, gl.RGBA, gl.UNSIGNED_BYTE, null, { mip: true, an: 8 }); gl.generateMipmap(T); r.trkF = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, r.trkF); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T, r.trkT, 0); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        r.sprB = buf(ps.d, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); r.sprV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2); gl.bindBuffer(gl.ARRAY_BUFFER, r.sprB); attr(1, 4, 28, 0, 1); attr(2, 3, 28, 16, 1); });
        // ground under the feet at 25 cm steps, so that skis and tracks lie exactly on it
        const n = (r.pn = 112), w = n + 1, id = new Uint32Array(n * n * 6); let k = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * w + i; id[k++] = a; id[k++] = a + w; id[k++] = a + 1; id[k++] = a + 1; id[k++] = a + w; id[k++] = a + w + 1; }
        r.patch = new Float32Array(w * w * 3); r.pB = buf(r.patch, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); const ib = buf(id, EL); r.pV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, r.pB); attr(0, 3); gl.bindBuffer(EL, ib); }); r.pI = id.length; r.px = r.pz = 0;
        return r;
      }

      // ---- tracks
      function piece(L0, R0, L1, R1, kind, depth, scrape, w) {
        const o = trk.head * 16, d = trk.data, y = (q) => G(q[0], q[1]); d[o] = L0[0]; d[o + 1] = y(L0); d[o + 2] = L0[1]; d[o + 3] = R0[0]; d[o + 4] = y(R0); d[o + 5] = R0[1]; d[o + 6] = L1[0]; d[o + 7] = y(L1); d[o + 8] = L1[1]; d[o + 9] = R1[0]; d[o + 10] = y(R1); d[o + 11] = R1[1]; d[o + 12] = kind; d[o + 13] = depth; d[o + 14] = scrape; d[o + 15] = w;
        if (!dirtyN) dirtyFrom = trk.head; dirtyN++; trk.head = (trk.head + 1) % TN; trk.n = Math.min(TN, trk.n + 1);
      }
      function leaveTracks(sk) {
        const p = sk.pose || {}, skis = p.skisOn && (sk.mode === 'ski' || sk.mode === 'fall');
        for (let i = 0; i < 2; i++) {
          const f = sk.feet[i], q = foot[i]; if (!f || riding(sk)) { foot[i] = null; continue; }
          const sd = [Math.sin(f.yaw), -Math.cos(f.yaw)], soft = engine.cls[(clamp(f.z, 0, H_ - 1) | 0) * W + (clamp(f.x, 0, W - 1) | 0)], ok = soft !== 2 && soft !== 3 && soft !== 4 && soft !== 6;
          if (skis) {
            if (!f.down || !ok || p.air) { foot[i] = null; continue; }
            if (!q || q.boot) { foot[i] = { x: f.x, z: f.z, h: null, w: 0 }; continue; }
            const dx = f.x - q.x, dz = f.z - q.z, l = Math.hypot(dx, dz); if (l > 6) { foot[i] = null; continue; } if (l < 0.07) continue;
            const mx = dx / l, mz = dz / l, side = Math.abs(sd[0] * mz - sd[1] * mx); if (l < lerp(0.28, 0.07, Math.min(1, side * 4))) continue;
            const ed = Math.abs(clamp(p.edge || 0, -1, 1)), clean = clamp((p.carve || 0) * ed * 1.4, 0, 1) * (1 - smooth(0.05, 0.25, side)), w = lerp(0.037, 0.017, clean) + 0.74 * Math.max(0, side - 0.03), h = [-mz * w, mx * w], h0 = q.h || h;
            const scrape = smooth(0.05, 0.3, side), depth = lerp(lerp(0.30, 0.85, ed), 0.42, scrape);
            piece([q.x - h0[0], q.z - h0[1]], [q.x + h0[0], q.z + h0[1]], [f.x - h[0], f.z - h[1]], [f.x + h[0], f.z + h[1]], 0, depth, scrape, w); foot[i] = { x: f.x, z: f.z, h, w };
          } else if (sk.mode === 'walk' || sk.mode === 'fall') { // one print where each boot comes to rest
            const v = q && q.boot && dt > 0 ? Math.hypot(f.x - q.lx, f.z - q.lz) / dt : 0, n = q && q.boot ? q : { boot: true, px: 1e9, pz: 1e9 }; n.lx = f.x; n.lz = f.z; foot[i] = n;
            if (f.down && ok && v < 0.9 && Math.hypot(f.x - n.px, f.z - n.pz) > 0.24) { n.px = f.x; n.pz = f.z; const c = [f.x + sd[0] * 0.006, f.z + sd[1] * 0.006], a = 0.158, s = [-sd[1] * 0.052, sd[0] * 0.052], b = [c[0] - sd[0] * a, c[1] - sd[1] * a], e = [c[0] + sd[0] * a, c[1] + sd[1] * a]; piece([b[0] - s[0], b[1] - s[1]], [b[0] + s[0], b[1] + s[1]], [e[0] - s[0], e[1] - s[1]], [e[0] + s[0], e[1] + s[1]], 1, soft === 5 ? 0.6 : 0.9, 0.5, 0.052); }
          }
        }
      }
      // ---- tracks that were there before you came: descents that follow the fall line in linked turns (alpine map only)
      const OC = 300, OX = Math.ceil(W / OC), old = (() => {
        if (!ALPINE) return null; if (D.oldTracks) return D.oldTracks; const R = rngOf(4242), cells = Array.from({ length: OX * Math.ceil(H_ / OC) }, () => []), starts = [], cl = engine.cls;
        for (const t of world.trails || []) if (t.level !== 'novice' && t.kind !== 'road' && t.kind !== 'groomed') for (let i = 0; i < t.pts.length; i++) starts.push([t.pts[i], t.level === 'intermediate' ? 30 : 70]);
        for (const l of world.lifts || []) if (l.type === 'chair_lift') for (let i = 1; i < 24; i++) { const a = l.pts[0], b = l.pts[l.pts.length - 1], q = i / 24; starts.push([[lerp(a[0], b[0], q), lerp(a[1], b[1], q)], 110]); }
        for (const b of world.bowls || []) { let x = 0, z = 0, m = 0; for (const p of b.pts) { x += p[0]; z += p[1]; } x /= b.pts.length; z /= b.pts.length; for (const p of b.pts) m = Math.max(m, Math.hypot(p[0] - x, p[1] - z)); for (let i = 0; i < 26; i++) starts.push([[x, z], m]); }
        let total = 0; for (let n = 0; n < 5200 && starts.length && total < 115000; n++) {
          const [p, rad] = starts[(R() * starts.length) | 0], a = R() * TAU, q = rad * Math.sqrt(R()); let x = p[0] + Math.cos(a) * q, z = p[1] + Math.sin(a) * q, fx = 0, fz = 0, ph = R() * TAU, old = null, hx = 0, hz = 0;
          const turn = 0.10 + 0.22 * R() * R(), wide = 0.35 + 0.65 * R(), len = 60 + 240 * R(), deep = 0.35 + 0.5 * R(), w = 0.10 + 0.09 * R(), st = 3.2;
          for (let i = 0; i < len; i++) { if (x < 12 || z < 12 || x > W - 12 || z > H_ - 12 || cl[(z | 0) * W + (x | 0)] !== 0) break; const gx = G(x - 5, z) - G(x + 5, z), gz = G(x, z - 5) - G(x, z + 5), g = Math.hypot(gx, gz) / 10; if (g < 0.10 || g > 1.1) break; const k = i ? 0.35 : 1; fx += (gx / g / 10 - fx) * k; fz += (gz / g / 10 - fz) * k;
            ph += turn * st; const s = Math.sin(ph) * wide * (g > 0.3 ? 1 : 0.5), l = Math.hypot(fx, fz) || 1, dx = (fx - fz * s) / l, dz = (fz + fx * s) / l, m = Math.hypot(dx, dz), nx = x + dx / m * st, nz = z + dz / m * st, ox = -dz / m * w, oz = dx / m * w; if (!i) { hx = ox; hz = oz; }
            cells[((z / OC) | 0) * OX + ((x / OC) | 0)].push(x - hx, G(x - hx, z - hz), z - hz, x + hx, G(x + hx, z + hz), z + hz, nx - ox, G(nx - ox, nz - oz), nz - oz, nx + ox, G(nx + ox, nz + oz), nz + oz, 0, deep, 0.55, w); total++; x = nx; z = nz; hx = ox; hz = oz; } }
        const data = new Float32Array(total * 16), at = []; let o = 0; for (const c of cells) { at.push([o / 16, c.length / 16]); data.set(c, o); o += c.length; } return (D.oldTracks = { data, at, total }); })();
      let oldG = null; const oldV = () => oldG || (oldG = (() => { gl.bindVertexArray(null); const b = buf(old.data); return { b, v: vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, b); for (let i = 0; i < 4; i++) attr(i, 3, 64, i * 12, 1); attr(4, 4, 64, 48, 1); }) }; })());
      function drawOld(x, z, reach) { const o = oldV(); let runs = 0, a0 = -1, n0 = 0; gl.bindVertexArray(o.v); gl.bindBuffer(gl.ARRAY_BUFFER, o.b);
        const go = () => { if (n0) { for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 64, a0 * 64 + i * 12); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, a0 * 64 + 48); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n0); runs++; } a0 = -1; n0 = 0; };
        for (let j = Math.max(0, Math.floor((z - reach) / OC)); j <= Math.min(Math.ceil(H_ / OC) - 1, Math.floor((z + reach) / OC)); j++) { for (let i = Math.max(0, Math.floor((x - reach) / OC)); i <= Math.min(OX - 1, Math.floor((x + reach) / OC)); i++) { const [a, n] = old.at[j * OX + i]; if (!n0) a0 = a; n0 += n; } go(); } return runs; }
      function trackMap(E) {
        if (dirtyN) { gl.bindBuffer(gl.ARRAY_BUFFER, res.trkB); const a = Math.min(dirtyN, TN - dirtyFrom); gl.bufferSubData(gl.ARRAY_BUFFER, dirtyFrom * 64, trk.data, dirtyFrom * 16, a * 16); if (dirtyN > a) gl.bufferSubData(gl.ARRAY_BUFFER, 0, trk.data, 0, Math.min(TN, dirtyN - a) * 16); }
        const nx = Math.round(E.x / 4) * 4, nz = Math.round(E.z / 4) * 4, all = nx !== cx || nz !== cz; if (!all && !dirtyN && !crw.fresh()) { if (mipAge && ++mipAge > 5) { gl.activeTexture(gl.TEXTURE11); gl.bindTexture(T, res.trkT); gl.generateMipmap(T); mipAge = 0; } return; }
        cx = nx; cz = nz; gl.activeTexture(gl.TEXTURE12); gl.bindTexture(T, null); gl.bindFramebuffer(gl.FRAMEBUFFER, res.trkF); gl.viewport(0, 0, TS, TS); if (all) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
        if (trk.n || crw.marks() || (old && all)) { const u = fpProg('trk').use(); gl.uniform3f(u.uRing, 0, 0, 0); gl.uniform4f(u.uTrkR, cx, cz, TR, 1); gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendEquation(gl.MAX); gl.bindVertexArray(res.trkV);
          const run = (from, n) => { if (n <= 0) return; gl.bindBuffer(gl.ARRAY_BUFFER, res.trkB); for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 64, from * 64 + i * 12); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, from * 64 + 48); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); };
          if (!trk.n) ; else if (all) run(0, trk.n); else { const a = Math.min(dirtyN, TN - dirtyFrom); run(dirtyFrom, a); run(0, dirtyN - a); }
          gl.bindBuffer(gl.ARRAY_BUFFER, res.trkB); for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 64, i * 12); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, 48);
          crw.stamp(u, all); if (old && all) { gl.uniform3f(u.uRing, 0, 0, 0); drawOld(cx, cz, TR); }
          gl.blendEquation(gl.FUNC_ADD); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null); dirtyN = 0; if (all || ++mipAge > 5) { gl.activeTexture(gl.TEXTURE11); gl.bindTexture(T, res.trkT); gl.generateMipmap(T); mipAge = 0; }
      }

      // ---- spray
      function emit(x, y, z, vx, vy, vz, size, life, kind) { const o = ps.head * 10, a = ps.x; a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = vx; a[o + 4] = vy; a[o + 5] = vz; a[o + 6] = 0; a[o + 7] = life; a[o + 8] = size; a[o + 9] = kind; ps.head = (ps.head + 1) % PN; }
      const g1 = () => rnd() + rnd() + rnd() - 1.5;
      function throwSnow(x, y, z, vx, vy, vz, spread, along, len2, k0 = 0.55) { const u = g1() * len2, big = rnd() < 0.42, k = k0 + 0.6 * rnd(), px = x + along[0] * u, pz = z + along[1] * u; emit(px, Math.max(y, G(px, pz)) + 0.02 + rnd() * 0.03, pz, vx * k + g1() * spread, Math.max(0.15, vy * k + (0.3 + g1()) * spread), vz * k + g1() * spread, big ? 0.05 + rnd() * 0.07 : 0.004 + rnd() * 0.008, big ? 0.45 + rnd() * 0.55 : 0.4 + rnd() * 0.6, big ? 1 : 0); }
      function spray(sk) {
        const s = sk.spray, p = sk.pose || {}, f0 = sk.feet[0], f1 = sk.feet[1], along = [Math.sin(f0.yaw), -Math.cos(f0.yaw)], push = 0.62 * Math.max(clamp(p.brake || 0, 0, 1), 0.7 * clamp(p.skid || 0, 0, 1)); // a skidding ski ploughs snow ahead of itself, a carving one leaves it behind
        if (s && s.amount > 0.01 && dt > 0 && !riding(sk)) { carry += Math.min(1, s.amount) * 620 * dt; while (carry >= 1) { carry--; throwSnow(s.x, s.y, s.z, (s.vx || 0) + vel[0] * push, s.vy || 0, (s.vz || 0) + vel[2] * push, 0.35 + 0.75 * s.amount, along, 0.5, 0.55 + 0.75 * push); } } else carry = 0;
        if (p.air) air = Math.max(air, p.airTime || 0.01); else { if (air > 0.22 && !riding(sk)) burst = Math.min(1, air / 1.1); air = 0; }
        if (burst) { const n = 50 + 170 * burst; for (let i = 0; i < n; i++) { const f = i & 1 ? f1 : f0, sd = rnd() < 0.5 ? -1 : 1, w = (0.7 + 1.9 * rnd()) * (0.5 + burst); throwSnow(f.x, f.y, f.z, vel[0] * 0.55 - along[1] * sd * w, 0.8 + 1.7 * burst * rnd(), vel[2] * 0.55 + along[0] * sd * w, 0.55, along, 0.75); } burst = 0; }
        const a = ps.x, d = ps.d; let n = 0; const dr = Math.exp(-dt * 1.1), db = Math.exp(-dt * 1.9);
        for (let i = 0; i < PN; i++) { const o = i * 10; if (a[o + 7] <= 0) continue; const t = (a[o + 6] += dt); if (t >= a[o + 7]) { a[o + 7] = 0; continue; } const big = a[o + 9], k = big ? db : dr;
          a[o + 3] = a[o + 3] * k + 0.5 * (1 - k); a[o + 4] = a[o + 4] * k - (big ? 2.4 : 7) * dt; a[o + 5] = a[o + 5] * k + 0.3 * (1 - k); a[o] += a[o + 3] * dt; a[o + 1] += a[o + 4] * dt; a[o + 2] += a[o + 5] * dt;
          const q = t / a[o + 7], gy = G(a[o], a[o + 2]); if (a[o + 1] < gy - 0.02) { if (big) { a[o + 1] = gy; a[o + 4] *= -0.1; } else { a[o + 7] = 0; continue; } }
          const w = n++ * 7; d[w] = a[o]; d[w + 1] = a[o + 1]; d[w + 2] = a[o + 2]; d[w + 3] = big ? a[o + 8] * (1 + 3.2 * Math.sqrt(q)) : a[o + 8]; d[w + 4] = big ? 0.46 * Math.min(1, q * 9) * (1 - q) * (1 - q * 0.4) : 0.9 * (1 - q * q); d[w + 5] = big; d[w + 6] = (i * 0.137) % 1; }
        ps.n = n;
      }

      // ---- the chair being ridden: taken out of the fleet and drawn with a moving bar
      function takeChair(f, sk) {
        const key = f.chair ?? f.seats;
        if (sk.mode === 'lift') liftT = lastT; else if (Math.abs(lastT - liftT) > 5) return; if (!f.c) return; const e = sk.eye; let best = -1, bd = 7; for (let i = 0; i < f.c; i++) { const o = i * 4, dy = f.data[o + 1] - e.y; if (dy < 0.4 || dy > 4.6) continue; const q = Math.hypot(f.data[o] - e.x, f.data[o + 2] - e.z); if (q < bd) { bd = q; best = i; } }
        if (best < 0 || (chair && chair.d <= bd)) return; const o = best * 4; chair = { d: bd, seats: f.seats, x: f.data[o], y: f.data[o + 1], z: f.data[o + 2], a: f.data[o + 3], bar: Math.max(clamp(sk.pose ? sk.pose.bar || 0 : 0, 0, 1), smooth(3.2, 6.8, bd)) }; // the bar comes up as the chair arrives and drops as it leaves
        f.c--; for (let k = 0; k < 4; k++) f.data[o + k] = f.data[f.c * 4 + k];
        if (!res.chairs[key] && NV.riderChair) { const c = NV.riderChair(f.seats, f.chair); if (c) res.chairs[key] = { frame: res.up(c.frame), bar: res.up(c.bar), hinge: c.hinge, open: c.open, m: M4(), b: M4() }; }
        const c = res.chairs[key]; if (!c) return; const s = Math.sin(chair.a), k = Math.cos(chair.a), m = c.m; m.set([k, 0, -s, 0, 0, 1, 0, 0, s, 0, k, 0, chair.x, chair.y, chair.z, 1]);
        const q = -c.open * (1 - smooth(0, 1, chair.bar)), cq = Math.cos(q), sq = Math.sin(q); mul(c.b, m, new Float32Array([1, 0, 0, 0, 0, cq, sq, 0, 0, -sq, cq, 0, 0, c.hinge[0], c.hinge[1], 1])); chair.c = c;
      }

      const eachDraw = (u, fp, shadow) => {
        for (const d of fp.draws || []) { if (d.shadowOnly && !shadow) continue; let g = res.mesh[d.mesh]; if (g === undefined) { const m = fp.meshes || (NV.bodyMeshes || {}); g = res.mesh[d.mesh] = m[d.mesh] ? res.up(m[d.mesh]) : null; } if (!g) continue; gl.uniformMatrix4fv(u.uM, false, d.m); gl.bindVertexArray(g.v); gl.drawElements(gl.TRIANGLES, g.n, gl.UNSIGNED_INT, 0); }
        if (chair && chair.c) for (const [g, m] of [[chair.c.frame, chair.c.m], [chair.c.bar, chair.c.b]]) { gl.uniformMatrix4fv(u.uM, false, m); gl.bindVertexArray(g.v); gl.drawElements(gl.TRIANGLES, g.n, gl.UNSIGNED_INT, 0); }
      };
      return {
        takeChair, remap() { cx = 1e9; }, clearTracks() { trk.n = trk.head = 0; dirtyN = 0; cx = 1e9; foot[0] = foot[1] = null; },
        begin(cam, t, fp) { if (!res) res = init(); chair = null; const e = fp.skier.eye; dt = clamp(t - lastT, 0, 0.1) / Math.max(1, fp.skier.timeScale || 1); lastT = t;
          if (last && dt > 0 && Math.hypot(e.x - last[0], e.z - last[2]) < 6) { const k = 1 - Math.exp(-dt * 12); for (let i = 0; i < 3; i++) vel[i] += (([e.x, e.y, e.z][i] - last[i]) / dt - vel[i]) * k; } else if (dt > 0) vel.fill(0); if (last && Math.hypot(e.x - last[0], e.z - last[2]) >= 6) foot[0] = foot[1] = null; if (!last || dt > 0) last = [e.x, e.y, e.z];
          const on = !riding(fp.skier); fpU[0] = 1; fpU[1] = 1; fpU[2] = G(e.x, e.z); fpU[3] = on ? (fp.skier.pose && fp.skier.pose.speed) || 0 : 0;
          leaveTracks(fp.skier); spray(fp.skier); const skis = fp.skier.pose && fp.skier.pose.skisOn; for (let i = 0; i < 2; i++) { const f = fp.skier.feet[i]; skU[i * 4] = f.x; skU[i * 4 + 1] = f.z; skU[i * 4 + 2] = Math.sin(f.yaw); skU[i * 4 + 3] = -Math.cos(f.yaw); skS[i] = Math.max(0, 1 - Math.max(0, f.y - G(f.x, f.z)) * 5); } skS[2] = skis ? 0.80 : 0.11; skS[3] = skis ? 0.040 : 0.045; },
        prepass(L, fp) {
          trackMap(fp.skier.eye);
          const e = fp.skier.eye, px = Math.floor(e.x / 4) * 4 + 2, pz = Math.floor(e.z / 4) * 4 + 2, key = px + ',' + pz; if (key !== patchKey) { patchKey = key; res.px = px; res.pz = pz; let k = 0; for (let j = 0; j <= res.pn; j++) for (let i = 0; i <= res.pn; i++) { const x = px - 14 + i * 0.25, z = pz - 14 + j * 0.25; res.patch[k++] = x; res.patch[k++] = G(x, z); res.patch[k++] = z; } gl.bindBuffer(gl.ARRAY_BUFFER, res.pB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, res.patch); }
          const R = chair ? 2.6 : 1.9, C = [e.x, e.y - 0.75, e.z], f = [-L.sun[0], -L.sun[1], -L.sun[2]], r = norm(cross(f, [0, 1, 0])), u = cross(r, f); viewFrom(pView, r, u, f, C); pProj.fill(0); pProj[0] = pProj[5] = 1 / R; pProj[10] = -1 / 120; pProj[15] = 1; mul(PM, pProj, pView);
          gl.bindFramebuffer(gl.FRAMEBUFFER, psF); gl.viewport(0, 0, PSM, PSM); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 2); const w = fpProg('bodyD').use(); gl.uniformMatrix4fv(w.uLightVP, false, PM); eachDraw(w, fp, true); gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null); },
        body(L, cam, t, casc, fp) { eachDraw(common(fpProg('body'), L, cam, t, casc), fp, false); },
        terrain(u, fp) { if (!fp) { gl.uniform4f(u.uPatch, 0, 0, 0, 0); gl.uniform4f(u.uTrkR, 0, 0, 1, 0); return; }
          gl.uniform4f(u.uTrkR, cx, cz, TR, 1); gl.uniform4fv(u['uSk[0]'], skU); gl.uniform4fv(u.uSkS, skS); gl.uniform4f(u.uPatch, 0, 0, 0, 0); gl.bindVertexArray(res.pV); gl.drawElements(gl.TRIANGLES, res.pI, gl.UNSIGNED_INT, 0); gl.uniform4f(u.uPatch, res.px, res.pz, 14, 1); },
        strips(L, cam, t, casc) { if (!trk.n) return; gl.uniform3f(common(fpProg('strip'), L, cam, t, casc).uRing, 0, 0, 0); gl.blendFunc(gl.DST_COLOR, gl.ZERO); gl.bindVertexArray(res.trkV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, trk.n); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); },
        before(L, cam, t, casc) { if (!old || !old.total || L.stars > 0.5) return; gl.uniform3f(common(fpProg('strip'), L, cam, t, casc).uRing, 0, 0, 0); gl.blendFunc(gl.DST_COLOR, gl.ZERO); drawOld(cam.x, cam.z, 430); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); },
        particles(L, cam, t, casc, R, U, hi) {
          if (ps.n) { gl.bindBuffer(gl.ARRAY_BUFFER, res.sprB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ps.d, 0, ps.n * 7); const u = common(fpProg('spray'), L, cam, t, casc); gl.uniform3fv(u.uR, R); gl.uniform3fv(u.uU, U); gl.bindVertexArray(res.sprV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, ps.n); }
          if (fpU[3] > 6) { const u = common(fpProg('stream'), L, cam, t, casc); gl.uniform3fv(u.uVel, vel); gl.bindVertexArray(empty); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, hi ? 420 : 200); } },
      };
    }

    // ---------- the crowd: other skiers, their contact shadows, tracks, spray and the bars of the chairs they ride
    function crowdView() {
      const B = NV.npcBody, G = engine.heightAt, NB = B ? B.BONES.length : 1, NS = B ? B.SLOTS.length : 1, META = NB * 3 + NS, TW = META + 3, ROW = TW * 4, rnd = rngOf(9), stats = { shown: 0, posed: 0, draws: 0, tris: 0, js: 0 };
      const RN = 16384, trk = D.crowdTracks || (D.crowdTracks = { data: new Float32Array(RN * 16), n: 0, head: 0 }), seenBy = D.crowdSeen || (D.crowdSeen = new Map()); // both survive a lost context
      const PN = 1100, ps = { d: new Float32Array(PN * 7), x: new Float32Array(PN * 10), n: 0, head: 0, live: 0 };
      const mat = B && new Float32Array(B.SLOTS.map((n) => (/goggle|lens|visor/i.test(n) ? 3 : /skin|face|hair|beard|nose|mouth|eye|blush|chin/i.test(n) ? 1 : /helmet|boot|ski|board|bind|shell/i.test(n) ? 2 : /pole|metal|steel|buckle/i.test(n) ? 4 : 0)));
      let P2 = null, res = null, on = false, list = [], cap = 0, data = null, dirtyFrom = 0, dirtyN = 0, lastT = 0, dt = 0, fr = 0, warned = false, hadShadow = false, n0 = 0, n1 = 0, nD = 0, nC = 0, nE = 0, nBlob = 0, blob = new Float32Array(12 * 256), busy = null, liftT = -99, eye = null, nearLift = false;
      const A = [], Bq = [], Dq = [], Cq = [], Eq = [], lent = {};
      const programs = () => P2 || (P2 = { body: program(VS_CROWD, FS_CROWD, `#define NBONE ${NB}\n#define NSLOT ${NS}\n#define META ${META}\n`), depth: program(VS_CROWDD, FS_DEPTH, '', true), blob: program(VS_BLOB, FS_BLOB), bar: program(VS_BAR, FS_MODEL), barD: program(VS_BAR, FS_DEPTH, '#define DEPTH\n') });
      if (B) { programs(); fpProg('strip'); fpProg('spray'); } // compiled along with everything else, so nobody's arrival makes the picture stall

      function init() {
        gl.bindVertexArray(null); const r = {};
        r.lods = B.lods.map((m) => { const vb = [m.pos, m.nrm, m.skin].map((d) => buf(d)), ib = buf(m.idx, EL), big = m.idx instanceof Uint32Array; return { n: m.idx.length, type: big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, v: vao(() => { vb.forEach((b, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); attr(i, i === 2 ? 4 : 3); }); gl.bindBuffer(EL, ib); }) }; });
        while (r.lods.length < 3) r.lods.push(r.lods[r.lods.length - 1]);
        r.blobB = buf(blob, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); r.blobV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2); gl.bindBuffer(gl.ARRAY_BUFFER, r.blobB); for (let i = 0; i < 3; i++) attr(1 + i, 4, 48, i * 16, 1); });
        r.trkB = buf(trk.data, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); r.trkV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, r.trkB); for (let i = 0; i < 4; i++) attr(i, 3, 64, i * 12, 1); attr(4, 4, 64, 48, 1); });
        r.sprB = buf(ps.d, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); r.sprV = vao(() => { gl.bindBuffer(gl.ARRAY_BUFFER, quad); attr(0, 2); gl.bindBuffer(gl.ARRAY_BUFFER, r.sprB); attr(1, 4, 28, 0, 1); attr(2, 3, 28, 16, 1); });
        r.tex = []; r.cap = 0; r.turn = 0; r.chair = {}; return r;
      }
      function room(n) { // rows of the float texture; three of them in turn, so that the driver never waits for the frame before
        if (n > cap || !data) { while (cap < n) cap = cap ? cap * 2 : 128; data = new Float32Array(cap * ROW); }
        if (res.cap !== cap) { for (const t of res.tex) gl.deleteTexture(t); res.tex = [0, 1, 2].map(() => tex(13, gl.RGBA32F, TW, cap, gl.RGBA, gl.FLOAT, null, { nearest: true })); res.cap = cap; }
      }

      // ---- tracks and flying snow
      function piece(ax, az, bx, bz, h0x, h0z, hx, hz, depth, scrape, w) {
        const o = trk.head * 16, d = trk.data; d[o] = ax - h0x; d[o + 2] = az - h0z; d[o + 3] = ax + h0x; d[o + 5] = az + h0z; d[o + 6] = bx - hx; d[o + 8] = bz - hz; d[o + 9] = bx + hx; d[o + 11] = bz + hz; for (let k = 0; k < 12; k += 3) d[o + k + 1] = G(d[o + k], d[o + k + 2]);
        d[o + 12] = 0; d[o + 13] = depth; d[o + 14] = scrape; d[o + 15] = w; if (!dirtyN) dirtyFrom = trk.head; if (dirtyN < RN) dirtyN++; trk.head = (trk.head + 1) % RN; trk.n = Math.min(RN, trk.n + 1);
      }
      const soft = (x, z) => { const c = engine.cls[(clamp(z, 0, H_ - 1) | 0) * W + (clamp(x, 0, W - 1) | 0)]; return c !== 2 && c !== 3 && c !== 4 && c !== 6; };
      function track(p, s, d) { // the same marks as the player's skis leave, in coarser pieces further away
        const go = p.mode === 'ski' || p.mode === 'unload' || (p.mode === 'queue' && d < 30); if (!go || p.air || (p.floor === p.floor && p.floor != null) || !p.feet || d > 130 || (p.fall && p.fall.stage)) { s.f0 = s.f1 = null; return; }
        const k = p.sk || {}, hw = 0.72 + 0.28 * clamp(p.p.h / 1.75, 0.4, 1.2), step = d < 40 ? 0.34 : 0.9, one = p.p.board;
        for (let i = 0; i < (one ? 1 : 2); i++) {
          const f = p.feet[i], key = i ? 'f1' : 'f0', q = s[key]; if (!f) continue; if (!q) { s[key] = { x: f.x, z: f.z, hx: 0, hz: 0, old: false }; continue; }
          const dx = f.x - q.x, dz = f.z - q.z, l2 = dx * dx + dz * dz; if (l2 < 0.0081) continue; const l = Math.sqrt(l2); if (l > 7) { s[key] = null; continue; }
          const mx = dx / l, mz = dz / l, side = Math.abs(Math.sin(f.yaw) * mz + Math.cos(f.yaw) * mx); if (l < lerp(step, step * 0.35, Math.min(1, side * 3))) continue;
          const ed = Math.min(1, Math.abs(k.edge || 0)), clean = clamp((k.carve || 0) * ed * 1.4, 0, 1) * (1 - smooth(0.05, 0.25, side)), w = hw * (lerp(0.037, 0.017, clean) * (one ? 2.6 : 1) + 0.74 * Math.max(0, side - 0.03)), hx = -mz * w, hz = mx * w, scrape = smooth(0.05, 0.3, side);
          if (soft(f.x, f.z)) piece(q.x, q.z, f.x, f.z, q.old ? q.hx : hx, q.old ? q.hz : hz, hx, hz, lerp(lerp(0.30, 0.85, ed), 0.46, scrape) * lerp(0.75, 1, hw), scrape, w); q.x = f.x; q.z = f.z; q.hx = hx; q.hz = hz; q.old = true;
        }
      }
      const g1 = () => rnd() + rnd() + rnd() - 1.5;
      function puff(x, y, z, vx, vy, vz, spread, big) { const o = ps.head * 10, a = ps.x; if (big == null) big = rnd() < 0.5; a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = vx + g1() * spread; a[o + 4] = Math.max(0.1, vy + (0.3 + g1()) * spread); a[o + 5] = vz + g1() * spread; a[o + 6] = 0; a[o + 7] = big ? 0.45 + rnd() * 0.6 : 0.35 + rnd() * 0.5; a[o + 8] = big ? 0.06 + rnd() * 0.09 : 0.005 + rnd() * 0.009; a[o + 9] = big ? 1 : 0; ps.head = (ps.head + 1) % PN; ps.live = 1; }
      function snowOf(p, s, d) {
        const f = p.fall, k = p.sk || {}, size = clamp(p.p.h / 1.75, 0.5, 1.15);
        if (f && !s.fell && d < 160) { const n = Math.round((26 + 5 * Math.min(12, Math.hypot(p.vx, p.vz))) * size); for (let i = 0; i < n; i++) { const a = rnd() * TAU, r = 0.4 + 1.9 * rnd(); puff(p.x + Math.cos(a) * 0.35 * size, p.y + 0.1 + rnd() * 0.5 * size, p.z + Math.sin(a) * 0.35 * size, p.vx * 0.5 + Math.cos(a) * r, 0.7 + 1.9 * rnd(), p.vz * 0.5 + Math.sin(a) * r, 0.5); } }
        s.fell = !!f; if (d > 75 || p.air) return; const v = Math.hypot(p.vx, p.vz); let q = 0;
        if (f) q = (f.stage === 'tumble' || f.stage === 'slide') && v > 1.2 ? 0.7 : 0; else if (p.mode === 'ski' && v > 4.2) q = clamp(Math.max((k.skid || 0) * 0.9, (k.brake || 0) * 1.1, Math.abs(k.edge || 0) * 0.55) * (v - 3.4) / 7, 0, 1); if (q < 0.1) { s.carry = 0; return; }
        s.carry = (s.carry || 0) + q * 95 * dt * (d < 35 ? 1 : 0.5); if (s.carry < 1) return; const e = k.edge || 0, out = e > 0.05 ? -1 : e < -0.05 ? 1 : rnd() < 0.5 ? -1 : 1, ft = (p.feet && p.feet[out > 0 ? 1 : 0]) || p, yaw = ft.yaw || p.yaw, sx = Math.cos(yaw) * out, sz = Math.sin(yaw) * out;
        while (s.carry >= 1) { s.carry--; const u = g1() * 0.5 * size, w = (0.7 + 1.5 * rnd()) * (0.5 + q); puff(ft.x + Math.sin(yaw) * u, G(ft.x, ft.z) + 0.03, ft.z - Math.cos(yaw) * u, p.vx * 0.45 + sx * w, 0.5 + 1.1 * q * rnd(), p.vz * 0.45 + sz * w, 0.32); }
      }
      function fly() { // the particles themselves, moved like the player's spray
        ps.n = 0; if (!ps.live) return; const a = ps.x, d = ps.d, dr = Math.exp(-dt * 1.1), db = Math.exp(-dt * 1.9); let n = 0;
        for (let i = 0; i < PN; i++) { const o = i * 10; if (a[o + 7] <= 0) continue; const t = (a[o + 6] += dt); if (t >= a[o + 7]) { a[o + 7] = 0; continue; } const big = a[o + 9], k = big ? db : dr; a[o + 3] = a[o + 3] * k + 0.5 * (1 - k); a[o + 4] = a[o + 4] * k - (big ? 2.4 : 7) * dt; a[o + 5] = a[o + 5] * k + 0.3 * (1 - k); a[o] += a[o + 3] * dt; a[o + 1] += a[o + 4] * dt; a[o + 2] += a[o + 5] * dt;
          const q = t / a[o + 7], gy = G(a[o], a[o + 2]); if (a[o + 1] < gy - 0.02) { if (big) { a[o + 1] = gy; a[o + 4] *= -0.1; } else { a[o + 7] = 0; continue; } }
          const w = n++ * 7; d[w] = a[o]; d[w + 1] = a[o + 1]; d[w + 2] = a[o + 2]; d[w + 3] = big ? a[o + 8] * (1 + 3.2 * Math.sqrt(q)) : a[o + 8]; d[w + 4] = big ? 0.46 * Math.min(1, q * 9) * (1 - q) * (1 - q * 0.4) : 0.9 * (1 - q * q); d[w + 5] = big; d[w + 6] = (i * 0.137) % 1; }
        ps.n = n; ps.live = n;
      }

      // ---- one person into the texture
      function pose(p, s, t, px) {
        const every = px > 40 ? 1 : px > 11 ? 2 : 4, due = !s.m || (fr + s.id) % every === 0 || s.mode !== p.mode || Math.abs(p.x - s.x) + Math.abs(p.z - s.z) > 3;
        if (due) { if (!s.m) s.m = new Float32Array(NB * 12); const e = clamp(t - s.t, 0, 0.25); s.t = t; NV.npcPose(p, t, e, s.m, s.lod); s.x = p.x; s.y = p.y; s.z = p.z; s.mode = p.mode; stats.posed++; }
        if (!s.pal || s.who !== p.p || p.mode !== s.palMode || (fr + s.id) % 40 === 0) { if (!s.pal) s.pal = new Float32Array(NS * 4); NV.npcPalette(p, s.pal); s.who = p.p; s.palMode = p.mode; }
      }
      function row(p, s, k, fade, px) {
        const o = k * ROW, d = data; d.set(s.m, o); const dx = p.x - s.x, dy = p.y - s.y, dz = p.z - s.z; if (dx || dy || dz) for (let i = 0, q = o + 3; i < NB; i++) { d[q] += dx; d[q + 4] += dy; d[q + 8] += dz; q += 12; } // between two poses the body only moves along
        d.set(s.pal, o + NB * 12); const m = o + META * 4, h = p.p.h; d[m] = p.x; d[m + 1] = s.g; d[m + 2] = p.z; d[m + 3] = fade; d[m + 4] = p.x; d[m + 5] = p.y + h * 0.5; d[m + 6] = p.z; d[m + 7] = clamp(3.4 / px, 1, 2.4); d[m + 8] = (s.id * 0.618) % 1; d[m + 9] = (p.p.look && p.p.look.pattern) || 0; d[m + 10] = h; d[m + 11] = 0;
      }
      function mark(x, y, z, a, ax, az, bx, bz, gx, gz, kind) { const o = nBlob * 12; if (o + 12 > blob.length) { const b = new Float32Array(blob.length * 2); b.set(blob); blob = b; } blob[o] = x; blob[o + 1] = y; blob[o + 2] = z; blob[o + 3] = a; blob[o + 4] = ax; blob[o + 5] = az; blob[o + 6] = bx; blob[o + 7] = bz; blob[o + 8] = gx; blob[o + 9] = gz; blob[o + 10] = kind; blob[o + 11] = 0; nBlob++; }

      function begin(cam, t, o, hi, L, fp) {
        const c = o.crowd, all = c && c.list, was = on; busy = null; nBlob = n0 = n1 = nD = nC = nE = 0; ps.n = 0; for (const k in lent) lent[k].c = 0;
        on = !!(all && all.length && B && NV.npcPose && NV.npcPalette && !warned); if (!on) { if (was) { trk.n = trk.head = dirtyN = 0; fpv.remap(); seenBy.clear(); } return; }
        const js = performance.now(); if (!res) res = init(); fr++; dt = clamp(t - lastT, 0, 0.1); lastT = t; stats.posed = stats.draws = stats.tris = 0; if (seenBy.size > all.length * 2 + 60) seenBy.clear(); eye = cam; if (fp && fp.skier.mode === 'lift') liftT = t; nearLift = fp && Math.abs(t - liftT) < 5.5;
        const far = hi ? 900 : 450, zoom = foc * canvas.height, near = hi ? 1 : 0.62, S = L.sun, flat = Math.hypot(S[0], S[2]) || 1, sx = -S[0] / flat, sz = -S[2] / flat, tan = S[1] / flat; A.length = Bq.length = Dq.length = Cq.length = Eq.length = 0;
        for (let i = 0; i < all.length; i++) {
          const p = all[i]; if (!p || p.hidden || !(p.x === p.x)) continue; const dx = p.x - cam.x, dy = p.y + 0.8 - cam.y, dz = p.z - cam.z, d2 = dx * dx + dy * dy + dz * dz; if (d2 > far * far) continue; const d = Math.sqrt(d2);
          let s = seenBy.get(p); if (!s) { s = { id: i, m: null, pal: null, t: t, x: 0, y: 0, z: 0, g: 0, lod: 1, f0: null, f1: null, fell: !!p.fall, carry: 0, mode: '' }; seenBy.set(p, s); }
          if (d < 160) { if (dt > 0) { track(p, s, d); snowOf(p, s, d); } } else s.f0 = s.f1 = null;
          const high = p.mode === 'lift' || p.air; const flo = p.floor === p.floor && p.floor != null; s.g = flo ? p.floor : d < 200 || high ? G(p.x, p.z) : p.y; const up = Math.max(0, p.y - s.g);
          // in view, or its shadow is
          let vis = true, cast = hi && d < 135; const cy = p.y + p.p.h * 0.5, len = cast ? Math.min(60, (up + 1.8) / tan) : 0, ex = p.x + sx * len, ez = p.z + sz * len, ey = cast ? cy - len * tan : 0;
          for (let j = 0; j < 6 && (vis || cast); j++) { const q = planes[j], a = q[0] * p.x + q[1] * cy + q[2] * p.z + q[3]; if (a < -1.7) { vis = false; if (cast && q[0] * ex + q[1] * ey + q[2] * ez + q[3] < -2) cast = false; } }
          if (!vis && !cast) continue; const px = (p.p.h * zoom) / Math.max(d, 0.3); s.px = px; s.d = d; s.p = p;
          if (s.lod === 0 ? px < 118 / near : px > 142 / near) s.lod = s.lod === 0 ? 1 : 0; else if (s.lod === 1 ? px < 36 / near : s.lod === 2 && px > 43 / near) s.lod = s.lod === 1 ? 2 : 1;
          (vis ? (s.lod === 0 ? A : s.lod === 1 ? Bq : cast ? Cq : Eq) : Dq).push(s);
          if (vis && up < 1.6 && d < 420) { // what the feet do to the light on the snow
            const e = 0.6, gx = flo ? 0 : (G(p.x + e, p.z) - G(p.x - e, p.z)) / (2 * e), gz = flo ? 0 : (G(p.x, p.z + e) - G(p.x, p.z - e)) / (2 * e), k = p.p.h / 1.75, y = s.g, fx = Math.sin(p.yaw), fz = -Math.cos(p.yaw), a = (1 - up / 1.6) * (1 - smooth(300, 420, d)), down = !!p.fall;
            mark(p.x, y, p.z, 0.62 * a, fx * 0.72 * k, fz * 0.72 * k, -fz * (down ? 0.62 : 0.40) * k, fx * (down ? 0.62 : 0.40) * k, gx, gz, 0);
            const l = Math.min(9, ((down ? 0.55 : 0.95) * p.p.h) / Math.max(0.12, tan + (gx * sx + gz * sz))), hl = Math.max(0.3, l * 0.5), w = 0.30 * (p.p.w || 1) * Math.max(0.7, k) + 0.0009 * d; mark(p.x + sx * hl, y + (gx * sx + gz * sz) * hl, p.z + sz * hl, 0.92 * a, sx * hl, sz * hl, -sz * w, sx * w, gx, gz, 1);
          }
          if (p.chair && d < 46 && NV.riderChair && !(nearLift && d < 9)) { if (!busy) busy = new Map(); let m = busy.get(p.chair.lift); if (!m) busy.set(p.chair.lift, (m = new Map())); m.set(p.chair.slot, Math.max(m.get(p.chair.slot) || 0, clamp((p.sk && p.sk.bar) || 0, 0, 1))); }
        }
        fly();
        n0 = A.length; n1 = Bq.length; nD = Dq.length; nC = Cq.length; nE = Eq.length; const n = n0 + n1 + nD + nC + nE; stats.shown = n0 + n1 + nC + nE;
        if (n) { room(n); let k = 0; try { for (const l of [A, Bq, Dq, Cq, Eq]) for (const s of l) { pose(s.p, s, t, s.px); row(s.p, s, k++, 1 - smooth(far * 0.82, far, s.d), s.px); } } catch (e) { if (!warned) console.error('crowd', e); warned = true; on = false; n0 = n1 = nD = nC = nE = 0; return; }
          res.turn = (res.turn + 1) % 3; gl.activeTexture(gl.TEXTURE13); gl.bindTexture(T, res.tex[res.turn]); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.texSubImage2D(T, 0, 0, 0, TW, n, gl.RGBA, gl.FLOAT, data); }
        if (dirtyN) { gl.bindBuffer(gl.ARRAY_BUFFER, res.trkB); const a = Math.min(dirtyN, RN - dirtyFrom); gl.bufferSubData(gl.ARRAY_BUFFER, dirtyFrom * 64, trk.data, dirtyFrom * 16, a * 16); if (dirtyN > a) gl.bufferSubData(gl.ARRAY_BUFFER, 0, trk.data, 0, (dirtyN - a) * 16); }
        if (!fp) dirtyN = 0; stats.js = performance.now() - js;
      }

      const drawRows = (u, lod, from, n) => { if (!n) return; const m = res.lods[lod]; gl.uniform1i(u.uRow, from); gl.bindVertexArray(m.v); gl.drawElementsInstanced(gl.TRIANGLES, m.n, m.type, 0, n); stats.draws++; stats.tris += (m.n / 3) * n; };
      const point = (from) => { gl.bindBuffer(gl.ARRAY_BUFFER, res.trkB); for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 64, from * 64 + i * 12); gl.vertexAttribPointer(4, 4, gl.FLOAT, false, 64, from * 64 + 48); };
      return {
        begin, stats, casting: () => on, fresh: () => on && dirtyN > 0, marks: () => on && trk.n > 0, clearTracks() { trk.n = trk.head = dirtyN = 0; for (const s of seenBy.values()) s.f0 = s.f1 = null; },
        still() { if (!res.smS) { res.smS = gl.createFramebuffer(); const z = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, z); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, SM, SM); gl.bindFramebuffer(gl.FRAMEBUFFER, res.smS); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, z); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); } return res.smS; },
        shadows(anew) { const n = n0 + n1 + nD + nC; if (!n && !hadShadow && !anew) return; hadShadow = n > 0;
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, res.smS); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, smF); gl.blitFramebuffer(0, 0, SM, SM, 0, 0, SM, SM, gl.DEPTH_BUFFER_BIT, gl.NEAREST); gl.bindFramebuffer(gl.FRAMEBUFFER, smF);
          if (n) { gl.viewport(0, 0, SM, SM); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); const u = programs().depth.use(); gl.uniformMatrix4fv(u.uLightVP, false, LVP); drawRows(u, 1, 0, n0 + n1); drawRows(u, 2, n0 + n1, nD + nC); gl.disable(gl.POLYGON_OFFSET_FILL); }
          gl.bindFramebuffer(gl.FRAMEBUFFER, null); },
        draw(L, cam, t, casc) { if (!on) return;
          if (nBlob) { gl.bindBuffer(gl.ARRAY_BUFFER, res.blobB); gl.bufferData(gl.ARRAY_BUFFER, blob.subarray(0, nBlob * 12), gl.DYNAMIC_DRAW); common(programs().blob, L, cam, t, casc); gl.enable(gl.BLEND); gl.depthMask(false); gl.blendFunc(gl.DST_COLOR, gl.ZERO); gl.bindVertexArray(res.blobV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, nBlob); gl.depthMask(true); gl.disable(gl.BLEND); stats.draws++; }
          if (!(n0 + n1 + nC + nE)) return; const u = common(programs().body, L, cam, t, casc); gl.uniform1fv(u['uMat[0]'], mat); drawRows(u, 0, 0, n0); drawRows(u, 1, n0, n1); if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE); drawRows(u, 2, n0 + n1 + nD, nC + nE); if (a2c) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); },
        stamp(u, all) { if (!on || !trk.n) return; gl.bindVertexArray(res.trkV); const run = (from, n) => { if (n > 0) { point(from); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); stats.draws++; } };
          if (all) { gl.uniform3f(u.uRing, 0, trk.head, trk.n < RN ? 0 : RN); run(0, trk.n); } else { const a = Math.min(dirtyN, RN - dirtyFrom); run(dirtyFrom, a); run(0, dirtyN - a); } point(0); dirtyN = 0; },
        strips(L, cam, t, casc) { if (!on || !trk.n) return; gl.uniform3f(common(fpProg('strip'), L, cam, t, casc).uRing, 0, trk.head, trk.n < RN ? 0 : RN); gl.blendFunc(gl.DST_COLOR, gl.ZERO); gl.bindVertexArray(res.trkV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, trk.n); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); stats.draws++; },
        particles(L, cam, t, casc, R, U) { if (!on || !ps.n) return; gl.bindBuffer(gl.ARRAY_BUFFER, res.sprB); gl.bufferSubData(gl.ARRAY_BUFFER, 0, ps.d, 0, ps.n * 7); const u = common(fpProg('spray'), L, cam, t, casc); gl.uniform3fv(u.uR, R); gl.uniform3fv(u.uU, U); if (!fpU[0]) gl.uniform4f(u.uFp, 0, 0, G(cam.x, cam.z), 0); gl.bindVertexArray(res.sprV); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, ps.n); stats.draws++; },

        // ---- chairs near you with people on them are taken out of the fleet and drawn with a bar that opens and closes
        riders: (f, p) => (busy && p.name != null && busy.get(p.name)) || null,
        lend(f, q, bar) { if (nearLift && Math.hypot(q.x - eye.x, q.z - eye.z) < 9) return false; const key = f.chair ?? f.seats; let c = lent[key];
          if (!c) { const m = NV.riderChair(f.seats, f.chair); if (!m) return false; c = lent[key] = { c: 0, d: new Float32Array(5 * 64), hinge: m.hinge, open: m.open, src: m, g: null }; }
          if (c.c >= 64) return false; const o = c.c++ * 5, d = c.d; d[o] = q.x; d[o + 1] = q.y; d[o + 2] = q.z; d[o + 3] = Math.PI - q.yaw; d[o + 4] = bar; return true; },
        sendChairs() { if (!on) return; gl.bindVertexArray(null); for (const k in lent) { const c = lent[k]; if (!c.c) continue;
          if (!c.g) { const a = c.src.frame, b = c.src.bar, na = a.pos.length / 3, nb = b.pos.length / 3, cat = (x, y) => { const r = new Float32Array(x.length + y.length); r.set(x); r.set(y, x.length); return r; }, id = new Uint32Array(a.idx.length + b.idx.length); id.set(a.idx); for (let i = 0; i < b.idx.length; i++) id[a.idx.length + i] = b.idx[i] + na;
            const vb = [cat(a.pos, b.pos), cat(a.nrm, b.nrm), cat(a.col, b.col), new Float32Array(na + nb).fill(1, na)].map((d) => buf(d)), ib = buf(id, EL), inst = buf(c.d, gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW); c.src = null;
            c.g = { n: id.length, inst, v: vao(() => { vb.forEach((b, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, b); attr(i, i === 3 ? 1 : 3); }); gl.bindBuffer(gl.ARRAY_BUFFER, inst); attr(4, 4, 20, 0, 1); attr(5, 1, 20, 16, 1); gl.bindBuffer(EL, ib); }) }; }
          gl.bindBuffer(gl.ARRAY_BUFFER, c.g.inst); gl.bufferSubData(gl.ARRAY_BUFFER, 0, c.d, 0, c.c * 5); } },
        chairs(L, cam, t, casc) { let u = null; for (const k in lent) { const c = lent[k]; if (!c.c) continue; if (!u) { if (L) u = common(programs().bar, L, cam, t, casc); else { u = programs().barD.use(); gl.uniformMatrix4fv(u.uLightVP, false, LVP); } } gl.uniform4f(u.uHinge, 0, c.hinge[0], c.hinge[1], c.open); gl.bindVertexArray(c.g.v); gl.drawElementsInstanced(gl.TRIANGLES, c.g.n, gl.UNSIGNED_INT, 0, c.c); stats.draws++; stats.tris += (c.g.n / 3) * c.c; } },
      };
    }

    // chairs face along a 3 m chord of rope, the same rule as the rider's seat in ski.js, so they swing smoothly past sharp rope bends
    const ra = [0, 0], rb = [0, 0], pose = {};
    function ropeXZ(p, d, out) { d = clamp(d, 0, p.len); let l = 1, h = p.s.length - 1; while (l < h) { const m = (l + h) >> 1; if (p.s[m] < d) l = m + 1; else h = m; } const a = p.pts[l - 1], b = p.pts[l], k = (d - p.s[l - 1]) / (p.s[l] - p.s[l - 1] || 1); out[0] = lerp(a[0], b[0], k); out[1] = lerp(a[2], b[2], k); }
    function moveChairs(t, fp) {
      for (const f of fleets) { f.c = 0; for (const p of f.paths) { const taken = crw.riders(f, p);
          if (p.m) { const m = p.m; for (let i = 0; i < m.n && f.c < 2048; i++) { m.pose(m.slotAt(i, t), pose); if (taken && taken.has(i) && crw.lend(f, pose, taken.get(i))) continue; const o = f.c++ * 4; f.data[o] = pose.x; f.data[o + 1] = pose.y; f.data[o + 2] = pose.z; f.data[o + 3] = Math.PI - pose.yaw; } continue; } // where ski.js seats the rider
          const n = Math.max(1, Math.floor(p.len / p.gap)), gap = p.len / n, off = (t * p.v) % gap; let j = 1;
          for (let i = 0; i < n && f.c < 2048; i++) { const d = off + i * gap; while (j < p.s.length - 1 && p.s[j] < d) j++; const a = p.pts[j - 1], b = p.pts[j], k = clamp((d - p.s[j - 1]) / (p.s[j] - p.s[j - 1] || 1), 0, 1), o = f.c++ * 4;
            f.data[o] = lerp(a[0], b[0], k); f.data[o + 1] = lerp(a[1], b[1], k); f.data[o + 2] = lerp(a[2], b[2], k); ropeXZ(p, d - 1.5, ra); ropeXZ(p, d + 1.5, rb); f.data[o + 3] = Math.atan2(rb[0] - ra[0], rb[1] - ra[1]); } }
        if (fp) fpv.takeChair(f, fp.skier); // the rider's own chair is drawn in detail instead
        if (f.c) { gl.bindBuffer(gl.ARRAY_BUFFER, f.ib); gl.bufferData(gl.ARRAY_BUFFER, f.data.subarray(0, f.c * 4), gl.DYNAMIC_DRAW); } }
    }
    const drawModels = () => { if (statics) { gl.bindVertexArray(statics.v); gl.vertexAttrib4f(4, 0, 0, 0, 0); gl.drawElements(gl.TRIANGLES, statics.n, gl.UNSIGNED_INT, 0); } gl.vertexAttrib1f(3, 0); for (const f of fleets) if (f.c) { gl.bindVertexArray(f.v); gl.drawElementsInstanced(gl.TRIANGLES, f.n, gl.UNSIGNED_INT, 0, f.c); } };

    // ---------- movers and rooms (contract: models.movers, models.interiors)
    const moving = (() => {
      const list = (models.movers || []).filter((m) => m && m.update), out = []; if (!list.length) return null;
      const p = { solid: program(VS_MOVER, FS_MOVER), glass: program(VS_MOVER, FS_MOVER, '#define GLASS\n'), depth: program(VS_MOVER, FS_DEPTH, '#define DEPTH\n') };
      const own = list.map(() => ({})), get = (i, key) => { let g = own[i][key]; if (g === undefined) { const m = list[i].meshes[key]; g = own[i][key] = m ? meshVao(m, null) : null; if (g) { let r = 0; const P3 = m.pos; for (let k = 0; k < P3.length; k += 3) r = Math.max(r, Math.hypot(P3[k], P3[k + 1], P3[k + 2])); g.r = r; g.glass = !!m.glass; g.cast = !m.glass && m.shadow !== false; } } return g; };
      list.forEach((m, i) => { for (const k of Object.keys(m.meshes || {})) get(i, k); });
      const paint = (u, glass) => { let n = 0; for (const d of out) { if (d.g.glass !== glass || !d.seen) continue; gl.uniformMatrix4fv(u.uM, false, d.m); if (u.uGy) gl.uniform1f(u.uGy, engine.heightAt(d.m[12], d.m[14])); gl.bindVertexArray(d.g.v); if (!d.g.emi) gl.vertexAttrib1f(3, 0); gl.drawElements(gl.TRIANGLES, d.g.n, gl.UNSIGNED_INT, 0); n += d.g.n / 3; stats.movers++; } return n; };
      return {
        begin(t, cam) { out.length = 0; stats.movers = 0; list.forEach((mv, i) => { let q = null; try { q = mv.update(t, cam); } catch (e) { if (!mv.bad) console.error('mover ' + mv.name, e); mv.bad = true; } for (const d of q || []) { const g = d && d.m && get(i, d.mesh); if (g) out.push({ g, m: d.m, seen: seen({ x: d.m[12], y: d.m[13], z: d.m[14] }, g.r) }); } }); },
        shadow() { const u = p.depth.use(); gl.uniformMatrix4fv(u.uLightVP, false, LVP); for (const d of out) if (d.g.cast) { gl.uniformMatrix4fv(u.uM, false, d.m); gl.bindVertexArray(d.g.v); gl.drawElements(gl.TRIANGLES, d.g.n, gl.UNSIGNED_INT, 0); } },
        solid(...a) { return out.some((d) => !d.g.glass && d.seen) ? paint(common(p.solid, ...a), false) : 0; },
        glass(...a) { return out.some((d) => d.g.glass && d.seen) ? paint(common(p.glass, ...a), true) : 0; }, // while blending is on
      };
    })();
    const roomsIn = (() => {
      const list = (models.interiors || []).filter((q) => q && q.mesh && q.mesh.idx && q.mesh.idx.length).map((q) => {
        const m = q.mesh, n = m.pos.length / 3, lit = new Float32Array(n * 3), P3 = m.pos, N3 = m.nrm, C3 = [0, 0, 0]; let r = 0; const lamps = q.lamps || [];
        for (let i = 0; i < n; i++) { const o = i * 3; let e = lamps.length ? 0.16 : 0.62; for (const [lx, ly, lz] of lamps) { const dx = lx - P3[o], dy = ly - P3[o + 1], dz = lz - P3[o + 2], d2 = dx * dx + dy * dy + dz * dz; if (d2 > 900) continue; const c = (dx * N3[o] + dy * N3[o + 1] + dz * N3[o + 2]) / Math.sqrt(d2 + 0.01); e += (Math.max(0, c) * 0.85 + 0.15) * 3.4 / (d2 + 2.5); } e = e / (1 + e * 0.32); lit[o] = e; lit[o + 1] = e * 0.92; lit[o + 2] = e * 0.78; for (let k = 0; k < 3; k++) C3[k] += P3[o + k] / n; }
        for (let i = 0; i < n; i++) r = Math.max(r, Math.hypot(P3[i * 3] - C3[0], P3[i * 3 + 1] - C3[1], P3[i * 3 + 2] - C3[2]));
        const g = meshVao(m, null); gl.bindVertexArray(g.v); buf(lit); attr(4, 3); gl.bindVertexArray(null); return { q, g, x: C3[0], y: C3[1], z: C3[2], r };
      });
      const p = list.length && program(VS_ROOM, FS_ROOM);
      return { inside: (c) => list.some((q) => q.q.inside && q.q.inside(c.x, c.y, c.z)),
        draw(L, cam, t, casc) { let u = null, tr = 0; for (const q of list) { if (Math.hypot(cam.x - q.x, cam.y - q.y, cam.z - q.z) > q.r + 160 || !seen(q)) continue; if (!u) u = common(p, L, cam, t, casc); gl.bindVertexArray(q.g.v); gl.drawElements(gl.TRIANGLES, q.g.n, gl.UNSIGNED_INT, 0); tr += q.g.n / 3; } return tr; } };
    })();

    function shadowPass(L, cam, F, fp) {
      const R = fp ? 60 : 85, fx = F[0], fz = F[2], fl = Math.hypot(fx, fz) || 1, ahead = (fp ? 34 : 58) * Math.min(1, fl * 1.5), cx = clamp(cam.x + (fx / fl) * ahead, 0, W - 1), cz = clamp(cam.z + (fz / fl) * ahead, 0, H_ - 1), cy = engine.heightAt(cx, cz), f = [-L.sun[0], -L.sun[1], -L.sun[2]], r = norm(cross(f, [0, 1, 0])), u = cross(r, f), tx = (2 * R) / SM, dot = (a) => a[0] * cx + a[1] * cy + a[2] * cz;
      const sn = fp ? tx * 48 : tx, a = Math.round(dot(r) / sn) * sn, b = Math.round(dot(u) / sn) * sn, c = dot(f), C = [0, 1, 2].map((k) => r[k] * a + u[k] * b + f[k] * c);
      if (cam.y - engine.heightAt(cam.x, cam.z) > 140) return [0, 0, 0, 0];
      const cr = crw.casting(); // the moving people go on top of a copy of everything else, every frame
      const key = (cr ? 'c' : '') + (fp ? 'f' : '') + curTime + '|' + a.toFixed(2) + '|' + b.toFixed(2); if (key === smKey && frame % 3) { if (cr) crw.shadows(false); return [C[0], C[1], C[2], R]; }
      const same = key === smKey; smKey = key; viewFrom(LV, r, u, f, C); LP.fill(0); LP[0] = LP[5] = 1 / R; LP[10] = -1 / 240; LP[14] = 0; LP[15] = 1; mul(LVP, LP, LV);
      if (!same) { for (const k of kinds) k.cS = 0; const I = D.inst;
        for (const q of D.cells) { const dx = q.x - C[0], dy = q.y - C[1], dz = q.z - C[2]; if (Math.abs(dx * r[0] + dy * r[1] + dz * r[2]) > R + q.r || Math.abs(dx * u[0] + dy * u[1] + dz * u[2]) > R + q.r || Math.abs(dx * f[0] + dy * f[1] + dz * f[2]) > 230) continue; for (let i = q.s; i < q.s + q.n; i++) push(kinds[I[i * 6 + 4]], 'listS', 'cS', i); }
        for (const k of kinds) upload(k, 'dynS', 'listS', 'cS'); }
      gl.bindFramebuffer(gl.FRAMEBUFFER, cr ? crw.still() : smF); gl.viewport(0, 0, SM, SM); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3);
      let w = P.treeD.use(); gl.uniformMatrix4fv(w.uLightVP, false, LVP); for (const k of kinds) if (k.cS) { gl.bindVertexArray(k.vaoS); gl.drawElementsInstanced(gl.TRIANGLES, k.n, gl.UNSIGNED_SHORT, 0, k.cS); }
      if (statics || fleets.length) { w = P.modelD.use(); gl.uniformMatrix4fv(w.uLightVP, false, LVP); drawModels(); crw.chairs(null); }
      if (moving) moving.shadow();
      gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindFramebuffer(gl.FRAMEBUFFER, null); if (cr) crw.shadows(true); return [C[0], C[1], C[2], R];
    }

    // Trees nearer than this are drawn as meshes. Thick forest on the big mountain brings it in, so that their number stays bounded.
    const CAP = Q === 1 ? 0 : 1100, hist = new Uint16Array(25);
    function meshRange(cam, o, hi) {
      const full = o.meshRange || (hi ? 200 : 95); if (!CAP || o.meshRange) return full; const I = D.inst; hist.fill(0);
      for (const c of D.cells) { const cx = c.x - cam.x, cz = c.z - cam.z; if (cx * cx + cz * cz > (full + c.r) * (full + c.r) || !seen(c)) continue; for (let i = c.s * 6, e = i + c.n * 6; i < e; i += 6) { const dx = I[i] - cam.x, dz = I[i + 2] - cam.z, d = dx * dx + dz * dz; if (d < full * full) hist[(Math.sqrt(d) * 0.125) | 0]++; } }
      let n = 0, k = 0; while (k < 25 && (n += hist[k]) <= CAP) k++; const want = Math.max(72, Math.min(full, k * 8)); mrNow = frame < 3 || Math.abs(want - mrNow) > 90 ? want : mrNow + clamp(want - mrNow, -2.5, 1.2); return mrNow; // eased: the cross-fade band slides instead of jumping
    }

    function sunMap(b) { return tex(3, gl.RGBA8, QW, QH, gl.RGBA, gl.UNSIGNED_BYTE, b, { mip: true, an: 2 }); }
    yield; bakes.day = sunMap(yield* bakeSun(D, LIGHT.day.sun, engine));
    function render(cam, t, opts) {
      const o = opts || {}, time = LIGHT[o.time] ? o.time : 'day', L = o.snow ? wet[time] || (wet[time] = overcast(LIGHT[time])) : LIGHT[time], hi = (o.quality || 'high') !== 'low';
      if ((hi ? 'high' : 'low') !== quality) quality = hi ? 'high' : 'low'; resize(); frame++; const js0 = performance.now();
      if (time !== curTime) { curTime = time; if (!bakes[time]) bakes[time] = sunMap(drain(bakeSun(D, L.sun, engine))); gl.activeTexture(gl.TEXTURE3); gl.bindTexture(T, bakes[time]); }
      const cyw = Math.cos(cam.yaw), syw = Math.sin(cam.yaw), cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), F = [syw * cp, sp, -cyw * cp], fp = o.fp && o.fp.skier ? o.fp : null, asp = canvas.width / canvas.height, th = Math.tan((cam.fov || Math.PI / 3) / 2), n = fp ? 0.2 : 0.5, fa = FAR;
      let R = [cyw, 0, syw], U = cross(R, F); if (cam.roll) { const c = Math.cos(cam.roll), s = Math.sin(cam.roll), r = R, u = U; R = [0, 1, 2].map((k) => r[k] * c - u[k] * s); U = [0, 1, 2].map((k) => u[k] * c + r[k] * s); }
      foc = cam.fov ? 0.5 / th : 0.866; near0 = n;
      viewFrom(V, R, U, F, [cam.x, cam.y, cam.z]); PR.fill(0); PR[0] = 1 / (th * asp); PR[5] = 1 / th; PR[10] = -(fa + n) / (fa - n); PR[11] = -1; PR[14] = (-2 * fa * n) / (fa - n); mul(viewProj, PR, V); cullPlanes();
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
      if (fp) fpv.begin(cam, t, fp, o, hi); else fpU.fill(0);
      crw.begin(cam, t, o, hi, L, fp); moveChairs(t, fp); crw.sendChairs(); if (moving) moving.begin(t, cam);
      const casc = hi ? shadowPass(L, cam, F, fp) : [0, 0, 0, 0]; if (fp) fpv.prepass(L, fp);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, canvas.width, canvas.height); gl.clear(gl.DEPTH_BUFFER_BIT | gl.COLOR_BUFFER_BIT);
      if (fp) { fpv.body(L, cam, t, casc, fp); }
      gl.depthRange(fp ? 0.02 : 0, DFAR);

      // models first (cheap, occlude the snow), then terrain front to back
      if (statics || fleets.length) { common(P.model, L, cam, t, casc); drawModels(); crw.chairs(L, cam, t, casc); }
      const indoors = roomsIn.inside(cam); let tris = (moving ? moving.solid(L, cam, t, casc) : 0) + roomsIn.draw(L, cam, t, casc);
      fpv.terrain(common(P.terrain, L, cam, t, casc), fp); const vis = [];
      for (const c of chunks) if (seen(c)) { c.d = Math.hypot(Math.max(0, Math.abs(cam.x - c.x) - CW / 2), Math.max(0, Math.abs(cam.z - c.z) - CD / 2), cam.y - c.y); vis.push(c); }
      vis.sort((a, b) => a.d - b.d); const t0 = performance.now(), d0 = hi ? 150 : 70, d1 = hi ? 520 : 300, d2 = Q === 1 ? 1e9 : hi ? 1700 : 600;
      for (const c of vis) { let l = c.d < d0 ? 0 : c.d < d1 ? 1 : c.d < d2 ? 2 : 3; if (!c.m[l]) { if (frame < 2 || performance.now() - t0 < (Q > 1 ? 2 : 5)) mesh(c, l); else while (!c.m[l]) l++; } if (!l) c.used = frame; gl.bindVertexArray(c.m[l].v); gl.drawElements(gl.TRIANGLES, ibs[l].n, gl.UNSIGNED_INT, 0); tris += ibs[l].n / 3; }
      if (fine > 60) { let w = null; for (const c of chunks) if (c.m[0] && c.used < frame - 30 && (!w || c.used < w.used)) w = c; if (w) { gl.deleteVertexArray(w.m[0].v); gl.deleteBuffer(w.m[0].vb); w.m[0] = null; fine--; } }
      crw.draw(L, cam, t, casc);
      if (ring) { common(P.ring, L, cam, t, casc); gl.bindVertexArray(ring.v); gl.drawElements(gl.TRIANGLES, ring.n, gl.UNSIGNED_INT, 0); }
      if (land) tris += land.draw(L, cam, t, casc, fp, V, th, asp);

      // trees: meshes near, impostors beyond
      const I = D.inst, MR = meshRange(cam, o, hi); for (const k of kinds) k.cV = 0; const runs = [];
      for (const c of D.cells) { if (!seen(c)) continue; const d = Math.hypot(c.x - cam.x, c.z - cam.z); if (c.thin && d > (hi ? 1700 : 1000)) continue; if (d - c.r < MR) for (let i = c.s; i < c.s + c.n; i++) { const dx = I[i * 6] - cam.x, dz = I[i * 6 + 2] - cam.z; if (dx * dx + dz * dz < MR * MR) push(kinds[I[i * 6 + 4]], 'listV', 'cV', i); }
        if (d + c.r > MR - 32) { const z = runs[runs.length - 1]; if (z && z[0] + z[1] === c.s) z[1] += c.n; else runs.push([c.s, c.n]); } }
      if (a2c) gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      let u = common(P.tree, L, cam, t, casc); gl.uniform1f(u.uMeshR, MR); let near = 0, far = 0;
      for (const k of kinds) if (k.cV) { upload(k, 'dyn', 'listV', 'cV'); gl.bindVertexArray(k.vaoV); gl.drawElementsInstanced(gl.TRIANGLES, k.n, gl.UNSIGNED_SHORT, 0, k.cV); near += k.cV; tris += k.cV * k.tris; }
      u = common(P.imp, L, cam, t, casc); gl.uniform1f(u.uMeshR, MR); gl.uniform1f(u.uKinds, NK); gl.uniform1i(u.uCon, conMask); gl.bindVertexArray(impVao); gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
      for (const [s, c] of runs) { gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 24, s * 24); gl.vertexAttribPointer(4, 2, gl.FLOAT, false, 24, s * 24 + 16); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, c); far += c; }
      if (a2c) gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);

      gl.depthRange(0, 1); u = common(P.sky, L, cam, t, casc); gl.uniform3fv(u.uR, R); gl.uniform3fv(u.uU, U); gl.uniform3fv(u.uF, F); gl.uniform2f(u.uTan, th * asp, th); gl.bindVertexArray(empty); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthRange(fp ? 0.02 : 0, DFAR);

      gl.enable(gl.BLEND); gl.depthMask(false); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      if (ALPINE) fpv.before(L, cam, t, casc);
      if (fp) fpv.strips(L, cam, t, casc);
      crw.strips(L, cam, t, casc);
      if (o.trailLines && rib) { common(P.rib, L, cam, t, casc); gl.bindVertexArray(rib.v); gl.drawElements(gl.TRIANGLES, rib.n, gl.UNSIGNED_INT, 0); }
      if (lineVao) { common(P.line, L, cam, t, casc); gl.bindVertexArray(lineVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lineN); }
      if (glowVao && L.lamps > 0) { common(P.glow, L, cam, t, casc); gl.blendFunc(gl.ONE, gl.ONE); gl.bindVertexArray(glowVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lampN); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
      if (o.snow && !indoors) { common(P.flake, L, cam, t, casc); gl.bindVertexArray(empty); gl.drawArrays(gl.POINTS, 0, hi ? 16000 : 6000); }
      crw.particles(L, cam, t, casc, R, U); if (moving) tris += moving.glass(L, cam, t, casc);
      if (fp && !indoors) { fpv.particles(L, cam, t, casc, R, U, hi); }
      gl.depthRange(0, 1);
      gl.depthMask(true); gl.disable(gl.BLEND); gl.bindVertexArray(null);
      stats.near = near; stats.far = far; stats.tris = tris; stats.chunks = vis.length; stats.impostorDraws = runs.length; stats.meshRange = MR; stats.js = performance.now() - js0; stats.crowd = crw.stats;
    }
    function resize() { const d = Math.min(window.devicePixelRatio || 1, quality === 'high' ? 1.75 : 1), w = Math.max(1, Math.round((canvas.clientWidth || canvas.width) * d)), h = Math.max(1, Math.round((canvas.clientHeight || canvas.height) * d)); if (canvas.clientWidth && (canvas.width !== w || canvas.height !== h)) { canvas.width = w; canvas.height = h; } }
    return { render, resize, viewProj, stats, a2c, clearTracks: () => { fpv.clearTracks(); crw.clearTracks(); }, sim: (t, fp, cam, o) => { if (fp) fpv.begin(null, t, fp); if (cam) crw.begin(cam, t, o || {}, true, LIGHT[curTime || 'day'], fp); } };
  }

  function* start(canvas, world, engine, models) {
    models = models || {};
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: true, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL 2 is not available. Use a current browser and turn on hardware acceleration.');
    W = engine.W || 2000; H_ = engine.D || 2000; Q = W * H_ > 5e6 ? 2 : 1; QW = W / Q; QH = H_ / Q;
    const D = yield* prepare(world, engine, models), viewProj = new Float32Array(16); let core = yield* build(canvas, gl, D, world, engine, models), lost = false;
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { core = drain(build(canvas, gl, D, world, engine, models)); lost = false; });
    return { viewProj, gl, get stats() { return core.stats; }, resize: () => core.resize(), clearTracks: () => core.clearTracks(), sim: (t, fp, cam, o) => core.sim(t, fp, cam, o), render(c, t, o) { if (lost) return; core.render(c, t, o); viewProj.set(core.viewProj); } };
  }
  NV.createRenderer = (...a) => drain(start(...a));
  // the same in small pieces, so that the page keeps painting. tell(0..1) is optional and only a rough measure
  NV.createRendererAsync = async (canvas, world, engine, models, tell) => {
    const g = start(canvas, world, engine, models), rest = () => new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); ok(); }; c.port2.postMessage(0); });
    let t = performance.now(), n = 0; for (;;) { const r = g.next(); if (r.done) return r.value; if (NV.rendererLog) NV.rendererLog(performance.now() - t); if (performance.now() - t > 24) { if (tell) tell(1 - Math.exp(-++n / 60)); await rest(); t = performance.now(); } }
  };
})();
