// Open snowy clearing: rolling drifts, scattered pines, far mountains, falling snow.
// The bulldog stands at z=0 facing +Z. Snowballs travel from +Z toward it.
// LANES are invisible now: they only guide where snowballs get thrown.

import * as THREE from "three";

export const LANES = [-2.55, -0.85, 0.85, 2.55];

export type Winter = {
  update(dt: number): void;
};

// Small seeded RNG so the scenery is the same every load.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Terrain height: nearly flat where you play, drifting into hills at the sides.
function heightAt(x: number, z: number) {
  const ripple =
    Math.sin(x * 0.9 + z * 0.35) * 0.035 + Math.sin(x * 0.37 - z * 0.61 + 1.3) * 0.045;
  const hills =
    Math.sin(x * 0.21 + 0.4) * Math.cos(z * 0.17 - 0.8) * 1.1 +
    Math.sin(x * 0.47 + z * 0.29 + 2.1) * 0.45 +
    Math.abs(x) * 0.09;
  const side = smoothstep(3.6, 9, Math.abs(x));
  return ripple + Math.max(0, hills) * side;
}

function skyDome() {
  const c = document.createElement("canvas");
  c.width = 8;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  g.addColorStop(0, "#6f8fae");
  g.addColorStop(0.3, "#a9c0d4");
  g.addColorStop(0.47, "#dfe6ec");
  g.addColorStop(0.52, "#efe6dc");
  g.addColorStop(1, "#e6ecf1");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 512);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.Mesh(
    new THREE.SphereGeometry(90, 28, 20),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, depthWrite: false, fog: false }),
  );
}

function flakeTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.4, "rgba(255,255,255,0.8)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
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

function buildGround() {
  const geo = new THREE.PlaneGeometry(90, 110, 150, 180);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 30);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const high = new THREE.Color(0xf7f9fb);
  const low = new THREE.Color(0xc9d6e2);
  const tmp = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = heightAt(x, z);
    pos.setY(i, y);
    // Hollows read slightly blue, crests stay bright: cheap fake ambient occlusion.
    const shade = 0.55 + Math.max(-0.5, Math.min(0.45, y * 0.35 + Math.sin(x * 1.3 + z * 0.8) * 0.04));
    tmp.copy(low).lerp(high, shade);
    colors[i * 3] = tmp.r;
    colors[i * 3 + 1] = tmp.g;
    colors[i * 3 + 2] = tmp.b;
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0 }),
  );
  mesh.receiveShadow = true;
  return mesh;
}

export function buildWinter(scene: THREE.Scene): Winter {
  const rand = rng(7);
  scene.add(skyDome());
  scene.fog = new THREE.Fog(0xe2e9ef, 12, 52);
  scene.add(buildGround());

  // Pines: stacked tiers, each with a snow lip on top.
  const needleMats = [0x2e4a3c, 0x26402f, 0x35513f].map(
    (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.95, flatShading: true }),
  );
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xf5f8fb, roughness: 1, flatShading: true });
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3a30, roughness: 1 });
  const tierGeo = new THREE.ConeGeometry(1, 1, 7);
  const trunkGeo = new THREE.CylinderGeometry(0.08, 0.12, 1, 6);

  const addPine = (x: number, z: number, h: number) => {
    const tree = new THREE.Group();
    const y0 = heightAt(x, z);
    const trunk = new THREE.Mesh(trunkGeo, trunkMat);
    trunk.scale.set(h * 0.6, h * 0.35, h * 0.6);
    trunk.position.y = h * 0.15;
    tree.add(trunk);
    const tiers = 3 + Math.floor(rand() * 2);
    const mat = needleMats[Math.floor(rand() * needleMats.length)];
    for (let t = 0; t < tiers; t++) {
      const k = 1 - t / (tiers + 0.6);
      const r = h * 0.42 * k;
      const th = h * 0.42;
      const y = h * 0.28 + t * h * 0.2 + th / 2;
      const tier = new THREE.Mesh(tierGeo, mat);
      tier.scale.set(r, th, r);
      tier.position.y = y;
      tier.rotation.y = rand() * Math.PI;
      tier.castShadow = true;
      const cap = new THREE.Mesh(tierGeo, snowMat);
      cap.scale.set(r * 0.72, th * 0.5, r * 0.72);
      cap.position.y = y + th * 0.26;
      cap.rotation.y = tier.rotation.y + 0.4;
      tree.add(tier, cap);
    }
    tree.position.set(x, y0 - 0.05, z);
    tree.rotation.z = (rand() - 0.5) * 0.06;
    scene.add(tree);
  };

  // Scattered pines along both sides, thicker the further out you go.
  for (let i = 0; i < 70; i++) {
    const side = rand() < 0.5 ? -1 : 1;
    const x = side * (4.6 + Math.pow(rand(), 0.7) * 22);
    const z = -6 + rand() * 52;
    addPine(x, z, 1.8 + rand() * 2.6);
  }
  // Treeline behind where the snowballs come from.
  for (let i = 0; i < 46; i++) {
    const x = -32 + rand() * 64;
    const z = 27 + rand() * 18;
    addPine(x, z, 2.4 + rand() * 3.2);
  }

  // Soft drifts and the odd rock poking through.
  const moundGeo = new THREE.SphereGeometry(1, 14, 10);
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x5d636b, roughness: 1, flatShading: true });
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  for (let i = 0; i < 26; i++) {
    const side = rand() < 0.5 ? -1 : 1;
    const x = side * (3.8 + rand() * 14);
    const z = -3 + rand() * 30;
    const s = 0.5 + rand() * 1.3;
    const mound = new THREE.Mesh(moundGeo, snowMat);
    mound.scale.set(s * 1.6, s * 0.35, s);
    mound.position.set(x, heightAt(x, z) - s * 0.05, z);
    mound.rotation.y = rand() * Math.PI;
    mound.receiveShadow = true;
    scene.add(mound);
    if (rand() < 0.35) {
      const rock = new THREE.Mesh(rockGeo, rockMat);
      const rs = 0.18 + rand() * 0.3;
      rock.scale.set(rs * 1.3, rs * 0.8, rs);
      rock.position.set(x + (rand() - 0.5) * s, heightAt(x, z) + rs * 0.25, z + (rand() - 0.5) * s * 0.6);
      rock.rotation.set(rand(), rand(), rand());
      rock.castShadow = true;
      scene.add(rock);
    }
  }

  // Far mountains, washed out by distance.
  const mountainMat = new THREE.MeshBasicMaterial({ color: 0xb9c8d6, fog: false });
  const peakMat = new THREE.MeshBasicMaterial({ color: 0xe9eff4, fog: false });
  const mountainGeo = new THREE.ConeGeometry(1, 1, 6);
  for (let i = 0; i < 9; i++) {
    const x = -70 + i * 17 + (rand() - 0.5) * 10;
    const h = 12 + rand() * 14;
    const w = 14 + rand() * 10;
    const z = 78 + rand() * 6;
    const m = new THREE.Mesh(mountainGeo, mountainMat);
    m.scale.set(w, h, w * 0.5);
    m.position.set(x, h / 2 - 3, z);
    m.rotation.y = rand();
    const peak = new THREE.Mesh(mountainGeo, peakMat);
    peak.scale.set(w * 0.36, h * 0.36, w * 0.18);
    peak.position.set(x, h - 3 - h * 0.18 + 0.05, z - 0.4);
    peak.rotation.y = m.rotation.y;
    scene.add(m, peak);
  }

  const near = snowField(220, 0.22, { x: 7, y: 7, z0: -5, z1: 10 });
  const far = snowField(600, 0.12, { x: 14, y: 10, z0: 4, z1: 34 });
  scene.add(near.points, far.points);

  const fields = [near, far];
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
    },
  };
}
