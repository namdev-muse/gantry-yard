// The Gantry Yard v0.5.0 — 3D container-yard stacking puzzle.
// Three.js 0.160.0 via CDN import map, no build step. Sim in
// physics.js (pure/deterministic); this file owns scene, crane
// animation, manifest UI, audio and input. Discrete taps only.
import * as THREE from 'three';
import {
  VERSION, COLOURS, LEVELS, createGame, applyMove, validatePick,
  validateDrop, bayMatches, scoreFor, rankFor, capacityOf, fuelCost,
} from './physics.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const easeInOut = (t) => t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const easeOut = (t) => 1 - Math.pow(1 - t, 3);

// ---------- settings + progress ----------
const settings = Object.assign(
  { volume: 80, shake: true, flash: true, music: true, sfx: true, text: false, contrast: false, muted: false },
  JSON.parse(localStorage.getItem('gantry-yard-settings') || '{}'));
const progress = Object.assign(
  { unlocked: 1, best: {} },
  JSON.parse(localStorage.getItem('gantry-yard-progress') || '{}'));
// ?unlock=1 / ?level=N widen the in-memory unlock for playtests,
// but only genuinely earned unlocks + bests are persisted (M3 fix:
// clears under ?unlock=1 used to vanish from the save entirely).
let earnedUnlocked = progress.unlocked;
if (params.get('unlock') === '1') progress.unlocked = LEVELS.length;
function saveSettings() { localStorage.setItem('gantry-yard-settings', JSON.stringify(settings)); }
function saveProgress() {
  localStorage.setItem('gantry-yard-progress',
    JSON.stringify({ unlocked: earnedUnlocked, best: progress.best }));
}
function applySettings() {
  document.body.classList.toggle('large-text', settings.text);
  document.body.classList.toggle('high-contrast', settings.contrast);
  $('btn-mute').textContent = settings.muted ? 'Sound: off' : 'Sound: on';
  $('btn-mute-hud').textContent = settings.muted ? '✕' : '♪';
  if (audio.master) audio.master.gain.value = settings.muted ? 0 : settings.volume / 100 * 0.9;
  if (audio.musicGain) audio.musicGain.gain.value = settings.music && !settings.muted ? 0.05 : 0;
}

// ---------- audio: Web Audio clanks, horn, harbour pad ----------
const audio = { ctx: null, master: null, musicGain: null };
function ensureAudio() {
  if (audio.ctx) { if (audio.ctx.state === 'suspended') audio.ctx.resume(); return; }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    audio.ctx = ctx;
    audio.master = ctx.createGain();
    audio.master.connect(ctx.destination);
    audio.musicGain = ctx.createGain();
    audio.musicGain.connect(audio.master);
    // Slow harbour pad: two detuned triangles through a lowpass.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 520;
    filter.connect(audio.musicGain);
    [110, 164.8, 220].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle'; osc.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = 0.33;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.05 + i * 0.023;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = 0.16;
      lfo.connect(lfoGain); lfoGain.connect(g.gain);
      osc.connect(g); g.connect(filter); osc.start(); lfo.start();
    });
    applySettings();
  } catch { /* audio is garnish, never a blocker */ }
}
function tone(freq, dur, type = 'sine', gain = 0.2, slideTo = null) {
  if (!audio.ctx || !settings.sfx || settings.muted) return;
  const ctx = audio.ctx; const t = ctx.currentTime;
  const osc = ctx.createOscillator(); const g = ctx.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g); g.connect(audio.master); osc.start(t); osc.stop(t + dur + 0.02);
}
function noiseBurst(dur, gain, filterFreq, slideTo = null) {
  if (!audio.ctx || !settings.sfx || settings.muted) return;
  const ctx = audio.ctx; const t = ctx.currentTime;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / data.length);
  const src = ctx.createBufferSource(); src.buffer = buffer;
  const filter = ctx.createBiquadFilter(); filter.type = 'bandpass';
  filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);
  if (slideTo) filter.frequency.exponentialRampToValueAtTime(slideTo, ctx.currentTime + dur);
  const g = ctx.createGain(); g.gain.value = gain;
  src.connect(filter); filter.connect(g); g.connect(audio.master); src.start(t);
}
const sfx = {
  // M3 feel: every crane beat has its own voice — winch hum pitched
  // by load, spreader lock clack, swing whoosh, layered drop thud.
  lift(heavy = false) {
    tone(heavy ? 52 : 72, 0.55, 'sawtooth', 0.055, heavy ? 84 : 122);
    tone(heavy ? 104 : 144, 0.4, 'triangle', 0.03, heavy ? 168 : 244);
    noiseBurst(0.2, 0.045, 800, 1500);
  },
  lock() { noiseBurst(0.09, 0.2, 2600); tone(740, 0.12, 'square', 0.045, 520); },
  swing(heavy = false) { noiseBurst(0.55, heavy ? 0.07 : 0.05, 420, 1150); },
  creak() { tone(196, 0.3, 'sawtooth', 0.018, 164); },
  clank(heavy = false) {
    noiseBurst(0.24, heavy ? 0.42 : 0.32, heavy ? 1300 : 2100);
    tone(heavy ? 82 : 110, 0.4, 'sine', heavy ? 0.3 : 0.2, 55); // thud
    tone(196, 0.35, 'square', 0.07, 147);
    tone(587, 0.18, 'triangle', 0.06, 440);
    setTimeout(() => noiseBurst(0.1, 0.08, 3000), 70); // chain rattle
  },
  denial() { tone(140, 0.22, 'square', 0.09, 98); noiseBurst(0.1, 0.08, 500); },
  stamp() {
    noiseBurst(0.14, 0.3, 650); tone(196, 0.3, 'sine', 0.16, 120);
    tone(330, 0.25, 'triangle', 0.12, 392);
  },
  tick() { tone(880, 0.05, 'sine', 0.04); },
  queued() { tone(660, 0.06, 'sine', 0.035); setTimeout(() => tone(880, 0.06, 'sine', 0.035), 55); },
  horn() {
    tone(174, 0.9, 'sawtooth', 0.1); tone(261, 0.9, 'sawtooth', 0.07);
    setTimeout(() => tone(220, 0.7, 'sawtooth', 0.08), 320);
    setTimeout(() => { tone(659, 0.7, 'sine', 0.07); tone(988, 0.55, 'sine', 0.04); }, 520);
  },
  bell() { tone(659, 0.8, 'sine', 0.12); tone(988, 0.6, 'sine', 0.06); },
};

// ---------- renderer / scene ----------
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
try {
  const gl = renderer.getContext();
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererName = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
  if (/swiftshader|llvmpipe|software/i.test(rendererName)) {
    renderer.setPixelRatio(0.5); // adaptive: keep headless checks interactive
    renderer.shadowMap.autoUpdate = false; // static shadow bake on software GL
    renderer.shadowMap.needsUpdate = true;
  }
} catch { /* keep full fidelity */ }
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
$('canvas-wrap').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xf0c49a, 42, 110);
const camera = new THREE.PerspectiveCamera(46, 1, 0.5, 900);
const camBase = new THREE.Vector3(0, 11.8, 20.8);
const camLook = new THREE.Vector3(0, 3.4, -0.6);
let trauma = 0;

const hemi = new THREE.HemisphereLight(0xbcd3e8, 0x8a6a4e, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffd9a3, 2.5);
sun.position.set(-18, 20, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(1536, 1536);
sun.shadow.camera.left = -24; sun.shadow.camera.right = 24;
sun.shadow.camera.top = 20; sun.shadow.camera.bottom = -14;
sun.shadow.camera.far = 70; sun.shadow.bias = -0.0004;
scene.add(sun);
const fill = new THREE.DirectionalLight(0x9fc4d8, 0.55);
fill.position.set(16, 10, 18);
scene.add(fill);
// Dawn rim from behind the ship: separates crane + stacks from sky (M5).
const rim = new THREE.DirectionalLight(0xffb37a, 1.15);
rim.position.set(-10, 9, -26);
scene.add(rim);

// Dawn sky dome: slate blue up top melting to peach at the horizon.
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(420, 24, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {},
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vP;
      void main(){
        float h = clamp(normalize(vP).y, -0.08, 1.0);
        vec3 horizon = vec3(0.941, 0.769, 0.604);
        vec3 mid = vec3(0.90, 0.74, 0.60);
        vec3 top = vec3(0.42, 0.56, 0.70);
        vec3 c = mix(horizon, mid, smoothstep(0.02, 0.38, h));
        c = mix(c, top, smoothstep(0.18, 0.75, h));
        vec3 dir = normalize(vP);
        float sunAmt = pow(max(dot(dir, normalize(vec3(-0.62, 0.16, -0.77))), 0.0), 18.0);
        c += vec3(1.0, 0.62, 0.30) * sunAmt * 0.55;
        float core = pow(max(dot(dir, normalize(vec3(-0.62, 0.16, -0.77))), 0.0), 220.0);
        c += vec3(1.0, 0.85, 0.60) * core * 0.9;
        float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
        c += (dither - 0.5) / 255.0 * 5.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  }));
scene.add(sky);

// ---------- procedural textures ----------
function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
const containerTexCache = new Map();
function containerTexture(colour, kind) {
  const key = `${colour}:${kind}`;
  if (containerTexCache.has(key)) return containerTexCache.get(key);
  const base = COLOURS[colour].css;
  const tex = canvasTexture(512, 224, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    // Corrugation ribs.
    for (let x = 0; x < w; x += 32) {
      g.fillStyle = 'rgba(255,255,255,0.13)'; g.fillRect(x, 0, 9, h);
      g.fillStyle = 'rgba(0,0,0,0.20)'; g.fillRect(x + 20, 0, 10, h);
    }
    // Weathering: rust streaks and scuffs (seeded by colour name).
    let seed = [...key].reduce((a, ch) => a + ch.charCodeAt(0) * 31, 7);
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(122,66,34,${0.05 + rnd() * 0.16})`;
      const x = rnd() * w; g.fillRect(x, rnd() * h * 0.4, 3 + rnd() * 7, 30 + rnd() * 120);
    }
    g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, h - 16, w, 16);
    g.fillStyle = 'rgba(255,255,255,0.20)'; g.fillRect(0, 0, w, 8);
    // Stencil identity: shipping-line code + box number.
    const dark = colour === 'cream' || colour === 'mustard';
    g.fillStyle = dark ? 'rgba(34,48,58,0.88)' : 'rgba(250,243,224,0.92)';
    g.font = '800 64px "Arial Narrow", Arial, sans-serif';
    g.fillText(`GY-${COLOURS[colour].code}`, 30, 88);
    g.font = '700 34px "Courier New", monospace';
    g.fillText(`${1000 + (seed % 9000)} · MAX 30480 KG`, 32, 140);
    if (kind === 'heavy') {
      g.fillStyle = 'rgba(20,26,32,0.85)'; g.fillRect(0, h - 58, w, 42);
      g.fillStyle = '#f3ead6'; g.font = '800 34px "Arial Narrow", Arial, sans-serif';
      g.fillText('HEAVY LIFT', 30, h - 26);
    } else if (kind === 'fragile') {
      g.fillStyle = 'rgba(243,234,214,0.96)'; g.fillRect(0, h - 66, w, 50);
      g.fillStyle = '#a33b2a'; g.font = '800 34px "Arial Narrow", Arial, sans-serif';
      g.fillText('FRAGILE — NOTHING ON TOP', 30, h - 30);
    }
  });
  containerTexCache.set(key, tex);
  return tex;
}
function roofTexture(colour) {
  const key = `roof:${colour}`;
  if (containerTexCache.has(key)) return containerTexCache.get(key);
  const tex = canvasTexture(512, 288, (g, w, h) => {
    g.fillStyle = COLOURS[colour].css; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 36) {
      g.fillStyle = 'rgba(255,255,255,0.15)'; g.fillRect(x, 0, 11, h);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x + 23, 0, 11, h);
    }
    let seed = [...key].reduce((a, ch) => a + ch.charCodeAt(0) * 17, 3);
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 30; i++) {
      g.fillStyle = `rgba(122,66,34,${0.05 + rnd() * 0.15})`;
      g.beginPath(); g.ellipse(rnd() * w, rnd() * h, 8 + rnd() * 30, 4 + rnd() * 12, 0, 0, Math.PI * 2); g.fill();
    }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
  });
  containerTexCache.set(key, tex);
  return tex;
}
function endTexture(colour, kind) {
  const key = `end:${colour}:${kind}`;
  if (containerTexCache.has(key)) return containerTexCache.get(key);
  const tex = canvasTexture(288, 224, (g, w, h) => {
    g.fillStyle = COLOURS[colour].css; g.fillRect(0, 0, w, h);
    // Twin doors with four locking rods and handles.
    g.fillStyle = 'rgba(0,0,0,0.30)'; g.fillRect(w / 2 - 3, 0, 6, h);
    for (const x of [34, 104, 178, 248]) {
      g.fillStyle = 'rgba(255,255,255,0.20)'; g.fillRect(x, 8, 7, h - 16);
      g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(x + 8, 8, 6, h - 16);
      g.fillStyle = 'rgba(20,26,32,0.85)'; g.fillRect(x - 4, h / 2 - 6, 24, 11);
    }
    g.fillStyle = 'rgba(0,0,0,0.26)'; g.fillRect(0, h - 15, w, 15);
    if (kind === 'fragile') {
      g.fillStyle = 'rgba(243,234,214,0.95)'; g.fillRect(0, 16, w, 40);
      g.fillStyle = '#a33b2a'; g.font = '800 32px "Arial Narrow", Arial, sans-serif';
      g.textAlign = 'center'; g.fillText('FRAGILE', w / 2, 47);
    } else if (kind === 'heavy') {
      g.fillStyle = 'rgba(20,26,32,0.88)'; g.fillRect(0, 16, w, 40);
      g.fillStyle = '#f3ead6'; g.font = '800 32px "Arial Narrow", Arial, sans-serif';
      g.textAlign = 'center'; g.fillText('HEAVY', w / 2, 47);
    }
  });
  containerTexCache.set(key, tex);
  return tex;
}
function quayTexture() {
  return canvasTexture(512, 512, (g, w, h) => {
    g.fillStyle = '#7c7a72'; g.fillRect(0, 0, w, h);
    let seed = 4242;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 2600; i++) {
      g.fillStyle = `rgba(${40 + rnd() * 60},${42 + rnd() * 55},${40 + rnd() * 45},${0.12 + rnd() * 0.2})`;
      g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 5, 2 + rnd() * 5);
    }
    g.strokeStyle = 'rgba(34,40,44,0.5)'; g.lineWidth = 3;
    g.strokeRect(2, 2, w - 4, h - 4);
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
  });
}
function waterTexture() {
  const tex = canvasTexture(256, 256, (g, w, h) => {
    g.fillStyle = '#2f6d72'; g.fillRect(0, 0, w, h);
    let seed = 991;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 130; i++) {
      g.strokeStyle = `rgba(214,236,228,${0.05 + rnd() * 0.16})`;
      g.lineWidth = 1.5 + rnd() * 2;
      const y = rnd() * h; const x = rnd() * w; const len = 18 + rnd() * 60;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + len, y + (rnd() - 0.5) * 4); g.stroke();
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(22, 14);
  return tex;
}
function plateTexture(text) {
  return canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#33424e'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d9a441'; g.lineWidth = 7; g.strokeRect(7, 7, w - 14, h - 14);
    g.fillStyle = '#f3ead6';
    g.font = `800 ${text.length > 1 ? 52 : 72}px "Arial Narrow", Arial, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 4);
    g.fillStyle = 'rgba(243,234,214,0.65)';
    [[18, 18], [w - 18, 18], [18, h - 18], [w - 18, h - 18]].forEach(([x, y]) => {
      g.beginPath(); g.arc(x, y, 6, 0, Math.PI * 2); g.fill();
    });
  });
}

const containerMatCache = new Map();
const BOX_W = 3.05; const BOX_H = 1.38; const BOX_D = 1.72;
const MAT = {
  steel: new THREE.MeshStandardMaterial({ color: 0x3d5a66, roughness: 0.55, metalness: 0.55 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x27363f, roughness: 0.6, metalness: 0.5 }),
  cranePaint: new THREE.MeshStandardMaterial({ color: 0xc2613a, roughness: 0.5, metalness: 0.35 }),
  craneCream: new THREE.MeshStandardMaterial({ color: 0xe8dcc0, roughness: 0.55, metalness: 0.2 }),
  cable: new THREE.MeshBasicMaterial({ color: 0x1d2931 }),
  hull: new THREE.MeshStandardMaterial({ color: 0x51382c, roughness: 0.75, metalness: 0.3 }),
  hullBand: new THREE.MeshStandardMaterial({ color: 0x8c3f20, roughness: 0.7, metalness: 0.25 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf2ecdc, roughness: 0.8 }),
  timber: new THREE.MeshStandardMaterial({ color: 0x8a6a4e, roughness: 0.9 }),
  bollard: new THREE.MeshStandardMaterial({ color: 0x2c3a44, roughness: 0.5, metalness: 0.6 }),
};
function box(w, h, d, mat, x = 0, y = 0, z = 0, shadow = true) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = shadow; mesh.receiveShadow = true;
  return mesh;
}

// ---------- the yard world (static dressing) ----------
const world = new THREE.Group();
const clouds = [];
scene.add(world);
{
  const quayTex = quayTexture();
  quayTex.wrapS = quayTex.wrapT = THREE.RepeatWrapping;
  quayTex.repeat.set(9, 5);
  const quay = new THREE.Mesh(
    new THREE.PlaneGeometry(86, 34),
    new THREE.MeshStandardMaterial({ map: quayTex, roughness: 0.95 }));
  quay.rotation.x = -Math.PI / 2; quay.position.set(0, 0, 3);
  quay.receiveShadow = true;
  world.add(quay);
  // Foreground apron so portrait cameras never see past the quay edge.
  const apron = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 34),
    new THREE.MeshStandardMaterial({ map: quayTex, roughness: 0.95 }));
  apron.rotation.x = -Math.PI / 2; apron.position.set(0, -0.01, 36);
  apron.receiveShadow = true;
  world.add(apron);
  // Painted quay edge + safety stripe along the water.
  const edge = box(86, 0.55, 1.1, MAT.steelDark, 0, -0.28, -13.4, false);
  world.add(edge);
  const stripe = new THREE.Mesh(
    new THREE.PlaneGeometry(86, 0.7),
    new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.9 }));
  stripe.rotation.x = -Math.PI / 2; stripe.position.set(0, 0.02, -12.4);
  stripe.receiveShadow = true;
  world.add(stripe);
}
const waterTex = waterTexture();
const water = new THREE.Mesh(
  new THREE.PlaneGeometry(760, 520),
  new THREE.MeshStandardMaterial({ map: waterTex, roughness: 0.35, metalness: 0.1 }));
water.rotation.x = -Math.PI / 2; water.position.set(0, -0.85, -272);
world.add(water);

// Ship at berth behind the yard: hull, deck boxes, bridge, funnel.
{
  const ship = new THREE.Group();
  const hullTex = canvasTexture(1024, 128, (g, w, h) => {
    g.fillStyle = '#5d4232'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 64) {
      g.fillStyle = 'rgba(255,255,255,0.06)'; g.fillRect(x, 0, 3, h);
      g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(x + 40, 0, 8, h);
    }
    g.fillStyle = 'rgba(243,234,214,0.92)';
    g.font = '800 52px "Arial Narrow", Arial, sans-serif';
    g.fillText('MV DAWN LEDGER', 56, 62);
    g.font = '700 26px "Courier New", monospace';
    g.fillText('BERTH 7 · NO STEP', 58, 102);
    for (let i = 0; i < 12; i++) {
      g.beginPath(); g.arc(560 + i * 38, 52, 11, 0, Math.PI * 2);
      g.fillStyle = 'rgba(255,226,174,0.9)'; g.fill();
      g.strokeStyle = 'rgba(20,26,32,0.7)'; g.lineWidth = 4; g.stroke();
    }
  });
  const hullSide = new THREE.MeshStandardMaterial({ map: hullTex, roughness: 0.75, metalness: 0.3 });
  const hull = new THREE.Mesh(new THREE.BoxGeometry(52, 5.2, 7.5),
    [MAT.hull, MAT.hull, MAT.hull, MAT.hull, hullSide, MAT.hull]);
  hull.position.set(0, 1.6, 0);
  hull.castShadow = true; hull.receiveShadow = true;
  const band = box(52.2, 1.1, 7.7, MAT.hullBand, 0, -0.5, 0);
  const deck = box(50, 0.4, 7, MAT.steelDark, 0, 4.35, 0);
  ship.add(hull, band, deck);
  const bow = new THREE.Mesh(new THREE.CylinderGeometry(3.75, 3.75, 5.2, 3, 1), MAT.hull);
  bow.rotation.y = Math.PI; bow.position.set(27.5, 1.6, 0); bow.castShadow = true;
  ship.add(bow);
  const shipColours = ['teal', 'rust', 'slate', 'mustard', 'sage', 'cream'];
  for (let i = 0; i < 9; i++) {
    const levels = 1 + (i % 3 === 1 ? 1 : 0);
    for (let j = 0; j < levels; j++) {
      const c = makeContainerMesh({ colour: shipColours[(i + j * 2) % shipColours.length], kind: 'standard' }, true);
      c.position.set(-19 + i * 3.6, 4.55 + j * 1.42, 0);
      ship.add(c);
    }
  }
  const bridge = box(4.6, 7.5, 6.4, MAT.white, -23.5, 8, 0);
  const bridgeGlass = box(4.7, 1.3, 5.6,
    new THREE.MeshStandardMaterial({ color: 0x22303a, roughness: 0.25, metalness: 0.4 }), -23.5, 10.6, 0);
  const funnel = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.3, 3.4, 14), MAT.cranePaint);
  funnel.position.set(-23.5, 13.4, 0); funnel.castShadow = true;
  ship.add(bridge, bridgeGlass, funnel);
  ship.position.set(4, -0.4, -25);
  world.add(ship);
}
// Background stacks, light masts, bollards, crates: layered depth.
{
  const bgColours = ['slate', 'sage', 'rust', 'teal', 'cream', 'mustard'];
  let n = 0;
  for (const [x, z, levels] of [[-17, -8.5, 3], [-13.6, -8.5, 2], [15.5, -8.5, 3], [19, -8.5, 2],
      [-19.5, -4, 2], [20.5, -3.5, 3], [-16.5, 3.5, 1], [17.5, 4, 1]]) {
    for (let j = 0; j < levels; j++) {
      const c = makeContainerMesh({ colour: bgColours[(n + j) % bgColours.length], kind: 'standard' }, true);
      c.position.set(x, j * 1.42, z);
      c.rotation.y = (n % 2) * 0.04;
      world.add(c);
    }
    n++;
  }
  for (const x of [-14, 14]) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 11, 8), MAT.steelDark);
    mast.position.set(x, 5.5, -6); mast.castShadow = true;
    const lampBar = box(2.4, 0.22, 0.3, MAT.steelDark, x, 11, -6);
    world.add(mast, lampBar);
    for (const dx of [-0.85, 0, 0.85]) {
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8),
        new THREE.MeshStandardMaterial({ color: 0xffe2ae, emissive: 0xffc978, emissiveIntensity: 1.6 }));
      lamp.position.set(x + dx, 10.8, -6);
      world.add(lamp);
    }
  }
  for (let i = 0; i < 7; i++) {
    const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.85, 12), MAT.bollard);
    bollard.position.set(-18 + i * 6, 0.42, 6.4);
    bollard.castShadow = true;
    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.24, 12), MAT.bollard);
    cap.position.set(-18 + i * 6, 0.9, 6.4); cap.castShadow = true;
    world.add(bollard, cap);
  }
  for (const [x, z, ry] of [[-12.5, 5.6, 0.3], [12.8, 5.9, -0.2], [-11.4, 5.2, 0.9]]) {
    const crate = box(1.15, 1.15, 1.15, MAT.timber, x, 0.58, z);
    crate.rotation.y = ry;
    world.add(crate);
  }
  // Clouds: flattened cream puffs drifting over the harbour.
  for (let i = 0; i < 7; i++) {
    const cloud = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xfdf3e0, roughness: 1, transparent: true, opacity: 0.92 });
    for (let j = 0; j < 4; j++) {
      const puff = new THREE.Mesh(new THREE.SphereGeometry(1.6 + (j % 2) * 0.9, 12, 10), mat);
      puff.scale.y = 0.42;
      puff.position.set(j * 1.9 - 2.8, (j % 2) * 0.35, 0);
      cloud.add(puff);
    }
    cloud.position.set(-42 + i * 14, 21 + (i % 3) * 3.2, -46 - (i % 2) * 12);
    cloud.userData.speed = 0.14 + (i % 3) * 0.05;
    cloud.name = 'cloud';
    clouds.push(cloud);
    world.add(cloud);
  }
}
// Distant harbour layer (M5): sister crane silhouette + headland.
{
  const sil = new THREE.MeshStandardMaterial({ color: 0x6b5a52, roughness: 0.9 });
  const far = new THREE.Group();
  for (const dx of [-7, 7]) far.add(box(0.7, 15, 0.7, sil, dx, 7.5, 0, false));
  far.add(box(17, 1.1, 1.1, sil, 0, 15.2, 0, false));
  far.add(box(0.25, 6, 0.25, sil, -2, 12, 0, false));
  far.add(box(3.4, 1.6, 2, sil, -2, 8.6, 0, false));
  far.position.set(-46, 0, -58);
  world.add(far);
  const headland = new THREE.Mesh(new THREE.ConeGeometry(26, 9, 7),
    new THREE.MeshStandardMaterial({ color: 0x7d7468, roughness: 1 }));
  headland.scale.set(1.6, 1, 0.55);
  headland.position.set(58, 2.2, -72);
  world.add(headland);
  // Foam line where harbour water meets the quay wall.
  const foam = new THREE.Mesh(new THREE.PlaneGeometry(86, 0.9),
    new THREE.MeshBasicMaterial({ color: 0xeaf2e8, transparent: true, opacity: 0.5 }));
  foam.rotation.x = -Math.PI / 2; foam.position.set(0, -0.62, -13.2);
  foam.name = 'foam';
  world.add(foam);
  // Foreground dressing: rope coils + pallet stacks (never in the play path).
  const ropeMat = new THREE.MeshStandardMaterial({ color: 0xb49a6e, roughness: 0.95 });
  for (const [x, z] of [[-9.5, 6.1], [9.8, 6.3], [4.5, 7.4]]) {
    for (let j = 0; j < 3; j++) {
      const coil = new THREE.Mesh(new THREE.TorusGeometry(0.52 - j * 0.09, 0.11, 8, 20), ropeMat);
      coil.rotation.x = Math.PI / 2;
      coil.position.set(x, 0.12 + j * 0.17, z);
      coil.castShadow = true;
      world.add(coil);
    }
  }
  for (const [x, z] of [[-14.5, 6.6], [15, 6.2]]) {
    for (let j = 0; j < 4; j++) world.add(box(1.9, 0.14, 1.5, MAT.timber, x, 0.12 + j * 0.2, z));
  }
  // Painted pedestrian walkway across the foreground apron.
  const walk = new THREE.Mesh(new THREE.PlaneGeometry(44, 1.5),
    new THREE.MeshStandardMaterial({ color: 0x66766a, roughness: 0.95 }));
  walk.rotation.x = -Math.PI / 2; walk.position.set(0, 0.018, 8.6);
  walk.receiveShadow = true;
  world.add(walk);
}
// Gulls: two flapping wing planes on lazy circles.
const gulls = [];
for (let i = 0; i < 7; i++) {
  const gull = new THREE.Group();
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xf6f1e4, roughness: 0.9, side: THREE.DoubleSide });
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), wingMat);
  body.scale.set(1, 0.75, 2.1);
  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.34, 6),
    new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.7 }));
  beak.rotation.x = Math.PI / 2; beak.position.z = 0.55;
  const wingL = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 0.34), wingMat);
  wingL.position.x = -0.62;
  const wingR = wingL.clone(); wingR.position.x = 0.62;
  const pivotL = new THREE.Group(); pivotL.add(wingL);
  const pivotR = new THREE.Group(); pivotR.add(wingR);
  gull.add(body, beak, pivotL, pivotR);
  gull.userData = {
    pivotL, pivotR,
    radius: 13 + i * 2.6, height: 13.5 + (i % 3) * 2.2,
    speed: 0.055 + (i % 4) * 0.012, phase: i * 1.37,
  };
  scene.add(gull);
  gulls.push(gull);
}

// ---------- containers ----------
function containerMaterials(colour, kind) {
  const key = `${colour}:${kind}`;
  if (!containerMatCache.has(key)) {
    containerMatCache.set(key, {
      side: new THREE.MeshStandardMaterial({
        map: containerTexture(colour, kind), roughness: 0.62, metalness: 0.28 }),
      plain: new THREE.MeshStandardMaterial({
        color: COLOURS[colour].hex, roughness: 0.68, metalness: 0.28 }),
      roof: new THREE.MeshStandardMaterial({
        map: roofTexture(colour), roughness: 0.72, metalness: 0.25 }),
      end: new THREE.MeshStandardMaterial({
        map: endTexture(colour, kind), roughness: 0.66, metalness: 0.28 }),
    });
  }
  return containerMatCache.get(key);
}
function makeContainerMesh(spec, background = false) {
  const group = new THREE.Group();
  const { side, plain, roof, end } = containerMaterials(spec.colour, spec.kind);
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(BOX_W, BOX_H, BOX_D),
    [end, end, roof, plain, side, side]);
  body.position.y = BOX_H / 2;
  body.castShadow = !background; body.receiveShadow = true;
  group.add(body);
  if (!background) {
    // Corner posts + top rails: authored silhouette, not a bare box.
    const postMat = MAT.steelDark;
    for (const dx of [-BOX_W / 2 + 0.07, BOX_W / 2 - 0.07]) {
      for (const dz of [-BOX_D / 2 + 0.07, BOX_D / 2 - 0.07]) {
        group.add(box(0.15, BOX_H + 0.04, 0.15, postMat, dx, BOX_H / 2, dz));
      }
    }
    group.add(box(BOX_W + 0.04, 0.07, BOX_D + 0.04, plain, 0, BOX_H - 0.01, 0));
    group.add(box(BOX_W + 0.04, 0.1, BOX_D + 0.04, postMat, 0, 0.04, 0));
    if (spec.kind === 'fragile') {
      // Cream guard rails + rust corner caps: reads at a glance (M5).
      for (const dz of [-BOX_D / 2 - 0.02, BOX_D / 2 + 0.02]) {
        group.add(box(BOX_W + 0.1, 0.09, 0.09, MAT.craneCream, 0, BOX_H + 0.05, dz));
      }
      for (const dx of [-BOX_W / 2, BOX_W / 2]) {
        group.add(box(0.24, 0.24, BOX_D + 0.12,
          new THREE.MeshStandardMaterial({ color: 0xa33b2a, roughness: 0.6 }), dx, BOX_H + 0.02, 0));
      }
    } else if (spec.kind === 'heavy') {
      // Steel skid + diagonal lashing chains on both faces.
      group.add(box(BOX_W + 0.22, 0.16, BOX_D + 0.22, MAT.steelDark, 0, -0.02, 0));
      for (const dz of [-BOX_D / 2 - 0.05, BOX_D / 2 + 0.05]) {
        for (const sgn of [-1, 1]) {
          const chain = box(2.5, 0.07, 0.07, MAT.bollard, 0, BOX_H / 2, dz);
          chain.rotation.z = sgn * 0.42;
          group.add(chain);
        }
      }
    }
  }
  group.userData.spec = spec;
  return group;
}

// ---------- the gantry crane (hero) ----------
const crane = new THREE.Group();
scene.add(crane);
const BEAM_Y = 9.6;
let trolley; let spreader; let cables = [];
{
  // Two braced legs on rails, lattice beam, cab, warning stripes.
  for (const sideX of [-11.8, 11.8]) {
    for (const dz of [-1.7, 1.7]) {
      crane.add(box(0.55, BEAM_Y, 0.55, MAT.cranePaint, sideX, BEAM_Y / 2, dz));
    }
    crane.add(box(0.5, 0.5, 4.0, MAT.cranePaint, sideX, BEAM_Y - 0.4, 0));
    crane.add(box(0.42, 0.42, 3.9, MAT.craneCream, sideX, 3.1, 0));
    const brace = box(0.3, 6.4, 0.3, MAT.steel, sideX, 4.6, 0);
    brace.rotation.x = 0.5;
    const brace2 = box(0.3, 6.4, 0.3, MAT.steel, sideX, 4.6, 0);
    brace2.rotation.x = -0.5;
    crane.add(brace, brace2);
    // Bogies on the quay rails.
    for (const dz of [-1.7, 1.7]) {
      crane.add(box(1.7, 0.65, 1.0, MAT.steelDark, sideX, 0.33, dz));
      for (const dx of [-0.55, 0.55]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.2, 14), MAT.bollard);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(sideX + dx, 0.3, dz);
        wheel.castShadow = true;
        crane.add(wheel);
      }
    }
  }
  for (const dz of [-1.7, 1.7]) {
    const rail = box(0.22, 0.14, 15, MAT.steel, dz > 0 ? 11.8 : -11.8, 0.07, 0, false);
    crane.add(rail);
  }
  // Lattice beam: two chords + diagonal struts + walkway.
  crane.add(box(25.4, 0.5, 0.55, MAT.cranePaint, 0, BEAM_Y + 0.55, -0.95));
  crane.add(box(25.4, 0.5, 0.55, MAT.cranePaint, 0, BEAM_Y + 0.55, 0.95));
  crane.add(box(25.4, 0.42, 0.5, MAT.craneCream, 0, BEAM_Y - 0.55, 0));
  for (let i = 0; i < 13; i++) {
    const strut = box(0.24, 1.5, 0.24, MAT.cranePaint, -12 + i * 2, BEAM_Y, i % 2 ? 0.95 : -0.95);
    strut.rotation.z = i % 2 ? 0.62 : -0.62;
    crane.add(strut);
    crane.add(box(0.22, 0.22, 2.1, MAT.cranePaint, -12 + i * 2, BEAM_Y + 0.55, 0));
  }
  // Operator cab hanging under the beam near the right leg.
  const cab = box(1.7, 1.8, 1.7, MAT.craneCream, 10.2, BEAM_Y - 1.7, 0);
  const cabGlass = box(1.74, 0.85, 1.5,
    new THREE.MeshStandardMaterial({ color: 0x2b4a56, roughness: 0.2, metalness: 0.4, emissive: 0xffc978, emissiveIntensity: 0.35 }),
    10.2, BEAM_Y - 1.45, 0);
  crane.add(cab, cabGlass);
  // Beam nameplate + festoon lamps + hazard-striped leg bases (M5).
  const nameTex = canvasTexture(1024, 96, (g, w, h) => {
    g.fillStyle = '#33424e'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#d9a441'; g.lineWidth = 6; g.strokeRect(6, 6, w - 12, h - 12);
    g.fillStyle = '#f3ead6'; g.font = '800 54px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('BERTH 7 · DAWN SHIFT · SWL 40 T', w / 2, h / 2 + 2);
  });
  const nameplate = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.92, 0.14),
    new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.55, metalness: 0.3 }));
  nameplate.position.set(0, BEAM_Y + 0.55, 1.32);
  crane.add(nameplate);
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffe2ae, emissive: 0xffc978, emissiveIntensity: 1.8 });
  for (let i = 0; i < 11; i++) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), lampMat);
    lamp.position.set(-10 + i * 2, BEAM_Y - 0.92 - Math.abs(i - 5) * 0.03, 1.05);
    crane.add(lamp);
  }
  const hazardTex = canvasTexture(128, 128, (g, w, h) => {
    g.fillStyle = '#d9a441'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#22303a';
    for (let x = -h; x < w; x += 42) {
      g.beginPath(); g.moveTo(x, h); g.lineTo(x + 21, h); g.lineTo(x + 21 + h, 0); g.lineTo(x + h, 0); g.fill();
    }
  });
  hazardTex.wrapS = hazardTex.wrapT = THREE.RepeatWrapping;
  const hazardMat = new THREE.MeshStandardMaterial({ map: hazardTex, roughness: 0.7 });
  for (const sideX of [-11.8, 11.8]) {
    for (const dz of [-1.7, 1.7]) {
      crane.add(box(0.72, 1.5, 0.72, hazardMat, sideX, 0.95, dz));
    }
  }
  // Trolley + spreader + cables (animated).
  trolley = new THREE.Group();
  trolley.add(box(2.0, 0.7, 2.3, MAT.steelDark, 0, 0, 0));
  for (const dz of [-0.95, 0.95]) {
    for (const dx of [-0.7, 0.7]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.22, 14), MAT.bollard);
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(dx, 0.5, dz);
      trolley.add(wheel);
    }
  }
  trolley.position.set(0, BEAM_Y + 0.1, 0);
  crane.add(trolley);
  spreader = new THREE.Group();
  spreader.add(box(BOX_W + 0.25, 0.34, BOX_D + 0.25, MAT.steel, 0, 0, 0));
  const spreaderStripe = new THREE.Mesh(
    new THREE.BoxGeometry(BOX_W + 0.3, 0.16, BOX_D + 0.3),
    new THREE.MeshStandardMaterial({ color: 0xd9a441, roughness: 0.55, metalness: 0.3 }));
  spreaderStripe.position.y = -0.2;
  spreader.add(spreaderStripe);
  for (const dx of [-BOX_W / 2 + 0.1, BOX_W / 2 - 0.1]) {
    for (const dz of [-BOX_D / 2 + 0.1, BOX_D / 2 - 0.1]) {
      spreader.add(box(0.22, 0.42, 0.22, MAT.steelDark, dx, -0.36, dz));
    }
  }
  spreader.position.set(0, BEAM_Y - 1.3, 0);
  crane.add(spreader);
  for (let i = 0; i < 4; i++) {
    const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1, 6), MAT.cable);
    crane.add(cable);
    cables.push(cable);
  }
}
function syncCables() {
  const offsets = [[-1.3, -0.7], [1.3, -0.7], [-1.3, 0.7], [1.3, 0.7]];
  cables.forEach((cable, i) => {
    const [dx, dz] = offsets[i];
    const top = new THREE.Vector3(trolley.position.x + dx * 0.6, BEAM_Y - 0.2, dz);
    const bottom = new THREE.Vector3(spreader.position.x + dx, spreader.position.y + 0.2, dz);
    const mid = top.clone().add(bottom).multiplyScalar(0.5);
    cable.position.copy(mid);
    cable.scale.y = top.distanceTo(bottom);
    cable.lookAt(bottom);
    cable.rotateX(Math.PI / 2);
  });
}

// ---------- dust particles (drop impact) ----------
const DUST_N = 260;
const dustPos = new Float32Array(DUST_N * 3);
const dustVel = new Float32Array(DUST_N * 3);
const dustLife = new Float32Array(DUST_N);
const dustGeo = new THREE.BufferGeometry();
dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({
  color: 0xd8c39a, size: 0.22, transparent: true, opacity: 0.75, depthWrite: false }));
dust.frustumCulled = false;
scene.add(dust);
let dustCursor = 0;
function puffDust(x, y, z, count = 34) {
  for (let i = 0; i < count; i++) {
    const idx = dustCursor; dustCursor = (dustCursor + 1) % DUST_N;
    dustPos[idx * 3] = x + (Math.random() - 0.5) * BOX_W;
    dustPos[idx * 3 + 1] = y + Math.random() * 0.25;
    dustPos[idx * 3 + 2] = z + (Math.random() - 0.5) * BOX_D;
    dustVel[idx * 3] = (Math.random() - 0.5) * 2.4;
    dustVel[idx * 3 + 1] = 0.7 + Math.random() * 1.3;
    dustVel[idx * 3 + 2] = (Math.random() - 0.5) * 2.0;
    dustLife[idx] = 0.65 + Math.random() * 0.5;
  }
}
// Expanding dust ring where a box lands (M3 settle beat).
const dustRings = [];
function dustRing(x, y, z) {
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.9, 1.25, 36),
    new THREE.MeshBasicMaterial({ color: 0xe6d3a3, transparent: true, opacity: 0.55,
      side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(x, y + 0.06, z);
  ring.userData.t = 0;
  scene.add(ring);
  dustRings.push(ring);
}
function updateDustRings(dt) {
  for (let i = dustRings.length - 1; i >= 0; i--) {
    const ring = dustRings[i];
    ring.userData.t += dt;
    const k = ring.userData.t / 0.55;
    if (k >= 1) { scene.remove(ring); dustRings.splice(i, 1); continue; }
    const s = 1 + k * 2.6;
    ring.scale.set(s, s, 1);
    ring.material.opacity = 0.55 * (1 - k);
  }
}
function updateDust(dt) {
  for (let i = 0; i < DUST_N; i++) {
    if (dustLife[i] <= 0) { dustPos[i * 3 + 1] = -50; continue; }
    dustLife[i] -= dt;
    dustPos[i * 3] += dustVel[i * 3] * dt;
    dustPos[i * 3 + 1] += dustVel[i * 3 + 1] * dt;
    dustPos[i * 3 + 2] += dustVel[i * 3 + 2] * dt;
    dustVel[i * 3 + 1] -= 1.6 * dt;
  }
  dustGeo.attributes.position.needsUpdate = true;
}

// ---------- game state ----------
const BAY_SPACING = 3.55;
const bayX = (level, bay) => (bay - (level.bays - 1) / 2) * BAY_SPACING;
const stackY = (index) => index * (BOX_H + 0.05);

let screen = 'menu'; // menu | playing | paused | complete | gameover | how | settings
let screenBefore = 'menu';
let level = LEVELS[0];
let state = createGame(level);
let holding = null;      // bay index the crane is holding a box from
let heldMesh = null;
let busy = false;        // crane animation in flight
const tapQueue = [];     // taps buffered during a swing (M3)
let swing = 0;           // pendulum angle of the held box (rad)
let swingVel = 0;
let ringFlashUntil = 0;  // focus ring turns rust on a denial
let focusBay = 0;
let yardGroup = null;
let containerMeshes = new Map();
let bayPads = [];
let focusRing = null;
let holdingRing = null;  // mustard ring under the source bay while holding
let elapsed = 0;
const tweens = [];
function tween(dur, update, done) {
  return new Promise((resolve) => {
    tweens.push({ t: 0, dur, update, done: () => { if (done) done(); resolve(); } });
  });
}
function updateTweens(dt) {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const tw = tweens[i];
    tw.t += dt;
    const k = clamp(tw.t / tw.dur, 0, 1);
    tw.update(k);
    if (k >= 1) { tweens.splice(i, 1); tw.done(); }
  }
}

function buildYard(lv, st) {
  if (yardGroup) { scene.remove(yardGroup); }
  yardGroup = new THREE.Group();
  containerMeshes = new Map();
  bayPads = [];
  st.stacks.forEach((bay, b) => {
    const x = bayX(lv, b);
    // Painted bay pad + corner marks + number plate.
    const reinforced = level.reinforced.includes(b);
    const pad = new THREE.Mesh(
      new THREE.PlaneGeometry(BOX_W + 0.5, BOX_D + 0.9),
      new THREE.MeshStandardMaterial({
        color: reinforced ? 0x46545e : 0x6d6a61, roughness: reinforced ? 0.55 : 0.95,
        metalness: reinforced ? 0.45 : 0 }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(x, 0.015, 0);
    pad.receiveShadow = true;
    yardGroup.add(pad);
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(BOX_W + 0.5, BOX_D + 0.9)),
      new THREE.LineBasicMaterial({ color: 0xd9a441 }));
    outline.rotation.x = -Math.PI / 2; outline.position.set(x, 0.03, 0);
    yardGroup.add(outline);
    if (reinforced) {
      // Steel corner posts: a reinforced bay reads from across
      // the quay, not just on the manifest (M4).
      for (const dx of [-BOX_W / 2 - 0.12, BOX_W / 2 + 0.12]) {
        for (const dz of [-BOX_D / 2 - 0.32, BOX_D / 2 + 0.32]) {
          yardGroup.add(box(0.2, 1.5, 0.2, MAT.cranePaint, x + dx, 0.75, dz));
        }
      }
    }
    const plate = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.85, 0.12),
      new THREE.MeshStandardMaterial({
        map: plateTexture(reinforced ? `${b + 1}R` : String(b + 1)), roughness: 0.6 }));
    plate.position.set(x, 0.45, 2.35);
    plate.rotation.x = -0.18;
    plate.castShadow = true;
    yardGroup.add(plate);
    // Invisible tall tap target per bay.
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(BOX_W + 0.45, 7.5, BOX_D + 1.1),
      new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(x, 3.75, 0);
    hit.userData.bay = b;
    yardGroup.add(hit);
    bayPads.push(hit);
    bay.forEach((spec, i) => {
      const mesh = makeContainerMesh(spec);
      mesh.position.set(x, stackY(i), 0);
      mesh.userData.bay = b;
      yardGroup.add(mesh);
      containerMeshes.set(spec.id, mesh);
    });
  });
  focusRing = new THREE.Mesh(
    new THREE.RingGeometry(1.95, 2.14, 40),
    new THREE.MeshBasicMaterial({ color: 0xf3ead6, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
  focusRing.rotation.x = -Math.PI / 2;
  focusRing.position.y = 0.045;
  yardGroup.add(focusRing);
  holdingRing = new THREE.Mesh(
    new THREE.RingGeometry(1.55, 1.72, 40),
    new THREE.MeshBasicMaterial({ color: 0xd9a441, transparent: true, opacity: 0.95, side: THREE.DoubleSide }));
  holdingRing.rotation.x = -Math.PI / 2;
  holdingRing.position.y = 0.05;
  holdingRing.visible = false;
  yardGroup.add(holdingRing);
  scene.add(yardGroup);
  syncFocusRing();
}
function syncFocusRing() {
  if (!focusRing) return;
  focusRing.position.x = bayX(level, focusBay);
  focusRing.visible = screen === 'playing';
  if (holdingRing) {
    holdingRing.visible = screen === 'playing' && holding !== null;
    if (holding !== null) holdingRing.position.x = bayX(level, holding);
  }
}
function syncContainerPositions() {
  state.stacks.forEach((bay, b) => {
    bay.forEach((spec, i) => {
      const mesh = containerMeshes.get(spec.id);
      if (mesh && mesh !== heldMesh) mesh.position.set(bayX(level, b), stackY(i), 0);
    });
  });
}

// ---------- UI ----------
const SCREENS = ['menu', 'how', 'settings', 'pause', 'complete', 'gameover'];
function showScreen(name) {
  screen = name || 'playing';
  for (const s of SCREENS) {
    $(`screen-${s}`).classList.toggle('open', s === name);
  }
  const inGame = !name || name === 'pause' || name === 'complete' || name === 'gameover';
  $('hud').classList.toggle('hidden', !inGame);
  $('manifest').classList.toggle('hidden', !inGame);
  $('controls-line').classList.toggle('hidden', !inGame);
  syncFocusRing();
}
let toastTimer = null;
function toast(message, sticky = false) {
  $('toast-text').textContent = message;
  $('toast').classList.add('show');
  $('sr-status').textContent = message;
  clearTimeout(toastTimer);
  // Sticky while the crane holds a box (M3 caveat: the holding
  // prompt used to fade before the player chose a bay).
  if (!sticky) toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
function hideToast() { clearTimeout(toastTimer); $('toast').classList.remove('show'); }
let introTimer = null;
function intro(text) {
  $('intro-text').textContent = text;
  $('intro').classList.add('show');
  clearTimeout(introTimer);
  introTimer = setTimeout(() => $('intro').classList.remove('show'), 1500);
}
function pop(text, xFrac = 0.5, yFrac = 0.42) {
  const el = document.createElement('span');
  el.className = 'pop'; el.textContent = text;
  el.style.left = `${xFrac * 100}%`; el.style.top = `${yFrac * 100}%`;
  $('pops').appendChild(el);
  setTimeout(() => el.remove(), 1600);
}
function flash() {
  if (!settings.flash) return;
  const el = $('flash');
  el.classList.remove('go'); void el.offsetWidth; el.classList.add('go');
}
let justStowed = new Set();
function updateHUD() {
  // The big number counts to whichever limit binds first — the
  // tide can sail a move before the budget ends (M4).
  const limit = Math.min(level.budget, level.deadline ?? Infinity);
  const left = Math.max(0, limit - state.moves);
  $('hud-yard').textContent = `Yard ${level.id} — ${level.name}`;
  const movesLeft = $('hud-moves-left');
  movesLeft.textContent = `⚓ ${left}`;
  movesLeft.title = level.deadline != null && level.deadline <= level.budget
    ? 'Moves left before the ship sails' : 'Moves left before the budget runs out';
  movesLeft.classList.toggle('low', left <= 2 && state.status === 'playing');
  $('hud-moves').textContent = `Move ${state.moves} / ${level.budget} · par ${level.par}` +
    (state.fuelLeft != null ? ` · fuel ${state.fuelLeft}` : '') +
    (level.deadline != null ? ` · tide ${level.deadline}` : '');
  $('hud-matched').textContent = `Stowed ${state.matched}/${level.bays}`;
  $('hud-score').textContent = `${scoreFor(level, state)} pts`;
  $('hud-bar').style.width = `${clamp(state.moves / level.budget * 100, 0, 100)}%`;
  $('hud-par-marker').style.left = `${clamp(level.par / level.budget * 100, 0, 100)}%`;
  // Manifest rows.
  const rows = $('manifest-rows');
  rows.innerHTML = '';
  level.target.forEach((target, b) => {
    const row = document.createElement('div');
    row.className = 'manifest-row' + (bayMatches(level, state, b) ? ' stowed' : '')
      + (justStowed.has(b) ? ' just-stowed' : '')
      + (level.reinforced.includes(b) ? ' reinforced' : '');
    const chips = target.length
      ? target.map((colour) =>
          `<span class="box-chip ${colour}" style="background-color:${COLOURS[colour].css}">${COLOURS[colour].code}</span>`).join('')
      : '<span class="empty-note">leave empty</span>';
    row.innerHTML = `<span class="bay-no">BAY ${b + 1}${level.reinforced.includes(b) ? ' R' : ''}</span><span class="boxes">${chips}</span>` +
      '<span class="stowed-stamp">STOWED</span>';
    rows.appendChild(row);
  });
  $('hint').textContent = level.hint;
  updateChips();
  justStowed = new Set();
}
// Sealed "?" chips unseal into live gauges as systems bind (M4).
function updateChips() {
  const fuelChip = $('chip-fuel');
  if (state.fuelLeft != null) {
    fuelChip.textContent = `Fuel ${state.fuelLeft}`;
    fuelChip.className = 'chip chip-live' + (state.fuelLeft <= 2 ? ' chip-low' : '');
  } else {
    fuelChip.textContent = '? Crane fuel';
    fuelChip.className = 'chip chip-locked';
  }
  const heavyChip = $('chip-heavy');
  const hasFragile = state.stacks.flat().some((c) => c.kind === 'fragile');
  if (level.reinforced.length) {
    heavyChip.textContent = `Heavy→${level.reinforced.map((b) => b + 1).join('·')}`;
    heavyChip.className = 'chip chip-live';
  } else if (hasFragile) {
    heavyChip.textContent = 'Fragile top';
    heavyChip.className = 'chip chip-live';
  } else {
    heavyChip.textContent = '? Heavy boxes';
    heavyChip.className = 'chip chip-locked';
  }
  const tideChip = $('chip-tide');
  if (level.deadline != null) {
    const toSail = Math.max(0, level.deadline - state.moves);
    tideChip.textContent = `Tide in ${toSail}`;
    tideChip.className = 'chip chip-live' + (toSail <= 2 ? ' chip-low' : '');
  } else {
    tideChip.textContent = '? The tide';
    tideChip.className = 'chip chip-locked';
  }
}
function pulseHud() {
  for (const id of ['hud-moves-left', 'hud-score']) {
    const el = $(id);
    el.classList.remove('pulse'); void el.offsetWidth; el.classList.add('pulse');
  }
}
function updateMenu() {
  const cards = $('yard-cards');
  cards.innerHTML = '';
  LEVELS.forEach((lv) => {
    const best = progress.best[lv.id];
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'yard-card';
    card.disabled = lv.id > progress.unlocked;
    card.innerHTML = `<span class="yc-no">YARD ${lv.id}</span>` +
      (best ? `<span class="yc-rank">${best.rank}</span>` : '') +
      `<span class="yc-name">${lv.name}</span>` +
      `<span class="yc-meta">${lv.id > progress.unlocked ? 'locked' :
        `par ${lv.par} · budget ${lv.budget}` +
        (lv.fuel != null ? ` · fuel ${lv.fuel}` : '') +
        (lv.deadline != null ? ` · tide ${lv.deadline}` : '')}</span>` +
      (best ? `<span class="yc-best">best ${best.moves} moves · ${best.score} pts</span>` : '');
    card.addEventListener('click', () => { ensureAudio(); sfx.tick(); startLevel(lv.id); });
    cards.appendChild(card);
  });
  const cleared = Object.keys(progress.best).length;
  $('menu-progress').textContent = cleared
    ? `Shift log — ${cleared} of ${LEVELS.length} yards stowed to the manifest.`
    : 'Shift log — no yards stowed yet. The crane is yours.';
  const next = LEVELS.find((lv) => !progress.best[lv.id] && lv.id <= progress.unlocked) || LEVELS[0];
  $('btn-play').textContent = cleared ? `Work yard ${next.id} — ${next.name}` : 'Start the shift';
  $('btn-play').onclick = () => { ensureAudio(); sfx.tick(); startLevel(next.id); };
}

// ---------- gameplay ----------
function startLevel(id) {
  level = LEVELS.find((lv) => lv.id === id) || LEVELS[0];
  state = createGame(level);
  holding = null; heldMesh = null; busy = false; focusBay = 0;
  tapQueue.length = 0; swing = 0; swingVel = 0;
  tweens.length = 0;
  hideToast();
  trolley.position.x = bayX(level, 0);
  spreader.position.set(bayX(level, 0), BEAM_Y - 1.3, 0);
  buildYard(level, state);
  renderer.shadowMap.needsUpdate = true;
  updateHUD();
  showScreen(null);
  intro(`Yard ${level.id} — ${level.name}`);
  // Teach at first contact: the yard that unseals a system says
  // so on the manifest itself, once, in one line.
  $('system-line').textContent = level.teach || '';
}
function deny(result) {
  sfx.denial();
  toast(result.message);
  ringFlashUntil = elapsed + 0.45;
  if (settings.shake) trauma = Math.max(trauma, 0.12);
}
async function animateCraneTo(bay, spreaderY, dur = 0.55) {
  const fromX = trolley.position.x;
  const fromY = spreader.position.y;
  const toX = bayX(level, bay);
  let prevX = fromX;
  await tween(dur, (k) => {
    const e = easeInOut(k);
    trolley.position.x = fromX + (toX - fromX) * e;
    spreader.position.x = trolley.position.x;
    spreader.position.y = fromY + (spreaderY - fromY) * e;
    if (heldMesh) {
      // Pendulum: the box lags the trolley's acceleration, then
      // swings through and settles (integrated in the main loop).
      const vel = (trolley.position.x - prevX) * 60;
      swingVel += clamp(-vel * 0.0016, -0.02, 0.02);
      heldMesh.position.x = spreader.position.x + Math.sin(swing) * 1.6;
      heldMesh.position.y = spreader.position.y - BOX_H - 0.32;
      heldMesh.rotation.z = swing;
    }
    prevX = trolley.position.x;
  });
}
// Settle bounce: a landed box squashes a hair and rebounds.
function settleBounce(mesh) {
  if (!mesh) return;
  tween(0.34, (k) => {
    const s = 1 - Math.sin(k * Math.PI) * 0.045 * (1 - k);
    mesh.scale.set(1 + (1 - s) * 0.6, s, 1 + (1 - s) * 0.6);
  }, () => mesh.scale.set(1, 1, 1));
}
// Input buffering (M3): taps during a crane swing queue up (max 4)
// and run in order — a fast player's second tap is never eaten.
async function tapBay(bay) {
  ensureAudio();
  if (screen !== 'playing') return false;
  focusBay = clamp(bay, 0, level.bays - 1);
  syncFocusRing();
  if (busy) {
    if (tapQueue.length < 4) { tapQueue.push(bay); sfx.queued(); }
    return true;
  }
  busy = true;
  let result = await doTapBay(bay);
  while (tapQueue.length && screen === 'playing' && state.status === 'playing') {
    result = await doTapBay(tapQueue.shift());
  }
  tapQueue.length = 0;
  busy = false;
  if (state.status === 'won') onWin();
  else if (state.status === 'failed') onFail();
  return result;
}
async function doTapBay(bay) {
  focusBay = clamp(bay, 0, level.bays - 1);
  syncFocusRing();
  if (holding === null) {
    const check = validatePick(level, state, bay);
    if (!check.ok) { deny(check); return false; }
    const topIndex = state.stacks[bay].length - 1;
    const spec = state.stacks[bay][topIndex];
    const heavy = spec.kind === 'heavy';
    sfx.lift(heavy);
    await animateCraneTo(bay, stackY(topIndex) + BOX_H + 0.32, 0.42);
    sfx.lock();
    if (settings.shake) trauma = Math.max(trauma, heavy ? 0.14 : 0.08);
    holding = bay;
    heldMesh = containerMeshes.get(spec.id);
    swing = 0; swingVel = heavy ? 0.012 : 0.02;
    syncFocusRing();
    const kindNote = spec.kind === 'heavy' ? 'heavy '
      : spec.kind === 'fragile' ? 'fragile ' : '';
    toast(`Crane holding the ${kindNote}${COLOURS[spec.colour].name.toLowerCase()} box from bay ${bay + 1} — tap a bay to drop it.` +
      (state.fuelLeft != null
        ? ` Fuel ${state.fuelLeft}: long swings (4+ bays)${spec.kind === 'heavy' ? ' and this heavy lift' : ''} burn extra.`
        : ''), true);
    await animateCraneTo(bay, BEAM_Y - 1.3, heavy ? 0.62 : 0.5);
    return true;
  }
  const from = holding;
  const heldSpec = state.stacks[from][state.stacks[from].length - 1];
  const heavy = heldSpec && heldSpec.kind === 'heavy';
  if (bay === from) {
    // Set it straight back down: named, free.
    const topIndex = state.stacks[from].length - 1;
    await animateCraneTo(from, stackY(topIndex) + BOX_H + 0.32, 0.42);
    if (heldMesh) { heldMesh.rotation.z = 0; settleBounce(heldMesh); }
    holding = null; heldMesh = null; swing = 0; swingVel = 0;
    syncContainerPositions(); syncFocusRing();
    sfx.clank(heavy);
    toast('Same bay — set straight back down, no move spent.');
    await animateCraneTo(from, BEAM_Y - 1.3, 0.38);
    return true;
  }
  const check = validateDrop(level, state, from, bay);
  if (!check.ok) { deny(check); return false; }
  const swingCost = state.fuelLeft != null ? fuelCost(level, state, from, bay) : 0;
  const destIndex = state.stacks[bay].length;
  const swingDur = clamp(0.34 + Math.abs(bay - from) * 0.09, 0.4, 0.78);
  sfx.swing(heavy); if (heavy) sfx.creak();
  await animateCraneTo(bay, BEAM_Y - 1.3, swingDur);
  await animateCraneTo(bay, stackY(destIndex) + BOX_H + 0.32, heavy ? 0.55 : 0.46);
  const matchedBefore = new Set();
  for (let b = 0; b < level.bays; b++) if (bayMatches(level, state, b)) matchedBefore.add(b);
  const result = applyMove(level, state, from, bay);
  state = result.state;
  const landed = heldMesh;
  if (landed) landed.rotation.z = 0;
  holding = null; heldMesh = null; swing = 0; swingVel = 0;
  syncContainerPositions(); syncFocusRing();
  renderer.shadowMap.needsUpdate = true;
  sfx.clank(heavy);
  settleBounce(landed);
  puffDust(bayX(level, bay), stackY(destIndex) + 0.1, 0, heavy ? 48 : 34);
  dustRing(bayX(level, bay), stackY(destIndex), 0);
  if (settings.shake) trauma = Math.max(trauma, heavy ? 0.34 : 0.22);
  // Name every bay this move stowed — source bay included (M3 fix:
  // the flash used to name the drop bay even when lifting completed
  // the source stack).
  justStowed = new Set();
  for (let b = 0; b < level.bays; b++) {
    if (bayMatches(level, state, b) && !matchedBefore.has(b)) justStowed.add(b);
  }
  const stowedNow = [...justStowed]; // updateHUD consumes justStowed
  updateHUD();
  pulseHud();
  if (swingCost > 1) pop(`-${swingCost} FUEL`, 0.5, 0.52);
  hideToast();
  if (stowedNow.length && state.status === 'playing') {
    sfx.stamp();
    const names = stowedNow.map((b) => `BAY ${b + 1}`).join(' & ');
    pop(`${names} STOWED`, 0.5, 0.36);
    pop(`+${stowedNow.length * 100}`, 0.82, 0.3);
  }
  await animateCraneTo(bay, BEAM_Y - 1.3, 0.38);
  return true;
}
function onWin() {
  hideToast();
  for (let b = 0; b < level.bays; b++) {
    setTimeout(() => { puffDust(bayX(level, b), 1.6, 0, 22); dustRing(bayX(level, b), 0, 0); }, b * 110);
  }
  const rank = rankFor(level, state);
  const score = scoreFor(level, state);
  const prev = progress.best[level.id];
  if (!prev || state.moves < prev.moves) {
    progress.best[level.id] = { moves: state.moves, rank, score };
  }
  earnedUnlocked = Math.max(earnedUnlocked, Math.min(LEVELS.length, level.id + 1));
  progress.unlocked = Math.max(progress.unlocked, earnedUnlocked);
  saveProgress();
  sfx.horn(); flash();
  pop(`RANK ${rank}`, 0.5, 0.3);
  $('complete-title').textContent = level.id === LEVELS.length
    ? 'The whole manifest, stowed' : 'Stowed to the manifest';
  $('complete-rank').textContent = rank;
  $('complete-line').textContent =
    `Yard ${level.id} signed off in ${state.moves} moves (par ${level.par}, budget ${level.budget}).` +
    (level.id === LEVELS.length ? ' Every bay reads exactly as manifested — the ship can sail.' : '');
  $('complete-score').textContent = `${score} pts · best ${progress.best[level.id].moves} moves` +
    (state.fuelLeft != null ? ` · ${state.fuelLeft} fuel to spare` : '');
  $('btn-next').style.display = level.id === LEVELS.length ? 'none' : '';
  setTimeout(() => { updateMenu(); showScreen('complete'); }, 950);
}
function onFail() {
  hideToast();
  sfx.bell();
  const reasons = {
    budget: ['Out of moves', `The budget is spent with ${state.matched} of ${level.bays} bays stowed. Restow it fresh — park blockers once, not twice.`],
    'fuel-dry': ['The crane is dry', 'Out of fuel with the manifest unfinished. Every lift has to earn its diesel.'],
    'ship-sailed': ['The ship has sailed', 'The tide waited for no crane. Stow faster, or park smarter.'],
  };
  const [title, line] = reasons[state.failReason] || reasons.budget;
  $('gameover-title').textContent = title;
  $('gameover-line').textContent = line;
  $('gameover-score').textContent = `${scoreFor(level, state)} pts · ${state.matched}/${level.bays} bays stowed`;
  setTimeout(() => showScreen('gameover'), 950);
}
function restart() {
  if (busy) { tapQueue.length = 0; toast('Crane mid-swing — restow lands when it settles.'); return; }
  startLevel(level.id);
  toast('Yard restowed fresh — manifest unchanged.');
}
function togglePause() {
  if (screen === 'playing') showScreen('pause');
  else if (screen === 'pause') showScreen(null);
}
function toggleMute() {
  settings.muted = !settings.muted;
  saveSettings(); applySettings();
  toast(settings.muted ? 'Sound off.' : 'Sound on.');
}

// ---------- input ----------
const raycaster = new THREE.Raycaster();
renderer.domElement.addEventListener('pointerdown', (event) => {
  ensureAudio();
  if (screen !== 'playing') return;
  const ndc = new THREE.Vector2(
    (event.clientX / innerWidth) * 2 - 1,
    -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(bayPads, false);
  if (hits.length) tapBay(hits[0].object.userData.bay);
});
renderer.domElement.addEventListener('pointermove', (event) => {
  if (screen !== 'playing' || event.pointerType === 'touch') return;
  const ndc = new THREE.Vector2(
    (event.clientX / innerWidth) * 2 - 1,
    -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(bayPads, false);
  if (hits.length && hits[0].object.userData.bay !== focusBay) {
    focusBay = hits[0].object.userData.bay;
    syncFocusRing();
  }
});
addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (key >= '1' && key <= '6') {
    const bay = Number(key) - 1;
    if (bay < level.bays && screen === 'playing') tapBay(bay);
    return;
  }
  switch (key) {
    case 'arrowleft': case 'a':
      if (screen === 'playing') { focusBay = clamp(focusBay - 1, 0, level.bays - 1); syncFocusRing(); sfx.tick(); }
      break;
    case 'arrowright': case 'd':
      if (screen === 'playing') { focusBay = clamp(focusBay + 1, 0, level.bays - 1); syncFocusRing(); sfx.tick(); }
      break;
    case 'enter': case ' ':
      if (screen === 'playing') { event.preventDefault(); tapBay(focusBay); }
      break;
    case 'r': if (screen === 'playing' || screen === 'gameover' || screen === 'complete') restart(); break;
    case 'p': case 'escape': togglePause(); break;
    case 'm': toggleMute(); break;
    default: break;
  }
});
function bindButton(id, fn) {
  $(id).addEventListener('click', () => { ensureAudio(); sfx.tick(); fn(); });
}
bindButton('btn-how', () => { screenBefore = screen; showScreen('how'); });
bindButton('btn-how-back', () => showScreen(screenBefore === 'menu' ? 'menu' : null));
bindButton('btn-settings', () => { screenBefore = screen; showScreen('settings'); });
bindButton('btn-settings-back', () => showScreen(screenBefore === 'menu' ? 'menu' : null));
bindButton('btn-mute', toggleMute);
bindButton('btn-mute-hud', toggleMute);
bindButton('btn-pause', togglePause);
bindButton('btn-resume', () => showScreen(null));
bindButton('btn-restart-pause', restart);
bindButton('btn-quit-pause', () => { updateMenu(); showScreen('menu'); });
bindButton('btn-next', () => startLevel(Math.min(LEVELS.length, level.id + 1)));
bindButton('btn-replay', restart);
bindButton('btn-menu-complete', () => { updateMenu(); showScreen('menu'); });
bindButton('btn-retry', restart);
bindButton('btn-menu-gameover', () => { updateMenu(); showScreen('menu'); });
const CHIP_LINES = {
  'chip-fuel': () => state.fuelLeft != null
    ? `Crane fuel ${state.fuelLeft} left: every lift burns 1, a heavy lift +1, a long swing of 4+ bays +1. Diesel to spare scores points.`
    : '? Crane fuel — sealed page. From yard 4 every lift burns fuel, and wasteful restacking runs the crane dry.',
  'chip-heavy': () => level.reinforced.length
    ? `Heavy boxes land only on reinforced bays (${level.reinforced.map((b) => b + 1).join(', ')}, marked R), weigh triple against the ${level.weightLimit} bay limit, and nothing sits on a fragile box.`
    : state.stacks.flat().some((c) => c.kind === 'fragile')
      ? 'Fragile boxes carry nothing on top — they must finish on top of their stack. Heavy boxes and reinforced bays arrive at yard 7.'
      : '? Heavy boxes — sealed page. Later yards: heavy boxes land only on reinforced bays, and nothing sits on a fragile box.',
  'chip-tide': () => level.deadline != null
    ? `The ship sails after move ${level.deadline} — ${Math.max(0, level.deadline - state.moves)} moves left. The harbour water rises as it nears.`
    : '? The tide — sealed page. From yard 9 the ship sails at a named move, budget or no budget.',
};
for (const [id, line] of Object.entries(CHIP_LINES)) {
  $(id).addEventListener('click', () => { ensureAudio(); sfx.tick(); $('system-line').textContent = line(); });
}
// Settings controls.
{
  const map = [['set-volume', 'volume'], ['set-shake', 'shake'], ['set-flash', 'flash'],
    ['set-music', 'music'], ['set-sfx', 'sfx'], ['set-text', 'text'], ['set-contrast', 'contrast']];
  for (const [id, key] of map) {
    const el = $(id);
    if (el.type === 'checkbox') el.checked = settings[key];
    else el.value = settings[key];
    el.addEventListener('input', () => {
      settings[key] = el.type === 'checkbox' ? el.checked : Number(el.value);
      saveSettings(); applySettings();
    });
  }
}

// ---------- resize + main loop ----------
function resize() {
  const w = innerWidth; const h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  const portrait = h > w;
  // Portrait: pull far back so all six bays + crane legs fit the
  // narrow horizontal field (verified by eye at 1080x2340).
  camBase.set(0, portrait ? 17.5 : 11.8, portrait ? 34.5 : 20.8);
  camLook.set(0, portrait ? 2.0 : 3.4, -0.6);
  camera.fov = portrait ? 56 : 46;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = clamp((now - lastTime) / 1000, 0, 0.25);
  lastTime = now;
  elapsed += dt;
  updateTweens(dt);
  updateDust(dt);
  updateDustRings(dt);
  // Idle life: crane sway on the menu, water drift, gulls, clouds.
  if (screen === 'menu' && !busy) {
    trolley.position.x = Math.sin(elapsed * 0.16) * 6.5;
    spreader.position.x = trolley.position.x;
    spreader.position.y = BEAM_Y - 1.3 + Math.sin(elapsed * 0.5) * 0.14;
  }
  // The tide is world-visible: harbour water climbs the quay wall
  // as the sailing move nears (M4), easing back on unbound yards.
  const tideK = level.deadline != null && screen !== 'menu'
    ? clamp(state.moves / level.deadline, 0, 1) : 0;
  water.position.y += ((-0.85 + tideK * 0.72) - water.position.y) * Math.min(1, dt * 2.5);
  waterTex.offset.x = (elapsed * 0.008) % 1;
  waterTex.offset.y = Math.sin(elapsed * 0.11) * 0.02;
  for (const gull of gulls) {
    const u = gull.userData;
    const a = elapsed * u.speed + u.phase;
    gull.position.set(Math.cos(a) * u.radius, u.height + Math.sin(elapsed * 0.7 + u.phase) * 0.7,
      -14 + Math.sin(a) * u.radius * 0.45);
    gull.rotation.y = -a;
    const flap = Math.sin(elapsed * 7 + u.phase * 3) * 0.55;
    u.pivotL.rotation.z = flap;
    u.pivotR.rotation.z = -flap;
  }
  for (const cloud of clouds) {
    cloud.position.x += cloud.userData.speed * dt;
    if (cloud.position.x > 55) cloud.position.x = -55;
  }
  if (focusRing && focusRing.visible) {
    const s = 1 + Math.sin(elapsed * 3.2) * 0.045;
    focusRing.scale.set(s, s, 1);
    focusRing.material.color.setHex(
      elapsed < ringFlashUntil ? 0xb3542e : holding !== null ? 0xd9a441 : 0xf3ead6);
  }
  // Pendulum integration for the held box between crane beats.
  if (heldMesh && !busy) {
    swingVel += (-swing * 9 - swingVel * 1.4) * dt;
    swing += swingVel * dt;
    heldMesh.rotation.z = swing;
    heldMesh.position.x = spreader.position.x + Math.sin(swing) * 1.6;
  } else if (heldMesh) {
    swingVel += (-swing * 9 - swingVel * 1.4) * dt;
    swing += swingVel * dt;
  }
  syncCables();
  trauma = Math.max(0, trauma - dt * 1.7);
  const shake = settings.shake ? trauma * trauma : 0;
  camera.position.set(
    camBase.x + (screen === 'menu' ? Math.sin(elapsed * 0.07) * 1.6 : 0)
      + (Math.random() - 0.5) * shake * 0.7,
    camBase.y + (Math.random() - 0.5) * shake * 0.5,
    camBase.z);
  camera.lookAt(camLook);
  renderer.render(scene, camera);
}

// ---------- boot ----------
buildYard(level, state);
updateHUD();
updateMenu();
applySettings();
const startParam = Number(params.get('level'));
if (startParam >= 1 && startParam <= LEVELS.length) {
  progress.unlocked = Math.max(progress.unlocked, startParam);
  startLevel(startParam);
} else {
  showScreen('menu');
}
requestAnimationFrame(animate);

// Public hooks for the bot/render harnesses (not player-facing UI).
window.__gantry = {
  version: VERSION,
  info: () => ({
    version: VERSION,
    screen,
    levelId: level.id,
    bays: level.bays,
    moves: state.moves,
    budget: level.budget,
    par: level.par,
    matched: state.matched,
    status: state.status,
    failReason: state.failReason,
    holding,
    fuelLeft: state.fuelLeft,
    deadline: level.deadline,
    reinforced: [...level.reinforced],
    busy,
    queued: tapQueue.length,
    focusBay,
    unlocked: progress.unlocked,
    score: scoreFor(level, state),
    stacks: state.stacks.map((bay) => bay.map((c) => c.colour)),
    target: level.target.map((bay) => [...bay]),
  }),
  tapBay: (bay) => tapBay(bay),
  startLevel: (id) => startLevel(id),
  restart: () => restart(),
};
