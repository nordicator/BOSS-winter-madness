"use client";

import { useEffect, useRef, useState } from "react";
import { createBulldog } from "./bulldog";
import styles from "./head-tracker.module.css";
import { LANES } from "./winter";

import * as THREE from "three";

const WS_URL = "ws://localhost:8787";
const DEG = 180 / Math.PI;
const SMOOTHING = 0.35; // 0..1, higher = snappier
const ROUND_SECONDS = 120;
const SURVIVE_INTERVAL = 0.5; // +1 point this often just for staying in the game

// What touching each ball does to your score. You don't get anything for dodging.
type Kind = "snow" | "gold" | "coal" | "rainbow";
const HIT_POINTS: Record<Kind, number> = { snow: -3, coal: -10, gold: 5, rainbow: 10 };
const GOLD_CHANCE = 0.12;
const COAL_CHANCE = 0.18;
const MAX_RAINBOWS = 3; // the first one is guaranteed every run

const WHITEOUT_SECONDS = 1; // snowball to the face
const DIZZY_SECONDS = 3.2; // coal to the face

type Phase = "ready" | "playing" | "over";
type Popup = { id: number; text: string; good: boolean };
type Stats = Record<Kind, number>;
const NO_STATS: Stats = { snow: 0, coal: 0, gold: 0, rainbow: 0 };

function formatTime(seconds: number) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function rainbowTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 16;
  const ctx = c.getContext("2d")!;
  const g = ctx.createLinearGradient(0, 0, 256, 0);
  for (let i = 0; i <= 6; i++) g.addColorStop(i / 6, `hsl(${i * 60}, 95%, 60%)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 16);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  return tex;
}
// Analog steering: head TILT (roll, ear toward shoulder) maps to an X position.
// Roll is gravity-referenced, so unlike yaw it never drifts.
const TILT_RANGE = 0.3; // radians (~17°) of tilt to reach an outer lane
const TILT_DEADZONE = 0.035; // ignore tiny jitter around upright
// Camera is behind the dog looking +Z, so screen-right is -X.
// Tilt right (positive roll) -> move screen-right. Use "flip roll" if backwards.
const STEER_SIGN = -1;
const STEER_STIFFNESS = 70; // spring pull toward the target X
const STEER_DAMPING = 2 * Math.sqrt(STEER_STIFFNESS) * 0.95; // ~critically damped
const X_LIMIT = 2.75; // a touch past the outer lanes

type Angles = { pitch: number; roll: number; yaw: number };
type Axis = keyof Angles;
type LinkState = "connecting" | "open" | "closed";

// Keep an angle difference in (-PI, PI] so yaw doesn't spin the long way round.
function wrap(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export default function HeadTracker() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<HTMLDivElement>(null);

  const latest = useRef<Angles | null>(null);
  const offset = useRef<Angles>({ pitch: 0, roll: 0, yaw: 0 });
  const smooth = useRef<Angles>({ pitch: 0, roll: 0, yaw: 0 });

  const [link, setLink] = useState<LinkState>("connecting");
  const [airpods, setAirpods] = useState("unknown");
  const [score, setScore] = useState(0);
  const [phase, setPhase] = useState<Phase>("ready");
  const [stats, setStats] = useState<Stats>(NO_STATS);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [banner, setBanner] = useState(0);
  const [showDebug, setShowDebug] = useState(false);
  const scoreRef = useRef(0);
  const phaseRef = useRef<Phase>("ready");
  const statsRef = useRef<Stats>({ ...NO_STATS });
  const popupId = useRef(0);
  const sceneRef = useRef<HTMLDivElement>(null);
  const whiteRef = useRef<HTMLDivElement>(null);
  const dizzyRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<() => void>(() => {});
  const [invert, setInvert] = useState<Record<Axis, boolean>>({
    pitch: false,
    roll: false,
    yaw: false,
  });
  const invertRef = useRef(invert);
  useEffect(() => {
    invertRef.current = invert;
  }, [invert]);

  const recenter = () => {
    if (latest.current) offset.current = { ...latest.current };
  };

  // WebSocket to the AirPods bridge, with auto-reconnect.
  useEffect(() => {
    let ws: WebSocket | null = null;
    let timer: number | undefined;
    let alive = true;

    const connect = () => {
      ws = new WebSocket(WS_URL);
      ws.onopen = () => setLink("open");
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(e.data);
          if (msg.type === "motion") {
            latest.current = { pitch: msg.pitch, roll: msg.roll, yaw: msg.yaw };
          } else if (msg.type === "status") {
            setAirpods(msg.status);
          }
        } catch {
          // ignore malformed frames
        }
      };
      ws.onclose = () => {
        setLink("closed");
        if (alive) {
          timer = window.setTimeout(() => {
            setLink("connecting");
            connect();
          }, 1000);
        }
      };
    };

    connect();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      ws?.close();
    };
  }, []);

  const start = () => {
    scoreRef.current = 0;
    statsRef.current = { ...NO_STATS };
    setScore(0);
    setStats({ ...NO_STATS });
    setPopups([]);
    resetRef.current();
    phaseRef.current = "playing";
    setPhase("playing");
  };
  const startRef = useRef(start);
  startRef.current = start;

  const addPoints = (delta: number, popup = true) => {
    if (delta === 0) return;
    scoreRef.current = Math.max(0, scoreRef.current + delta);
    setScore(scoreRef.current);
    if (!popup) return;
    const id = ++popupId.current;
    setPopups((list) => [...list.slice(-3), { id, text: delta > 0 ? `+${delta}` : `${delta}`, good: delta > 0 }]);
    window.setTimeout(() => setPopups((list) => list.filter((p) => p.id !== id)), 900);
  };
  const addPointsRef = useRef(addPoints);
  addPointsRef.current = addPoints;

  const showBanner = () => {
    const id = Date.now();
    setBanner(id);
    window.setTimeout(() => setBanner((b) => (b === id ? 0 : b)), 1800);
  };
  const showBannerRef = useRef(showBanner);
  showBannerRef.current = showBanner;

  // Bulldog, balls, hit effects, and the game loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dog = createBulldog(canvas);
    const scene = dog.scene;

    // ---- Materials ----
    const snowGeo = new THREE.SphereGeometry(0.36, 20, 14);
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.45 });
    const goldGeo = new THREE.IcosahedronGeometry(0.3, 2);
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffc94a,
      emissive: 0xffa514,
      emissiveIntensity: 0.9,
      metalness: 0.6,
      roughness: 0.25,
    });
    const haloGeo = new THREE.SphereGeometry(0.48, 16, 12);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffd877,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const coalGeo = new THREE.DodecahedronGeometry(0.34, 0);
    const coalMat = new THREE.MeshStandardMaterial({
      color: 0x1b1b1e,
      emissive: 0x6a1408,
      emissiveIntensity: 0.55,
      roughness: 0.9,
      flatShading: true,
    });
    const rainbowTex = rainbowTexture();
    const rainbowGeo = new THREE.SphereGeometry(0.32, 28, 18);
    const rainbowMat = new THREE.MeshStandardMaterial({
      map: rainbowTex,
      emissiveMap: rainbowTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.75,
      roughness: 0.2,
      metalness: 0.3,
    });
    const rainbowHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
    });
    const chunkGeo = new THREE.IcosahedronGeometry(0.075, 0);
    const splatGeo = new THREE.SphereGeometry(0.13, 10, 8);
    const emberMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f });
    const hueMats = Array.from(
      { length: 6 },
      (_, i) => new THREE.MeshBasicMaterial({ color: new THREE.Color().setHSL(i / 6, 0.95, 0.6) }),
    );

    // ---- Particles: chunks that fly off on impact, sparkles, trails ----
    type Particle = {
      mesh: THREE.Mesh;
      vel: THREE.Vector3;
      life: number;
      maxLife: number;
      gravity: number;
      size: number;
    };
    const particles: Particle[] = [];
    const emit = (
      at: THREE.Vector3,
      mats: THREE.Material[],
      count: number,
      opts: { speed: number; up: number; back: number; gravity: number; life: number; size: number },
    ) => {
      for (let i = 0; i < count; i++) {
        const mesh = new THREE.Mesh(chunkGeo, mats[i % mats.length]);
        mesh.position.copy(at);
        mesh.rotation.set(Math.random() * 6, Math.random() * 6, 0);
        const dir = new THREE.Vector3(Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random() * 2 - 1)
          .normalize()
          .multiplyScalar(opts.speed * (0.4 + Math.random() * 0.8));
        dir.y += opts.up * (0.5 + Math.random());
        dir.z -= opts.back * (0.3 + Math.random());
        const size = opts.size * (0.6 + Math.random() * 0.9);
        mesh.scale.setScalar(size);
        scene.add(mesh);
        const life = opts.life * (0.7 + Math.random() * 0.6);
        particles.push({ mesh, vel: dir, life, maxLife: life, gravity: opts.gravity, size });
      }
    };
    const updateParticles = (dt: number) => {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          scene.remove(p.mesh);
          particles.splice(i, 1);
          continue;
        }
        p.vel.y -= p.gravity * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.mesh.position.y < 0.04) {
          // Land and settle in the snow.
          p.mesh.position.y = 0.04;
          p.vel.multiplyScalar(0.25);
          p.vel.y = 0;
        }
        p.mesh.rotation.x += dt * 5;
        p.mesh.scale.setScalar(p.size * Math.sqrt(p.life / p.maxLife));
      }
    };

    // ---- Snow stuck to the dog's head after a hit, which then slides off ----
    type Splat = { mesh: THREE.Mesh; off: THREE.Vector3; life: number; slide: number };
    const splats: Splat[] = [];
    const addSplats = (side: number) => {
      const n = 4 + Math.floor(Math.random() * 3);
      for (let i = 0; i < n; i++) {
        const mesh = new THREE.Mesh(splatGeo, snowMat);
        const s = 0.8 + Math.random() * 0.9;
        mesh.scale.set(s * 1.4, s * 0.6, s * 1.15);
        mesh.rotation.set((Math.random() - 0.5) * 0.6, Math.random() * 6, (Math.random() - 0.5) * 0.6);
        const off = new THREE.Vector3(
          (Math.random() - 0.5) * 0.7 + side * 0.12,
          dog.hit.y + 0.3 + Math.random() * 0.32,
          0.15 + Math.random() * 0.45,
        );
        scene.add(mesh);
        splats.push({ mesh, off, life: 1.4 + Math.random() * 0.7, slide: 0 });
      }
    };
    const updateSplats = (dt: number, x: number) => {
      for (let i = splats.length - 1; i >= 0; i--) {
        const sp = splats[i];
        sp.life -= dt;
        if (sp.life < 0.6) {
          // Slide off and shrink.
          sp.slide += dt * 1.8;
          sp.off.y -= sp.slide * dt * 3;
          sp.mesh.scale.multiplyScalar(1 - dt * 1.6);
        }
        if (sp.life <= 0 || sp.off.y < 0) {
          scene.remove(sp.mesh);
          splats.splice(i, 1);
          continue;
        }
        sp.mesh.position.set(x + sp.off.x, sp.off.y, sp.off.z);
      }
    };

    // ---- Balls ----
    type Ball = {
      kind: Kind;
      group: THREE.Group;
      lane: number;
      x: number;
      baseX: number;
      weave: number;
      phase: number;
      speed: number;
      travel: number;
      prevZ: number;
      radius: number;
      spin: THREE.Vector3;
      halo?: THREE.Mesh;
    };
    const balls: Ball[] = [];
    let spawnIn = 1.1;
    let elapsed = 0;
    let surviveAcc = 0;
    let rainbows = 0;
    let nextRainbowAt = 30 + Math.random() * 55;
    let whiteout = 0;
    let dizzy = 0;
    let dizzyShown = false;
    let time = 0;
    let dogX = LANES[1];
    let targetX = LANES[1];
    let dogVel = 0;
    let last = performance.now();
    dog.setPosition(dogX, 0);

    const clearBalls = () => {
      for (const ball of balls) scene.remove(ball.group);
      balls.length = 0;
    };
    const clearEffects = () => {
      for (const p of particles) scene.remove(p.mesh);
      particles.length = 0;
      for (const sp of splats) scene.remove(sp.mesh);
      splats.length = 0;
      whiteout = 0;
      dizzy = 0;
    };

    const freeLane = () => {
      const open = [0, 1, 2, 3].filter(
        (lane) => !balls.some((ball) => ball.lane === lane && ball.travel < 7),
      );
      const pool = open.length > 0 ? open : [0, 1, 2, 3];
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const makeBall = (kind: Kind, lane: number, speed: number, weave = 0) => {
      const group = new THREE.Group();
      let radius = 0.36;
      let halo: THREE.Mesh | undefined;
      if (kind === "gold") {
        const core = new THREE.Mesh(goldGeo, goldMat);
        core.castShadow = true;
        group.add(core, new THREE.Mesh(haloGeo, haloMat));
        radius = 0.38;
      } else if (kind === "rainbow") {
        const core = new THREE.Mesh(rainbowGeo, rainbowMat);
        core.castShadow = true;
        halo = new THREE.Mesh(haloGeo, rainbowHaloMat);
        group.add(core, halo);
        radius = 0.4;
      } else if (kind === "coal") {
        const main = new THREE.Mesh(coalGeo, coalMat);
        const lump = new THREE.Mesh(coalGeo, coalMat);
        lump.scale.setScalar(0.6);
        lump.position.set(-0.14, 0.12, 0.05);
        main.castShadow = true;
        group.add(main, lump);
        radius = 0.34;
      } else {
        const main = new THREE.Mesh(snowGeo, snowMat);
        const lump = new THREE.Mesh(snowGeo, snowMat);
        lump.scale.setScalar(0.68);
        lump.position.set(0.12, 0.1, -0.06);
        main.castShadow = true;
        group.add(main, lump);
      }
      // Hidden lanes, with a little jitter so throws don't look like they're on rails.
      const baseX = weave > 0 ? LANES[lane] * 0.35 : LANES[lane] + (Math.random() - 0.5) * 0.5;
      const scale = kind === "snow" ? 0.9 + Math.random() * 0.25 : 1;
      group.scale.setScalar(scale);
      group.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      group.position.set(baseX, 1.3, 20);
      scene.add(group);
      balls.push({
        kind,
        group,
        lane,
        x: baseX,
        baseX,
        weave,
        phase: Math.random() * Math.PI * 2,
        speed,
        travel: 0,
        prevZ: 20,
        radius: radius * scale,
        spin: new THREE.Vector3(4 + Math.random() * 4, (Math.random() - 0.5) * 3, 0),
        halo,
      });
    };

    const spawn = (speed: number) => {
      const roll = Math.random();
      const kind: Kind = roll < GOLD_CHANCE ? "gold" : roll < GOLD_CHANCE + COAL_CHANCE ? "coal" : "snow";
      makeBall(kind, freeLane(), speed);
    };

    // A rainbow is fast, weaves across the field, and comes with a coal escort.
    const spawnRainbow = (speed: number) => {
      const lane = Math.floor(Math.random() * 4);
      makeBall("rainbow", lane, speed * 1.3, 2.3);
      const others = [0, 1, 2, 3].filter((l) => l !== lane).sort(() => Math.random() - 0.5);
      makeBall("coal", others[0], speed * 1.05);
      makeBall("coal", others[1], speed * 0.95);
      showBannerRef.current();
    };

    resetRef.current = () => {
      clearBalls();
      clearEffects();
      spawnIn = 1;
      elapsed = 0;
      surviveAcc = 0;
      rainbows = 0;
      nextRainbowAt = 30 + Math.random() * 55;
      dogX = LANES[1];
      targetX = LANES[1];
      dogVel = 0;
      dog.setPosition(dogX, 0);
      dog.setVisible(true);
    };

    const onHit = (ball: Ball) => {
      const at = ball.group.position.clone();
      const side = Math.sign(ball.x - dog.hit.x) || 1;
      statsRef.current[ball.kind] += 1;
      addPointsRef.current(HIT_POINTS[ball.kind]);
      if (ball.kind === "snow") {
        dog.impact(1, -side);
        emit(at, [snowMat], 26, { speed: 3.2, up: 1.6, back: 2.2, gravity: 9, life: 1.1, size: 1.3 });
        addSplats(side);
        whiteout = WHITEOUT_SECONDS;
      } else if (ball.kind === "coal") {
        dog.impact(0.85, -side);
        emit(at, [coalMat, coalMat, emberMat], 18, { speed: 3, up: 1.2, back: 1.8, gravity: 9, life: 1, size: 1.1 });
        dizzy = DIZZY_SECONDS;
      } else if (ball.kind === "gold") {
        emit(at, [goldMat], 20, { speed: 2.4, up: 2.2, back: 0.6, gravity: 3, life: 0.9, size: 0.8 });
      } else {
        emit(at, hueMats, 42, { speed: 3.4, up: 2.6, back: 0.8, gravity: 2.5, life: 1.4, size: 0.9 });
      }
    };

    const setSceneFx = (f: number) => {
      const el = sceneRef.current;
      const tint = dizzyRef.current;
      if (f > 0.001) {
        if (el) {
          el.style.transform = `rotate(${Math.sin(time * 1.6) * 2.6 * f}deg) scale(${1 + 0.06 * f})`;
          el.style.filter = `blur(${(1.4 * f).toFixed(2)}px) hue-rotate(${(Math.sin(time * 1.1) * 45 * f).toFixed(1)}deg) saturate(${1 + 0.5 * f})`;
        }
        if (tint) tint.style.opacity = String(0.45 * f);
        dizzyShown = true;
      } else if (dizzyShown) {
        if (el) {
          el.style.transform = "";
          el.style.filter = "";
        }
        if (tint) tint.style.opacity = "0";
        dizzyShown = false;
      }
    };

    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      time += dt;

      const m = latest.current;
      if (m) {
        const inv = invertRef.current;
        const o = offset.current;
        const target: Angles = {
          pitch: (m.pitch - o.pitch) * (inv.pitch ? -1 : 1),
          roll: (m.roll - o.roll) * (inv.roll ? -1 : 1),
          yaw: wrap(m.yaw - o.yaw) * (inv.yaw ? -1 : 1),
        };
        const s = smooth.current;
        s.pitch += (target.pitch - s.pitch) * SMOOTHING;
        s.roll += (target.roll - s.roll) * SMOOTHING;
        s.yaw += wrap(target.yaw - s.yaw) * SMOOTHING;

        // Deadzone, then a soft curve: precise near center, quick at the edges.
        const tilt = s.roll * STEER_SIGN;
        const mag = Math.max(0, Math.abs(tilt) - TILT_DEADZONE) / (TILT_RANGE - TILT_DEADZONE);
        const t = Math.sign(tilt) * Math.min(1, mag);
        const curved = Math.sign(t) * Math.pow(Math.abs(t), 0.85);
        targetX = Math.max(-X_LIMIT, Math.min(X_LIMIT, curved * LANES[3]));

        if (readoutRef.current) {
          readoutRef.current.textContent =
            `yaw ${(s.yaw * DEG).toFixed(0).padStart(4)}°  ` +
            `pitch ${(s.pitch * DEG).toFixed(0).padStart(4)}°  ` +
            `roll ${(s.roll * DEG).toFixed(0).padStart(4)}°`;
        }
      }

      // Status effects fade out over time.
      whiteout = Math.max(0, whiteout - dt);
      dizzy = Math.max(0, dizzy - dt);
      const dz = Math.min(1, dizzy / 0.8); // 0..1, eases out over the last 0.8s

      // Spring-damper glide toward the head-driven target (substepped for stability).
      // Dizzy: much weaker pull, plus a drunken drift.
      const stiff = STEER_STIFFNESS * (1 - 0.82 * dz);
      const damp = 2 * Math.sqrt(stiff) * 0.95;
      const goal = targetX + Math.sin(time * 2.1) * 0.6 * dz;
      const steps = 2;
      const h = dt / steps;
      for (let k = 0; k < steps; k++) {
        const accel = (goal - dogX) * stiff - dogVel * damp;
        dogVel += accel * h;
        dogX += dogVel * h;
      }
      dogX = Math.max(-X_LIMIT - 0.3, Math.min(X_LIMIT + 0.3, dogX));
      dog.setPosition(dogX, 0);
      // Bank into the motion like a sled, and turn the head slightly toward travel.
      const bank = Math.max(-0.5, Math.min(0.5, dogVel * -0.07)) + Math.sin(time * 3.3) * 0.3 * dz;
      const turn = Math.max(-0.35, Math.min(0.35, dogVel * 0.04)) + Math.sin(time * 1.9) * 0.22 * dz;
      dog.setPose(turn, 0, bank);

      dog.tickWorld(dt);
      updateParticles(dt);
      updateSplats(dt, dogX);
      rainbowTex.offset.x = (rainbowTex.offset.x + dt * 0.6) % 1;
      rainbowHaloMat.color.setHSL((time * 0.5) % 1, 0.9, 0.65);

      if (whiteRef.current) {
        const w = whiteout / WHITEOUT_SECONDS;
        whiteRef.current.style.opacity = (Math.pow(w, 1.4) * 0.88).toFixed(3);
      }
      setSceneFx(dz);

      if (phaseRef.current === "playing") {
        elapsed += dt;
        const left = ROUND_SECONDS - elapsed;
        if (timerRef.current) {
          timerRef.current.textContent = formatTime(left);
          timerRef.current.dataset.low = left <= 10 ? "1" : "0";
        }
        if (left <= 0) {
          phaseRef.current = "over";
          setStats({ ...statsRef.current });
          setPhase("over");
          clearBalls();
        }
      }

      if (phaseRef.current === "playing") {
        // Points for staying alive.
        surviveAcc += dt;
        while (surviveAcc >= SURVIVE_INTERVAL) {
          surviveAcc -= SURVIVE_INTERVAL;
          addPointsRef.current(1, false);
        }

        const speed = Math.min(13, 7 + elapsed * 0.12);
        spawnIn -= dt;
        if (spawnIn <= 0) {
          if (rainbows < MAX_RAINBOWS && elapsed >= nextRainbowAt && ROUND_SECONDS - elapsed > 4) {
            spawnRainbow(speed);
            rainbows += 1;
            nextRainbowAt = Math.random() < 0.5 ? elapsed + 22 + Math.random() * 20 : Infinity;
            spawnIn = 1.1; // breathing room after the rainbow wave
          } else {
            spawn(speed);
            spawnIn = Math.max(0.48, 1.35 - elapsed * 0.02);
          }
        }

        for (let i = balls.length - 1; i >= 0; i--) {
          const ball = balls[i];
          ball.travel += ball.speed * dt;
          const z = 20 - ball.travel;
          const arc = Math.sin(Math.min(1, ball.travel / 20) * Math.PI);
          if (ball.weave > 0) {
            // Sweep side to side, settling down as it gets close so it's catchable.
            const near = Math.min(1, Math.max(0.35, z / 14));
            ball.x = Math.max(
              -X_LIMIT,
              Math.min(X_LIMIT, ball.baseX + Math.sin(ball.travel * 0.42 + ball.phase) * ball.weave * near),
            );
          }
          ball.group.position.set(ball.x, 1.05 + arc * 1.35, z);
          ball.group.rotation.x += ball.spin.x * dt;
          ball.group.rotation.y += ball.spin.y * dt;
          if (ball.halo) ball.halo.scale.setScalar(1 + Math.sin(time * 9) * 0.12);
          if (ball.kind === "rainbow" && Math.random() < 0.6) {
            emit(ball.group.position, [hueMats[Math.floor(Math.random() * 6)]], 1, {
              speed: 0.3,
              up: 0.1,
              back: -0.5,
              gravity: 0.5,
              life: 0.45,
              size: 0.7,
            });
          }

          // Hit when the ball crosses the face plane close enough to the head.
          // Checking the crossing (not a z window) means fast balls can't skip past.
          const hz = dog.hit.z;
          if (ball.prevZ > hz && z <= hz) {
            const dx = ball.x - dog.hit.x;
            const dy = ball.group.position.y - dog.hit.y;
            if (Math.hypot(dx, dy) < 0.5 + ball.radius) {
              scene.remove(ball.group);
              balls.splice(i, 1);
              onHit(ball);
              continue;
            }
          }
          ball.prevZ = z;

          if (z < -1.5) {
            scene.remove(ball.group);
            balls.splice(i, 1);
          }
        }
      }

      dog.render();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearBalls();
      clearEffects();
      setSceneFx(0);
      for (const thing of [
        snowGeo, snowMat, goldGeo, goldMat, haloGeo, haloMat, coalGeo, coalMat,
        rainbowTex, rainbowGeo, rainbowMat, rainbowHaloMat, chunkGeo, splatGeo, emberMat,
        ...hueMats,
      ]) {
        thing.dispose();
      }
      dog.dispose();
    };
  }, []);

  // Space / C to recenter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key.toLowerCase() === "c") {
        e.preventDefault();
        if (latest.current) offset.current = { ...latest.current };
      } else if (e.key === "Enter" && phaseRef.current !== "playing") {
        startRef.current();
      } else if (e.key.toLowerCase() === "d") {
        setShowDebug((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const tracking = link === "open" && airpods === "connected";

  const status =
    link !== "open"
      ? "bridge offline"
      : airpods === "connected"
        ? "airpods connected"
        : `airpods ${airpods}`;

  return (
    <div className={styles.root}>
      <div ref={sceneRef} className={styles.scene}>
        <canvas ref={canvasRef} className={styles.canvas} />
      </div>
      <div ref={dizzyRef} className={styles.dizzy} aria-hidden />
      <div ref={whiteRef} className={styles.whiteout} aria-hidden />

      {banner !== 0 && (
        <div key={banner} className={styles.banner}>
          Rainbow incoming
        </div>
      )}

      <div className={styles.score}>
        <span className={styles.scoreNum}>{score}</span>
        <span className={styles.scoreLabel}>points</span>
        <div className={styles.popups}>
          {popups.map((p) => (
            <span key={p.id} className={p.good ? styles.popGood : styles.popBad}>
              {p.text}
            </span>
          ))}
        </div>
      </div>

      <div ref={timerRef} className={styles.timer} data-low="0">
        {formatTime(ROUND_SECONDS)}
      </div>

      {!tracking && phase !== "over" && (
        <div className={styles.help}>
          {link !== "open" ? (
            <>
              The bridge isn&apos;t running. In a terminal, run <code>pnpm bridge</code>.
            </>
          ) : airpods === "denied" ? (
            <>
              Motion access was denied. Turn on <b>AirPodsBridge</b> in System Settings →
              Privacy &amp; Security → Motion &amp; Fitness, then run <code>pnpm bridge</code>{" "}
              again.
            </>
          ) : airpods === "unavailable" ? (
            <>This Mac doesn&apos;t support headphone motion (needs macOS 14 or later).</>
          ) : (
            <>Put your AirPods in. Tilt your head left and right to dodge.</>
          )}
        </div>
      )}

      {phase === "ready" && (
        <div className={styles.over}>
          <div className={styles.overCard}>
            <div className={styles.overLabel}>Two minutes. Tilt to move.</div>
            <div className={styles.title}>Boss Winter</div>
            <ul className={styles.legend}>
              <li>
                <span className={`${styles.swatch} ${styles.swTime}`} />
                Staying in the game <em>+1 every half second</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swSnow}`} />
                Snowball <em>−3, and it blinds you</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swCoal}`} />
                Coal <em>−10, and it makes you dizzy</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swGold}`} />
                Gold <em>catch it, +5</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swRainbow}`} />
                Rainbow <em>catch it, +10 (fast, and it brings coal)</em>
              </li>
            </ul>
            <button className={styles.button} onClick={start}>
              Start <kbd>enter</kbd>
            </button>
          </div>
        </div>
      )}

      {phase === "over" && (
        <div className={styles.over}>
          <div className={styles.overCard}>
            <div className={styles.overLabel}>Time</div>
            <div className={styles.overScore}>{score}</div>
            <div className={styles.overSub}>
              points · caught {stats.gold} gold and {stats.rainbow} rainbow · took {stats.snow}{" "}
              {stats.snow === 1 ? "snowball" : "snowballs"} and {stats.coal} coal to the face
            </div>
            <button className={styles.button} onClick={start}>
              Play again <kbd>enter</kbd>
            </button>
          </div>
        </div>
      )}

      <div className={styles.footer}>
        <span className={tracking ? styles.dotOk : styles.dotBad} />
        <span>{status}</span>
        <span className={styles.sep}>·</span>
        <button className={styles.link} onClick={recenter}>
          recenter <kbd>space</kbd>
        </button>
        <span className={styles.sep}>·</span>
        <button className={styles.link} onClick={() => setShowDebug((v) => !v)}>
          settings <kbd>d</kbd>
        </button>
      </div>

      {showDebug && (
        <div className={styles.debug}>
          <div ref={readoutRef} className={styles.readout}>
            yaw    0°  pitch    0°  roll    0°
          </div>
          <div className={styles.toggles}>
            {(["yaw", "pitch", "roll"] as Axis[]).map((axis) => (
              <label key={axis} className={styles.toggle}>
                <input
                  type="checkbox"
                  checked={invert[axis]}
                  onChange={(e) => setInvert((v) => ({ ...v, [axis]: e.target.checked }))}
                />
                flip {axis}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
