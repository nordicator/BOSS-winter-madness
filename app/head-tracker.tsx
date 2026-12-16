"use client";

import { useEffect, useRef, useState } from "react";
import { createBulldog } from "./bulldog";
import { createCannons } from "./cannons";
import { createCrowd } from "./crowd";
import { createPlane } from "./plane";
import styles from "./head-tracker.module.css";
import { LANES } from "./winter";

import * as THREE from "three";

const WS_URL = "ws://localhost:8787";
const DEG = 180 / Math.PI;
const SMOOTHING = 0.35; // 0..1, higher = snappier
const ROUND_SECONDS = 45;
// When the rainbow / evil planes first show up, and the gap before a possible repeat.
// Tuned for a 45s round: first one lands 11–32s in, a repeat (50%) comes 8–16s later.
const PLANE_FIRST_MIN = 11;
const PLANE_FIRST_RANGE = 21;
const PLANE_REPEAT_MIN = 8;
const PLANE_REPEAT_RANGE = 8;
const firstPlaneAt = () => PLANE_FIRST_MIN + Math.random() * PLANE_FIRST_RANGE;
const repeatPlaneAt = (now: number) =>
  Math.random() < 0.5 ? now + PLANE_REPEAT_MIN + Math.random() * PLANE_REPEAT_RANGE : Infinity;
const SURVIVE_INTERVAL = 0.5; // +1 point this often just for staying in the game

// What touching each ball does to your score. You don't get anything for dodging.
type Kind = "snow" | "gold" | "coal" | "rainbow" | "ice" | "evil";
const HIT_POINTS: Record<Kind, number> = { snow: -3, coal: -10, gold: 5, rainbow: 10, ice: -5, evil: -15 };
// Super evil snowball: black, glaring, zigzags like the rainbow. Same schedule as the
// rainbow: one guaranteed early-to-mid round, then a 50% chance of another a bit later,
// up to MAX_EVILS per round.
const MAX_EVILS = 3;
const EVIL_WEAVE = 2.5; // side-to-side swing
const EVIL_WEAVE_FREQ = 0.58; // how quickly it switches direction (rainbow is 0.42)
const EVIL_WEAVE_NEAR = 0.5; // fraction of the swing it keeps when it reaches you (rainbow 0.35)
const EVIL_SPEED = 1.1; // × normal speed
const BLACKOUT_SECONDS = 0.9;
const GOLD_CHANCE = 0.12;
const COAL_CHANCE = 0.18;
// Coal gets rarer late in the round (busy screen + dizzy = rough FPS and a hit chain).
// Tapers linearly from COAL_CHANCE at COAL_TAPER_START down to COAL_CHANCE_END.
const COAL_TAPER_START = 22;
const COAL_TAPER_END = 39;
const COAL_CHANCE_END = 0.08;
const coalChanceAt = (t: number) => {
  const k = Math.max(0, Math.min(1, (t - COAL_TAPER_START) / (COAL_TAPER_END - COAL_TAPER_START)));
  return COAL_CHANCE + (COAL_CHANCE_END - COAL_CHANCE) * k;
};
// Ice shards: fast, low, no arc. Phase in after ICE_START seconds up to ICE_MAX_CHANCE.
const ICE_START = 15;
const ICE_RAMP = 22; // seconds to reach ICE_MAX_CHANCE
const ICE_MAX_CHANCE = 0.06;
const ICE_SPEED = 1.25; // × normal speed
// Double shots: two cannons fire together. Phase in after DOUBLE_START.
const DOUBLE_START = 17;
const DOUBLE_RAMP = 24; // seconds to reach DOUBLE_MAX_CHANCE
const DOUBLE_MAX_CHANCE = 0.18;
// Aimed shots: cannons swivel. Some shots go where you are (with a little lead),
// the rest land at a random X, so sitting between lanes is never safe.
const AIM_CHANCE_START = 0.25;
const AIM_CHANCE_END = 0.45;
// Difficulty ramp (t = seconds into the round).
const SPEED_START = 7;
const SPEED_RATE = 0.14;
const SPEED_MAX = 13;
const INTERVAL_START = 1.35;
const INTERVAL_RATE = 0.023;
const INTERVAL_MIN = 0.5;
const speedAt = (t: number) => Math.min(SPEED_MAX, SPEED_START + t * SPEED_RATE);
const intervalAt = (t: number) => Math.max(INTERVAL_MIN, INTERVAL_START - t * INTERVAL_RATE);
// The finale: a snowball big enough to cover all four lanes is lobbed in so it lands
// on you as the clock runs out. You can't steer around it, but you can JUMP it:
// jump (physically, read from the AirPods accelerometer, or ↑ / W) while the JUMP! prompt is up and you leap clean
// over it for GIANT_LEAP points. Mistime it and you're flattened (no penalty).
const GIANT_AT = ROUND_SECONDS - 5.2;
const GIANT_AIR = 2.8; // seconds it hangs in the air (long enough for a 3-2-1 countdown)
const GIANT_RADIUS = 2.6;
const GIANT_LEAP = 20;
// Jump window, as the distance (z) from the ball's center to your face.
const JUMP_WINDOW_FAR = 10.0;
const JUMP_BEAT = 9.4; // where "JUMPPP!" lands, just inside the window
const JUMP_WINDOW_NEAR = 5.2;
const JUMP_GRAVITY = 14;
const SUPER_JUMP_VY = 13; // well-timed: clears the ball
const HOP_VY = 5; // mistimed: a sad little hop
const LEAP_CLEAR_Y = 3.2; // you're over it if you're at least this high
// Real jump, read from the AirPods accelerometer ("up" = vertical acceleration in g,
// gravity removed). Pushing off the ground gives a sharp upward spike; we fire on it
// right away so there's no lag. Re-arms once things settle, with a short cooldown.
const JUMP_ACCEL = 0.45; // g. Lower = more sensitive
const JUMP_REARM_ACCEL = 0.15;
const JUMP_COOLDOWN_MS = 700;
const GIANT_ROLL_SPEED = 9.5;
const GIANT_HIT = 0; // kept for the hit label path; the finale costs nothing
const FINALE_HOLD = 1.4; // seconds to enjoy the splat before the end screen
const MAX_RAINBOWS = 3; // the first one is guaranteed every run
const WINDUP = 0.32; // seconds a cannon visibly winds up before it fires
// Combos: each gold/rainbow caught in a row adds to a bonus pot. The Nth catch adds
// min(COMBO_MAX_STEP, (N - 1) * step). The pot is only banked if you go
// COMBO_WINDOW seconds without catching another one AND without getting hit.
// Getting hit while a combo is live loses the whole pot.
const COMBO_STEP: Record<"gold" | "rainbow", number> = { gold: 1, rainbow: 3 };
const COMBO_MAX_STEP = 5;
const COMBO_WINDOW = 7;

const WHITEOUT_SECONDS = 1; // snowball to the face
const ICE_FX_SECONDS = 1.5; // ice shard to the face: frozen screen that melts away
const DIZZY_SECONDS = 2.4; // coal to the face

type Phase = "ready" | "playing" | "over";
type Popup = { id: number; text: string; good: boolean };
type CenterPop = {
  id: number;
  main: string;
  sub?: string;
  kind: "gold" | "rainbow" | "bank" | "snow" | "coal" | "ice" | "giant" | "evil";
};
type Combo = { count: number; pot: number; expires: number };
type JumpPrompt = "ready" | "3" | "2" | "1" | "jump" | null;
type Stats = Record<Kind | "giant" | "giantDodged", number>;
const NO_STATS: Stats = { snow: 0, coal: 0, gold: 0, rainbow: 0, ice: 0, evil: 0, giant: 0, giantDodged: 0 };

// ---- Ice-on-the-screen effect ----
type IceFx = {
  id: number;
  shards: { points: string; light: number }[];
  cracks: string[];
  drips: { x: number; y: number; delay: number; len: number }[];
};

// Shards splinter out from an impact point; cracks branch from it; drips run down.
// Coordinates are percentages of the screen.
function makeIceFx(): IceFx {
  const ox = 30 + Math.random() * 40;
  const oy = 28 + Math.random() * 30;
  const pt = (a: number, r: number) =>
    `${(ox + Math.cos(a) * r).toFixed(1)},${(oy + Math.sin(a) * r * 1.2).toFixed(1)}`;

  const shards: IceFx["shards"] = [];
  const count = 8 + Math.floor(Math.random() * 4);
  let a = Math.random() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const span = ((Math.PI * 2) / count) * (0.7 + Math.random() * 0.5);
    const r0 = 1 + Math.random() * 3;
    const r1 = 22 + Math.random() * 38;
    const pts = [pt(a, r0)];
    const steps = 3 + Math.floor(Math.random() * 2);
    for (let k = 0; k <= steps; k++) {
      // jagged outer edge
      pts.push(pt(a + (span * k) / steps, r1 * (0.7 + Math.random() * 0.45)));
    }
    pts.push(pt(a + span, r0));
    shards.push({ points: pts.join(" "), light: Math.random() });
    a += ((Math.PI * 2) / count) * (0.9 + Math.random() * 0.2);
  }

  const cracks: string[] = [];
  const crackCount = 9 + Math.floor(Math.random() * 5);
  for (let i = 0; i < crackCount; i++) {
    let ang = Math.random() * Math.PI * 2;
    let x = ox;
    let y = oy;
    const pts = [`${x},${y}`];
    const len = 18 + Math.random() * 40;
    const segs = 5 + Math.floor(Math.random() * 4);
    for (let k = 0; k < segs; k++) {
      ang += (Math.random() - 0.5) * 0.7;
      x += Math.cos(ang) * (len / segs);
      y += Math.sin(ang) * (len / segs) * 1.2;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      // occasional little branch
      if (Math.random() < 0.3) {
        const bAng = ang + (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.6);
        const bl = 3 + Math.random() * 6;
        cracks.push(`${x.toFixed(1)},${y.toFixed(1)} ${(x + Math.cos(bAng) * bl).toFixed(1)},${(y + Math.sin(bAng) * bl * 1.2).toFixed(1)}`);
      }
    }
    cracks.push(pts.join(" "));
  }

  const drips = Array.from({ length: 10 }, () => ({
    x: ox + (Math.random() - 0.5) * 60,
    y: oy + (Math.random() - 0.3) * 40,
    delay: 0.2 + Math.random() * 0.6,
    len: 14 + Math.random() * 26,
  }));

  return { id: Date.now() + Math.random(), shards, cracks, drips };
}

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
  const [banner, setBanner] = useState<{ id: number; text: string; style: "plain" | "rainbow" | "evil" } | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [center, setCenter] = useState<CenterPop | null>(null);
  const [iceFx, setIceFx] = useState<IceFx | null>(null);
  const iceFxRef = useRef(() => {});
  iceFxRef.current = () => {
    const fx = makeIceFx();
    setIceFx(fx);
    window.setTimeout(() => setIceFx((cur) => (cur?.id === fx.id ? null : cur)), ICE_FX_SECONDS * 1000 + 150);
  };
  const [combo, setCombo] = useState<Combo>({ count: 0, pot: 0, expires: 0 });
  const [bestCombo, setBestCombo] = useState(0);
  const comboRef = useRef<Combo>({ count: 0, pot: 0, expires: 0 });
  const bestComboRef = useRef(0);
  const scoreRef = useRef(0);
  const phaseRef = useRef<Phase>("ready");
  const statsRef = useRef<Stats>({ ...NO_STATS });
  const popupId = useRef(0);
  const sceneRef = useRef<HTMLDivElement>(null);
  const whiteRef = useRef<HTMLDivElement>(null);
  const dizzyRef = useRef<HTMLDivElement>(null);
  const resetRef = useRef<() => void>(() => {});
  const rainbowNowRef = useRef<() => void>(() => {});
  const iceNowRef = useRef<() => void>(() => {});
  const evilNowRef = useRef<() => void>(() => {});
  const skipNowRef = useRef<() => void>(() => {});
  const jumpReqRef = useRef(false);
  const jumpDetect = useRef({ armed: true, at: 0, last: 0, peak: 0 });
  const [jumpPrompt, setJumpPrompt] = useState<JumpPrompt>(null);
  const blackRef = useRef<HTMLDivElement>(null);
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
            if (typeof msg.up === "number") {
              const up: number = msg.up;
              const j = jumpDetect.current;
              j.last = up;
              j.peak = Math.max(j.peak * 0.97, up);
              const now = performance.now();
              if (j.armed && up > JUMP_ACCEL && now - j.at > JUMP_COOLDOWN_MS) {
                j.armed = false;
                j.at = now;
                jumpReqRef.current = true;
              } else if (!j.armed && Math.abs(up) < JUMP_REARM_ACCEL && now - j.at > 250) {
                j.armed = true;
              }
            }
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
    setCenter(null);
    comboRef.current = { count: 0, pot: 0, expires: 0 };
    setCombo({ count: 0, pot: 0, expires: 0 });
    bestComboRef.current = 0;
    setBestCombo(0);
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

  const showBanner = (text: string, style: "plain" | "rainbow" | "evil" = "plain") => {
    const id = Date.now() + Math.random();
    setBanner({ id, text, style });
    window.setTimeout(() => setBanner((b) => (b?.id === id ? null : b)), 1800);
  };
  const showBannerRef = useRef(showBanner);
  showBannerRef.current = showBanner;

  const showCenter = (pop: Omit<CenterPop, "id">) => {
    const id = Date.now() + Math.random();
    setCenter({ id, ...pop });
    window.setTimeout(() => setCenter((c) => (c?.id === id ? null : c)), 1300);
  };
  const showCenterRef = useRef(showCenter);
  showCenterRef.current = showCenter;

  // Catching gold/rainbow: base points now, and grow the combo pot.
  const catchGood = (kind: "gold" | "rainbow") => {
    const c = comboRef.current;
    c.count += 1;
    c.pot += Math.min(COMBO_MAX_STEP, (c.count - 1) * COMBO_STEP[kind]);
    c.expires = performance.now() + COMBO_WINDOW * 1000;
    if (c.count > bestComboRef.current) {
      bestComboRef.current = c.count;
      setBestCombo(c.count);
    }
    setCombo({ ...c });
    addPoints(HIT_POINTS[kind]);
    showCenter({
      main: `+${HIT_POINTS[kind]}`,
      sub: c.count > 1 ? `Combo ×${c.count}  ·  bonus ${c.pot} at stake` : undefined,
      kind,
    });
  };

  const clearCombo = () => {
    comboRef.current = { count: 0, pot: 0, expires: 0 };
    setCombo({ count: 0, pot: 0, expires: 0 });
  };

  // Survived the window (or time ran out): bank the pot.
  const cashCombo = () => {
    const c = comboRef.current;
    if (c.count >= 2 && c.pot > 0) {
      addPoints(c.pot);
      showCenter({ main: `+${c.pot}`, sub: `Combo ×${c.count} banked`, kind: "bank" });
    }
    clearCombo();
  };

  // Called every frame: bank the combo once its window runs out.
  const tickCombo = () => {
    const c = comboRef.current;
    if (c.count > 0 && performance.now() >= c.expires) cashCombo();
  };

  // Something bad to the face: show what it cost, and the combo pot is lost.
  const HIT_LABEL = { snow: "Splat!", coal: "Coal!", ice: "Brain freeze!", giant: "Flattened!", evil: "EVIL!" } as const;
  const takeHit = (kind: "snow" | "coal" | "ice" | "giant" | "evil") => {
    const c = comboRef.current;
    const lost = c.count >= 2 ? c.pot : 0;
    const count = c.count;
    clearCombo();
    const loss = kind === "giant" ? GIANT_HIT : HIT_POINTS[kind];
    addPoints(loss);
    showCenter({
      main: `${loss}`.replace("-", "−"),
      sub: lost > 0 ? `Combo ×${count} lost  ·  ${lost} bonus gone` : HIT_LABEL[kind],
      kind,
    });
  };
  const comboFnsRef = useRef({ catchGood, cashCombo, takeHit, tickCombo });
  comboFnsRef.current = { catchGood, cashCombo, takeHit, tickCombo };

  // Bulldog, balls, hit effects, and the game loop.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dog = createBulldog(canvas);
    const scene = dog.scene;

    // ---- Materials ----
    const snowGeo = new THREE.SphereGeometry(0.36, 20, 14);
    const snowMat = new THREE.MeshStandardMaterial({ color: 0xf7fbff, roughness: 0.45 });
    // Dark back-face shell around snowballs so they pop against the white snow and sky.
    const outlineMat = new THREE.MeshBasicMaterial({ color: 0x2b3a4d, side: THREE.BackSide });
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
    const iceGeo = new THREE.IcosahedronGeometry(0.27, 0);
    const iceMat = new THREE.MeshPhysicalMaterial({
      color: 0xbfe6ff,
      emissive: 0x5fb0ff,
      emissiveIntensity: 0.45,
      roughness: 0.08,
      clearcoat: 1,
      flatShading: true,
      transparent: true,
      opacity: 0.92,
    });
    const evilMat = new THREE.MeshPhysicalMaterial({
      color: 0x0d0b12,
      emissive: 0x2a0636,
      emissiveIntensity: 0.5,
      roughness: 0.35,
      clearcoat: 0.7,
      clearcoatRoughness: 0.25,
    });
    const evilEyeMat = new THREE.MeshBasicMaterial({ color: 0xff2a2a });
    const evilBrowMat = new THREE.MeshBasicMaterial({ color: 0x050407 });
    const evilHaloMat = new THREE.MeshBasicMaterial({
      color: 0x4a0f66,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    const evilEyeGeo = new THREE.SphereGeometry(0.06, 12, 8);
    const evilBrowGeo = new THREE.BoxGeometry(0.16, 0.035, 0.03);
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
        const { halfW, halfH } = dog.hit;
        const off = new THREE.Vector3(
          (Math.random() - 0.5) * halfW * 1.2 + side * halfW * 0.2,
          dog.hit.y + halfH * (0.45 + Math.random() * 0.45),
          0.1 + Math.random() * 0.4,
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
      dropY: number; // rainbow starts high (dropped from the plane) and eases down to the normal arc
      aimX: number; // straight shots travel from baseX (the muzzle) to aimX at z=0
      arcScale: number; // 1 = normal lob, small = flat and low (ice)
      weaveFreq: number;
      weaveNear: number;
    };
    const balls: Ball[] = [];
    const cannons = createCannons(scene);
    const plane = createPlane(scene);
    const evilPlane = createPlane(scene, { evil: true });
    const crowd = createCrowd(scene);
    // Shots that are winding up in a cannon and will fire shortly.
    type Pending = { kind: Kind; lane: number; speed: number; t: number; aimX: number };

    // The finisher: one giant snowball lobbed in from behind the cannons, then rolling at you.
    type Giant = {
      group: THREE.Group;
      stage: "air" | "roll";
      t: number;
      x: number;
      y: number;
      z: number;
      prevZ: number;
      bounce: number;
      resolved: boolean; // hit or dodge has been scored
    };
    let giant: Giant | null = null;
    let giantDone = false;
    let finaleHold = 0;
    let jumpY = 0;
    let jumpVy = 0;
    let prompt: JumpPrompt = null;
    const setPrompt = (p: JumpPrompt) => {
      if (p !== prompt) {
        prompt = p;
        setJumpPrompt(p);
      }
    };
    let iceTimer = 0; // seconds of frozen, blurry view left
    let blackout = 0; // evil snowball ink splat
    let shake = 0;
    const pending: Pending[] = [];
    let spawnIn = 1.1;
    let elapsed = 0;
    let surviveAcc = 0;
    let rainbows = 0;
    let nextRainbowAt = firstPlaneAt();
    let evils = 0;
    let nextEvilAt = firstPlaneAt();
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
      pending.length = 0;
      if (giant) scene.remove(giant.group);
      giant = null;
    };
    const clearEffects = () => {
      for (const p of particles) scene.remove(p.mesh);
      particles.length = 0;
      for (const sp of splats) scene.remove(sp.mesh);
      splats.length = 0;
      whiteout = 0;
      dizzy = 0;
      iceTimer = 0;
      blackout = 0;
    };

    const freeLane = () => {
      const open = [0, 1, 2, 3].filter(
        (lane) =>
          !balls.some((ball) => ball.lane === lane && ball.travel < 7) &&
          !pending.some((p) => p.lane === lane),
      );
      const pool = open.length > 0 ? open : [0, 1, 2, 3];
      return pool[Math.floor(Math.random() * pool.length)];
    };

    const rainbowVisual = () => {
      const group = new THREE.Group();
      const core = new THREE.Mesh(rainbowGeo, rainbowMat);
      core.castShadow = true;
      const halo = new THREE.Mesh(haloGeo, rainbowHaloMat);
      group.add(core, halo);
      return { group, halo };
    };

    const evilVisual = () => {
      const group = new THREE.Group();
      const core = new THREE.Mesh(snowGeo, evilMat);
      core.scale.setScalar(1.1);
      core.castShadow = true;
      const lump = new THREE.Mesh(snowGeo, evilMat);
      lump.scale.setScalar(0.62);
      lump.position.set(0.16, 0.18, 0.08);
      // Angry face looking at the player (-Z).
      const face = new THREE.Group();
      for (const sx of [-1, 1]) {
        const eye = new THREE.Mesh(evilEyeGeo, evilEyeMat);
        eye.position.set(sx * 0.13, 0.06, -0.37);
        eye.scale.set(1, 0.7, 0.6);
        const brow = new THREE.Mesh(evilBrowGeo, evilBrowMat);
        brow.position.set(sx * 0.13, 0.16, -0.38);
        brow.rotation.z = sx * 0.45;
        face.add(eye, brow);
      }
      const halo = new THREE.Mesh(haloGeo, evilHaloMat);
      group.add(core, lump, face, halo);
      return { group, halo };
    };

    const makeBall = (
      kind: Kind,
      lane: number,
      speed: number,
      weave = 0,
      opts: { phase?: number; dropY?: number; startX?: number; aimX?: number } = {},
    ) => {
      let group = new THREE.Group();
      let radius = 0.36;
      let halo: THREE.Mesh | undefined;
      if (kind === "gold") {
        const core = new THREE.Mesh(goldGeo, goldMat);
        core.castShadow = true;
        group.add(core, new THREE.Mesh(haloGeo, haloMat));
        radius = 0.38;
      } else if (kind === "rainbow") {
        const v = rainbowVisual();
        group = v.group;
        halo = v.halo;
        radius = 0.4;
      } else if (kind === "coal") {
        const main = new THREE.Mesh(coalGeo, coalMat);
        const lump = new THREE.Mesh(coalGeo, coalMat);
        lump.scale.setScalar(0.6);
        lump.position.set(-0.14, 0.12, 0.05);
        main.castShadow = true;
        group.add(main, lump);
        radius = 0.34;
      } else if (kind === "evil") {
        const v = evilVisual();
        group = v.group;
        halo = v.halo;
        radius = 0.42;
      } else if (kind === "ice") {
        const shard = new THREE.Mesh(iceGeo, iceMat);
        shard.scale.set(1, 1.35, 1);
        shard.castShadow = true;
        group.add(shard);
        radius = 0.28;
      } else {
        const main = new THREE.Mesh(snowGeo, snowMat);
        const lump = new THREE.Mesh(snowGeo, snowMat);
        lump.scale.setScalar(0.68);
        lump.position.set(0.12, 0.1, -0.06);
        main.castShadow = true;
        // Outline: slightly bigger inside-out copies drawn in a dark color.
        const mainLine = new THREE.Mesh(snowGeo, outlineMat);
        mainLine.scale.setScalar(1.1);
        const lumpLine = new THREE.Mesh(snowGeo, outlineMat);
        lumpLine.scale.setScalar(0.68 * 1.13);
        lumpLine.position.copy(lump.position);
        group.add(main, lump, mainLine, lumpLine);
      }
      // Cannon shots leave from the muzzle and fly toward their aim point.
      const baseX = opts.startX ?? (weave > 0 ? LANES[lane] * 0.35 : LANES[lane]);
      const scale = kind === "snow" ? 0.85 + Math.random() * 0.15 : 1;
      group.scale.setScalar(scale);
      // Evil never tumbles: it keeps glaring at you.
      if (kind === "evil") group.rotation.set(0, 0, 0);
      else group.rotation.set(Math.random() * 6, Math.random() * 6, 0);
      group.position.set(baseX, 1.3, 20);
      scene.add(group);
      balls.push({
        kind,
        group,
        lane,
        x: baseX,
        baseX,
        weave,
        phase: opts.phase ?? Math.random() * Math.PI * 2,
        speed,
        travel: 0,
        prevZ: 20,
        radius: radius * scale,
        spin:
          kind === "evil"
            ? new THREE.Vector3(0, 0, 0)
            : new THREE.Vector3(4 + Math.random() * 4, (Math.random() - 0.5) * 3, 0),
        halo,
        dropY: opts.dropY ?? 0,
        aimX: opts.aimX ?? baseX,
        arcScale: kind === "ice" ? 0.3 : 1,
        weaveFreq: kind === "evil" ? EVIL_WEAVE_FREQ : 0.42,
        weaveNear: kind === "evil" ? EVIL_WEAVE_NEAR : 0.35,
      });
    };

    // Where a shot should land. Bad stuff is often aimed at you (with a little lead);
    // gold always goes somewhere random so you have to go get it.
    const pickAim = (kind: Kind) => {
      const ramp = Math.min(1, elapsed / 90);
      const aimChance = AIM_CHANCE_START + (AIM_CHANCE_END - AIM_CHANCE_START) * ramp;
      let x: number;
      if (kind !== "gold" && Math.random() < aimChance) {
        const lead = Math.max(-1, Math.min(1, dogVel * 0.25));
        x = dogX + lead + (Math.random() - 0.5) * 0.6;
      } else {
        x = (Math.random() * 2 - 1) * X_LIMIT;
      }
      return Math.max(-X_LIMIT - 0.2, Math.min(X_LIMIT + 0.2, x));
    };

    // Queue a shot: the lane's cannon swivels to aim and winds up, then fires.
    const launch = (kind: Kind, lane: number, speed: number, aimX = pickAim(kind)) => {
      pending.push({ kind, lane, speed, t: WINDUP, aimX });
      cannons.windup(lane, aimX);
    };

    const pickKind = (): Kind => {
      const iceChance = elapsed < ICE_START ? 0 : Math.min(ICE_MAX_CHANCE, ((elapsed - ICE_START) / ICE_RAMP) * ICE_MAX_CHANCE);
      const coalChance = coalChanceAt(elapsed);
      const roll = Math.random();
      if (roll < GOLD_CHANCE) return "gold";
      if (roll < GOLD_CHANCE + coalChance) return "coal";
      // At most one ice shard on its way at a time.
      const iceLive = balls.some((b) => b.kind === "ice") || pending.some((p) => p.kind === "ice");
      if (!iceLive && roll < GOLD_CHANCE + coalChance + iceChance) return "ice";
      return "snow";
    };

    const spawn = (speed: number, lane = freeLane()) => {
      // When it's due, the villain plane comes instead (never alongside the rainbow plane).
      if (
        evils < MAX_EVILS &&
        elapsed >= nextEvilAt &&
        ROUND_SECONDS - elapsed > 8 &&
        !plane.busy() &&
        !balls.some((b) => b.kind === "evil" || b.kind === "rainbow") &&
        spawnEvil(speed)
      ) {
        evils += 1;
        nextEvilAt = repeatPlaneAt(elapsed);
        return;
      }
      launch(pickKind(), lane, speed);
      // Sometimes a second cannon fires at the same time.
      const doubleChance =
        elapsed < DOUBLE_START ? 0 : Math.min(DOUBLE_MAX_CHANCE, ((elapsed - DOUBLE_START) / DOUBLE_RAMP) * DOUBLE_MAX_CHANCE);
      if (Math.random() < doubleChance) {
        const others = [0, 1, 2, 3].filter((l) => l !== lane && !pending.some((p) => p.lane === l));
        if (others.length) {
          const kind = pickKind();
          launch(kind === "gold" ? "snow" : kind, others[Math.floor(Math.random() * others.length)], speed * (0.92 + Math.random() * 0.12));
        }
      }
    };

    // ---- Giant finisher ----
    const launchGiant = () => {
      const group = new THREE.Group();
      const core = new THREE.Mesh(snowGeo, snowMat);
      core.scale.setScalar(GIANT_RADIUS / 0.36);
      core.castShadow = true;
      group.add(core);
      // Lumpy packed-snow look
      for (let i = 0; i < 9; i++) {
        const lump = new THREE.Mesh(snowGeo, snowMat);
        const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        lump.position.copy(dir.multiplyScalar(GIANT_RADIUS * 0.82));
        lump.scale.setScalar((GIANT_RADIUS / 0.36) * (0.28 + Math.random() * 0.18));
        lump.castShadow = true;
        group.add(lump);
      }
      const x = 0; // dead center: it covers every lane
      group.position.set(x, 0, 34);
      scene.add(group);
      giant = { group, stage: "air", t: 0, x, y: GIANT_RADIUS, z: 34, prevZ: 34, bounce: 0, resolved: false };
      showBannerRef.current("THE BIG ONE");
    };

    const giantBurst = (at: THREE.Vector3, count: number) =>
      emit(at, [snowMat], count, { speed: 5, up: 3, back: 2.5, gravity: 9, life: 1.4, size: 2.2 });

    const hz0 = () => dog.hit.z;
    const updateGiant = (dt: number) => {
      const g = giant;
      if (!g) return;
      const AIR = GIANT_AIR;
      const Z0 = 34;
      const ZL = 13;
      if (g.stage === "air") {
        g.t += dt;
        const k = Math.min(1, g.t / AIR);
        g.z = Z0 + (ZL - Z0) * k;
        g.y = GIANT_RADIUS + Math.sin(k * Math.PI) * 10;
        g.group.rotation.x -= dt * 2;
        if (k >= 1) {
          g.stage = "roll";
          g.y = GIANT_RADIUS;
          g.bounce = 0.6;
          shake = 1;
          giantBurst(new THREE.Vector3(g.x, 0.3, g.z), 40);
          crowd.react("bad");
        }
      } else {
        g.z -= GIANT_ROLL_SPEED * dt;
        g.bounce = Math.max(0, g.bounce - dt * 1.2);
        g.y = GIANT_RADIUS + Math.abs(Math.sin(g.z * 1.4)) * g.bounce * 0.5;
        g.group.rotation.x -= (GIANT_ROLL_SPEED / GIANT_RADIUS) * dt;
        shake = Math.max(shake, 0.18); // the ground rumbles while it rolls
        if (Math.random() < 0.5) {
          emit(new THREE.Vector3(g.x + (Math.random() - 0.5) * GIANT_RADIUS * 1.6, 0.1, g.z + GIANT_RADIUS * 0.6), [snowMat], 1, {
            speed: 1.2, up: 1.4, back: -1.5, gravity: 7, life: 0.7, size: 1,
          });
        }
      }
      g.group.position.set(g.x, g.y, g.z);

      // Jump prompt: get ready while it's in the air, JUMP! inside the window.
      if (!g.resolved) {
        const d = g.z - hz0();
        // Seconds until the beat, timed off the ball's actual flight so it's exact.
        const toBeat =
          g.stage === "air"
            ? AIR - g.t + (ZL - hz0() - JUMP_BEAT) / GIANT_ROLL_SPEED
            : (d - JUMP_BEAT) / GIANT_ROLL_SPEED;
        if (g.stage === "roll" && d <= JUMP_WINDOW_FAR && d >= JUMP_WINDOW_NEAR) setPrompt("jump");
        else if (g.stage === "roll" && d < JUMP_WINDOW_NEAR) setPrompt(null);
        else if (toBeat > 3) setPrompt("ready");
        else setPrompt(String(Math.max(1, Math.ceil(toBeat))) as "3" | "2" | "1");
      }

      const hz = dog.hit.z;
      const airborne = jumpY >= LEAP_CLEAR_Y;
      // Leapt it: you're up high as it rolls under you.
      if (g.stage === "roll" && !g.resolved && airborne && g.z <= hz) {
        g.resolved = true;
        setPrompt(null);
        statsRef.current.giantDodged += 1;
        crowd.react("good");
        addPointsRef.current(GIANT_LEAP);
        showCenterRef.current({ main: `+${GIANT_LEAP}`, sub: "Leaped the big one!", kind: "rainbow" });
        finaleHold = FINALE_HOLD + 0.6;
      }
      // Flattened: you're still low when its front reaches you.
      if (g.stage === "roll" && !g.resolved && !airborne && g.z - GIANT_RADIUS * 0.75 <= hz) {
        g.resolved = true;
        setPrompt(null);
        statsRef.current.giant += 1;
        crowd.react("bad");
        dog.impact(2.6, 1);
        giantBurst(new THREE.Vector3(dog.hit.x, dog.hit.y, dog.hit.z + 0.5), 90);
        giantBurst(new THREE.Vector3(dog.hit.x - 2, 1, dog.hit.z + 1), 40);
        giantBurst(new THREE.Vector3(dog.hit.x + 2, 1, dog.hit.z + 1), 40);
        addSplats(1);
        addSplats(-1);
        whiteout = WHITEOUT_SECONDS * 2.2;
        shake = 1.6;
        jumpY = 0;
        jumpVy = 0;
        finaleHold = FINALE_HOLD;
        showCenterRef.current({ main: "SPLAT", sub: "That's the round!", kind: "giant" });
        clearBalls(); // removes the giant and anything else still flying
        return;
      }
      g.prevZ = g.z;
      // Keep rolling past you, then clean up.
      if (g.z < -6) {
        scene.remove(g.group);
        giant = null;
      }
    };

    // The villain plane drops the super evil snowball, which then zigzags at you.
    const spawnEvil = (speed: number) => {
      const lane = Math.floor(Math.random() * 4);
      const phase = Math.random() * Math.PI * 2;
      const startX = Math.max(-X_LIMIT, Math.min(X_LIMIT, LANES[lane] * 0.35 + Math.sin(phase) * EVIL_WEAVE));
      const held = evilVisual().group;
      const ok = evilPlane.launch({
        dropX: startX,
        held,
        onDrop: (at) => {
          if (phaseRef.current !== "playing") return;
          makeBall("evil", lane, speed * EVIL_SPEED, EVIL_WEAVE, { phase, dropY: at.y });
        },
      });
      if (ok) showBannerRef.current("Evil incoming", "evil");
      return ok;
    };

    // A rainbow is fast and weaves across the field. The bulldog pilot flies over and drops it.
    const spawnRainbow = (speed: number) => {
      const lane = Math.floor(Math.random() * 4);
      const weave = 2.3;
      const phase = Math.random() * Math.PI * 2;
      // Where the weave puts it at the start, so the plane drops it right there.
      const startX = Math.max(-X_LIMIT, Math.min(X_LIMIT, LANES[lane] * 0.35 + Math.sin(phase) * weave));
      const held = rainbowVisual().group;
      const ok = plane.launch({
        dropX: startX,
        held,
        onDrop: (at) => {
          if (phaseRef.current !== "playing") return;
          makeBall("rainbow", lane, speed * 1.3, weave, { phase, dropY: at.y });
        },
      });
      if (ok) showBannerRef.current("Rainbow incoming", "rainbow");
      return ok;
    };

    // Precompile shaders for things that otherwise first appear mid-game (the plane,
    // the rainbow, coal, gold, hit particles). Compiling on first sight caused a hitch.
    {
      const warm = new THREE.Group();
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material) => warm.add(new THREE.Mesh(geo, mat));
      add(snowGeo, snowMat);
      add(snowGeo, outlineMat);
      add(goldGeo, goldMat);
      add(haloGeo, haloMat);
      add(coalGeo, coalMat);
      add(iceGeo, iceMat);
      warm.add(evilVisual().group);
      add(chunkGeo, iceMat);
      add(chunkGeo, emberMat);
      add(splatGeo, snowMat);
      for (const m of hueMats) add(chunkGeo, m);
      warm.add(rainbowVisual().group);
      warm.position.set(0, -50, 0);
      scene.add(warm);
      plane.setWarm(true);
      evilPlane.setWarm(true);
      dog.warmup();
      plane.setWarm(false);
      evilPlane.setWarm(false);
      scene.remove(warm);
    }

    // Debug: send the rainbow plane right now (only while a round is running).
    rainbowNowRef.current = () => {
      if (phaseRef.current !== "playing") return;
      spawnRainbow(speedAt(elapsed));
    };

    // Debug: fire a super evil snowball right now.
    // Debug: fast-forward to 8 seconds before the big one (score unchanged).
    skipNowRef.current = () => {
      if (phaseRef.current !== "playing") return;
      elapsed = Math.max(elapsed, GIANT_AT - 8);
    };

    evilNowRef.current = () => {
      if (phaseRef.current !== "playing") return;
      spawnEvil(speedAt(elapsed));
    };

    // Debug: fire an ice shard straight at you right now.
    iceNowRef.current = () => {
      if (phaseRef.current !== "playing") return;
      launch("ice", freeLane(), speedAt(elapsed), dogX);
    };

    resetRef.current = () => {
      clearBalls();
      plane.cancel();
      evilPlane.cancel();
      clearEffects();
      spawnIn = 1;
      elapsed = 0;
      surviveAcc = 0;
      rainbows = 0;
      nextRainbowAt = firstPlaneAt();
      evils = 0;
      nextEvilAt = firstPlaneAt();
      giantDone = false;
      finaleHold = 0;
      jumpY = 0;
      jumpVy = 0;
      setPrompt(null);
      shake = 0;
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
      crowd.react(ball.kind === "gold" || ball.kind === "rainbow" ? "good" : "bad");
      if (ball.kind === "gold" || ball.kind === "rainbow") {
        comboFnsRef.current.catchGood(ball.kind);
      } else {
        comboFnsRef.current.takeHit(ball.kind);
      }
      if (ball.kind === "snow") {
        dog.impact(1, -side);
        emit(at, [snowMat], 26, { speed: 3.2, up: 1.6, back: 2.2, gravity: 9, life: 1.1, size: 1.3 });
        addSplats(side);
        whiteout = WHITEOUT_SECONDS;
      } else if (ball.kind === "coal") {
        dog.impact(0.85, -side);
        emit(at, [coalMat, coalMat, emberMat], 18, { speed: 3, up: 1.2, back: 1.8, gravity: 9, life: 1, size: 1.1 });
        dizzy = DIZZY_SECONDS;
      } else if (ball.kind === "evil") {
        dog.impact(1.3, -side);
        emit(at, [evilMat, coalMat, evilHaloMat], 34, { speed: 3.8, up: 1.6, back: 2.4, gravity: 8, life: 1.2, size: 1.3 });
        blackout = BLACKOUT_SECONDS;
        shake = Math.max(shake, 0.7);
      } else if (ball.kind === "ice") {
        dog.impact(0.7, -side);
        emit(at, [iceMat], 22, { speed: 3.6, up: 1.4, back: 2, gravity: 9, life: 0.9, size: 0.9 });
        iceTimer = ICE_FX_SECONDS;
        iceFxRef.current();
      } else if (ball.kind === "gold") {
        emit(at, [goldMat], 20, { speed: 2.4, up: 2.2, back: 0.6, gravity: 3, life: 0.9, size: 0.8 });
      } else {
        emit(at, hueMats, 42, { speed: 3.4, up: 2.6, back: 0.8, gravity: 2.5, life: 1.4, size: 0.9 });
      }
    };

    // f = dizziness 0..1, sh = screen shake 0..~1.4, ice = frozen view 0..1
    const setSceneFx = (f: number, sh = 0, ice = 0) => {
      const el = sceneRef.current;
      const tint = dizzyRef.current;
      if (f > 0.001 || sh > 0.01 || ice > 0.001) {
        if (el) {
          const jx = (Math.random() - 0.5) * 14 * sh;
          const jy = (Math.random() - 0.5) * 10 * sh;
          // Frozen view wobbles slowly like looking through warped ice.
          const iceWarp = Math.sin(time * 3.1) * 0.8 * ice;
          el.style.transform = `translate(${(jx + iceWarp * 4).toFixed(1)}px, ${jy.toFixed(1)}px) rotate(${(Math.sin(time * 1.6) * 2.6 * f + iceWarp * 0.6).toFixed(2)}deg) scale(${1 + 0.06 * f + 0.02 * Math.min(1, sh) + 0.03 * ice})`;
          const filters: string[] = [];
          // (Ice deliberately adds no CSS filters: filtering the canvas every frame is costly.)
          if (f > 0.001) {
            // (No blur: a full-screen blur on the canvas every frame is what tanks FPS.)
            filters.push(`hue-rotate(${(Math.sin(time * 1.1) * 45 * f).toFixed(1)}deg)`);
            filters.push(`saturate(${(1 + 0.5 * f).toFixed(3)})`);
          }
          el.style.filter = filters.join(" ");
        }
        if (tint) {
          tint.style.opacity = String(0.45 * f);
          tint.style.visibility = f > 0.001 ? "visible" : "hidden";
        }
        dizzyShown = true;
      } else if (dizzyShown) {
        if (el) {
          el.style.transform = "";
          el.style.filter = "";
        }
        if (tint) {
          tint.style.opacity = "0";
          tint.style.visibility = "hidden";
        }
        dizzyShown = false;
      }
    };

    let raf = 0;
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.05, (now - last) / 1000));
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
            `roll ${(s.roll * DEG).toFixed(0).padStart(4)}°  ` +
            `up ${jumpDetect.current.last.toFixed(2).padStart(5)}g (peak ${jumpDetect.current.peak.toFixed(2)})`;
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
      // Jumping only does anything during the finale.
      if (jumpReqRef.current) {
        jumpReqRef.current = false;
        if (giant && !giant.resolved && jumpY === 0) {
          jumpVy = prompt === "jump" ? SUPER_JUMP_VY : HOP_VY;
        }
      }
      if (jumpY > 0 || jumpVy > 0) {
        jumpVy -= JUMP_GRAVITY * dt;
        jumpY = Math.max(0, jumpY + jumpVy * dt);
        if (jumpY === 0) jumpVy = 0;
      }
      dog.setPosition(dogX, jumpY);
      dog.setCameraLift(jumpY * 0.75);
      // Bank into the motion like a sled, and turn the head slightly toward travel.
      const bank = Math.max(-0.5, Math.min(0.5, dogVel * -0.07)) + Math.sin(time * 3.3) * 0.3 * dz;
      const turn = Math.max(-0.35, Math.min(0.35, dogVel * 0.04)) + Math.sin(time * 1.9) * 0.22 * dz;
      dog.setPose(turn, 0, bank);

      dog.tickWorld(dt);
      cannons.update(dt, dogX);
      crowd.update(dt, dogX);
      plane.update(dt);
      evilPlane.update(dt);
      updateParticles(dt);
      updateSplats(dt, dogX);
      rainbowTex.offset.x = (rainbowTex.offset.x + dt * 0.6) % 1;
      rainbowHaloMat.color.setHSL((time * 0.5) % 1, 0.9, 0.65);
      evilEyeMat.color.setRGB(1, 0.12 + Math.max(0, Math.sin(time * 6)) * 0.25, 0.12);
      evilHaloMat.opacity = 0.22 + Math.sin(time * 5) * 0.08;

      if (whiteRef.current) {
        const w = whiteout / WHITEOUT_SECONDS;
        whiteRef.current.style.opacity = (Math.pow(Math.min(1, w), 1.4) * 0.88).toFixed(3);
      }
      shake = Math.max(0, shake - dt * 2.2);
      blackout = Math.max(0, blackout - dt);
      if (blackRef.current) {
        blackRef.current.style.opacity = (Math.pow(blackout / BLACKOUT_SECONDS, 1.3) * 0.88).toFixed(3);
      }
      iceTimer = Math.max(0, iceTimer - dt);
      // Stays thick for the first half, then thaws out.
      const iceAmt = Math.min(1, (iceTimer / ICE_FX_SECONDS) * 1.8);
      setSceneFx(dz, shake, iceAmt * iceAmt);

      if (phaseRef.current === "playing") {
        elapsed += dt;
        const left = ROUND_SECONDS - elapsed;
        if (timerRef.current) {
          timerRef.current.textContent = formatTime(left);
          timerRef.current.dataset.low = left <= 10 ? "1" : "0";
        }
        // Don't end mid-finale: hold at 0:00 until the big one lands and the splat plays out.
        finaleHold = Math.max(0, finaleHold - dt);
        const finalePending = (giantDone && giant !== null) || finaleHold > 0;
        if (left <= 0 && !finalePending) {
          phaseRef.current = "over";
          comboFnsRef.current.cashCombo(); // bank any combo still running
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

        const speed = speedAt(elapsed);

        // The finisher. Regular fire pauses while it's in play so it's the focus.
        if (!giantDone && elapsed >= GIANT_AT) {
          giantDone = true;
          launchGiant();
        }
        updateGiant(dt);

        spawnIn -= dt;
        if (spawnIn <= 0 && giantDone) spawnIn = 0.3; // no more regular fire once the finale starts
        if (spawnIn <= 0) {
          if (
            rainbows < MAX_RAINBOWS &&
            elapsed >= nextRainbowAt &&
            ROUND_SECONDS - elapsed > 8 &&
            !evilPlane.busy() &&
            !balls.some((b) => b.kind === "evil") &&
            spawnRainbow(speed)
          ) {
            rainbows += 1;
            nextRainbowAt = repeatPlaneAt(elapsed);
            spawnIn = 1.1; // breathing room after the rainbow wave
          } else {
            spawn(speed);
            spawnIn = intervalAt(elapsed);
          }
        }

        comboFnsRef.current.tickCombo();

        // Fire any cannons that have finished winding up.
        for (let i = pending.length - 1; i >= 0; i--) {
          const p = pending[i];
          p.t -= dt;
          if (p.t <= 0) {
            pending.splice(i, 1);
            cannons.fire(p.lane);
            const speedMul = p.kind === "ice" ? ICE_SPEED : 1;
            makeBall(p.kind, p.lane, p.speed * speedMul, 0, { startX: cannons.muzzleX(p.lane), aimX: p.aimX });
          }
        }

        for (let i = balls.length - 1; i >= 0; i--) {
          const ball = balls[i];
          ball.travel += ball.speed * dt;
          const z = 20 - ball.travel;
          const arc = Math.sin(Math.min(1, ball.travel / 20) * Math.PI) * ball.arcScale;
          if (ball.weave === 0) {
            // Straight shot from the muzzle to its aim point (keeps going past it).
            ball.x = ball.baseX + (ball.aimX - ball.baseX) * (ball.travel / 20);
          } else {
            // Sweep side to side, settling down as it gets close so it's catchable.
            const near = Math.min(1, Math.max(ball.weaveNear, z / 14));
            ball.x = Math.max(
              -X_LIMIT,
              Math.min(X_LIMIT, ball.baseX + Math.sin(ball.travel * ball.weaveFreq + ball.phase) * ball.weave * near),
            );
          }
          const drop = ball.dropY ? (ball.dropY - 1.05) * Math.pow(Math.max(0, 1 - ball.travel / 7), 2) : 0;
          ball.group.position.set(ball.x, 1.05 + arc * 1.35 + drop, z);
          ball.group.rotation.x += ball.spin.x * dt;
          ball.group.rotation.y += ball.spin.y * dt;
          if (ball.halo) ball.halo.scale.setScalar(1 + Math.sin(time * 9) * 0.12);
          if (ball.kind === "evil") {
            ball.group.rotation.z = Math.sin(time * 7) * 0.12; // menacing wobble
            if (Math.random() < 0.45) {
              emit(ball.group.position, [coalMat], 1, { speed: 0.3, up: 0.2, back: -0.6, gravity: 0.4, life: 0.5, size: 0.9 });
            }
          }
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
            // Ellipse matching the head (cheeks included), grown by the ball's size,
            // so a ball clipping the side of the head counts.
            const ex = (ball.x - dog.hit.x) / (dog.hit.halfW + ball.radius * 0.85);
            const ey = (ball.group.position.y - dog.hit.y) / (dog.hit.halfH + ball.radius * 0.85);
            if (ex * ex + ey * ey < 1) {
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
        evilMat, evilEyeMat, evilBrowMat, evilHaloMat, evilEyeGeo, evilBrowGeo,
        snowGeo, snowMat, outlineMat, goldGeo, goldMat, haloGeo, haloMat, coalGeo, coalMat, iceGeo, iceMat,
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
      } else if (e.key === "ArrowUp" || e.key.toLowerCase() === "w") {
        e.preventDefault();
        jumpReqRef.current = true;
      } else if (e.key.toLowerCase() === "r") {
        rainbowNowRef.current();
      } else if (e.key.toLowerCase() === "i") {
        iceNowRef.current();
      } else if (e.key.toLowerCase() === "f") {
        skipNowRef.current();
      } else if (e.key.toLowerCase() === "e") {
        evilNowRef.current();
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
      <div ref={blackRef} className={styles.blackout} aria-hidden />

      {iceFx && (
        <div
          key={iceFx.id}
          className={styles.ice}
          style={{ animationDuration: `${ICE_FX_SECONDS}s` }}
          aria-hidden
        >
          <div className={styles.iceFrost} />
          <svg className={styles.iceGlass} viewBox="0 0 100 100" preserveAspectRatio="none">
            <defs>
              <linearGradient id={`ice-a-${iceFx.id}`} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0" stopColor="#f4fbff" stopOpacity="0.62" />
                <stop offset="0.55" stopColor="#b9def7" stopOpacity="0.38" />
                <stop offset="1" stopColor="#ffffff" stopOpacity="0.55" />
              </linearGradient>
              <linearGradient id={`ice-b-${iceFx.id}`} x1="1" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#dff1ff" stopOpacity="0.5" />
                <stop offset="0.6" stopColor="#a8d4f2" stopOpacity="0.32" />
                <stop offset="1" stopColor="#f6fcff" stopOpacity="0.6" />
              </linearGradient>
            </defs>
            <g className={styles.iceShards}>
              {iceFx.shards.map((sh, i) => (
                <polygon
                  key={i}
                  points={sh.points}
                  fill={`url(#ice-${sh.light > 0.5 ? "a" : "b"}-${iceFx.id})`}
                />
              ))}
            </g>
            <g className={styles.iceCracks}>
              {iceFx.cracks.map((pts, i) => (
                <polyline key={i} points={pts} />
              ))}
            </g>
          </svg>
          {iceFx.drips.map((d, i) => (
            <span
              key={i}
              className={styles.iceDrip}
              style={{
                left: `${d.x}%`,
                top: `${d.y}%`,
                height: `${d.len}px`,
                animationDelay: `${d.delay}s`,
                animationDuration: `${ICE_FX_SECONDS - d.delay + 0.1}s`,
              }}
            />
          ))}
        </div>
      )}

      {combo.count >= 2 && phase === "playing" && (
        <div key={combo.count} className={styles.combo}>
          <span className={styles.comboCount}>×{combo.count}</span>
          <span>combo</span>
          <span className={styles.comboPot}>+{combo.pot} bonus</span>
          <span className={styles.comboBar}>
            <span style={{ animationDuration: `${COMBO_WINDOW}s` }} />
          </span>
        </div>
      )}

      {jumpPrompt && phase === "playing" && (
        <div
          key={jumpPrompt}
          className={
            jumpPrompt === "jump" ? styles.jumpNow : jumpPrompt === "ready" ? styles.jumpReady : styles.jumpCount
          }
        >
          {jumpPrompt === "jump" ? (
            "JUMPPP!"
          ) : jumpPrompt === "ready" ? (
            "Jump in…"
          ) : (
            <>
              <span className={styles.jumpCountLabel}>jump in</span>
              {jumpPrompt}
            </>
          )}
          {jumpPrompt === "ready" && <span className={styles.jumpHint}>get ready to actually jump! (or press ↑)</span>}
        </div>
      )}

      {center && (
        <div key={center.id} className={styles.center} data-kind={center.kind}>
          <div className={styles.centerMain}>{center.main}</div>
          {center.sub && <div className={styles.centerSub}>{center.sub}</div>}
        </div>
      )}

      {banner && (
        <div
          key={banner.id}
          className={
            banner.style === "rainbow" ? styles.banner : banner.style === "evil" ? styles.bannerEvil : styles.bannerPlain
          }
        >
          {banner.text}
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
            <div className={styles.overLabel}>45 seconds. Tilt to move.</div>
            <div className={styles.title}>Boss Winter Madness</div>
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
                <span className={`${styles.swatch} ${styles.swEvil}`} />
                Evil snowball <em>−15, dropped by the villain plane, zigzags at you</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swIce}`} />
                Ice shard <em>−5, fast and low</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swGold}`} />
                Gold <em>catch it, +5</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swRainbow}`} />
                Rainbow <em>catch it, +10 (fast and zigzags)</em>
              </li>
              <li>
                <span className={`${styles.swatch} ${styles.swGiant}`} />
                The big one <em>the finale. Jump for real when it says JUMP! for +20</em>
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
              {stats.snow === 1 ? "snowball" : "snowballs"}, {stats.ice} ice, {stats.coal} coal and {stats.evil} evil to the face
              {stats.giantDodged ? " · leaped the big one!" : stats.giant ? " · flattened by the big one" : ""}
              {bestCombo >= 2 && <> · best combo ×{bestCombo}</>}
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
          <button
            className={styles.debugButton}
            onClick={() => rainbowNowRef.current()}
            disabled={phase !== "playing"}
          >
            Send rainbow plane <kbd>r</kbd>
          </button>
          <button
            className={`${styles.debugButton} ${styles.debugIce}`}
            onClick={() => iceNowRef.current()}
            disabled={phase !== "playing"}
          >
            Send ice shard <kbd>i</kbd>
          </button>
          <button
            className={`${styles.debugButton} ${styles.debugEvil}`}
            onClick={() => evilNowRef.current()}
            disabled={phase !== "playing"}
          >
            Send evil snowball <kbd>e</kbd>
          </button>
          <button
            className={styles.debugButton}
            onClick={() => skipNowRef.current()}
            disabled={phase !== "playing"}
          >
            Skip to the finale <kbd>f</kbd>
          </button>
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
