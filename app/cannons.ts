// Snow cannons, one per lane, each run by a little bulldog crew member.
// Cannons sit just behind the spawn line and face -Z (toward the player).
// windup(lane) plays the tell before a shot; fire(lane) plays recoil + powder puff.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { buildNpcDog } from "./npc";
import { heightAt, LANES } from "./winter";

export const MUZZLE_Z = 20; // snowballs start here
const ELEVATION = 0.19; // barrel tilt, radians
const BARREL_LEN = 1.45;
const PIVOT_Y = 0.78;
const PIVOT_Z = 0.25;

export type Cannons = {
  /** Start the tell and swivel to aim at world X `aimX` (where the shot lands at z=0). */
  windup(lane: number, aimX?: number): void;
  fire(lane: number): void;
  /** World X of the muzzle right now (shots start here). */
  muzzleX(lane: number): number;
  update(dt: number, playerX: number): void;
};

function puffTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, "rgba(255,255,255,0.95)");
  g.addColorStop(0.5, "rgba(250,252,255,0.55)");
  g.addColorStop(1, "rgba(250,252,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Smooth cast barrel: cascabel knob, reinforcing rings, swelled muzzle, hollow bore.
function barrelGeometry() {
  const p: [number, number][] = [
    [0, -0.24],
    [0.07, -0.23],
    [0.09, -0.19],
    [0.06, -0.14],
    [0.07, -0.1],
    [0.2, -0.06],
    [0.27, 0.02],
    [0.28, 0.2],
    [0.3, 0.22],
    [0.3, 0.29],
    [0.26, 0.31],
    [0.245, 0.92],
    [0.265, 0.94],
    [0.265, 0.99],
    [0.23, 1.01],
    [0.215, 1.28],
    [0.27, 1.36],
    [0.29, 1.42],
    [0.27, BARREL_LEN],
    [0.2, BARREL_LEN],
    [0.19, 1.2],
    [0, 1.2],
  ];
  const geo = new THREE.LatheGeometry(
    p.map(([r, y]) => new THREE.Vector2(r, y)),
    36,
  );
  geo.rotateX(-Math.PI / 2); // axis now points -Z
  return geo;
}

export function createCannons(scene: THREE.Scene): Cannons {
  const wood = new THREE.MeshStandardMaterial({ color: 0x6e4527, roughness: 0.75 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x4a2d18, roughness: 0.8 });
  const iron = new THREE.MeshStandardMaterial({ color: 0x2c2f36, roughness: 0.38, metalness: 0.65 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xd9a845, roughness: 0.3, metalness: 0.8 });
  const wheelPaint = new THREE.MeshStandardMaterial({ color: 0xb3262c, roughness: 0.5 });
  const bore = new THREE.MeshBasicMaterial({ color: 0x0b0b0d });
  const snow = new THREE.MeshStandardMaterial({ color: 0xf7f9fc, roughness: 0.9 });
  const knob = new THREE.MeshStandardMaterial({ color: 0xd8333a, roughness: 0.35 });

  const barrelGeo = barrelGeometry();
  const sphere = new THREE.SphereGeometry(1, 24, 18);
  const spokeGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.6, 6);
  const rimGeo = new THREE.TorusGeometry(0.33, 0.045, 10, 32);
  const tireGeo = new THREE.TorusGeometry(0.36, 0.025, 8, 32);
  const hubGeo = new THREE.CylinderGeometry(0.08, 0.08, 0.14, 16);
  const puffTex = puffTexture();

  const crewColors = [0x2f7d4f, 0xc23b3b, 0x2f67b3, 0xe0a321];

  type Crew = {
    root: THREE.Group;
    torso: THREE.Mesh;
    head: THREE.Group;
    arm: THREE.Group;
    hopY: number;
    hopVel: number;
  };
  type Cannon = {
    group: THREE.Group;
    carriage: THREE.Group;
    slide: THREE.Group; // barrel recoil slides along this
    pivot: THREE.Group;
    wheels: THREE.Group[];
    lever: THREE.Group;
    muzzle: THREE.Object3D;
    crew: Crew;
    recoil: number;
    recoilVel: number;
    wind: number;
    x: number;
    yaw: number; // current swivel
    aimYaw: number; // swivel we're turning toward
    hold: number; // seconds to keep aiming after a shot before relaxing
  };
  type Puff = { sprite: THREE.Sprite; vel: THREE.Vector3; age: number; life: number; size: number };
  const puffs: Puff[] = [];

  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, shadow = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = shadow;
    m.receiveShadow = true;
    return m;
  };
  const blob = (parent: THREE.Object3D, mat: THREE.Material, pos: [number, number, number], scale: [number, number, number]) => {
    const m = mesh(sphere, mat);
    m.position.set(...pos);
    m.scale.set(...scale);
    parent.add(m);
    return m;
  };

  const buildWheel = () => {
    const w = new THREE.Group();
    const rim = mesh(rimGeo, wheelPaint);
    const tire = mesh(tireGeo, iron);
    const hub = mesh(hubGeo, brass);
    hub.rotation.x = Math.PI / 2;
    w.add(rim, tire, hub);
    for (let i = 0; i < 8; i++) {
      const spoke = mesh(spokeGeo, wheelPaint);
      spoke.rotation.z = (i / 8) * Math.PI;
      w.add(spoke);
    }
    // wheel lies in the YZ plane, axle along X
    w.rotation.y = Math.PI / 2;
    const holder = new THREE.Group();
    holder.add(w);
    return holder;
  };

  const buildCrew = (color: number): Crew => {
    const dog = buildNpcDog({
      coat: color,
      hat: "beanie",
      scarf: color === 0xc23b3b ? 0xf7f9fc : 0xd8333a,
    });
    dog.armR.rotation.set(-0.7, 0, 0.45);
    return { root: dog.root, torso: dog.torso, head: dog.head, arm: dog.armR, hopY: 0, hopVel: 0 };
  };

  const cannons: Cannon[] = LANES.map((laneX, i) => {
    const group = new THREE.Group();
    const carriage = new THREE.Group();
    group.add(carriage);

    // Carriage: two cheeks, a transom between, and a trail dragging behind.
    for (const s of [-1, 1]) {
      const cheek = mesh(new RoundedBoxGeometry(0.12, 0.42, 1.05, 2, 0.04), wood);
      cheek.position.set(s * 0.29, 0.52, 0.18);
      cheek.rotation.x = -0.12;
      carriage.add(cheek);
      const band = mesh(new RoundedBoxGeometry(0.13, 0.06, 0.2, 1, 0.02), iron);
      band.position.set(s * 0.29, 0.72, 0.0);
      carriage.add(band);
    }
    const transom = mesh(new RoundedBoxGeometry(0.5, 0.16, 0.42, 2, 0.04), woodDark);
    transom.position.set(0, 0.38, 0.3);
    carriage.add(transom);
    const trail = mesh(new RoundedBoxGeometry(0.22, 0.12, 1.0, 2, 0.04), wood);
    trail.position.set(0, 0.2, 0.95);
    trail.rotation.x = 0.28;
    carriage.add(trail);
    const axle = mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.0, 10), iron);
    axle.rotation.z = Math.PI / 2;
    axle.position.set(0, 0.38, -0.12);
    carriage.add(axle);
    // Snow resting on the trail
    blob(carriage, snow, [0, 0.29, 1.05], [0.13, 0.05, 0.3]);

    const wheels = [-1, 1].map((s) => {
      const w = buildWheel();
      w.position.set(s * 0.46, 0.38, -0.12);
      carriage.add(w);
      return w;
    });

    // Barrel: pivots on its trunnions, slides back on recoil.
    const pivot = new THREE.Group();
    pivot.position.set(0, PIVOT_Y, PIVOT_Z);
    pivot.rotation.x = ELEVATION;
    carriage.add(pivot);
    const slide = new THREE.Group();
    pivot.add(slide);
    slide.add(mesh(barrelGeo, iron));
    // Brass rings at the reinforcing bands
    for (const [z, r] of [
      [-0.255, 0.305],
      [-0.965, 0.27],
      [-1.39, 0.295],
    ] as const) {
      const ring = mesh(new THREE.TorusGeometry(r, 0.025, 8, 32), brass, false);
      ring.position.z = z;
      slide.add(ring);
    }
    const boreDisc = new THREE.Mesh(new THREE.CircleGeometry(0.19, 24), bore);
    boreDisc.position.z = -1.21;
    boreDisc.rotation.y = Math.PI;
    slide.add(boreDisc);
    // Snow ridge along the top of the barrel
    const ridge = mesh(new THREE.CapsuleGeometry(0.09, 0.7, 6, 12), snow);
    ridge.rotation.x = Math.PI / 2;
    ridge.scale.set(1.3, 1, 0.55);
    ridge.position.set(0, 0.25, -0.55);
    slide.add(ridge);
    const muzzle = new THREE.Object3D();
    muzzle.position.z = -BARREL_LEN;
    slide.add(muzzle);

    // Firing lever on the crew's side
    const lever = new THREE.Group();
    lever.position.set(0.42, 0.35, 0.55);
    const stick = mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.6, 8), iron);
    stick.position.y = 0.3;
    const ball = mesh(new THREE.SphereGeometry(0.06, 14, 10), knob);
    ball.position.y = 0.62;
    lever.add(stick, ball);
    lever.rotation.x = -0.35;
    carriage.add(lever);

    // Crew member stands behind, facing the player.
    const crew = buildCrew(crewColors[i % crewColors.length]);
    crew.root.position.set(0.62, 0, 1.15);
    crew.root.rotation.y = Math.PI;
    group.add(crew.root);

    // Place so the muzzle sits exactly at the spawn line.
    const tipZ = PIVOT_Z - Math.cos(ELEVATION) * BARREL_LEN;
    const z = MUZZLE_Z - tipZ;
    group.position.set(laneX, heightAt(laneX, z), z);
    scene.add(group);

    // Snow drifted up against the wheels so they sit in the snow, not on it
    for (const s of [-1, 1]) {
      const drift = blob(scene, snow, [laneX + s * 0.46, group.position.y + 0.02, z - 0.12], [0.22, 0.1, 0.4]);
      drift.receiveShadow = true;
    }

    return {
      group,
      carriage,
      slide,
      pivot,
      wheels,
      lever,
      muzzle,
      crew,
      recoil: 0,
      recoilVel: 0,
      wind: 0,
      x: laneX,
      yaw: 0,
      aimYaw: 0,
      hold: 0,
    };
  });

  const tmp = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  let time = 0;

  const emitPuffs = (c: Cannon) => {
    c.muzzle.getWorldPosition(tmp);
    fwd.set(0, Math.sin(ELEVATION), -Math.cos(ELEVATION));
    for (let i = 0; i < 9; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: puffTex, transparent: true, depthWrite: false, opacity: 0.9 }),
      );
      sprite.position.copy(tmp);
      scene.add(sprite);
      const vel = fwd
        .clone()
        .multiplyScalar(1.5 + Math.random() * 2.5)
        .add(new THREE.Vector3((Math.random() - 0.5) * 1.6, Math.random() * 1.2, (Math.random() - 0.5) * 0.8));
      puffs.push({ sprite, vel, age: 0, life: 0.6 + Math.random() * 0.5, size: 0.35 + Math.random() * 0.35 });
    }
  };

  // Distance from the carriage origin to the muzzle tip along the barrel (flat).
  const tipReach = Math.cos(ELEVATION) * BARREL_LEN - PIVOT_Z;
  const reachZ = MUZZLE_Z + tipReach; // carriage origin z

  return {
    windup(lane, aimX) {
      const c = cannons[lane];
      if (!c) return;
      c.wind = 1;
      // Swivel so the barrel points at (aimX, z=0). Facing -Z, turning toward +X is negative yaw.
      c.aimYaw = aimX === undefined ? 0 : -Math.atan2(aimX - c.x, reachZ);
      c.hold = 0.9;
    },
    muzzleX(lane) {
      const c = cannons[lane];
      return c ? c.x - tipReach * Math.sin(c.yaw) : 0;
    },
    fire(lane) {
      const c = cannons[lane];
      if (!c) return;
      c.yaw = c.aimYaw; // make sure the shot leaves exactly where the barrel points
      c.carriage.rotation.y = c.yaw;
      c.wind = 0;
      c.recoilVel += 7;
      c.crew.hopVel = 2.6;
      emitPuffs(c);
    },
    update(dt, playerX) {
      time += dt;
      for (let i = 0; i < cannons.length; i++) {
        const c = cannons[i];

        // Swivel toward the aim; relax back to straight a bit after shooting.
        c.hold = Math.max(0, c.hold - dt);
        if (c.hold === 0 && c.wind === 0) c.aimYaw = 0;
        c.yaw += (c.aimYaw - c.yaw) * Math.min(1, dt * 10);
        c.carriage.rotation.y = c.yaw;

        // Recoil: barrel kicks back, carriage rolls a touch, both spring home.
        c.recoilVel += (-c.recoil * 160 - c.recoilVel * 14) * dt;
        c.recoil += c.recoilVel * dt;
        c.slide.position.z = Math.max(0, c.recoil) * 0.45;
        c.carriage.position.z = Math.max(0, c.recoil) * 0.12;
        c.pivot.rotation.x = ELEVATION + Math.max(0, c.recoil) * 0.25;
        for (const w of c.wheels) w.rotation.x = -c.carriage.position.z / 0.38;

        // Wind-up tell: the barrel trembles and the lever gets pulled back.
        c.wind = Math.max(0, c.wind - dt * 2.5);
        const shake = c.wind > 0 ? 1 - c.wind * 0.3 : 0;
        c.slide.position.x = c.wind > 0 ? Math.sin(time * 70 + i) * 0.025 * shake : 0;
        c.lever.rotation.x = -0.35 + (c.wind > 0 ? 0.7 : 0) - Math.max(0, c.recoil) * 0.6;

        // Crew: breathe, hop on each shot, keep an eye on the player.
        const crew = c.crew;
        crew.hopVel -= 14 * dt;
        crew.hopY = Math.max(0, crew.hopY + crew.hopVel * dt);
        if (crew.hopY === 0 && crew.hopVel < 0) crew.hopVel = 0;
        const crouch = c.wind > 0 ? 0.08 : 0;
        crew.root.position.y = crew.hopY;
        crew.torso.scale.y = 0.38 * (1 + Math.sin(time * 2.2 + i * 1.3) * 0.025 - crouch);
        const opX = c.x + 0.62;
        const look = -Math.atan2(playerX - opX, 21.5);
        crew.head.rotation.y += (look - crew.head.rotation.y) * Math.min(1, dt * 4);
        crew.head.rotation.x = (c.wind > 0 ? 0.18 : 0) + Math.sin(time * 2.2 + i) * 0.03 - crew.hopVel * 0.03;
        crew.head.position.y = 1.12 - crouch * 0.6;
        crew.arm.rotation.x = -0.7 + (c.wind > 0 ? 0.5 : 0);
      }

      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.age += dt;
        if (p.age >= p.life) {
          scene.remove(p.sprite);
          p.sprite.material.dispose();
          puffs.splice(i, 1);
          continue;
        }
        const k = p.age / p.life;
        p.vel.multiplyScalar(1 - dt * 2.5);
        p.vel.y += dt * 0.6;
        p.sprite.position.addScaledVector(p.vel, dt);
        p.sprite.scale.setScalar(p.size * (1 + k * 2.2));
        p.sprite.material.opacity = 0.9 * (1 - k) * (1 - k);
      }
    },
  };
}
