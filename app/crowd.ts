// Background life:
//  - Fans on both sides of the course hopping, waving pom-poms, flags and signs.
//    They go wild when you catch gold/rainbow and slump when you get hit.
//  - Regulars on a log bench by the cabin, sipping steaming coffee.
//  - A group around a crackling fire pit in front of the big lodge.

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { buildNpcDog, type NpcDog } from "./npc";
import { CABIN, heightAt, LODGE } from "./winter";

export type Crowd = {
  update(dt: number, playerX: number): void;
  react(kind: "good" | "bad"): void;
};

function softTexture(rgb: string) {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.45, `rgba(${rgb},0.5)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function signTexture(text: string, color: string) {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#fbf4e6";
  ctx.fillRect(0, 0, 512, 256);
  ctx.strokeStyle = color;
  ctx.lineWidth = 14;
  ctx.strokeRect(14, 14, 484, 228);
  ctx.fillStyle = color;
  ctx.font = "900 96px Georgia, serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 256, 134, 440);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Facing angle so an object that faces +Z looks toward (tx, tz).
const faceToward = (x: number, z: number, tx: number, tz: number) => Math.atan2(tx - x, tz - z);

export function createCrowd(scene: THREE.Scene): Crowd {
  const wood = new THREE.MeshStandardMaterial({ color: 0x6e4527, roughness: 0.8 });
  const woodDark = new THREE.MeshStandardMaterial({ color: 0x4a2d18, roughness: 0.85 });
  const snow = new THREE.MeshStandardMaterial({ color: 0xf7f9fc, roughness: 0.9 });
  const stone = new THREE.MeshStandardMaterial({ color: 0x77767a, roughness: 0.95, flatShading: true });
  const sphere = new THREE.SphereGeometry(1, 20, 14);
  const steamTex = softTexture("255,255,255");
  const fireGlowTex = softTexture("255,170,80");

  // ------------------------------------------------------------------
  // Fans
  // ------------------------------------------------------------------
  type Prop = "pompom" | "flag" | "sign" | "none";
  type Fan = {
    dog: NpcDog;
    x: number;
    z: number;
    yaw: number;
    prop: Prop;
    flag?: THREE.Object3D;
    hopY: number;
    hopVel: number;
    phase: number;
    eager: number;
  };
  const fans: Fan[] = [];
  const coats = [0xd8433b, 0x2f7d4f, 0x2f67b3, 0xe0a321, 0x8a4fd6, 0xf07c1e, 0x1f9bb0];
  const spots: [number, number, Prop, string?][] = [
    // screen-left (+X)
    [5.9, 6.6, "sign", "BARK BARK!"],
    [7.0, 7.6, "pompom"],
    [5.6, 8.9, "flag"],
    [6.6, 9.6, "pompom"],
    // screen-right (-X)
    [-5.8, 4.2, "pompom"],
    [-6.9, 5.3, "flag"],
    [-5.7, 9.7, "sign", "WOOF!!"],
    [-6.9, 10.6, "none"],
  ];
  const pomGeo = new THREE.IcosahedronGeometry(0.13, 1);
  spots.forEach(([x, z, prop, text], i) => {
    const coat = coats[i % coats.length];
    const dog = buildNpcDog({
      coat,
      hat: i % 3 === 1 ? "earmuffs" : "beanie",
      hatColor: coats[(i + 3) % coats.length],
      scarf: coats[(i + 2) % coats.length],
    });
    const yaw = faceToward(x, z, 0, z - 7);
    dog.root.position.set(x, heightAt(x, z), z);
    dog.root.rotation.y = yaw;
    scene.add(dog.root);

    let flag: THREE.Object3D | undefined;
    if (prop === "pompom") {
      const pomMat = new THREE.MeshStandardMaterial({ color: coats[(i + 4) % coats.length], roughness: 0.8, flatShading: true });
      for (const hand of [dog.handL, dog.handR]) {
        const pom = new THREE.Mesh(pomGeo, pomMat);
        pom.castShadow = true;
        hand.add(pom);
      }
    } else if (prop === "flag") {
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.8, 6), woodDark);
      stick.position.y = -0.1;
      const holder = new THREE.Group();
      holder.add(stick);
      const shape = new THREE.Shape();
      shape.moveTo(0, 0);
      shape.lineTo(0.42, 0.12);
      shape.lineTo(0, 0.24);
      shape.closePath();
      const pennant = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshStandardMaterial({ color: coats[(i + 1) % coats.length], side: THREE.DoubleSide, roughness: 0.7 }),
      );
      pennant.position.set(0.01, 0.04, 0);
      const flagPivot = new THREE.Group();
      flagPivot.position.y = 0.06;
      flagPivot.add(pennant);
      holder.add(flagPivot);
      // stick points down out of the paw, rotate so it points up
      holder.rotation.x = Math.PI;
      dog.handR.add(holder);
      flag = flagPivot;
    } else if (prop === "sign") {
      const sign = new THREE.Group();
      const board = new THREE.Mesh(new RoundedBoxGeometry(1.0, 0.52, 0.04, 2, 0.015), new THREE.MeshStandardMaterial({ color: 0xd9c39a, roughness: 0.9 }));
      board.castShadow = true;
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(0.94, 0.46),
        new THREE.MeshStandardMaterial({ map: signTexture(text ?? "GO!", "#c8342d"), roughness: 0.85 }),
      );
      face.position.z = 0.025;
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 6), woodDark);
      pole.position.set(0, -0.4, -0.03);
      sign.add(board, face, pole);
      sign.position.set(0, 1.95, 0);
      dog.body.add(sign);
    }
    fans.push({ dog, x, z, yaw, prop, flag, hopY: 0, hopVel: 0, phase: Math.random() * 6, eager: 0.7 + Math.random() * 0.6 });
  });

  // ------------------------------------------------------------------
  // Coffee drinkers
  // ------------------------------------------------------------------
  const mugColors = [0xc8342d, 0x2f67b3, 0xf2ede3, 0x2f7d4f, 0xe0a321];
  const coffeeMat = new THREE.MeshStandardMaterial({ color: 0x4a2a17, roughness: 0.3 });
  const makeMug = (color: number) => {
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.45 });
    const mug = new THREE.Group();
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.15, 18), mat);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.04, 0.013, 8, 14), mat);
    handle.position.x = 0.08;
    const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.065, 18), coffeeMat);
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 0.06;
    mug.add(cup, handle, coffee);
    mug.position.set(0, -0.02, 0.07);
    return mug;
  };

  type Sipper = {
    dog: NpcDog;
    mug: THREE.Group;
    seated: boolean;
    timer: number; // counts down to the next sip
    sip: number; // 0..1 blend toward the sipping pose
    sipping: number; // seconds left in the current sip
    phase: number;
    steam: { sprite: THREE.Sprite; age: number }[];
    talkTo: number; // head yaw to face a neighbour
  };
  const sippers: Sipper[] = [];
  const addSipper = (dog: NpcDog, seated: boolean, talkTo: number, i: number) => {
    const mug = makeMug(mugColors[i % mugColors.length]);
    dog.handR.add(mug);
    const steam = Array.from({ length: 3 }, (_, k) => {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: steamTex, transparent: true, depthWrite: false, opacity: 0 }),
      );
      scene.add(sprite);
      return { sprite, age: k * 0.6 };
    });
    sippers.push({ dog, mug, seated, timer: 1 + Math.random() * 5, sip: 0, sipping: 0, phase: Math.random() * 6, steam, talkTo });
  };

  // Log bench by the cabin with two regulars and a friend standing by.
  {
    const bx = CABIN.x - 2.3;
    const bz = CABIN.z - 3.8;
    const bench = new THREE.Group();
    const seat = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.19, 1.7, 16), wood);
    seat.rotation.z = Math.PI / 2;
    seat.position.y = 0.42;
    seat.castShadow = true;
    bench.add(seat);
    for (const s of [-1, 1]) {
      const stump = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 0.3, 14), woodDark);
      stump.position.set(s * 0.6, 0.15, 0);
      stump.castShadow = true;
      bench.add(stump);
      const cap = new THREE.Mesh(sphere, snow);
      cap.scale.set(0.16, 0.05, 0.14);
      cap.position.set(s * 0.72, 0.6, 0);
      bench.add(cap);
    }
    const yaw = faceToward(bx, bz, 1.5, 2);
    bench.position.set(bx, heightAt(bx, bz), bz);
    bench.rotation.y = yaw;
    scene.add(bench);

    const sitters: [number, number][] = [
      [-0.38, 0.35],
      [0.38, -0.35],
    ];
    sitters.forEach(([lx, talk], i) => {
      const dog = buildNpcDog({ coat: [0x7a3b2e, 0x355e8a][i], hat: i === 0 ? "beanie" : "none", hatColor: 0xe0a321, scarf: [0xe0a321, 0xc8342d][i], seated: true });
      dog.root.position.set(lx, 0.38, -0.05);
      bench.add(dog.root);
      addSipper(dog, true, talk, i);
    });
    const stander = buildNpcDog({ coat: 0x2f7d4f, hat: "earmuffs", hatColor: 0xc8342d, scarf: 0xf2ede3 });
    stander.root.position.set(1.25, 0, 0.45);
    stander.root.rotation.y = -0.7;
    bench.add(stander.root);
    addSipper(stander, false, -0.3, 2);
  }

  // Fire pit in front of the lodge, with a ring of regulars.
  const fire = (() => {
    const fx = LODGE.x;
    const fz = LODGE.z - 7;
    const fy = heightAt(fx, fz);
    const g = new THREE.Group();
    g.position.set(fx, fy, fz);
    scene.add(g);
    const rockGeo = new THREE.DodecahedronGeometry(0.2, 0);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const rock = new THREE.Mesh(rockGeo, stone);
      rock.position.set(Math.cos(a) * 0.75, 0.1, Math.sin(a) * 0.75);
      rock.rotation.set(a, a * 2, 0);
      rock.scale.set(1, 0.75, 1);
      g.add(rock);
    }
    for (let i = 0; i < 4; i++) {
      const log = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.9, 10), woodDark);
      log.rotation.order = "YXZ"; // spin around, then lean in: a little teepee
      log.rotation.set(Math.PI / 2 - 0.35, (i / 4) * Math.PI * 2, 0);
      log.position.y = 0.22;
      g.add(log);
    }
    const flameMats = [0xff6a1f, 0xff9a2e, 0xffd35a].map(
      (color) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    const flames = flameMats.map((mat, i) => {
      const f = new THREE.Mesh(new THREE.ConeGeometry(0.32 - i * 0.07, 0.9 - i * 0.15, 14, 1, true), mat);
      f.position.y = 0.55 - i * 0.04;
      g.add(f);
      return f;
    });
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: fireGlowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.9 }),
    );
    glow.position.y = 0.6;
    glow.scale.setScalar(3.2);
    g.add(glow);
    const light = new THREE.PointLight(0xff8a3d, 14, 10, 2);
    light.position.y = 1;
    g.add(light);

    const n = 5;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.4;
      const x = Math.cos(a) * 1.9;
      const z = Math.sin(a) * 1.9;
      const dog = buildNpcDog({
        coat: coats[(i + 2) % coats.length],
        hat: i % 2 ? "beanie" : "earmuffs",
        hatColor: coats[(i + 5) % coats.length],
        scarf: coats[i % coats.length],
      });
      dog.root.position.set(x, 0, z);
      dog.root.rotation.y = faceToward(x, z, 0, 0);
      dog.root.scale.setScalar(1.2);
      g.add(dog.root);
      addSipper(dog, false, (Math.random() - 0.5) * 0.8, i + 3);
    }
    return { flames, glow, light };
  })();

  // ------------------------------------------------------------------
  let excite = 0;
  let sad = 0;
  let time = 0;
  const tmp = new THREE.Vector3();
  const ease = (a: number, b: number, k: number) => a + (b - a) * k;

  return {
    react(kind) {
      if (kind === "good") {
        excite = 1;
        sad = 0;
        for (const f of fans) if (f.hopY === 0) f.hopVel = 2.6 + Math.random() * 0.8;
      } else {
        sad = 1;
        excite = 0;
      }
    },
    update(dt, playerX) {
      time += dt;
      excite = Math.max(0, excite - dt * 0.4);
      sad = Math.max(0, sad - dt * 0.8);
      const mood = 0.35 + excite * 0.65;
      const k = Math.min(1, dt * 8);

      for (const f of fans) {
        const d = f.dog;
        const droop = sad > 0.25;
        if (!droop && f.hopY === 0 && Math.random() < dt * (0.5 + mood * 3.2) * f.eager) {
          f.hopVel = 1.4 + mood * 1.6 + Math.random() * 0.5;
        }
        f.hopVel -= 12 * dt;
        f.hopY = Math.max(0, f.hopY + f.hopVel * dt);
        if (f.hopY === 0 && f.hopVel < 0) f.hopVel = 0;
        d.body.position.y = f.hopY;
        // squash a little near the ground, stretch in the air
        const stretch = f.hopY > 0 ? 1 + Math.min(0.08, f.hopVel * 0.02) : 1;
        d.torso.scale.set(0.33 / Math.sqrt(stretch), 0.38 * stretch, 0.29);

        const wave = Math.sin(time * (7 + mood * 5) + f.phase);
        let l: number;
        let r: number;
        let fwd = 0;
        if (droop) {
          l = -0.12;
          r = 0.12;
        } else if (f.prop === "sign") {
          l = -2.75 + wave * 0.05;
          r = 2.75 - wave * 0.05;
          fwd = -0.2;
        } else {
          const raise = 1.3 + mood * 1.3;
          l = -(raise + wave * 0.35);
          r = raise - wave * 0.35;
        }
        d.armL.rotation.z = ease(d.armL.rotation.z, l, k);
        d.armR.rotation.z = ease(d.armR.rotation.z, r, k);
        d.armL.rotation.x = ease(d.armL.rotation.x, fwd, k);
        d.armR.rotation.x = ease(d.armR.rotation.x, fwd, k);
        if (f.flag) f.flag.rotation.y = Math.sin(time * 9 + f.phase) * 0.5;

        // Watch the player; hang heads when they get hit.
        const look = Math.max(-0.9, Math.min(0.9, Math.atan2(playerX - f.x, -f.z) - f.yaw));
        d.head.rotation.y = ease(d.head.rotation.y, droop ? 0 : look, Math.min(1, dt * 4));
        d.head.rotation.x = ease(d.head.rotation.x, droop ? 0.4 * sad : -0.1 * mood + Math.sin(time * 5 + f.phase) * 0.04, k);
      }

      for (const s of sippers) {
        const d = s.dog;
        s.timer -= dt;
        if (s.timer <= 0 && s.sipping <= 0) {
          s.sipping = 1.3 + Math.random() * 0.6;
          s.timer = 4 + Math.random() * 6;
        }
        s.sipping = Math.max(0, s.sipping - dt);
        s.sip = ease(s.sip, s.sipping > 0 ? 1 : 0, Math.min(1, dt * 4));

        // Hold the mug in front of the chest, raise it to the mouth to sip.
        d.armR.rotation.x = ease(-0.95, -1.95, s.sip);
        d.armR.rotation.z = ease(0.12, -0.35, s.sip);
        d.armL.rotation.z = s.seated ? -0.45 : -0.25;
        d.armL.rotation.x = s.seated ? -0.5 : 0;
        s.mug.rotation.x = -d.armR.rotation.x - 0.7 * s.sip;
        s.mug.rotation.z = -d.armR.rotation.z;
        // Chat: look at the neighbour, nod along, tilt the head back to drink.
        const chat = s.talkTo + Math.sin(time * 0.35 + s.phase) * 0.35;
        d.head.rotation.y = ease(chat, 0, s.sip);
        d.head.rotation.x = -0.22 * s.sip + Math.sin(time * 2.6 + s.phase) * 0.035;
        d.body.rotation.z = Math.sin(time * 0.8 + s.phase) * 0.03;
        d.body.position.y = Math.max(0, Math.sin(time * 6 + s.phase)) * 0.015; // little laugh bounce

        s.mug.getWorldPosition(tmp);
        for (const st of s.steam) {
          st.age += dt;
          if (st.age > 1.8) st.age -= 1.8;
          const t = st.age / 1.8;
          st.sprite.position.set(tmp.x + Math.sin(time * 2 + st.age * 3) * 0.04, tmp.y + 0.1 + t * 0.55, tmp.z);
          st.sprite.scale.setScalar(0.12 + t * 0.3);
          st.sprite.material.opacity = (1 - s.sip) * Math.sin(t * Math.PI) * 0.45;
        }
      }

      // Crackling fire
      fire.flames.forEach((f, i) => {
        const flick = 1 + Math.sin(time * (11 + i * 3)) * 0.12 + Math.sin(time * (17 + i * 5)) * 0.08;
        f.scale.set(1 + Math.sin(time * 9 + i) * 0.06, flick, 1 + Math.cos(time * 8 + i) * 0.06);
        f.rotation.y = time * (0.6 + i * 0.3);
      });
      const flicker = 0.85 + Math.sin(time * 13) * 0.08 + Math.sin(time * 23.7) * 0.07;
      fire.light.intensity = 14 * flicker;
      fire.glow.scale.setScalar(3.2 * (0.95 + (flicker - 0.85) * 0.6));
    },
  };
}
