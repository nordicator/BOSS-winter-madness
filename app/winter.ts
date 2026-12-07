// Winter wonderland: a cozy clearing at the foot of a ski resort.
// One continuous terrain runs from the flat play area up into hills and a ring of
// snowy mountains, with ski runs cut through the forest, a chairlift,
// a log cabin, a base lodge, a decorated tree, a snowman, and a frozen pond.
//
// The bulldog stands at z=0 facing +Z. Snowballs travel from +Z toward it.
// LANES are invisible: they only guide where snowballs get thrown.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";

export const LANES = [-2.55, -0.85, 0.85, 2.55];

export type Winter = {
  update(dt: number): void;
};

// ---------------------------------------------------------------------------
// Noise + terrain
// ---------------------------------------------------------------------------

function hash(ix: number, iz: number) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x: number, z: number) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash(ix, iz);
  const b = hash(ix + 1, iz);
  const c = hash(ix, iz + 1);
  const d = hash(ix + 1, iz + 1);
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
}

function fbm(x: number, z: number, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x, z) * amp;
    norm += amp;
    x *= 2.03;
    z *= 2.03;
    amp *= 0.5;
  }
  return sum / norm;
}

function ridged(x: number, z: number, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise(x, z) * 2 - 1);
    sum += n * n * amp;
    norm += amp;
    x *= 2.1;
    z *= 2.1;
    amp *= 0.5;
  }
  return sum / norm;
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// [x, z, height, width]
const PEAKS: [number, number, number, number][] = [
  [0, 100, 36, 26],
  [-34, 84, 26, 20],
  [38, 90, 30, 22],
  [-74, 110, 36, 28],
  [80, 114, 38, 28],
  [-20, 138, 44, 30],
  [26, 142, 42, 30],
  [-56, 62, 14, 16],
  [60, 64, 16, 18],
  [-100, 72, 24, 22],
  [104, 78, 26, 22],
];

function rawHeight(x: number, z: number) {
  const ax = Math.abs(x);
  const ripple = (noise(x * 0.55, z * 0.55) - 0.5) * 0.14;
  const side = smoothstep(4.8, 16, ax);
  const hills = side * (0.8 + fbm(x * 0.06, z * 0.06, 3) * 4.5 + ax * 0.045);
  const back = smoothstep(28, 62, z) * (2.5 + fbm(x * 0.04 + 7, z * 0.04, 3) * 4);
  let mountains = 0;
  for (const [px, pz, ph, pw] of PEAKS) {
    const dx = (x - px) / pw;
    const dz = (z - pz) / (pw * 0.8);
    mountains += ph * Math.exp(-(dx * dx + dz * dz));
  }
  // Broad, soft ridges only: fine detail at this mesh resolution just looks jagged.
  const detail = 0.8 + 0.4 * ridged(x * 0.03, z * 0.03, 3);
  mountains *= detail;
  return ripple + hills + back + mountains;
}

// Spots that get leveled out so buildings and the pond sit flat.
type Flat = { x: number; z: number; r: number; blend: number; level: number };
const FLATS: Flat[] = [];
function flatten(x: number, z: number, r: number, blend: number, drop = 0) {
  FLATS.push({ x, z, r, blend, level: rawHeight(x, z) - drop });
}

const POND = { x: -12, z: 23, r: 4.2 };
export const CABIN = { x: 10.5, z: 15 };
const XMAS = { x: 7.2, z: 22.5 };
const SNOWMAN = { x: -6.8, z: 7.5 };
export const LODGE = { x: 4, z: 54 };
const LIFT_BOTTOM = { x: 19, z: 57 };
const LIFT_TOP = { x: 15, z: 87 };

flatten(POND.x, POND.z, POND.r + 0.6, 3, 0.15);
flatten(CABIN.x, CABIN.z, 4.6, 3);
flatten(XMAS.x, XMAS.z, 2.4, 2);
flatten(SNOWMAN.x, SNOWMAN.z, 1.6, 1.5);
flatten(LODGE.x, LODGE.z, 8, 5);
flatten(LIFT_BOTTOM.x, LIFT_BOTTOM.z, 2.5, 3);

export function heightAt(x: number, z: number) {
  let h = rawHeight(x, z);
  for (const f of FLATS) {
    const d = Math.hypot(x - f.x, z - f.z);
    if (d < f.r + f.blend) {
      const k = smoothstep(f.r, f.r + f.blend, d);
      h = f.level + (h - f.level) * k;
    }
  }
  return h;
}

function slopeAt(x: number, z: number) {
  const e = 0.6;
  const dx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
  const dz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
  return Math.hypot(dx, dz);
}

// Ski runs winding down the face of the main peak.
function runPath(x0: number, amp: number, freq: number, phase: number) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 80; i++) {
    const t = i / 80;
    const z = 90 - t * 35;
    const x = x0 + Math.sin(t * Math.PI * 2 * freq + phase) * amp * (0.45 + 0.55 * t);
    pts.push(new THREE.Vector3(x, heightAt(x, z), z));
  }
  return pts;
}
const RUNS = [runPath(-9, 3.4, 1.2, 0.4), runPath(1.5, 4.5, 0.9, 2.1), runPath(10.5, 2.6, 1.5, 4)];

function distToRuns(x: number, z: number) {
  let best = Infinity;
  for (const run of RUNS) {
    for (const p of run) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) best = d;
    }
  }
  return Math.sqrt(best);
}

function distToSegment(x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }) {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * vx + (z - a.z) * vz) / (vx * vx + vz * vz)));
  return Math.hypot(x - (a.x + vx * t), z - (a.z + vz * t));
}

// ---------------------------------------------------------------------------
// Textures
// ---------------------------------------------------------------------------

function canvasTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function skyDome() {
  const tex = canvasTexture(8, 1024, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 0, 1024);
    g.addColorStop(0, "#27406e");
    g.addColorStop(0.3, "#5f7fb6");
    g.addColorStop(0.43, "#a9b2d4");
    g.addColorStop(0.48, "#e8c2bf");
    g.addColorStop(0.505, "#f8cfae");
    g.addColorStop(0.53, "#f4dccb");
    g.addColorStop(1, "#ece2e6");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 1024);
  });
  return new THREE.Mesh(
    new THREE.SphereGeometry(450, 32, 24),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false }),
  );
}

function glowTexture(inner: string, outer: string) {
  return canvasTexture(128, 128, (ctx) => {
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, inner);
    g.addColorStop(0.25, inner.replace(/[\d.]+\)$/, "0.55)"));
    g.addColorStop(1, outer);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  });
}

function flakeTexture() {
  return canvasTexture(64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.4, "rgba(255,255,255,0.8)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
}

function logTexture() {
  const tex = canvasTexture(256, 256, (ctx) => {
    const logs = 8;
    const lh = 256 / logs;
    for (let i = 0; i < logs; i++) {
      const y = i * lh;
      const g = ctx.createLinearGradient(0, y, 0, y + lh);
      g.addColorStop(0, "#5a3520");
      g.addColorStop(0.18, "#8b5a36");
      g.addColorStop(0.55, "#9a673f");
      g.addColorStop(0.85, "#734626");
      g.addColorStop(1, "#3d2414");
      ctx.fillStyle = g;
      ctx.fillRect(0, y, 256, lh);
      // grain
      ctx.strokeStyle = "rgba(60,32,16,0.25)";
      ctx.lineWidth = 1;
      for (let k = 0; k < 5; k++) {
        const gy = y + 5 + Math.random() * (lh - 10);
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.bezierCurveTo(80, gy + 2, 170, gy - 2, 256, gy + 1);
        ctx.stroke();
      }
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function stoneTexture() {
  const tex = canvasTexture(128, 128, (ctx) => {
    ctx.fillStyle = "#6c6a68";
    ctx.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 6; row++) {
      for (let col = 0; col < 4; col++) {
        const x = col * 32 + (row % 2) * 16 + (Math.random() - 0.5) * 4;
        const y = row * 21.3;
        const shade = 110 + Math.floor(Math.random() * 45);
        ctx.fillStyle = `rgb(${shade},${shade - 4},${shade - 8})`;
        ctx.beginPath();
        ctx.roundRect(x + 1.5, y + 1.5, 29, 18, 6);
        ctx.fill();
      }
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ---------------------------------------------------------------------------
// Builders
// ---------------------------------------------------------------------------

function withColor(geo: THREE.BufferGeometry, color: THREE.Color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r;
    arr[i * 3 + 1] = color.g;
    arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return geo;
}

// A pine with snow resting on every tier. The snow caps follow the cone's own
// slope so they sit flush, with a soft scalloped edge. Height is ~1 unit.
function pineGeometry() {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.11, 0.15, 0.7, 12);
  trunk.translate(0, 0.35, 0);
  parts.push(withColor(trunk, new THREE.Color(0x4a3222)));

  const tiers = 4;
  for (let t = 0; t < tiers; t++) {
    const r = 1.05 * (1 - t * 0.21);
    const th = 1.0 - t * 0.08;
    const base = 0.55 + t * 0.58;
    const green = new THREE.Color(0x2a5a42).lerp(new THREE.Color(0x3c7556), t / tiers);
    const cone = new THREE.ConeGeometry(r, th, 16, 1);
    cone.translate(0, base + th / 2, 0);
    parts.push(withColor(cone, green));

    const k = 0.6;
    const cap = new THREE.ConeGeometry(r * k * 1.05, th * k, 16, 1, true);
    const pos = cap.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < 0) {
        const a = Math.atan2(pos.getZ(i), pos.getX(i));
        pos.setY(i, y + Math.sin(a * 6 + t) * 0.05 - 0.02);
      }
    }
    cap.computeVertexNormals();
    cap.translate(0, base + th - (th * k) / 2 + 0.03, 0);
    parts.push(withColor(cap, new THREE.Color(0xf4f7fb)));
  }
  const merged = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
  merged.computeBoundingSphere();
  const top = 0.55 + (tiers - 1) * 0.58 + (1.0 - (tiers - 1) * 0.08);
  merged.scale(1 / top, 1 / top, 1 / top);
  return merged;
}

function snowBlob(geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.scale.set(sx, sy, sz);
  m.receiveShadow = true;
  return m;
}

type Mats = {
  snow: THREE.MeshStandardMaterial;
  log: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  roof: THREE.MeshStandardMaterial;
  trim: THREE.MeshStandardMaterial;
  window: THREE.MeshStandardMaterial;
  bulbs: THREE.MeshStandardMaterial[];
  wreath: THREE.MeshStandardMaterial;
  red: THREE.MeshStandardMaterial;
};

// Log cabin facing -Z (toward the camera). Returns the chimney top for smoke.
function buildCabin(m: Mats, w: number, d: number, h: number, scale: number) {
  const g = new THREE.Group();
  const sphere = new THREE.SphereGeometry(1, 24, 16);

  const foundation = new THREE.Mesh(new RoundedBoxGeometry(w + 0.3, 0.45, d + 0.3, 3, 0.08), m.stone);
  foundation.position.y = 0.2;
  foundation.receiveShadow = true;
  g.add(foundation);

  const walls = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, 0.06), m.log);
  walls.position.y = 0.42 + h / 2;
  walls.castShadow = true;
  walls.receiveShadow = true;
  g.add(walls);

  // Gables
  const roofH = w * 0.42;
  const tri = new THREE.Shape();
  tri.moveTo(-w / 2, 0);
  tri.lineTo(w / 2, 0);
  tri.lineTo(0, roofH);
  tri.closePath();
  const gableGeo = new THREE.ExtrudeGeometry(tri, { depth: d, bevelEnabled: false });
  gableGeo.translate(0, 0, -d / 2);
  const gable = new THREE.Mesh(gableGeo, m.log);
  gable.position.y = 0.42 + h;
  gable.castShadow = true;
  g.add(gable);

  // Roof panels with a thick, rounded snow blanket on each.
  const slope = Math.atan2(roofH, w / 2);
  const len = Math.hypot(w / 2, roofH) + 0.55;
  for (const s of [-1, 1]) {
    // Panel sits on the slope from eave to ridge, nudged out along its normal.
    const nx = s * Math.sin(slope);
    const ny = Math.cos(slope);
    const panel = new THREE.Mesh(new RoundedBoxGeometry(len, 0.16, d + 0.8, 2, 0.05), m.roof);
    panel.position.set(s * (w / 4) + nx * 0.09, 0.42 + h + roofH / 2 + ny * 0.09, 0);
    panel.rotation.z = -s * slope;
    panel.castShadow = true;
    g.add(panel);

    const snow = new THREE.Mesh(new RoundedBoxGeometry(len - 0.05, 0.3, d + 0.9, 4, 0.14), m.snow);
    snow.position.set(panel.position.x + nx * 0.2, panel.position.y + ny * 0.2, 0);
    snow.rotation.z = panel.rotation.z;
    snow.castShadow = true;
    g.add(snow);
  }
  // Ridge cap of snow
  const ridge = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, d + 0.6, 6, 12), m.snow);
  ridge.rotation.x = Math.PI / 2;
  ridge.position.y = 0.42 + h + roofH + 0.2;
  g.add(ridge);

  // Chimney
  const chimney = new THREE.Mesh(new RoundedBoxGeometry(0.6, roofH + 1.2, 0.6, 2, 0.05), m.stone);
  chimney.position.set(w * 0.25, 0.42 + h + (roofH + 1.2) / 2 - 0.1, d * 0.2);
  chimney.castShadow = true;
  g.add(chimney);
  const chimneyCap = snowBlob(sphere, m.snow, chimney.position.x, chimney.position.y + (roofH + 1.2) / 2, chimney.position.z, 0.38, 0.14, 0.38);
  g.add(chimneyCap);

  // Windows + door on the front (-Z) face.
  const front = -d / 2 - 0.02;
  const addWindow = (x: number, y: number, ww: number, wh: number) => {
    const frame = new THREE.Mesh(new RoundedBoxGeometry(ww + 0.18, wh + 0.18, 0.12, 2, 0.03), m.trim);
    frame.position.set(x, y, front);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), m.window);
    glass.position.set(x, y, front - 0.065);
    glass.rotation.y = Math.PI;
    const barV = new THREE.Mesh(new THREE.BoxGeometry(0.05, wh, 0.04), m.trim);
    barV.position.set(x, y, front - 0.08);
    const barH = new THREE.Mesh(new THREE.BoxGeometry(ww, 0.05, 0.04), m.trim);
    barH.position.set(x, y, front - 0.08);
    const sill = snowBlob(sphere, m.snow, x, y - wh / 2 - 0.1, front - 0.08, ww / 2 + 0.12, 0.07, 0.12);
    g.add(frame, glass, barV, barH, sill);
  };
  const winY = 0.42 + h * 0.55;
  addWindow(-w * 0.28, winY, 0.75, 0.62);
  addWindow(w * 0.3, winY, 0.75, 0.62);
  // round gable window
  const gw = new THREE.Mesh(new THREE.CircleGeometry(0.26, 24), m.window);
  gw.position.set(0, 0.42 + h + roofH * 0.38, -d / 2 - 0.01);
  gw.rotation.y = Math.PI;
  const gwRing = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.05, 8, 24), m.trim);
  gwRing.position.copy(gw.position);
  g.add(gw, gwRing);

  const door = new THREE.Mesh(new RoundedBoxGeometry(0.62, 1.15, 0.1, 2, 0.04), m.trim);
  door.position.set(w * 0.02, 0.42 + 0.58, front - 0.02);
  g.add(door);
  const wreath = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.05, 10, 20), m.wreath);
  wreath.position.set(door.position.x, door.position.y + 0.25, front - 0.1);
  const bow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), m.red);
  bow.position.set(door.position.x, door.position.y + 0.1, front - 0.13);
  g.add(wreath, bow);

  // String lights sagging along the front eave.
  const bulbGeo = new THREE.SphereGeometry(0.055, 10, 8);
  const eaveY = 0.42 + h + 0.05;
  const count = Math.round(w * 4);
  const wire: THREE.Vector3[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    const x = -w / 2 - 0.1 + t * (w + 0.2);
    const sag = Math.sin(((t * 3) % 1) * Math.PI) * 0.16;
    const p = new THREE.Vector3(x, eaveY - sag, -d / 2 - 0.42);
    wire.push(p);
    const bulb = new THREE.Mesh(bulbGeo, m.bulbs[i % m.bulbs.length]);
    bulb.position.set(p.x, p.y - 0.06, p.z);
    g.add(bulb);
  }
  const wireLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(wire),
    new THREE.LineBasicMaterial({ color: 0x1f2a22 }),
  );
  g.add(wireLine);

  // Drifts banked against the walls.
  for (let i = 0; i < 7; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const along = (Math.random() - 0.5) * d;
    g.add(snowBlob(sphere, m.snow, side * (w / 2 + 0.15), 0.15, along, 0.55, 0.38, 0.9));
  }
  g.add(snowBlob(sphere, m.snow, -w * 0.42, 0.12, -d / 2 - 0.35, 0.9, 0.3, 0.5));
  g.add(snowBlob(sphere, m.snow, w * 0.45, 0.12, -d / 2 - 0.3, 0.7, 0.28, 0.45));

  g.scale.setScalar(scale);
  const chimneyTop = new THREE.Vector3(
    chimney.position.x,
    chimney.position.y + (roofH + 1.2) / 2 + 0.1,
    chimney.position.z,
  ).multiplyScalar(scale);
  return { group: g, chimneyTop };
}

function buildSnowman(snowMat: THREE.Material) {
  const g = new THREE.Group();
  const coal = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.7 });
  const carrot = new THREE.MeshStandardMaterial({ color: 0xf07c1e, roughness: 0.6 });
  const scarf = new THREE.MeshStandardMaterial({ color: 0x2f6fb3, roughness: 0.8 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x5a3b22, roughness: 0.9 });
  const sphere = new THREE.SphereGeometry(1, 32, 24);
  const balls: [number, number][] = [
    [0.78, 0.7],
    [0.56, 1.75],
    [0.4, 2.48],
  ];
  for (const [r, y] of balls) {
    const b = new THREE.Mesh(sphere, snowMat);
    b.scale.set(r, r * 0.95, r);
    b.position.y = y;
    b.castShadow = true;
    b.receiveShadow = true;
    g.add(b);
  }
  const dot = new THREE.SphereGeometry(0.055, 10, 8);
  for (const x of [-0.14, 0.14]) {
    const eye = new THREE.Mesh(dot, coal);
    eye.position.set(x, 2.6, -0.36);
    g.add(eye);
  }
  for (let i = 0; i < 5; i++) {
    const a = -0.55 + (i / 4) * 1.1;
    const p = new THREE.Mesh(dot, coal);
    p.scale.setScalar(0.7);
    p.position.set(Math.sin(a) * 0.32, 2.32 - Math.cos(a) * 0.08 - 0.06, -Math.cos(a) * 0.32 - 0.02);
    g.add(p);
  }
  for (const y of [1.55, 1.8, 2.02]) {
    const b = new THREE.Mesh(dot, coal);
    b.scale.setScalar(1.2);
    b.position.set(0, y, -Math.sqrt(Math.max(0, 0.56 ** 2 - (y - 1.75) ** 2)) - 0.01);
    g.add(b);
  }
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.42, 14), carrot);
  nose.rotation.x = -Math.PI / 2;
  nose.position.set(0, 2.5, -0.58);
  g.add(nose);
  const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.09, 12, 28), scarf);
  wrap.rotation.x = Math.PI / 2;
  wrap.position.y = 2.15;
  const tail = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.55, 0.07, 2, 0.03), scarf);
  tail.position.set(0.22, 1.9, -0.36);
  tail.rotation.z = 0.25;
  g.add(wrap, tail);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.05, 28), coal);
  brim.position.y = 2.82;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.28, 0.5, 28), coal);
  crown.position.y = 3.08;
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.285, 0.08, 28), scarf);
  band.position.y = 2.9;
  g.add(brim, crown, band);
  for (const s of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 1.1, 8), wood);
    arm.position.set(s * 0.85, 1.95, 0);
    arm.rotation.z = s * -1.0;
    const twig = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.02, 0.3, 6), wood);
    twig.position.set(s * 1.22, 2.25, 0);
    twig.rotation.z = s * -0.3;
    g.add(arm, twig);
  }
  return g;
}

function buildLantern(m: { post: THREE.Material; glass: THREE.Material; snow: THREE.Material }, glowTex: THREE.Texture) {
  const g = new THREE.Group();
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 2.1, 12), m.post);
  post.position.y = 1.05;
  post.castShadow = true;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.16, 0.18, 12), m.post);
  base.position.y = 0.09;
  const cage = new THREE.Mesh(new RoundedBoxGeometry(0.3, 0.38, 0.3, 2, 0.03), m.glass);
  cage.position.y = 2.28;
  const top = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.2, 4), m.post);
  top.position.y = 2.57;
  top.rotation.y = Math.PI / 4;
  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 10), m.snow);
  cap.scale.set(1, 0.4, 1);
  cap.position.y = 2.64;
  const glow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffc27a,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.85,
    }),
  );
  glow.scale.setScalar(1.6);
  glow.position.y = 2.28;
  g.add(post, base, cage, top, cap, glow);
  return g;
}

function buildSkier(jacket: number) {
  const g = new THREE.Group();
  const jm = new THREE.MeshStandardMaterial({ color: jacket, roughness: 0.6 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x2a2f3a, roughness: 0.8 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xf0c7a4, roughness: 0.7 });
  const ski = new THREE.MeshStandardMaterial({ color: 0x1d1d22, roughness: 0.5 });
  const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.45, 4, 10), pants);
  legs.position.y = 0.45;
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.42, 4, 12), jm);
  torso.position.set(0, 1.05, 0.06);
  torso.rotation.x = 0.35;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10), skin);
  head.position.set(0, 1.55, 0.18);
  const hat = new THREE.Mesh(new THREE.SphereGeometry(0.18, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), jm);
  hat.position.copy(head.position).add(new THREE.Vector3(0, 0.03, 0));
  for (const s of [-1, 1]) {
    const board = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.04, 1.5, 1, 0.02), ski);
    board.position.set(s * 0.14, 0.02, 0.1);
    g.add(board);
  }
  g.add(legs, torso, head, hat);
  g.scale.setScalar(1.25);
  return g;
}

function snowField(count: number, size: number, area: { x: number; y: number; z0: number; z1: number }) {
  const positions = new Float32Array(count * 3);
  const speeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    positions[i * 3] = (Math.random() * 2 - 1) * area.x;
    positions[i * 3 + 1] = Math.random() * area.y;
    positions[i * 3 + 2] = area.z0 + Math.random() * (area.z1 - area.z0);
    speeds[i] = 0.5 + Math.random() * 1.2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    map: flakeTexture(),
    color: 0xffffff,
    size,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    sizeAttenuation: true,
  });
  return { points: new THREE.Points(geo, mat), positions, speeds, area };
}

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------

function buildTerrain() {
  const geo = new THREE.PlaneGeometry(340, 280, 280, 230);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 118);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setY(i, heightAt(pos.getX(i), pos.getZ(i)));
  geo.computeVertexNormals();

  const normals = geo.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  const snow = new THREE.Color(0xf7f9fc);
  const snowShade = new THREE.Color(0xd9e1ee);
  const rock = new THREE.Color(0x8d93a4);
  const rockDark = new THREE.Color(0x737a8d);
  const c = new THREE.Color();
  const r = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const slope = 1 - normals.getY(i);
    // Snow with broad, soft blue shading on slopes and in hollows (no speckle).
    const hollow = smoothstep(0.6, 0.35, fbm(x * 0.03, z * 0.03, 2));
    c.copy(snow).lerp(snowShade, Math.min(1, smoothstep(0.06, 0.45, slope) * 0.6 + hollow * 0.25));
    // A little soft blue-grey rock showing on only the steepest high faces.
    const rockAmt = smoothstep(0.42, 0.7, slope) * smoothstep(8, 16, y) * 0.7;
    if (rockAmt > 0) {
      r.copy(rock).lerp(rockDark, fbm(x * 0.04, z * 0.04, 2));
      c.lerp(r, rockAmt);
    }
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

export function buildWinter(scene: THREE.Scene): Winter {
  let seed = 11;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  scene.add(skyDome());
  scene.fog = new THREE.Fog(0xe9d9dc, 45, 260);

  // Low sunset sun behind the left range: warm side light and a glow in the sky.
  const sun = new THREE.DirectionalLight(0xffb98a, 0.9);
  sun.position.set(-90, 45, 160);
  scene.add(sun);
  const sunGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTexture("rgba(255,214,170,1)", "rgba(255,190,150,0)"),
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.9,
    }),
  );
  sunGlow.position.set(-150, 30, 400);
  sunGlow.scale.setScalar(260);
  scene.add(sunGlow);

  scene.add(buildTerrain());

  // ---- Materials ----
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fafd, roughness: 0.9 });
  const mats: Mats = {
    snow: snowMat,
    log: new THREE.MeshStandardMaterial({ map: logTexture(), roughness: 0.85 }),
    stone: new THREE.MeshStandardMaterial({ map: stoneTexture(), roughness: 0.95 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x6b2a24, roughness: 0.8 }),
    trim: new THREE.MeshStandardMaterial({ color: 0x3a2416, roughness: 0.8 }),
    window: new THREE.MeshStandardMaterial({
      color: 0xffcf8a,
      emissive: 0xffa94d,
      emissiveIntensity: 1.6,
      roughness: 0.4,
    }),
    bulbs: [0xff4d5e, 0xffd25e, 0x4fd67a, 0x58a8ff, 0xff9a3d].map(
      (color) =>
        new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.8, roughness: 0.3 }),
    ),
    wreath: new THREE.MeshStandardMaterial({ color: 0x1f5a35, roughness: 0.8 }),
    red: new THREE.MeshStandardMaterial({ color: 0xc81e32, roughness: 0.5 }),
  };
  const glowTex = glowTexture("rgba(255,220,170,1)", "rgba(255,180,110,0)");
  const sphere = new THREE.SphereGeometry(1, 24, 16);
  const place = (obj: THREE.Object3D, x: number, z: number, rotY = 0) => {
    obj.position.set(x, heightAt(x, z), z);
    obj.rotation.y = rotY;
    scene.add(obj);
    return obj;
  };

  // ---- Cozy cabin by the course, and the resort lodge at the foot of the runs ----
  const cabin = buildCabin(mats, 3.6, 3, 1.9, 1);
  place(cabin.group, CABIN.x, CABIN.z, -0.45);
  cabin.group.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });
  const cabinLight = new THREE.PointLight(0xffa65a, 10, 9, 2);
  cabinLight.position.set(CABIN.x - 1.2, heightAt(CABIN.x, CABIN.z) + 1.4, CABIN.z - 2.6);
  scene.add(cabinLight);

  const lodge = buildCabin(mats, 7, 4.5, 2.6, 1.5);
  place(lodge.group, LODGE.x, LODGE.z, 0.1);
  const lodgeLight = new THREE.PointLight(0xffa65a, 30, 22, 2);
  lodgeLight.position.set(LODGE.x, heightAt(LODGE.x, LODGE.z) + 2.5, LODGE.z - 5);
  scene.add(lodgeLight);

  const chimneys = [cabin, lodge].map(({ group, chimneyTop }) => {
    group.updateMatrixWorld(true);
    return chimneyTop.clone().divideScalar(group.scale.x).applyMatrix4(group.matrixWorld);
  });

  // ---- Pines (instanced) ----
  const pineGeo = pineGeometry();
  const pineMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const near: THREE.Matrix4[] = [];
  const far: THREE.Matrix4[] = [];
  const keepOut: [number, number, number][] = [
    [POND.x, POND.z, POND.r + 2.2],
    [CABIN.x, CABIN.z, 4.4],
    [XMAS.x, XMAS.z, 3],
    [SNOWMAN.x, SNOWMAN.z, 2.2],
    [LODGE.x, LODGE.z, 10],
  ];
  const tmpM = new THREE.Matrix4();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const tmpP = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const addTree = (x: number, z: number, h: number) => {
    const y = heightAt(x, z) - 0.1;
    tmpQ.setFromAxisAngle(up, rand() * Math.PI * 2);
    const girth = h * (0.78 + rand() * 0.28);
    tmpS.set(girth, h, girth);
    tmpP.set(x, y, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    (Math.hypot(x, z) < 34 ? near : far).push(tmpM.clone());
  };
  let tries = 0;
  while (near.length + far.length < 1900 && tries < 30000) {
    tries++;
    const x = (rand() * 2 - 1) * 130;
    const z = -8 + rand() * 150;
    const ax = Math.abs(x);
    if (ax < 6.2 && z < 46) continue; // the play area and the view down it
    if (ax < 4 && z < 60) continue;
    const y = heightAt(x, z);
    if (y > 17 + noise(x * 0.1, z * 0.1) * 6) continue; // treeline
    if (slopeAt(x, z) > 0.9) continue;
    // Clumps and glades rather than an even carpet.
    if (fbm(x * 0.05 + 3, z * 0.05, 3) < 0.42 + (z < 30 ? 0.05 : 0)) continue;
    if (z > 48 && distToRuns(x, z) < 3.4) continue;
    if (distToSegment(x, z, LIFT_BOTTOM, LIFT_TOP) < 2.2) continue;
    if (keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
    addTree(x, z, 2.6 + rand() * 3.4 + (z > 40 ? 1 : 0));
  }
  // A few hand-placed trees framing the clearing.
  for (const [x, z, h] of [
    [-8.5, 3, 4.2],
    [-10.5, 12, 5.4],
    [8.2, 5.5, 4.6],
    [13.5, 9, 5.8],
    [-15, 16, 6],
    [14.8, 21, 5],
  ] as const) {
    addTree(x, z, h);
  }
  const makeForest = (list: THREE.Matrix4[], shadows: boolean) => {
    const mesh = new THREE.InstancedMesh(pineGeo, pineMat, list.length);
    const tint = new THREE.Color();
    list.forEach((mtx, i) => {
      mesh.setMatrixAt(i, mtx);
      tint.setHSL(0.36 + (rand() - 0.5) * 0.04, 0.12, 0.92 + rand() * 0.08);
      mesh.setColorAt(i, tint);
    });
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    scene.add(mesh);
  };
  makeForest(near, true);
  makeForest(far, false);

  // ---- Christmas tree with lights, a star, and presents ----
  const xmas = new THREE.Group();
  const bigPine = new THREE.Mesh(pineGeo, pineMat);
  bigPine.scale.set(4.6, 5.2, 4.6);
  bigPine.castShadow = true;
  xmas.add(bigPine);
  const ornGeo = new THREE.SphereGeometry(0.075, 12, 10);
  for (let i = 0; i < 60; i++) {
    const t = i / 60;
    const y = 1.0 + t * 3.9;
    const radius = 1.55 * (1 - t) * 0.92 + 0.1;
    const a = t * Math.PI * 2 * 5.5;
    const bulb = new THREE.Mesh(ornGeo, mats.bulbs[i % mats.bulbs.length]);
    bulb.position.set(Math.cos(a) * radius, y, Math.sin(a) * radius);
    xmas.add(bulb);
  }
  const starShape = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    const rr = i % 2 === 0 ? 0.34 : 0.15;
    if (i === 0) starShape.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else starShape.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  starShape.closePath();
  const star = new THREE.Mesh(
    new THREE.ExtrudeGeometry(starShape, { depth: 0.08, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 2 }),
    new THREE.MeshStandardMaterial({ color: 0xffd76a, emissive: 0xffb820, emissiveIntensity: 1.4, metalness: 0.4, roughness: 0.3 }),
  );
  star.position.set(0, 5.35, 0);
  xmas.add(star);
  const starGlow = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0xffd58a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  starGlow.scale.setScalar(2.2);
  starGlow.position.copy(star.position);
  xmas.add(starGlow);
  const giftColors = [0xc81e3a, 0x1f6f9e, 0x2f8a4e, 0xe0a21a];
  const ribbon = new THREE.MeshStandardMaterial({ color: 0xfff1d6, roughness: 0.5 });
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i - 2) * 0.55;
    const s = 0.35 + rand() * 0.25;
    const box = new THREE.Mesh(
      new RoundedBoxGeometry(s, s * 0.85, s, 2, 0.04),
      new THREE.MeshStandardMaterial({ color: giftColors[i % giftColors.length], roughness: 0.55 }),
    );
    box.position.set(Math.cos(a) * 1.3, (s * 0.85) / 2, Math.sin(a) * 1.3);
    box.rotation.y = rand() * Math.PI;
    box.castShadow = true;
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.16, s * 0.87, s * 1.02), ribbon);
    const r2 = new THREE.Mesh(new THREE.BoxGeometry(s * 1.02, s * 0.87, s * 0.16), ribbon);
    r1.position.copy(box.position);
    r2.position.copy(box.position);
    r1.rotation.y = r2.rotation.y = box.rotation.y;
    xmas.add(box, r1, r2);
  }
  place(xmas, XMAS.x, XMAS.z);
  const xmasLight = new THREE.PointLight(0xffc27a, 8, 8, 2);
  xmasLight.position.set(XMAS.x, heightAt(XMAS.x, XMAS.z) + 2.5, XMAS.z - 1.5);
  scene.add(xmasLight);

  // ---- Snowman ----
  const snowman = buildSnowman(snowMat);
  snowman.scale.setScalar(0.85);
  place(snowman, SNOWMAN.x, SNOWMAN.z, 0.35);
  snowman.traverse((o) => {
    if (o instanceof THREE.Mesh) o.castShadow = true;
  });

  // ---- Frozen pond ----
  const pondY = heightAt(POND.x, POND.z) + 0.03;
  const ice = new THREE.Mesh(
    new THREE.CircleGeometry(POND.r, 64),
    new THREE.MeshPhysicalMaterial({
      color: 0xa6c8e2,
      roughness: 0.12,
      metalness: 0,
      clearcoat: 1,
      clearcoatRoughness: 0.05,
    }),
  );
  ice.rotation.x = -Math.PI / 2;
  ice.position.set(POND.x, pondY, POND.z);
  ice.receiveShadow = true;
  scene.add(ice);
  const bank = new THREE.Mesh(new THREE.TorusGeometry(POND.r + 0.15, 0.4, 14, 64), snowMat);
  bank.rotation.x = -Math.PI / 2;
  bank.scale.set(1, 1, 0.45);
  bank.position.set(POND.x, pondY, POND.z);
  bank.receiveShadow = true;
  scene.add(bank);

  // ---- Lanterns, scattered (not in rows) ----
  const lanternMats = {
    post: new THREE.MeshStandardMaterial({ color: 0x24201d, roughness: 0.6, metalness: 0.3 }),
    glass: new THREE.MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffa94d, emissiveIntensity: 2, roughness: 0.3 }),
    snow: snowMat,
  };
  for (const [x, z] of [
    [5.4, 2.5],
    [-5.6, 12.5],
    [6.1, 17.5],
    [-9.2, 20.5],
    [12.6, 12.4],
  ] as const) {
    place(buildLantern(lanternMats, glowTex), x, z);
  }

  // ---- Snow mounds near the clearing so the edges feel soft ----
  for (let i = 0; i < 22; i++) {
    const s = rand() < 0.5 ? -1 : 1;
    const x = s * (5.2 + rand() * 12);
    const z = -4 + rand() * 32;
    if (keepOut.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
    const sc = 0.6 + rand() * 1.4;
    const mound = snowBlob(sphere, snowMat, x, heightAt(x, z) - sc * 0.12, z, sc * 1.7, sc * 0.42, sc * 1.2);
    mound.rotation.y = rand() * Math.PI;
    scene.add(mound);
  }

  // ---- Chairlift: towers, sagging cables, and chairs going round ----
  const towerMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.5, metalness: 0.5 });
  const cableMat = new THREE.LineBasicMaterial({ color: 0x23262b });
  const liftDir = new THREE.Vector3(LIFT_TOP.x - LIFT_BOTTOM.x, 0, LIFT_TOP.z - LIFT_BOTTOM.z).normalize();
  const liftSide = new THREE.Vector3(-liftDir.z, 0, liftDir.x).multiplyScalar(0.75);
  const towers: THREE.Vector3[] = [];
  const towerCount = 8;
  for (let i = 0; i <= towerCount; i++) {
    const t = i / towerCount;
    const x = LIFT_BOTTOM.x + (LIFT_TOP.x - LIFT_BOTTOM.x) * t;
    const z = LIFT_BOTTOM.z + (LIFT_TOP.z - LIFT_BOTTOM.z) * t;
    const y = heightAt(x, z);
    const tower = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.18, 4.6, 10), towerMat);
    pole.position.y = 2.3;
    const arm = new THREE.Mesh(new RoundedBoxGeometry(2.0, 0.14, 0.18, 1, 0.04), towerMat);
    arm.position.y = 4.5;
    const cap = snowBlob(sphere, snowMat, 0, 4.62, 0, 0.9, 0.08, 0.12);
    tower.add(pole, arm, cap);
    tower.position.set(x, y, z);
    tower.lookAt(x + liftSide.x, y, z + liftSide.z);
    tower.rotateY(Math.PI / 2);
    scene.add(tower);
    towers.push(new THREE.Vector3(x, y + 4.45, z));
  }
  const cablePath = (offset: THREE.Vector3) => {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < towers.length - 1; i++) {
      const a = towers[i].clone().add(offset);
      const b = towers[i + 1].clone().add(offset);
      for (let k = 0; k < 10; k++) {
        const t = k / 10;
        const p = a.clone().lerp(b, t);
        p.y -= Math.sin(t * Math.PI) * 0.45;
        pts.push(p);
      }
    }
    pts.push(towers[towers.length - 1].clone().add(offset));
    return pts;
  };
  const upCable = cablePath(liftSide);
  const downCable = cablePath(liftSide.clone().negate());
  for (const pts of [upCable, downCable]) {
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cableMat));
  }
  const upCurve = new THREE.CatmullRomCurve3(upCable);
  const downCurve = new THREE.CatmullRomCurve3([...downCable].reverse());
  const chairColors = [0xd13b3b, 0x2f7fd1, 0xf0b12a];
  const chairs: { group: THREE.Group; s: number }[] = [];
  for (let i = 0; i < 16; i++) {
    const g = new THREE.Group();
    const hanger = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6), towerMat);
    hanger.position.y = -0.45;
    const seat = new THREE.Mesh(
      new RoundedBoxGeometry(0.9, 0.12, 0.45, 2, 0.04),
      new THREE.MeshStandardMaterial({ color: chairColors[i % 3], roughness: 0.6 }),
    );
    seat.position.y = -0.92;
    const back = new THREE.Mesh(new RoundedBoxGeometry(0.9, 0.45, 0.08, 2, 0.03), seat.material);
    back.position.set(0, -0.72, 0.2);
    g.add(hanger, seat, back);
    if (i % 2 === 0) {
      const rider = buildSkier(chairColors[(i + 1) % 3]);
      rider.scale.setScalar(0.55);
      rider.position.y = -0.95;
      g.add(rider);
    }
    scene.add(g);
    chairs.push({ group: g, s: i / 16 });
  }

  // ---- Chimney smoke ----
  // Soft grey-white puffs that billow up, curl, drift with the wind, and fade.
  const smokeTex = glowTexture("rgba(214,210,218,0.95)", "rgba(214,210,218,0)");
  type Puff = {
    sprite: THREE.Sprite;
    origin: THREE.Vector3;
    age: number;
    life: number;
    scale: number;
    seed: number;
  };
  const puffs: Puff[] = [];
  const PUFFS_PER_CHIMNEY = 24;
  const PUFF_LIFE = 7;
  chimneys.forEach((origin, ci) => {
    const scale = ci === 0 ? 1 : 1.8;
    for (let i = 0; i < PUFFS_PER_CHIMNEY; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: smokeTex,
          color: 0xe4e0e6,
          transparent: true,
          depthWrite: false,
          opacity: 0,
        }),
      );
      sprite.material.rotation = rand() * Math.PI * 2;
      scene.add(sprite);
      puffs.push({
        sprite,
        origin,
        age: (i / PUFFS_PER_CHIMNEY) * PUFF_LIFE,
        life: PUFF_LIFE * (0.85 + rand() * 0.3),
        scale,
        seed: rand() * 10,
      });
    }
  });

  // ---- Falling snow ----
  const nearSnow = snowField(220, 0.22, { x: 8, y: 8, z0: -5, z1: 12 });
  const farSnow = snowField(700, 0.13, { x: 18, y: 12, z0: 6, z1: 40 });
  scene.add(nearSnow.points, farSnow.points);
  const fields = [nearSnow, farSnow];

  const tmp = new THREE.Vector3();
  let time = 0;

  return {
    update(dt) {
      time += dt;
      const wind = Math.sin(time * 0.3) * 0.25 + 0.1;

      for (const field of fields) {
        const { positions, speeds, area } = field;
        for (let i = 0; i < speeds.length; i++) {
          positions[i * 3 + 1] -= speeds[i] * dt;
          positions[i * 3] += (Math.sin(positions[i * 3 + 1] * 1.7 + i) * 0.15 + wind) * dt;
          if (positions[i * 3 + 1] < 0 || Math.abs(positions[i * 3]) > area.x + 1) {
            positions[i * 3 + 1] = area.y;
            positions[i * 3] = (Math.random() * 2 - 1) * area.x;
            positions[i * 3 + 2] = area.z0 + Math.random() * (area.z1 - area.z0);
          }
        }
        field.points.geometry.attributes.position.needsUpdate = true;
      }

      // Twinkle the string lights.
      mats.bulbs.forEach((m, i) => {
        m.emissiveIntensity = 1.3 + Math.sin(time * 2.2 + i * 1.7) * 0.7;
      });
      star.rotation.y = Math.sin(time * 0.6) * 0.35;

      for (const chair of chairs) {
        chair.s = (((chair.s + dt * 0.012) % 1) + 1) % 1;
        // First half rides up one cable, second half comes down the other.
        const onUp = chair.s < 0.5;
        const t = Math.min(1, Math.max(0, onUp ? chair.s * 2 : (chair.s - 0.5) * 2));
        (onUp ? upCurve : downCurve).getPointAt(t, tmp);
        chair.group.position.copy(tmp);
        chair.group.rotation.y = Math.atan2(liftDir.x, liftDir.z) + (onUp ? Math.PI : 0);
      }

      for (const p of puffs) {
        p.age += dt;
        if (p.age > p.life) p.age -= p.life;
        const k = p.age / p.life;
        // Rises fast at first then slows; the wind bends the column over as it climbs.
        const rise = (1 - Math.pow(1 - k, 1.6)) * 5.2 * p.scale;
        const lean = k * k * 3.6 * p.scale * (0.8 + wind * 0.8);
        const curl = Math.sin(time * 0.9 + p.seed + k * 5) * 0.35 * k * p.scale;
        p.sprite.position.set(
          p.origin.x + lean + curl,
          p.origin.y + rise,
          p.origin.z + Math.cos(time * 0.7 + p.seed) * 0.3 * k + k * 0.8,
        );
        p.sprite.scale.setScalar((0.45 + k * 2.8) * p.scale);
        p.sprite.material.rotation += dt * 0.25 * (p.seed > 5 ? 1 : -1);
        // Quick fade in at the chimney, long fade out up high.
        const fadeIn = Math.min(1, k * 8);
        p.sprite.material.opacity = fadeIn * Math.pow(1 - k, 1.3) * 0.75;
      }
    },
  };
}
