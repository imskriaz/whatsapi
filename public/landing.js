/* ═══════════════════════════════════════════════════════════════════════════
   WhatsApi landing engine — Three.js scroll-slide edition (2026-09)
   One fixed WebGL canvas behind the content. Scroll drives a damped camera
   path and cross-fades three scene groups:
     · hero    → glowing message-network globe + orbiting chat bubbles
     · middle  → starfield drift
     · automation → node graph with pulses travelling the edges
     · pricing/cta  → calm particle wave field
   Graceful degradation: no WebGL / reduced-motion → static gradient.
   ═══════════════════════════════════════════════════════════════════════════ */

import * as THREE from '/vendor/three.module.min.js';

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => t * t * (3 - 2 * t);
const reuseEuler = new THREE.Euler();

/* ── Canvas textures (drawn once) ─────────────────────────────────────────── */

function makeGlowTexture(inner = 'rgba(37,211,102,0.95)', outer = 'rgba(0,168,132,0)') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  // Bright core held well past the occluder radius so the atmosphere ring
  // reads clearly on dark backgrounds (was dropping to 0.35 by 35%).
  gradient.addColorStop(0, inner);
  gradient.addColorStop(0.55, 'rgba(37,211,102,0.62)');
  gradient.addColorStop(0.8, 'rgba(27,178,102,0.22)');
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function makeBubbleTexture(variant) {
  const canvas = document.createElement('canvas');
  canvas.width = 132;
  canvas.height = 84;
  const ctx = canvas.getContext('2d');
  const fill = variant === 0
    ? 'rgba(14,146,110,0.95)'
    : variant === 1
      ? 'rgba(36,132,176,0.95)'
      : 'rgba(22,106,128,0.95)';
  ctx.beginPath();
  const r = 16;
  const x = 4, y = 4, w = 104, h = 56;
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = variant === 0 ? 'rgba(72,245,150,0.85)' : 'rgba(126,220,255,0.8)';
  ctx.lineWidth = 2.5;
  ctx.stroke();
  // chat tail
  ctx.beginPath();
  ctx.moveTo(x + 14, y + h);
  ctx.lineTo(x + 10, y + h + 14);
  ctx.lineTo(x + 30, y + h);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  // text lines
  ctx.fillStyle = 'rgba(236,250,242,0.9)';
  ctx.fillRect(x + 14, y + 14, w - 44, 5);
  ctx.fillRect(x + 14, y + 28, w - 70, 5);
  ctx.fillRect(x + 14, y + 42, w - 56, 5);
  return new THREE.CanvasTexture(canvas);
}

/* ── Scene setup ──────────────────────────────────────────────────────────── */

let renderer, scene, camera, clock;
let globeGroup, flowGroup, waveGroup, starfield;
let globeMats = [], flowMats = [], waveMats = [], starMat;
let bubbles = [], orbitNodes = [], orbitLines;
let flowCurves = [], flowPulses = [];
let wavePositions, waveBase;
let smoothP = 0, targetP = 0;
let mouseX = 0, mouseY = 0, smoothMouseX = 0, smoothMouseY = 0;
let rafId = null;

function activation(p, start, peak, end) {
  // 0 → 1 → 0 trapezoid: fades in over [start, peak], holds, fades out [peak, end].
  if (p <= start || p >= end) return 0;
  if (p < peak) return smoothstep((p - start) / Math.max(peak - start, 1e-6));
  return smoothstep(1 - (p - peak) / Math.max(end - peak, 1e-6));
}

function buildScene() {
  const canvas = document.getElementById('bg3d');
  renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });
  const dprCap = window.innerWidth < 760 ? 1.5 : 2;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
  renderer.setSize(window.innerWidth, window.innerHeight);

  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x08131f, 0.026);
  camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 90);
  camera.position.set(0, 0, 7);
  clock = new THREE.Clock();

  /* Starfield — always on, slow drift */
  const starGeo = new THREE.BufferGeometry();
  const starCount = 850;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i += 1) {
    starPos[i * 3] = (Math.random() - 0.5) * 46;
    starPos[i * 3 + 1] = (Math.random() - 0.5) * 26;
    starPos[i * 3 + 2] = -6 - Math.random() * 26;
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starMat = new THREE.PointsMaterial({
    color: 0xaad4e2,
    size: 0.055,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  starfield = new THREE.Points(starGeo, starMat);
  scene.add(starfield);

  /* Group 1 — message-network globe (hero) */
  globeGroup = new THREE.Group();
  globeGroup.position.set(2.55, 0.15, -1.2);
  scene.add(globeGroup);

  const coreGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture(),
    transparent: true,
    opacity: 1,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  coreGlow.scale.set(8.4, 8.4, 1);
  globeGroup.add(coreGlow);
  globeMats.push(coreGlow.material);

  const occluder = new THREE.Mesh(
    new THREE.SphereGeometry(1.58, 32, 24),
    new THREE.MeshBasicMaterial({ color: 0x0a3324, transparent: true, opacity: 0.9 })
  );
  globeGroup.add(occluder);
  globeMats.push(occluder.material);

  // Atmosphere sheen ON the sphere surface (additive, sits in front of the
  // occluder) so the planet itself reads green — not just the halo ring.
  const surfaceGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeGlowTexture('rgba(37,211,102,0.34)', 'rgba(0,168,132,0)'),
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  surfaceGlow.scale.set(4.4, 4.4, 1);
  surfaceGlow.renderOrder = 2;
  globeGroup.add(surfaceGlow);
  globeMats.push(surfaceGlow.material);

  const wire = new THREE.LineSegments(
    new THREE.WireframeGeometry(new THREE.IcosahedronGeometry(1.9, 1)),
    new THREE.LineBasicMaterial({ color: 0x2fd98f, transparent: true, opacity: 0.8 })
  );
  globeGroup.add(wire);
  globeMats.push(wire.material);

  const ringSpecs = [
    { radius: 2.55, tilt: [1.12, 0, 0.28], color: 0x25d366 },
    { radius: 3.0, tilt: [1.42, 0.35, -0.2], color: 0x53bdeb },
    { radius: 3.45, tilt: [0.82, -0.5, 0.1], color: 0x25d366 },
  ];
  const ringPaths = [];
  for (const spec of ringSpecs) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(spec.radius, 0.016, 8, 110),
      new THREE.MeshBasicMaterial({ color: spec.color, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false })
    );
    ring.rotation.set(...spec.tilt);
    globeGroup.add(ring);
    globeMats.push(ring.material);
    ringPaths.push(spec);
  }

  // Orbiting nodes ride the ring paths — each with an additive halo so the
  // dots read as glowing satellites instead of 3px specks.
  const nodeGeo = new THREE.SphereGeometry(0.085, 12, 10);
  const nodeHaloTex = makeGlowTexture('rgba(160,255,205,0.9)', 'rgba(37,211,102,0)');
  for (let i = 0; i < 12; i += 1) {
    const isBlue = i % 3 === 0;
    const mat = new THREE.MeshBasicMaterial({ color: isBlue ? 0x82d4f5 : 0x3ef29a, transparent: true, opacity: 1 });
    const node = new THREE.Mesh(nodeGeo, mat);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: nodeHaloTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    halo.scale.set(0.55, 0.55, 1);
    node.add(halo);
    globeGroup.add(node);
    globeMats.push(mat, halo.material);
    orbitNodes.push({
      mesh: node,
      ring: ringPaths[i % ringPaths.length],
      radius: ringPaths[i % ringPaths.length].radius,
      angle: (i / 12) * Math.PI * 2,
      speed: 0.16 + Math.random() * 0.14,
    });
  }

  // Faint connection lines between node pairs (rebuilt each frame).
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(14 * 2 * 3), 3));
  orbitLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({
    color: 0x3ef29a,
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  globeGroup.add(orbitLines);
  globeMats.push(orbitLines.material);

  // Floating chat bubbles.
  const bubbleTexs = [makeBubbleTexture(0), makeBubbleTexture(1), makeBubbleTexture(2)];
  for (let i = 0; i < 12; i += 1) {
    const mat = new THREE.SpriteMaterial({
      map: bubbleTexs[i % 3],
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(mat);
    const scale = 0.55 + Math.random() * 0.5;
    sprite.scale.set(scale, scale * 0.64, 1);
    globeGroup.add(sprite);
    globeMats.push(mat);
    bubbles.push({
      sprite,
      radius: 2.3 + Math.random() * 2.1,
      angle: Math.random() * Math.PI * 2,
      vSpeed: 0.09 + Math.random() * 0.1,
      yBase: (Math.random() - 0.5) * 3.4,
      yAmp: 0.4 + Math.random() * 0.8,
      phase: Math.random() * Math.PI * 2,
    });
  }

  /* Group 2 — automation flow graph */
  flowGroup = new THREE.Group();
  flowGroup.position.set(0, 0.3, -0.6);
  flowGroup.rotation.y = -0.22;
  scene.add(flowGroup);
  const nodeSpecs = [
    { pos: [-3.4, 0.1, 0], color: 0x82d4f5, size: 0.21 },
    { pos: [-1.1, 1.15, 0.4], color: 0xf5b544, size: 0.16 },
    { pos: [-1.1, -0.95, 0.2], color: 0xf5b544, size: 0.16 },
    { pos: [1.3, 1.5, -0.3], color: 0x2be07c, size: 0.19 },
    { pos: [1.5, 0.0, 0.5], color: 0x2be07c, size: 0.19 },
    { pos: [1.4, -1.5, 0.1], color: 0x2be07c, size: 0.19 },
  ];
  const nodeMeshes = [];
  for (const spec of nodeSpecs) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(spec.size, 16, 12),
      new THREE.MeshBasicMaterial({ color: spec.color, transparent: true, opacity: 0.95 })
    );
    mesh.position.set(...spec.pos);
    flowGroup.add(mesh);
    flowMats.push(mesh.material);
    nodeMeshes.push(mesh);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: makeGlowTexture(
        spec.color === 0x2be07c ? 'rgba(37,211,102,0.65)' : spec.color === 0xf5b544 ? 'rgba(245,181,68,0.6)' : 'rgba(83,189,235,0.6)',
        'rgba(0,0,0,0)'
      ),
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }));
    halo.scale.set(spec.size * 11, spec.size * 11, 1);
    mesh.add(halo);
    flowMats.push(halo.material);
  }

  const edgePairs = [[0, 1], [0, 2], [1, 3], [1, 4], [2, 4], [2, 5], [3, 4], [4, 5]];
  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x2be07c,
    transparent: true,
    opacity: 0.55,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  flowMats.push(edgeMat);
  for (const [a, b] of edgePairs) {
    const pa = nodeMeshes[a].position;
    const pb = nodeMeshes[b].position;
    const mid = pa.clone().add(pb).multiplyScalar(0.5);
    mid.y += (Math.random() - 0.5) * 0.7;
    mid.z += (Math.random() - 0.5) * 0.6;
    const curve = new THREE.QuadraticBezierCurve3(pa.clone(), mid, pb.clone());
    const points = curve.getPoints(40);
    const geo = new THREE.BufferGeometry().setFromPoints(points);
    const line = new THREE.Line(geo, edgeMat);
    flowGroup.add(line);
    flowCurves.push(curve);
  }

  // Pulses travel the edges.
  const pulseTex = makeGlowTexture('rgba(234,255,245,0.95)', 'rgba(37,211,102,0)');
  for (let i = 0; i < 9; i += 1) {
    const mat = new THREE.SpriteMaterial({
      map: pulseTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.scale.set(0.52, 0.52, 1);
    flowGroup.add(sprite);
    flowMats.push(mat);
    flowPulses.push({
      sprite,
      curveIndex: i % flowCurves.length,
      t: Math.random(),
      speed: 0.22 + Math.random() * 0.2,
    });
  }

  /* Group 3 — calm wave field (pricing → CTA) */
  waveGroup = new THREE.Group();
  waveGroup.position.set(0, -3.2, -2.5);
  waveGroup.rotation.x = -1.12;
  scene.add(waveGroup);

  const waveGeo = new THREE.PlaneGeometry(34, 19, 64, 36);
  wavePositions = waveGeo.attributes.position;
  waveBase = wavePositions.array.slice();
  const waveColors = new Float32Array(wavePositions.count * 3);
  const colorA = new THREE.Color(0x00a884);
  const colorB = new THREE.Color(0x53bdeb);
  for (let i = 0; i < wavePositions.count; i += 1) {
    const x = wavePositions.getX(i);
    const t = clamp((x + 15) / 30, 0, 1);
    const mixed = colorA.clone().lerp(colorB, t);
    waveColors[i * 3] = mixed.r;
    waveColors[i * 3 + 1] = mixed.g;
    waveColors[i * 3 + 2] = mixed.b;
  }
  waveGeo.setAttribute('color', new THREE.BufferAttribute(waveColors, 3));
  const waveMat = new THREE.PointsMaterial({
    size: 0.075,
    vertexColors: true,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  waveMats.push(waveMat);
  waveGroup.add(new THREE.Points(waveGeo, waveMat));
}

/* ── Camera choreography ──────────────────────────────────────────────────── */

const CAM_KEYS = [
  { p: 0.0, pos: [0, 0, 7.2], look: [0.9, 0.1, 0] },
  { p: 0.14, pos: [0, 1.4, 9.2], look: [0, 0.2, 0] },
  { p: 0.3, pos: [0.6, 0.6, 9.6], look: [0, 0, -2] },
  { p: 0.46, pos: [-0.4, 0.2, 8.6], look: [0, 0.3, -0.4] },
  { p: 0.62, pos: [0, 0.5, 9.4], look: [0, 0, -2] },
  { p: 0.8, pos: [0, 1.8, 9.8], look: [0, -0.6, -2] },
  { p: 1.0, pos: [0, 2.4, 9.2], look: [0, -0.4, -2] },
];

function applyCamera(p) {
  let a = CAM_KEYS[0];
  let b = CAM_KEYS[CAM_KEYS.length - 1];
  for (let i = 0; i < CAM_KEYS.length - 1; i += 1) {
    if (p >= CAM_KEYS[i].p && p <= CAM_KEYS[i + 1].p) {
      a = CAM_KEYS[i];
      b = CAM_KEYS[i + 1];
      break;
    }
  }
  const span = Math.max(b.p - a.p, 1e-6);
  const t = smoothstep(clamp((p - a.p) / span, 0, 1));
  const px = lerp(a.pos[0], b.pos[0], t) + smoothMouseX * 0.4;
  const py = lerp(a.pos[1], b.pos[1], t) + smoothMouseY * 0.24;
  const pz = lerp(a.pos[2], b.pos[2], t);
  camera.position.set(px, py, pz);
  camera.lookAt(
    lerp(a.look[0], b.look[0], t) + smoothMouseX * 0.5,
    lerp(a.look[1], b.look[1], t) - smoothMouseY * 0.3,
    lerp(a.look[2], b.look[2], t)
  );
}

/* ── Animation loop ───────────────────────────────────────────────────────── */

const tmpV = new THREE.Vector3();

function tick() {
  rafId = requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  smoothP += (targetP - smoothP) * Math.min(dt * 4.2, 1);
  smoothMouseX += (mouseX - smoothMouseX) * Math.min(dt * 3.2, 1);
  smoothMouseY += (mouseY - smoothMouseY) * Math.min(dt * 3.2, 1);

  const heroAct = activation(smoothP, -0.05, 0, 0.26);
  // Narrow band + fade-out drift: the graph must be fully gone before the
  // API slide's headline (it used to linger and collide with the copy).
  const flowAct = activation(smoothP, 0.38, 0.46, 0.58);
  const waveAct = activation(smoothP, 0.72, 0.84, 1.2);

  /* Globe */
  globeGroup.visible = heroAct > 0.01;
  if (globeGroup.visible) {
    globeGroup.rotation.y = t * 0.1;
    for (const mat of globeMats) mat.opacity = (mat.userData.baseOpacity ?? (mat.userData.baseOpacity = mat.opacity)) * heroAct;
    const linePos = orbitLines.geometry.attributes.position;
    let li = 0;
    for (let i = 0; i < orbitNodes.length; i += 1) {
      const node = orbitNodes[i];
      node.angle += node.speed * dt;
      const ring = node.ring;
      // Parametric point on a tilted torus ring (reused Euler — no per-frame alloc).
      const cx = Math.cos(node.angle) * node.radius;
      const cy = Math.sin(node.angle) * node.radius;
      reuseEuler.set(ring.tilt[0], ring.tilt[1], ring.tilt[2]);
      tmpV.set(cx, cy, 0).applyEuler(reuseEuler);
      node.mesh.position.copy(tmpV);
      if (i > 0) {
        linePos.setXYZ(li, orbitNodes[i - 1].mesh.position.x, orbitNodes[i - 1].mesh.position.y, orbitNodes[i - 1].mesh.position.z);
        li += 1;
        linePos.setXYZ(li, tmpV.x, tmpV.y, tmpV.z);
        li += 1;
      }
    }
    for (; li < linePos.count; li += 2) {
      linePos.setXYZ(li, 0, 0, 0);
      linePos.setXYZ(li + 1, 0, 0, 0);
    }
    linePos.needsUpdate = true;
    for (const bubble of bubbles) {
      bubble.angle += bubble.vSpeed * dt;
      bubble.sprite.position.set(
        Math.cos(bubble.angle) * bubble.radius,
        bubble.yBase + Math.sin(t * 0.7 + bubble.phase) * bubble.yAmp,
        Math.sin(bubble.angle) * bubble.radius * 0.65
      );
    }
  }

  /* Flow graph */
  flowGroup.visible = flowAct > 0.01;
  if (flowGroup.visible) {
    flowGroup.position.y = 0.3 + Math.sin(t * 0.6) * 0.12;
    // Slide right and recede while fading out so it never sits under the API copy.
    const fadeOut = clamp((smoothP - 0.5) / 0.08, 0, 1);
    flowGroup.position.x = fadeOut * 3.2;
    flowGroup.position.z = -0.6 - fadeOut * 3.5;
    for (const mat of flowMats) mat.opacity = (mat.userData.baseOpacity ?? (mat.userData.baseOpacity = mat.opacity)) * flowAct;
    for (const pulse of flowPulses) {
      pulse.t += pulse.speed * dt;
      if (pulse.t >= 1) pulse.t -= 1;
      pulse.sprite.position.copy(flowCurves[pulse.curveIndex].getPoint(pulse.t));
      pulse.sprite.material.opacity = 0.9 * Math.sin(pulse.t * Math.PI) * flowAct;
    }
  }

  /* Wave field */
  waveGroup.visible = waveAct > 0.01;
  if (waveGroup.visible) {
    for (const mat of waveMats) mat.opacity = (mat.userData.baseOpacity ?? (mat.userData.baseOpacity = mat.opacity)) * waveAct;
    const arr = wavePositions.array;
    for (let i = 0; i < wavePositions.count; i += 1) {
      const x = waveBase[i * 3];
      const y = waveBase[i * 3 + 1];
      arr[i * 3 + 2] = Math.sin(x * 0.45 + t * 1.1) * Math.cos(y * 0.38 + t * 0.7) * 0.42;
    }
    wavePositions.needsUpdate = true;
  }

  /* Starfield slow drift + parallax */
  starfield.rotation.y = t * 0.008;
  starMat.opacity = 0.62 + 0.28 * (1 - heroAct * 0.5);

  applyCamera(smoothP);
  renderer.render(scene, camera);
}

/* ── Scroll + input wiring ────────────────────────────────────────────────── */

function readProgress() {
  const doc = document.documentElement;
  const max = Math.max(doc.scrollHeight - window.innerHeight, 1);
  targetP = clamp(window.scrollY / max, 0, 1);
}

function startEngine() {
  buildScene();
  readProgress();
  smoothP = targetP;

  window.addEventListener('scroll', readProgress, { passive: true });
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
  window.addEventListener('pointermove', (event) => {
    mouseX = (event.clientX / window.innerWidth - 0.5) * 2;
    mouseY = (event.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = null;
    } else if (!rafId) {
      clock.getDelta();
      tick();
    }
  });

  tick();
}

try {
  if (REDUCED_MOTION) {
    document.documentElement.classList.add('no3d');
  } else {
    startEngine();
  }
} catch (error) {
  // No WebGL / context loss / anything unexpected: keep the page fully usable
  // with the static CSS backdrop.
  document.documentElement.classList.add('no3d');
  if (rafId) cancelAnimationFrame(rafId);
  console.warn('[landing] 3D layer disabled:', error?.message || error);
}

/* ═══════════════════════════════════════════════════════════════════════════
   Landing UI logic — reveals, nav, tabs, pricing, counters, tilt
   ═══════════════════════════════════════════════════════════════════════════ */

(function initLandingUi() {
  const header = document.querySelector('[data-site-header]');

  /* Header scrolled state */
  const onScrollHeader = () => header?.classList.toggle('is-scrolled', window.scrollY > 24);
  window.addEventListener('scroll', onScrollHeader, { passive: true });
  onScrollHeader();

  /* Mobile menu */
  const menuButton = document.querySelector('[data-menu-toggle]');
  const navLinks = document.querySelector('.nav-links');
  menuButton?.addEventListener('click', () => {
    const open = navLinks?.classList.toggle('is-open') ?? false;
    menuButton.setAttribute('aria-expanded', String(open));
  });
  navLinks?.querySelectorAll('a').forEach((link) => {
    link.addEventListener('click', () => {
      navLinks.classList.remove('is-open');
      menuButton?.setAttribute('aria-expanded', 'false');
    });
  });

  /* Language menu (landing works pre-auth — persisted in localStorage) */
  const langToggle = document.querySelector('[data-lang-toggle]');
  const langMenu = document.getElementById('lang-menu');
  if (langToggle && langMenu && window.I18N) {
    I18N.langs.forEach((lang) => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'lang-menu-item';
      item.setAttribute('data-no-i18n', '');
      item.textContent = `${lang.native}`;
      if (lang.code === I18N.lang) item.classList.add('is-active');
      item.addEventListener('click', () => { I18N.setLang(lang.code); });
      langMenu.appendChild(item);
    });
    const setLangOpen = (open) => {
      langMenu.hidden = !open;
      langToggle.setAttribute('aria-expanded', String(open));
    };
    langToggle.addEventListener('click', (event) => {
      event.stopPropagation();
      setLangOpen(langMenu.hidden);
    });
    document.addEventListener('click', (event) => {
      if (!langMenu.hidden && !langMenu.contains(event.target) && event.target !== langToggle) setLangOpen(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') setLangOpen(false);
    });
  }

  /* Slide reveals + active-section tracking (nav + rail dots) */
  const sections = document.querySelectorAll('[data-slide]');
  const railDots = document.querySelectorAll('[data-rail-dot]');
  const navAnchors = document.querySelectorAll('.nav-links a');
  const setActive = (id) => {
    railDots.forEach((dot) => dot.classList.toggle('is-active', dot.getAttribute('href') === `#${id}`));
    navAnchors.forEach((a) => a.classList.toggle('is-active', a.getAttribute('href') === `#${id}`));
  };
  const revealObserver = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view');
        setActive(entry.target.id);
      }
    }
  }, { threshold: 0.28 });
  sections.forEach((section) => revealObserver.observe(section));

  /* Stagger indexes for card grids + FAQ accordion */
  document.querySelectorAll('.feature-grid, .workflow-rail, .pricing-grid, .hero-stats, .faq-list, .api-pills, .who-grid').forEach((grid) => {
    [...grid.children].forEach((child, index) => child.style.setProperty('--i', index));
  });

  /* Hero stat counters */
  const heroStats = document.querySelector('.hero-stats');
  if (heroStats) {
    const counters = [...heroStats.querySelectorAll('dt')];
    let counted = false;
    const countObserver = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting) || counted) return;
      counted = true;
      countObserver.disconnect();
      counters.forEach((el) => {
        const match = String(el.textContent || '').match(/^(\d+)(.*)$/);
        if (!match) return;
        const end = Number(match[1]);
        const suffix = match[2] || '';
        if (REDUCED_MOTION) return;
        const started = performance.now();
        const step = (now) => {
          const t = clamp((now - started) / 1100, 0, 1);
          el.textContent = `${Math.round(end * smoothstep(t))}${suffix}`;
          if (t < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
    }, { threshold: 0.4 });
    countObserver.observe(heroStats);
  }

  /* Device-frame tilt */
  const stage = document.querySelector('.product-stage');
  const frame = stage?.querySelector('.device-frame');
  if (stage && frame && !REDUCED_MOTION) {
    stage.addEventListener('pointermove', (event) => {
      const rect = stage.getBoundingClientRect();
      const dx = (event.clientX - rect.left) / rect.width - 0.5;
      const dy = (event.clientY - rect.top) / rect.height - 0.5;
      frame.style.transform = `rotateX(${(7 - dy * 5).toFixed(2)}deg) rotateY(${(-3 + dx * 6).toFixed(2)}deg)`;
    });
    stage.addEventListener('pointerleave', () => {
      frame.style.transform = '';
    });
  }

  /* Code tabs */
  document.querySelectorAll('[data-code-tab]').forEach((tab) => {
    tab.addEventListener('click', () => {
      const card = tab.closest('.code-card');
      if (!card) return;
      card.querySelectorAll('.code-tab').forEach((el) => el.classList.toggle('active', el === tab));
      card.querySelectorAll('.code-pane').forEach((pane) => {
        pane.classList.toggle('active', pane.dataset.codePane === tab.dataset.codeTab);
      });
    });
  });

  /* ── Live pricing from the deployment's own plan catalog ─────────────────── */

  const FALLBACK_PLANS = [
    { id: 'free', name: 'Free', price: 0, tagline: 'Try it today', sessionLimit: 1,
      features: [
        { label: 'WhatsApp web UI', enabled: true }, { label: 'REST API access', enabled: false },
        { label: 'Automation flows', enabled: false }, { label: 'Scheduled messages', enabled: true },
      ],
      quotas: [{ label: 'Messages / day', value: 500 }, { label: 'History retention', value: '30 days' }] },
    { id: 'starter', name: 'Starter', price: 9, tagline: 'Solo sellers, one inbox', sessionLimit: 3,
      features: [
        { label: 'WhatsApp web UI', enabled: true }, { label: 'REST API access', enabled: true },
        { label: 'Automation flows', enabled: false }, { label: 'Scheduled messages', enabled: true },
      ],
      quotas: [{ label: 'Messages / day', value: 2000 }, { label: 'History retention', value: '90 days' }] },
    { id: 'business', name: 'Business', price: 29, tagline: 'Sales teams & campaigns', sessionLimit: 10, highlight: true,
      features: [
        { label: 'WhatsApp web UI', enabled: true }, { label: 'REST API access', enabled: true },
        { label: 'Automation flows', enabled: true }, { label: 'Shared workspaces', enabled: true },
        { label: 'Broadcast campaigns', enabled: true }, { label: 'Scheduled messages', enabled: true },
      ],
      quotas: [{ label: 'Messages / day', value: 10000 }, { label: 'History retention', value: '1 year' }] },
    { id: 'enterprise', name: 'Enterprise', price: 99, tagline: 'Operators at scale', sessionLimit: 100,
      features: [
        { label: 'WhatsApp web UI', enabled: true }, { label: 'REST API access', enabled: true },
        { label: 'Automation flows', enabled: true }, { label: 'Shared workspaces', enabled: true },
        { label: 'Broadcast campaigns', enabled: true }, { label: 'Scheduled messages', enabled: true },
      ],
      quotas: [{ label: 'Messages / day', value: 100000 }, { label: 'History retention', value: 'Unlimited' }] },
  ];

  const planGrid = document.querySelector('[data-plan-grid]');
  const planTemplate = document.querySelector('[data-plan-template]');

  function renderPlans(plans) {
    if (!planGrid || !planTemplate) return;
    for (const plan of plans) {
      const card = planTemplate.cloneNode(true);
      card.hidden = false;
      card.removeAttribute('data-plan-template');
      card.classList.toggle('featured', !!plan.highlight);
      card.querySelector('[data-plan-name]').textContent = plan.name;
      card.querySelector('[data-plan-tagline]').textContent = plan.tagline || '';
      card.querySelector('[data-plan-price]').innerHTML =
        `${plan.price === 0 ? 'Free' : `$${plan.price}`}<small>/mo</small>`;
      const list = card.querySelector('[data-plan-features]');
      list.innerHTML = '';
      const sessionItem = document.createElement('li');
      sessionItem.textContent = `${plan.sessionLimit === 0 ? 'Unlimited' : plan.sessionLimit} linked ${plan.sessionLimit === 1 ? 'session' : 'sessions'}`;
      list.appendChild(sessionItem);
      for (const feature of plan.features || []) {
        const li = document.createElement('li');
        li.textContent = feature.label;
        if (!feature.enabled) li.classList.add('off');
        list.appendChild(li);
      }
      for (const quota of plan.quotas || []) {
        const li = document.createElement('li');
        li.textContent = `${quota.label}: ${quota.unlimited ? 'Unlimited' : quota.value}`;
        list.appendChild(li);
      }
      const cta = card.querySelector('[data-plan-cta]');
      if (cta) {
        cta.textContent = plan.price === 0 ? 'Start free' : `Get ${plan.name}`;
        if (!plan.highlight && plan.id === 'enterprise') cta.classList.replace('button-primary', 'button-secondary');
      }
      planGrid.appendChild(card);
    }
    planTemplate.remove();
    [...planGrid.children].forEach((child, index) => child.style.setProperty('--i', index));
  }

  async function loadPlans() {
    try {
      const res = await fetch('/api/plans', { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const plans = json?.data?.plans;
      if (!Array.isArray(plans) || !plans.length) throw new Error('empty catalog');
      renderPlans(plans);
    } catch {
      renderPlans(FALLBACK_PLANS);
    }
  }
  loadPlans();

  /* ═════════════════════════════════════════════════════════════════════
     Keyboard navigation + experience polish (2026-09 v3)
     · ←/→/↑/↓/j/k/PageUp/PageDown — previous / next slide
     · 1…8 — jump to slide N · Home/End — first / last
     · Esc — close menu / help · ? — shortcut help panel
     · eased rAF scrolling that also drives the 3D camera smoothly
     ═════════════════════════════════════════════════════════════════════ */
  const slideList = [...sections];
  let activeSlideId = slideList[0]?.id || null;
  // Track the current slide id from the reveal observer (setActive stays untouched).
  const revealObserverKeyboard = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.target.id) activeSlideId = entry.target.id;
    }
  }, { threshold: 0.28 });
  sections.forEach((section) => revealObserverKeyboard.observe(section));

  const liveRegion = document.createElement('div');
  liveRegion.setAttribute('aria-live', 'polite');
  liveRegion.setAttribute('aria-atomic', 'true');
  liveRegion.className = 'sr-only';
  document.body.appendChild(liveRegion);

  const slideTitle = (section) =>
    section?.getAttribute('aria-label') ||
    section?.querySelector('h1, h2')?.textContent?.trim() ||
    section?.id ||
    'section';

  /* Eased scroll — smooth enough to feel physical, short enough to stay snappy */
  let scrollAnimId = null;
  function animateScrollTo(targetY) {
    if (REDUCED_MOTION) {
      window.scrollTo(0, targetY);
      return;
    }
    if (scrollAnimId) cancelAnimationFrame(scrollAnimId);
    const startY = window.scrollY;
    const delta = targetY - startY;
    const duration = clamp(520 + Math.abs(delta) * 0.12, 520, 900);
    const started = performance.now();
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
    const step = (now) => {
      const t = clamp((now - started) / duration, 0, 1);
      window.scrollTo(0, Math.round(startY + delta * ease(t)));
      if (t < 1) scrollAnimId = requestAnimationFrame(step);
      else scrollAnimId = null;
    };
    scrollAnimId = requestAnimationFrame(step);
  }

  function slideOffsetY(section) {
    const doc = document.documentElement;
    const top = section.getBoundingClientRect().top + window.scrollY;
    const ideal = top - Math.max((window.innerHeight - section.offsetHeight) * 0.18, 0);
    return clamp(Math.round(ideal), 0, Math.max(doc.scrollHeight - window.innerHeight, 0));
  }

  function goToSlide(index, { focus = false } = {}) {
    const section = slideList[clamp(index, 0, slideList.length - 1)];
    if (!section) return;
    animateScrollTo(slideOffsetY(section));
    activeSlideId = section.id;
    setActive(section.id);
    liveRegion.textContent = `Slide ${index + 1} of ${slideList.length}: ${slideTitle(section)}`;
    const dot = document.querySelector(`[data-rail-dot][href="#${section.id}"]`);
    if (dot) dot.setAttribute('aria-current', 'true');
    if (focus) {
      section.setAttribute('tabindex', '-1');
      section.focus({ preventScroll: true });
    }
  }

  const currentSlideIndex = () => Math.max(slideList.findIndex((s) => s.id === activeSlideId), 0);

  function syncRailAria() {
    railDots.forEach((dot) => {
      const id = (dot.getAttribute('href') || '').slice(1);
      dot.setAttribute('aria-label', dot.getAttribute('title') || id);
      if (id === activeSlideId) dot.setAttribute('aria-current', 'true');
      else dot.removeAttribute('aria-current');
    });
  }
  syncRailAria();

  /* Visual slide counter — pairs the rail dots with a numeric position chip
     so keyboard users always know where they are. */
  const railNav = document.querySelector('[data-slide-rail]');
  if (railNav && slideList.length) {
    const counter = document.createElement('div');
    counter.className = 'rail-counter';
    counter.setAttribute('aria-hidden', 'true');
    const paint = () => {
      const idx = Math.max(slideList.findIndex((s) => s.id === activeSlideId), 0);
      counter.textContent = `${idx + 1} / ${slideList.length}`;
    };
    paint();
    railNav.appendChild(counter);
    const trackActive = () => { paint(); requestAnimationFrame(paint); };
    window.addEventListener('scroll', trackActive, { passive: true });
  }

  /* Keyboard help panel */
  const helpPanel = document.querySelector('[data-kbd-help-panel]');
  const helpToggle = document.querySelector('[data-kbd-help-toggle]');
  const isHelpOpen = () => helpPanel && !helpPanel.hidden;
  function setHelpOpen(open) {
    if (!helpPanel || !helpToggle) return;
    helpPanel.hidden = !open;
    helpToggle.setAttribute('aria-expanded', String(open));
    if (open) {
      liveRegion.textContent = 'Keyboard shortcuts opened';
      helpPanel.querySelector('[data-kbd-help-close]')?.focus();
    }
  }
  helpToggle?.addEventListener('click', () => setHelpOpen(!isHelpOpen()));
  helpPanel?.querySelector('[data-kbd-help-close]')?.addEventListener('click', () => {
    setHelpOpen(false);
    helpToggle?.focus();
  });
  document.addEventListener('click', (event) => {
    if (!isHelpOpen()) return;
    if (helpPanel.contains(event.target) || helpToggle.contains(event.target)) return;
    setHelpOpen(false);
  });

  /* Rail dots + section labels already announce; keyboard jumps announce via liveRegion */
  const INTERACTIVE = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY', 'OBJECT', 'EMBED']);
  function keyTargetIsFree(target) {
    if (!target || typeof target.closest !== 'function') return true;
    if (target.closest('input, textarea, select, button, a, summary, [contenteditable="true"], [contenteditable=""], .kbd-help-panel')) return false;
    return !INTERACTIVE.has(target.tagName);
  }

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const key = event.key;

    if (key === 'Escape') {
      let handled = false;
      if (navLinks?.classList.contains('is-open')) {
        navLinks.classList.remove('is-open');
        menuButton?.setAttribute('aria-expanded', 'false');
        menuButton?.focus();
        handled = true;
      }
      if (isHelpOpen()) {
        setHelpOpen(false);
        helpToggle?.focus();
        handled = true;
      }
      if (handled) event.preventDefault();
      return;
    }

    if (key === '?' || (key === '/' && event.shiftKey)) {
      setHelpOpen(!isHelpOpen());
      event.preventDefault();
      return;
    }

    if (!keyTargetIsFree(event.target)) return;

    let direction = 0;
    let jumpIndex = null;
    switch (key) {
      case 'ArrowRight':
      case 'ArrowDown':
      case 'j':
        direction = 1;
        break;
      case 'ArrowLeft':
      case 'ArrowUp':
      case 'k':
        direction = -1;
        break;
      case 'PageDown':
        direction = 1;
        break;
      case 'PageUp':
        direction = -1;
        break;
      case 'Home':
        jumpIndex = 0;
        break;
      case 'End':
        jumpIndex = slideList.length - 1;
        break;
      default:
        if (/^[1-9]$/.test(key)) {
          const idx = Number(key) - 1;
          if (idx < slideList.length) jumpIndex = idx;
        }
    }

    if (direction !== 0) {
      goToSlide(currentSlideIndex() + direction, { focus: true });
      event.preventDefault();
    } else if (jumpIndex !== null) {
      goToSlide(jumpIndex, { focus: true });
      event.preventDefault();
    }
  });

  /* Reading progress bar */
  const progressBar = document.querySelector('[data-read-progress]');
  if (progressBar) {
    let progressRaf = null;
    const paintProgress = () => {
      progressRaf = null;
      const doc = document.documentElement;
      const max = Math.max(doc.scrollHeight - window.innerHeight, 1);
      progressBar.style.transform = `scaleX(${clamp(window.scrollY / max, 0, 1)})`;
    };
    const scheduleProgress = () => {
      if (progressRaf) return;
      progressRaf = requestAnimationFrame(paintProgress);
    };
    window.addEventListener('scroll', scheduleProgress, { passive: true });
    window.addEventListener('resize', scheduleProgress, { passive: true });
    paintProgress();
  }

  /* Header: always fixed & visible. Glass + shadow intensify once content
     scrolls under it (balanced, professional — the nav is never lost). */
  if (header) {
    const paintHeader = () => {
      const y = window.scrollY;
      header.classList.toggle('is-scrolled', y > 24);
      header.classList.toggle('is-deep', y > 900);
    };
    let headerRaf = 0;
    const scheduleHeader = () => {
      if (headerRaf) return;
      headerRaf = requestAnimationFrame(() => { headerRaf = 0; paintHeader(); });
    };
    window.addEventListener('scroll', scheduleHeader, { passive: true });
    paintHeader();
  }

  /* Code tabs: full tablist semantics (roving tabindex + arrow keys) */
  document.querySelectorAll('.code-tabs').forEach((tablist) => {
    tablist.setAttribute('role', 'tablist');
    const tabs = [...tablist.querySelectorAll('[data-code-tab]')];
    tabs.forEach((tab) => {
      tab.setAttribute('type', 'button');
      tab.setAttribute('aria-selected', String(tab.classList.contains('active')));
      if (!tab.classList.contains('active')) tab.tabIndex = -1;
      tab.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const dir = event.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[(tabs.indexOf(tab) + dir + tabs.length) % tabs.length];
        next?.focus();
        next?.click();
        event.preventDefault();
      });
      tab.addEventListener('click', () => {
        tabs.forEach((other) => {
          other.setAttribute('aria-selected', String(other === tab));
          other.tabIndex = other === tab ? 0 : -1;
        });
      });
    });
  });

  /* Boot fade-in (avoids first-paint flash of unstyled 3D) */
  requestAnimationFrame(() => document.documentElement.classList.add('is-booted'));
})();
