// A little red biplane with a bulldog pilot. It crosses the sky over the spawn
// line carrying the rainbow ball under its belly, dips low, and drops it.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { buildBulldogHead } from "./bulldog";

const FLY_Z = 20;
// Camera looks +Z, so +X is screen-left. The normal plane flies left→right on screen;
// the evil one comes the other way.
const EDGE_IN = 36;
const EDGE_OUT = 40;
const SPEED = 12;
const CRUISE_Y = 7.6;
const DIP = 1.8; // how far it dips toward the drop point

export type Plane = {
  /** Fly across and drop `held` when it is over dropX. Returns false if already flying. */
  launch(opts: { dropX: number; held: THREE.Object3D; onDrop: (at: THREE.Vector3) => void }): boolean;
  cancel(): void;
  update(dt: number): void;
  /** Make the plane visible (or not) so its shaders can be precompiled. */
  setWarm(on: boolean): void;
  /** True while it's in the air. */
  busy(): boolean;
};

type Livery = {
  body: number; // fuselage, wing tips, fin
  wing: number;
  metal: number;
  prop: number;
  leather: number;
  goggles: number;
  scarf: number;
};
const HERO: Livery = {
  body: 0xcf3a30,
  wing: 0xf4e7cc,
  metal: 0xc9ccd2,
  prop: 0x7a4a26,
  leather: 0x6b3f22,
  goggles: 0xffb347,
  scarf: 0xf5f0e6,
};
const VILLAIN: Livery = {
  body: 0x1c1424,
  wing: 0x3a2a4a,
  metal: 0x5a5560,
  prop: 0x1a1a1e,
  leather: 0x111014,
  goggles: 0xff2a2a,
  scarf: 0x8a1020,
};

function buildBiplane(l: Livery) {
  const red = new THREE.MeshPhysicalMaterial({ color: l.body, roughness: 0.35, clearcoat: 0.8, clearcoatRoughness: 0.2 });
  const cream = new THREE.MeshStandardMaterial({ color: l.wing, roughness: 0.55 });
  const metal = new THREE.MeshStandardMaterial({ color: l.metal, roughness: 0.25, metalness: 0.85 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x23252b, roughness: 0.6 });
  const wood = new THREE.MeshStandardMaterial({ color: l.prop, roughness: 0.5 });
  const leather = new THREE.MeshStandardMaterial({ color: l.leather, roughness: 0.7 });
  // Plain transparent glass: real transmission adds a whole extra render pass.
  const glass = new THREE.MeshStandardMaterial({
    color: 0xddeeff,
    roughness: 0.05,
    metalness: 0.1,
    transparent: true,
    opacity: 0.4,
  });
  const amber = new THREE.MeshPhysicalMaterial({
    color: l.goggles,
    emissive: l === VILLAIN ? l.goggles : 0x000000,
    emissiveIntensity: l === VILLAIN ? 0.8 : 0,
    roughness: 0.1,
    clearcoat: 1,
    transparent: true,
    opacity: 0.85,
  });
  const scarfMat = new THREE.MeshStandardMaterial({ color: l.scarf, roughness: 0.7 });

  const m = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = true;
    return mesh;
  };

  const plane = new THREE.Group(); // nose points +Z

  // Fuselage: a smooth lathe from tail to firewall.
  const profile: [number, number][] = [
    [0, -2.35],
    [0.1, -2.3],
    [0.2, -1.9],
    [0.33, -1.2],
    [0.45, -0.4],
    [0.52, 0.3],
    [0.54, 0.85],
    [0.53, 1.05],
    [0, 1.05],
  ];
  const fuselageGeo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 40);
  fuselageGeo.rotateX(Math.PI / 2);
  plane.add(m(fuselageGeo, red));

  // Cream cheat-line stripe along the side
  const stripe = m(new THREE.TorusGeometry(0.5, 0.035, 8, 40), cream);
  stripe.position.z = 0.55;
  plane.add(stripe);

  // Engine cowling, spinner, propeller (+ a faint blur disc).
  const cowl = m(new THREE.CylinderGeometry(0.5, 0.54, 0.42, 36, 1, true), metal);
  cowl.rotation.x = Math.PI / 2;
  cowl.position.z = 1.24;
  plane.add(cowl);
  const cowlFace = m(new THREE.CircleGeometry(0.5, 36), dark);
  cowlFace.position.z = 1.44;
  plane.add(cowlFace);
  const prop = new THREE.Group();
  prop.position.z = 1.55;
  const spinner = m(new THREE.SphereGeometry(0.17, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), red);
  spinner.rotation.x = Math.PI / 2;
  spinner.scale.set(1, 1.6, 1);
  prop.add(spinner);
  for (const s of [-1, 1]) {
    const blade = m(new RoundedBoxGeometry(0.15, 0.82, 0.04, 2, 0.02), wood);
    blade.position.y = s * 0.45;
    blade.rotation.y = s * 0.35;
    const tip = m(new RoundedBoxGeometry(0.155, 0.12, 0.045, 2, 0.02), cream);
    tip.position.y = s * 0.8;
    tip.rotation.y = blade.rotation.y;
    prop.add(blade, tip);
  }
  const blur = new THREE.Mesh(
    new THREE.CircleGeometry(0.88, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }),
  );
  prop.add(blur);
  plane.add(prop);

  // Biplane wings with red tips and struts.
  for (const [y, z] of [
    [-0.3, 0.35],
    [0.88, 0.5],
  ] as const) {
    const wing = m(new RoundedBoxGeometry(5.6, 0.11, 0.95, 3, 0.05), cream);
    wing.position.set(0, y, z);
    plane.add(wing);
    for (const s of [-1, 1]) {
      const tipPaint = m(new RoundedBoxGeometry(0.5, 0.115, 0.955, 3, 0.05), red);
      tipPaint.position.set(s * 2.58, y, z);
      plane.add(tipPaint);
      // roundel
      const roundel = new THREE.Mesh(new THREE.CircleGeometry(0.26, 28), red);
      roundel.rotation.x = -Math.PI / 2;
      roundel.position.set(s * 1.7, y + 0.058, z);
      plane.add(roundel);
      const dot = new THREE.Mesh(new THREE.CircleGeometry(0.11, 24), cream);
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(s * 1.7, y + 0.06, z);
      plane.add(dot);
    }
  }
  const strutGeo = new THREE.CylinderGeometry(0.03, 0.03, 1.18, 8);
  for (const s of [-1, 1]) {
    for (const z of [0.08, 0.72]) {
      const strut = m(strutGeo, wood);
      strut.position.set(s * 1.95, 0.29, z + 0.07);
      strut.rotation.x = 0.12;
      plane.add(strut);
    }
    const cabane = m(new THREE.CylinderGeometry(0.025, 0.025, 0.5, 8), dark);
    cabane.position.set(s * 0.32, 0.62, 0.5);
    cabane.rotation.z = s * 0.35;
    plane.add(cabane);
  }

  // Tail: stabilizer and a rounded fin.
  const stab = m(new RoundedBoxGeometry(1.9, 0.07, 0.55, 2, 0.03), cream);
  stab.position.set(0, 0.05, -2.0);
  plane.add(stab);
  const fin = new THREE.Shape();
  fin.moveTo(0, 0);
  fin.lineTo(0.75, 0);
  fin.quadraticCurveTo(0.7, 0.75, 0.2, 0.85);
  fin.quadraticCurveTo(0.05, 0.6, 0, 0);
  const finGeo = new THREE.ExtrudeGeometry(fin, { depth: 0.06, bevelEnabled: true, bevelSize: 0.02, bevelThickness: 0.02, bevelSegments: 2 });
  finGeo.translate(0, 0, -0.03);
  const finMesh = m(finGeo, red);
  finMesh.rotation.y = -Math.PI / 2;
  finMesh.position.set(0, 0.08, -2.3);
  plane.add(finMesh);

  // Landing gear
  for (const s of [-1, 1]) {
    const leg = m(new THREE.CylinderGeometry(0.03, 0.03, 0.62, 8), dark);
    leg.position.set(s * 0.42, -0.62, 0.62);
    leg.rotation.z = s * 0.3;
    const wheel = m(new THREE.TorusGeometry(0.16, 0.07, 12, 24), dark);
    wheel.rotation.y = Math.PI / 2;
    wheel.position.set(s * 0.55, -0.92, 0.62);
    const hub = m(new THREE.CylinderGeometry(0.07, 0.07, 0.08, 14), metal);
    hub.rotation.z = Math.PI / 2;
    hub.position.copy(wheel.position);
    plane.add(leg, wheel, hub);
  }

  // Cockpit: leather rim and a little windscreen.
  const rim = m(new THREE.TorusGeometry(0.3, 0.06, 10, 28), leather);
  rim.rotation.x = Math.PI / 2;
  rim.scale.set(1, 1.3, 1);
  rim.position.set(0, 0.5, -0.45);
  plane.add(rim);
  const screen = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.26, 20, 1, true, -0.8, 1.6), glass);
  screen.position.set(0, 0.63, -0.1);
  plane.add(screen);

  // Pilot: bulldog in a leather cap with goggles pushed up.
  const pilot = new THREE.Group();
  pilot.position.set(0, 0.78, -0.48);
  const head = buildBulldogHead({ scarf: false, detail: 24 });
  head.scale.setScalar(0.3);
  pilot.add(head);
  const cap = m(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), leather);
  cap.scale.set(0.34, 0.27, 0.3);
  cap.position.set(0, 0.1, -0.03);
  pilot.add(cap);
  for (const s of [-1, 1]) {
    const flap = m(new RoundedBoxGeometry(0.08, 0.2, 0.14, 2, 0.03), leather);
    flap.position.set(s * 0.33, 0.0, 0);
    pilot.add(flap);
    const lens = m(new THREE.TorusGeometry(0.07, 0.022, 8, 18), metal);
    lens.position.set(s * 0.1, 0.2, 0.22);
    lens.rotation.x = -0.5;
    const pane = new THREE.Mesh(new THREE.CircleGeometry(0.065, 18), amber);
    pane.position.copy(lens.position);
    pane.rotation.x = -0.5;
    pilot.add(lens, pane);
  }
  plane.add(pilot);

  // Scarf streaming back from the pilot's neck.
  const scarf: THREE.Mesh[] = [];
  const segGeo = new RoundedBoxGeometry(0.12, 0.03, 0.22, 2, 0.012);
  for (let i = 0; i < 7; i++) {
    const seg = m(segGeo, scarfMat);
    plane.add(seg);
    scarf.push(seg);
  }

  // Hook under the belly where the rainbow ball hangs.
  const hook = new THREE.Group();
  hook.position.set(0, -0.95, 0.15);
  const hanger = m(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 6), dark);
  hanger.position.y = 0.3;
  hook.add(hanger);
  plane.add(hook);

  plane.scale.setScalar(0.85);
  return { plane, prop, pilot, scarf, hook };
}

export function createPlane(scene: THREE.Scene, opts: { evil?: boolean } = {}): Plane {
  const evil = !!opts.evil;
  // dir = -1: flies toward -X (screen left→right). Evil flies the other way.
  const dir = evil ? 1 : -1;
  const START_X = evil ? -EDGE_IN : EDGE_IN;
  const END_X = evil ? EDGE_OUT : -EDGE_OUT;
  const { plane, prop, pilot, scarf, hook } = buildBiplane(evil ? VILLAIN : HERO);
  const root = new THREE.Group();
  root.rotation.order = "YXZ";
  root.add(plane);
  root.visible = false;
  scene.add(root);

  let flying = false;
  let x = START_X;
  let dropX = 0;
  let held: THREE.Object3D | null = null;
  let onDrop: ((at: THREE.Vector3) => void) | null = null;
  let time = 0;
  let lastY = CRUISE_Y;
  const tmp = new THREE.Vector3();

  const heightFor = (px: number) => CRUISE_Y - DIP * Math.exp(-(((px - dropX) / 9) ** 2));

  const release = (call: boolean) => {
    if (!held) return;
    held.getWorldPosition(tmp);
    hook.remove(held);
    const cb = onDrop;
    held = null;
    onDrop = null;
    if (call && cb) cb(tmp.clone());
  };

  return {
    launch(opts) {
      if (flying) return false;
      flying = true;
      x = START_X;
      dropX = opts.dropX;
      held = opts.held;
      onDrop = opts.onDrop;
      held.position.set(0, -0.05, 0);
      hook.add(held);
      root.visible = true;
      lastY = heightFor(x);
      return true;
    },
    busy() {
      return flying;
    },
    setWarm(on) {
      if (!flying) root.visible = on;
    },
    cancel() {
      release(false);
      flying = false;
      root.visible = false;
    },
    update(dt) {
      time += dt;
      if (!flying) return;
      x += dir * SPEED * dt;
      const y = heightFor(x) + Math.sin(time * 2.3) * 0.12;
      root.position.set(x, y, FLY_Z);
      // Nose points -X (direction of travel); pitch follows the climb/dive.
      const climb = (y - lastY) / Math.max(1e-4, SPEED * dt);
      lastY = y;
      root.rotation.set(-Math.atan(climb) * 0.9, (dir * Math.PI) / 2, Math.sin(time * 1.7) * 0.08);

      prop.rotation.z += dt * 45;
      pilot.rotation.y = Math.sin(time * 1.3) * 0.25;
      pilot.rotation.x = Math.sin(time * 3.1) * 0.05;
      // Scarf trails behind the pilot, waving.
      scarf.forEach((seg, i) => {
        const k = i + 1;
        seg.position.set(
          0.12 + Math.sin(time * 9 - k * 0.9) * 0.04 * k,
          0.62 + Math.sin(time * 11 - k * 0.8) * 0.03 * k,
          -0.62 - k * 0.2,
        );
        seg.rotation.set(Math.sin(time * 11 - k) * 0.3, 0, Math.sin(time * 9 - k) * 0.4);
      });
      if (held) held.rotation.y += dt * 3;

      if (held) {
        held.getWorldPosition(tmp);
        if (dir < 0 ? tmp.x <= dropX : tmp.x >= dropX) release(true);
      }
      if (dir < 0 ? x < END_X : x > END_X) {
        flying = false;
        root.visible = false;
        release(false);
      }
    },
  };
}
