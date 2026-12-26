/* SKYHENGE WARRIORS / types.ts
   Shapes shared between modules. Types only: nothing here reaches the build. */
import type * as THREE from 'three';
import type { EnergyShield, SentinelDrone } from './entities';
import type { Foe } from './foes';
import type { Prop, PropBatch } from './world';

/* ---------- game flow ---------- */
/** Stages of a run. FINALE is the slow-motion victory shot before the results. */
export type RunPhase = 'TITLE' | 'PLAYING' | 'BOSS_INTRO' | 'FINALE' | 'SUMMARY';
/** Things that can be laid over a run without ending it. */
export type Overlay = 'PAUSED' | 'PHOTO_MODE';
export type GameState = RunPhase | Overlay;
export type ScreenId = 'title' | 'pause' | 'summary';
export interface StateView {
  screen: ScreenId | null;
  hud: boolean;
  controls: boolean;
}
/** Why a run ended. */
export type Outcome = 'win' | 'time' | 'hull';

/* ---------- ships and medals ---------- */
/** These are what players' saved scores and ghosts carry, so they stay as they are; the names people see are in CHASSIS_CONFIGS. */
export type ChassisId = 'interceptor' | 'vanguard' | 'phantom' | 'orrery' | 'dragonfly';
/** The regular craft, or the relic earned with it. */
export type Skin = 'craft' | 'relic';
export type RGB = readonly [number, number, number];
export interface ChassisConfig {
  readonly name: string;
  readonly say: string;
  /** Name of its relic skin. */
  readonly relic: string;
  /** Outlines for the hangar, drawn nose up in a 48 by 40 box. */
  readonly glyph: Readonly<Record<Skin, string>>;
  /** Speed, armor and agility for the hangar, 0 to 1. */
  readonly bars: RGB;
  readonly cruise: number;
  readonly boost: number;
  /** Share of the cell burned per second of boost. */
  readonly drain: number;
  readonly grip: number;
  readonly driftGrip: number;
  /** How fast it reaches the speed asked for, normally and on boost, and how fast it slows when you let go. */
  readonly thrust: number;
  readonly surge: number;
  readonly coast: number;
  /** Share of forward speed it keeps going backwards, sideways, and straight up or down. */
  readonly ways: RGB;
  /** How it answers the stick: a jet, a heavy hovercraft, a glider, a ring that circles its target, or free in every direction. */
  readonly trait: 'stoop' | 'planted' | 'glide' | 'flywheel' | 'hover';
  /** One line shown as a run starts in it, for thumbs and for keys. */
  readonly tip: readonly [thumbs: string, keys: string];
  /** Aether colour at cruise. */
  readonly glow: RGB;
  readonly hull: number;
  readonly cell: number;
  /** What the hangar says about its cannon, bomb, Space move and boost: name, then one line. */
  readonly kit: readonly (readonly [name: string, line: string])[];
  readonly gun: 'pulse' | 'scatter' | 'lance' | 'sun' | 'sting';
  readonly fireGap: number;
  readonly overGap: number;
  /** Seconds a shot flies before it fades. */
  readonly reach: number;
  readonly dmg: number;
  /** Bolt width and length. */
  readonly bolt: readonly [number, number];
  readonly bomb: 'swarm' | 'siege' | 'well' | 'sun' | 'storm';
  readonly bombName: string;
  readonly bombCool: number;
  readonly trick: 'roll' | 'bulwark' | 'blink' | 'rewind' | 'dart';
  readonly trickName: string;
  /** How many can be used back to back, and the seconds each takes to come back. */
  readonly tricks: number;
  readonly trickCool: number;
  readonly drive: 'afterburner' | 'ram' | 'phase' | 'time' | 'wake';
  readonly driveName: string;
  readonly rollSafe: number;
  readonly rollWindow: number;
  readonly parry: number;
  readonly tint: RGB;
}
export type RankMedal = 'BRONZE' | 'SILVER' | 'GOLD' | 'S_RANK';
export interface MedalRule {
  readonly id: RankMedal;
  readonly name: string;
  readonly time: number;
  readonly flow: number;
}
/** One mood of the sky. Vectors are linear RGB, the rest sRGB colours and plain levels. */
export interface Mood {
  readonly horizonFar: RGB;
  readonly horizonSun: RGB;
  readonly midFar: RGB;
  readonly midSun: RGB;
  readonly zenith: RGB;
  readonly rune: RGB;
  readonly sun: THREE.ColorRepresentation;
  readonly sky: THREE.ColorRepresentation;
  readonly ground: THREE.ColorRepresentation;
  readonly rim: THREE.ColorRepresentation;
  readonly sunPower: number;
  readonly bounce: number;
  readonly rimPower: number;
  readonly fog: number;
  readonly reflect: number;
}

/* ---------- scoreboard ---------- */
/** A run as it is written to this device. */
export interface StoredRun {
  id: string;
  name: string;
  score: number;
  time_seconds: number | null;
  chassis: ChassisId;
  created_at: string;
}
/** A row ready to show. */
export interface LeaderboardEntry {
  readonly id: string;
  readonly name: string;
  readonly score: number;
  /** Null when the run didn't finish. */
  readonly time: number | null;
  readonly ship: ChassisId;
  readonly at: number;
  readonly target: boolean;
}
export interface RunResult {
  readonly id: string;
  readonly score: number;
  readonly time: number | null;
  readonly chassis: ChassisId;
}
export type SubmitResult = { ok: true; rank: number; kept: boolean } | { ok: false; message: string };

/* ---------- input ---------- */
/** One frame of intent, already merged from keyboard, mouse and thumbs. Directions are relative to where the camera looks. */
export interface FlightInput {
  /** Strafe: 1 left, -1 right. */
  steer: number;
  /** 1 toward the crosshair, -1 away from it. */
  throttle: number;
  /** Straight up or down, whatever the camera does. */
  lift: number;
  /** Where the camera looks, in radians. Positive pitch is up. */
  yaw: number;
  pitch: number;
  boost: boolean;
  fire: boolean;
  /** Strafing came from a stick, so small values are deliberate. */
  analog: boolean;
  /** The Orrery: what a sideways push circles, or null to slide sideways like the others. */
  orbit: THREE.Vector3 | null;
}
/** Actions that are remembered for a moment when pressed slightly early. */
export type InputBufferAction = 'roll' | 'bomb';
export interface TouchInputState {
  boost: boolean;
  fire: boolean;
}
export interface TouchElements {
  layer: HTMLElement;
  zone: HTMLElement;
  stick: HTMLElement;
  boost: HTMLElement;
  /** The open space on the right that also aims, and the stick drawn there. */
  aimZone: HTMLElement;
  aim: HTMLElement;
  fire: HTMLElement;
  bomb: HTMLElement;
  toggle: HTMLElement;
}

/* ---------- rendering ---------- */
export type Uniforms = { [uniform: string]: THREE.IUniform };
export type SurfaceKind = 'stone' | 'cliff' | 'turf' | 'metal' | 'obsidian' | 'cloth';
export interface SurfaceSpec {
  /** Tiles per world unit. */
  readonly scale: number;
  /** Relief in world units. */
  readonly bump: number;
  /** How far height darkens and lifts the base colour. */
  readonly tone: readonly [number, number];
  readonly metalness: number;
}
export type ShaderPatch = (shader: THREE.WebGLProgramParametersWithUniforms) => void;
export type Random = () => number;
/** A geometry and where it goes. */
export type Part = readonly [geometry: THREE.BufferGeometry, at?: THREE.Matrix4];
export interface SpringState {
  x: number;
  v: number;
}

/* ---------- object pools ---------- */
/** Anything recycled by an ObjectPool. A slot is free once `life` reaches zero. */
export interface PoolableEntity {
  life: number;
}
export interface Bolt extends PoolableEntity {
  readonly p: THREE.Vector3;
  readonly v: THREE.Vector3;
  t: Target | null;
  last: Target | null;
  dmg: number;
  w: number;
  l: number;
  /** Which cannon fired it; each has a shot of its own shape. */
  gun: ChassisConfig['gun'];
  /** A turn about its own path, so no two lie the same way. */
  roll: number;
}
export interface Bomb extends PoolableEntity {
  readonly p: THREE.Vector3;
  readonly v: THREE.Vector3;
  t: Target | null;
  age: number;
  kind: ChassisConfig['bomb'];
  /** Seconds left of a singularity's pull or a small sun's burn; 0 while the bomb is still flying. */
  well: number;
  readonly core: Prop;
  readonly hoops: readonly Prop[];
  /** The Scarab's siege bomb is a lump of rock, not a ball of light. */
  readonly rock: Prop;
}
/** A bomb charge waiting to be picked up. */
export interface Charge {
  readonly p: THREE.Vector3;
  /** Seconds until it is back; 0 while it can be collected. */
  away: number;
  /** The shell it is sealed in, if any. */
  readonly shell: Shell | null;
  readonly core: Prop;
  readonly hoop: Prop;
}
/** One of the Kestrel's seekers. */
export interface Missile extends PoolableEntity {
  readonly p: THREE.Vector3;
  readonly v: THREE.Vector3;
  t: Target | null;
  readonly body: Prop;
}
/** A canister of raw ether. Anything that hits it sets it off, and it sets off its neighbours. */
export interface Barrel {
  readonly p: THREE.Vector3;
  alive: boolean;
  /** Seconds until it blows, once lit; negative while dormant. */
  fuse: number;
  readonly cage: Prop;
  readonly core: Prop;
}
/** A cracked stone shell around a bomb charge. */
export interface Shell {
  readonly p: THREE.Vector3;
  hp: number;
  hit: number;
  readonly body: Prop;
}
export interface Soul extends PoolableEntity {
  readonly p: THREE.Vector3;
  readonly v: THREE.Vector3;
  t: number;
  /** Seconds added to the clock when collected; 0 for a plain energy orb. */
  time: number;
  swirl: number;
  e: number;
}
export interface PlasmaOrb extends PoolableEntity {
  readonly p: THREE.Vector3;
  readonly v: THREE.Vector3;
  /** Rolled back at its sender. */
  back: boolean;
  src: SentinelDrone | Foe | BossPart | WardenNode | WardenCore | null;
  dmg: number;
  dst: Target | null;
  near: number;
  t: number;
  /** Seconds to impact. */
  tti: number;
  passed: boolean;
  puff: number;
  /** What it looks like, which says who fired it. */
  look: ShotLook;
}
/** Every enemy that shoots has a shot of its own: 'orb' the sentinels, 'needle' the flankers, 'slug' the brutes, 'fang' the
    Gatekeeper, 'disc' the Warden's core and 'shard' its anchors. */
export type ShotLook = 'orb' | 'needle' | 'slug' | 'fang' | 'disc' | 'shard';

/* ---------- world ---------- */
export type IslandKind = 'mid' | 'sky' | 'shelf';
export type IslandSpec = readonly [
  x: number,
  z: number,
  R: number,
  base: number,
  rise: number,
  depth: number,
  kind: IslandKind,
  hole: number,
];
/** A floating rock with a walkable top and a solid underside. */
export interface Island {
  readonly x: number;
  readonly z: number;
  readonly R: number;
  /** Height of the rim. */
  readonly base: number;
  readonly rise: number;
  readonly depth: number;
  readonly kind: IslandKind;
  /** Radius of the shaft through the middle, or 0. */
  readonly hole: number;
  readonly seed: number;
  /** Squared distance beyond which this island can't be touched. */
  readonly reach: number;
  /** Outline radius at evenly spaced bearings. */
  readonly rim: Float32Array;
}
/** A column of rising air. */
export interface Draft {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly y0: number;
  readonly y1: number;
}
export interface Collider {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly low: number;
  top: number;
  /** Near-miss progress: 1 skimmed, 2 touched. */
  nm: number;
  mono: boolean;
}
export interface Tree {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly low: number;
  readonly top: number;
  cool: number;
}
export interface EnergyRing {
  readonly x: number;
  y: number;
  readonly z: number;
  readonly yaw: number;
  readonly R: number;
  /** The Sun Gate itself rather than a free-standing ring. */
  readonly gate: boolean;
  readonly nx: number;
  readonly nz: number;
  cool: number;
  side: number;
  pulse: number;
  disc: Prop | null;
  stone: Prop | null;
  glow: Prop | null;
}
export interface LaserGate {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly spin: number;
  readonly nx: number;
  readonly nz: number;
  ang: number;
  side: number;
  hit: boolean;
  cross: boolean;
  ring: Prop | null;
  rot: Prop | null;
}
export interface Waterfall {
  readonly isl: Island;
  readonly a: number;
  readonly R: number;
  readonly c: number;
  readonly s: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Metres it falls. */
  readonly drop: number;
}
/** A tumbling block. */
export interface RigidBit {
  readonly p: THREE.Vector3;
  readonly q: THREE.Quaternion;
  readonly v: THREE.Vector3;
  readonly w: THREE.Vector3;
}

/* ---------- things you can shoot ---------- */
export interface Crystal {
  readonly kind: 'crystal';
  readonly i: number;
  readonly grp: THREE.Object3D;
  readonly shell: Prop;
  readonly core: Prop;
  readonly sats: Prop[];
  readonly home: readonly [number, number];
  /** Height of the ground it floats over. */
  readonly base: number;
  readonly roam: number;
  readonly pos: THREE.Vector3;
  readonly phase: number;
  readonly blight: boolean;
  readonly shield: EnergyShield | null;
  alive: boolean;
  /** Not part of the current half of the run yet. */
  dormant: boolean;
  cracked: boolean;
  hold: number;
  hit: number;
  crack: number;
  spin: number;
  sh: number;
}
export interface WardenNode {
  readonly kind: 'node';
  readonly i: number;
  readonly g: THREE.Object3D;
  readonly whole: Prop;
  readonly split: Prop;
  readonly heart: Prop;
  readonly tether: THREE.Mesh;
  readonly tm: THREE.ShaderMaterial;
  readonly pos: THREE.Vector3;
  readonly r2: readonly [number, number];
  /** Where it was thrown from, and the time to its next shot. */
  readonly from: THREE.Vector3;
  cool: number;
  readonly shield: EnergyShield;
  alive: boolean;
  up: boolean;
  cracked: boolean;
  hold: number;
  hit: number;
  sh: number;
}
export interface WardenCore {
  readonly kind: 'core';
  readonly pos: THREE.Vector3;
  readonly r2: readonly [number, number];
  readonly rad: number;
  alive: boolean;
  hp: number;
  hit: number;
  sh: number;
}
export type Target = Crystal | SentinelDrone | Foe | BossPart | WardenNode | WardenCore;
/** A piece of the Gatekeeper that can be shot. */
export interface BossPart {
  readonly kind: 'part';
  readonly role: 'plate' | 'heart';
  readonly pos: THREE.Vector3;
  /** Hit radius, squared. */
  readonly r2: number;
  alive: boolean;
  sh: number;
  hp: number;
  hit: number;
}
/** Where a run has got to. */
export type Stage = 'canyon' | 'keeper' | 'islands' | 'warden';
export type FoeKind = 'flanker' | 'turret' | 'brute';
export interface WardenBeam {
  readonly beam: THREE.Mesh;
  readonly bm: THREE.ShaderMaterial;
  readonly path: THREE.Mesh;
  readonly pm: THREE.ShaderMaterial;
  readonly seg: number;
  readonly tip: THREE.Vector3;
  state: 'idle' | 'warn' | 'fire' | 'fade';
  t: number;
  a0: number;
  a1: number;
  R: number;
  /** Height the beam sweeps at, when you are above the ground. */
  y: number;
  way: number;
  tickT: number;
}
export type WardenPhase = 'off' | 'arrive' | 'anchors' | 'climb' | 'sky' | 'dive' | 'deep' | 'rise' | 'last' | 'dying';

/* ---------- ghost racer ---------- */
export interface GhostRun {
  v: number;
  time: number;
  splits: number[];
  ship: ChassisId;
  flow: number;
  score: number;
  /** Base64 of the recorded path: position and rotation, ten samples a second. */
  path: string;
}
/** A sound that can be cut short. */
export interface Cue {
  stop(): void;
}

/* ---------- construction details ---------- */
/** Materials shared by every hull. The gem, film and glow take the colour of whichever ship is out. */
export interface HullMaterials {
  readonly paint: THREE.Material;
  readonly gold: THREE.Material;
  readonly gem: THREE.Material;
  readonly film: THREE.Material;
  readonly glow: THREE.Material;
}
/** What a hull's moving parts respond to, each roughly 0 to 1 or -1 to 1. */
export interface HullMotion {
  t: number;
  dt: number;
  pace: number;
  boost: number;
  steer: number;
  drift: number;
  turn: number;
  rise: number;
}
export type ToneOptions = { at?: number; attack?: number; wet?: number; pan?: number };
export type DroneKit = { hulls: PropBatch; blades: PropBatch; eyes: PropBatch; laserG: THREE.BufferGeometry; shields: PropBatch };
export type Orbit = { R: number; h: number };
export type CrystalSpot = readonly [x: number, z: number, guards: number, roam: number, under: number, fly?: number];
export type GhostMeta = { ship: ChassisId; flow: number; score: number };
export type PanelElements = { list: HTMLElement; note: HTMLElement };
export type BatchOptions = { rough?: number; ao?: number; jitter?: number; moss?: number };
export type PropOptions = { shadow?: boolean; order?: number; tint?: boolean; data?: Record<string, number> };
/** One cross-section of a lofted hull. `p` is the superellipse exponent, `drop` stretches the lower half. */
export type Section = { z: number; w: number; h: number; x?: number; y?: number; p?: number; drop?: number };
export type ParticlePool = { n: number; head: number; d: Float32Array; k: number };
export type FreeCamera = {
  yaw: number;
  pitch: number;
  dist: number;
  fov: number;
  pivot: THREE.Vector3;
  now: { yaw: number; pitch: number; dist: number; fov: number; pivot: THREE.Vector3 };
  last: THREE.Vector3;
  drag: 'orbit' | 'pan' | null;
};
export type ScenerySlot = 'turf' | 'cliff' | 'ruin' | 'leaf' | 'glyph';
export type Pod = { grp: THREE.Group; fm: THREE.ShaderMaterial; s: number };
export type Hull = {
  readonly group: THREE.Group;
  readonly pods: readonly Pod[];
  readonly holo: readonly Part[];
  readonly gun: RGB;
  readonly flex: (m: HullMotion) => void;
};
export type RigAxis = 'y' | 'arm' | 'lag' | 'lead' | 'dip' | 'roll' | 'fov';
export type BlockHome = { p: THREE.Vector3; q: THREE.Quaternion; s: THREE.Vector3; lx: number };
