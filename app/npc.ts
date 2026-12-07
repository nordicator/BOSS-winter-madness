// Shared little bulldog NPC (cannon crews, the cheering crowd, the lodge regulars).
// Faces +Z. Origin on the ground between the feet. Arms hang from shoulder groups
// so they can be posed: rotation.z raises them sideways (left: negative, right:
// positive), rotation.x negative swings them forward.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { buildBulldogHead } from "./bulldog";

export type NpcDog = {
  root: THREE.Group; // place/rotate this
  body: THREE.Group; // bounce/lean this
  torso: THREE.Mesh;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  handL: THREE.Object3D; // attach props here
  handR: THREE.Object3D;
};

export const HEAD_Y = 1.12;

/** Bake a static group into one mesh per material (far fewer draw calls). */
export function mergeByMaterial(src: THREE.Object3D) {
  src.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(src.matrixWorld).invert();
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  src.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || Array.isArray(o.material)) return;
    const geo = o.geometry.clone();
    geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
    for (const key of Object.keys(geo.attributes)) {
      if (key !== "position" && key !== "normal" && key !== "uv") geo.deleteAttribute(key);
    }
    const list = buckets.get(o.material) ?? [];
    list.push(geo.index ? geo.toNonIndexed() : geo);
    buckets.set(o.material, list);
  });
  const out = new THREE.Group();
  for (const [mat, geos] of buckets) {
    const merged = mergeGeometries(geos);
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    out.add(mesh);
  }
  return out;
}

const sphere = new THREE.SphereGeometry(1, 20, 14);
const furMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.9 });
const bellyMat = new THREE.MeshStandardMaterial({ color: 0xb4b8bf, roughness: 0.9 });
const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a845, roughness: 0.3, metalness: 0.8 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xf7f9fc, roughness: 0.9 });

function blob(parent: THREE.Object3D, mat: THREE.Material, pos: [number, number, number], scale: [number, number, number]) {
  const m = new THREE.Mesh(sphere, mat);
  m.position.set(...pos);
  m.scale.set(...scale);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

export function buildNpcDog(opts: {
  coat: number;
  hat?: "beanie" | "earmuffs" | "none";
  hatColor?: number;
  scarf?: number | null;
  seated?: boolean;
}): NpcDog {
  const coat = new THREE.MeshStandardMaterial({ color: opts.coat, roughness: 0.7 });
  const hatMat = new THREE.MeshStandardMaterial({ color: opts.hatColor ?? opts.coat, roughness: 0.7 });
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  // Legs: standing stubs, or thighs forward when seated.
  const legs = new THREE.Group();
  for (const s of [-1, 1]) {
    if (opts.seated) {
      blob(legs, furMat, [s * 0.13, 0.2, 0.16], [0.12, 0.11, 0.2]);
      blob(legs, furMat, [s * 0.13, -0.05, 0.3], [0.1, 0.16, 0.1]);
      blob(legs, bellyMat, [s * 0.13, -0.2, 0.36], [0.1, 0.06, 0.14]);
    } else {
      blob(legs, furMat, [s * 0.13, 0.16, 0], [0.12, 0.17, 0.12]);
      blob(legs, bellyMat, [s * 0.13, 0.04, 0.06], [0.11, 0.06, 0.15]);
    }
  }
  body.add(mergeByMaterial(legs));

  const torso = blob(body, coat, [0, 0.55, 0], [0.33, 0.38, 0.29]);
  const front = new THREE.Group();
  blob(front, bellyMat, [0, 0.5, 0.17], [0.2, 0.25, 0.14]);
  for (const y of [0.42, 0.56, 0.7]) blob(front, brassMat, [0, y, 0.285], [0.028, 0.028, 0.02]);
  if (opts.scarf != null) {
    const scarfMat = new THREE.MeshStandardMaterial({ color: opts.scarf, roughness: 0.7 });
    const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.05, 8, 20), scarfMat);
    wrap.rotation.x = Math.PI / 2;
    wrap.position.y = 0.88;
    front.add(wrap);
    blob(front, scarfMat, [0.1, 0.7, 0.2], [0.05, 0.14, 0.03]);
  }
  body.add(mergeByMaterial(front));

  const makeArm = (side: number) => {
    const arm = new THREE.Group();
    arm.position.set(side * 0.3, 0.72, 0);
    const parts = new THREE.Group();
    blob(parts, coat, [0, -0.16, 0], [0.09, 0.2, 0.09]);
    blob(parts, furMat, [0, -0.36, 0.02], [0.08, 0.07, 0.08]);
    arm.add(mergeByMaterial(parts));
    const hand = new THREE.Object3D();
    hand.position.set(0, -0.38, 0.04);
    arm.add(hand);
    body.add(arm);
    return { arm, hand };
  };
  const L = makeArm(-1);
  const R = makeArm(1);
  L.arm.rotation.z = -0.25;
  R.arm.rotation.z = 0.25;

  const head = new THREE.Group();
  head.position.set(0, HEAD_Y, 0.02);
  const dogHead = buildBulldogHead({ scarf: false, detail: 20 });
  dogHead.scale.setScalar(0.34);
  const hatParts = new THREE.Group();
  hatParts.add(dogHead);
  if (opts.hat === "beanie") {
    const beanie = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), hatMat);
    beanie.scale.set(0.38, 0.3, 0.32);
    beanie.position.set(0, 0.14, -0.04);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(1, 0.16, 8, 24), hatMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.scale.set(0.37, 0.31, 0.37);
    cuff.position.set(0, 0.15, -0.04);
    hatParts.add(beanie, cuff);
    blob(hatParts, whiteMat, [0, 0.46, -0.06], [0.09, 0.09, 0.09]);
  } else if (opts.hat === "earmuffs") {
    const band = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.025, 8, 24, Math.PI), hatMat);
    band.position.set(0, 0.02, -0.04);
    hatParts.add(band);
    for (const s of [-1, 1]) blob(hatParts, hatMat, [s * 0.4, 0.02, -0.04], [0.07, 0.11, 0.11]);
  }
  head.add(mergeByMaterial(hatParts));
  body.add(head);

  return { root, body, torso, head, armL: L.arm, armR: R.arm, handL: L.hand, handR: R.hand };
}
