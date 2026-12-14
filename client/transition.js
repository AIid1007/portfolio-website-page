// Page transition: Prussian-blue ink blooms out from where you click, covers the page,
// and on the next page draws back to reveal it. Drawn with a three.js shader.
// Bundled by scripts/build.mjs (esbuild) into dist/assets/transition.js.
//
// Skipped entirely for visitors who ask for reduced motion. If WebGL is unavailable it
// falls back to a plain CSS circle wipe.

import { WebGLRenderer, Scene, OrthographicCamera, Mesh, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from 'three';

const KEY = 'ink-from';
const COVER_MS = 620;
const REVEAL_MS = 820;
const root = document.documentElement;
const still = matchMedia('(prefers-reduced-motion: reduce)');

// ---------- shader ----------
const frag = /* glsl */ `
  precision highp float;
  uniform vec2 uRes;
  uniform vec2 uFrom;      // pixels, origin of the bloom
  uniform float uFar;      // pixels, distance from the origin to the farthest corner
  uniform float uP;        // 0..1 progress
  uniform float uReveal;   // 0 = ink grows (cover), 1 = hole grows (reveal)
  uniform float uTime;
  uniform vec3 uInk;
  uniform vec3 uEdge;
  varying vec2 vUv;

  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
    return v;
  }

  void main() {
    vec2 px = vUv * uRes;
    float d = distance(px, uFrom) / uFar;            // 1.0 = farthest corner
    vec2 q = px / min(uRes.x, uRes.y) * 3.0;
    float n = fbm(q + uTime * 0.25) - 0.5;           // ragged, slowly moving edge
    float e = uP;
    float r = e * 1.14;                              // just past 1 so the ragged edge clears the corners
    float edge = d + n * 0.18 * (1.0 - e * 0.4) - r;
    float ink = 1.0 - smoothstep(-0.012, 0.004, edge);     // 1 inside the bloom
    float rim = smoothstep(-0.022, -0.006, edge) * ink;     // thin warm edge just inside the ink
    if (uReveal > 0.5) { ink = 1.0 - ink; rim = smoothstep(0.002, 0.008, edge) * (1.0 - smoothstep(0.012, 0.024, edge)); }
    float grain = (hash(px + uTime) - 0.5) * 0.035;  // paper-like texture in the ink
    vec3 col = mix(uInk + grain, uEdge, rim * 0.75);
    float a = clamp(ink, 0.0, 1.0);
    gl_FragColor = vec4(col * a, a);
  }`;

const vert = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// ---------- renderer (lazy, one per page) ----------
let gl = null;
function setup() {
  if (gl !== null) return gl;
  try {
    const canvas = document.createElement('canvas');
    canvas.className = 'ink-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);
    const uniforms = {
      uRes: { value: new Vector2() },
      uFrom: { value: new Vector2() },
      uFar: { value: 1 },
      uP: { value: 0 },
      uReveal: { value: 0 },
      uTime: { value: 0 },
      // raw sRGB values: the shader writes them straight out, no colour-space conversion
      uInk: { value: new Vector3(0x00, 0x31, 0x53).divideScalar(255) },  // Prussian blue, the site accent
      uEdge: { value: new Vector3(0xd9, 0x8a, 0x4e).divideScalar(255) }, // warm sunset edge
    };
    const mat = new ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms, transparent: true, depthTest: false, depthWrite: false });
    const scene = new Scene();
    scene.add(new Mesh(new PlaneGeometry(2, 2), mat));
    const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const size = () => {
      renderer.setSize(innerWidth, innerHeight, false);
      uniforms.uRes.value.set(innerWidth, innerHeight);
    };
    size();
    addEventListener('resize', size);
    document.body.append(canvas);
    gl = { canvas, renderer, scene, cam, uniforms };
  } catch {
    gl = false; // no WebGL: CSS fallback
  }
  return gl;
}

const far = (x, y) => Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// Animate the ink. Resolves when done.
function play({ x, y, reveal, ms }) {
  const g = setup();
  if (!g) return cssWipe({ x, y, reveal, ms });
  const u = g.uniforms;
  u.uFrom.value.set(x, innerHeight - y); // shader y runs bottom-up
  u.uFar.value = far(x, y);
  u.uReveal.value = reveal ? 1 : 0;
  g.canvas.classList.add('on');
  const t0 = performance.now();
  return new Promise((done) => {
    const frame = (now) => {
      const t = Math.min(1, (now - t0) / ms);
      u.uP.value = ease(t);
      u.uTime.value = now / 1000;
      g.renderer.render(g.scene, g.cam);
      if (t < 1) requestAnimationFrame(frame);
      else {
        if (reveal) g.canvas.classList.remove('on');
        done();
      }
    };
    requestAnimationFrame(frame);
  });
}

// Fallback for browsers without WebGL.
function cssWipe({ x, y, reveal, ms }) {
  let el = document.querySelector('.ink-css');
  if (!el) { el = document.createElement('div'); el.className = 'ink-css'; el.setAttribute('aria-hidden', 'true'); document.body.append(el); }
  const r = far(x, y);
  const from = reveal ? `circle(${r}px at ${x}px ${y}px)` : `circle(0px at ${x}px ${y}px)`;
  const to = reveal ? `circle(0px at ${x}px ${y}px)` : `circle(${r}px at ${x}px ${y}px)`;
  el.style.display = 'block';
  const a = el.animate([{ clipPath: from }, { clipPath: to }], { duration: ms, easing: 'cubic-bezier(.65,0,.35,1)', fill: 'forwards' });
  return a.finished.then(() => { if (reveal) el.style.display = 'none'; });
}

// ---------- arriving on a page ----------
function arrive() {
  let from = null;
  try { from = JSON.parse(sessionStorage.getItem(KEY) || 'null'); sessionStorage.removeItem(KEY); } catch { /* storage blocked */ }
  if (!from || still.matches) { root.classList.remove('ink-in'); return; }
  const x = from.x * innerWidth;
  const y = from.y * innerHeight;
  const g = setup();
  if (g) {
    // draw the fully-covered frame before removing the CSS cover, so there is no flash
    g.uniforms.uP.value = 0;
    g.uniforms.uReveal.value = 1;
    g.uniforms.uFrom.value.set(x, innerHeight - y);
    g.uniforms.uFar.value = far(x, y);
    g.canvas.classList.add('on');
    g.renderer.render(g.scene, g.cam);
  }
  root.classList.remove('ink-in');
  play({ x, y, reveal: true, ms: REVEAL_MS });
}

// ---------- leaving through an internal link ----------
let leaving = false;
function isInternal(a, e) {
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return false;
  if (a.target && a.target !== '_self') return false;
  if (a.hasAttribute('download')) return false;
  const raw = a.getAttribute('href') || '';
  if (!raw || raw.startsWith('#')) return false;
  let u;
  try { u = new URL(a.href, location.href); } catch { return false; }
  if (u.origin !== location.origin) return false;
  // same page, only the hash differs: let the browser scroll
  if (u.pathname === location.pathname && u.search === location.search && u.hash) return false;
  return u;
}

document.addEventListener('click', (e) => {
  if (still.matches || leaving) return;
  const a = e.target.closest?.('a[href]');
  const u = isInternal(a, e);
  if (!u) return;
  e.preventDefault();
  leaving = true;
  const x = e.clientX || innerWidth / 2;
  const y = e.clientY || innerHeight / 2;
  try { sessionStorage.setItem(KEY, JSON.stringify({ x: x / innerWidth, y: y / innerHeight })); } catch { /* fine: next page just won't animate */ }
  const go = () => { location.href = u.href; };
  const safety = setTimeout(go, COVER_MS + 400); // never trap the visitor
  play({ x, y, reveal: false, ms: COVER_MS }).then(() => { clearTimeout(safety); go(); });
});

// Back/forward cache: a page restored from history must not stay covered in ink.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  leaving = false;
  root.classList.remove('ink-in');
  if (gl) gl.canvas.classList.remove('on');
  document.querySelector('.ink-css')?.style.setProperty('display', 'none');
});

// ---------- in-page swaps (canvas view ⇄ index view) ----------
// canvas.js calls window.inkSwap(x, y, fn): cover, run fn while hidden, reveal.
window.inkSwap = async (x, y, fn) => {
  if (still.matches) { fn(); return; }
  x = x || innerWidth / 2; y = y || innerHeight / 2;
  await play({ x, y, reveal: false, ms: 420 });
  fn();
  await play({ x, y, reveal: true, ms: 560 });
};

arrive();
