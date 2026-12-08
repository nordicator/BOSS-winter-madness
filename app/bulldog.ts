// Bulldog head, built so the front view reads as one: wide skull, rose ears,
// short muzzle, hanging jowls. Faces +Z. Yaws with the AirPods pose.

import * as THREE from "three";
import { buildWinter, type Winter } from "./winter";

export type Bulldog = {
  /** radians; mirror-view mapping is done by the caller */
  setPose(yaw: number, pitch: number, roll: number): void;
  /** slide the whole head in the view plane */
  setPosition(x: number, y: number): void;
  setVisible(visible: boolean): void;
  /** raise the camera (world units) so a jumping dog stays in frame */
  setCameraLift(lift: number): void;
  /** knock the head back; side is -1..1 for which way it gets shoved */
  impact(strength: number, side: number): void;
  /**
   * Head hitbox in world space, for snowball hits: an ellipse in the face plane
   * (z) centered at (x, y) with half-width halfW (cheeks included) and half-height halfH.
   */
  hit: { x: number; y: number; z: number; radius: number; halfW: number; halfH: number };
  scene: THREE.Scene;
  tickWorld(dt: number): void;
  /** Compile shaders for everything currently visible, so first use doesn't hitch. */
  warmup(): void;
  render(): void;
  dispose(): void;
};

const DOG_SCALE = 0.64;
// Head extents in head-local units (before DOG_SCALE): skull + cheeks are ~±1.2 wide,
// jowls to brow ~±1.0 tall, centered a touch above the origin.
const HEAD_HALF_W = 1.18;
const HEAD_HALF_H = 0.98;
const HEAD_CENTER_Y = 0.08;
const FACE_Z = 0.85;
const BASE_Y = 1.2;

type V3 = [number, number, number];

export function createBulldog(canvas: HTMLCanvasElement): Bulldog {
  // On Retina screens MSAA on top of 2x resolution is mostly wasted work.
  const dpr = window.devicePixelRatio || 1;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: dpr < 1.5,
    powerPreference: "high-performance",
  });
  // Start a bit under full Retina; the frame-time check in render() drops it further
  // on slower Macs.
  const MAX_RATIO = Math.min(dpr, 1.5);
  const MIN_RATIO = 0.75;
  let ratio = MAX_RATIO;
  renderer.setPixelRatio(ratio);
  renderer.setClearColor(0xe9d9dc, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // PCFSoft costs a lot more per pixel

  const scene = new THREE.Scene();
  const winter: Winter = buildWinter(scene);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 700);
  // Behind the head, looking down the four lanes.
  camera.position.set(0, 2.65, -4.7);
  camera.lookAt(0, 1.15, 10);

  scene.add(new THREE.AmbientLight(0xfff6ee, 0.55));
  scene.add(new THREE.HemisphereLight(0xc4d4ee, 0xf4e6e0, 0.8));
  const key = new THREE.DirectionalLight(0xffe6cc, 1.6);
  key.position.set(-3, 9, -2);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.near = 0.5;
  key.shadow.camera.far = 45;
  key.shadow.camera.left = -14;
  key.shadow.camera.right = 14;
  key.shadow.camera.top = 14;
  key.shadow.camera.bottom = -14;
  key.shadow.bias = -0.0008;
  key.shadow.normalBias = 0.04;
  scene.add(key);
  const fill = new THREE.DirectionalLight(0xd7e7ff, 0.55);
  fill.position.set(4, 3, 10);
  scene.add(fill);

  const body = new THREE.Group();
  body.scale.setScalar(DOG_SCALE);
  body.position.y = BASE_Y;
  scene.add(body);

  const neck: V3 = [0, -0.9, 0];
  const pivot = new THREE.Group();
  pivot.position.set(...neck);
  pivot.rotation.order = "YXZ";
  body.add(pivot);

  const head = buildBulldogHead();
  head.position.set(-neck[0], -neck[1], -neck[2]);
  pivot.add(head);


  let lastFrame = performance.now();
  let frameSum = 0;
  let frameCount = 0;

  const resize = () => {
    const parent = canvas.parentElement;
    if (!parent) return;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / Math.max(h, 1);
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  if (canvas.parentElement) ro.observe(canvas.parentElement);

  const hit = {
    x: 0,
    y: BASE_Y + HEAD_CENTER_Y * DOG_SCALE,
    z: FACE_Z * DOG_SCALE,
    radius: HEAD_HALF_W * DOG_SCALE,
    halfW: HEAD_HALF_W * DOG_SCALE,
    halfH: HEAD_HALF_H * DOG_SCALE,
  };

  // Knockback spring: a hit snaps the head back and it wobbles home.
  const base = { yaw: 0, pitch: 0, roll: 0 };
  let kick = 0;
  let kickVel = 0;
  let kickSide = 0;
  let bodyX = 0;
  let bodyY = 0;
  const applyPose = () => {
    pivot.rotation.set(base.pitch - kick * 0.55, base.yaw + kick * kickSide * 0.25, base.roll + kick * kickSide * 0.35);
    body.position.set(bodyX, BASE_Y + bodyY + kick * 0.05, -kick * 0.35);
  };

  return {
    hit,
    scene,
    setPose(yaw, pitch, roll) {
      base.yaw = yaw;
      base.pitch = pitch;
      base.roll = roll;
      applyPose();
    },
    setPosition(x, y) {
      bodyX = x;
      bodyY = y;
      applyPose();
      hit.x = x;
      hit.y = BASE_Y + y + HEAD_CENTER_Y * DOG_SCALE;
      hit.z = FACE_Z * DOG_SCALE;
    },
    setVisible(visible) {
      body.visible = visible;
    },
    setCameraLift(lift) {
      camera.position.y = 2.65 + lift;
      camera.lookAt(0, 1.15 + lift * 0.8, 10);
    },
    impact(strength, side) {
      kickVel += strength * 9;
      kickSide = side;
    },
    tickWorld(dt) {
      winter.update(dt);
      // Underdamped so it bounces a little after the hit.
      const steps = 2;
      const h = dt / steps;
      for (let i = 0; i < steps; i++) {
        kickVel += (-kick * 140 - kickVel * 9) * h;
        kick += kickVel * h;
      }
      applyPose();
    },
    render() {
      renderer.render(scene, camera);
      // Adaptive resolution: average frame time over ~1s; if we're under ~50fps,
      // render fewer pixels. Only ever steps down, so it can't flicker back and forth.
      const now = performance.now();
      const dt = now - lastFrame;
      lastFrame = now;
      if (dt > 0 && dt < 100) {
        // (Skip long gaps: tab switches, pauses.)
        frameSum += dt;
        frameCount++;
      }
      if (frameCount >= 60) {
        const avg = frameSum / frameCount;
        frameSum = 0;
        frameCount = 0;
        if (avg > 20 && ratio > MIN_RATIO) {
          ratio = Math.max(MIN_RATIO, ratio - 0.25);
          renderer.setPixelRatio(ratio);
        }
      }
    },
    warmup() {
      renderer.compile(scene, camera);
    },
    dispose() {
      ro.disconnect();
      const geos = new Set<THREE.BufferGeometry>();
      const mats = new Set<THREE.Material>();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          geos.add(obj.geometry);
          const material = obj.material;
          const list = Array.isArray(material) ? material : [material];
          list.forEach((m) => mats.add(m));
        }
      });
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => {
        const mapped = m as THREE.MeshStandardMaterial;
        mapped.map?.dispose();
        m.dispose();
      });
      renderer.dispose();
    },
  };
}

/**
 * The bulldog head on its own: faces +Z, origin at the skull's center, neck at y≈-1.
 * Used for the player and for the little NPC dogs (cannon crews, the pilot).
 */
export function buildBulldogHead(
  opts: { scarf?: boolean; scarfColor?: number; detail?: number } = {},
) {
  const { scarf = true, scarfColor = 0xd0122d, detail = 48 } = opts;
  const fur = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.9 });
  const furLight = new THREE.MeshStandardMaterial({ color: 0xa3a8b0, roughness: 0.88 });
  const furDark = new THREE.MeshStandardMaterial({ color: 0x5c6168, roughness: 0.95 });
  const noseMat = new THREE.MeshPhysicalMaterial({
    color: 0x141416,
    roughness: 0.35,
    clearcoat: 0.7,
    clearcoatRoughness: 0.3,
  });
  const nostrilMat = new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.9 });
  const eyeMat = new THREE.MeshPhysicalMaterial({
    color: 0x111114,
    roughness: 0.18,
    clearcoat: 1,
    clearcoatRoughness: 0.15,
  });
  const sparkMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const mouthMat = new THREE.MeshStandardMaterial({ color: 0x3d1824, roughness: 0.85 });
  const tongueMat = new THREE.MeshPhysicalMaterial({
    color: 0xe27890,
    roughness: 0.4,
    clearcoat: 0.4,
  });
  const fangMat = new THREE.MeshPhysicalMaterial({
    color: 0xf6f1e6,
    roughness: 0.35,
    clearcoat: 0.4,
  });

  const sphere = new THREE.SphereGeometry(1, detail, Math.round(detail * 0.75));
  const add = (parent: THREE.Object3D, mesh: THREE.Mesh) => {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };
  const blob = (
    parent: THREE.Object3D,
    mat: THREE.Material,
    pos: V3,
    scale: V3,
    rot: V3 = [0, 0, 0],
  ) => {
    const mesh = new THREE.Mesh(sphere, mat);
    mesh.position.set(...pos);
    mesh.scale.set(...scale);
    mesh.rotation.set(...rot);
    return add(parent, mesh);
  };

  const head = new THREE.Group();

  // Wide flat skull. A bulldog head is broader than it is long.
  blob(head, fur, [0, 0.12, -0.08], [1.22, 0.9, 0.82]);
  blob(head, fur, [0, 0.42, -0.12], [0.95, 0.42, 0.62]);

  // Cheeks and the jowls that hang past the mouth.
  for (const s of [-1, 1] as const) {
    blob(head, fur, [s * 0.78, -0.02, 0.18], [0.46, 0.42, 0.36]);
    blob(head, fur, [s * 0.68, -0.58, 0.32], [0.4, 0.46, 0.32]);
  }

  // Short muzzle. The nose sits close under the eyes.
  blob(head, furLight, [0, -0.18, 0.58], [0.62, 0.38, 0.3]);
  blob(head, furLight, [0, -0.02, 0.72], [0.48, 0.16, 0.16]);
  blob(head, fur, [0, -0.62, 0.62], [0.46, 0.16, 0.24]);

  // Brow shelf over small, open eyes.
  blob(head, furDark, [0, 0.22, 0.68], [0.92, 0.1, 0.14]);
  for (const s of [-1, 1] as const) {
    blob(head, furDark, [s * 0.4, 0.16, 0.74], [0.32, 0.08, 0.1], [0, 0, -s * 0.35]);
  }

  // Three forehead wrinkles, plus the roll above the nose.
  const creaseGeo = new THREE.TorusGeometry(0.42, 0.045, 10, 28, Math.PI * 0.92);
  const creases: [number, number, number, number][] = [
    [0.72, 0.42, -0.55, 1.15],
    [0.56, 0.55, -0.4, 1.3],
    [0.4, 0.66, -0.25, 1.2],
    [0.12, 0.78, -0.15, 0.7],
  ];
  for (const [y, z, tilt, width] of creases) {
    const crease = new THREE.Mesh(creaseGeo, furDark);
    crease.position.set(0, y, z);
    crease.rotation.set(tilt, 0, 0);
    crease.scale.set(width, 0.5, 0.45);
    add(head, crease);
  }

  // Rose ears folded on the top corners.
  for (const s of [-1, 1] as const) {
    const ear = new THREE.Group();
    ear.position.set(s * 0.58, 0.88, 0.02);
    ear.rotation.set(-0.25, s * 0.2, s * 0.25);
    blob(ear, fur, [0, 0, 0], [0.3, 0.16, 0.14]);
    blob(ear, furLight, [0, 0.02, 0.1], [0.24, 0.1, 0.12], [0.85, 0, 0]);
    blob(ear, furDark, [0, 0, 0.05], [0.16, 0.035, 0.08]);
    head.add(ear);
  }

  for (const s of [-1, 1] as const) {
    blob(head, eyeMat, [s * 0.36, 0.04, 0.9], [0.1, 0.085, 0.06]);
    blob(head, sparkMat, [s * 0.33, 0.07, 0.96], [0.022, 0.022, 0.01]);
  }

  blob(head, noseMat, [0, -0.04, 0.98], [0.3, 0.17, 0.12]);
  blob(head, nostrilMat, [-0.09, -0.07, 1.07], [0.05, 0.028, 0.02], [0, 0, 0.4]);
  blob(head, nostrilMat, [0.09, -0.07, 1.07], [0.05, 0.028, 0.02], [0, 0, -0.4]);

  blob(head, mouthMat, [0, -0.36, 0.88], [0.34, 0.18, 0.1]);
  blob(head, tongueMat, [0, -0.42, 0.94], [0.16, 0.05, 0.08], [0.4, 0, 0]);

  const fangGeo = new THREE.CapsuleGeometry(0.04, 0.1, 6, 12);
  for (const s of [-1, 1] as const) {
    const fang = new THREE.Mesh(fangGeo, fangMat);
    fang.position.set(s * 0.12, -0.38, 0.98);
    fang.rotation.set(0.25, 0, s * 0.18);
    add(head, fang);
  }

  blob(head, fur, [0, -1.15, -0.05], [0.55, 0.38, 0.45]);

  // Scarf, hanging down the back so it reads from behind the head.
  if (!scarf) return head;
  const scarfMat = new THREE.MeshStandardMaterial({ color: scarfColor, roughness: 0.7 });
  const scarfStripe = new THREE.MeshStandardMaterial({ color: 0xfff6ee, roughness: 0.65 });
  const wrap = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.1, 8, 18), scarfMat);
  wrap.rotation.x = Math.PI / 2;
  wrap.position.set(0, -0.92, -0.02);
  add(head, wrap);
  blob(head, scarfMat, [0.05, -1.28, -0.32], [0.12, 0.38, 0.07]);
  blob(head, scarfStripe, [0.05, -1.18, -0.34], [0.13, 0.07, 0.08]);
  blob(head, scarfStripe, [0.05, -1.4, -0.34], [0.13, 0.07, 0.08]);
  blob(head, scarfMat, [-0.12, -1.2, -0.28], [0.1, 0.28, 0.06], [0, 0, 0.4]);
  return head;
}
