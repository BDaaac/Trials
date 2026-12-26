# 04. Сцена, постановка и визуальная новелла

Дата проверки: 25.12.2026. Версии взяты из реестра npm, лицензии — из первичных текстов, код читался в клонах (коммиты — в конце).

Пометки: **[измерено]** — запускал сам; **[источник]** — прочитано в коде или документации; **[оценка]** — моё суждение, нужна проверка.

## Коротко

| Вопрос | Решение |
|---|---|
| Рендерер | three.js **0.187.0** (WebGL2) + React Three Fiber 9.8.2. Не 0.188.0, не WebGPU |
| Интерфейс | Обычный DOM поверх canvas. Весь текст, код и кнопки — только там |
| Постановка | Свой режиссёр: событие журнала → бит → реплики (cues). Кадр — чистая функция `stage(t)` |
| Анимация DOM | Motion 15.0.3 (MIT) и WAAPI. GSAP не берём |
| Стиль | Свои шейдеры (ниже, скомпилированы) вместо тяжёлой постобработки |
| Персонажи | Спрайты с деформацией сетки в вершинном шейдере. Без Live2D, Spine, Rive |
| Вырезание фигур | isnet-anime локально, результат — только временные спрайты |
| Шрифты | Sofia Sans Extra Condensed Italic + PT Sans + JetBrains Mono |

## 1. Рендерер

| Вариант | Версия, лицензия | Размер, gzip [измерено] | Вывод |
|---|---|---|---|
| three.js WebGL2 | 0.187.0, MIT | 196 КБ (`three.module.min` 90 + `three.core.min` 106) | **Берём** |
| three.js WebGPU | тот же пакет | 124 КБ + core | Позже |
| PixiJS | 8.24.0, MIT | 259 КБ | 2D: настоящего 3D-зала не даёт |
| Babylon.js | 9.40.0, Apache-2.0 | 1992 КБ (полный UMD) | Умеет всё нужное, но тяжелее и дальше от React |
| CSS 3D | — | 0 | Нет света и шейдеров; годится для DOM-плашек |

Размеры — целые файлы с jsDelivr без tree-shaking. Для приложения, работающего офлайн с диска, разница в 60 КБ не решающая; решает наличие 3D.

**Почему 0.187.0.** Последняя версия — 0.188.0 (21.12.2026), но `postprocessing` 6.39.6 объявляет peer `three >= 0.168.0 < 0.188.0`. Если `postprocessing` не понадобится, ограничение снимается.

**Почему не WebGPU.**
- Открытый баг [WebView2 #5721](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5721) от 19.09.2026: Runtime 153 + Tauri 2.11.5 + PixiJS на WebGPU — главный поток рендерера зависает навсегда. Базовый кандидат из `CLAUDE.md` кита — именно Tauri.
- `WebGPURenderer` требует материалов на TSL ([руководство](https://threejs.org/manual/pages/webgpurenderer.html)). `WebGLRenderer` поддерживается, но крупных новых функций в нём не планируют.

**React Three Fiber** 9.8.2 (MIT): peer `react >=19 <19.4`, `three >=0.156`. Из drei 10.7.9 (MIT) брать точечно, например `PerformanceMonitor`.

### Остановка при сворачивании

- В `loop.ts` R3F цикл живёт на `requestAnimationFrame`. При `frameloop="never"` вызов `invalidate()` ничего не делает, а кадр рисует только явный `advance(timestamp)` [источник].
- Electron: на Windows `visibilityState` становится `hidden` только при сворачивании или `hide()`; при выключенном `backgroundThrottling` остаётся `visible` ([документация](https://www.electronjs.org/docs/latest/api/browser-window/#page-visibility)).
- Tauri: настройка `backgroundThrottling` на Windows **не поддерживается** ([конфигурация](https://v2.tauri.app/reference/config/)).

Поэтому полагаться на троттлинг браузера нельзя. Слушаем и `visibilitychange`, и событие окна от оболочки:

```tsx
const [hostHidden, setHostHidden] = useState(false);   // IPC: minimize / restore
const docHidden = useSyncExternalStore(
  cb => { document.addEventListener('visibilitychange', cb);
          return () => document.removeEventListener('visibilitychange', cb); },
  () => document.hidden);
const asleep = hostHidden || docHidden;

<Canvas frameloop={asleep ? 'never' : animating ? 'always' : 'demand'}
        dpr={[1, 1.5]} flat gl={{ antialias: true, powerPreference: 'low-power' }} />
```

Разбирательство идёт в бэкенде и от рендерера не зависит. Приёмочный тест: свернуть окно на 60 с, счётчик кадров не растёт, журнал растёт.

## 2. Режиссёр: событие → бит → реплики

### Что взято из чужих решений (только идеи)

| Проект | Лицензия | Идея |
|---|---|---|
| [Pixi'VN](https://github.com/DRincs-Productions/pixi-vn) 1.10.5 | **LGPL-2.1** | «Дальше» сначала завершает текущую анимацию (`completeOnContinue`); история — диффы с контрольными точками |
| [Monogatari](https://github.com/Monogatari/Monogatari) 2.10.0 | MIT | Действие может запретить переход: `shouldProceed({userInitiated, skip, autoPlay})` |
| [Ren'Py](https://www.renpy.org/doc/html/license.html) | MIT, части LGPL | Пропускать только виденное (`skip_unseen = False`); история реплик; самоозвучивание |
| [Naninovel](https://naninovel.com/guide/state-management) | коммерческий, Unity | Раздельные состояния: игра, глобальное, настройки; команда камеры с ожиданием и без |
| [Theatre.js](https://github.com/theatre-js/theatre) 0.7.2 | core Apache-2.0, **studio AGPL-3.0** | Позиция шкалы — записываемое свойство, внешний источник кадров |
| ink / inkjs 2.4.1, Yarn | MIT | Не нужны: реплики приходят из журнала, ветвления нет |

Theatre.js не берём и по другой причине: последний публичный релиз — май 2024.

### Правила

1. Журнал — единственный источник правды. Режиссёр ничего не придумывает: пока CLI молчит, видны поза «думает» и честный статус, а не выдуманный спор.
2. `plan(журнал)` и `stage(биты, t)` — чистые функции. Перемотка — вызов `stage` с другим `t`.
3. Пауза двигает только курсор воспроизведения; живой журнал растёт. «К эфиру» переносит курсор в конец.
4. «Дальше» завершает текущий бит, затем переходит к следующему. События не теряются.
5. Журнал реплик — обычный список DOM, доступный с клавиатуры и экранному диктору.
6. У каждой реплики режиссёра есть упрощённый вариант: `keep`, `instant` или `drop`.

```ts
type Track = 'camera' | 'sprite' | 'fx' | 'text';
interface Cue { track: Track; at: number; dur: number; name: string; target?: string;
                reduced: 'keep' | 'instant' | 'drop' }
interface Beat { seq: number; start: number; dur: number; cues: Cue[] }

const RECIPES: Record<string, (e: JournalEvent) => Cue[]> = {
  CLAIM: e => [
    { track: 'camera', at: 0, dur: 480, name: 'closeup', target: e.actor, reduced: 'instant' },
    { track: 'sprite', at: 0, dur: 240, name: 'speak', target: e.actor, reduced: 'keep' },
    { track: 'text', at: 120, dur: 220, name: 'line', reduced: 'keep' }],
  OBJECTION: e => [
    { track: 'fx', at: 0, dur: 720, name: 'cutin', target: e.actor, reduced: 'drop' },
    { track: 'text', at: 80, dur: 640, name: 'objection-banner', reduced: 'instant' },
    { track: 'camera', at: 720, dur: 480, name: 'closeup', target: e.actor, reduced: 'instant' }],
};

export function plan(events: readonly JournalEvent[], reduced: boolean): Beat[] {
  let free = 0;
  return events.map(e => {
    const cues = (RECIPES[e.type] ?? DEFAULT)(e)
      .filter(c => !reduced || c.reduced !== 'drop')
      .map(c => (reduced && c.reduced === 'instant' ? { ...c, at: 0, dur: 0 } : c));
    const dur = Math.max(0, ...cues.map(c => c.at + c.dur));
    const start = Math.max(e.tMs, free);      // не раньше события и не раньше конца прошлого бита
    free = start + dur;
    return { seq: e.seq, start, dur, cues };
  });
}

export function stage(beats: readonly Beat[], t: number): Stage {
  let i = -1;
  while (i + 1 < beats.length && beats[i + 1].start <= t) i++;
  const out: Stage = { seq: i < 0 ? 0 : beats[i].seq, active: [] };
  let prev: Cue | undefined;
  for (const b of beats.slice(0, i + 1)) for (const c of b.cues) {
    const local = t - b.start - c.at;
    if (local < 0) continue;
    const k = c.dur ? Math.min(1, local / c.dur) : 1;
    if (c.track === 'camera') { out.camera = { from: prev, to: c, k }; prev = c; }
    else if (k < 1) out.active.push({ cue: c, k });
  }
  return out;
}

export const skip = (beats: readonly Beat[], t: number): number => {
  const cur = beats.findLast(b => b.start <= t);
  if (cur && t < cur.start + cur.dur) return cur.start + cur.dur;
  return beats.find(b => b.start > t)?.start ?? t;
};
```

**[измерено]** Прогон на `kit/THE_COURT/demo/case.jsonl` (18 событий, 13 типов): кадр в 400 точках одинаков при последовательном и перемешанном обходе; биты не перекрываются и не опережают события; план первых 8 событий не меняется, когда приходят остальные; `skip` доходит до последнего события; в упрощённом режиме врезки нет.

Ограничения эскиза: `stage` проходит все прошлые биты. Для длинных дел нужны двоичный поиск и контрольная точка камеры. Если события идут плотнее анимации, показ отстаёт от эфира — нужна политика догона (сокращать биты, когда отставание больше порога).

### Камера

[camera-controls](https://github.com/yomotsu/camera-controls) 3.1.2 (MIT) сглаживает через `smoothDamp`: результат зависит от предыдущих кадров, поэтому точной перемотки не будет [источник]. Для постановки считаем позу сами: `lerp(from, to, ease(k))` по заранее заданным ракурсам (зал, три трибуны, судья, улика). camera-controls нужен, только если появится свободный осмотр зала.

## 3. Библиотеки анимации

| Библиотека | Лицензия | Решение |
|---|---|---|
| [Motion](https://motion.dev) 15.0.3 | MIT | **Берём** для DOM |
| WAAPI | часть браузера | **Берём** для простых переходов |
| [anime.js](https://animejs.com) 5.1.0 | MIT | Запасной вариант: есть шкалы времени и перемотка |
| [GSAP](https://gsap.com/community/standard-license/) 3.15.1 | «Standard No Charge», Webflow | Не берём |

**GSAP точно.** Действующая редакция вступила в силу 30.04.2025, изменена 30.05.2025. Бесплатна, разрешены сайты, веб-приложения и «любой цифровой интерфейс». Запрещены инструменты визуального создания анимаций без кода, конкурирующие с Webflow. Наше приложение под запрет не подпадает, поэтому **использовать GSAP юридически можно**. Не берём, потому что это не открытая лицензия: она отзывается при нарушении, а условия для новых версий владелец может менять. Для открытого репозитория это лишний риск при наличии MIT-аналогов.

Анимации DOM, привязанные к биту, тоже должны получать `k` из `stage(t)`, а не жить на своих таймерах. Иначе повтор разойдётся со сценой. Motion с собственными таймерами — для наведения, меню и навигации.

## 4. Шейдеры

Код ниже свой. **[измерено]** Он скомпилирован и отрисован в Edge через ANGLE/D3D11 на Intel Arc (Core Ultra 5 125H). Время одного прохода на весь экран 1920×1200:

| Штриховка, пол | Штриховка, шар | Полутон | Витраж | Луч | Зерно |
|---|---|---|---|---|---|
| 2,07 мс | 2,41 мс | 0,47 мс | 0,75 мс | 0,88 мс | 0,75 мс |

Это синтетический тест отдельных эффектов: 60 проходов, headless, режим питания не фиксировался. Время целой сцены **не измерялось**.

Картинка: штриховка по форме, полутон, витраж, луч и бумага похожи на раскадровку. Недостаток: у горизонта рябит сама шахматная клетка пола, её края нужно сглаживать через `fwidth` или уводить в туман.

```glsl
// Общий шум
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p),u=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),u.x),mix(h21(i+vec2(0,1)),h21(i+1.),u.x),u.y); }
mat2 rot(float a){ float c=cos(a),s=sin(a); return mat2(c,-s,s,c); }

// 1. Гравюрная штриховка. dark: 0 свет .. 1 тень, strokePx — шаг штриха на экране
float strokes(vec2 p,float ang,float freq,float w,float px,float seed){
  vec2 q=rot(ang)*p; q.y+=(vnoise(vec2(q.x*freq*.05,seed))-.5)*.9/freq;
  float f=q.y*freq, id=floor(f);
  float ww=w*(.65+.7*vnoise(vec2(q.x*freq*.12,id+seed*7.)));
  float aa=max(px*freq,1e-4), d=abs(fract(f)-.5);
  float ink=1.-smoothstep(ww-aa,ww+aa,d);
  return mix(ink,2.*ww,smoothstep(.35,.8,aa));      // вдали — средний тон вместо муара
}
float hatchLevel(vec2 p,float dark,float freq,float px){
  float a=strokes(p, .78,freq,     .10+.16*dark,px,1.)*smoothstep(.12,.30,dark);
  float b=strokes(p,-.62,freq*1.1, .08+.16*dark,px,2.)*smoothstep(.42,.60,dark);
  float c=strokes(p, 1.5,freq*1.3, .10+.18*dark,px,3.)*smoothstep(.68,.84,dark);
  float s=smoothstep(.90,.98,dark);                 // заливка тушью
  return 1.-(1.-a)*(1.-b)*(1.-c)*(1.-s);
}
float hatch(vec2 p,float dark,float strokePx){      // принцип tonal art maps
  float px=max(length(fwidth(p))*.7071,1e-6);
  float l=log2(1./(px*strokePx)), k=floor(l), t=smoothstep(.25,.75,l-k);
  return mix(hatchLevel(p,dark,exp2(k),px),hatchLevel(p,dark,exp2(k+1.),px),t);
}

// 2. Полутон
float halftone(vec2 frag,float dark,float cell){
  vec2 q=rot(.52)*frag/cell; float r=sqrt(clamp(dark,0.,1.))*.72;
  float d=length(fract(q)-.5), aa=.9/cell; return 1.-smoothstep(r-aa,r+aa,d);
}

// 3. Луч: конус, аддитивное смешивание, depthWrite=false. edge = abs(dot(N,V))
float shaft(vec2 uv,float edge,vec2 frag){          // uv.y: 0 у источника, 1 внизу
  float fall=pow(1.-uv.y,1.4)*smoothstep(0.,.04,uv.y);
  float soft=pow(clamp(edge,0.,1.),2.2);
  float ray=.72+.28*vnoise(vec2(uv.x*34.,3.));
  return fall*soft*ray*(.85+.15*step(.5,fract((frag.x+frag.y)*.125)));
}

// 4. Витраж: x — свинец 0/1, y — случайное число стекла
vec2 roseWindow(vec2 p){
  float r=length(p)*6., a=atan(p.y,p.x)/6.2831853+.5, ring=floor(r), n=max(1.,ring)*8.;
  float s=a*n+mod(ring,2.)*.5, aaR=fwidth(r), wS=6.2831853*max(r,.3)/n;
  float dR=min(fract(r),1.-fract(r)), dS=min(fract(s),1.-fract(s))*wS;
  float lead=1.-smoothstep(.05-aaR,.05+aaR,min(dR,dS));
  return vec2(lead,h21(vec2(ring,floor(mod(s,n)))));
}
// цвет = mix(mix(cyan*.55, cyan, g.y), ink, g.x) без освещения; «свет на полу» — отдельная декаль

// 5. Зерно бумаги: умножать готовый цвет на 1.+grain()
float grain(vec2 frag){ return (h21(floor(frag))-.5)*.06+(vnoise(frag*vec2(.9,.08))-.5)*.05; }
```

Контур тушью — вывернутая оболочка (второй меш, `side: BackSide`), толщина постоянна в пикселях:

```glsl
#version 300 es
precision highp float;
in vec3 position; in vec3 aSmoothNormal;            // усреднённая нормаль, запекается один раз
uniform mat4 modelViewMatrix,projectionMatrix; uniform mat3 normalMatrix;
uniform vec2 uRes; uniform float uPx;
void main(){
  vec4 c=projectionMatrix*modelViewMatrix*vec4(position,1.);
  vec3 n=normalize(normalMatrix*aSmoothNormal);
  vec2 d=(projectionMatrix*vec4(n,0.)).xy*uRes; float l=length(d);
  if(l>1e-5) c.xy+=d/l*uPx*2./uRes*c.w;
  gl_Position=c;
}
```

Без усреднённых нормалей оболочка рвётся на острых рёбрах. Этот шейдер только скомпилирован, на модели не проверялся.

**Подключение.** Код рассчитан на `RawShaderMaterial` с `glslVersion: GLSL3` (строку `#version` добавит three). Преобразование линейного цвета в sRGB такой материал сам не делает.

**Готовые реализации с разрешительными лицензиями:**
- [R3FSketchMaterial](https://github.com/abhishekmill/R3FSketchMaterial), MIT — штриховка, контур с выбросами, тени штрихом; ближайший аналог нашего стиля.
- three.js `OutlineEffect`, `HalftonePass`, `DotScreenPass`, `FilmPass`, MIT.
- [postprocessing](https://github.com/pmndrs/postprocessing) 6.39.6, Zlib. `GodRaysEffect` делает 60 выборок на пиксель, конусы дешевле.
- Основа метода: Praun и др., 2001, [Real-Time Hatching](https://gfx.cs.princeton.edu/proj/hatching/).
- [Codrops Ink Shader](https://github.com/propagande-studio/Codrops-Ink-Shader) — лицензию не проверил, код не брать.

## 5. Живые 2D-персонажи

| Технология | Условия | Решение |
|---|---|---|
| [Live2D Cubism](https://www.live2d.com/en/sdk/license/) | Закрытое ядро, для публикации нужен договор; исключение — частные лица и компании с оборотом до 10 млн иен | Не берём |
| [Spine](https://esotericsoftware.com/spine-runtimes-license) 4.3 | Для встраивания нужна лицензия редактора; она нужна и тем, кто меняет исходники | **Блокер** для открытого репозитория |
| [Rive](https://rive.app/pricing) 2.61.0 | Рантайм MIT, редактор закрытый; на бесплатном плане заставка Rive, снятие от 9 $/мес | Не берём |
| [Inochi2D](https://github.com/Inochi2D/inochi2d) | BSD-2-Clause, SDK на D | Зрелость веб-рантайма не проверена |

Достаточно своей деформации. Плоскость, например 24×32 сегмента, и карта весов `uRig` (R — волосы, G — грудь, B — голова):

```glsl
#version 300 es
precision highp float;
in vec3 position; in vec2 uv;
uniform mat4 modelViewMatrix,projectionMatrix; uniform sampler2D uRig;
uniform float uTime,uMotion,uEmphasis,uSeed; out vec2 vUv;
void main(){
  vUv=uv; vec3 p=position; vec4 rig=textureLod(uRig,uv,0.);
  float t=uTime+uSeed*6.2831, br=sin(t*1.55)*uMotion;
  p.y+=br*.006*smoothstep(.0,.9,uv.y); p.x+=(uv.x-.5)*br*.010*rig.g;       // дыхание
  float lag=(1.-uv.y)*2.4;
  p.x+=rig.r*rig.r*uMotion*(sin(t*1.1-lag)*.018+sin(t*2.3-lag*1.7)*.007);  // волосы с запаздыванием
  p.xy+=rig.b*uMotion*vec2(sin(t*.7)*.004,sin(t*1.55-.6)*.003);            // голова
  float e=uEmphasis*uMotion;                                                // -1 сжатие .. +1 вытяжение
  p.y*=1.+.06*e; p.x*=1.-.045*e;                                            // опора y=0 — кромка трибуны
  gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}
```

```glsl
#version 300 es
precision highp float;
in vec2 vUv; out vec4 o;
uniform sampler2D uBody,uFace; uniform vec4 uFaceRect,uFaceCell; uniform float uDim,uSdfWidth;
void main(){
  vec4 b=texture(uBody,vUv);                        // rgb — цвет, a — SDF силуэта (.5 = край)
  vec2 f=(vUv-uFaceRect.xy)/uFaceRect.zw;           // область лица; выражения — в атласе
  vec4 fc=texture(uFace,uFaceCell.xy+clamp(f,0.,1.)*uFaceCell.zw);
  float inside=step(0.,f.x)*step(f.x,1.)*step(0.,f.y)*step(f.y,1.);
  vec3 c=mix(b.rgb,fc.rgb,fc.a*inside);
  float w=fwidth(b.a), fig=smoothstep(.5-w,.5+w,b.a);
  float stk=smoothstep(.5-uSdfWidth-w,.5-uSdfWidth+w,b.a);                  // белая обводка-наклейка
  c=mix(vec3(1.),c,fig); c=mix(c,vec3(dot(c,vec3(.3,.59,.11)))*.42,uDim);   // uDim — не говорит
  if(stk<.01) discard; o=vec4(c*stk,stk);           // premultipliedAlpha
}
```

- Оба шейдера скомпилированы, но на готовом спрайте не проверялись: слоёв пока нет.
- Обводка строится из SDF, поэтому её толщина настраивается и её не нужно вырезать из картинки.
- Моргание: раз в 2,5–6 с на 120–150 мс, время — от `hash(caseId, actor, n)`, чтобы повтор совпадал.
- Рот двигается, только пока печатается реплика.
- `uTime` берётся из времени повтора, `uMotion = 0` в упрощённом режиме.
- Позы меняются подменой текстуры со сжатием на 90–120 мс, без плавного наложения двух рисунков.

Минимум на персонажа: тело, 2–3 позы рук, глаза (открыты, прищур, закрыты), рот (закрыт, полуоткрыт, открыт), карта весов.

## 6. Вырезание персонажей из раскадровок

| Модель | Лицензия | Замечание |
|---|---|---|
| [isnet-anime](https://github.com/SkyTNT/anime-segmentation) | Код и [веса Apache-2.0](https://huggingface.co/skytnt/anime-seg/discussions/4) (ответ автора) | 176 МБ ONNX, обучена на аниме. **Первый выбор** |
| [BiRefNet v1](https://github.com/ZhengPeng7/BiRefNet) | MIT; автор разрешает коммерческое применение весов, часть обучающих данных некоммерческая | Точнее на краях по назначению, 3,5–4,8 ГБ памяти, не под аниме |
| [BiRefNet-V2](https://github.com/ZhengPeng7/BiRefNet-V2) | Код MIT, веса ещё и под **лицензией DINOv3** | Веса общего назначения не выпущены |
| [rembg](https://github.com/danielgatis/rembg) | Сам MIT | Обёртка; см. предупреждения |

**Предупреждения о rembg:**
- Модель по умолчанию — `bria-rmbg`, для коммерции нужен платный договор. Всегда указывать `-m isnet-anime`.
- Сессии `withoutbg` и `atlascloud` отправляют картинки в облако. Не использовать.

**[измерено] Проба без нейросети** на трёх фигурах из экранов 07 и 08:
- Заливка фона до белой обводки сработала в 1 случае из 3, и там остались куски фона между прядями. В двух других обводка разорвана или перекрыта, и заливка съела фигуру.
- GrabCut дал узнаваемый силуэт во всех трёх, но захватил трибуну, спинку кресла и фон между прядями.

Вывод: простых методов мало, но GrabCut годится для черновика. Модели **не скачивались и не проверялись**: загрузка весов требует разрешения пользователя.

**CPU.** Около 20 картинок 1024×1024 — разовая офлайн-задача. Для ISNet ожидаю секунды на картинку [оценка].

**Порядок работы:**
1. Вырезать область фигуры из самого крупного кадра. Лучший источник — `03_cast.png`, но низ фигур закрыт плашками.
2. Дополнить до квадрата, не растягивать: rembg растягивает, оригинальный `inference.py` дополняет.
3. Прогнать isnet-anime, убрать мелкие острова, очистить цвет края (`-dc`).
4. Срезать белую обводку сужением маски на её толщину.
5. Поправить вручную волосы, руки и границу с трибуной.
6. Построить SDF, обводку рисует шейдер.

**Пределы.** Модели дают одну маску переднего плана и не разделяют людей. Для экранов 09, 10 и 15 нужны ручная маска или подсказки SAM. Закрытые части тела восстановить нельзя. Поэтому вырезанные фигуры — **заглушки**; для финала нужны отдельно нарисованные слои, как требует `ART.md`.

## 7. Шрифты

Проверены сами файлы: таблицы символов, оси, тексты лицензий. Отношение «ширина / высота заглавных» считалось для строки «ДВОЙНАЯ ОТПРАВКА»; в раскадровке оно около **7,1**.

| Шрифт | Лицензия | Курсив | Отношение | Кириллица |
|---|---|---|---|---|
| **Sofia Sans Extra Condensed Italic 900** | OFL | да, −9°, вес 1–1000 | 10,4 | Русская полная, нет ₽ и казахских букв |
| Alumni Sans Italic 900 | OFL | −8° | 10,8 | Русская полная, нет казахских |
| Fira Sans Extra Condensed Black Italic | OFL | −8°, статический | 11,3 | Русская и казахская |
| Oswald 700 | OFL | **нет** | 11,0 | Русская и казахская |
| Roboto Flex, ширина 25, вес 800 | OFL | ось наклона −10° | 8,6 | Полная; просветы забиваются, 1,7 МБ |
| Science Gothic, ширина 50, вес 900 | OFL | −10° | 15,6 | Полная; слишком широкий |
| Alumni Sans Collegiate One | OFL | −8° | 10,3 | Контурный, не подходит |
| Bebas Neue, Anton, Phudu | OFL | — | — | **Русских букв нет** |

Ни один свободный шрифт не повторяет надписи раскадровки точно: все шире. Ближе всего по форме — Sofia Sans Extra Condensed Italic, сжатая до 0,70–0,72 по горизонтали (отношение 7,5):

```css
.display { font: 900 64px/0.95 "Sofia Sans Extra Condensed", "PT Sans", sans-serif;
           font-style: italic; text-transform: uppercase; }
.display > span { display: inline-block; transform: scaleX(.72) skewX(-2deg); transform-origin: 0 100%; }
```

`transform` не меняет место в раскладке, поэтому ширину блока нужно компенсировать. Сжатие — только для крупных декоративных заголовков, не для кнопок и текста.

**Набор:**
- Заголовки: Sofia Sans Extra Condensed Italic (`@fontsource-variable/sofia-sans-extra-condensed` 5.3.1).
- Текст: PT Sans (`@fontsource/pt-sans` 5.3.1), ближе всего к раскадровке, есть казахские буквы. Начертания только Regular и Bold с курсивами. Если нужны промежуточные веса — Source Sans 3 (5.3.2).
- Код: JetBrains Mono (`@fontsource-variable/jetbrains-mono` 5.3.1), русские буквы и псевдографика есть. Нет ✓ и ✗ — рисовать SVG.

Все под OFL-1.1: файлы кладём в приложение вместе с текстами лицензий. У PT Sans и Source Sans зарезервированы имена, поэтому изменённую версию нельзя распространять под прежним именем. Берём готовые файлы без изменений.

Если понадобится казахский интерфейс, заголовки переключить на Fira Sans Extra Condensed.

## 8. Производительность и доступность

### Бюджет кадра [оценка, кроме строк шейдеров]

Цель — 60 кадров/с (16,6 мс) на встроенной графике в 1920×1080, запасной режим — 30.

| Статья | Предел |
|---|---|
| GPU всего | 10 мс |
| Штриховка зала | 3 мс |
| Лучи, не более 3 | 1,5 мс |
| Зерно и полутон одним проходом | 1 мс |
| JS сцены | 3 мс |
| Вызовы отрисовки | до 150 |
| Плотность пикселей | 1–1,5 |
| Текстуры в видеопамяти | до 256 МБ |

- Теней в реальном времени нет: запечённые пятна и декали.
- Зрители — один инстансированный меш или плоскость.
- Порядок снижения качества: плотность пикселей → лучи → зерно → 30 кадров/с.
- На паузе и в чтении — `demand`: кадр рисуется, только если что-то изменилось.
- Материалы компилировать заранее (`compileAsync`), иначе первая врезка дёрнется.

R3F советует держать вызовы отрисовки в пределах нескольких сотен, максимум около 1000.

### Вспышки: WCAG 2.3.1

Не более трёх вспышек за секунду, иначе площадь мигания должна быть мала — около 21 824 CSS-пикселей в блоке 341×256 ([разъяснение](https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html)).

**Цвет Рейны `#FF007F` считается насыщенным красным**: R/(R+G+B) = 1/(1+0+0,212) ≈ 0,825 при пороге 0,8. Полноэкранное мигание этим цветом попадает под более строгий красный порог. Правила врезки:
- не больше одной смены яркости на врезку и не чаще одной врезки в секунду, в том числе на скорости ×4;
- появление — сдвигом или шторкой, не миганием;
- розовый — плашкой, а не вспышкой во весь экран.

### Упрощённый режим

Включается по `prefers-reduced-motion` или вручную в настройках.

| Обычно | Упрощённо |
|---|---|
| Пролёт камеры 480 мс | Мгновенная смена ракурса |
| Врезка «ВОЗРАЖЕНИЕ!» 720 мс | Статичная плашка с тем же текстом |
| Тряска, параллакс, вспышки | Нет |
| Дыхание, волосы, моргание | Нет (`uMotion = 0`) |
| Печать по буквам | Текст сразу |

### Остальное

- `<canvas aria-hidden="true">`; всё происходящее дублируется в DOM. Живой регион — `polite`, по одной реплике, без побуквенной печати.
- Любое движение дольше 5 с можно остановить (WCAG 2.2.2).
- Пробел управляет воспроизведением только вне полей ввода и кнопок.
- Наклон — у подложек и заголовков; основной текст горизонтален.

## Что не проверено

1. Частота кадров целой сцены и расход батареи: сцены ещё нет.
2. Качество и скорость isnet-anime и BiRefNet на раскадровках.
3. Поведение сворачивания в Tauri/WebView2 на этой машине.
4. Шейдеры контура и спрайта на реальных моделях и слоях.
5. Веб-рантайм Inochi2D; лицензия Codrops Ink Shader.

**Первый эксперимент:** серый зал, три спрайта-заглушки, все материалы, прогон `demo/case.jsonl`. Замерить кадр на 1366×768, 1920×1080 и 2560×1440 и проверить сворачивание. Это закрывает пункты 1, 3 и 4 и требование кита выбрать рендерер после замера.

## Что берём

- three.js 0.187.0, WebGL2 — MIT
- @react-three/fiber 9.8.2; @react-three/drei 10.7.9 точечно — MIT
- Motion 15.0.3 — MIT; WAAPI
- Свой режиссёр `plan` / `stage` / `skip` и поза камеры как функция времени
- Свои шейдеры: штриховка, полутон, контур, лучи, витраж, зерно, спрайт
- isnet-anime для временных спрайтов — Apache-2.0, после разрешения на загрузку
- Sofia Sans Extra Condensed Italic, PT Sans, JetBrains Mono — OFL-1.1
- По необходимости: postprocessing 6.39.6 (Zlib), camera-controls 3.1.2 (MIT), anime.js 5.1.0 (MIT)

## Что не берём

| Что | Причина |
|---|---|
| three.js 0.188.0 | Вне диапазона `postprocessing` |
| WebGPU | Зависание в WebView2, нужен TSL |
| PixiJS, Babylon.js, CSS 3D для зала | Нет 3D / тяжелее / нет шейдеров |
| GSAP | Можно по закону, но лицензия не открытая |
| Pixi'VN | LGPL-2.1, ведёт свой сценарий вместо журнала |
| Theatre.js | Нет релизов с мая 2024, studio под AGPL-3.0 |
| Live2D, Spine, Rive | Закрытые ядро или редактор, договоры и платные планы |
| `bria-rmbg`, облачные сессии rembg | Платная лицензия; отправка картинок наружу |
| BiRefNet-V2 | Нет весов общего назначения, условия DINOv3 |
| Bebas Neue, Anton, Phudu | Нет русских букв |
| Вырезанные фигуры в финале | Нет слоёв, закрытые части не восстановить |

## Прочитанные коммиты

r3f `d23a8b4`, three.js `0fe7e6b`, postprocessing `a1f1035`, camera-controls `c516011`, pixi-vn `29b54cf`, monogatari `34fd56c`, renpy `86f1bee`, theatre `6ea82b9`, R3FSketchMaterial `dbdfe82`, rembg `8854c62`, anime-segmentation `55d8740`, BiRefNet `f795b9a`, BiRefNet-V2 `7a19ec0`, inochi2d `08aa172`, google/fonts `ba5b6e5`. Большинство клонов неглубокие; three.js, renpy, inochi2d и google/fonts — частичные.
