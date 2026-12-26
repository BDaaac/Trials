// Кадр после рендера: глубина резкости, общий тон, свечение и косые панели. Герой резкий, зал за ним мягкий и тёмный.
import * as THREE from 'three';
import type { ProviderId } from '../../core/events.ts';
import { Glide } from './motion.ts';
import type { Shape } from './panels.ts';
import type { Cue } from './types.ts';

type Tint = [number, number, number];

/** Что делает план с картинкой. Числа плавно перетекают вместе с камерой. */
export interface Look {
  /** Сила размытия задника, 0..1. */
  blur: number;
  /** Насколько гаснет задник. */
  dim: number;
  /** Насколько весь кадр уходит в один тон. */
  duo: number;
  tint: Tint;
  /** На сколько резкость уходит за точку взгляда. */
  deep: number;
  /** Мягкие ли предметы ближе героя: на общем плане ближние герои тоже резкие. */
  close: number;
}

const NIGHT: Tint = [0.42, 0.33, 0.78];
const TINT: Record<ProviderId, Tint> = { claude: [0.74, 0.22, 0.52], codex: [0.24, 0.46, 0.8], agy: [0.72, 0.5, 0.2] };
export const PANEL_LOOK: Look = { blur: 1, dim: 0.62, duo: 0.3, tint: [0.62, 0.2, 0.5], deep: 0, close: 1 };

export function lookFor(cue: Cue): Look {
  const own = cue.speaker && cue.speaker in TINT ? TINT[cue.speaker as ProviderId] : NIGHT;
  switch (cue.shot) {
    case 'speaker': return { blur: 1, dim: 0.42, duo: 0.2, tint: NIGHT, deep: 0, close: 1 };
    case 'duel': return { blur: 0.8, dim: 0.35, duo: 0.55, tint: own, deep: 0.3, close: 0 };
    case 'objection': return { blur: 0.5, dim: 0, duo: 0.12, tint: own, deep: 0, close: 1 };
    case 'judge': case 'gavel': return { blur: 0.8, dim: 0.5, duo: 0.24, tint: [0.62, 0.24, 0.62], deep: 0, close: 1 };
    case 'title': return { blur: 0.25, dim: 0.2, duo: 0.2, tint: NIGHT, deep: 3, close: 0 };
    default: return { blur: 0.35, dim: 0.1, duo: 0.16, tint: NIGHT, deep: 2, close: 0 };
  }
}

const flat = (l: Look) => [l.blur, l.dim, l.duo, ...l.tint, l.deep, l.close];

/** Текущий вид кадра: догоняет вид плана без скачков яркости. */
export class Tone {
  #g: Glide[];
  constructor(first: Look) { this.#g = flat(first).map((x) => new Glide(x)); }
  to(want: Look, dt: number, rate: number, still: boolean): Look {
    const [blur, dim, duo, r, g, b, deep, close] = flat(want).map((x, i) => this.#g[i]!.to(x, dt, rate, still)) as [number, number, number, number, number, number, number, number];
    return { blur, dim, duo, tint: [r, g, b], deep, close };
  }
}

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`;

const COC = /* glsl */ `
uniform sampler2D uColor,uDepth; uniform vec2 uRes; uniform float uNear,uFar,uFocus,uClose;
float dist(vec2 uv){ float d=texture2D(uDepth,uv).r; return uNear*uFar/(uFar-d*(uFar-uNear)); }
float farOf(float z){ return clamp((z-uFocus-1.35)/(uFocus*.9),0.,1.); }
float coc(float z){ return farOf(z)+uClose*clamp((uFocus-1.9-z)/1.4,0.,1.); }`;

/** Половинный кадр: только нерезкое. В альфе — сколько его в точке, резкий герой сюда цвета не отдаёт. */
const HALF_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; ${COC}
void main(){
  vec4 s=vec4(0.); vec3 all=vec3(0.);
  for(int i=0;i<4;i++){ vec2 q=vUv+(vec2(float(i-(i/2)*2),float(i/2))-.5)/uRes; float k=min(coc(dist(q)),1.);
    vec3 c=texture2D(uColor,q).rgb; s+=vec4(c*k,k); all+=c; }
  gl_FragColor=vec4(s.a>.02?s.rgb/s.a:all*.25,s.a*.25);
}`;

/** Размытие по спирали. Точка внутри силуэта получает цвет зала вокруг, поэтому каймы у героя нет. */
const BOKEH_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uColor; uniform vec2 uRes; uniform float uBlur;
void main(){
  vec4 m=texture2D(uColor,vUv); float R=uRes.y*.0125*uBlur, w=m.a+.001; vec3 sum=m.rgb*w;
  for(int i=1;i<17;i++){
    float f=sqrt(float(i)/16.), a=float(i)*2.39996323; vec4 c=texture2D(uColor,vUv+vec2(cos(a),sin(a))*f*R/uRes);
    float t=smoothstep(f-.25,f+.05,c.a)*c.a; t*=1.+2.*smoothstep(.55,1.,max(c.r,max(c.g,c.b)));
    sum+=c.rgb*t; w+=t;
  }
  gl_FragColor=vec4(sum/w,1.);
}`;

/** Сборка вида: резкое поверх размытого, тон задника, форма панели. В альфе — где лежит рама. */
const DOF_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; ${COC}
uniform sampler2D uSoftened; uniform float uBlur,uDim,uPanel; uniform vec3 uTint,uFrame,uEdgeA,uEdgeB; uniform vec2 uShift;
void main(){
  float line=0.; vec3 ink=vec3(0.);
  if(uPanel>.5){
    vec3 p=vec3((vUv.x-uShift.x)*uRes.x/uRes.y,vUv.y-uShift.y,1.); float d=min(dot(p,uEdgeA),dot(p,uEdgeB)); if(d<0.) discard;
    float e=2./uRes.y; vec2 q=(vUv-uShift)*uRes/uRes.y*40.; float saw=step(.5,fract(q.x*.7+q.y*.7));
    float a=1.-smoothstep(.0085-e,.0085,d), b=1.-smoothstep(.0085,.0085+e,abs(d-.0125)+.0045);
    ink=mix(mix(vec3(.02,.012,.03),uFrame*.95,saw*.85),vec3(.01,.006,.016),b); line=max(a,b);
  }
  float z=dist(vUv), k=min(coc(z),1.); vec3 c=texture2D(uColor,vUv).rgb;
  float m=smoothstep(.02,.40,k)*smoothstep(.04,.30,uBlur); if(m>.004) c=mix(c,texture2D(uSoftened,vUv).rgb,m);
  float l=dot(c,vec3(.3,.59,.11));
  vec3 night=mix(c,l*uTint*1.7,.45*smoothstep(0.,.08,uDim))*(1.-uDim);
  c=mix(c,night,farOf(z));
  gl_FragColor=vec4(mix(c,ink,line),1.-line);
}`;

const BLUR_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; uniform sampler2D uColor; uniform vec2 uStep; uniform float uPick;
void main(){ vec3 s=vec3(0.); float w=0.;
  for(int i=-6;i<=6;i++){ float g=exp(-float(i*i)/14.); vec3 c=texture2D(uColor,vUv+uStep*float(i)).rgb;
    if(uPick>.5){ float m=max(c.r,max(c.g,c.b)); c*=smoothstep(.50,.95,m); } s+=c*g; w+=g; }
  gl_FragColor=vec4(s/w,1.); }`;

const FINAL_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv;
uniform sampler2D uColor,uGlow; uniform vec2 uRes,uMove; uniform float uDuo,uTime,uSoft; uniform vec3 uTint;
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
void main(){
  vec4 raw=texture2D(uColor,vUv); vec3 c=raw.rgb, g=texture2D(uGlow,vUv).rgb;
  // Смаз по ходу камеры: быстрый поворот читается одним движением, а не чередой кадров.
  if(dot(uMove,uMove)>4e-6){ float j=h21(gl_FragCoord.xy)-.5; c=vec3(0.);
    for(int i=0;i<9;i++) c+=texture2D(uColor,vUv+uMove*((float(i)+j)/8.-.5)).rgb; c/=9.; }
  float l=dot(c,vec3(.3,.59,.11));
  // Один тон на весь кадр: тени уходят в цвет сцены, света остаются тёплыми.
  vec3 lo=uTint*.20, mid=mix(uTint,vec3(l),.25)*1.05, hi=vec3(1.,.965,.97);
  vec3 duo=l<.5?mix(lo,mid,smoothstep(0.,.5,l)):mix(mid,hi,smoothstep(.5,.95,l));
  c=mix(c,duo,uDuo); c=mix(c,c*mix(vec3(1.),uTint*1.5,.35),smoothstep(.45,0.,l)*.6);
  // Свечение поверх: мягкий свет вместо жёстких пятен.
  c=1.-(1.-c)*(1.-g*mix(.55,.3,uSoft));
  c=mix(c,smoothstep(-.02,1.03,c),.6);
  c=mix(raw.rgb,c,raw.a);                                                        // рама панелей вне тона
  vec2 v=(vUv-.5)*vec2(1.05,1.); c*=1.-.50*smoothstep(.36,.80,length(v));
  c+=(h21(floor(gl_FragCoord.xy)+fract(uTime)*17.)-.5)*.018;
  gl_FragColor=vec4(c,1.);
}`;

export interface View {
  camera: THREE.PerspectiveCamera; focus: number; look: Look;
  /** Косая панель; без неё вид занимает весь кадр. */
  panel?: Shape;
  before?: () => void;
}

export interface Shown {
  look: Look;
  /** Сдвиг кадра за секунду в долях экрана. */
  sweep: THREE.Vector2;
  time: number; still: boolean; soft: boolean;
}

/** Запас вокруг панели: размытие берёт соседние точки. */
const PAD = 16;

export class Post {
  #rt: THREE.WebGLRenderTarget;
  #half: THREE.WebGLRenderTarget;
  #soft: THREE.WebGLRenderTarget;
  #comp: THREE.WebGLRenderTarget;
  #a: THREE.WebGLRenderTarget;
  #b: THREE.WebGLRenderTarget;
  #pre: THREE.ShaderMaterial;
  #bokeh: THREE.ShaderMaterial;
  #dof: THREE.ShaderMaterial;
  #blur: THREE.ShaderMaterial;
  #final: THREE.ShaderMaterial;
  #scene = new THREE.Scene();
  #cam = new THREE.Camera();
  #quad: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  #r: THREE.WebGLRenderer;
  #size = new THREE.Vector2(1, 1);
  #small = new THREE.Vector2(1, 1);

  constructor(renderer: THREE.WebGLRenderer) {
    this.#r = renderer;
    const depth = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
    // Две выборки: контуры зала сглаживает сам шейдер, а задник всё равно размыт.
    this.#rt = new THREE.WebGLRenderTarget(4, 4, { samples: 2, depthTexture: depth, depthBuffer: true });
    const plain = () => new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false });
    this.#half = plain(); this.#soft = plain(); this.#comp = plain(); this.#a = plain(); this.#b = plain();
    const make = (fragmentShader: string, u: Record<string, unknown>) => new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader, depthTest: false, depthWrite: false,
      uniforms: Object.fromEntries(Object.entries(u).map(([k, value]) => [k, { value }])),
    });
    const res = this.#size;
    const lens = () => ({ uColor: this.#rt.texture, uDepth: depth, uRes: res, uNear: 1, uFar: 60, uFocus: 5, uClose: 1 });
    const v3 = () => new THREE.Vector3();
    this.#pre = make(HALF_FRAG, lens());
    this.#bokeh = make(BOKEH_FRAG, { uColor: this.#half.texture, uRes: this.#small, uBlur: 1 });
    this.#dof = make(DOF_FRAG, { ...lens(), uSoftened: this.#soft.texture, uBlur: 1, uDim: 0, uPanel: 0, uTint: v3(), uFrame: v3(), uEdgeA: v3(), uEdgeB: v3(), uShift: new THREE.Vector2() });
    this.#blur = make(BLUR_FRAG, { uColor: null, uStep: new THREE.Vector2(), uPick: 0 });
    this.#final = make(FINAL_FRAG, { uColor: this.#comp.texture, uGlow: this.#b.texture, uRes: res, uMove: new THREE.Vector2(), uDuo: 0, uTime: 0, uSoft: 0, uTint: v3() });
    this.#quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.#dof);
    this.#quad.frustumCulled = false;
    this.#scene.add(this.#quad);
  }

  resize(w: number, h: number): void {
    w = Math.max(1, Math.floor(w)); h = Math.max(1, Math.floor(h));
    this.#size.set(w, h);
    this.#rt.setSize(w, h); this.#comp.setSize(w, h);
    this.#small.set(Math.ceil(w / 2), Math.ceil(h / 2));
    this.#half.setSize(this.#small.x, this.#small.y); this.#soft.setSize(this.#small.x, this.#small.y);
    this.#a.setSize(Math.ceil(w / 4), Math.ceil(h / 4)); this.#b.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
  }

  #pass(mat: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null): void {
    this.#quad.material = mat;
    this.#r.setRenderTarget(to);
    this.#r.render(this.#scene, this.#cam);
  }

  /** Считаем только прямоугольник вокруг панели: невидимое не стоит ничего. */
  #clip(box: Shape['box'] | null): void {
    for (const [t, k] of [[this.#rt, 1], [this.#comp, 1], [this.#half, 2], [this.#soft, 2]] as const) {
      t.scissorTest = !!box;
      if (!box) { t.scissor.set(0, 0, t.width, t.height); continue; }
      const x0 = Math.max(0, Math.floor((box[0] * this.#size.x - PAD) / k));
      const y0 = Math.max(0, Math.floor((box[1] * this.#size.y - PAD) / k));
      const x1 = Math.min(t.width, Math.ceil((box[2] * this.#size.x + PAD) / k));
      const y1 = Math.min(t.height, Math.ceil((box[3] * this.#size.y + PAD) / k));
      t.scissor.set(x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0));
    }
  }

  render(scene: THREE.Scene, views: View[], s: Shown): void {
    const auto = this.#r.autoClear;
    const d = this.#dof.uniforms;
    for (const v of views) {
      v.before?.();
      this.#clip(v.panel?.box ?? null);
      this.#r.autoClear = true;
      this.#r.setRenderTarget(this.#rt);
      this.#r.render(scene, v.camera);
      this.#r.autoClear = false;
      for (const u of [this.#pre.uniforms, d]) {
        u.uNear!.value = v.camera.near; u.uFar!.value = v.camera.far; u.uFocus!.value = v.focus; u.uClose!.value = v.look.close;
      }
      if (v.look.blur > 0.04) {
        this.#pass(this.#pre, this.#half);
        this.#bokeh.uniforms.uBlur!.value = v.look.blur;
        this.#pass(this.#bokeh, this.#soft);
      }
      d.uBlur!.value = v.look.blur; d.uDim!.value = v.look.dim; d.uPanel!.value = v.panel ? 1 : 0;
      (d.uTint!.value as THREE.Vector3).set(...v.look.tint);
      (d.uFrame!.value as THREE.Vector3).set(...s.look.tint);
      if (v.panel) {
        (d.uEdgeA!.value as THREE.Vector3).set(...v.panel.edges[0]);
        (d.uEdgeB!.value as THREE.Vector3).set(...v.panel.edges[1]);
        (d.uShift!.value as THREE.Vector2).set(...v.panel.shift);
      }
      this.#pass(this.#dof, this.#comp);
    }
    this.#clip(null);
    const b = this.#blur.uniforms;
    b.uColor!.value = this.#comp.texture; b.uPick!.value = 1; (b.uStep!.value as THREE.Vector2).set(4 / this.#size.x, 0);
    this.#pass(this.#blur, this.#a);
    b.uColor!.value = this.#a.texture; b.uPick!.value = 0; (b.uStep!.value as THREE.Vector2).set(0, 4 / this.#size.y);
    this.#pass(this.#blur, this.#b);
    const f = this.#final.uniforms;
    (f.uTint!.value as THREE.Vector3).set(...s.look.tint);
    // Выдержка 1/120 с, как у кино, и не длиннее 3% кадра.
    const move = f.uMove!.value as THREE.Vector2;
    move.copy(s.sweep).divideScalar(120).clampLength(0, 0.03);
    f.uDuo!.value = s.look.duo; f.uTime!.value = s.still ? 0 : s.time; f.uSoft!.value = s.soft ? 1 : 0;
    this.#pass(this.#final, null);
    this.#r.autoClear = auto;
  }

  dispose(): void {
    for (const t of [this.#rt, this.#half, this.#soft, this.#comp, this.#a, this.#b]) t.dispose();
    this.#rt.depthTexture?.dispose();
    for (const m of [this.#pre, this.#bokeh, this.#dof, this.#blur, this.#final]) m.dispose();
    this.#quad.geometry.dispose();
  }
}
