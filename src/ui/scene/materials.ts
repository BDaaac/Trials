// Шейдеры зала. Все цвета считаются сразу в sRGB: это рисунок, а не физический свет.
import * as THREE from 'three';

export const INK = '#08090d';
export const ACCENTS = ['#ff007f', '#00d9f5', '#ffdb00'] as const;

/** Общие для всех материалов значения: один объект, обновляется раз в кадр. */
export interface Shared {
  uTime: THREE.IUniform<number>;
  uMotion: THREE.IUniform<number>;
  uSoft: THREE.IUniform<number>;
  uDpr: THREE.IUniform<number>;
  uRes: THREE.IUniform<THREE.Vector2>;
  uHatch: THREE.IUniform<THREE.Texture | null>;
  /** Горит ли трибуна: 0 — участника нет. */
  uLit: THREE.IUniform<number[]>;
  /** Кто говорит: подсветка его трибуны ярче. */
  uTalk: THREE.IUniform<number[]>;
}

export const makeShared = (): Shared => ({
  uTime: { value: 0 }, uMotion: { value: 1 }, uSoft: { value: 0 }, uDpr: { value: 1 },
  uRes: { value: new THREE.Vector2(1, 1) }, uHatch: { value: null },
  uLit: { value: [1, 1, 1] }, uTalk: { value: [0, 0, 0] },
});

const NOISE = /* glsl */ `
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),u.x),mix(h21(i+vec2(0,1)),h21(i+1.),u.x),u.y); }
`;

/** Весы правосудия: расстояние со знаком, p примерно в -1..1. */
const SCALES = /* glsl */ `
float seg(vec2 p,vec2 a,vec2 b){ vec2 q=p-a,d=b-a; return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.)); }
float scalesSdf(vec2 p){
  p.x=abs(p.x);
  float d=max(p.x-(.035+.03*smoothstep(.1,-.6,p.y)),abs(p.y)-.62);           // стойка
  d=min(d,length(p-vec2(0.,.70))-.085);
  d=min(d,max(p.x-.04,abs(p.y-.84)-.09+p.x*2.));                              // шпиль
  float by=.56-.10*p.x*p.x+.05*smoothstep(.55,.72,p.x);
  d=min(d,max(abs(p.y-by)-.038,p.x-.74));                                     // коромысло
  d=min(d,length(p-vec2(.74,.53))-.05);
  d=min(d,seg(p,vec2(.72,.50),vec2(.44,-.14))-.014);
  d=min(d,seg(p,vec2(.72,.50),vec2(1.0,-.14))-.014);
  vec2 c=p-vec2(.72,-.14); d=min(d,max(length(c*vec2(1.,1.35))-.33,c.y));     // чаша
  d=min(d,max(p.x-.26-.25*smoothstep(-.60,-.74,p.y),abs(p.y+.69)-.065));      // основание
  d=min(d,max(p.x-.56,abs(p.y+.80)-.05));
  return d;
}
`;

const COMMON = /* glsl */ `
precision highp float;
uniform float uTime,uMotion,uSoft,uDpr; uniform vec2 uRes; uniform sampler2D uHatch;
uniform float uLit[3]; uniform float uTalk[3];
const vec3 INK=vec3(.031,.035,.051);
const vec3 PINK=vec3(1.,.0,.5);
${NOISE}
vec3 accentOf(float i){ return i<.5?vec3(1.,.0,.5):i<1.5?vec3(0.,.85,.96):i<2.5?vec3(1.,.86,0.):PINK; }
float litOf(float i){ return i<.5?uLit[0]:i<1.5?uLit[1]:i<2.5?uLit[2]:1.; }
float talkOf(float i){ return i<.5?uTalk[0]:i<1.5?uTalk[1]:i<2.5?uTalk[2]:.4; }

// Гравюрная штриховка. Плитка хранит поле расстояний до штриха, порог даёт толщину линии.
float inkOf(vec4 f,float dark){
  float a=1.-smoothstep(-.10,.10,f.r-(.10+.42*dark)); a*=smoothstep(.16,.34,dark);
  float b=1.-smoothstep(-.10,.10,f.g-(.06+.40*dark)); b*=smoothstep(.46,.64,dark);
  float c=1.-smoothstep(-.10,.10,f.b-(.10+.46*dark)); c*=smoothstep(.70,.86,dark);
  return 1.-(1.-a)*(1.-b)*(1.-c);
}
float hatch(vec2 p,float dark){
  float px=max(length(fwidth(p))*.7071,1e-6);
  float l=-log2(px*108.*uDpr), k=floor(l), t=smoothstep(.3,.7,l-k);
  float lod=log2(512.*px)+k;
  return .42*mix(inkOf(textureLod(uHatch,p*exp2(k),max(lod,0.)),dark),
             inkOf(textureLod(uHatch,p*exp2(k+1.),max(lod+1.,0.)),dark),t);
}
float line(float d,float px){ float w=max(fwidth(d),1e-5); return 1.-smoothstep(px*uDpr-.6,px*uDpr+.6,d/w); }
float fill(float d){ float w=max(fwidth(d),1e-5); return 1.-smoothstep(-w,w,d); }
float halftone(float dark,float cell){
  vec2 q=mat2(.867,-.498,.498,.867)*gl_FragCoord.xy/(cell*uDpr);
  float r=sqrt(clamp(dark,0.,1.))*.72, d=length(fract(q)-.5), aa=.9/(cell*uDpr);
  return 1.-smoothstep(r-aa,r+aa,d);
}
// Бумага: зерно и волокна поверх готового цвета, одинаково для зала и героев.
vec3 paper(vec3 c){
  vec2 f=gl_FragCoord.xy/uDpr;
  float g=(texture2D(uHatch,f*vec2(.0021,.0019)).a-.5)*.03;
  return c*(1.+g)+g*.05;
}
`;

const shared = (s: Shared, extra: Record<string, THREE.IUniform> = {}) => ({ ...s, ...extra }) as Record<string, THREE.IUniform>;

// ---------- Разовое запекание текстур ----------

const QUAD_VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

export function bake(
  r: THREE.WebGLRenderer, w: number, h: number, frag: string,
  uniforms: Record<string, THREE.IUniform> = {}, repeat = false,
): THREE.WebGLRenderTarget {
  const rt = new THREE.WebGLRenderTarget(w, h, {
    depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    wrapS: repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping, wrapT: repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping,
    anisotropy: Math.min(8, r.capabilities.getMaxAnisotropy()),
  });
  const mat = new THREE.ShaderMaterial({ vertexShader: QUAD_VERT, fragmentShader: `precision highp float; varying vec2 vUv;\n${frag}`, uniforms, depthTest: false, depthWrite: false });
  const geo = new THREE.PlaneGeometry(2, 2);
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  scene.add(mesh);
  r.setRenderTarget(rt);
  r.render(scene, new THREE.Camera());
  r.setRenderTarget(null);
  mat.dispose();
  geo.dispose();
  return rt;
}

/** Плитка штрихов 512: r, g, b — три направления, a — волокна бумаги. Бесшовная. */
export const HATCH_FRAG = /* glsl */ `
float h(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float pn(vec2 p,vec2 n){ vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
  return mix(mix(h(mod(i,n)),h(mod(i+vec2(1,0),n)),u.x),mix(h(mod(i+vec2(0,1),n)),h(mod(i+1.,n)),u.x),u.y); }
float stroke(vec2 u,vec2 k,float s){
  float f=dot(u,k)+(pn(u*4.+s,vec2(4.))-.5)*.55+(pn(u*13.+s*3.,vec2(13.))-.5)*.16;
  float w=abs(fract(f)-.5)*2.;
  // Нажим меняется вдоль штриха: линия начинается тонко и обрывается.
  return clamp(w+(pn(u*9.+s*5.,vec2(9.))-.5)*.75+(pn(u*40.+s,vec2(40.))-.5)*.18,0.,1.);
}
void main(){
  float fib=pn(vUv*vec2(12.,96.),vec2(12.,96.))*.5+pn(vUv*vec2(128.),vec2(128.))*.3+pn(vUv*6.,vec2(6.))*.2;
  gl_FragColor=vec4(stroke(vUv,vec2(19.,9.),1.),stroke(vUv,vec2(14.,-15.),2.),stroke(vUv,vec2(5.,23.),3.),fib);
}`;

/** Увеличивает нарисованную стену вдвое и возвращает чернильным линиям резкость. */
export const WALL_FRAG = /* glsl */ `
uniform sampler2D uSrc; uniform vec2 uTexel;
vec3 cub(vec2 uv){ // Catmull-Rom за девять выборок
  vec2 p=uv/uTexel, c=floor(p-.5)+.5, f=p-c, f2=f*f, f3=f2*f;
  vec2 w0=-.5*f+f2-.5*f3, w1=1.-2.5*f2+1.5*f3, w2=.5*f+2.*f2-1.5*f3, w3=-.5*f2+.5*f3, w12=w1+w2;
  vec2 a=(c-1.)*uTexel, b=(c+w2/w12)*uTexel, d=(c+2.)*uTexel;
  vec3 s=texture2D(uSrc,a).rgb*w0.x*w0.y+texture2D(uSrc,vec2(b.x,a.y)).rgb*w12.x*w0.y+texture2D(uSrc,vec2(d.x,a.y)).rgb*w3.x*w0.y
        +texture2D(uSrc,vec2(a.x,b.y)).rgb*w0.x*w12.y+texture2D(uSrc,b).rgb*w12.x*w12.y+texture2D(uSrc,vec2(d.x,b.y)).rgb*w3.x*w12.y
        +texture2D(uSrc,vec2(a.x,d.y)).rgb*w0.x*w3.y+texture2D(uSrc,vec2(b.x,d.y)).rgb*w12.x*w3.y+texture2D(uSrc,d).rgb*w3.x*w3.y;
  return clamp(s,0.,1.);
}
vec3 ring(vec2 uv,float r){ vec2 e=uTexel*r; return .25*(texture2D(uSrc,uv+vec2(e.x,e.y)).rgb+texture2D(uSrc,uv+vec2(-e.x,e.y)).rgb
  +texture2D(uSrc,uv+vec2(e.x,-e.y)).rgb+texture2D(uSrc,uv-e).rgb); }
void main(){
  vec3 c=cub(vUv), b=ring(vUv,1.3), w=ring(vUv,2.6);
  vec3 s=c+(c-b)*.55;
  float d=dot(b-c,vec3(.3,.59,.11))+.5*dot(w-b,vec3(.3,.59,.11));
  s=mix(s,vec3(.031,.035,.051),smoothstep(.03,.14,d)*.6);    // тёмная линия на светлом — тушь
  gl_FragColor=vec4(clamp(s,0.,1.),1.);
}`;

/** Пол: логарифмически-полярная клетка, латунные кольца, весы и медальон ворона. Радиус текстуры — 14. */
export const FLOOR_FRAG = /* glsl */ `
uniform sampler2D uHatch; uniform float uSize;
${NOISE}
${SCALES}
float aa(float d,float w){ return 1.-smoothstep(-w,w,d); }
float strokeTex(vec2 p,float dark){ vec4 f=texture2D(uHatch,p);
  float a=(1.-smoothstep(-.12,.12,f.r-(.1+.42*dark)))*smoothstep(.12,.3,dark);
  float b=(1.-smoothstep(-.12,.12,f.g-(.06+.4*dark)))*smoothstep(.45,.65,dark);
  return 1.-(1.-a)*(1.-b); }
void main(){
  vec2 p=(vUv-.5)*28.; float px=28./uSize, r=length(p), an=atan(p.x,-p.y);
  vec3 ink=vec3(.031,.035,.051), light=vec3(.86,.80,.79), dark=vec3(.115,.105,.135), brass=vec3(.79,.62,.34);
  float n=56., s=an/6.2831853*n, k=log(max(r,.01)/2.47)*n/6.2831853;
  vec2 cell=floor(vec2(s,k)), f=fract(vec2(s,k));
  float side=r*6.2831853/n, chk=mod(cell.x+cell.y,2.);
  float edge=min(min(f.x,1.-f.x),min(f.y,1.-f.y))*side;
  float id=h21(cell+3.);
  vec3 c=mix(dark*(.8+.5*id),light*(.86+.18*id),chk);
  // прожилки мрамора
  float vein=abs(vnoise(p*1.3+vnoise(p*3.1)*1.7)-.5);
  c=mix(c,mix(vec3(.36,.32,.40),vec3(.52,.44,.46),chk),(1.-smoothstep(0.,.035,vein))*.55);
  float shade=chk>.5?.20+.34*id:.55;
  float hx=strokeTex(p*.9+h21(cell)*3.,shade+.22*(1.-smoothstep(0.,.30,edge)));
  c=mix(c,chk>.5?vec3(.36,.29,.34):ink,hx*(chk>.5?.42:.75));
  c=mix(c,vec3(.33,.29,.36),(1.-chk)*strokeTex(p.yx*.8+.3,.20)*.30);
  c=mix(c,ink,1.-smoothstep(.018,.018+px*1.5,edge));

  // центральный диск
  float disc=aa(r-2.25,px);
  vec3 dc=vec3(.095,.088,.115); dc=mix(dc,vec3(.30,.25,.34),(1.-smoothstep(0.,.02,vein))*.6);
  dc=mix(dc,ink,strokeTex(p*.7,.5)*.7);
  float ticks=step(.5,fract(an/6.2831853*36.))*aa(abs(r-2.02)-.085,px);
  dc=mix(dc,light*.82,ticks);
  c=mix(c,dc,disc);

  // широкая полоса с лучами вокруг трибун и внешние пояса
  float belt=aa(abs(r-5.25)-.28,px)+aa(abs(r-10.6)-.42,px);
  float bk=floor(an/6.2831853*(r<8.?72.:120.)), bt=mod(bk,3.);
  vec3 bc=mix(vec3(.12,.105,.14),brass*.82,step(bt,.5)); bc=mix(bc,ink,strokeTex(p*.8,.42)*.75);
  c=mix(c,bc,clamp(belt,0.,1.));

  // медальон ворона перед кафедрой общего плана
  vec2 m=p-vec2(0.,-8.05); float mr=length(m), ma=atan(m.x,m.y);
  float med=aa(mr-1.55,px); vec3 mc=mix(vec3(.10,.09,.12),ink,strokeTex(p*.7,.5)*.7);
  float gear=mr-(.98+.10*smoothstep(-.25,.25,cos(ma*14.)));
  float g=aa(gear,px)*(1.-aa(mr-.72,px));
  vec2 cr=m-vec2(0.,.02); float crown=max(abs(cr.x)-.46,abs(cr.y+.05)-.30);
  crown=max(crown,cr.y-(.02+.26*abs(fract(cr.x*3.26+.5)-.5)*2.));
  g=max(g,aa(crown,px)*(1.-aa(abs(cr.y+.22)-.018,px)));
  mc=mix(mc,brass*(1.05-.5*strokeTex(p*.9,.45)),g);
  c=mix(c,mc,med);

  // латунные кольца с чернильным краем
  float R=min(min(abs(r-2.25)-.055,abs(r-2.45)-.03),min(abs(r-4.94)-.045,abs(r-5.56)-.045));
  R=min(R,min(abs(r-10.14)-.06,abs(r-11.06)-.06)); R=min(R,min(abs(mr-1.55)-.06,abs(mr-1.32)-.025));
  R=min(R,abs(r-1.80)-.024);
  c=mix(c,ink,aa(R-.028,px));
  c=mix(c,brass*(.82+.36*vnoise(vec2(an*22.,r*3.)))*(1.-.45*strokeTex(p*1.1,.4)),aa(R,px));
  c=mix(c,ink,smoothstep(11.2,13.5,r)*.6);

  // тень под трибунами
  for(int i=0;i<3;i++){ float a=float(i)*2.0943951; vec2 q=p-3.4*vec2(sin(a),cos(a)*1.);
    c*=1.-.72*(1.-smoothstep(1.0,1.75,length(q))); }

  // альфа: светящиеся весы, цвет накладывается во время показа
  float sc=scalesSdf(vec2(p.x,p.y-.06)/1.30)*1.30;
  float glow=mix(.5*exp(-max(sc,0.)*6.),.6+.4*clamp(-sc/.045,0.,1.),aa(sc,px));
  gl_FragColor=vec4(c,glow);
}`;

// ---------- Материалы зала ----------

export function wallMaterial(s: Shared, map: THREE.Texture | null): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: shared(s, { uMap: { value: map }, uHas: { value: map ? 1 : 0 } }),
    vertexShader: /* glsl */ `varying vec2 vUv; varying float vD;
      void main(){ vUv=uv; vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: /* glsl */ `${COMMON}
      varying vec2 vUv; varying float vD; uniform sampler2D uMap; uniform float uHas;
      void main(){
        // Каждая вторая копия отражена: стык всегда совпадает.
        float cell=floor(vUv.x*6.); vec2 q=vec2(fract(vUv.x*6.),vUv.y); if(mod(cell,2.)>.5) q.x=1.-q.x;
        vec2 g=vec2(vUv.x*6.,vUv.y); vec3 c=mix(vec3(.10,.09,.14),textureGrad(uMap,q,dFdx(g),dFdy(g)).rgb,uHas);
        float glass=smoothstep(.10,.34,min(c.g,c.b)-c.r);
        c=mix(c*1.06+vec3(.012,.008,.030),c*vec3(.95,1.16,1.18)+vec3(0.,.02,.04),glass);
        float dark=1.-dot(c,vec3(.3,.59,.11));
        c=mix(c,vec3(.07,.05,.13),halftone(smoothstep(.45,1.,dark)*.42,5.)*.30*(1.-glass));
        c=mix(c,vec3(.0,.35,.55),halftone(.30,5.)*.22*glass);
        // Голубой свет витража ложится на камень вокруг окна.
        float win=exp(-2.6*length((q-vec2(.5,.60))*vec2(1.5,1.)));
        float warm=smoothstep(.03,.15,c.g-c.b), rose=smoothstep(.10,.30,c.r-c.g)*(1.-warm);
        c+=(vec3(.0,.11,.20)*win*(.35+1.2*dot(c,vec3(.33)))+vec3(.0,.012,.035))*(1.-glass)*(1.-warm)*(1.-rose);
        c=mix(c,c*vec3(1.10,1.0,.84),warm); c=mix(c,c*vec3(1.18,.66,1.0),rose);
        c=mix(c*vec3(.60,.48,.84),c*vec3(1.02,.92,1.10),glass);
        gl_FragColor=vec4(paper(c),1.);
      }`,
  });
}

export function floorMaterial(s: Shared, map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared(s, { uMap: { value: map }, uWall: { value: null }, uHas: { value: 0 } }),
    vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vP;
      void main(){ vUv=uv; vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: /* glsl */ `${COMMON}
      varying vec2 vUv; varying vec3 vP; uniform sampler2D uMap,uWall; uniform float uHas;
      void main(){
        vec4 t=texture2D(uMap,vUv); vec3 c=t.rgb;
        c=mix(c,vec3(dot(c,vec3(.33))),.4)*vec3(.40,.32,.56);
        // Полированный камень: витраж напротив отражается полосой.
        vec3 v=normalize(vP-cameraPosition); float fr=pow(1.-abs(v.y),5.);
        vec2 d=normalize(v.xz); float b=dot(vP.xz,d), tt=-b+sqrt(max(b*b-dot(vP.xz,vP.xz)+256.,0.));
        vec2 h=vP.xz+d*tt; float y=tt*abs(v.y)/max(length(v.xz),1e-3);
        float az=atan(h.x,-h.y)/6.2831853*6.+.5; vec2 q=vec2(abs(mod(az+1.,2.)-1.),clamp(y/11.2,0.,1.));
        vec3 rf=textureLod(uWall,q,3.5).rgb*uHas;
        float glass=smoothstep(.08,.3,min(rf.g,rf.b)-rf.r);
        c+=vec3(.0,.42,.52)*glass*(.10+.55*fr)*(.35+.65*dot(c,vec3(.33)));
        // Розовые пятна прожекторов и подсветка трибун.
        for(int i=0;i<6;i++){ float a=(float(i)+.5)*1.0471976+.24; vec2 k=vP.xz-7.6*vec2(sin(a),-cos(a));
          float e=1.-smoothstep(.86,1.02,length(k)/1.55); c+=PINK*e*(.20+.42*dot(c,vec3(.33)))*(1.-.6*uSoft)+vec3(.10,.02,.09)*e; }
        for(int i=0;i<3;i++){ float a=(i==0?-1.:i==1?0.:1.)*2.0943951; vec2 k=vP.xz-3.4*vec2(sin(a),-cos(a));
          float g=exp(-max(length(k)-1.0,0.)*1.9); c+=accentOf(float(i))*g*litOf(float(i))*(.16+.30*talkOf(float(i)))*(.4+dot(c,vec3(.6))); }
        float pulse=1.+.06*sin(uTime*1.7)*uMotion;
        // Неон: светлая кромка, насыщенная середина со штрихом, ореол по камню.
        vec3 neon=mix(vec3(1.,.66,.88),mix(vec3(1.,.13,.60),vec3(.78,.0,.42),hatch(vP.xz,.34)*.55),smoothstep(.74,.92,t.a));
        c=mix(c,neon*pulse,smoothstep(.50,.60,t.a));
        c+=PINK*t.a*.95*(1.-smoothstep(.50,.60,t.a));
        gl_FragColor=vec4(paper(c),1.);
      }`,
  });
}

/** Геометрия зала. aPar: вид поверхности, толщина контура в пикселях, трибуна (-1 — нет), случайное число. */
export function inkMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: shared(s),
    vertexShader: /* glsl */ `
      attribute vec2 aUv,aSize; attribute vec3 aCol; attribute vec4 aPar;
      varying vec2 vUv,vSize; varying vec3 vCol,vN,vW; varying vec4 vPar; varying float vD;
      void main(){ vUv=aUv; vSize=aSize; vCol=aCol; vPar=aPar; vN=normalize(normalMatrix*normal); vW=position;
        vec4 m=modelViewMatrix*vec4(position,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: /* glsl */ `${COMMON}
      ${SCALES}
      varying vec2 vUv,vSize; varying vec3 vCol,vN,vW; varying vec4 vPar; varying float vD;
      // Ширина пикселя берётся от координат грани: у fract() и min() собственная производная рвётся.
      float PW;
      float fillP(float d){ return 1.-smoothstep(-PW,PW,d); }
      float lineP(float d,float px){ return 1.-smoothstep(px*uDpr-.6,px*uDpr+.6,d/PW); }
      vec3 brassOf(vec2 p,float dark){
        // Полированный металл: ступень тени, ступень блика, редкий штрих.
        vec3 c=mix(vec3(.84,.66,.37),vec3(.52,.37,.20),smoothstep(.45,.75,dark));
        float b=vnoise(vec2(p.x*3.2+p.y*2.2+vPar.w*17.,vPar.w*9.));
        c=mix(c,vec3(1.,.90,.64),smoothstep(.60,.64,b)*(1.-dark)*1.1);
        c=mix(c,vec3(.44,.30,.17),smoothstep(.36,.32,b)*.75);
        return mix(c,vec3(.10,.06,.06),hatch(p*1.3+vPar.w,clamp(dark*.62+.14*smoothstep(.4,.3,b),0.,1.))*.62);
      }
      void main(){
        float kind=floor(vPar.x+.5); vec2 p=vUv; vec2 st=vUv/vSize;
        PW=max(length(vec2(length(dFdx(p)),length(dFdy(p))))*.7071,1e-5);
        vec3 n=normalize(vN); if(!gl_FrontFacing) n=-n;
        // Свет слева сверху относительно кадра: рисунок остаётся объёмным с любой стороны зала.
        float l=dot(n,normalize(vec3(-.46,.62,.62)));
        float dark=l>.62?.16:l>.30?.40:l>-.05?.62:.80;
        dark+=.16*smoothstep(.45,0.,st.y);
        vec3 c;
        if(kind<.5){                                       // чёрное дерево
          float grain=vnoise(vec2(p.x*26.+vPar.w*31.,p.y*1.4));
          c=vCol*(1.12-.55*dark)+vec3(.05,.035,.06)*smoothstep(.55,.8,grain);
          c=mix(c,INK,hatch(p,dark)*.78);
          vec2 e=min(p,vSize-p); float in1=min(e.x,e.y)-.10;
          if(min(vSize.x,vSize.y)>.45){ c=mix(c,INK,lineP(abs(in1)-.012,1.3)); c=mix(c,brassOf(p,dark),fillP(abs(in1)-.014)); }
        } else if(kind<1.5){ c=brassOf(p,dark);            // латунь
        } else if(kind<2.5){                               // тёплая лампа
          float x=abs(st.x-.5)*2.; float fl=1.-.05*uMotion*vnoise(vec2(uTime*2.,vPar.w*50.));
          c=mix(vec3(1.,.97,.80),vec3(.98,.72,.30),smoothstep(.15,.95,x))*fl;
          c=mix(c,vec3(.93,.58,.22),smoothstep(.30,.0,st.y)*.6+smoothstep(.78,1.,st.y)*.5);
          c=mix(c,vec3(.72,.40,.14),hatch(p*1.2,.22+.2*x)*.6);
          c=mix(c,vec3(.25,.14,.09),lineP(abs(abs(p.x-vSize.x*.5)-vSize.x*.19),.8)*.8);
        } else if(kind<3.5){                               // грань трибуны
          vec3 ac=accentOf(vPar.z); float on=litOf(vPar.z), hot=talkOf(vPar.z);
          vec2 q=vec2((st.x-.5)*vSize.x,st.y*vSize.y);
          vec3 wood=mix(vec3(.17,.13,.15),INK,hatch(p,dark+.05)*.75);
          // веер лучей от основания к карнизу
          vec2 o=q-vec2(0.,vSize.y*.16); float an=atan(o.x,o.y), rr=length(o);
          float ray=abs(fract(an*3.18+.5)-.5)-.23; ray=ray/3.18*rr;
          c=mix(wood,brassOf(p,dark),fillP(ray)*step(.17,rr)); c=mix(c,INK,lineP(abs(ray),1.2)*step(.17,rr));
          // стеклянная вставка
          float gx=abs(q.x), gy=q.y-vSize.y*.10, top=vSize.y*.70;
          float g=max(gx-.115,max(-gy,gy-top+gx*1.4));
          c=mix(c,INK,fillP(g-.050)); c=mix(c,brassOf(p,dark*.6),fillP(abs(g-.030)-.016));
          float gl=fillP(g);
          float lead=min(abs(gx-.045),min(abs(gy-top*.33-gx*1.2),abs(gy-top*.62+gx*1.2)));
          vec3 gc=mix(ac*.62,mix(ac,vec3(1.),.42),smoothstep(.10,.0,gx)*(.55+.35*hot)+.18*smoothstep(0.,top,gy));
          gc=mix(vec3(.15,.13,.18),gc,on); gc=mix(gc,INK,hatch(p*1.3,.28)*.35);
          gc=mix(gc,INK,lineP(lead,1.));
          c=mix(c,gc,gl); c+=ac*on*(.10+.20*hot)*exp(-max(g,0.)*9.)*(1.-gl);
          float pil=vSize.x*.5-abs(q.x)-.075; c=mix(c,brassOf(p,dark),fillP(pil)); c=mix(c,INK,lineP(abs(pil),1.3));
          float flu=abs(abs(pil+.036)-.012); c=mix(c,INK,lineP(flu,.7)*step(pil,0.)*.8);
        } else if(kind<4.5){ c=mix(vec3(.075,.065,.10),INK,smoothstep(.9,.2,st.y));   // тень внутри
        } else if(kind<5.5){                               // карниз с табличкой
          c=brassOf(p,dark); vec2 q=vec2(abs(st.x-.5)*vSize.x,abs(st.y-.5)*vSize.y);
          float pl=max(max(q.x-.235,q.y-.066),(q.x+q.y)-.262);
          float on=litOf(vPar.z); vec3 ac=accentOf(vPar.z);
          c=mix(c,INK,fillP(pl-.012)); c=mix(c,mix(vec3(.10,.09,.12),ac,.12*on),fillP(pl));
          vec2 b=vec2((st.x-.5)*vSize.x,(st.y-.5)*vSize.y); float gd;
          if(vPar.z<.5){ vec2 r=vec2(b.x+b.y,b.x-b.y)*.7071; r=abs(r); gd=min(max(r.x-.045,r.y-.011),max(r.y-.045,r.x-.011)); }
          else if(vPar.z<1.5){ vec2 r=vec2(abs(b.x)-.044,b.y); gd=min(abs(length(r)-.032)-.008,max(abs(b.x)-.016,abs(b.y-.006)-.006)); }
          else { float a=atan(b.y,b.x); gd=max(length(b)-.040-.010*step(0.,cos(a*8.)),.016-length(b)); }
          gd=min(gd,max(abs(abs(b.x)-.155)-.050,abs(b.y)-.008));
          c=mix(c,mix(vec3(.30,.28,.32),mix(ac,vec3(1.),.35),on),fillP(gd));
        } else if(kind<6.5){                               // розовое окно галереи
          vec2 q=vec2((st.x-.5)*vSize.x,st.y*vSize.y); float g=max(abs(q.x)-vSize.x*.36,abs(q.y-vSize.y*.5)-vSize.y*.42+abs(q.x)*.4);
          c=mix(vCol,INK,hatch(p,.6)*.7); c=mix(c,brassOf(p,.4),fillP(g-.035));
          vec3 gc=mix(vec3(.62,.04,.36),vec3(1.,.28,.66),smoothstep(.2,1.,st.y)); gc=mix(gc,INK,hatch(p*1.2,.36)*.5);
          float ld=min(abs(q.x),min(abs(abs(q.x)-.11),abs(fract(q.y*2.2)-.5)/2.2)); gc=mix(gc,INK,lineP(ld,1.1));
          c=mix(c,INK,lineP(abs(g),1.2)); c=mix(c,gc,fillP(g));
        } else if(kind<7.5){                               // балюстрада
          float u=(fract(p.x*3.6)-.5)/3.6, y=st.y; float w=.030+.030*smoothstep(.62,.30,y)*smoothstep(.0,.22,y)+.022*step(.86,y)+.022*step(y,.10);
          float b=abs(u)-w; c=INK*1.3; c=mix(c,mix(vec3(.38,.31,.33),INK,hatch(p,.55)*.6),fillP(b));
          c=mix(c,vec3(.70,.56,.36),fillP(abs(u+.010)-.006)*step(b,0.)*.8);
        } else if(kind>8.5){                               // стеклянный глаз купола
          c=mix(vec3(.05,.50,.66),vec3(.45,.92,1.),smoothstep(.0,.9,st.y)); c=mix(c,INK,hatch(p,.35)*.4);
          c=mix(c,INK,lineP(abs(fract(st.y*4.)-.5)*vSize.y*.25,1.3));
        } else {                                           // колонна: каннелюры
          float a=n.x*.5+.5; float fw=vSize.x/16., f=abs(fract(p.x/fw)-.5);
          float dk=mix(.18,.92,smoothstep(.25,.95,a));
          c=mix(vec3(.27,.24,.32),vec3(.10,.09,.13),smoothstep(.1,.9,a)); c=mix(c,INK,hatch(p,dk)*.72);
          c=mix(c,vec3(.52,.45,.55),lineP(abs(f-.40)*fw,.8)*(1.-dk)*.9); c=mix(c,INK,lineP(f*fw,1.2)*.9);
        }
        // Контур каждой грани: толщина в пикселях, рука слегка дрожит.
        if(vPar.y>0.){ vec2 e=min(p,vSize-p); float w=vPar.y*(.75+.55*vnoise(p*5.+vPar.w*9.))*clamp(13./vD,.55,1.5);
          // Тонкую вдали рейку контур съел бы целиком и оставил пунктир.
          float thin=min(vSize.x/max(fwidth(p.x),1e-5),vSize.y/max(fwidth(p.y),1e-5))/uDpr;
          float k=max(line(e.x,w),line(e.y,w)); c=mix(c,INK,k*smoothstep(3.,9.,thin)); }
        // Ночь: дерево и латунь гаснут, горят только стекло и лампы.
        if(kind<1.5||kind>2.5){ float sat=max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b)); float glow=smoothstep(.52,.80,sat);
          c=mix(mix(c,vec3(dot(c,vec3(.33))),.30)*vec3(.58,.47,.74),c,glow); }
        // Воздух зала.
        float fog=smoothstep(9.,30.,vD); c=mix(c,vec3(.13,.10,.24),fog*.42);
        if(kind<.5||kind>2.5) c=mix(c,vec3(.05,.03,.10),halftone(fog*.30,5.)*.35);
        gl_FragColor=vec4(paper(c),1.);
      }`,
  });
}

/** Светлая кромка вокруг трибун, как у героев: вывернутая оболочка постоянной толщины. */
export function hullMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: shared(s),
    vertexShader: /* glsl */ `attribute vec3 aSmooth; uniform vec2 uRes; uniform float uDpr;
      void main(){ vec4 m=modelViewMatrix*vec4(position,1.); vec4 c=projectionMatrix*m; vec3 n=normalize(normalMatrix*aSmooth);
        vec2 d=(projectionMatrix*vec4(n,0.)).xy*uRes; float l=length(d); float w=clamp(24./c.w,1.4,3.6)*uDpr;
        if(l>1e-5) c.xy+=d/l*w*2./uRes*c.w;
        // Глубина сдвинута назад: кромка видна только по силуэту, а не под карнизом.
        m.z-=1.6; vec4 b=projectionMatrix*m; c.z=b.z/b.w*c.w; gl_Position=c; }`,
    fragmentShader: /* glsl */ `${COMMON} void main(){ gl_FragColor=vec4(paper(vec3(.94,.90,.86)),1.); }`,
  });
}

/** Публика: силуэты без лиц, голова и плечи из простых фигур. */
export function crowdMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: shared(s, { uStir: { value: 0 } }),
    vertexShader: /* glsl */ `attribute float aSeed; varying vec2 vUv; varying float vS,vD; uniform float uTime,uMotion,uStir;
      void main(){ vUv=uv; vS=aSeed; vec3 p=position;
        p.y+=uMotion*(.012*sin(uTime*(.7+aSeed)+aSeed*40.)+.07*uStir*abs(sin(uTime*7.+aSeed*30.)));
        p.x+=uMotion*.02*sin(uTime*.5+aSeed*70.)*uv.y;
        vec4 m=modelViewMatrix*instanceMatrix*vec4(p,1.); vD=-m.z; gl_Position=projectionMatrix*m; }`,
    fragmentShader: /* glsl */ `${COMMON} varying vec2 vUv; varying float vS,vD;
      float sm(float a,float b,float k){ float h=clamp(.5+.5*(b-a)/k,0.,1.); return mix(b,a,h)-k*h*(1.-h); }
      void main(){
        vec2 p=vec2((vUv.x-.5)*1.,vUv.y*1.25); float s=vS;
        float hy=.84+.12*fract(s*7.3), hr=.150+.02*fract(s*13.1);
        vec2 h=p-vec2((fract(s*3.7)-.5)*.10,hy);
        float d=length(h*vec2(1.08,.92))-hr;
        float hair=fract(s*5.9);
        if(hair>.78) d=min(d,length((h-vec2(.03,.16))*vec2(1.,1.1))-.075);             // пучок
        else if(hair>.56) d=sm(d,max(abs(h.x)-.16-h.y*.10,abs(h.y+.10)-.17),.05);      // каре
        else if(hair>.38){ vec2 k=h-vec2(.17,-.10); d=sm(d,length(k*vec2(1.5,.62))-.12,.06); } // хвост
        else if(hair>.20){ float an=atan(h.x,h.y); d-=.030*abs(sin(an*4.5+s*9.))*step(-.3,h.y+.2); } // вихры
        d=sm(d,max(abs(h.x)-.06,abs(h.y+.18)-.10),.06);
        vec2 b=abs(p-vec2(h.x-h.x,hy-.74))-vec2(.215-.10*smoothstep(-.1,.5,p.y-hy+.55),.34); // плечи и руки
        d=sm(d,length(max(b,0.))+min(max(b.x,b.y),0.)-.13,.05);
        float w=fwidth(d), a=1.-smoothstep(-w,w,d); if(a<.01) discard;
        vec3 c=mix(vec3(.115,.095,.16),vec3(.17,.13,.24),smoothstep(.3,1.1,p.y)); c=mix(c,INK,hatch(p*1.4+s,.45)*.5);
        c=mix(c,vec3(.70,.56,.76),1.-smoothstep(1.4*uDpr-.6,1.4*uDpr+.6,-d/w));
        float fog=smoothstep(9.,30.,vD); c=mix(c,vec3(.13,.10,.24),fog*.35);
        gl_FragColor=vec4(paper(c),a);
      }`,
  });
}

/** Герой: жёсткая плоская карточка. Рисунок хранится с умноженной альфой, белый контур уже внутри него. */
export function spriteMaterial(s: Shared, accent: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: true, premultipliedAlpha: true, side: THREE.DoubleSide,
    uniforms: shared(s, {
      uMap: { value: null }, uAccent: { value: accent },
      uSize: { value: new THREE.Vector3(1, 1, 0) }, uPivot: { value: new THREE.Vector3() }, uCut: { value: 0 },
      uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) },
      uFlip: { value: 1 }, uSink: { value: 0 }, uLight: { value: 1 },
    }),
    vertexShader: /* glsl */ `
      uniform float uSink,uFlip; uniform vec3 uSize,uPivot,uRight,uUp;
      varying vec2 vUv; varying float vY;
      void main(){
        vUv=vec2(.5+position.x*uFlip,uv.y);
        vec3 wp=uPivot+uRight*(position.x*uSize.x)+uUp*(uv.y*uSize.y-uSize.z); wp.y-=uSink; vY=wp.y;
        gl_Position=projectionMatrix*viewMatrix*vec4(wp,1.);
      }`,
    fragmentShader: /* glsl */ `${COMMON}
      varying vec2 vUv; varying float vY; uniform sampler2D uMap; uniform float uCut,uLight,uAccent;
      void main(){
        if(vY<uCut) discard;
        vec4 t=texture2D(uMap,vUv); if(t.a<.30) discard;
        vec3 c=t.rgb/t.a; float g=dot(c,vec3(.3,.59,.11));
        // Молчащий уходит в тень штрихом и холодом, а не серой плёнкой.
        float shade=1.-uLight; vec3 cold=mix(c,vec3(g),.35)*vec3(.70,.66,.88);
        c=mix(c,cold,clamp(shade*1.5,0.,1.));
        // В дуэли слушающий темнее ещё на ступень: светлый в кадре один.
        c*=1.-.32*smoothstep(.4,.8,shade);
        // Свет сверху, к низу фигура уходит в сумрак зала.
        c*=mix(vec3(.50,.40,.66),vec3(1.03,1.,1.02),smoothstep(uCut+.35,uCut+2.0,vY));
        // Свет трибуны снизу и розовый воздух зала.
        vec3 ac=accentOf(uAccent); float low=smoothstep(uCut+1.5,uCut+.35,vY);
        c=mix(c,c*.72+ac*.16,low*.55*(uAccent<2.5?1.:0.));
        gl_FragColor=vec4(paper(c)*t.a,t.a);
      }`,
  });
}

/** Луч прожектора: плоская розовая плоскость, повёрнутая к камере вокруг своей оси. */
export function beamMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcColorFactor,
    uniforms: shared(s),
    vertexShader: /* glsl */ `attribute vec3 aFrom,aTo; attribute vec3 aCorner; varying vec2 vUv; varying float vS;
      void main(){ vec3 p=mix(aFrom,aTo,aCorner.y), ax=normalize(aTo-aFrom);
        vec3 side=normalize(cross(ax,cameraPosition-p)); p+=side*aCorner.x*mix(.22,1.5,aCorner.y);
        vUv=vec2(aCorner.x*.5+.5,aCorner.y); vS=aCorner.z; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
    fragmentShader: /* glsl */ `${COMMON} varying vec2 vUv; varying float vS;
      void main(){
        float x=abs(vUv.x-.5)*2.; float edge=pow(1.-smoothstep(0.,1.,x),1.4);
        float core=.42;                                  // две ступени, как заливка маркером
        float fall=mix(1.,.30,smoothstep(0.,1.,vUv.y));
        float ray=.80+.20*vnoise(vec2(vUv.x*26.+vS*9.,uTime*.12*uMotion+vS));
        float dots=1.;
        float a=edge*core*fall*ray*dots*mix(.92,.34,uSoft);
        vec3 c=mix(vec3(1.,.10,.56),vec3(1.,.72,.90),exp(-vUv.y*26.));
        gl_FragColor=vec4(c*a,1.);
      }`,
  });
}

export function dustMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, uniforms: shared(s),
    vertexShader: /* glsl */ `attribute float aSeed; uniform float uTime,uMotion,uDpr; uniform vec2 uRes; varying float vA,vS;
      void main(){ vec3 p=position; float t=uTime*uMotion; vS=aSeed;
        p+=vec3(sin(t*.21+aSeed*60.),0.,cos(t*.17+aSeed*90.))*.5; p.y=mod(p.y-t*(.05+.07*fract(aSeed*7.)),8.);
        vec4 m=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*m;
        gl_PointSize=clamp(uRes.y*.022*(.5+fract(aSeed*13.))/-m.z,1.5*uDpr,7.*uDpr); vA=smoothstep(2.5,5.,-m.z)*(.35+.4*fract(aSeed*31.)); }`,
    fragmentShader: /* glsl */ `varying float vA,vS;
      void main(){ vec2 q=gl_PointCoord-.5; float d=abs(q.x)+abs(q.y); if(d>.5) discard;
        gl_FragColor=vec4(mix(vec3(1.,.80,.90),vec3(.55,.92,1.),step(.6,fract(vS*17.))),vA*(1.-smoothstep(.3,.5,d))); }`,
  });
}

/** Плакатный фон возражения за спиной говорящего: ударные линии, клетка, полутон. Приходит шторкой, не вспышкой. */
export function burstMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: shared(s, { uAmount: { value: 0 }, uDepth: { value: 0.9 }, uAccent: { value: 1 }, uCenter: { value: new THREE.Vector2(0, 0.2) } }),
    vertexShader: /* glsl */ `varying vec2 vP; uniform float uDepth; void main(){ vP=position.xy; gl_Position=vec4(position.xy,uDepth,1.); }`,
    fragmentShader: /* glsl */ `${COMMON} varying vec2 vP; uniform float uAmount,uAccent; uniform vec2 uCenter;
      // Клин ударной линии: острие к герою, у каждого сектора своя длина и ширина.
      float wedge(float a,float r,float n,float seed,float from,float dens){
        float s=a*n, id=mod(floor(s),n), f=fract(s)-.5; float h=h21(vec2(id,seed)), g=h21(vec2(id,seed+40.));
        if(h>dens) return 0.; float start=from+.45*g, w=(.16+.34*h21(vec2(id,seed+80.)))*smoothstep(start,start+1.1,r);
        float px=n/(6.2831853*max(r,.05))*2./uRes.y; return 1.-smoothstep(w-px,w+px,abs(f+(g-.5)*.3));
      }
      void main(){
        vec2 q=(vP-uCenter)*vec2(uRes.x/uRes.y,1.); float r=length(q), a=atan(q.y,q.x)/6.2831853+.5;
        float wipe=smoothstep(0.,.05,uAmount*2.9-abs(2.4-r)-.0);                       // шторка от краёв к герою
        vec3 ac=uAccent<1.5&&uAccent>.5?vec3(.05,.70,.95):uAccent<.5?vec3(1.,.10,.52):vec3(1.,.82,.05);
        float y=q.y-q.x*.055;
        float run=uTime*uMotion*2.2; float st=vnoise(vec2(q.x*1.6-run,q.y*95.))*.6+vnoise(vec2(q.x*5.-run*2.,q.y*230.))*.4;
        vec3 c=mix(ac*.30,ac*.86,smoothstep(.95,.05,abs(y)))*(.50+.75*st);
        c=mix(c,vec3(1.,.90,.96),smoothstep(.80,.95,st)*.55*smoothstep(.9,.1,abs(y)));
        c+=ac*.35*exp(-r*2.2);
                        float s1=sign(y), nx=q.x*1.1+s1*7.;
        float rag=vnoise(vec2(nx*1.5,s1*3.))*.34+vnoise(vec2(nx*7.,y*9.))*.12+vnoise(vec2(nx*30.,y*60.))*.07;
        float brush=smoothstep(-.012,.012,abs(y)-(.64-rag)-.30*exp(-pow(abs(q.x)-1.5,2.)*6.)*-.35);
        float dry=smoothstep(.62,.70,vnoise(vec2(q.x*2.,q.y*70.)))*smoothstep(.20,.0,abs(y)-(.64-rag));
        c=mix(c,vec3(.022,.012,.034),brush*(1.-dry*.8));
        gl_FragColor=vec4(paper(c),wipe*mix(.94,.40,uSoft));
      }`,
  });
}

/** Осколки с чернильным краем: разлетаются от говорящего и повисают у кромок кадра. */
export function shardMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    uniforms: shared(s, { uAge: { value: 0 } }),
    vertexShader: /* glsl */ `attribute float aSeed; attribute vec3 aBary; uniform float uAge,uTime,uMotion; uniform vec2 uRes; varying vec3 vB; varying float vS;
      float h(float n){ return fract(sin(n*127.1)*43758.5453); }
      void main(){ vB=aBary; vS=aSeed; float s=aSeed*91.; float a=6.2831853*h(s), k=1.-exp(-uAge*(4.+3.*h(s+1.)));
        vec2 d=vec2(cos(a),sin(a)); float r=mix(.25,1.05+.55*h(s+2.),k)+uAge*.02;
        float size=(.03+.10*h(s+3.)*h(s+4.))*(.4+.6*k); float ro=a+(1.-k)*7.+uTime*uMotion*.12*(h(s+5.)-.5);
        vec2 p=mat2(cos(ro),sin(ro),-sin(ro),cos(ro))*(position.xy*vec2(1.6,.8))*size; p=d*vec2(1.25,.92)*r+p; p.x*=uRes.y/uRes.x*1.35; p.y+=.05;
        gl_Position=vec4(p,0.,1.); }`,
    fragmentShader: /* glsl */ `${COMMON} varying vec3 vB; varying float vS;
      void main(){ float e=min(vB.x,min(vB.y,vB.z)); float k=fract(vS*17.3);
        vec3 c=k<.34?vec3(1.,.93,.08):k<.62?vec3(1.,.05,.52):k<.8?vec3(.96,.92,.88):INK;
        c=mix(c,INK,hatch(vB.xy*.5,.35)*.35); c=mix(c,INK,line(e,1.8)); gl_FragColor=vec4(paper(c),1.); }`,
  });
}

/** Звезда удара у молотка: небольшое пятно, не вспышка на весь экран. */
export function impactMaterial(s: Shared): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, uniforms: shared(s, { uAge: { value: 9 }, uAt: { value: new THREE.Vector3() }, uScale: { value: 1 } }),
    vertexShader: /* glsl */ `varying vec2 vP; uniform vec3 uAt; uniform float uScale;
      void main(){ vP=position.xy; vec4 m=viewMatrix*vec4(uAt,1.); m.xy+=position.xy*uScale; gl_Position=projectionMatrix*m; }`,
    fragmentShader: /* glsl */ `${COMMON} varying vec2 vP; uniform float uAge;
      // Звезда из острых лучей: каждый шире у бойка и сходится в точку, по краю идёт тушь.
      void main(){ float r=length(vP), s=(atan(vP.y,vP.x)/6.2831853+.5)*14., id=mod(floor(s),14.), k=1.-exp(-uAge*11.);
        float len=k*(mod(id,2.)<.5?.62+.36*h21(vec2(id,3.)):.30+.18*h21(vec2(id,8.))), tail=len*smoothstep(.10,.55,uAge)*.98;
        float w=.46*(1.-r/max(len,.01)), d=(abs(fract(s)-.5)-w)*r*.4488, px=max(fwidth(r),1e-4);
        float al=(1.-smoothstep(0.,px*1.2,d))*smoothstep(tail,tail+.02,r)*step(.10,r)*(1.-smoothstep(.35,.6,uAge)); if(al<.01) discard;
        vec3 c=mix(vec3(1.,.95,.74),vec3(1.,.72,.20),smoothstep(.25,.8,r)); c=mix(c,vec3(.031,.035,.051),smoothstep(-px*2.2,-px*1.2,d));
        gl_FragColor=vec4(c,al*mix(1.,.35,uSoft)); }`,
  });
}
