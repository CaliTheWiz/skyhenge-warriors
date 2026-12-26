/* SKYHENGE WARRIORS / main.ts
   GameManager runs the rules, input, HUD and loop. CameraRig owns the lens. */
import './carry';
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import {
  CAMERA,
  CFG,
  CHASSIS_CONFIGS,
  FACE,
  FLIGHT,
  INPUT_BUFFER,
  LOOK,
  MAX_DT,
  MEDALS,
  MOBILE_GPU,
  STEP,
  TOUCH,
  TAU,
  clamp,
  damp,
  fmtTime,
  lerp,
  noise2,
  rand,
  smooth,
  spring,
  wrapAngle,
  len,
} from './config';
import { TIME, shieldGeometry } from './textures';
import { AudioEngine } from './audio';
import { PropBatch, disposeObject, Hazards, VFXPool, WorldBuilder, _v1, _v2 } from './world';
import { CrystalField, EnergyShield, GhostRacer, PlayerSkiff, SentinelSquad } from './entities';
import { BoardPanel, LeaderboardService, cleanName, suggestCallsign, runId } from './leaderboard';
import { CANYON, CRYSTALS, POSTS, START_Z, riverA } from './layout';
import { Gatekeeper } from './keeper';
import { SkinLocker } from './skins';
import { AetherWarden } from './warden';
import { BOMBS, BombBay } from './ordnance';
import { FoePack } from './foes';
import type { Foe } from './foes';
import { STATE, StateMachine, VIEW } from './state';
import { TOUCH_DEVICE, TouchController } from './touch';
import type {
  FlightInput,
  GameState,
  Outcome,
  ChassisId,
  MedalRule,
  RunResult,
  SpringState,
  Soul,
  PlasmaOrb,
  EnergyRing,
  LaserGate,
  Barrel,
  Missile,
  Shell,
  Bomb,
  Charge,
  BossPart,
  Skin,
  Stage,
  Crystal,
  WardenNode,
  Target,
  WardenPhase,
  FreeCamera,
  RigAxis,
} from './types';
import type { SentinelDrone } from './entities';
import type { BoltPool, SoulPool } from './world';

declare global {
  interface Window {
    /** Test handle. Only test builds set it. */
    game?: GameManager;
  }
}
/** Phone-sized windows, where the title screen folds its panel away. The same query is in style.css. */
const SMALL = matchMedia('(max-width: 768px) and (orientation: portrait), (max-height: 520px) and (orientation: landscape)');
const DEBUG = import.meta.env.MODE === 'test' && location.hash === '#debug';
/** True while the player is typing, so letters in a callsign never reach the game. */
const typing = (e: Event) => e.target instanceof HTMLInputElement && e.target.type !== 'range';
const UPWARD = new THREE.Vector3(0, 1, 0);
const _aim = new THREE.Vector3(), // scratch for aim(), shoot() and bomb(), whose helpers lean on _v1 and _v2
  _nose = new THREE.Vector3();
const DESKTOP_RES = [1, 0.82, 0.66, 0.52]; // internal resolution steps
const CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* =====================================================================
   CAMERA RIG
   Where you look is yours alone: the mouse or thumb turns the view at
   once and nothing else ever does. Everything around it (arm, sway, lens)
   is a critically damped spring, so it has weight but can never wobble.
   ===================================================================== */
/** Smooth noise between -1 and 1, one independent track per axis. */
const wobble = (t: number, i: number) => noise2(t + i * 31.7, i * 9.1) * 2 - 1;
export class CameraRig {
  cam: THREE.PerspectiveCamera;
  game: GameManager;
  s: Record<RigAxis, SpringState>;
  eye: THREE.Vector3;
  look: THREE.Vector3;
  trauma: number;
  kick: number;
  clock: number;
  blend: number;
  endT: number;
  titleAng: number;
  stage: { x: number; y: number; R: number };
  uprightFov: number;
  snap: boolean;
  free: FreeCamera | null;
  dt = 0;
  /** Where the player is looking, in radians. */
  yaw = 0;
  pitch: number = LOOK.start;
  /** The same as a unit vector. */
  readonly aim = new THREE.Vector3(0, 0, -1);

  constructor(camera: THREE.PerspectiveCamera, game: GameManager) {
    this.cam = camera;
    this.game = game;
    const s = () => ({ x: 0, v: 0 });
    this.s = {
      y: s(),
      arm: { x: CAMERA.arm, v: 0 },
      lag: s(),
      lead: s(),
      dip: s(),
      roll: s(),
      fov: { x: CAMERA.fov, v: 0 },
    };
    this.eye = new THREE.Vector3();
    this.look = new THREE.Vector3();
    this.trauma = 0;
    this.kick = 0;
    this.clock = 0;
    this.blend = 1;
    this.endT = 0;
    this.titleAng = 0.6;
    this.stage = { x: 0.5, y: 0.5, R: 13.2 };
    this.uprightFov = 0;
    this.snap = true;
    this.free = null;
  }
  shake(k: number) {
    this.trauma = Math.min(1, k + this.trauma);
  }
  punch(deg: number) {
    this.kick = Math.max(this.kick, deg);
  }
  reset() {
    this.trauma = this.kick = 0;
    this.endT = 0;
    this.snap = true;
    this.yaw = 0;
    this.pitch = LOOK.start;
  }
  /** Turns the view, in radians: right and up are positive. */
  gaze(right: number, up: number) {
    this.yaw = wrapAngle(this.yaw - right);
    this.pitch = clamp(this.pitch + up, LOOK.down, LOOK.up);
  }
  /** Refreshes `aim` from the view angles. */
  sight() {
    const cp = Math.cos(this.pitch);
    return this.aim.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
  }

  /** One spring step, or a jump straight to the target after a cut. */
  ease(o: SpringState, to: number, w: number) {
    if (this.snap) {
      o.x = to;
      o.v = 0;
      return to;
    }
    return spring(o, to, w, this.dt);
  }
  /** Chase, title orbit and finale framing. `rdt` is real time, `sdt` simulated time, so hitstop freezes the arm but not the shake. */
  chase(rdt: number, sdt: number) {
    const g = this.game,
      k = g.skiff,
      C = CAMERA,
      s = this.s,
      P = this.eye,
      L = this.look,
      p = k.view;
    this.clock += rdt;
    this.dt = sdt;
    const speed = Math.max(0, k.fwd),
      low = smooth(14, 4, p.y - k.g);
    this.ease(s.roll, k.roll * C.rollShare, C.rollW);
    this.ease(s.lag, clamp(k.accel * C.lag, C.lagMin, C.lagMax), C.lagW); // boost lag: thrust stretches the arm, braking squeezes it
    this.ease(s.arm, C.arm + k.boostVis * C.armBoost + k.driftVis * C.armDrift, C.armW);
    const slip = k.st.trait === 'glide' ? FLIGHT.slip : 1; // the Manta's long slides show
    this.ease(s.lead, clamp(k.side * C.sway * slip, -C.swayMax * slip, C.swayMax * slip), C.swayW); // the skiff leads a strafe or climb and the lens catches up
    this.ease(s.y, clamp(k.rise * C.sway, -C.swayMax * 0.7, C.swayMax * 0.7), C.swayW);
    this.ease(s.dip, smooth(C.dipFrom, C.dipTo, speed) * low * C.dip, C.dipW); // ground rush: fast and low pulls the lens toward the deck
    const F = this.sight(),
      S = Math.sin(this.yaw),
      Z = Math.cos(this.yaw),
      arm = s.arm.x + s.lag.x,
      up = C.height - s.dip.x + k.boostVis * 0.3 - s.y.x,
      cp = Math.cos(this.pitch);
    // the arm shortens rather than let the lens sink into rock
    const W = g.world;
    let reach = 1;
    for (; reach > 0.3; reach -= 0.1) {
      const a = arm * reach;
      P.set(p.x - F.x * a + S * F.y * up - Z * s.lead.x, p.y - F.y * a + cp * up, p.z - F.z * a + Z * F.y * up + S * s.lead.x);
      if (!W.solid(P.x, P.y - 0.6, P.z) && P.y < W.roof(P.x, P.z, p.y) - 0.7) break;
    }
    const floor = W.ground(P.x, P.z, p.y) + 1.5;
    if (P.y < floor) P.y = floor;
    L.copy(P).addScaledVector(F, 30); // the crosshair is always dead ahead of the lens
    this.snap = false;
    const orbit = this.orbit(rdt, P, L);
    this.apply(rdt, orbit, speed);
  }
  /** Blends toward the orbiting views used by the title, the launch swoop and the finale. Returns how much orbit is in the mix. */
  orbit(rdt: number, P: THREE.Vector3, L: THREE.Vector3) {
    const g = this.game,
      p = g.skiff.view,
      t = this.clock;
    let o = 0,
      ang = 0,
      R = 13,
      up = 3;
    if (g.phase === STATE.TITLE) {
      o = 1;
      ang = this.titleAng = 0.6 + Math.sin(t * 0.16) * 0.42;
      R = this.stage.R;
      up = 2.3 + Math.sin(t * 0.21) * 0.6;
    } else if (this.blend < 1) {
      this.blend = Math.min(1, this.blend + rdt / 0.85);
      o = 1 - smooth(0, 1, this.blend);
      ang = this.titleAng;
      R = 12.5;
      up = 2.1;
    } else if (g.phase === STATE.FINALE || (g.phase === STATE.SUMMARY && g.medal)) {
      this.endT += rdt;
      o = smooth(0, 1.2, this.endT);
      const h = g.warden.home,
        q = smooth(3.0, 4.6, this.endT);
      ang = Math.atan2(p.x - h.x, p.z - h.z) + 0.42 - this.endT * 0.1;
      R = lerp(17, 14, q);
      up = lerp(1.4, 2.6, q);
    }
    if (!o) return 0;
    _v1.set(p.x + Math.sin(ang) * R, p.y + up, p.z + Math.cos(ang) * R);
    _v1.y = Math.max(_v1.y, g.world.ground(_v1.x, _v1.z, p.y + 3) + 1.4);
    P.lerp(_v1, o);
    _v2.set(p.x, p.y + 1.6, p.z);
    if (g.phase === STATE.TITLE) {
      _v2.y -= 1.2; // the skiff itself, not the space above it
    }
    L.lerp(_v2, o);
    if (g.phase === STATE.FINALE) {
      const q = 1 - smooth(3.0, 4.6, this.endT);
      L.lerp(_v2.copy(g.warden.home).lerp(p, 0.34), q * o);
    }
    return o;
  }
  apply(rdt: number, orbit: number, speed: number) {
    const g = this.game,
      k = g.skiff,
      C = CAMERA,
      cam = this.cam,
      P = this.eye,
      L = this.look;
    this.trauma = Math.max(0, this.trauma - rdt * C.shakeDecay);
    const q = this.trauma ** 2 * (CALM ? 0.15 : 1),
      t = performance.now() * 0.024; // squared falloff over smooth noise
    cam.position.copy(P);
    cam.position.x += wobble(t, 1) * q * 0.9;
    cam.position.y += wobble(t, 2) * q * 0.9;
    cam.up.set(0, 1, 0);
    cam.lookAt(L.x + wobble(t, 3) * q * 1.6, L.y + wobble(t, 4) * q * 1.6, L.z);
    cam.rotateZ(this.s.roll.x * (1 - orbit) + wobble(t, 5) * q * 0.07);
    this.kick = damp(this.kick, 0, 5, rdt);
    const wide = C.fov + clamp(speed / k.st.cruise, 0, 1) * C.fovSpeed + k.boostVis * (CALM ? 6 : C.fovBoost) + this.kick,
      chase = Math.max(wide, this.uprightFov + (wide - C.fov) * 0.35), // a phone held upright needs a taller view to see sideways
      title = g.phase === STATE.TITLE || this.blend < 1,
      near = title ? 1 : 0.55;
    cam.fov = spring(this.s.fov, lerp(chase, 46, orbit * near), C.fovW, rdt);
    if (title && orbit > 0.001) {
      const s = this.stage;
      cam.setViewOffset(g.W, g.H, (0.5 - s.x) * g.W * orbit, (0.5 - s.y) * g.H * orbit, g.W, g.H); // slides the skiff into the free part of the title screen
    } else if (cam.view && cam.view.enabled) cam.clearViewOffset();
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }

  /* ---- free camera for photo mode ---- */
  /** The photo camera, which exists only while photo mode is open. */
  private get view(): FreeCamera {
    if (!this.free) throw new Error('Photo camera is not active');
    return this.free;
  }
  detach() {
    const cam = this.cam,
      p = this.game.skiff.view,
      f = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion),
      dist = clamp(cam.position.distanceTo(p), 6, 40),
      pivot = cam.position.clone().addScaledVector(f, dist),
      pose = { yaw: Math.atan2(-f.x, -f.z), pitch: Math.asin(clamp(-f.y, -1, 1)), dist, fov: cam.fov };
    this.free = { ...pose, pivot, now: { ...pose, pivot: pivot.clone() }, last: p.clone(), drag: null };
    return this.free;
  }
  attach(cut: boolean) {
    this.free = null;
    this.s.fov.x = this.cam.fov;
    this.s.fov.v = 0;
    if (cut) this.snap = true;
  }
  turn(dx: number, dy: number) {
    const c = this.view;
    if (c.drag === 'orbit') {
      c.yaw -= dx * 0.0052;
      c.pitch = clamp(c.pitch + dy * 0.0044, -1.25, 1.5);
    } else {
      const k = c.dist * 0.0016;
      this.slide(-dx * k, dy * k, 0);
    }
  }
  zoom(d: number) {
    this.view.fov = clamp(this.view.fov + d * 0.025, 12, 100);
  }
  slide(right: number, up: number, ahead: number) {
    const c = this.view,
      cy = Math.cos(c.yaw),
      sy = Math.sin(c.yaw),
      cp = Math.cos(c.pitch),
      sp = Math.sin(c.pitch);
    c.pivot.x += cy * right - sy * cp * ahead - sy * sp * up;
    c.pivot.y += cp * up - sp * ahead;
    c.pivot.z += -sy * right - cy * cp * ahead - cy * sp * up;
  }
  roam(rdt: number, keys: Set<string>, follow: boolean) {
    const c = this.view,
      n = c.now,
      on = (a: string, b: string) => (keys.has(a) || keys.has(b) ? 1 : 0),
      v = (on('ShiftLeft', 'ShiftRight') ? 42 : 17) * rdt,
      p = this.game.skiff.view,
      cam = this.cam,
      w = this.game.world;
    this.slide(
      (on('KeyD', 'ArrowRight') - on('KeyA', 'ArrowLeft')) * v,
      (on('KeyE', 'Space') - on('KeyQ', 'KeyZ')) * v,
      (on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown')) * v,
    );
    if (follow) {
      c.pivot.add(p).sub(c.last);
      n.pivot.add(p).sub(c.last);
    }
    c.last.copy(p);
    c.pivot.y = clamp(c.pivot.y, CFG.lavaY, 230); // rides along with the skiff in slow motion
    const e = 1 - Math.exp(-7 * rdt);
    n.yaw += (c.yaw - n.yaw) * e;
    n.pitch += (c.pitch - n.pitch) * e;
    n.fov += (c.fov - n.fov) * e;
    n.dist += (c.dist - n.dist) * e;
    n.pivot.lerp(c.pivot, 1 - Math.exp(-6 * rdt));
    const cp = Math.cos(n.pitch);
    cam.position.set(
      n.pivot.x + Math.sin(n.yaw) * cp * n.dist,
      n.pivot.y + Math.sin(n.pitch) * n.dist,
      n.pivot.z + Math.cos(n.yaw) * cp * n.dist,
    );
    const low = w.ground(cam.position.x, cam.position.z, cam.position.y + 2) + 0.5;
    if (cam.position.y < low) cam.position.y = low;
    cam.up.set(0, 1, 0);
    cam.lookAt(n.pivot);
    cam.fov = n.fov;
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
  }
}

/* =====================================================================
   GAME MANAGER
   ===================================================================== */
/** Finds an element the page must have. A missing one is a broken page, so say which. */
function getEl<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing element #${id}`);
  return e as T;
}
/** Same, for drawings: SVG elements aren't HTMLElements. */
function getSvg(id: string): SVGElement {
  const e = document.getElementById(id) as Element | null;
  if (!(e instanceof SVGElement)) throw new Error(`Missing drawing #${id}`);
  return e;
}
/** The filled part of a meter. */
function fillOf(id: string): HTMLElement {
  const e = getEl(id).firstElementChild;
  if (!(e instanceof HTMLElement)) throw new Error(`Empty meter #${id}`);
  return e;
}
const _from = new THREE.Vector3(),
  _dir = new THREE.Vector3();
const isFoe = (c: Target): c is Foe => c.kind === 'flanker' || c.kind === 'turret' || c.kind === 'brute';
/** What has to be broken to win, as opposed to what is only in the way. */
/** The Warden's phases in order, for the line under its health bar. */
const WARDEN_STEPS: readonly WardenPhase[] = ['anchors', 'climb', 'sky', 'dive', 'deep', 'rise', 'last'];
const isGoal = (c: Target) => c.kind === 'crystal' || c.kind === 'part' || c.kind === 'node' || c.kind === 'core';
/** Squared hit radius: shields are wider than what they protect. */
const reachOf = (c: Target) =>
  c.kind === 'crystal'
    ? c.sh > 0
      ? 17
      : 9.6
    : c.kind === 'drone'
      ? c.sh > 0
        ? 9
        : 4.6
      : isFoe(c) || c.kind === 'part'
        ? c.r2
        : c.r2[c.sh > 0 ? 0 : 1];
const blurActive = () => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
};
const inside = (e: Event, selector: string) => e.target instanceof Element && e.target.closest(selector) !== null;
/** Replaces the page with a plain explanation when the game can't run. */
const showFail = (text: string) => {
  const e = getEl('fail');
  e.textContent = text;
  e.classList.add('on');
};
const CHASSIS_IDS: readonly ChassisId[] = ['interceptor', 'vanguard', 'phantom', 'orrery', 'dragonfly'];
const isChassis = (k: string | null | undefined): k is ChassisId => CHASSIS_IDS.some(id => id === k);
type Hud = ReturnType<GameManager['makeHud']>;
export class GameManager {
  canvas: HTMLCanvasElement;
  fsm: StateMachine;
  life: AbortController;
  slowmo: boolean;
  /** Set once loading is over. */
  primed = false;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  rig: CameraRig;
  audio: AudioEngine;
  world: WorldBuilder;
  fx: VFXPool;
  skiff: PlayerSkiff;
  crystals: CrystalField;
  bolts: BoltPool;
  souls: SoulPool;
  hazards: Hazards;
  drones: SentinelSquad;
  targets: Target[];
  warden: AetherWarden;
  ghost: GhostRacer;
  taught = false;
  cue: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  hitstop = 0;
  hurtFx = 0;
  hud: Hud;
  ship: ChassisId;
  keys: Set<string>;
  inp: FlightInput;
  mouse: boolean;
  /** Cursor position from the middle of the window, -1 to 1. Steers the view when the browser won't capture the mouse. */
  readonly cursor = { x: 0, y: 0 };
  lookSpeed = 1;
  /** 1, or -1 when the player likes pulling back to climb. */
  lookUp = 1;
  private lockTries = 0;
  freedAt = 0;
  bay: BombBay;
  foes: FoePack;
  keeper: Gatekeeper;
  stage: Stage = 'canyon';
  /** Set at each boss and when the clouds open: losing after that lets you carry on from there. */
  checkpoint: { score: number; at: 'keeper' | 'islands' | 'warden' } | null = null;
  /** This run was picked up from the checkpoint, so it can't set a ghost. */
  carried = false;
  private lidTold = false;
  private leapTold = false;
  private haze = 0;
  /** The lance's visible flash, and how charged it is. */
  ray: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  /** The sunbeam, its heat, and what it is on. */
  beam!: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
  heat = 0;
  heatOn: Target | null = null;
  /** Darts stuck in each target. */
  private stings = new WeakMap<Target, number>();
  /** Points of a live wake. */
  private readonly wakes = Array.from({ length: 48 }, () => ({ p: new THREE.Vector3(), life: 0 }));
  private readonly wakeAt = new THREE.Vector3();
  private wakeI = 0;
  private wakeTick = 0;
  /** How fast the enemies' clock runs. */
  tempo = 1;
  lanceK = 0;
  lanceHold = 0;
  warned = false;
  /** Seconds until the next free bomb, seconds until another may follow, and charges in store. */
  bombT = 0;
  bombGap = 0;
  charges = 0;
  bombBuffer = 0;
  greeted = false;
  /** Ships whose way of flying has been explained this visit, and the seconds until the next explanation shows. */
  private readonly tipped = new Set<ChassisId>();
  private tipT = 0;
  /** What the Orrery is circling. */
  private hub: Target | null = null;
  /** Where the view is swinging to after a double tap or T, the seconds it has left to get there, and what it last turned to. */
  private readonly face: { at: THREE.Vector3 | null; t: number; last: THREE.Vector3 | null } = { at: null, t: 0, last: null };
  private windy = false;
  shotDir: THREE.Vector3;
  ripple: { p: THREE.Vector3; t: number; k: number };
  rollBuffer: number;
  acc: number;
  pulse: number;
  touch: TouchController;
  board: LeaderboardService;
  locker!: SkinLocker;
  /** The skin on show in the hangar. A locked one can be looked at but not flown. */
  private skinOn: Skin = 'craft';
  /** This run unlocked a skin. */
  private earned = false;
  panel: BoardPanel;
  slow: number;
  ema: number;
  last: number;
  raf = 0;
  /** Address of the photo on show, if any. */
  shotUrl = '';
  /** Smoothed reticle position and pointer angle; NaN until first drawn. */
  rx = NaN;
  ry = NaN;
  pa = NaN;
  readonly field = getEl<HTMLInputElement>('callsign');
  readonly postBtn = getEl<HTMLButtonElement>('postBtn');
  gone = false;
  tier = 0;
  composer!: EffectComposer;
  bloom!: UnrealBloomPass;
  grade!: ShaderPass;
  W = 0;
  H = 0;
  dirty = false;
  firstSlow = 0;
  locked = false;
  eclipse = 0;
  eclipseTo = 0;
  finale = 0;
  medal!: MedalRule | null;
  time = 0;
  elapsed = 0;
  score = 0;
  flowPts = 0;
  flowT = 0;
  flowPeak = 0;
  flowVis = 0;
  streak = 0;
  ringChain = 0;
  ringT = 0;
  ringsHit = 0;
  shots = 0;
  hits = 0;
  scale = 0;
  lock!: Target | null;
  lastTick = 0;
  toastT = 0;
  winT = 0;
  oldBest!: number | null;
  run!: RunResult | null;
  missT = 0;
  onTake!: (o: Soul) => void;
  wakeT = 0;
  clock = 0;
  shown = 0;

  constructor() {
    const canvas = (this.canvas = getEl<HTMLCanvasElement>('view'));
    this.fsm = new StateMachine((now, was) => this.entered(now, was));
    this.life = new AbortController(); // every listener hangs off this, so one abort() removes them all
    this.slowmo = false;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    const r = this.renderer;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap was folded into this type in current three.js; this is the soft filter
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.0;
    r.info.autoReset = false;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(CAMERA.fov, 1, 0.3, 1800);
    this.rig = new CameraRig(this.camera, this);
    this.audio = new AudioEngine();
    this.world = new WorldBuilder(this.scene);
    if (TOUCH_DEVICE) this.world.sun.shadow.mapSize.set(MOBILE_GPU.shadowMap, MOBILE_GPU.shadowMap);
    this.world.environment(r);
    this.world.buildRings();
    this.fx = new VFXPool(this.scene, this.world);
    const crystalShell = shieldGeometry(5),
      smallShell = shieldGeometry(3);
    const bigShields = EnergyShield.batch(this.scene, crystalShell, CRYSTALS.length + 1),
      smallShields = EnergyShield.batch(this.scene, smallShell, 5 + POSTS.length);
    this.skiff = new PlayerSkiff(this.scene, this.world, this.fx, this.audio, smallShields);
    this.crystals = new CrystalField(this.scene, this.world, this.fx, bigShields);
    this.bolts = this.fx.bolts;
    this.souls = this.fx.souls;
    this.bay = new BombBay(this.scene, this.world, this.fx);
    this.hazards = new Hazards(this.scene, this.world, this.fx, this.audio);
    this.drones = new SentinelSquad(this.scene, this.world, this.crystals, this.fx, this.audio, smallShields);
    this.skiff.onScrape = (nx: number, nz: number, speed: number, force: number) => {
      // sparks fan off the contact point while metal grinds on stone
      const s = this.skiff,
        x = s.pos.x - nx * 1.5,
        z = s.pos.z - nz * 1.5;
      this.audio.scrape(speed, force, clamp(-(nx * Math.cos(s.yaw) - nz * Math.sin(s.yaw)), -1, 1) * 0.7);
      this.rig.shake(0.03 + force * 0.05);
      if (Math.random() < 0.75)
        for (let i = 0; i < 3; i++)
          this.fx.spark(
            x,
            s.pos.y + rand(-0.5, 0.4),
            z,
            s.vel.x * rand(0.15, 0.7) + nx * rand(2, 12),
            rand(1, 12),
            s.vel.z * rand(0.15, 0.7) + nz * rand(2, 12),
            rand(0.2, 0.55),
            rand(0.05, 0.11),
            4,
            rand(1.6, 2.7),
            0.7,
            22,
            1,
          );
    };
    this.foes = new FoePack(this.scene, this.world, this.crystals, this.drones, this.fx, this.audio);
    this.foes.onCall = () => {
      if (this.warned) return;
      this.warned = true;
      this.hud.toast('Crystals call for help. Break one and its enemies fall with it', 3200);
    };
    const rayG = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    rayG.rotateX(Math.PI / 2);
    rayG.translate(0, 0, 0.5);
    this.ray = new THREE.Mesh(
      rayG,
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.ray.frustumCulled = false;
    this.ray.visible = false;
    this.scene.add(this.ray);
    this.skiff.onBulwark = () => this.bulwark();
    this.skiff.onBlink = () => this.blinked();
    this.skiff.onRewind = (path, n) => this.rewound(path, n);
    this.skiff.onDart = () => {
      // no shell and no ring. Each of the four fans leaves a pinwheel spinning where it was, and a hard dashed line is
      // drawn down the hop at once, so the pod flies along it
      const p = this.skiff.pos,
        d = _v1.copy(this.skiff.vel).normalize(),
        a = this.rig.aim,
        fl = Math.hypot(a.x, a.z) || 1,
        fx = a.x / fl,
        fz = a.z / fl;
      this.audio.hop();
      for (let i = 0; i < 16; i++) {
        const k = 1.5 + i * 1.1;
        this.fx.spark(p.x + d.x * k, p.y + d.y * k, p.z + d.z * k, d.x * 46, d.y * 46, d.z * 46, 0.2 + i * 0.012, 0.3 - i * 0.008, 1.2, 3.4, 0.7, 0, 9);
      }
      for (const [sx, sf] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
        const cx = p.x + -fz * sx * 2.3 + fx * sf * 1.5,
          cz = p.z + fx * sx * 2.3 + fz * sf * 1.5;
        for (let i = 0; i < 9; i++) {
          const t = (i / 9) * TAU,
            c = Math.cos(t),
            n = Math.sin(t);
          this.fx.spark(cx + c * 0.9, p.y, cz + n * 0.9, -n * 15 * sx, 0, c * 15 * sx, 0.42, 0.2, 1.2, 3.4, 0.7, 0, 4.5);
        }
      }
    };
    this.beam = new THREE.Mesh(rayG, this.ray.material.clone());
    this.beam.frustumCulled = false;
    this.beam.visible = false;
    this.scene.add(this.beam);
    this.keeper = new Gatekeeper(this.scene, this.world, this.fx, this.audio, this.drones);
    this.targets = [...this.crystals.list, ...this.drones.list, ...this.foes.list, ...this.keeper.targets];
    this.warden = new AetherWarden(this.scene, this.world, this.fx, this.audio, this.drones, bigShields, smallShields);
    this.targets.push(...this.warden.targets);
    this.ghost = new GhostRacer(this.scene, this.skiff);
    this.skiff.onBoost = () => {
      const p = this.skiff.pos,
        st = this.skiff.st,
        [r, g, b] = st.glow;
      if (st.drive !== 'phase') {
        const v = this.skiff.vel,
          d = _v1.copy(this.rig.aim);
        this.audio.drive(st.drive);
        // each boost starts as a different thing, not the same ring in the ship's colour
        if (st.drive === 'afterburner') {
          // a cone of fire straight out the back
          this.rig.punch(7);
          for (let i = 0; i < 40; i++) {
            const out = rand(16, 60);
            this.fx.spark(p.x - d.x * 2, p.y - d.y * 2, p.z - d.z * 2, -d.x * out + rand(-9, 9) + v.x * 0.5, -d.y * out + rand(-9, 9), -d.z * out + rand(-9, 9) + v.z * 0.5, rand(0.2, 0.5), rand(0.12, 0.3), r + 1.5, g + 0.6, b, 0, 2);
          }
        } else if (st.drive === 'ram') {
          // it digs in and throws a bow wave: two walls of dust and grit peeling away behind it, no light at all
          this.rig.shake(0.3);
          const fl = Math.hypot(d.x, d.z) || 1,
            fx = d.x / fl,
            fz = d.z / fl;
          for (let i = 0; i < 14; i++)
            for (const sx of [1, -1]) {
              const back = 1 + i * 0.9,
                out = 2 + i * 0.55;
              this.fx.puff(p.x - fx * back - fz * sx * out, p.y - 1.2, p.z - fz * back + fx * sx * out, -fz * sx * rand(5, 9) - fx * 4 + v.x * 0.4, rand(1, 4), fx * sx * rand(5, 9) - fz * 4 + v.z * 0.4, rand(0.8, 1.4), rand(1.6, 2.4) + i * 0.12, 0.8, 0.66, 0.5);
              if (i % 2 === 0) this.fx.shard(p.x - fx * back - fz * sx * out, p.y - 1, p.z - fz * back + fx * sx * out, -fz * sx * rand(8, 16) - fx * rand(4, 12), rand(5, 11), fx * sx * rand(8, 16) - fz * rand(4, 12), rand(0.5, 0.9), rand(0.25, 0.5), 0.5, 0.42, 0.32);
            }
        } else if (st.drive === 'time') {
          // time slows inside a great sphere, and the air ripples
          this.fx.shock(p.x, p.y, p.z, 44, 0.9, r, g, b, false);
          this.wave(p, 0.9);
        } else {
          // wake: four thin jets, one straight back from each fan, and the trail does the rest
          const fl = Math.hypot(d.x, d.z) || 1,
            fx = d.x / fl,
            fz = d.z / fl;
          for (const [sx, sf] of [[1, 1], [-1, 1], [1, -1], [-1, -1]])
            for (let i = 0; i < 7; i++) {
              const sp = 14 + i * 9;
              this.fx.spark(p.x - fz * sx * 2.3 + fx * sf * 1.5, p.y, p.z + fx * sx * 2.3 + fz * sf * 1.5, -d.x * sp, -d.y * sp - 2, -d.z * sp, 0.18 + i * 0.03, 0.16, r + 1, g + 1, b + 1, 0, 3);
            }
        }
        return;
      }
      // phase: it leaves the world, so the light around it falls in to where it was. No shell
      this.audio.phase();
      for (let i = 0; i < 44; i++) {
        const a = rand(TAU),
          u = rand(-1, 1),
          h = Math.sqrt(1 - u * u),
          far = rand(5, 9),
          v = this.skiff.vel;
        this.fx.spark(p.x + Math.cos(a) * h * far, p.y + u * far, p.z + Math.sin(a) * h * far, -Math.cos(a) * h * far * 4 + v.x, -u * far * 4 + v.y, -Math.sin(a) * h * far * 4 + v.z, 0.24, 0.13, 1.8, 0.8, 3.4, 0, 0);
      }
    };
    this.drones.onCharge = () => {
      if (!this.taught) {
        this.taught = true;
        this.hud.toast(`${this.touch.on ? 'Tap BOOST' : 'Press Space'} as the shot lands to send it back`, 2600);
      }
    };
    // timing ring that closes on the skiff as a plasma orb approaches
    this.cue = new THREE.Mesh(
      new THREE.RingGeometry(0.955, 1, 72),
      new THREE.MeshBasicMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        fog: false,
      }),
    );
    this.cue.frustumCulled = false;
    this.cue.renderOrder = 5;
    this.cue.visible = false;
    this.scene.add(this.cue);
    this.skiff.onDamage = (n: number, nx: number, nz: number) => {
      this.rig.shake(0.35 + n * 0.014);
      this.hitstop = CFG.hitstop;
      this.hurtFx = 1;
      this.breakFlow();
      this.audio.thud(clamp(n / 25, 0.2, 1));
      const p = this.skiff.pos;
      this.fx.hit(p.x - nx * 1.6, p.y, p.z - nz * 1.6, nx, nz);
      for (let i = 0; i < 5; i++)
        this.fx.puff(
          p.x - nx,
          p.y,
          p.z - nz,
          nx * rand(4, 12) + rand(-4, 4),
          rand(1, 5),
          nz * rand(4, 12) + rand(-4, 4),
          rand(0.4, 0.8),
          rand(0.5, 1.1),
          0.82,
          0.7,
          0.58,
        );
    };
    this.skiff.onBurst = (k: number) => {
      this.audio.whoosh(k);
      this.rig.shake(0.16 * k);
      this.rig.punch(7 * k + 3);
      const p = this.skiff.pos;
      this.fx.shock(p.x, p.y, p.z, 7 + 6 * k, 0.32, 2.2, 1.5, 0.5, false);
    };
    this.post();
    this.bind();
    this.hud = this.makeHud();
    this.ship = 'interceptor';
    try {
      const k = localStorage.getItem('skyhenge-ship');
      if (isChassis(k)) this.ship = k;
    } catch {
      /* storage blocked */
    }
    this.cards();
    {
      let on = true;
      try {
        on = localStorage.getItem('skyhenge-ghost-on') !== '0';
      } catch {
        /* storage blocked */
      }
      this.toggleGhost(on);
    }
    this.keys = new Set();
    this.inp = { steer: 0, throttle: 0, lift: 0, yaw: 0, pitch: 0, boost: false, fire: false, analog: false, orbit: null };
    this.mouse = false;
    this.shotDir = new THREE.Vector3();
    this.ripple = { p: new THREE.Vector3(), t: 9, k: 0 };
    this.rollBuffer = 0;
    this.acc = 0;
    this.pulse = 0;
    this.reset();
    this.touch = new TouchController(this, {
      layer: getEl('touch'),
      zone: getEl('stickZone'),
      stick: getEl('stick'),
      boost: getEl('btnBoost'),
      aimZone: getEl('aimZone'),
      aim: getEl('aim'),
      fire: getEl('btnFire'),
      bomb: getEl('btnBomb'),
      toggle: getEl('btnTouch'),
    });
    this.board = new LeaderboardService();
    this.locker = new SkinLocker(this.board.all.filter(r => !r.target && r.time !== null).map(r => r.ship));
    this.panel = new BoardPanel(this.board, { list: getEl('pilots'), note: getEl('targets') });
    this.resize();
    this.touchModeChanged();
    this.pick(this.ship, true);
    this.slow = this.ema = this.last = 0;
    this.frame = this.frame.bind(this);
  }
  /** Builds every shader while the loading screen is up, reporting progress from 0 to 1, then starts the game. The browser
      builds them side by side in the background, so the page never locks up. */
  async prepare(progress: (k: number) => void) {
    const r = this.renderer;
    r.setRenderTarget(this.composer.renderTarget1); // shaders built for the screen itself would all have to be built again for this
    r.compile(this.scene, this.camera);
    r.setRenderTarget(null);
    const list = (r.info.programs ?? []) as unknown as { isReady?: () => boolean }[];
    for (;;) {
      const done = list.filter(p => p.isReady?.() ?? true).length;
      progress(done / Math.max(1, list.length));
      if (done >= list.length) break;
      await pause(40);
    }
    await pause(0);
    this.warm();
    this.last = performance.now();
    this.primed = true;
    if (!DEBUG) this.raf = requestAnimationFrame(this.frame);
  }

  /* ---- lifecycle ---- */
  /** State of the run itself, ignoring any overlay on top of it. */
  get phase() {
    return this.fsm.phase;
  }
  get state() {
    return this.fsm.now;
  }
  get flying() {
    return this.fsm.flying;
  }
  get photo() {
    return this.fsm.is(STATE.PHOTO_MODE);
  }
  /** Adds a listener that dies with the game. */
  listenTo<K extends keyof WindowEventMap>(
    on: Window,
    type: K,
    fn: (e: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listenTo<K extends keyof DocumentEventMap>(
    on: Document,
    type: K,
    fn: (e: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listenTo<K extends keyof HTMLElementEventMap>(
    on: HTMLElement,
    type: K,
    fn: (e: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listenTo(on: EventTarget, type: string, fn: (e: Event) => void, options?: AddEventListenerOptions): void;
  listenTo(on: EventTarget, type: string, fn: EventListener, options?: AddEventListenerOptions): void {
    on.addEventListener(type, fn, { ...options, signal: this.life.signal });
  }
  /** The only code that changes what is on screen. Runs on every state change. */
  entered(now: GameState, was: GameState) {
    const view = VIEW[now];
    for (const s of ['title', 'pause', 'summary']) getEl(s).classList.toggle('on', s === view.screen);
    getEl('hud').classList.toggle('on', view.hud);
    document.body.classList.toggle('photo', now === STATE.PHOTO_MODE);
    if (was === STATE.PHOTO_MODE) document.body.classList.remove('bare');
    if (this.touch) this.touch.sync();
    if (view.screen || now === STATE.PHOTO_MODE) this.freeMouse();
    document.body.classList.toggle('flying', view.controls);
    if (!view.controls) getEl('lockHint').classList.remove('on');
    if (view.screen || now === STATE.PHOTO_MODE) return;
    blurActive();
    this.canvas.focus({ preventScroll: true });
  }
  /** Gives everything back: listeners, sound, and all GPU memory. Runs when the page is closed for good. */
  destroy() {
    if (this.gone) return;
    this.gone = true;
    cancelAnimationFrame(this.raf);
    this.life.abort();
    this.audio.close();
    this.scene.environment = null;
    for (const c of [...this.scene.children]) disposeObject(c);
    PropBatch.all.clear();
    for (const t of this.world.envTargets) t.dispose();
    for (const p of this.composer.passes) p.dispose();
    this.composer.dispose();
    this.renderer.renderLists.dispose();
    this.renderer.dispose();
    if (!DEBUG) this.renderer.forceContextLoss(); // don't wait for the browser to get around to it
  }

  /** Draws every object once, culling off and hidden parts shown, so no shader compiles or buffer uploads happen mid-flight. */
  warm() {
    const culled: THREE.Object3D[] = [],
      hidden: THREE.Object3D[] = [];
    this.scene.traverse(o => {
      if (o.frustumCulled) {
        culled.push(o);
        o.frustumCulled = false;
      }
      if (!o.visible) {
        hidden.push(o);
        o.visible = true;
      }
    });
    for (const b of PropBatch.all) b.mesh.count = 1;
    this.world.setEclipse(0);
    this.renderer.info.reset();
    this.composer.render(); // not draw(), which would hide the empty batches again
    for (const o of culled) o.frustumCulled = true;
    for (const o of hidden) o.visible = false;
  }

  /* ---- rendering ---- */
  post() {
    this.tier = 0;
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: TOUCH_DEVICE ? MOBILE_GPU.samples : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.3, 0.55, 1.15);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uFast: { value: 0 },
        uEcl: { value: 0 },
        uHurt: { value: 0 },
        uVeil: { value: 0 },
        uAsp: { value: 1 },
        uRip: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
      },
      vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }`,
      fragmentShader: `
        uniform sampler2D tDiffuse;
        uniform float uFast,uHurt,uAsp,uEcl,uVeil;
        uniform vec4 uRip;
        varying vec2 vUv;
        void main(){
          vec2 d=vUv-.5;
          float r=dot(d,d);
          vec2 uv=vUv;
          if(uRip.w>.001){
            vec2 q=(vUv-uRip.xy)*vec2(uAsp,1.);
            float L=length(q);
            float w=(L-uRip.z)*13.;
            uv-=q/max(L,.001)/vec2(uAsp,1.)*exp(-w*w)*uRip.w;
          } // shockwave bends the picture
          vec2 o=d*r*(.012*uFast+.03*uHurt);
          vec3 c=vec3(texture2D(tDiffuse,uv-o).r, texture2D(tDiffuse,uv).g, texture2D(tDiffuse,uv+o).b);
          if(uFast>.02){
            vec3 b=vec3(0.);
            float j=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
            for(int i=0;i<8;i++) b+=texture2D(tDiffuse,.5+d*(1.-(float(i)+j)*.0052*uFast)).rgb;
            c=mix(c,b/8.,smoothstep(.05,.30,r)*uFast);
          }
          float l=dot(c,vec3(.3,.59,.11));
          c=mix(c*vec3(.97,.98,1.06), c*vec3(1.03,1.0,.96), smoothstep(.15,.75,l));
          c=mix(vec3(l),c,1.08);
          c=mix(c, clamp((c-.40)*1.22+.385, 0., 1.)*vec3(1.02,.97,1.05), uEcl); // eclipse: deeper blacks, hotter highlights
          c*=1.-smoothstep(.16,.62,r)*.42;
          c=mix(c,vec3(.85,.08,.22),smoothstep(.10,.5,r)*uHurt*.6);
          c=mix(c, mix(vec3(.90,.78,.80), vec3(.20,.12,.30), uEcl), uVeil*.92); // punching through the clouds
          gl_FragColor=vec4(c,1.);
        }
      `,
    });
    this.composer.addPass(this.grade);
  }
  resize() {
    const w = innerWidth,
      h = innerHeight,
      dpr = Math.min(window.devicePixelRatio || 1, MOBILE_GPU.maxPixelRatio),
      low = TOUCH_DEVICE ? MOBILE_GPU.levels[this.tier] : null,
      k = low ? low.res : DESKTOP_RES[this.tier];
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr * k);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr * k);
    this.composer.setSize(w, h);
    if (low) this.bloom.setSize(w * dpr * k * low.bloom, h * dpr * k * low.bloom); // glow is soft anyway; phones render it smaller
    this.W = w;
    this.H = h;
    this.grade.uniforms.uAsp.value = w / h;
    this.dirty = true;
    this.rig.uprightFov = w / h < 1.15 ? Math.min(92, (2 * Math.atan(Math.tan(0.44) / (w / h)) * 180) / Math.PI) : 0;
    this.stageTitle();
  }
  /** Measures the free space around the title panels and parks the skiff in the middle of it. */
  stageTitle() {
    if (this.phase !== STATE.TITLE) return;
    const mark = getEl('mark').getBoundingClientRect(),
      side = getEl('board').getBoundingClientRect();
    if (!mark.width) return;
    if (SMALL.matches) {
      // the scene has the middle of the screen, between the name and the ships, beside the panel if that is open
      const top = mark.bottom,
        room = Math.max(90, getEl('ships').getBoundingClientRect().top - top),
        wide = this.W > this.H && getEl('title').classList.contains('info') ? side.left : this.W,
        per = 0.849 / this.H,
        s = this.rig.stage;
      s.x = wide / 2 / this.W;
      s.y = (top + room * 0.5) / this.H;
      s.R = clamp(Math.max(6.6 / (per * wide * 0.8), 6.2 / (per * room * 0.8)), 9.5, 27);
      return;
    }
    const beside = side.top < mark.bottom && side.left > mark.left + 40,
      freeW = beside ? side.left : this.W,
      freeH = Math.max(mark.top, this.H * 0.16),
      unit = 0.849 / this.H; // world units per pixel, per unit of distance, at a 46 degree view
    const s = this.rig.stage;
    s.x = freeW / 2 / this.W;
    s.y = (freeH * 0.56) / this.H;
    s.R = clamp(Math.max(6.6 / (unit * freeW * 0.8), 6.2 / (unit * freeH * 0.8)), 9.5, 27); // room for the tallest of them, the Orrery
  }
  /** Watches the average frame time and lowers quality one step when it stays bad. Phones trade bloom detail and
      particle counts first; desktop trades internal resolution. */
  adapt(ms: number) {
    if (this.locked || this.fsm.is(STATE.PAUSED)) return;
    const { slowMs, slowFor, levels } = MOBILE_GPU,
      limit = TOUCH_DEVICE ? slowMs : 19.5,
      patience = TOUCH_DEVICE ? slowFor : 1400,
      last = (TOUCH_DEVICE ? levels.length : DESKTOP_RES.length) - 1;
    if (ms > 250) return; // a tab switch, not a slow frame
    this.ema = this.ema ? lerp(this.ema, ms, 0.1) : ms;
    this.slow = this.ema > limit ? this.slow + ms : 0;
    if (this.slow < patience) return;
    if (this.tier < last) {
      if (!this.tier) this.firstSlow = this.ema;
      this.setQuality(this.tier + 1);
    } else {
      // nothing left to cut. If none of it helped, the limit is elsewhere (iPhone Low Power Mode caps at 30), so give the looks back
      if (TOUCH_DEVICE && this.ema > this.firstSlow * 0.92) this.setQuality(0);
      this.locked = true;
    }
  }
  setQuality(tier: number) {
    this.tier = tier;
    this.slow = this.ema = 0;
    this.fx.density = TOUCH_DEVICE ? MOBILE_GPU.levels[tier].particles : 1;
    this.resize();
  }

  /* ---- input ---- */
  bind() {
    this.listenTo(window, 'pagehide', e => {
      if (!e.persisted) this.destroy();
    }); // leaving for good, not just going into the back-forward cache
    const game = [
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'KeyQ',
      'KeyE',
      'Space',
      'ShiftLeft',
      'ShiftRight',
    ];
    this.listenTo(window, 'keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || typing(e)) return;
      const btn = /^(BUTTON|INPUT)$/.test(document.activeElement?.tagName ?? ''),
        live = this.fsm.inControl || this.phase === STATE.FINALE;
      if (game.includes(e.code) && (live || this.photo || !btn)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'KeyP') {
        if (this.photo) this.leavePhoto();
        else this.enterPhoto();
        return;
      }
      if (this.photo && this.photoKey(e.code)) return;
      if (this.state === STATE.TITLE) {
        const i = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5'].indexOf(e.code),
          kinds = CHASSIS_IDS,
          step = e.code === 'ArrowRight' || e.code === 'KeyD' ? 1 : e.code === 'ArrowLeft' || e.code === 'KeyA' ? -1 : 0;
        if (i >= 0) this.pick(kinds[i]);
        else if (step) this.pick(kinds[(kinds.indexOf(this.ship) + step + kinds.length) % kinds.length]);
      }
      if (e.code === 'Space' && this.fsm.inControl) this.rollBuffer = INPUT_BUFFER.roll; // remembered for 80 ms, so slightly early taps still parry
      if (e.code === 'KeyF' && this.fsm.inControl) this.bombBuffer = INPUT_BUFFER.bomb;
      if (e.code === 'KeyT') this.faceNext();
      if (e.code === 'KeyM') this.toggleMute();
      else if (e.code === 'Escape') {
        if (this.fsm.inControl) this.pause();
        else if (this.fsm.is(STATE.PAUSED) && performance.now() - this.freedAt > 400) this.resume(); // the press that freed the mouse already paused
      } else if (e.code === 'KeyR' && this.phase !== STATE.TITLE) this.start();
      else if (this.state === STATE.TITLE && !btn && (e.code === 'Space' || e.code === 'Enter')) this.start();
      else if (this.state === STATE.SUMMARY && e.code === 'Enter' && !btn) this.start(this.checkpoint !== null);
    });
    this.listenTo(window, 'keyup', e => {
      this.keys.delete(e.code);
    });
    // browsers only start audio inside a real gesture, and which event counts differs between iOS and Android: listen to all until one works
    const gestures: (keyof WindowEventMap)[] = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'click', 'keydown'],
      unlock = () => {
        if (!this.fsm.is(STATE.PAUSED) && !(this.photo && !this.slowmo)) this.audio.unlock();
        if (this.audio.ctx && this.audio.ctx.state === 'running')
          for (const type of gestures) removeEventListener(type, unlock, true);
      };
    for (const type of gestures) this.listenTo(window, type, unlock, { capture: true, passive: true });
    this.listenTo(window, 'blur', () => {
      this.keys.clear();
      this.mouse = false;
      if (this.fsm.inControl) this.pause();
    });
    this.listenTo(document, 'visibilitychange', () => {
      if (document.hidden && this.fsm.inControl) this.pause();
      if (!document.hidden && this.fsm.is(STATE.TITLE)) this.audio.suspend(false); // phones stop audio when you switch apps
    });
    this.listenTo(window, 'mousedown', e => {
      if (this.rig.free) {
        this.rig.free.drag = e.button === 2 || e.shiftKey ? 'pan' : 'orbit';
        return;
      }
      if (!this.fsm.inControl || inside(e, 'button')) return;
      this.holdMouse();
      if (e.button === 0) this.mouse = true;
      if (e.button === 2) this.bombBuffer = INPUT_BUFFER.bomb;
    });
    this.listenTo(window, 'mousemove', e => {
      if (this.rig.free) {
        if (this.rig.free.drag) this.rig.turn(e.movementX, e.movementY);
        return;
      }
      this.cursor.x = (e.clientX / this.W) * 2 - 1;
      this.cursor.y = (e.clientY / this.H) * 2 - 1;
      if (!this.fsm.inControl || this.touch.on) return;
      const k = LOOK.sens * this.lookSpeed;
      if (Math.abs(e.movementX) < LOOK.jump && Math.abs(e.movementY) < LOOK.jump)
        this.rig.gaze(e.movementX * k, -e.movementY * k * this.lookUp);
      if (len(e.movementX, e.movementY) > 12) this.face.at = null; // a firm hand on the mouse takes the view back
    });
    this.listenTo(document, 'mouseleave', () => (this.cursor.x = this.cursor.y = 0));
    this.listenTo(document, 'pointerlockerror', () => this.lockHint());
    this.listenTo(document, 'pointerlockchange', () => {
      this.lockHint();
      if (this.captured) {
        this.lockTries = 0;
        return;
      }
      this.cursor.x = this.cursor.y = 0;
      this.freedAt = performance.now();
      if (this.fsm.inControl) this.pause(); // Esc gives the mouse back, so the game waits
    });
    this.listenTo(
      window,
      'wheel',
      e => {
        if (this.photo) {
          e.preventDefault();
          this.rig.zoom(e.deltaY);
        }
      },
      { passive: false },
    );
    this.listenTo(window, 'mouseup', e => {
      if (this.rig.free) this.rig.free.drag = null;
      if (e.button === 0) this.mouse = false;
    });
    this.listenTo(window, 'contextmenu', e => {
      if (e.target === this.canvas || this.fsm.inControl) e.preventDefault(); // the right button is the bomb
    });
    this.listenTo(window, 'resize', () => this.resize());
    this.listenTo(getEl('launch'), 'click', e => {
      e.stopPropagation();
      this.start();
    });
    this.listenTo(getEl('title'), 'click', e => {
      if (!this.touch.on && !inside(e, '#board, #ships')) this.start(); // on a phone only the button launches, so scrolling is safe
    });
    this.listenTo(window, 'orientationchange', () => setTimeout(() => this.resize(), 250)); // iOS reports the old size for a moment
    this.listenTo(getEl('btnPause'), 'click', () => this.pause());
    this.listenTo(getEl('photoSlow'), 'click', () => this.photoKey('KeyT'));
    this.listenTo(getEl('photoSave'), 'click', () => this.photoKey('KeyC'));
    this.listenTo(getEl('photoDone'), 'click', () => this.leavePhoto());
    this.listenTo(getEl('shotClose'), 'click', () => this.closeShot());
    this.listenTo(getEl('rotate'), 'click', () => {
      document.body.classList.add('norotate');
      this.stageTitle();
    });
    for (const tab of ['tabPilots', 'tabShip', 'tabHelp'])
      this.listenTo(getEl(tab), 'click', () => {
        const open = getEl('title').classList.contains('info') && getEl(tab).getAttribute('aria-selected') === 'true';
        this.showTab(tab);
        this.openPanel(!open); // on a phone, a second tap on the same tab closes it
      });
    this.listenTo(getEl('tabClose'), 'click', () => this.openPanel(false));
    const seat = () => (SMALL.matches ? getEl('kit') : getEl('title').querySelector('.go'))?.before(getEl('about'));
    seat(); // phones read about the ship inside its tab, which leaves the scene clear
    SMALL.addEventListener('change', seat, { signal: this.life.signal });
    this.listenTo(this.field, 'focus', () => this.field.select()); // typing replaces the suggested tag
    this.listenTo(this.field, 'input', () => (this.field.value = cleanName(this.field.value)));
    this.listenTo(getEl('post'), 'submit', e => {
      e.preventDefault();
      this.saveScore();
    });
    for (const id of ['again1', 'again2']) this.listenTo(getEl(id), 'click', () => this.start());
    this.listenTo(getEl('carry'), 'click', () => this.start(true));
    this.listenTo(getEl('wear'), 'click', () => {
      this.dress('relic');
      getEl('wear').hidden = true;
    });
    this.listenTo(getEl('resume'), 'click', () => this.resume());
    this.listenTo(getEl('mute'), 'click', () => this.toggleMute());
    const speed = getEl<HTMLInputElement>('lookSpeed');
    try {
      const v = Number(localStorage.getItem('skyhenge-look'));
      if (v >= 0.2 && v <= 3) this.lookSpeed = v;
    } catch {
      /* storage blocked */
    }
    const flip = getEl<HTMLInputElement>('invertY');
    try {
      if (localStorage.getItem('skyhenge-invert') === '1') this.lookUp = -1;
    } catch {
      /* storage blocked */
    }
    flip.checked = this.lookUp < 0;
    this.listenTo(flip, 'change', () => {
      this.lookUp = flip.checked ? -1 : 1;
      flip.blur();
      try {
        localStorage.setItem('skyhenge-invert', flip.checked ? '1' : '0');
      } catch {
        /* storage blocked */
      }
    });
    speed.value = String(this.lookSpeed);
    this.listenTo(speed, 'input', () => (this.lookSpeed = clamp(Number(speed.value) || 1, 0.2, 3)));
    this.listenTo(speed, 'change', () => {
      speed.blur();
      try {
        localStorage.setItem('skyhenge-look', String(this.lookSpeed));
      } catch {
        /* storage blocked */
      }
    });
    for (const id of ['shoot', 'shoot2']) this.listenTo(getEl(id), 'click', () => this.enterPhoto());
    this.listenTo(getEl('hangar'), 'click', () => this.toTitle());
    this.listenTo(getEl('quit'), 'click', () => this.toTitle());
    this.listenTo(getEl('ghost'), 'click', () => this.toggleGhost());
    this.listenTo(this.canvas, 'webglcontextlost', e => {
      e.preventDefault();
      showFail('The graphics context was lost. Reload the page to keep flying.');
    });
  }
  toggleGhost(set?: boolean) {
    const g = this.ghost,
      on = (g.enabled = set === undefined ? !g.enabled : set);
    getEl('ghost').textContent = on ? 'Ghost: on' : 'Ghost: off';
    getEl('ghost').setAttribute('aria-pressed', String(on));
    if (!on) g.stop();
    if (set === undefined)
      try {
        localStorage.setItem('skyhenge-ghost-on', on ? '1' : '0');
      } catch {
        /* storage blocked */
      }
  }
  toggleMute() {
    this.audio.setMuted(!this.audio.muted);
    getEl('mute').textContent = this.audio.muted ? 'Unmute sound' : 'Mute sound';
  }
  /** The browser has handed the mouse over, so it can move forever without leaving the window. */
  get captured() {
    return document.pointerLockElement === this.canvas;
  }
  /** Asks for the mouse. Browsers only agree right after a click or key press, and for a second after Esc they always refuse, so a
      refusal is retried once. If the page isn't allowed to have it at all, steering by cursor position takes over. */
  holdMouse(again = true) {
    if (this.touch.on || this.captured) return;
    const refused = () => {
      if (this.captured || !this.fsm.inControl) return;
      if (again) setTimeout(() => this.fsm.inControl && this.holdMouse(false), 1300);
      else this.lockTries++;
      this.lockHint();
    };
    if (!this.canvas.requestPointerLock) return refused();
    try {
      const asked = this.canvas.requestPointerLock() as Promise<void> | undefined; // older browsers return nothing
      asked?.catch(refused);
    } catch {
      refused();
    }
  }
  /** Says what to do while the mouse isn't held, and goes away the moment it is. */
  lockHint() {
    const e = getEl('lockHint'),
      show = this.fsm.inControl && !this.captured && !this.touch.on;
    e.classList.toggle('on', show);
    if (show)
      e.textContent =
        this.lockTries > 1
          ? "The mouse can't be locked in this window. Hold it near an edge to keep turning"
          : 'Click to lock the mouse';
    if (show && this.lockTries > 1) setTimeout(() => e.classList.remove('on'), 5000);
  }
  freeMouse() {
    if (this.captured) document.exitPointerLock();
  }
  readInput(dt: number) {
    const k = this.keys,
      i = this.inp,
      on = (a: string, b: string) => (k.has(a) || k.has(b) ? 1 : 0);
    i.steer = on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight');
    i.throttle = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
    i.lift = on('KeyE', 'KeyE') - on('KeyQ', 'KeyQ');
    i.boost = k.has('ShiftLeft') || k.has('ShiftRight');
    i.fire = this.mouse;
    i.analog = false;
    if (!this.captured && !this.touch.on) {
      // no captured mouse: near the edge of the window the view keeps turning by itself
      const { x, y } = this.cursor,
        turn = LOOK.edgeTurn * this.lookSpeed * dt;
      this.rig.gaze(
        Math.sign(x) * smooth(LOOK.edge, 1, Math.abs(x)) * turn,
        -Math.sign(y) * smooth(LOOK.edge + 0.1, 1, Math.abs(y)) * turn * 0.6 * this.lookUp,
      );
    }
    this.touch.merge(i, dt);
    this.swing(dt);
    i.yaw = this.rig.yaw;
    i.pitch = this.rig.pitch;
    // the Orrery circles what is in its sights. A target that slips a little off the crosshair is still held
    let hub: Target | null = null;
    if (this.skiff.st.trait === 'flywheel' && Math.abs(i.steer) > 0.12) {
      hub = this.lock ?? this.hub;
      if (hub && hub !== this.lock) {
        const d = _aim.copy(hub.pos).sub(this.rig.eye).length();
        if (!hub.alive || hub.pos.distanceTo(this.skiff.pos) > CFG.lockRange * 1.15 || _aim.dot(this.rig.sight()) < d * Math.cos(FLIGHT.orbitKeep))
          hub = null;
      }
    }
    this.hub = hub;
    i.orbit = hub ? hub.pos : null;
  }
  /** Turns the view to the nearest thing that still needs breaking: a double tap on the right of a phone, or T. Asked again
      while you are still looking at the one it gave you, it moves on to the next nearest, so asking again works through
      them all. Returns whether there was anything to face. */
  faceNext() {
    if (!this.fsm.inControl || this.photo) return false;
    const from = this.skiff.pos,
      list = this.targets
        .filter(c => c.alive && isGoal(c))
        .map(c => c.pos)
        .sort((a, b) => a.distanceToSquared(from) - b.distanceToSquared(from));
    if (!list.length) {
      if (this.warden.active) list.push(this.warden.home);
      else if (this.keeper.active) list.push(this.keeper.pos); // between places: the boss itself
    }
    if (!list.length) return false;
    const f = this.face,
      was = f.last ? list.indexOf(f.last) : -1,
      d = was < 0 ? 0 : _aim.copy(list[was]).sub(this.rig.eye).length(),
      on = was >= 0 && _aim.dot(this.rig.sight()) > d * Math.cos(FACE.ahead);
    f.at = f.last = list[on ? (was + 1) % list.length : 0];
    f.t = FACE.time;
    this.audio.tick();
    return true;
  }
  /** Carries the view toward the point `faceNext` chose, quickly but not in one jump. */
  private swing(dt: number) {
    const f = this.face,
      rig = this.rig;
    if (!f.at) return;
    const dx = f.at.x - rig.eye.x,
      dy = f.at.y - rig.eye.y,
      dz = f.at.z - rig.eye.z,
      ey = wrapAngle(Math.atan2(-dx, -dz) - rig.yaw),
      ep = clamp(Math.atan2(dy, len(dx, dz)), LOOK.down, LOOK.up) - rig.pitch,
      share = 1 - Math.exp(-FACE.turn * dt),
      most = FACE.most * dt;
    rig.yaw = wrapAngle(rig.yaw + clamp(ey * share, -most, most));
    rig.pitch += clamp(ep * share, -most, most);
    f.t -= dt;
    // a thumb that slides to aim takes the view back
    if (f.t <= 0 || (Math.abs(ey) < FACE.done && Math.abs(ep) < FACE.done) || len(this.touch.aim.tilt.x, this.touch.aim.tilt.y) > 0.4) f.at = null;
  }

  /** Opens one page of the title panel. */
  showTab(open: string) {
    for (const [t, p] of [
      ['tabPilots', 'pilots'],
      ['tabShip', 'kit'],
      ['tabHelp', 'help'],
    ]) {
      getEl(t).setAttribute('aria-selected', String(t === open));
      getEl(p).hidden = t !== open;
    }
  }

  /** Phones keep the panel shut to a row of tabs until one is tapped. Wider screens always show it. */
  openPanel(on: boolean) {
    getEl('title').classList.toggle('info', on);
    this.stageTitle();
  }

  /* ---- state ---- */
  /* ---- hangar ---- */
  cards() {
    const box = getEl('ships');
    box.addEventListener('click', e => e.stopPropagation());
    for (const k of CHASSIS_IDS) {
      const c = CHASSIS_CONFIGS[k],
        b = document.createElement('button'),
        n = document.createElement('strong'),
        g = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
        d = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      b.className = 'ship glass';
      b.dataset.k = k;
      b.setAttribute('role', 'radio');
      g.setAttribute('viewBox', '0 0 48 40');
      g.setAttribute('aria-hidden', 'true');
      d.setAttribute('d', c.glyph.craft);
      d.setAttribute('fill-rule', 'evenodd');
      g.append(d);
      n.textContent = c.name;
      b.append(g, n);
      b.onclick = () => this.pick(k);
      box.append(b);
    }
    getEl('skins').addEventListener('click', e => e.stopPropagation());
    getEl('skinCraft').onclick = () => this.dress('craft');
    getEl('skinRelic').onclick = () => this.dress('relic');
  }
  /** Puts a skin on the chosen ship. One that hasn't been earned yet is only a preview. */
  dress(skin: Skin) {
    const k = this.ship,
      st = CHASSIS_CONFIGS[k],
      open = this.locker.has(k),
      relic = skin === 'relic';
    this.skinOn = skin;
    if (!relic || open) this.locker.wear(k, skin);
    this.skiff.setChassis(k, skin);
    this.skiff.boost = this.skiff.st.cell;
    getEl('skinCraft').setAttribute('aria-checked', String(!relic));
    getEl('skinRelic').setAttribute('aria-checked', String(relic));
    getEl('skinRelic').classList.toggle('locked', !open);
    getEl('skinName').textContent = st.relic;
    getEl('say').textContent = relic && !open ? `Preview. Beat the Aether Warden in the ${st.name} to unlock this skin` : st.say;
    getEl('ships')
      .querySelector(`[data-k="${k}"] path`)
      ?.setAttribute('d', st.glyph[relic && open ? 'relic' : 'craft']);
  }
  pick(k: ChassisId, quiet?: boolean) {
    this.ship = k;
    this.dress(this.locker.of(k));
    this.skiff.boost = this.skiff.st.cell;
    for (const b of getEl('ships').querySelectorAll('button')) {
      const on = b.dataset.k === k;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
    const st = CHASSIS_CONFIGS[k],
      keys = ['cannon', 'bomb', 'space', 'boost'];
    getEl('bombName').textContent = getEl('bombTap').textContent = st.bombName;
    getEl('trickName').textContent = getEl('trickTap').textContent = st.trickName;
    getEl('trick')
      .querySelectorAll('i')
      .forEach((pip, i) => (pip.hidden = i >= st.tricks));
    getEl('boostName').textContent = st.driveName;
    ['barSpeed', 'barArmor', 'barAgility'].forEach((id, i) => getEl(id).style.setProperty('--v', String(st.bars[i])));
    getEl('tabShip').textContent = st.name;
    getEl('kit').replaceChildren(
      ...st.kit.flatMap(([name, line], i) => {
        const a = document.createElement('dt'),
          b = document.createElement('dd'),
          t = document.createElement('b');
        a.dataset.k = keys[i];
        t.textContent = name;
        b.append(t, line);
        return [a, b];
      }),
    );
    if (quiet) return;
    this.showTab('tabShip');
    try {
      localStorage.setItem('skyhenge-ship', k);
    } catch {
      /* storage blocked */
    }
    const p = this.skiff.pos;
    this.fx.shock(p.x, p.y, p.z, 8, 0.45, 0.6, 2.3, 2.1, false);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU;
      this.fx.spark(
        p.x + Math.cos(a) * 3.4,
        p.y + rand(-1, 1.4),
        p.z + Math.sin(a) * 4.4,
        Math.cos(a) * 5,
        rand(0, 5),
        Math.sin(a) * 5,
        rand(0.3, 0.7),
        0.08,
        0.9,
        2.8,
        2.5,
        0,
        2,
      );
    }
    if (this.audio.ctx) this.audio.shield(0.6);
  }
  toTitle() {
    this.reset();
    this.ghost.stop();
    this.rig.free = null;
    this.rig.blend = 1;
    this.fsm.leave(STATE.TITLE);
    this.keys.clear();
    this.audio.suspend(false); // the pause screen had silenced it
    this.last = performance.now();
    this.openPanel(false);
    getEl('launch').focus({ preventScroll: true });
  }

  /* ---- photo mode: the simulation stops (or crawls at 0.2x) while a free camera takes over ---- */
  enterPhoto() {
    if (!this.fsm.cover(STATE.PHOTO_MODE)) return;
    this.slowmo = false;
    this.rig.detach();
    this.mouse = false;
    blurActive();
    this.lens('Photo mode: time is frozen');
    this.audio.suspend(true);
  }
  leavePhoto() {
    this.closeShot();
    if (!this.fsm.uncover(STATE.PHOTO_MODE)) return;
    this.slowmo = false;
    this.last = performance.now();
    this.audio.slow(false);
    this.rig.attach(this.flying || this.phase === STATE.FINALE);
    if (this.fsm.is(STATE.PAUSED)) getEl('resume').focus({ preventScroll: true });
    else {
      this.audio.suspend(false);
      if (this.fsm.inControl) this.holdMouse();
    }
  }
  photoKey(code: string) {
    if (code === 'KeyT') {
      this.slowmo = !this.slowmo;
      this.audio.suspend(!this.slowmo);
      this.audio.slow(this.slowmo);
      this.lens(this.slowmo ? 'Photo mode: slow motion, 0.2×' : 'Photo mode: time is frozen');
    } else if (code === 'KeyH') document.body.classList.toggle('bare');
    else if (code === 'KeyC') this.snapPhoto();
    else if (code === 'Escape') this.leavePhoto();
    else if (code === 'KeyR' || code === 'KeyM') return false;
    return true;
  }
  lens(t: string) {
    getEl('lensState').textContent = t;
    const l = getEl('lensHelp');
    l.getAnimations().forEach(a => a.cancel());
    l.animate([{ opacity: 1 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], { duration: 5200 });
  }
  closeShot() {
    getEl('shot').hidden = true;
    getEl('shotImg').removeAttribute('src');
    if (this.shotUrl) URL.revokeObjectURL(this.shotUrl);
    this.shotUrl = '';
  }
  snapPhoto() {
    this.draw();
    this.canvas.toBlob(b => {
      if (!b) return;
      const u = URL.createObjectURL(b);
      if (this.touch.on || window.self !== window.top) {
        // phones save pictures by pressing on them, and embedded pages aren't allowed to start downloads
        this.closeShot();
        this.shotUrl = u;
        getEl<HTMLImageElement>('shotImg').src = u;
        getEl('shotHelp').textContent = this.touch.on
          ? 'Press and hold the photo to save it'
          : 'Right-click the photo to save it';
        getEl('shot').hidden = false;
        return;
      }
      const a = document.createElement('a');
      a.href = u;
      a.download = 'skyhenge-warriors.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
    }, 'image/png');
    this.audio.shutter();
  }

  reset() {
    this.warden.reset();
    this.keeper.reset();
    this.stage = 'canyon';
    this.carried = this.lidTold = this.leapTold = false;
    this.haze = 0;
    this.world.seal(false, true); // the title shows the sky open
    this.eclipse = this.eclipseTo = 0;
    this.world.setEclipse(0);
    this.audio.dread = false;
    this.audio.hush();
    this.audio.slow(false);
    this.finale = 0;
    this.medal = null;
    getEl('boss').classList.remove('on');
    this.time = CFG.time;
    this.elapsed = 0;
    this.score = 0;
    this.flowPts = 0;
    this.flowT = 0;
    this.flowPeak = 1;
    this.flowVis = 1;
    this.streak = 0;
    this.ripple.t = 9;
    this.ripple.k = 0;
    this.ringChain = 0;
    this.ringT = 0;
    this.ringsHit = 0;
    this.shots = 0;
    this.hits = 0;
    this.rig.reset();
    this.hitstop = 0;
    this.rollBuffer = 0;
    this.acc = 0;
    this.pulse = 0;
    this.scale = 1;
    this.hurtFx = 0;
    this.lock = null;
    this.lastTick = 99;
    this.skiff.reset(0, 180, 0);
    this.inp.yaw = this.inp.pitch = 0;
    this.bay.reset();
    this.bombT = this.bombGap = this.bombBuffer = 0;
    this.charges = 0;
    for (const c of this.world.colliders) c.nm = 0;
    this.crystals.reset();
    this.crystals.wake(2);
    this.drones.reset();
    this.foes.reset();
    this.lanceK = this.lanceHold = this.heat = 0;
    this.heatOn = null;
    this.tempo = 1;
    this.stings = new WeakMap();
    for (const w of this.wakes) w.life = 0;
    this.ray.visible = this.beam.visible = false;
    this.hazards.reset();
    this.toastT = 0;
    this.fx.clear();
    for (const r of this.world.rings) {
      r.cool = 0;
      r.side = 0;
      r.pulse = 0;
    }
  }
  /** Starts a run in the canyon, or picks one up at the last checkpoint. */
  start(carry = false) {
    if (!this.primed) return;
    if (this.skinOn !== this.locker.of(this.ship)) this.dress(this.locker.of(this.ship)); // a preview can't be flown
    if (this.photo) this.rig.attach(true);
    const fresh = this.phase === STATE.TITLE,
      kept = carry ? this.checkpoint : null,
      spent = this.elapsed;
    this.audio.unlock();
    this.audio.suspend(false);
    this.reset();
    if (kept) {
      this.carried = true;
      this.score = kept.score;
      this.elapsed = spent; // the clock on the run itself keeps counting
      this.checkpoint = kept;
    } else this.checkpoint = null;
    if (kept && kept.at !== 'keeper') {
      this.stage = 'islands';
      this.time = CFG.islandsTime + 30;
      this.keeper.roam();
    } else {
      this.crystals.reset();
      if (!kept) this.crystals.wake(1);
      this.world.seal(true);
      this.skiff.reset(riverA(START_Z), START_Z, 0, -50);
      this.skiff.pos.y = this.skiff.mark.y = CFG.lavaY + 17;
      this.haze = 1; // drops you out of the clouds
    }
    this.drones.wake();
    this.fsm.leave(STATE.PLAYING);
    this.ghost.begin(this.skiff);
    this.rig.blend = fresh ? 0 : 1;
    this.rig.snap = true;
    this.hud.reset();
    this.hud.count(this.crystals.left);
    this.mouse = false;
    this.last = performance.now();
    this.cursor.x = this.cursor.y = 0;
    this.holdMouse();
    if (kept?.at === 'warden') {
      this.crystals.reset();
      this.hud.count(0);
      this.time = CFG.islandsTime / 2;
      this.summon();
    } else if (kept?.at === 'keeper') {
      this.time = CFG.time / 2;
      this.wakeKeeper();
    }
    if (fresh) this.audio.whoosh(0.4);
    // every ship answers the stick its own way, so each one says how the first time it is flown
    this.tipT = this.tipped.has(this.ship) ? 0 : this.greeted ? 0.7 : 4.3;
    this.tipped.add(this.ship);
    this.hub = this.face.at = this.face.last = null;
    if (!this.greeted) {
      this.greeted = true;
      this.hud.toast(
        this.touch.on
          ? 'Left stick flies. Slide your thumb on FIRE to turn'
          : 'You fly where you look. Fly through rings for speed',
        3600,
      );
    }
  }
  pause() {
    if (!this.fsm.cover(STATE.PAUSED)) return;
    this.audio.suspend(true);
    this.keys.clear();
    this.mouse = false;
    getEl('resume').focus({ preventScroll: true });
  }
  resume() {
    if (!this.fsm.uncover(STATE.PAUSED)) return;
    this.audio.suspend(false);
    this.last = performance.now();
    this.holdMouse();
  }
  /** The last canyon crystal wakes what was holding the clouds shut. */
  wakeKeeper() {
    this.stage = 'keeper';
    this.checkpoint = { score: this.score, at: 'keeper' };
    this.time += CFG.keeperTime;
    this.keeper.summon(this.skiff);
    this.skiff.hull = Math.min(this.skiff.st.hull, this.skiff.hull + this.skiff.st.hull * 0.4);
    this.drones.dismiss();
    this.foes.release(-1);
    this.audio.dread = true;
    this.rig.shake(1);
    this.lastTick = 99;
    getEl('bossName').textContent = 'The Gatekeeper';
    getEl('boss').classList.add('on');
    this.hud.plus('+' + CFG.keeperTime + ' s');
    this.hud.toast('The Gatekeeper wakes. Break the four crystal shackles on its body', 3600);
  }
  /** The first time it goes under, say what the boiling lava means. */
  warnLeap() {
    if (!this.leapTold) this.hud.toast('It went under. Keep away from the boiling lava', 2400);
    this.leapTold = true;
  }
  /** Caught as it bursts out of the lava. */
  scorch(from: THREE.Vector3, dmg: number) {
    const s = this.skiff,
      d = _nose.copy(s.pos).sub(from).setY(0).normalize();
    if (!s.damage(dmg, d.x, d.z)) return;
    s.vel.addScaledVector(d, 30);
    s.vel.y += 26;
    this.audio.zap();
  }
  keeperHit(c: BossPart, dmg: number) {
    const was = c.alive;
    this.score += 25;
    this.audio.tick();
    const over = this.keeper.hurt(c, dmg);
    if (c.role === 'plate' && was && !c.alive) {
      this.fx.blast(c.pos.x, c.pos.y, c.pos.z, 0, 0);
      this.audio.shieldBreak(c.pos.x, c.pos.z);
      this.rig.shake(0.4);
      this.burst(0.7);
      this.earn(400);
      this.fuel();
      const s = this.skiff;
      s.hull = Math.min(s.st.hull, s.hull + s.st.hull * 0.12);
      const left = this.keeper.platesLeft;
      this.addFlow(1, left ? `${left} SHACKLE${left > 1 ? 'S' : ''} LEFT` : 'NOW THE BROW CRYSTAL');
    }
    if (over) {
      this.audio.dread = false;
      this.audio.stagger();
      this.hitstop = CFG.hitstop * 2;
      this.rig.shake(1);
      this.addFlow(2, 'GATEKEEPER FREED');
      this.earn(2500);
      this.lock = null;
      getEl('boss').classList.remove('on');
      this.hud.toast('The Gatekeeper is free. Watch it go', 2600);
    }
  }
  /** The freed serpent is gone up through the cloud layer: the clouds tear open, the wind columns come up, and the second half begins. */
  keeperDown() {
    const h = this.keeper.pos,
      s = this.skiff;
    this.stage = 'islands';
    this.time += CFG.islandsTime;
    this.lastTick = 99;
    s.hull = Math.min(s.st.hull, s.hull + s.st.hull * 0.6);
    s.boost = s.st.cell;
    this.world.seal(false);
    this.crystals.wake(2);
    this.drones.wake();
    this.hud.count(this.crystals.left);
    this.checkpoint = { score: this.score, at: 'islands' };
    this.fx.flash(h.x, h.y, h.z, 40, 0.4, 3.4, 1.8, 0.7);
    for (const d of this.world.drafts) this.fx.shock(d.x, CFG.seaY - 4, d.z, 46, 1.8, 0.9, 1.9, 1.8);
    this.rig.shake(0.8);
    this.audio.fanfare();
    this.hud.plus('+' + CFG.islandsTime + ' s');
    this.hud.toast('It tore the clouds open. Ride a wind column up', 4200);
  }
  /** The last crystal cracks the sky open: eclipse, more time, and something climbs out of the altar. */
  summon() {
    this.stage = 'warden';
    getEl('bossName').textContent = 'The Aether Warden';
    this.time += CFG.bossTime;
    this.eclipseTo = 1;
    this.fsm.to(STATE.BOSS_INTRO);
    this.warden.summon();
    this.drones.dismiss();
    this.foes.release(-1);
    this.audio.dread = true;
    this.rig.shake(1);
    this.lastTick = 99;
    const h = this.warden.home;
    this.fx.shock(h.x, 9, h.z, 80, 1.6, 1.3, 0.35, 0.75);
    getEl('boss').classList.add('on');
    this.hud.plus('+' + CFG.bossTime + ' s');
    this.hud.toast('The Aether Warden wakes', 3000);
    this.checkpoint = { score: this.score, at: 'warden' };
  }
  /** The Warden moves the fight on: say where, and hand over some time for the trip. */
  wardenTurn(phase: WardenPhase) {
    if (phase === 'climb' || phase === 'dive' || phase === 'rise') {
      this.time += CFG.bossTurn;
      this.lastTick = 99;
      this.hud.plus('+' + CFG.bossTurn + ' s');
      this.lock = null;
      this.rig.shake(0.7);
      const s = this.skiff;
      s.hull = Math.min(s.st.hull, s.hull + s.st.hull * 0.25);
      s.boost = s.st.cell;
      this.audio.roar(true);
    }
    const say: Partial<Record<WardenPhase, string>> = {
      anchors: 'Four anchors hold it here. Follow the red tethers and cut them',
      climb: 'It broke loose. Chase it round the sky',
      dive: 'It is falling into the canyon. Follow it down',
      deep: 'It feeds on the lava. Break its three pylons',
      rise: 'It is climbing back to the altar. Finish it there',
      last: 'Last stand. The Gatekeeper came back to help you',
    };
    const line = say[phase];
    if (line) this.hud.toast(line, 3600);
  }
  /** The freed serpent struck the core: a short opening for you. */
  allyStrike() {
    this.warden.stun();
    this.audio.stagger();
    this.rig.shake(0.3);
    this.addFlow(0.5, 'THE GATEKEEPER STRIKES');
    this.coreHit(8);
  }
  nodeDown(n: WardenNode) {
    this.burst(1);
    this.fx.shatter(n.pos.x, n.pos.y, n.pos.z, 0, 0, this.shotDir);
    this.audio.boom(n.pos.x, n.pos.z);
    this.wave(n.pos, 0.8);
    this.hitstop = CFG.hitstop;
    this.rig.shake(0.4);
    this.streak++;
    const last = this.warden.loseNode(n);
    this.addFlow(
      1,
      last
        ? ''
        : `${this.warden.nodesLeft} ${this.warden.phase === 'anchors' ? 'ANCHOR' : 'PYLON'}${this.warden.nodesLeft > 1 ? 'S' : ''} LEFT`,
    );
    this.earn(600);
    this.souls.spawn(n.pos, 0);
    if (last) {
      this.rig.shake(1);
      this.wave(this.warden.home, 1);
      if (this.warden.phase === 'deep') this.hud.toast('Core exposed. Roll its shots back into it', 2800);
    }
  }
  coreHit(dmg: number) {
    if (this.warden.core.alive && this.warden.harm(dmg)) this.win();
  }
  beamHit() {
    const s = this.skiff;
    if (s.safe > 0) return;
    if (s.damage(CFG.beamDamage, 0, 0)) {
      this.audio.zap();
      s.vel.multiplyScalar(0.7);
      for (let i = 0; i < 24; i++)
        this.fx.spark(
          s.pos.x + rand(-2, 2),
          s.pos.y + rand(-1, 1),
          s.pos.z + rand(-2, 2),
          rand(-22, 22),
          rand(-4, 22),
          rand(-22, 22),
          rand(0.2, 0.6),
          0.11,
          4,
          0.7,
          1.5,
        );
    }
  }
  win() {
    this.fsm.to(STATE.FINALE);
    this.winT = 0;
    this.rig.endT = 0;
    this.scale = 0.1;
    this.lock = null;
    this.eclipseTo = 0;
    this.warden.die();
    this.audio.boom();
    this.audio.stagger();
    this.audio.fanfare();
    this.audio.slow(true);
    this.audio.dread = false;
    this.rig.shake(1);
    this.wave(this.warden.home, 1.6);
    getEl('boss').classList.remove('on');
    for (const r of this.world.rings) r.pulse = 1;
    const used = this.elapsed,
      peak = this.flowPeak;
    this.medal = MEDALS.find(m => used <= m.time && peak >= m.flow) ?? null;
    this.earn(3000);
    this.score += Math.round(this.time * 50) + Math.round(this.skiff.hull * 10);
    this.checkpoint = null;
    this.earned = this.locker.earn(this.ship);
    if (this.carried) this.oldBest = this.ghost.best?.time ?? null;
    else this.oldBest = this.ghost.finish(used, { ship: this.ship, flow: peak, score: this.score });
  }
  lose(why: Outcome) {
    this.scale = 0.35;
    if (why === 'hull') {
      const p = this.skiff.pos;
      this.skiff.dead = true;
      this.skiff.reveal(false);
      this.fx.shatter(p.x, p.y, p.z, this.skiff.vel.x, this.skiff.vel.z);
      this.audio.boom();
      this.rig.shake(1);
    }
    this.audio.fall();
    this.summary(why);
  }
  summary(why: Outcome) {
    const used = this.elapsed,
      left = this.crystals.left,
      total = CRYSTALS.length,
      n = this.stage === 'canyon' ? CANYON - left : this.stage === 'keeper' ? CANYON : total - left,
      won = why === 'win',
      old = won ? this.oldBest : this.ghost.best ? this.ghost.best.time : null,
      fmt = fmtTime,
      boss = this.stage === 'warden';
    getEl('sHead').textContent = won ? 'Warden defeated' : why === 'time' ? 'Out of time' : 'Skiff lost';
    const m = won && this.medal,
      next = m && MEDALS[MEDALS.indexOf(m) - 1];
    getEl('sSay').textContent = won
      ? [
          old === null
            ? 'First full clear. Your ghost flies with you next run.'
            : used < old
              ? `New personal best by ${(old - used).toFixed(1)} s.`
              : `${(used - old).toFixed(1)} s behind your best.`,
          next ? `${next.name} needs ${fmt(next.time)} and ${next.flow}× Flow.` : '',
          this.earned ? `New skin unlocked: ${this.skiff.st.relic}.` : '',
        ].join(' ')
      : this.stage === 'keeper'
        ? `The brow crystal had ${Math.ceil(this.keeper.health * 100)}% left. Send its shots back to stagger it, and stay clear of the boiling lava.`
        : boss
          ? this.warden.core.alive || this.warden.moving
            ? `The Warden had ${Math.ceil(this.warden.health * 100)}% of its core left. Rolling a shot back hits far harder than the cannon.`
            : `${this.warden.nodesLeft} ${this.warden.phase === 'deep' ? 'pylon' : 'anchor'}${this.warden.nodesLeft > 1 ? 's' : ''} still fed the Warden. Follow the tethers to find them, and stay off the marked paths.`
          : why === 'time'
            ? `${left} crystal${left > 1 ? 's' : ''} left standing. Every crystal you break adds ${CFG.soulTime} seconds, and speed rings save plenty more.`
            : 'The hull gave out. Give the pillars some room, and fly through rings to patch it up.';
    const rows: [string, string | number, boolean?][] = [
      ['Time', fmt(used)],
      ['Crystals', `${n} of ${total}`],
      ['Enemies down', this.drones.kills + this.foes.kills],
      ['Shots returned', this.drones.deflects],
      ['Rings', this.ringsHit],
      ['Peak Flow', this.flowPeak + '×'],
      ['Accuracy', this.shots ? Math.round(Math.min(1, this.hits / this.shots) * 100) + '%' : '0%'],
      ['Hull', Math.round((this.skiff.hull / this.skiff.st.hull) * 100) + '%'],
    ];
    if (this.ghost.best) rows.splice(1, 0, ['Best clear', fmt(this.ghost.best.time)]);
    getEl('sRows').replaceChildren(
      ...rows.concat([['Score', this.score.toLocaleString('en-US'), true]]).flatMap(([a, b, big]) => {
        const x = document.createElement('span'),
          y = document.createElement('b');
        x.textContent = a;
        y.textContent = String(b);
        if (big) x.className = y.className = 'big';
        return [x, y];
      }),
    );
    const md = getSvg('medal');
    md.setAttribute('class', m ? 'on ' + m.id.toLowerCase() : '');
    getEl('medalName').textContent = m ? m.name : '';
    if (m) this.audio.medal();
    getEl('summary').classList.toggle('won', !!m);
    getEl('wear').hidden = !won || !this.earned;
    getEl('wear').textContent = `Wear the ${this.skiff.st.relic}`;
    getEl('carry').hidden = !this.checkpoint || won;
    getEl('carry').textContent = {
      keeper: 'Continue from the Gatekeeper',
      islands: 'Continue from the islands',
      warden: 'Continue from the Warden',
    }[this.checkpoint?.at ?? 'islands'];
    getEl('again2').classList.toggle('main', !this.checkpoint || won);
    this.offerPost({ id: runId(), score: this.score, time: won ? used : null, chassis: this.ship });
    this.fsm.to(STATE.SUMMARY);
    getEl('boss').classList.remove('on');
  }

  /** Fresh callsign form for this run. Each run carries its own id, so it can be saved once and only once. */
  offerPost(run: RunResult) {
    this.run = run;
    this.field.value = suggestCallsign();
    this.field.disabled = false;
    this.postBtn.disabled = false;
    this.postBtn.textContent = 'SAVE SCORE';
    getEl('postMsg').textContent = '';
    getEl('post').hidden = run.score <= 0;
  }
  saveScore() {
    const run = this.run,
      btn = this.postBtn,
      msg = getEl('postMsg');
    if (!run || btn.disabled) return;
    this.panel.mine = run.id;
    const r = this.board.submit(run, this.field.value);
    if (!r.ok) {
      msg.textContent = r.message;
      this.field.focus();
      return;
    }
    btn.disabled = this.field.disabled = true;
    btn.textContent = 'Saved';
    msg.textContent = r.kept
      ? `You are #${r.rank} on this device.`
      : `You are #${r.rank}, but this browser is blocking storage, so the score will be gone when you close the page.`;
  }

  /* ---- Flow: everything stylish feeds it, damage and idling drain it ---- */
  get flow() {
    return 1 + Math.min(CFG.flowMax - 1, Math.floor(this.flowPts + 1e-4));
  }
  get over() {
    return this.flow >= CFG.overdrive;
  }
  addFlow(n: number, label = '') {
    const was = this.flow;
    this.flowPts = Math.min(CFG.flowMax - 1 + 0.99, this.flowPts + n);
    this.flowT = CFG.flowHold;
    const now = this.flow;
    this.flowPeak = Math.max(this.flowPeak, now);
    if (now > was) {
      this.audio.flowUp(now);
      this.hud.flowPop();
      if (was < CFG.overdrive && now >= CFG.overdrive) {
        label = 'OVERDRIVE!';
        const p = this.skiff.pos;
        this.fx.shock(p.x, p.y, p.z, 11, 0.4, 2.6, 1.8, 0.6, false);
        this.rig.punch(6);
      }
    }
    if (now > was) this.hud.call(`FLOW x${now}`, now >= CFG.overdrive ? 'hot' : 'flow');
    if (label) this.hud.call(label, /DEFLECT|SENDER|STAGGER/.test(label) ? 'parry' : now >= CFG.overdrive ? 'hot' : '');
  }
  breakFlow() {
    this.streak = 0;
    const was = this.flow;
    this.flowPts = Math.max(0, this.flowPts * 0.5 - 0.5);
    if (this.flow < was) {
      this.audio.flowDown();
      this.hud.flowPop(true);
    }
  }
  earn(n: number) {
    this.score += n * this.flow;
  }
  wave(p: THREE.Vector3, k: number) {
    this.ripple.p.copy(p);
    this.ripple.t = 0;
    this.ripple.k = k;
    const g = this.world.grassU.uWave.value;
    g.set(p.x, p.z, 0, k);
  }

  /* ---- simulation ---- */
  shatter(c: Crystal, ram?: boolean) {
    this.crystals.kill(c);
    this.fx.shatter(c.pos.x, c.pos.y, c.pos.z, this.skiff.vel.x, this.skiff.vel.z, this.shotDir);
    this.audio.boom(c.pos.x, c.pos.z);
    this.wave(c.pos, 1);
    this.hitstop = CFG.hitstop;
    const d = c.pos.distanceTo(this.skiff.pos);
    this.rig.shake(clamp(1 - d / 170, 0.28, 0.72));
    this.burst(1);
    this.streak++;
    this.addFlow(1 + Math.min(this.streak - 1, 4) * 0.15, this.crystals.left === 1 ? 'ONE LEFT' : ram ? 'RAMMED IT!' : '');
    this.hud.call('+' + (500 * this.flow).toLocaleString('en-US'), 'gain', c.pos);
    this.earn(500);
    this.hud.pop(this.crystals.left);
    const gap = this.carried ? null : this.ghost.split(this.elapsed);
    if (gap !== null) this.hud.split(gap);
    this.souls.spawn(c.pos, CFG.soulTime);
    this.fuel();
    const s = this.skiff;
    s.hull = Math.min(s.st.hull, s.hull + s.st.hull * 0.12); // every crystal patches you up a little
    const fell = this.foes.release(c.i);
    if (fell) {
      this.earn(100 * fell);
      this.hud.call(fell > 1 ? `${fell} ENEMIES FELL` : 'ENEMY FELL', 'flow');
    }
    if (this.crystals.left === 0) {
      if (this.stage === 'canyon') this.wakeKeeper();
      else this.summon();
    }
  }
  /** Every kill feeds the Kestrel's afterburner. */
  fuel() {
    const s = this.skiff;
    if (s.st.drive === 'afterburner') s.boost = Math.min(s.st.cell, s.boost + s.st.cell * CFG.killFuel);
  }
  /** A quick radial swell of bloom and field of view on every kill. */
  burst(k: number) {
    this.pulse = Math.max(this.pulse, k);
    this.rig.punch(3 + k * 5);
  }
  wreck(d: SentinelDrone | Foe, returned?: boolean) {
    const worth = d.kind === 'brute' ? 900 : d.kind === 'turret' ? 400 : 300,
      pay = returned ? worth * 2 : worth;
    if (d.kind === 'drone') this.drones.kill(d);
    else this.foes.kill(d);
    this.fx.blast(d.pos.x, d.pos.y, d.pos.z, this.skiff.vel.x * 0.2, this.skiff.vel.z * 0.2);
    if (d.kind === 'brute') {
      this.fx.flash(d.pos.x, d.pos.y, d.pos.z, 17, 0.25, 3, 1.4, 0.5);
      this.fx.shock(d.pos.x, d.pos.y, d.pos.z, 20, 0.5, 2.8, 1.1, 0.4, false);
    }
    this.audio.boom(d.pos.x, d.pos.z);
    this.burst(d.kind === 'brute' ? 1 : 0.6);
    this.hud.call('+' + (pay * this.flow).toLocaleString('en-US'), 'gain', d.pos);
    this.wave(d.pos, 0.6);
    this.hitstop = CFG.hitstop;
    this.rig.shake(d.kind === 'brute' ? 0.5 : 0.34);
    this.streak++;
    const name = { drone: 'SENTINEL', flanker: 'FLANKER', turret: 'TURRET', brute: 'BRUTE' }[d.kind];
    this.addFlow(returned ? 1.5 : d.kind === 'brute' ? 2 : 1, returned ? 'RETURN TO SENDER' : name + ' DOWN');
    this.earn(pay);
    this.fuel();
    if (d.kind !== 'flanker') this.souls.spawn(d.pos, d.kind === 'brute' ? 3 : 0);
  }
  /** Damage that comes in one lump: what a shield doesn't absorb carries on into the body. */
  smite(c: Target, x: number, y: number, z: number, nx: number, nz: number, dmg: number) {
    const sh = c.sh;
    this.strike(c, x, y, z, nx, nz, dmg);
    if (sh > 0 && c.sh <= 0 && c.alive && dmg - sh >= 1) this.strike(c, x, y, z, nx, nz, dmg - sh);
  }
  strike(c: Target, x: number, y: number, z: number, nx: number, nz: number, dmg = 1) {
    this.hud.mark(c.sh > 0 ? 'soft' : (c.kind === 'crystal' || c.kind === 'node') && c.cracked ? 'kill' : '');
    if (c.kind === 'core') {
      this.fx.hit(x, y, z, nx, nz, 4, 1.8, 0.6);
      this.audio.tick();
      this.score += 25;
      this.coreHit(dmg);
      return;
    }
    if (c.kind === 'part') {
      this.fx.hit(x, y, z, nx, nz, 4, c.role === 'plate' ? 2 : 1.3, 0.5);
      this.keeperHit(c, dmg);
      return;
    }
    if (isFoe(c)) {
      const plate = c.sh > 0 && this.shotDir.dot(c.face) < -0.3; // hit on the side it is facing
      if (plate) {
        c.sh = Math.max(0, c.sh - dmg);
        this.fx.hit(x, y, z, nx, nz, 3.6, 1.5, 0.4);
        this.audio.shield(1 - c.sh / CFG.brutePlate);
        this.score += 10;
        if (c.sh <= 0) {
          this.audio.shieldBreak(c.pos.x, c.pos.z);
          this.fx.shock(c.pos.x, c.pos.y, c.pos.z, 11, 0.35, 3, 1.2, 0.4, false);
          this.hud.call('PLATE BROKEN', 'hot', c.pos);
        }
      } else {
        c.hp -= dmg;
        c.hit = 1;
        this.fx.hit(x, y, z, nx, nz, 3.8, 0.9, 0.8);
        this.audio.tick();
        this.score += 25;
        if (c.hp <= 0) this.wreck(c);
      }
      return;
    }
    if (c.sh > 0) {
      // the shield takes it, flaring where the bolt landed
      c.shield?.hit(x, y, z);
      c.sh -= dmg;
      c.hit = Math.max(c.hit, 0.3);
      this.fx.hit(
        x,
        y,
        z,
        nx,
        nz,
        c.kind === 'drone' ? 3.4 : 2.4,
        c.kind === 'drone' ? 1.5 : 0.9,
        c.kind === 'drone' ? 0.5 : 2.2,
      );
      this.score += 10;
      if (c.kind === 'node') c.sh = Math.max(0, c.sh);
      if (c.sh <= 0) {
        c.shield?.drop();
        this.audio.shieldBreak(c.pos.x, c.pos.z);
        this.fx.shock(c.pos.x, c.pos.y, c.pos.z, 9, 0.3, 2, 0.9, 1.4, false);
      } else this.audio.shield(1 - c.sh / CFG.crystalShield);
      return;
    }
    this.fx.hit(x, y, z, nx, nz, 3.8, 0.7, 1.5);
    this.audio.tick();
    this.score += 25;
    c.hit = 1;
    if (c.kind === 'drone') {
      c.hp -= dmg;
      if (c.hp <= 0) this.wreck(c);
      return;
    }
    // crystals and pylons break in two stages: the first hit cracks the shell, the next one takes it apart along the shot
    if (!c.cracked) {
      c.cracked = true;
      c.hold = CFG.crackHold;
      if (c.kind === 'node') this.warden.crackNode(c);
      this.fx.crack(c.pos.x, c.pos.y, c.pos.z, this.shotDir);
      this.audio.crack(c.pos.x, c.pos.z);
      this.rig.shake(0.18);
      this.rig.punch(1.5);
      return;
    }
    if (c.hold > 0) return;
    if (c.kind === 'node') this.nodeDown(c);
    else this.shatter(c);
  }
  /* barrel roll: a fresh tap of Space with something about to hit you */
  /** Which way a roll goes: with the strafe, or either way. Positive is left. */
  get lean() {
    const s = this.inp.steer;
    return s < -0.15 ? -1 : s > 0.15 ? 1 : Math.random() < 0.5 ? -1 : 1;
  }
  /** The Space move, whenever there is one in hand. */
  freeRoll() {
    return this.fsm.inControl && this.skiff.trick(this.lean, this.inp);
  }
  /** The same, but only if something is about to hit: lets the thumb button share boost and the Space move. */
  tapRoll() {
    const s = this.skiff,
      o = this.drones.threat;
    let go = o && o.life > 0 && !o.back && (o.tti < s.st.rollWindow || o.p.distanceTo(s.pos) < 17);
    if (!go)
      for (const b of this.warden.beams)
        if (b.state === 'fire' && b.tip.distanceTo(s.pos) < 26) {
          go = true;
          break;
        }
    if (!go)
      for (const g of this.world.gates) {
        const dx = s.pos.x - g.x,
          dz = s.pos.z - g.z,
          side = dx * g.nx + dz * g.nz,
          v = s.vel.x * g.nx + s.vel.z * g.nz;
        if (
          Math.abs(side) < 22 &&
          side * v < 0 &&
          Math.abs(v) > 10 &&
          Math.abs(dx * g.nz - dz * g.nx) < 9 &&
          Math.abs(s.pos.y - g.y) < 9
        ) {
          go = true;
          break;
        }
      }
    return go ? s.trick(this.lean, this.inp) : false;
  }
  parried(o: PlasmaOrb) {
    const s = this.skiff;
    s.bubble.hit(o.p.x, o.p.y, o.p.z);
    this.audio.parry();
    this.hitstop = CFG.hitstop;
    this.rig.shake(0.2);
    this.fx.hit(o.p.x, o.p.y, o.p.z, 0, 0, 1, 3.4, 3);
    this.fx.flash(o.p.x, o.p.y, o.p.z, 8, 0.16, 0.8, 2.6, 2.3);
    this.fx.shock(s.pos.x, s.pos.y, s.pos.z, 8, 0.3, 0.6, 2.4, 2.1, false);
    this.addFlow(1, 'PARRY DEFLECT!');
    this.earn(200);
  }
  returnHit(t: Target, o: PlasmaOrb) {
    if (t.kind === 'core') {
      const w = this.warden,
        fresh = w.stun();
      this.fx.blast(o.p.x, o.p.y, o.p.z, 0, 0, true);
      this.fx.flash(o.p.x, o.p.y, o.p.z, 11, 0.16, 0.8, 2, 1.8);
      this.fx.shock(w.home.x, w.home.y, w.home.z, 30, 0.5, 0.5, 1.5, 1.35, false);
      this.audio.stagger();
      this.wave(w.home, 0.9);
      this.hitstop = CFG.hitstop * 2;
      this.rig.shake(0.5);
      this.addFlow(1, fresh ? 'WARDEN STAGGERED!' : '');
      this.earn(500);
      const dmg = CFG.returnDamage * (fresh ? 0.5 : 0.25);
      this.coreHit(dmg);
      return;
    } // stagger doubles damage, so the first return lands in full
    if (t.kind === 'part') {
      this.keeper.stun = 2;
      this.fx.blast(o.p.x, o.p.y, o.p.z, 0, 0, true);
      this.fx.flash(o.p.x, o.p.y, o.p.z, 12, 0.18, 0.8, 2.4, 2.1);
      this.audio.stagger();
      this.hitstop = CFG.hitstop * 2;
      this.addFlow(1, 'GATEKEEPER STAGGERED');
      this.earn(400);
      this.keeperHit(t, 26);
      return;
    }
    if (t.kind === 'drone' || t.kind === 'flanker' || t.kind === 'turret') this.wreck(t, true);
    else if (t.kind === 'brute') {
      this.fx.flash(o.p.x, o.p.y, o.p.z, 9, 0.18, 0.8, 2.6, 2.2);
      t.sh = 0;
      t.hp -= 8;
      t.hit = 1;
      if (t.hp <= 0) this.wreck(t, true);
    } else {
      for (let i = 0; i < 3 && t.alive; i++) this.strike(t, o.p.x, o.p.y, o.p.z, 0, 0);
      this.fx.flash(o.p.x, o.p.y, o.p.z, 6, 0.15, 0.8, 2.4, 2.1);
    }
  }
  orbHit(o: PlasmaOrb) {
    const s = this.skiff,
      L = len(o.v.x, o.v.z) || 1;
    this.fx.shock(o.p.x, o.p.y, o.p.z, 8, 0.3, 2.8, 1, 0.3, false);
    this.fx.flash(o.p.x, o.p.y, o.p.z, 7, 0.16, 2.8, 1.2, 0.4);
    if (this.plated(o.v)) return;
    if (s.damage(o.dmg, o.v.x / L, o.v.z / L)) {
      s.vel.x += (o.v.x / L) * 12;
      s.vel.z += (o.v.z / L) * 12;
      this.audio.zap();
    }
  }
  /** The Scarab's ram plate swallows anything travelling at it from the front. */
  plated(v: THREE.Vector3) {
    const s = this.skiff;
    if (!s.plated || v.dot(this.rig.aim) > -0.15 * v.length()) return false;
    s.flash = Math.max(s.flash, 0.5);
    this.audio.shield(0.3);
    this.addFlow(0.3);
    return true;
  }
  /** A turret's beam connected. */
  rayHit(f: Foe) {
    const s = this.skiff;
    if (s.safe > 0 || this.plated(f.face)) return;
    if (s.damage(14, f.face.x, f.face.z)) {
      this.audio.zap();
      s.vel.addScaledVector(f.face, 14);
    }
  }
  /** Caught in a brute's slam. */
  slam(f: Foe) {
    const s = this.skiff,
      d = _nose.copy(s.pos).sub(f.pos).normalize();
    s.vel.addScaledVector(d, 46);
    s.damage(16, d.x, d.z);
    this.rig.shake(0.5);
  }
  /** The Scarab's Space move. The skiff's own parry throws the shots back; this is the shove. */
  bulwark() {
    const p = this.skiff.pos,
      R = this.skiff.st.parry;
    this.audio.bulwark();
    this.rig.shake(0.3);
    this.rig.punch(4);
    this.wave(p, 0.8);
    // not a bubble: a wall of stone plates thrown outward in a ring, over two rings that run along the level
    this.fx.shock(p.x, p.y, p.z, R * 1.15, 0.45, 2.8, 1.9, 0.5);
    this.fx.shock(p.x, p.y - 1.5, p.z, R * 0.75, 0.32, 2.8, 1.9, 0.5);
    this.fx.flash(p.x, p.y, p.z, 9, 0.16, 2.4, 1.8, 0.7);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + rand(-0.08, 0.08),
        v = rand(30, 44);
      this.fx.shard(p.x + Math.cos(a) * 3, p.y + rand(-1.4, 1.4), p.z + Math.sin(a) * 3, Math.cos(a) * v, rand(-2, 7), Math.sin(a) * v, rand(0.5, 0.8), rand(0.7, 1.3), 0.5, 0.34, 0.14);
      this.fx.spark(p.x + Math.cos(a) * 3, p.y, p.z + Math.sin(a) * 3, Math.cos(a) * v * 1.4, rand(-2, 2), Math.sin(a) * v * 1.4, 0.4, 0.14, 2.8, 1.9, 0.5, 0, 1.5);
    }
    for (const c of this.targets) {
      if (!c.alive || (c.kind !== 'drone' && !isFoe(c)) || c.pos.distanceTo(p) > R) continue;
      this.shotDir.copy(c.pos).sub(p).normalize();
      if (isFoe(c)) c.vel.addScaledVector(this.shotDir, c.kind === 'turret' ? 0 : 60);
      this.smite(c, c.pos.x, c.pos.y, c.pos.z, -this.shotDir.x, -this.shotDir.z, 5);
    }
  }
  /** The Orrery's Space move. Where the Manta's blink draws a straight line, this lights the path it really flew, and
      lands on a clock face: flat rings, one inside the next. */
  rewound(path: Float32Array, n: number) {
    const { lure, pos } = this.skiff,
      [r, g, b] = this.skiff.st.glow;
    this.audio.rewind();
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++)
        this.fx.spark(path[i * 4] + rand(-0.7, 0.7), path[i * 4 + 1] + rand(-0.7, 0.7), path[i * 4 + 2] + rand(-0.7, 0.7), 0, 0, 0, rand(0.5, 0.9), 0.15, 3.6, 2.5, 1, 0, 0);
    this.fx.shock(pos.x, pos.y, pos.z, 5, 0.45, 3.6, 2.5, 1);
    this.fx.shock(pos.x, pos.y, pos.z, 9, 0.55, r, g, b);
    this.fx.shock(pos.x, pos.y, pos.z, 13, 0.65, 3.6, 2.5, 1);
    this.fx.shock(lure.x, lure.y, lure.z, 6, 0.3, r, g, b);
    this.fx.flash(pos.x, pos.y, pos.z, 7, 0.2, 3.6, 2.5, 1);
    this.rig.shake(0.12);
  }
  blinked() {
    const { lure, pos } = this.skiff,
      [r, g, b] = this.skiff.st.glow;
    this.audio.blink();
    this.rig.punch(7);
    // a slit in the air at each end, the one it left and the one it came out of, and a straight thread between. No shells
    for (const p of [lure, pos]) {
      this.fx.flash(p.x, p.y, p.z, 4, 0.14, r, g, b);
      for (let i = 0; i < 20; i++) {
        const up = (i / 19 - 0.5) * 9;
        this.fx.spark(p.x, p.y + up, p.z, 0, up * 5, 0, rand(0.3, 0.5), 0.26 - Math.abs(up) * 0.035, r + 1, g + 1, b + 1, 0, 6);
      }
    }
    for (let i = 0; i < 26; i++) {
      const k = i / 26;
      this.fx.spark(
        lerp(lure.x, pos.x, k),
        lerp(lure.y, pos.y, k),
        lerp(lure.z, pos.z, k),
        rand(-4, 4),
        rand(-4, 4),
        rand(-4, 4),
        rand(0.3, 0.7),
        0.1,
        r,
        g,
        b,
        0,
        2,
      );
    }
  }
  closeCall() {
    this.addFlow(0.5, '+CLOSE CALL');
    this.earn(50);
  }
  gateHit(g: LaserGate) {
    const s = this.skiff;
    if (s.safe > 0) return;
    if (s.damage(10, g.nx * Math.sign(s.vel.x * g.nx + s.vel.z * g.nz) * -1, 0)) {
      this.audio.zap();
      s.vel.multiplyScalar(0.62);
      for (let i = 0; i < 22; i++)
        this.fx.spark(
          s.pos.x + rand(-2, 2),
          s.pos.y + rand(-1, 1),
          s.pos.z + rand(-2, 2),
          rand(-20, 20),
          rand(-6, 18),
          rand(-20, 20),
          rand(0.2, 0.6),
          0.1,
          4,
          1.2,
          0.3,
        );
    }
  }
  gateClear(g: LaserGate) {
    this.addFlow(1, '+GATE THREADED');
    this.earn(150);
    const s = this.skiff;
    s.boost = Math.min(s.st.cell, s.boost + 0.2);
    this.audio.chime(3);
  }
  take(o: Soul) {
    const s = this.skiff;
    s.boost = Math.min(s.st.cell, s.boost + CFG.soulBoost);
    s.hull = Math.min(s.st.hull, s.hull + 5);
    this.audio.soul();
    this.fx.flash(s.pos.x, s.pos.y, s.pos.z, 6, 0.2, o.time ? 0.5 : 2.4, o.time ? 2.2 : 1.6, o.time ? 2 : 0.5);
    this.fx.shock(s.pos.x, s.pos.y, s.pos.z, 6, 0.3, o.time ? 0.5 : 2, o.time ? 2 : 1.4, o.time ? 1.8 : 0.4, false);
    if (o.time && this.flying) {
      this.time += o.time;
      this.lastTick = 99;
      this.hud.plus('+' + o.time + ' s');
    }
  }
  /** Near-miss: skim a pillar while drifting or at burst speed, and get clear of it without touching. */
  nearMiss() {
    const s = this.skiff,
      fast = s.drift || s.speed > 58;
    for (const c of this.world.colliders) {
      if (c.top < s.pos.y || c.low > s.pos.y) continue;
      const d = len(c.x - s.pos.x, c.z - s.pos.z) - c.r;
      if (d < 4.6) {
        if (!c.nm && fast) c.nm = 1;
      } else if (d > 6 && c.nm) {
        if (c.nm === 1 && this.missT <= 0 && this.flying) {
          this.missT = 0.35;
          this.addFlow(0.5, '+NEAR MISS');
          this.earn(50);
          this.audio.whoosh(0.35); // not the Kestrel's roll: that sound is its Space move's alone
        }
        c.nm = 0;
      }
    }
  }
  /** The nearest thing to the crosshair wins the lock. Thumbs get a wider cone than a mouse. */
  aim() {
    const from = this.rig.eye,
      F = this.rig.sight(),
      s = this.skiff,
      wide = this.touch.on ? TOUCH.cone : 0.04;
    let best: Target | null = null,
      bs = 1e9;
    for (const c of this.targets) {
      if (!c.alive) continue;
      _aim.copy(c.pos).sub(from);
      const d = _aim.length();
      if (d < 6 || c.pos.distanceTo(s.pos) > CFG.lockRange) continue;
      const a = Math.acos(clamp(_aim.dot(F) / d, -1, 1));
      if (a > (c.kind === 'flanker' ? wide * 1.8 + 7 / d : wide + (c.kind === 'core' ? 13 : 4.6) / d)) continue; // flyers get a more forgiving sight
      const q = a * 130 + d * 0.3 - (c === this.lock ? 6 : 0) - (c.kind === 'drone' && c.state === 'charge' ? 8 : 0);
      if (q < bs) {
        bs = q;
        best = c;
      }
    }
    this.lock = best;
  }
  /** Direction from a muzzle to whatever the crosshair covers. */
  aimFrom(m: THREE.Vector3, out: THREE.Vector3) {
    const t = this.lock;
    if (t) {
      out.copy(t.pos);
      if (isFoe(t)) out.addScaledVector(t.vel, t.pos.distanceTo(m) / CFG.boltSpeed); // shoots at where it will be
    } else out.copy(this.rig.eye).addScaledVector(this.rig.aim, 110);
    return out.sub(m).normalize();
  }
  shoot() {
    const s = this.skiff,
      st = s.st;
    if (s.fireT > 0) return;
    s.fireT = this.over ? st.overGap : st.fireGap;
    const scatter = st.gun === 'scatter',
      t = st.tint;
    for (let k = 0; k < (scatter ? 7 : 1); k++) {
      const m = s.muzzle[scatter ? k % 2 : (s.gun ^= 1)];
      this.aimFrom(m, _aim);
      if (scatter && k)
        _aim.set(_aim.x + rand(-0.085, 0.085), _aim.y + rand(-0.07, 0.07), _aim.z + rand(-0.085, 0.085)).normalize(); // one true pellet, six loose ones
      this.bolts.fire(m, _aim, Math.max(0, s.fwd), scatter ? null : this.lock, st, this.over);
      this.shots++;
      if (k < 2) this.fx.flash(m.x, m.y, m.z, scatter ? 3 : 1.5, scatter ? 0.1 : 0.07, t[0] * 0.6, t[1] * 0.6, t[2] * 0.6);
      for (let i = 0; i < 3; i++)
        this.fx.spark(
          m.x,
          m.y,
          m.z,
          _aim.x * 45 + s.vel.x + rand(-7, 7),
          _aim.y * 45 + s.vel.y + rand(-4, 6),
          _aim.z * 45 + s.vel.z + rand(-7, 7),
          0.12,
          0.05,
          t[0],
          t[1],
          t[2],
        );
    }
    s.recoil = scatter ? 2.6 : 1;
    this.rig.shake(scatter ? 0.11 : 0.035);
    if (scatter) {
      s.vel.addScaledVector(this.rig.aim, -3);
      this.audio.scatter();
    } else if (st.gun === 'sting') this.audio.sting();
    else this.audio.pew(1);
  }
  /** The Orrery's sunbeam: always on while you hold fire, and hotter the longer it stays on the same target. */
  sear(dt: number) {
    const s = this.skiff,
      b = this.beam;
    if (!this.inp.fire || s.dead) {
      this.heat = Math.max(0, this.heat - dt * 1.6);
      b.visible = false;
      return;
    }
    if (this.lock !== this.heatOn) {
      this.heatOn = this.lock;
      this.heat *= 0.35;
    }
    this.heat = clamp(this.heat + (this.lock ? dt / 1.7 : -dt * 0.6), 0, 1);
    const from = _from.copy(s.muzzle[0]).add(s.muzzle[1]).multiplyScalar(0.5),
      dir = this.aimFrom(from, _dir);
    let L = this.world.span(from, dir, CFG.sunReach),
      hit: Target | null = null;
    for (const c of this.targets) {
      if (!c.alive) continue;
      const q = clamp(_v1.copy(c.pos).sub(from).dot(dir), 0, L);
      if (_v1.copy(from).addScaledVector(dir, q).distanceToSquared(c.pos) > (Math.sqrt(reachOf(c)) + 0.35) ** 2) continue;
      hit = c;
      L = q;
    }
    const x = from.x + dir.x * L,
      y = from.y + dir.y * L,
      z = from.z + dir.z * L,
      w = 0.13 + this.heat * 0.24;
    b.visible = true;
    b.position.copy(from);
    b.quaternion.setFromUnitVectors(_v1.set(0, 0, 1), dir);
    b.scale.set(w, w, L).multiplyScalar(1);
    b.scale.x = b.scale.y = w * (0.85 + 0.15 * Math.sin(TIME.value * 60));
    b.material.color.setRGB(2.6 + this.heat * 1.8, 1.5 + this.heat * 1.1, 0.45 + this.heat * 0.9);
    if (s.fireT > 0) return;
    s.fireT = this.over ? s.st.overGap : s.st.fireGap;
    this.shots++;
    this.audio.sear(this.heat);
    this.fx.flash(from.x, from.y, from.z, 1.6, 0.1, 2.6, 1.6, 0.6);
    if (hit) {
      this.hits++;
      this.shotDir.copy(dir);
      this.smite(hit, x, y, z, -dir.x, -dir.z, s.st.dmg * (0.55 + this.heat * 1.35));
    } else if (L < CFG.sunReach - 1) this.fx.hit(x, y, z, -dir.x, -dir.z, 3, 1.8, 0.6);
    const near = (p: THREE.Vector3, r: number) => {
      const q = clamp(_v1.copy(p).sub(from).dot(dir), 0, L);
      return _v1.copy(from).addScaledVector(dir, q).distanceToSquared(p) < r * r;
    };
    for (const q of this.bay.barrels) if (q.alive && near(q.p, 1.5)) this.bay.light(q, 0.05);
    for (const h of this.bay.shells) if (h.hp > 0 && near(h.p, 3.2)) this.chip(h, 1);
  }
  /** The Dragonfly's darts stay in; the fifth sets off all of them. */
  sting(c: Target, x: number, y: number, z: number) {
    if (!c.alive) return;
    const n = (this.stings.get(c) ?? 0) + 1;
    this.stings.set(c, n % 5);
    if (n < 5) return;
    this.fx.flash(x, y, z, 7, 0.16, 1.3, 3.4, 0.6);
    this.fx.shock(x, y, z, 6, 0.26, 1.2, 3, 0.6, false);
    for (let i = 0; i < 14; i++) {
      // the darts themselves, thrown out as splinters
      const a = rand(TAU),
        u = rand(-1, 1),
        h = Math.sqrt(1 - u * u);
      this.fx.spark(x, y, z, Math.cos(a) * h * 30, u * 30, Math.sin(a) * h * 30, rand(0.2, 0.4), 0.07, 1.7, 3.6, 0.9, 0, 4);
    }
    this.audio.stingBurst(x, z);
    this.smite(c, x, y, z, -this.shotDir.x, -this.shotDir.z, 3.4);
    for (const q of this.targets)
      if (q !== c && q.alive && q.pos.distanceToSquared(c.pos) < 64)
        this.smite(q, q.pos.x, q.pos.y, q.pos.z, -this.shotDir.x, -this.shotDir.z, 2);
  }
  /** Crackling points left along a boost. Enemies that touch them burn, and shots that cross them fizzle. */
  liveWake(dt: number) {
    const s = this.skiff,
      W = this.wakes;
    if (s.st.drive === 'wake' && s.boosting && !s.dead && s.pos.distanceToSquared(this.wakeAt) > 12) {
      this.wakeAt.copy(s.pos);
      const w = W[(this.wakeI = (this.wakeI + 1) % W.length)];
      w.p.copy(s.pos);
      w.life = 2.6;
    }
    this.wakeTick -= dt;
    const bite = this.wakeTick <= 0;
    if (bite) this.wakeTick = 0.2;
    let any = false;
    for (const w of W) {
      if (w.life <= 0) continue;
      any = true;
      w.life -= dt;
      const { x, y, z } = w.p;
      if (w.life < 2.35 && Math.random() < dt * 15)
        // not right behind the ship, where it would fill the view
        this.fx.spark(
          x + rand(-1.6, 1.6),
          y + rand(-1.6, 1.6),
          z + rand(-1.6, 1.6),
          rand(-9, 9),
          rand(-9, 9),
          rand(-9, 9),
          rand(0.15, 0.4),
          rand(0.06, 0.15),
          1.3,
          3.6,
          0.7,
          0,
          2,
        );
      if (bite)
        for (const o of this.drones.orbs.items) if (o.life > 0 && !o.back && o.p.distanceToSquared(w.p) < 14) this.drones.fizz(o);
    }
    if (!bite || !any) return;
    for (const c of this.targets) {
      if (!c.alive) continue;
      const r = Math.sqrt(reachOf(c)) + 5.5;
      if (!W.some(w => w.life > 0 && w.p.distanceToSquared(c.pos) < r * r)) continue;
      this.shotDir.copy(UPWARD);
      this.smite(c, c.pos.x, c.pos.y, c.pos.z, 0, 0, 2.2);
      this.fx.flash(c.pos.x, c.pos.y, c.pos.z, 4, 0.1, 1.2, 3.2, 0.6);
    }
  }
  /** The Manta's lance: hold to charge, let go to fire. Held at full charge it goes off by itself, so auto fire works too. */
  charge(dt: number) {
    const s = this.skiff,
      full = CFG.lance * (this.over ? 0.65 : 1);
    if (this.inp.fire && s.fireT <= 0) {
      this.lanceK = Math.min(1, this.lanceK + dt / full);
      if (this.lanceK >= 1) this.lanceHold += dt;
      if (this.lanceHold < 0.22 || s.phased) {
        const m = s.muzzle[(Math.random() * 2) | 0];
        if (Math.random() < 0.6)
          this.fx.spark(
            m.x + rand(-1, 1),
            m.y + rand(-1, 1),
            m.z + rand(-1, 1),
            s.vel.x,
            s.vel.y,
            s.vel.z,
            0.14,
            0.05 + this.lanceK * 0.09,
            1.9,
            0.9,
            3.6,
            0,
            0,
          );
        return;
      }
    } else if (this.lanceK <= 0 || s.phased) return; // out of phase it can only be held
    this.lance(this.lanceK);
    this.lanceK = this.lanceHold = 0;
    s.fireT = this.over ? s.st.overGap : s.st.fireGap;
  }
  /** Fires along a line at once, through everything soft, until it meets rock. */
  lance(k: number) {
    const s = this.skiff,
      power = Math.max(1, s.st.dmg * k * k),
      wide = 0.4 + k * 1.1;
    _nose.copy(s.muzzle[0]).add(s.muzzle[1]).multiplyScalar(0.5);
    this.aimFrom(_nose, _aim);
    const from = _nose.clone(),
      dir = _aim.clone(),
      L = this.world.span(from, dir, CFG.lanceReach),
      off = (p: THREE.Vector3) => {
        const q = clamp(_v1.copy(p).sub(from).dot(dir), 0, L);
        return _v1.copy(from).addScaledVector(dir, q).distanceTo(p);
      };
    this.shots++;
    let hit = false;
    for (const c of this.targets) {
      if (!c.alive || off(c.pos) > Math.sqrt(reachOf(c)) + wide) continue;
      hit = true;
      this.shotDir.copy(dir);
      this.smite(c, _v1.x, _v1.y, _v1.z, -dir.x, -dir.z, power);
    }
    if (hit) this.hits++;
    for (const b of this.bay.barrels) if (b.alive && off(b.p) < 1.3 + wide) this.bay.light(b, 0.04);
    for (const h of this.bay.shells) if (h.hp > 0 && off(h.p) < 3 + wide) this.chip(h, 1 + k * 5);
    const r = this.ray;
    r.position.copy(from);
    r.quaternion.setFromUnitVectors(_v1.set(0, 0, 1), dir);
    r.scale.set(0.12 + k * 0.5, 0.12 + k * 0.5, L);
    r.userData.k = k;
    r.userData.t = 0;
    r.visible = true;
    for (let i = 0; i < 10 + k * 34; i++) {
      const q = rand(L);
      this.fx.spark(
        from.x + dir.x * q,
        from.y + dir.y * q,
        from.z + dir.z * q,
        rand(-6, 6),
        rand(-6, 6),
        rand(-6, 6),
        rand(0.2, 0.6),
        rand(0.05, 0.12),
        1.9,
        0.9,
        3.6,
        0,
        1.5,
      );
    }
    this.fx.flash(from.x, from.y, from.z, 3 + k * 5, 0.12, 1.4, 0.8, 2.6);
    if (L < CFG.lanceReach - 1)
      this.fx.hit(from.x + dir.x * L, from.y + dir.y * L, from.z + dir.z * L, -dir.x, -dir.z, 2, 1.2, 3.6);
    s.recoil = 1 + k * 3;
    s.vel.addScaledVector(dir, -6 * k);
    this.rig.shake(0.05 + k * 0.16);
    this.audio.lance(k);
  }
  /* energy bomb: free on a cooldown, and each stored charge buys one more in between */
  bomb() {
    if (this.bombBuffer <= 0 || this.bombGap > 0) return;
    this.bombBuffer = 0;
    const s = this.skiff;
    if (this.bombT <= 0) this.bombT = s.st.bombCool;
    else if (this.charges > 0) this.charges--;
    else {
      this.audio.empty();
      this.hud.dry();
      return;
    }
    this.bombGap = CFG.bombGap;
    _nose.copy(s.muzzle[0]).add(s.muzzle[1]).multiplyScalar(0.5);
    this.aimFrom(_nose, _aim);
    _nose.addScaledVector(_aim, 1.6);
    this.bay.launch(_nose, _aim, Math.max(0, s.fwd), this.lock, s.st.bomb);
    const [r, g, b] = BOMBS[s.st.bomb].spark,
      kind = s.st.bomb,
      { x, y, z } = _nose;
    this.fx.flash(x, y, z, kind === 'siege' ? 8 : 5, 0.16, r, g, b);
    // each leaves the ship its own way: the siege bomb in a cloud of smoke with a real kick, the vortex pulling light in after
    // it, the sun through a flat ring, the storm spitting sparks, the swarm in a quick shell
    if (kind === 'siege')
      for (let i = 0; i < 10; i++) this.fx.puff(x, y, z, _aim.x * 8 + rand(-7, 7), rand(-2, 6), _aim.z * 8 + rand(-7, 7), rand(0.6, 1.1), rand(1.2, 2.4), 0.3, 0.16, 0.1);
    else if (kind === 'well')
      for (let i = 0; i < 16; i++) {
        const a = rand(TAU);
        this.fx.spark(x + Math.cos(a) * 5, y + rand(-3, 3), z + Math.sin(a) * 5, -Math.cos(a) * 22 + _aim.x * 30, 0, -Math.sin(a) * 22 + _aim.z * 30, 0.25, 0.1, r, g, b, 0, 0);
      }
    else if (kind === 'sun') this.fx.shock(x, y, z, 6, 0.35, r, g, b);
    else if (kind === 'storm')
      for (let i = 0; i < 14; i++) this.fx.spark(x, y, z, rand(-40, 40), rand(-40, 40), rand(-40, 40), rand(0.08, 0.2), 0.1, r, g, b, 0, 8);
    else this.fx.shock(x, y, z, 4, 0.2, r, g, b, false);
    s.recoil = kind === 'siege' ? 7 : 4;
    s.vel.addScaledVector(_aim, kind === 'siege' ? -14 : -7);
    this.rig.shake(kind === 'siege' ? 0.4 : 0.22);
    this.audio.bombAway(s.st.bomb);
  }
  stepBombs(dt: number) {
    const w = this.world;
    for (const b of this.bay.bombs.items) {
      if (b.life <= 0) continue;
      if (b.well > 0) {
        if (b.kind === 'sun') this.shine(b, dt);
        else this.drag(b, dt);
        continue;
      }
      this.bay.fly(b, dt);
      if (b.kind === 'swarm' && b.age > 0.16) {
        this.scatterSwarm(b);
        continue;
      }
      const { x, y, z } = b.p;
      let hit = b.life <= 0 || (b.kind === 'sun' && b.age > 0.9) || w.solid(x, y - 0.8, z) || w.inGate(x, y, z, 0.6);
      if (!hit)
        for (const c of this.targets)
          if (c.alive && c.pos.distanceToSquared(b.p) < (Math.sqrt(reachOf(c)) + 1) ** 2) {
            hit = true;
            break;
          }
      if (!hit)
        for (const c of w.colliders)
          if (y < c.top && y > c.low && (x - c.x) ** 2 + (z - c.z) ** 2 < (c.r + 0.6) ** 2) {
            hit = true;
            break;
          }
      if (hit && (b.kind === 'well' || b.kind === 'sun')) {
        b.well = b.kind === 'sun' ? CFG.sunTime : CFG.wellTime;
        b.life = 9;
        b.v.set(0, 0, 0);
        if (b.kind === 'sun') this.audio.sunHum(x, z, b.well);
        else this.audio.well(x, z, b.well);
      } else if (hit) this.explode(b);
    }
  }
  /** The Kestrel's bomb opens into seekers, each after a different target where there are enough to go round. */
  scatterSwarm(b: Bomb) {
    const dir = b.v.clone().normalize(),
      side = new THREE.Vector3(-dir.z, 0, dir.x).normalize(),
      up = new THREE.Vector3().crossVectors(side, dir),
      prey = this.targets
        .filter(c => c.alive && c.pos.distanceTo(b.p) < 120 && _v1.copy(c.pos).sub(b.p).normalize().dot(dir) > -0.2)
        .sort((p, q) => p.pos.distanceTo(b.p) - q.pos.distanceTo(b.p));
    if (this.lock?.alive) prey.unshift(this.lock);
    for (let i = 0; i < CFG.missiles; i++) {
      const a = (i / CFG.missiles) * TAU,
        v = dir
          .clone()
          .multiplyScalar(74)
          .addScaledVector(side, Math.cos(a) * 38)
          .addScaledVector(up, Math.sin(a) * 38);
      this.bay.seek(b.p, v, prey.length ? prey[i % Math.min(prey.length, 5)] : null);
    }
    this.fx.flash(b.p.x, b.p.y, b.p.z, 8, 0.18, 0.9, 2.8, 2.5);
    this.fx.shock(b.p.x, b.p.y, b.p.z, 8, 0.3, 0.7, 2.4, 2.2, false);
    this.audio.fan();
    this.bay.douse(b);
  }
  stepMissiles(dt: number) {
    const w = this.world;
    for (const m of this.bay.missiles.items) {
      if (m.life <= 0) continue;
      m.life -= dt;
      const t = m.t?.alive ? m.t : null;
      if (t) {
        _v1.copy(t.pos).sub(m.p).normalize().multiplyScalar(112);
        m.v.lerp(_v1, 1 - Math.exp(-(2 + (1.9 - m.life) * 7) * dt));
      }
      m.p.addScaledVector(m.v, dt);
      let hit = m.life <= 0 || w.solid(m.p.x, m.p.y, m.p.z) || w.inGate(m.p.x, m.p.y, m.p.z);
      for (const c of this.targets) {
        if (hit) break;
        hit = c.alive && c.pos.distanceToSquared(m.p) < reachOf(c) + 3;
      }
      if (hit) this.popMissile(m);
    }
  }
  popMissile(m: Missile) {
    const p = m.p;
    this.bay.spend(m);
    this.fx.flash(p.x, p.y, p.z, 6, 0.15, 0.9, 2.6, 2.3);
    this.fx.shock(p.x, p.y, p.z, 5, 0.25, 0.7, 2.3, 2.1, false);
    this.audio.seeker(p.x, p.z);
    this.shotDir.copy(m.v).normalize();
    for (const c of this.targets)
      if (c.alive && c.pos.distanceTo(p) < Math.sqrt(reachOf(c)) + 3.5)
        this.smite(c, p.x, p.y, p.z, -this.shotDir.x, -this.shotDir.z, c.kind === 'core' ? 6 : 4);
    for (const b of this.bay.barrels) if (b.alive && b.p.distanceTo(p) < 5) this.bay.light(b, 0.05);
    for (const h of this.bay.shells) if (h.hp > 0 && h.p.distanceTo(p) < 6) this.chip(h, 3);
  }
  /** The Manta's singularity: hauls in every enemy and shot around it, then collapses. */
  drag(b: Bomb, dt: number) {
    b.well -= dt;
    b.age += dt;
    const R = 34;
    for (const c of this.targets) {
      if (!c.alive || (c.kind !== 'drone' && !isFoe(c)) || c.kind === 'turret') continue;
      const D = _v1.copy(b.p).sub(c.pos).length();
      if (D > R || D < 1) continue;
      c.pos.addScaledVector(_v1, Math.min(1, ((38 * (1 - D / R) + 14) * dt) / D));
      if (isFoe(c)) c.vel.multiplyScalar(0.94);
    }
    for (const o of this.drones.orbs.items) {
      if (o.life <= 0 || o.back) continue;
      const D = _v1.copy(b.p).sub(o.p).length();
      if (D < 4) this.drones.fizz(o);
      else if (D < R) o.v.addScaledVector(_v1, (420 * dt) / D);
    }
    const a = rand(TAU),
      u = rand(-1, 1),
      h = Math.sqrt(1 - u * u),
      r = rand(9, 22);
    this.fx.spark(
      b.p.x + Math.cos(a) * h * r,
      b.p.y + u * r,
      b.p.z + Math.sin(a) * h * r,
      -Math.cos(a) * h * r * 3 - Math.sin(a) * 22,
      -u * r * 3,
      -Math.sin(a) * h * r * 3 + Math.cos(a) * 22,
      0.34,
      0.12,
      1.5,
      0.8,
      3.6,
      0,
      0,
    );
    if (b.well <= 0) this.explode(b);
  }
  /** The Orrery's little sun: burns everything close to it until it goes out with a bang. */
  shine(b: Bomb, dt: number) {
    const R = 21,
      p = b.p,
      was = b.well;
    b.well -= dt;
    b.age += dt;
    const a = rand(TAU),
      u = rand(-1, 1),
      h = Math.sqrt(1 - u * u);
    this.fx.spark(
      p.x + Math.cos(a) * h * 3,
      p.y + u * 3,
      p.z + Math.sin(a) * h * 3,
      Math.cos(a) * h * 26,
      u * 26,
      Math.sin(a) * h * 26,
      rand(0.4, 0.8),
      rand(0.14, 0.34),
      4,
      2.1,
      0.5,
      0,
      1,
    );
    for (const o of this.drones.orbs.items) if (o.life > 0 && !o.back && o.p.distanceToSquared(p) < 170) this.drones.fizz(o);
    if (Math.floor(was / 0.3) !== Math.floor(b.well / 0.3)) {
      this.fx.shock(p.x, p.y, p.z, R, 0.5, 1.5, 0.8, 0.2, false);
      for (const c of this.targets) {
        if (!c.alive || c.pos.distanceTo(p) - (c.kind === 'core' ? c.rad : 0) > R) continue;
        this.shotDir.copy(c.pos).sub(p).normalize();
        this.smite(c, c.pos.x, c.pos.y, c.pos.z, -this.shotDir.x, -this.shotDir.z, c.kind === 'core' ? 5 : 2.6);
      }
      for (const q of this.bay.barrels) if (q.alive && q.p.distanceTo(p) < R) this.bay.light(q, 0.1);
      for (const q of this.bay.shells) if (q.hp > 0 && q.p.distanceTo(p) < R) this.chip(q, 2);
    }
    if (b.well <= 0) this.explode(b);
  }
  /** The Dragonfly's storm: from where it lands to the nearest enemy, then the nearest to that, and so on. */
  chain(from: THREE.Vector3) {
    const done = new Set<Target>(),
      at = from.clone();
    for (let n = 0; n < 7; n++) {
      let next: Target | null = null,
        nd = 52 * 52;
      for (const c of this.targets) {
        const d = c.alive && !done.has(c) ? c.pos.distanceToSquared(at) : 1e9;
        if (d < nd) {
          nd = d;
          next = c;
        }
      }
      if (!next) break;
      done.add(next);
      const to = next.pos,
        steps = Math.max(6, Math.round(Math.sqrt(nd) * 1.6));
      let jx = 0,
        jy = 0,
        jz = 0;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        if (i % 3 === 0) {
          const amp = 2.6 * Math.sin(k * Math.PI);
          jx = rand(-amp, amp);
          jy = rand(-amp, amp);
          jz = rand(-amp, amp);
        }
        this.fx.spark(
          lerp(at.x, to.x, k) + jx,
          lerp(at.y, to.y, k) + jy,
          lerp(at.z, to.z, k) + jz,
          rand(-2, 2),
          rand(-2, 2),
          rand(-2, 2),
          rand(0.3, 0.6),
          rand(0.2, 0.36),
          1.6,
          4,
          0.9,
          0,
          1,
        );
      }
      this.fx.flash(to.x, to.y, to.z, 8, 0.2, 1.4, 3.6, 0.8);
      this.audio.leap(to.x, to.z);
      this.shotDir.copy(to).sub(at).normalize();
      at.copy(to);
      this.smite(next, to.x, to.y, to.z, -this.shotDir.x, -this.shotDir.z, next.kind === 'core' ? 26 : 9);
    }
    if (done.size > 1) this.hud.call(`${done.size} STRUCK`, 'hot');
  }
  explode(b: Bomb) {
    this.bay.douse(b);
    const R = CFG.bombBlast * (b.kind === 'siege' ? 1.5 : b.kind === 'well' ? 1.1 : b.kind === 'storm' ? 0.8 : 1),
      p = b.p;
    if (b.v.lengthSq() < 1) b.v.set(0, -1, 0);
    this.bay.burst(p, this.world.ground(p.x, p.z, p.y + 2), R, b.kind);
    this.audio.bombBurst(p.x, p.z, b.kind);
    this.detonate(p, b.v, R, CFG.bombCore * (b.kind === 'siege' ? 1.5 : 1), CFG.bombCoreDamage * (b.kind === 'siege' ? 1.4 : 1));
    for (const o of this.drones.orbs.items) if (o.life > 0 && !o.back && o.p.distanceTo(p) < R) this.drones.fizz(o);
    if (b.kind === 'storm') this.chain(p);
    this.hitstop = CFG.hitstop * 1.6;
  }
  /** Everything inside a blast is hit at once: shields go, crystals and enemies break, barrels catch, and the Warden feels it. */
  detonate(p: THREE.Vector3, push: THREE.Vector3, R: number, core: number, coreDamage: number) {
    const near = p.distanceTo(this.skiff.pos);
    this.wave(p, 1.3);
    this.rig.shake(clamp(1.1 - near / 110, 0.3, 0.8));
    this.rig.punch(5);
    let broke = 0;
    for (const c of this.targets) {
      if (!c.alive) continue;
      _aim.copy(c.pos).sub(p);
      const d = _aim.length() - (c.kind === 'core' ? c.rad : 0);
      if (d > R) continue;
      this.shotDir.copy(d > 0.5 ? _aim.normalize() : _aim.copy(push).normalize());
      if (this.blastHit(c, d < core, p, coreDamage)) broke++;
    }
    for (const q of this.bay.barrels) {
      const d = q.p.distanceTo(p);
      if (q.alive && d < R) this.bay.light(q, 0.06 + d * 0.014);
    }
    for (const h of this.bay.shells) if (h.hp > 0 && h.p.distanceTo(p) < R) this.chip(h, 99);
    if (broke > 1) this.hud.call(`${broke} IN ONE BLAST`, 'hot');
  }
  /** Lit barrels count down here, so a cluster goes off as a ripple rather than all at once. */
  stepBarrels(dt: number) {
    for (const b of this.bay.barrels) {
      if (!b.alive || b.fuse < 0) continue;
      b.fuse -= dt;
      if (b.fuse > 0) continue;
      this.blow(b);
    }
  }
  blow(b: Barrel) {
    b.alive = b.cage.visible = b.core.visible = false;
    const s = this.skiff,
      p = b.p,
      d = p.distanceTo(s.pos);
    this.bay.gout(p, p.y - 1.1);
    this.audio.boom(p.x, p.z);
    this.earn(50);
    this.detonate(p, UPWARD, CFG.barrelBlast, CFG.barrelCore, 12);
    if (d < 8 && !s.plated && !s.phased) {
      _nose.copy(s.pos).sub(p).normalize();
      s.vel.addScaledVector(_nose, 30);
      s.damage(CFG.barrelHurt, _nose.x, _nose.z);
    }
  }
  /** Knocks pieces off a cracked shell; the last one frees the charge inside. */
  chip(h: Shell, dmg: number) {
    h.hp -= dmg;
    h.hit = 1;
    const { x, y, z } = h.p;
    if (h.hp > 0) {
      this.fx.hit(x, y + 1, z, 0, 0, 2.2, 1.9, 1.5);
      this.audio.crack(x, z);
      return;
    }
    h.body.visible = false;
    this.audio.crumble();
    this.rig.shake(0.2);
    this.addFlow(0.5, 'CHARGE FREED');
    this.earn(150);
    for (let i = 0; i < 26; i++)
      this.fx.shard(
        x + rand(-2, 2),
        y + rand(-1, 3),
        z + rand(-2, 2),
        rand(-15, 15),
        rand(3, 18),
        rand(-15, 15),
        rand(1, 2.2),
        rand(0.4, 1.1),
        0.75,
        0.6,
        0.48,
      );
    for (let i = 0; i < 10; i++)
      this.fx.puff(x, y, z, rand(-9, 9), rand(0, 8), rand(-9, 9), rand(0.5, 1.1), rand(0.9, 1.9), 0.8, 0.68, 0.55);
    this.fx.flash(x, y, z, 9, 0.2, 0.7, 1.4, 3.4);
  }
  /** One target's share of a blast. True if it broke. */
  blastHit(c: Target, full: boolean, p: THREE.Vector3, coreDamage: number) {
    if (c.kind === 'core') {
      this.hud.mark('kill');
      this.score += 400;
      this.coreHit(coreDamage * (full ? 1 : 0.6));
      return false;
    }
    if (c.kind === 'part') {
      this.hud.mark('kill');
      const was = c.alive;
      this.keeperHit(c, full ? 24 : 12);
      return was && !c.alive;
    }
    if (isFoe(c)) {
      // blasts go round a brute's plate, which is what they are for
      this.hud.mark('kill');
      c.sh = 0;
      c.hit = 1;
      c.hp -= full ? 12 : 6;
      if (c.hp > 0) return false;
      this.wreck(c);
      return true;
    }
    const shielded = c.sh > 0;
    if (shielded) {
      c.sh = 0;
      c.shield?.hit(p.x, p.y, p.z);
      c.shield?.drop();
      this.audio.shieldBreak(c.pos.x, c.pos.z);
    }
    c.hit = 1;
    this.hud.mark('kill');
    if (c.kind === 'drone') {
      if (!full && shielded) return false;
      this.wreck(c);
      return true;
    }
    if (c.kind === 'node' ? shielded || !full : !full && !c.cracked) {
      // a pylon always takes two bombs, a crystal on the rim is left cracked open
      if (c.cracked) return false;
      c.cracked = true;
      c.hold = CFG.crackHold;
      if (c.kind === 'node') this.warden.crackNode(c);
      this.fx.crack(c.pos.x, c.pos.y, c.pos.z, this.shotDir);
      this.audio.crack(c.pos.x, c.pos.z);
      return false;
    }
    if (c.kind === 'node') this.nodeDown(c);
    else this.shatter(c);
    return true;
  }
  stow(c: Charge) {
    if (this.charges >= CFG.chargeMax) return;
    this.charges++;
    this.bay.take(c);
    const { x, y, z } = c.p;
    this.audio.cell(this.charges);
    this.fx.flash(x, y, z, 8, 0.2, 0.9, 1.8, 4.4);
    this.fx.shock(x, y, z, 7, 0.3, 0.6, 1.3, 3.8, false);
    this.hud.call(this.charges >= CFG.chargeMax ? 'CHARGES FULL' : '+BOMB CHARGE', 'flow');
    this.earn(100);
  }
  stepBolts(dt: number) {
    for (const b of this.bolts.pool.items) {
      if (b.life <= 0) continue;
      b.life -= dt;
      if (b.t && b.t.alive) {
        const sp = b.v.length();
        _v1.copy(b.t.pos);
        if (isFoe(b.t)) _v1.addScaledVector(b.t.vel, b.p.distanceTo(b.t.pos) / sp);
        _v1.sub(b.p).normalize().multiplyScalar(sp);
        b.v.lerp(_v1, 1 - Math.exp(-(isFoe(b.t) ? 13 : 7) * dt)).setLength(sp);
      }
      const ax = b.p.x,
        ay = b.p.y,
        az = b.p.z,
        L = b.v.length();
      b.p.addScaledVector(b.v, dt);
      const ux = b.v.x / L,
        uy = b.v.y / L,
        uz = b.v.z / L,
        seg = L * dt;
      for (const c of this.targets) {
        if (!c.alive || b.last === c) continue;
        const t = clamp((c.pos.x - ax) * ux + (c.pos.y - ay) * uy + (c.pos.z - az) * uz, 0, seg),
          dx = ax + ux * t - c.pos.x,
          dy = (ay + uy * t - c.pos.y) * (c.kind === 'crystal' ? 0.6 : 1),
          dz = az + uz * t - c.pos.z;
        if (dx * dx + dy * dy + dz * dz < reachOf(c)) {
          b.life = 0;
          this.hits++;
          this.shotDir.set(ux, uy, uz);
          this.strike(c, ax + ux * t, ay + uy * t, az + uz * t, -ux, -uz, b.dmg);
          if (this.skiff.st.gun === 'sting') this.sting(c, ax + ux * t, ay + uy * t, az + uz * t);
          break;
        }
      }
      if (b.life <= 0) continue;
      for (const q of this.bay.barrels)
        if (q.alive && q.p.distanceToSquared(b.p) < 4.5) {
          this.bay.light(q, 0.03);
          b.life = 0;
          break;
        }
      for (const h of this.bay.shells)
        if (b.life > 0 && h.hp > 0 && h.p.distanceToSquared(b.p) < 11) {
          this.chip(h, b.dmg);
          b.life = 0;
        }
      if (b.life <= 0) continue;
      if (this.world.solid(b.p.x, b.p.y, b.p.z) || this.world.inGate(b.p.x, b.p.y, b.p.z)) {
        b.life = 0;
        this.fx.hit(b.p.x, b.p.y + 0.3, b.p.z, -ux * 0.3, -uz * 0.3);
        continue;
      }
      for (const c of this.world.colliders) {
        if (b.p.y > c.top || b.p.y < c.low) continue;
        const t = clamp((c.x - ax) * ux + (c.z - az) * uz, 0, seg),
          dx = ax + ux * t - c.x,
          dz = az + uz * t - c.z;
        if (dx * dx + dz * dz < c.r * c.r * 0.72) {
          b.life = 0;
          this.fx.hit(ax + ux * t, ay + uy * t, az + uz * t, -ux, -uz);
          break;
        }
      }
    }
  }
  contacts() {
    const s = this.skiff,
      p = s.pos;
    for (const c of this.crystals.list) {
      if (!c.alive) continue;
      const dx = p.x - c.pos.x,
        dy = (p.y - c.pos.y) * 0.62, // taller than it is wide
        dz = p.z - c.pos.z,
        d = len(dx, dy, dz);
      if (d < 3.7 && d > 0) {
        const free = s.plated;
        if (s.phased) continue;
        if (free ? s.speed > CFG.ramSpeed : s.speed > CFG.hitSpeed) {
          this.shotDir.copy(s.vel).normalize();
          if (free || c.sh <= 0) {
            this.shatter(c, true);
            s.hurt = free ? s.hurt : 0;
            if (!free) s.damage(8, dx / d, dz / d);
          } else {
            // without the ram plate you only strip the shield, and it hurts
            this.blastHit(c, false, c.pos, 0);
            s.damage(14, dx / d, dz / d);
            this.shove(dx / d, dy / d, dz / d, 3.7 - d, 0);
          }
        } else {
          this.shove(dx / d, dy / d, dz / d, 3.7 - d, 0.7);
          c.hit = 1;
        }
        continue;
      }
      for (const q of c.sats) {
        const ex = p.x - q.position.x,
          ez = p.z - q.position.z,
          e = len(ex, ez);
        if (e < 2 && Math.abs(p.y - q.position.y) < 2.6 && s.damage(9, ex / (e || 1), ez / (e || 1))) {
          s.vel.x += (ex / (e || 1)) * 16;
          s.vel.z += (ez / (e || 1)) * 16;
        }
      }
    }
    for (const d of this.targets) {
      if (!d.alive || s.phased || (d.kind !== 'drone' && !isFoe(d))) continue;
      const r = d.kind === 'brute' ? 5 : 3,
        D = _aim.copy(p).sub(d.pos).length();
      if (D > r || D < 0.01) continue;
      _aim.multiplyScalar(1 / D);
      const free = s.plated;
      if (free ? s.speed > CFG.ramSpeed : s.speed > CFG.hitSpeed && d.kind !== 'brute') {
        this.wreck(d);
        if (!free) s.damage(8, _aim.x, _aim.z);
      } else this.shove(_aim.x, _aim.y, _aim.z, r - D, 0.4);
    }
    if (this.keeper.active && !s.phased) {
      const deep = this.keeper.touch(p, _aim);
      if (deep > 0) this.shove(_aim.x, _aim.y, _aim.z, deep, 0.5);
    }
    for (const b of this.bay.barrels)
      if (b.alive && !s.phased && b.p.distanceToSquared(p) < 6.5) {
        if (s.speed > 24) this.bay.light(b, 0);
        else {
          _aim.copy(p).sub(b.p).normalize();
          this.shove(_aim.x, _aim.y, _aim.z, 0.3, 0);
        }
      }
    for (const h of this.bay.shells) {
      if (h.hp <= 0 || s.phased) continue;
      const D = _aim.copy(p).sub(h.p).length();
      if (D > 4.6 || D < 0.01) continue;
      _aim.multiplyScalar(1 / D);
      if (s.plated || s.speed > CFG.hitSpeed) {
        this.chip(h, 99);
        if (!s.plated) s.damage(6, _aim.x, _aim.z);
      } else this.shove(_aim.x, _aim.y, _aim.z, 4.6 - D, 0.3);
    }
    if (this.warden.active)
      for (const t of this.warden.targets) {
        const r = t.kind === 'core' ? 20 : 5.6;
        if (t.kind === 'node' && !t.alive) continue;
        const D = _aim.copy(p).sub(t.pos).length();
        if (D > r || D < 0.01) continue;
        _aim.multiplyScalar(1 / D);
        this.shove(_aim.x, _aim.y, _aim.z, r - D, 0.6);
      }
    for (const c of this.bay.charges) if (!c.away && !(c.shell && c.shell.hp > 0) && c.p.distanceToSquared(p) < 24) this.stow(c);
    for (const t of this.world.trees) {
      // cypresses burst into leaves instead of stopping you
      if (t.cool > 0 || p.y > t.top || p.y < t.low) continue;
      const dx = p.x - t.x,
        dz = p.z - t.z,
        q = t.r + 1.3;
      if (dx * dx + dz * dz > q * q) continue;
      t.cool = 1.2;
      s.vel.multiplyScalar(0.92);
      this.rig.shake(0.16);
      this.audio.rustle();
      for (let i = 0; i < 16; i++)
        this.fx.spark(
          t.x + rand(-1, 1),
          p.y + rand(-1.5, 2),
          t.z + rand(-1, 1),
          s.vel.x * 0.5 + rand(-9, 9),
          rand(0, 11),
          s.vel.z * 0.5 + rand(-9, 9),
          rand(0.5, 1.2),
          rand(0.12, 0.24),
          rand(0.12, 0.3),
          rand(0.3, 0.45),
          rand(0.1, 0.16),
          9,
          2.6,
        );
    }
    for (const r of this.world.rings) {
      const dx = p.x - r.x,
        dz = p.z - r.z,
        side = dx * r.nx + dz * r.nz,
        lat = dx * r.nz - dz * r.nx,
        near = Math.abs(side) < 9 && len(lat, p.y - r.y) < r.R;
      if (near && r.side && Math.sign(side) !== Math.sign(r.side) && r.cool <= 0) this.passRing(r);
      r.side = near ? side || 0.01 : 0;
    }
  }
  /** Pushes the skiff out of something round and lets it bounce. */
  shove(nx: number, ny: number, nz: number, deep: number, k: number) {
    const s = this.skiff;
    s.pos.x += nx * deep;
    s.pos.y += ny * deep;
    s.pos.z += nz * deep;
    s.repel(nx, ny, nz, k);
  }
  passRing(r: EnergyRing) {
    r.cool = 7;
    r.pulse = 1;
    this.ringsHit++;
    this.ringChain = this.ringT > 0 ? this.ringChain + 1 : 1;
    this.ringT = 9;
    const s = this.skiff;
    this.addFlow(1.5, this.ringChain > 1 ? `SPEED RING x${this.ringChain}` : 'SPEED RING');
    this.earn(250);
    this.rig.shake(0.18);
    this.wave(s.pos, 0.5);
    s.boost = Math.min(s.st.cell, s.boost + 0.45);
    s.hull = Math.min(s.st.hull, s.hull + 10);
    s.kick(0.75);
    this.audio.chime(Math.min(this.ringChain - 1, 6));
    const c = Math.cos(r.yaw),
      n = Math.sin(r.yaw),
      R = Math.min(r.R, 8);
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * TAU,
        u = Math.cos(a) * R,
        h = Math.sin(a) * R;
      this.fx.spark(
        r.x + u * c,
        r.y + h,
        r.z - u * n,
        s.vel.x * 0.45 + u * c * 0.9,
        h * 0.9,
        s.vel.z * 0.45 - u * n * 0.9,
        rand(0.35, 0.8),
        0.11,
        1.1,
        2.9,
        2.5,
        0,
        1.5,
      );
    }
  }
  simulate(dt: number) {
    TIME.value += dt;
    const s = this.skiff,
      playing = this.flying,
      alive = playing || this.phase === STATE.FINALE;
    if (playing) {
      if (!this.photo) this.readInput(dt);
      if (this.tipT > 0 && (this.tipT -= dt) <= 0) this.hud.toast(s.st.tip[this.touch.on ? 0 : 1], 4200);
    } else {
      this.inp.steer = this.inp.lift = 0;
      this.inp.pitch = damp(this.inp.pitch, 0.02, 2, dt);
      this.inp.boost = false;
      this.inp.fire = false;
      this.inp.throttle = alive ? 1 : 0;
    }
    if (playing) {
      this.time -= dt;
      this.elapsed += dt;
      this.ringT -= dt;
      this.bombT = Math.max(0, this.bombT - dt);
      this.bombGap -= dt;
      this.bombBuffer -= dt;
      this.missT = this.missT - dt;
      this.flowT -= dt;
      if (this.flowT <= 0 && this.flowPts > 0)
        this.flowPts = Math.max(0, this.flowPts - CFG.flowDrain * dt * (1 + this.flowPts * 0.12));
      const t = Math.ceil(this.time);
      if (t <= 10 && t < this.lastTick && t > 0) {
        this.lastTick = t;
        if (this.audio.ctx) this.audio.tone('triangle', t <= 3 ? 1174 : 880, t <= 3 ? 1174 : 880, 0.12, 0.12);
      }
    }
    // the Orrery's boost: everything but the skiff and its own shots runs slow
    this.tempo = damp(this.tempo, s.st.drive === 'time' && s.boosting && playing ? CFG.slow : 1, 9, dt);
    const h = STEP,
      them = dt * this.tempo;
    this.acc = s.dead ? 0 : this.acc + dt;
    while (this.acc >= h) {
      this.acc -= h;
      if (this.rollBuffer > 0) {
        this.rollBuffer -= h;
        if (playing && (this.touch.on ? this.tapRoll() : this.freeRoll())) this.rollBuffer = 0;
      }
      s.step(h, this.inp);
      if (alive) {
        this.contacts();
        this.hazards.contacts(s, this);
      }
      this.drones.step(h * this.tempo, playing ? s : null, this);
      this.stepBolts(h);
      this.stepBombs(h);
      this.stepMissiles(h);
      this.stepBarrels(h);
      if (s.dead) break;
    }
    if (s.veer) {
      // the Kestrel banked or the Orrery circled: the view goes round with the ship
      this.inp.yaw = wrapAngle(this.inp.yaw + s.veer);
      if (playing && !this.photo) this.rig.yaw = this.inp.yaw;
      s.veer = 0;
    }
    s.ahead = this.acc;
    s.settle(); // draw between ticks by carrying the leftover time forward
    this.crystals.update(dt);
    this.drones.update(them, s, playing && this.elapsed > 2.5);
    this.foes.update(them, s, playing && this.elapsed > 2.5, this);
    this.hazards.update(them);
    this.warden.update(them, s, this, playing);
    this.keeper.update(them, s, this, playing);
    this.souls.update(dt, s, this.onTake || (this.onTake = (o: Soul) => this.take(o)));
    this.bay.update(dt, this.acc, TIME.value);
    if (this.ray.visible) {
      const u = this.ray.userData as { t: number; k: number };
      u.t += dt;
      const q = 1 - u.t / (0.16 + u.k * 0.16);
      this.ray.visible = q > 0;
      this.ray.material.color.setRGB(3.4 * q, 1.9 * q, 6 * q);
      this.ray.scale.x = this.ray.scale.y = (0.12 + u.k * 0.5) * (0.4 + q * 0.6);
    }
    const windy = s.lift > 12;
    if (windy !== this.windy && playing) {
      if (windy) this.audio.whoosh(0.5);
      this.windy = windy;
    }
    if (windy)
      for (let i = 0; i < 2; i++) {
        const a = rand(TAU),
          R = rand(2, 8);
        this.fx.spark(
          s.pos.x + Math.cos(a) * R,
          s.pos.y + rand(-7, 2),
          s.pos.z + Math.sin(a) * R,
          0,
          s.vel.y + rand(14, 40),
          0,
          rand(0.3, 0.7),
          rand(0.05, 0.1),
          0.9,
          2.2,
          2.1,
          0,
          0.6,
        );
      }
    if (alive && !s.dead) this.nearMiss();
    this.world.update(dt);
    if (!s.dead) s.pose(dt);
    if (playing) {
      this.aim();
      if (s.st.gun === 'lance') this.charge(dt);
      else if (s.st.gun === 'sun') this.sear(dt);
      else if (this.inp.fire) this.shoot();
      this.bomb();
    } else this.beam.visible = false;
    this.liveWake(dt);
    if (alive && !s.dead) {
      this.wake(dt);
      s.distress(dt);
    }
    s.flow = this.flowVis;
    if (playing && !s.dead) this.ghost.record(this.elapsed, s);
    if (alive) this.ghost.update(this.elapsed, s, dt);
    if (this.phase === STATE.FINALE && this.winT > 2.2) {
      const a = rand(TAU),
        R = rand(4, 16);
      for (let i = 0; i < 2; i++)
        this.fx.spark(
          s.pos.x + Math.cos(a) * R,
          s.pos.y + rand(-1, 9),
          s.pos.z + Math.sin(a) * R,
          rand(-3, 3),
          rand(3, 11),
          rand(-3, 3),
          rand(0.5, 1.3),
          rand(0.08, 0.16),
          3.4,
          2.3,
          0.9,
          -2,
          1,
        );
    }
    if (playing && !this.lidTold && this.world.open < 0.5 && s.pos.y > CFG.lid - 1.5) {
      this.lidTold = true;
      this.hud.toast('The clouds are sealed. Break the canyon crystals first', 3000);
    }
    if (this.phase === STATE.BOSS_INTRO && this.warden.phase !== 'arrive') this.fsm.to(STATE.PLAYING);
    if (this.flying) {
      if (s.hull <= 0) this.lose('hull');
      else if (this.time <= 0) {
        this.time = 0;
        if (!this.souls.pending) this.lose('time');
      }
    } // an ether orb already in flight still counts
  }
  wake(dt: number) {
    // kicked-up dust over land, cloud wisps over the void
    const s = this.skiff,
      sp = len(s.vel.x, s.vel.z);
    this.wakeT = this.wakeT + dt * (sp > 16 && s.pos.y - s.g < 6 ? sp * 0.22 * (1 + s.driftVis * 2 + s.boostVis) : 0);
    while (this.wakeT > 1) {
      this.wakeT--;
      const land = s.g > CFG.lavaY + 0.5,
        v = s.vent[(Math.random() * 2) | 0];
      this.fx.puff(
        v.x + rand(-0.5, 0.5),
        land ? s.g + 0.3 : v.y - 0.9,
        v.z + rand(-0.5, 0.5),
        s.vel.x * 0.18 + rand(-2, 2),
        rand(0.4, 2.2),
        s.vel.z * 0.18 + rand(-2, 2),
        rand(0.35, 0.75),
        rand(0.22, 0.52) * (1 + s.driftVis * 0.5),
        land ? 0.8 : 0.98,
        land ? 0.68 : 0.86,
        land ? 0.5 : 0.84,
      );
    }
    if (s.drift) {
      const h = s.charge,
        i = (Math.random() * 2) | 0,
        v = s.vent[i];
      if (Math.random() < dt * 70)
        this.fx.spark(
          v.x,
          v.y - 0.3,
          v.z,
          s.vel.x * 0.35 + rand(-8, 8),
          rand(1, 8),
          s.vel.z * 0.35 + rand(-8, 8),
          rand(0.2, 0.5),
          rand(0.05, 0.1),
          lerp(0.6, 4, h),
          lerp(3, 2.2, h),
          lerp(2.7, 0.6, h),
        );
    }
  }

  /* ---- presentation driven by the camera ---- */
  present(rdt: number, sdt: number) {
    const s = this.skiff,
      cam = this.camera;
    this.clock = this.clock + rdt;
    // threat cue, shockwave refraction, grass uniforms and Flow-driven bloom
    const o = this.flying ? this.drones.threat : null;
    if (o && o.life > 0 && !o.back) {
      const q = o.tti < s.st.rollWindow;
      this.cue.position.copy(s.view);
      this.cue.quaternion.copy(cam.quaternion);
      this.cue.scale.setScalar(3.1 + o.tti * 8.5);
      q ? this.cue.material.color.setRGB(0.34, 1.35, 1.2) : this.cue.material.color.setRGB(1.7, 0.55, 0.16);
      this.cue.material.color.multiplyScalar(clamp((1.25 - o.tti) * 2.4, 0, 1));
      this.cue.visible = true;
    } else this.cue.visible = false;
    const w = this.ripple;
    w.t += sdt;
    const wk = clamp(1 - w.t / 0.62, 0, 1),
      rip = this.grade.uniforms.uRip.value;
    if (wk > 0) {
      _v1.copy(w.p).project(cam);
      const D = cam.position.distanceTo(w.p),
        front = _v1.z < 1;
      rip.set(
        _v1.x * 0.5 + 0.5,
        _v1.y * 0.5 + 0.5,
        ((1 - wk * wk) * 34) / Math.max(D, 12),
        front && !CALM ? wk * wk * 0.034 * w.k : 0,
      );
    } else rip.w = 0;
    const gu = this.world.grassU;
    gu.uWave.value.z += sdt * 46;
    gu.uWave.value.w = damp(gu.uWave.value.w, 0, 2.6, sdt);
    gu.uSk.value.set(s.pos.x, s.pos.z, s.dead ? 0 : 0.45 + clamp(s.fwd / 60, 0, 1) * 0.55, 0);
    this.flowVis = damp(this.flowVis, this.flow, 3, rdt);
    const fk = (this.flowVis - 1) / 7;
    this.pulse = damp(this.pulse, 0, 6.5, rdt);
    this.bloom.strength = 0.3 + fk * 0.17 + this.eclipse * 0.06 + this.pulse * 0.34;
    this.bloom.threshold = lerp(1.15, 1.02, this.eclipse);
    this.grade.uniforms.uEcl.value = this.eclipse;
    this.bloom.radius = 0.55 + fk * 0.25;
    const f = this.grade.uniforms;
    f.uFast.value = CALM
      ? 0
      : damp(f.uFast.value, (clamp(s.boostVis, 0, 1.2) + this.pulse * 0.8) * (this.flying ? 1 : 0), 9, rdt);
    this.fx.wind(
      CALM || !this.flying ? 0 : clamp(s.boostVis, 0, 1.2) * 0.8 + smooth(44, 82, s.fwd) * 0.4,
      Math.max(0, s.fwd),
      sdt,
    );
    this.hurtFx = damp(this.hurtFx, 0, 4.5, rdt);
    f.uHurt.value = Math.max(this.hurtFx, this.flying && s.hull < s.st.hull * 0.3 ? 0.16 + Math.sin(this.clock * 5) * 0.07 : 0);
  }

  /* ---- HUD ---- */
  makeHud() {
    let pips: HTMLElement[] = [];
    const el = {
        clock: getEl('clock'),
        score: getEl('points'),
        pill: getEl('score'),
        flow: getEl('flow'),
        meter: fillOf('meter'),
        plus: getEl('plus'),
        warn: getEl('warn'),
        boost: getEl('boost'),
        hull: getEl('hull'),
        bi: fillOf('boost'),
        hi: fillOf('hull'),
        ret: getSvg('reticle'),
        ch: getSvg('charge'),
        point: getSvg('point'),
        dist: getEl('dist'),
        distW: getEl('distWrap'),
        up: getSvg('up'),
        down: getSvg('down'),
        marker: getSvg('mark4'),
        level: getSvg('level'),
        toast: getEl('toast'),
      },
      was: Partial<Record<string, number | boolean>> = {};
    let seenX = NaN,
      seenY = NaN;
    // how each value reaches the page; runs only when the value changed
    const bossPips = getEl('bossPips').children,
      bombs = [getEl('bomb'), getEl('btnBomb')]; // the same gauge on the dash and on the thumb button
    const put = {
      pa: (v: number) => el.point.setAttribute('transform', `rotate(${v} 32 32)`),
      t: (v: number) => (el.clock.textContent = (v / 10).toFixed(1)),
      low: (v: boolean) => el.clock.classList.toggle('low', v),
      sc: (v: number) => (el.score.textContent = v.toLocaleString('en-US')),
      b: (v: number) => (el.bi.style.transform = `scaleX(${v / 200})`),
      hot: (v: boolean) => el.boost.classList.toggle('hot', v),
      h: (v: number) => {
        el.hi.style.transform = `scaleX(${v / 100})`;
        el.hull.classList.toggle('low', v < 30);
      },
      bh: (v: number) => (getEl('bossBar').style.transform = `scaleX(${v / 200})`),
      bn: (v: number) => {
        for (let i = 0; i < 4; i++) bossPips[i].classList.toggle('live', i < v);
        getEl('boss').classList.toggle('open', v === 0);
      },
      bc: (v: number) => {
        for (const e of bombs) e.style.setProperty('--cd', String(v / 60));
      },
      bg: (v: number) => {
        for (const e of bombs) e.querySelectorAll('i').forEach((pip, i) => pip.classList.toggle('on', i < v));
      },
      tc: (v: number) => getEl('trick').style.setProperty('--cd', String(v / 60)),
      tn: (v: number) => {
        getEl('trick').classList.toggle('ready', v > 0);
        getEl('btnBoost').classList.toggle('spent', v === 0);
        getEl('trick')
          .querySelectorAll('i')
          .forEach((pip, i) => pip.classList.toggle('on', i < v));
      },
      br: (v: boolean) => {
        for (const e of bombs) e.classList.toggle('ready', v);
      },
      gl: (v: number) => {
        const n = v % 100,
          k = n % 10,
          s = (word: string, q: number) => `${q} ${word}${q === 1 ? '' : 's'}`;
        getEl('goal').textContent =
          v < 0
            ? ''
            : v < 100
              ? `Canyon: ${s('crystal', n)} left`
              : v < 200
                ? `Islands and sky: ${s('crystal', n)} left`
                : v < 300
                  ? n
                    ? `Break ${s('shackle', n)}`
                    : 'Break the crystal on its brow'
                  : [
                      `Cut ${s('anchor', k)}`,
                      'Chase it into the sky',
                      'Chase it and hit the core',
                      'Follow it into the canyon',
                      k ? `Break ${s('pylon', k)}` : 'Hit the core',
                      'Follow it back to the altar',
                      'Finish it',
                    ][Math.floor(n / 10)];
      },
      bs: (v: boolean) => getEl('boss').classList.toggle('stun', v),
      fl: (v: number) => (el.flow.textContent = v + '×'),
      ov: (v: boolean) => el.pill.classList.toggle('over', v),
      fm: (v: number) => (el.meter.style.transform = `scaleX(${v / 40})`),
      wn: (v: boolean) => (el.warn.style.opacity = v ? '1' : '0'),
      lk: (v: boolean) => el.ret.classList.toggle('locked', v),
      // the level line: how far it sits below or above the crosshair, and its tilt, packed into one number
      lv: (v: number) => el.level.setAttribute('transform', `translate(0 ${Math.floor(v / 200) - 500}) rotate(${(v % 200) - 100} 32 32)`),
      c: (v: number) => {
        el.ch.setAttribute('stroke-dasharray', `${v / 60} 1`);
        el.ch.style.opacity = v ? '1' : '0';
        el.ch.classList.toggle('full', v >= 57);
      },
      nd: (v: number) => {
        // distance and height packed into one number, so the label is only rebuilt when either changes
        const far = Math.floor(v / 1000) * 5,
          rise = ((v % 1000) - 500) * 5;
        el.dist.textContent = far + ' m' + (Math.abs(rise) > 10 ? `\n${rise > 0 ? '▲' : '▼'} ${Math.abs(rise)}` : '');
        el.up.style.opacity = rise > 10 ? '1' : '0';
        el.down.style.opacity = rise < -10 ? '1' : '0';
      },
      sk: (v: boolean) => {
        el.point.style.opacity = v ? '1' : '0';
        el.dist.style.opacity = v ? '1' : '0';
        if (!v) el.up.style.opacity = el.down.style.opacity = '0';
        else was.nd = undefined;
      },
    };
    type Put = typeof put;
    const set = <K extends keyof Put>(k: K, v: Parameters<Put[K]>[0]) => {
      if (was[k] === v) return;
      was[k] = v;
      const show: (v: never) => unknown = put[k];
      show(v as never);
    };
    const tight = matchMedia(
      '(max-height: 420px) and (orientation: landscape), (max-height: 760px) and (max-width: 768px) and (orientation: portrait)',
    ); // the same screens as the last two rules in style.css
    let toastA: Animation | null = null,
      flowA: Animation | null = null,
      plusA: Animation | null = null,
      goalA: Animation | null = null,
      callN = 0;
    const calls = Array.from({ length: 8 }, () => {
      const e = document.createElement('div'),
        b = document.createElement('b');
      e.className = 'call';
      e.append(b);
      getEl('calls').append(e);
      return { e, b, t: 9, pinned: false, p: new THREE.Vector3(), side: 1, row: 0 };
    });
    const p = new THREE.Vector3();
    this.shown = 0;
    const self = this;
    return {
      pop(left: number) {
        const e = pips[pips.length - 1 - left];
        if (!e) return;
        e.classList.remove('live');
        e.classList.add('pop');
        setTimeout(() => e.classList.remove('pop'), 260);
      },
      reset() {
        self.shown = 0;
        if (toastA) toastA.cancel();
        goalA?.cancel();
        for (const c of calls) {
          c.t = 9;
          c.b.getAnimations().forEach(a => a.cancel());
        }
      },
      /** One diamond per crystal in this half of the run. */
      count(n: number) {
        pips = Array.from({ length: n }, () => {
          const e = document.createElement('div');
          e.className = 'pip live';
          return e;
        });
        getEl('pipsL').replaceChildren(...pips.slice(0, Math.ceil(n / 2)));
        getEl('pipsR').replaceChildren(...pips.slice(Math.ceil(n / 2)));
      },
      /** Bomb key pressed with nothing to fire. */
      dry() {
        for (const e of bombs)
          e.animate(
            [{ translate: '0' }, { translate: '-6px' }, { translate: '5px' }, { translate: '-3px' }, { translate: '0' }],
            260,
          );
      },
      flowPop(bad?: boolean) {
        if (flowA) flowA.cancel();
        flowA = bad
          ? el.pill.animate(
              [{ transform: 'none' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'none' }],
              240,
            )
          : el.flow.animate([{ transform: 'scale(1.55)' }, { transform: 'scale(1)' }], { duration: 300, easing: 'ease-out' });
      },
      plus(t: string) {
        el.plus.textContent = t;
        if (plusA) plusA.cancel();
        plusA = el.plus.animate(
          [
            { opacity: 0, transform: 'translate(-50%,16px) scale(.8)' },
            { opacity: 1, transform: 'translate(-50%,0) scale(1.1)', offset: 0.18 },
            { opacity: 1, transform: 'translate(-50%,0)', offset: 0.65 },
            { opacity: 0, transform: 'translate(-50%,-14px)' },
          ],
          { duration: 1100, easing: 'ease-out' },
        );
      },
      /** Floating callout. With a world position it stays there; without one it rides beside the skiff. */
      call(text: string, kind = '', at?: THREE.Vector3) {
        const c = calls[callN++ % calls.length];
        c.b.textContent = text;
        c.e.className = 'call ' + kind;
        c.t = 0;
        c.pinned = !!at;
        if (at) c.p.copy(at);
        c.side = callN % 2 ? 1 : -1;
        c.row = callN % 3;
        c.b.getAnimations().forEach(a => a.cancel());
        c.b.animate(
          [
            { opacity: 0, transform: 'scale(1.9) rotate(-4deg)' },
            { opacity: 1, transform: 'scale(.94) rotate(0)', offset: 0.12 },
            { opacity: 1, transform: 'scale(1)', offset: 0.2 },
            { opacity: 1, transform: 'scale(1)', offset: 0.7 },
            { opacity: 0, transform: 'translateY(-14px) scale(.96)' },
          ],
          { duration: 1050, easing: 'ease-out' },
        );
      },
      /** Hit-marker: ticks snap outward from the reticle; kills are bigger and gold. */
      mark(kind: string) {
        const e = el.marker;
        e.setAttribute('class', kind);
        e.getAnimations().forEach(a => a.cancel());
        e.animate(
          kind === 'kill'
            ? [
                { opacity: 1, transform: 'scale(.5) rotate(0deg)' },
                { opacity: 1, transform: 'scale(1.5) rotate(45deg)', offset: 0.45 },
                { opacity: 0, transform: 'scale(1.7) rotate(45deg)' },
              ]
            : [
                { opacity: 1, transform: 'scale(.6)' },
                { opacity: 1, transform: 'scale(1.08)', offset: 0.4 },
                { opacity: 0, transform: 'scale(1.15)' },
              ],
          { duration: kind === 'kill' ? 420 : 200, easing: 'ease-out' },
        );
      },
      split(g: number) {
        const e = getEl('split');
        e.textContent = (g < 0 ? '−' : '+') + Math.abs(g).toFixed(1) + ' s';
        e.className = g < 0 ? 'ahead' : 'behind';
        e.getAnimations().forEach(a => a.cancel());
        e.animate([{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], 2600);
      },
      toast(t: string, ms = 1150) {
        if (!t) return;
        el.toast.textContent = t;
        if (toastA) toastA.cancel();
        toastA = el.toast.animate(
          [
            { opacity: 0, transform: 'translate(-50%,10px) scale(.9)' },
            { opacity: 1, transform: 'translate(-50%,0) scale(1)', offset: 0.12 },
            { opacity: 1, transform: 'translate(-50%,0)', offset: 0.72 },
            { opacity: 0, transform: 'translate(-50%,-10px)' },
          ],
          { duration: ms, easing: 'ease-out' },
        );
        // on the shortest screens a boss message takes the goal's line, so the goal steps aside for it
        goalA?.cancel();
        if (tight.matches && getEl('boss').classList.contains('on'))
          goalA = getEl('goal').animate([{ opacity: 0 }, { opacity: 0, offset: 0.92 }, { opacity: 1 }], ms);
      },
      update() {
        const s = self.skiff,
          cam = self.camera,
          W = self.W,
          H = self.H;
        set('t', Math.round(Math.max(0, self.time) * 10));
        set('low', self.time < 15);
        self.shown =
          self.shown < self.score
            ? Math.min(self.score, self.shown + Math.max(5, Math.ceil((self.score - self.shown) * 0.14)))
            : self.score;
        set('sc', self.shown);
        set('b', Math.round((s.boost / s.st.cell) * 200));
        set('hot', s.burst > 0 || s.charge > 0.95);
        set('h', Math.round((s.hull / s.st.hull) * 100));
        const w = self.warden,
          keeper = self.keeper;
        const at = WARDEN_STEPS.indexOf(w.phase);
        set(
          'gl',
          self.stage === 'canyon'
            ? self.crystals.left
            : self.stage === 'islands'
              ? 100 + self.crystals.left
              : keeper.active
                ? 200 + keeper.platesLeft
                : w.active && at >= 0
                  ? 300 + at * 10 + w.nodesLeft
                  : -1,
        );
        if (keeper.active) {
          set('bh', Math.round(keeper.health * 200));
          set('bn', keeper.platesLeft);
          set('bs', keeper.stun > 0);
        } else if (w.active) {
          set('bh', Math.round(w.health * 200));
          set('bn', w.nodesLeft);
          set('bs', w.stagger > 0);
        }
        set('bc', Math.round((1 - self.bombT / s.st.bombCool) * 60));
        set('tc', Math.round((s.tricks >= s.st.tricks ? 1 : s.trickT / s.st.trickCool) * 60));
        set('tn', s.tricks);
        set('bg', self.charges);
        set('br', self.bombT <= 0 || self.charges > 0);
        set('fl', self.flow);
        set('ov', self.over);
        set('fm', self.flow >= CFG.flowMax ? 40 : Math.round((self.flowPts % 1) * 40));
        // off-screen danger: a drone taking aim, or its shot already on the way
        let danger = null;
        const th = self.drones.threat;
        if (th && th.life > 0) danger = th.p;
        else
          for (const d of self.drones.list)
            if (d.alive && d.state === 'charge') {
              danger = d.pos;
              break;
            }
        let warn = false;
        if (danger) {
          p.copy(danger).applyMatrix4(cam.matrixWorldInverse);
          const back = p.z > 0;
          p.copy(danger).project(cam);
          if (back || Math.abs(p.x) > 0.92 || Math.abs(p.y) > 0.92) {
            warn = true;
            const a = Math.atan2((back ? 1 : -p.y) * H, (back ? -p.x : p.x) * W),
              R = Math.min(W, H) * 0.4;
            el.warn.style.transform = `translate(${(W / 2 + Math.cos(a) * R * 1.3).toFixed(1)}px,${(H / 2 + Math.sin(a) * R * 0.82).toFixed(1)}px) rotate(${a.toFixed(3)}rad)`;
          }
        }
        set('wn', warn);
        const T = self.lock;
        self.rx = W / 2;
        self.ry = H / 2; // the crosshair never leaves the middle, so what you look at is what you hit
        if (W !== seenX || H !== seenY) {
          seenX = W;
          seenY = H;
          el.ret.style.transform = el.distW.style.transform = `translate(${W / 2}px,${H / 2}px)`;
        }
        set('lk', !!T);
        // a faint line beside the crosshair marks level: it sinks as you look up and climbs as you look down, further the
        // steeper the view, so a glance says which way up you are even with no skyline in sight
        const most = Math.min(H * 0.11, 60), // short of the messages above the crosshair and the range below it
          tilt = clamp(Math.round(self.rig.s.roll.x * 57.2958), -90, 90);
        set('lv', (Math.round((most * Math.asinh(3 * self.rig.pitch)) / Math.asinh(3 * LOOK.up)) + 500) * 200 + tilt + 100);
        set('c', Math.round(Math.max(s.charge, self.lanceK) * 60));
        // pointer arc: rides the reticle's rim and always leans toward the nearest thing that still needs breaking
        let near: THREE.Vector3 | null = null,
          nd = 1e9;
        for (const c of self.targets)
          if (c.alive && isGoal(c)) {
            const d = c.pos.distanceTo(s.pos);
            if (d < nd) {
              nd = d;
              near = c.pos;
            }
          }
        if (!near && (w.active || keeper.active)) {
          near = w.active ? w.home : keeper.pos; // between places: point at the boss itself
          nd = near.distanceTo(s.pos);
        }
        if (near && !T) {
          p.copy(near).applyMatrix4(cam.matrixWorldInverse);
          const back = p.z > 0;
          p.copy(near).project(cam);
          let x = (p.x * 0.5 + 0.5) * W - self.rx,
            y = (-p.y * 0.5 + 0.5) * H - self.ry;
          if (back) {
            x = -(p.x * 0.5) * W;
            y = Math.abs(y) * 0.4 + 60;
          }
          const to = Math.atan2(y, x);
          self.pa = Number.isNaN(self.pa) ? to : self.pa + Math.atan2(Math.sin(to - self.pa), Math.cos(to - self.pa)) * 0.25;
          set('pa', Math.round(self.pa * 57.2958));
          set('nd', Math.round(nd / 5) * 1000 + 500 + clamp(Math.round((near.y - s.pos.y) / 5), -400, 400));
        }
        set('sk', !!near && !T);
        for (const c of calls) {
          if (c.t > 1.1) continue;
          c.t += 1 / 60;
          if (c.pinned) {
            p.copy(c.p);
            p.y += 3 + c.t * 5;
          } else {
            p.copy(s.view);
            p.y += 2.6 + c.row * 1.1;
          }
          const ahead = c.pinned ? _v1.copy(p).applyMatrix4(cam.matrixWorldInverse).z < -1 : true;
          p.project(cam);
          const x = (p.x * 0.5 + 0.5) * W + (c.pinned ? 0 : c.side * Math.min(210, W * 0.17)),
            y = (-p.y * 0.5 + 0.5) * H;
          c.e.style.transform = `translate(${clamp(x, 90, W - 90).toFixed(1)}px,${clamp(y, 130, H - 90).toFixed(1)}px)`;
          c.e.style.visibility = ahead ? 'visible' : 'hidden';
        }
      },
    };
  }

  /* ---- loop ---- */
  tick(rdt: number) {
    // pdt is presentation time: real seconds in play, frozen or 0.2x in photo mode
    const ph = this.photo,
      pdt = ph ? (this.slowmo ? rdt * 0.2 : 0) : rdt,
      frozen = Math.min(this.hitstop, pdt);
    this.hitstop -= frozen;
    const sdt = (pdt - frozen) * (ph && this.scale < 1 ? Math.max(this.scale, 0.5) : this.scale); // hitstop eats exactly 35 ms of real time
    const live = this.flying || this.phase === STATE.FINALE,
      calm = this.phase === STATE.FINALE || this.phase === STATE.SUMMARY;
    if (this.eclipse !== this.eclipseTo) {
      const d = (calm ? pdt : sdt) / 3;
      this.eclipse = this.eclipseTo > this.eclipse ? Math.min(1, this.eclipse + d) : Math.max(0, this.eclipse - d);
      this.world.setEclipse(smooth(0, 1, this.eclipse));
    }
    if (sdt > 0) this.simulate(sdt);
    this.fx.update(sdt, this.camera);
    this.bolts.draw(this.acc);
    this.drones.draw(sdt);
    if (this.phase === STATE.FINALE) {
      this.winT += pdt;
      if (this.winT > 2.4) {
        this.scale = damp(this.scale, 0.5, 1.3, pdt);
        if (!ph) this.audio.slow(false);
      }
      if (this.winT > 5.4 && !ph) {
        this.scale = 0.4;
        this.summary('win');
      }
    }
    if (ph) {
      this.rig.roam(rdt, this.keys, this.slowmo);
      this.cue.visible = false;
      const f = this.grade.uniforms;
      f.uFast.value = damp(f.uFast.value, 0, 6, rdt);
      f.uHurt.value = 0;
      f.uRip.value.w = 0;
      this.fx.wind(0, 0, 1);
    } else {
      this.rig.chase(rdt, sdt);
      this.present(rdt, sdt);
    }
    this.skiff.trail(sdt, this.camera.position);
    this.world.followSun(this.skiff.view, -Math.sin(this.rig.yaw), -Math.cos(this.rig.yaw));
    this.world.followRim(this.camera);
    this.world.dive(this.camera.position.y);
    this.grade.uniforms.uVeil.value = Math.max(this.world.veil(this.camera.position), this.haze);
    this.haze = Math.max(0, this.haze - rdt * 1.1);
    this.world.dustU.uCam.value.copy(this.camera.position);
    this.world.dustU.uVel.value.copy(this.skiff.vel).setY(0);
    const s = this.skiff;
    this.listen();
    this.audio.engine(
      clamp(Math.abs(s.fwd) / s.st.boost, 0, 1.2),
      s.boostVis,
      s.driftVis,
      s.charge,
      s.dead ? 0 : this.phase === STATE.TITLE ? 0.5 : this.phase === STATE.SUMMARY ? 0.3 : 1,
      this.flowVis,
      live,
    );
    if (live && !ph) this.hud.update();
  }
  /** Moves the listener and finds the loudest waterfall. */
  listen() {
    const s = this.skiff,
      a = this.audio;
    a.ear.x = s.pos.x;
    a.ear.z = s.pos.z;
    a.ear.yaw = s.yaw;
    if (!a.ctx) return;
    let best = this.world.falls[0],
      bd = 1e9;
    for (const f of this.world.falls) {
      const d = len(f.x - s.pos.x, Math.max(0, f.y - s.pos.y, s.pos.y - f.isl.base), f.z - s.pos.z);
      if (d < bd) {
        bd = d;
        best = f;
      }
    }
    a.falls(0.16 * smooth(75, 8, bd), a.panOf(best.x, best.z));
  }
  draw() {
    PropBatch.syncAll();
    this.renderer.info.reset();
    this.composer.render();
  }
  touchModeChanged() {
    getEl('launch').textContent = this.touch?.on ? 'TAP TO LAUNCH' : 'CLICK TO LAUNCH';
    if (this.rig) this.stageTitle();
  }
  frame(now: number) {
    this.raf = requestAnimationFrame(this.frame);
    const ms = now - this.last;
    this.last = now;
    if (!this.fsm.is(STATE.PAUSED)) {
      this.tick(clamp(ms / 1000, 0, MAX_DT));
      this.touch.sync();
      this.adapt(ms);
      this.draw();
    } else if (this.dirty) this.draw();
    this.dirty = false;
  }
}

/** Lets the browser draw and answer taps before carrying on. */
const pause = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const boot = async () => {
  const bar = getEl('loadBar');
  document.body.classList.add('booting');
  await new Promise<void>(done => requestAnimationFrame(() => setTimeout(done, 0))); // the loading screen gets on screen first
  const game = new GameManager();
  await game.prepare(k => {
    bar.style.animation = 'none';
    bar.style.transform = `scaleX(${0.5 + k * 0.5})`;
  });
  document.body.classList.add('ready');
  if (DEBUG) window.game = game;
  // on a real host, keep a copy for offline play from the home screen (the single-file build has no manifest and skips this)
  if ('serviceWorker' in navigator && location.protocol === 'https:' && document.querySelector('link[rel="manifest"]'))
    navigator.serviceWorker.register('./sw.js').catch(() => {});
};
boot().catch((e: unknown) => {
  console.error(e);
  showFail('This game needs WebGL 2. Turn on hardware acceleration in your browser settings, then reload.');
});
