/* SKYHENGE WARRIORS / config.ts
   Every tuning constant in one place, plus the dependency-free math the other modules share. */
import type { ChassisConfig, ChassisId, InputBufferAction, MedalRule, Mood, Random, SpringState, StoredRun } from './types';

/* ---------- scoreboard, stored on the player's own device ---------- */
export const BOARD = {
  size: 15, // rows shown
  keep: 50, // runs remembered
  nameMax: 12,
};
/** Developer target times to chase. The board always says that DEV rows are targets. */
export const DEV_TARGETS: readonly Pick<StoredRun, 'name' | 'score' | 'time_seconds' | 'chassis'>[] = [
  { name: 'DEVACE', score: 186400, time_seconds: 156.2, chassis: 'interceptor' },
  { name: 'DEVGOLD', score: 158700, time_seconds: 204.6, chassis: 'phantom' },
  { name: 'DEVSILVER', score: 129800, time_seconds: 268.1, chassis: 'vanguard' },
  { name: 'DEVBRONZE', score: 96200, time_seconds: 351.3, chassis: 'interceptor' },
  { name: 'DEVROOKIE', score: 61500, time_seconds: 452.7, chassis: 'vanguard' },
];

/** Phone and tablet controls. */
export const TOUCH = {
  radius: 58, // px the stick travels before the ring starts to follow your thumb
  dead: 0.1, // share of the travel that does nothing
  curve: 1.35, // above 1 softens small movements
  drift: 0.5, // how hard you must strafe while boosting before it becomes a drift
  turn: 2.7, // radians a second the view swings sideways with the aiming stick right over
  rise: 1.7, // the same up and down
  aimCurve: 1.6, // softer in the middle than the movement stick, for lining up shots
  hold: 0.6, // turning softens to this share while something is in your sights
  cone: 0.16, // how far off the crosshair a target can be and still be picked up, in radians
  assist: 1.1, // radians a second the view drifts onto a target while firing, fading out as the stick is pushed
  tap: 0.2, // seconds: a shorter press on BOOST is a roll
  // two quick taps on the empty space to the right turn you to the next target
  pat: 0.24, // longest a touch may last and still be a tap, in seconds
  patMove: 16, // furthest it may slide, in px: any more and it is aiming
  patGap: 0.34, // longest wait for the second tap
  patNear: 70, // and how far from the first it may land, in px
};
/** How each ship answers the left stick. The thumbs never move; only the answer changes. Top speeds and how quickly each
    gets there are in CHASSIS_CONFIGS. */
export const FLIGHT = {
  // Kestrel, a jet: sideways banks into a turn, back brakes, and it never slides sideways or backs up
  bank: 1.9, // radians a second the view turns with the stick right over
  bankBoost: 0.8, // share of that while boosting: wider turns at speed
  bankDead: 0.14, // sideways travel that does nothing, so a push straight ahead stays straight
  brake: 4.2, // how fast pulling back stops it
  roll: 0.56, // how far the hull tips into a turn, in radians
  // Scarab, a heavy hovercraft: its engine has to wind up, so it creeps at first and then charges, in any direction, and it
  // skids for about a second when you let go. Timing alone was too faint to feel on a phone; the creep is what makes it
  // heavy. It used to stop dead, but so does the Dragonfly, and the heaviest ship should not stop like the lightest
  heave: 1.5, // how fast a sideways push builds, once wound up
  halt: 2.6, // how fast a sideways slide stops: a skid of about a second, the same as forwards
  ease: 2.4, // how fast it settles to a lower speed when the stick is only eased back
  windUp: 1.5, // seconds of pushing before the engine is at full pull
  windDown: 0.35, // seconds of letting go before it has to wind up from nothing again
  lug: [0.1, 1.9], // share of its thrust it has with the engine cold and with it wound up
  // Manta, a glider: it slides wide through turns, keeps going the way it was flying whatever you look at, and only
  // fades out slowly when you let go
  airbrake: 3.2, // pushing against the way it is flying
  slip: 1.7, // how much further than other ships it slides off the middle of the screen, so the glide can be seen
  // Orrery: a sideways push always circles. With something in its sights it circles that; with nothing, the point ahead
  orbitFree: 42, // metres ahead of the ship that point is
  orbitNear: 9, // metres: closer than this it circles as if it were this far
  orbitTurn: 2.4, // fastest the view swings round a target, in radians a second
  orbitKeep: 0.4, // how far off the crosshair a target can slip and still be circled, in radians
  orbitHold: 3, // how eagerly the view is kept on the middle of the circle, per second...
  orbitHoldMost: 0.5, // ...and no faster than this, in radians a second, so aiming away always wins
};
/** Turning to face the next target: a double tap on the right, or T. */
export const FACE = {
  turn: 9, // how eagerly the view swings round, per second
  most: 7.5, // and no faster than this, in radians a second
  done: 0.02, // close enough, in radians
  time: 0.9, // gives up after this long
  ahead: 0.16, // still this close to the crosshair, the last one it turned to counts as faced, and the next is picked
};
/** Lighter settings for phones. Desktop keeps the full-quality path. */
export const MOBILE_GPU = {
  maxPixelRatio: 2,
  samples: 2,
  shadowMap: 1024,
  slowMs: 22, // an average frame longer than this (under 45 fps)...
  slowFor: 3000, // ...for this many milliseconds steps quality down once
  levels: [
    { res: 0.82, bloom: 0.6, particles: 1 },
    { res: 0.82, bloom: 0.42, particles: 0.65 },
    { res: 0.7, bloom: 0.32, particles: 0.45 },
    { res: 0.58, bloom: 0.28, particles: 0.35 },
  ],
};

/** Mouse look. */
export const LOOK = {
  sens: 0.0021, // radians per pixel at look speed 1
  up: 1.42, // steepest climb and dive, in radians
  down: -1.42,
  jump: 240, // ignores the wild first reading some browsers send after capturing the mouse
  edge: 0.62, // without a captured mouse, the view keeps turning once the cursor is this far out...
  edgeTurn: 2.4, // ...at up to this many radians a second
  start: -0.03,
};

export const STEP = 1 / 120; // fixed physics slice, in seconds
export const MAX_DT = 0.05; // longest frame the simulation will accept

export const CFG = {
  // the clock is there to push you along, not to beat you
  time: 180, // the canyon
  keeperTime: 60, // added when the Gatekeeper rises
  islandsTime: 180, // added when the clouds open
  bounds: 335,
  middle: -45, // z of the arena's centre
  ceiling: 198, // highest the skiff will climb
  hover: 2.3,
  seaY: -32, // the cloud layer, which you can fly straight through
  lavaY: -128,
  lid: -47, // the highest you can fly while the clouds are sealed
  draft: 46, // climb speed inside a wind column
  hitstop: 0.035,
  boltSpeed: 215,
  lockRange: 84,
  // energy bomb
  bombSpeed: 120,
  bombLife: 1.9,
  bombGap: 0.4, // shortest pause between two bombs when spending charges
  bombBlast: 16, // everything within this many metres is hit...
  bombCore: 9, // ...and takes the full force inside this
  bombCoreDamage: 44, // to the Warden's core
  // ship abilities
  ramSpeed: 44, // Vanguard: fast enough to break things with the nose
  hitSpeed: 56, // everyone else, and it costs them hull
  killFuel: 0.34, // Kestrel: share of the cell each kill gives back
  sunTime: 4.5, // seconds a little sun burns
  sunReach: 110, // the sunbeam's length
  slow: 0.42, // how fast everything else runs while the Orrery slows time
  blink: 30, // Manta: metres jumped
  decoy: 2.6, // seconds the decoy lasts
  lance: 0.72, // seconds to full charge
  lanceReach: 150,
  wellTime: 1.4,
  missiles: 8,
  // enemies that crystals call up
  wake: 175, // a crystal stirs when you are this close
  keeperHP: 170,
  keeperPlate: 17,
  flankHP: 3,
  turretHP: 9,
  turretRange: 125,
  bruteHP: 14,
  brutePlate: 26,
  // ether barrels and cracked shells
  barrelBlast: 13,
  barrelCore: 8,
  barrelHurt: 12,
  shellHP: 5,
  chargeMax: 5,
  chargeBack: 20, // seconds before a collected charge returns
  // crystals: the shield soaks bolts, then the first body hit cracks and the second shatters
  crystalShield: 14,
  crackHold: 0.17,
  // Sentinel Drones
  droneHP: 3,
  droneShield: 5,
  droneRange: 115,
  charge: 1.2,
  lockAt: 0.98,
  maxCharging: 2,
  orbSpeed: 82,
  orbTurn: 1.1,
  orbCommit: 0.85,
  orbDamage: 15,
  // barrel roll
  rollTime: 0.56,
  // Flow multiplier
  flowMax: 8,
  flowHold: 5,
  flowDrain: 0.34,
  overdrive: 5,
  // The Aether Warden
  bossTime: 120,
  bossTurn: 30, // added each time the Warden moves the fight somewhere new
  nodeShield: 24,
  coreHP: 1500,
  returnDamage: 170,
  stagger: 2.4,
  beamWarn: 1.3,
  beamFire: 1.75,
  beamDamage: 14,
  // pickups
  soulTime: 6,
  soulBoost: 0.35,
};

/** Presses are remembered this long, so a roll tapped a hair early still parries. */
export const INPUT_BUFFER: Record<InputBufferAction, number> = { roll: 0.08, bomb: 0.15 };

/** Wall contact shallower than `angle` slides and scrapes; anything steeper is a crash. */
export const GLANCE = { angle: 45, keep: 0.985, minSpeed: 8 };

/** Collision shape of the Sun Gate: ring radius, half thickness and depth with room for the hull, and the open wedge at the top. */
export const GATE = { R: 21, half: 3.7, depth: 4.2, crown: 0.5 };

/** Spring-arm camera. The numbers ending in W are critically damped spring frequencies (rad/s): higher is stiffer. */
export const CAMERA = {
  arm: 10.6,
  armBoost: 2.6,
  armDrift: 0.8,
  armW: 7.5,
  height: 3.5,
  sway: 0.034, // metres the skiff slides off centre per m/s of sideways speed
  swayMax: 1.7,
  swayW: 6,
  lag: 0.05,
  lagMin: -1.3,
  lagMax: 2.6,
  lagW: 8.5,
  dip: 1.1,
  dipFrom: 40,
  dipTo: 78,
  dipW: 5,
  rollShare: 0.1,
  rollW: 9,
  fov: 62,
  fovSpeed: 5,
  fovBoost: 14,
  fovW: 13,
  shakeDecay: 1.5,
};

/** The five skiffs. Everything that differs between them, in flight and in combat, lives here. */
export const CHASSIS_CONFIGS: Record<ChassisId, ChassisConfig> = {
  interceptor: {
    name: 'Kestrel',
    relic: 'Stone Falcon',
    glyph: {
      craft: 'M24 1L26 11L31 16L46 34L30 27L28 31L25 39H23L20 31L18 27L2 34L17 16L22 11Z',
      relic: 'M24 3L27 10L46 22L33 20L38 29L28 23L30 37L24 31L18 37L20 23L10 29L15 20L2 22L21 10Z',
    },
    trait: 'stoop',
    thrust: 2.7,
    surge: 5,
    coast: 1.5,
    ways: [0.5, 0.8, 0.65],
    glow: [0.35, 2.3, 2.1],
    driveName: 'Stoop',
    say: 'A jet with sabre wings. It banks into turns, brakes when you pull back, and dives fast',
    tip: ['Kestrel: stick forward flies, sideways banks, back brakes', 'Kestrel: W flies, A and D bank into a turn, S brakes'],
    bars: [1, 0.32, 0.7],
    kit: [
      ['Pulse cannon', 'Rapid bolts that curve toward your target'],
      ['Swarm', 'Splits into eight seeking missiles'],
      ['Double roll', 'Dodges sideways twice in a row and returns shots'],
      ['Stoop', 'Sweeps its wings back and leaps to full speed; every kill refills a third'],
    ],
    cruise: 54,
    boost: 88,
    drain: 0.3,
    grip: 6.4,
    driftGrip: 3.8,
    hull: 70,
    cell: 1,
    gun: 'pulse',
    fireGap: 0.1,
    overGap: 0.06,
    reach: 0.42,
    dmg: 1,
    bolt: [1, 1],
    bomb: 'swarm',
    bombName: 'Swarm',
    bombCool: 6,
    trick: 'roll',
    trickName: 'Roll',
    tricks: 2,
    trickCool: 1.7,
    drive: 'afterburner',
    rollSafe: 0.5,
    rollWindow: 0.58,
    parry: 7.5,
    tint: [1.3, 3.6, 3.2],
  },
  vanguard: {
    name: 'Scarab',
    relic: 'Horned Beetle',
    glyph: {
      craft: 'M16 5L24 1L32 5V12H35V16H42V34H34V29H31V37H17V29H14V34H6V16H13V12H16Z',
      relic: 'M24 1L26 8L31 4L29 11L36 16V29L30 37H25V14H23V37H18L12 29V16L19 11L17 4L22 8Z',
    },
    trait: 'planted',
    thrust: 1.3,
    surge: 2.4,
    coast: 2.6,
    ways: [0.7, 0.62, 0.55],
    glow: [2.3, 1.35, 0.32],
    driveName: 'Ram',
    say: 'An armoured hovercraft. It creeps while its engine winds up, then charges, and skids to a stop',
    tip: ['Scarab: hold the stick and it winds up. Let go and it skids to a stop', 'Scarab: hold a key and it winds up. Let go and it skids to a stop'],
    bars: [0.41, 1, 0.3],
    kit: [
      ['Scatter cannon', 'Seven pellets; brutal up close, weak at range'],
      ['Siege bomb', 'Slow, with half again the blast'],
      ['Bulwark', 'A pulse that throws back every shot and hurts what is near'],
      ['Ram', 'A plate up front eats shots, and you can ram anything'],
    ],
    cruise: 34,
    boost: 68,
    drain: 0.26,
    grip: 10,
    driftGrip: 5,
    hull: 220,
    cell: 0.9,
    gun: 'scatter',
    fireGap: 0.46,
    overGap: 0.3,
    reach: 0.27,
    dmg: 1.3,
    bolt: [1.5, 0.55],
    bomb: 'siege',
    bombName: 'Siege',
    bombCool: 13,
    trick: 'bulwark',
    trickName: 'Bulwark',
    tricks: 1,
    trickCool: 3.6,
    drive: 'ram',
    rollSafe: 0.9,
    rollWindow: 0.9,
    parry: 19,
    tint: [3.4, 2.5, 0.8],
  },
  phantom: {
    name: 'Manta',
    relic: 'Obsidian Ray',
    glyph: {
      craft: 'M24 1L30 17L38 29L31 30L28 28L26 38H22L20 28L17 30L10 29L18 17ZM40 26L46 35L40 34ZM8 26V34L2 35Z',
      relic: 'M18 6L21 10H27L30 6L31 12L47 27L31 25L25 29L24 39L23 29L17 25L1 27L17 12Z',
    },
    trait: 'glide',
    thrust: 0.95,
    surge: 2.7,
    coast: 0.4,
    ways: [0.45, 0.85, 0.7],
    glow: [1.35, 0.8, 3.1],
    driveName: 'Phase',
    say: 'A dark glider. It slides wide through turns and sails on when you let go',
    tip: ['Manta: it slides, and glides on when you let go. Pull back to brake', 'Manta: it slides, and glides on when you let go. Push back to brake'],
    bars: [0.8, 0.25, 0.55],
    kit: [
      ['Lance', 'Hold to charge, let go to pierce everything in line'],
      ['Vortex', 'Drags enemies into one spot, then collapses'],
      ['Blink', 'Jumps ahead and leaves a decoy that draws fire'],
      ['Phase', 'Nothing can touch you while boosting, pillars included'],
    ],
    cruise: 47,
    boost: 76,
    drain: 0.36,
    grip: 2.2,
    driftGrip: 1.1,
    hull: 55,
    cell: 1.6,
    gun: 'lance',
    fireGap: 0.18,
    overGap: 0.1,
    reach: 0.5,
    dmg: 16,
    bolt: [0.8, 3.4],
    bomb: 'well',
    bombName: 'Vortex',
    bombCool: 10,
    trick: 'blink',
    trickName: 'Blink',
    tricks: 1,
    trickCool: 2.6,
    drive: 'phase',
    rollSafe: 0.35,
    rollWindow: 0.5,
    parry: 9,
    tint: [2.6, 1.3, 4.2],
  },
  orrery: {
    name: 'Orrery',
    relic: 'Star Dragon',
    glyph: {
      craft:
        'M24 0L27 9V11A17 11 0 0 1 27 32V36L24 40L21 36V32A17 11 0 0 1 21 11V9ZM21 15A12.5 7.4 0 0 0 21 28ZM27 15V28A12.5 7.4 0 0 0 27 15Z',
      relic:
        'M21.6 4.4L21 6.2L15.1 2.7L17.2 5.7L13.9 7.3L18.5 8.2L21 9L24.2 14.2L17 19.3L23.8 17.8L18.3 23.2L16.7 25.6L16.3 28.4L17.5 30.9L19.4 32.8L25.8 37L24.1 39.5L27 38.4L29.8 39.5L27 35.2L26.4 36L21.1 30.9L19.8 29.2L19.6 28L21.2 26L27.8 20.8L29.7 18.5L30.6 15.6L37.6 17.2L29.6 11.5L28.3 8.8L34.8 7.4L31.5 5.7L33.5 2.7L27.6 6.2L27 4.4L24.3 0.2Z',
    },
    say: 'A hull in a stone ring. Sideways it circles what is ahead; straight flight spins it up',
    tip: ['Orrery: sideways circles what is ahead. Fly straight to spin up', 'Orrery: A and D circle what is ahead. Fly straight to spin up'],
    bars: [0.85, 0.64, 0.4],
    kit: [
      ['Sunbeam', 'A steady ray that burns hotter the longer it stays on one target'],
      ['Little sun', 'Hangs where you throw it and burns everything near it'],
      ['Rewind', 'Back to where you were two seconds ago, hull and all'],
      ['Slow time', 'Enemies and their shots drop to under half speed; you do not'],
    ],
    trait: 'flywheel',
    thrust: 2,
    surge: 2.6,
    coast: 1.1,
    ways: [0.55, 0.7, 0.6],
    glow: [0.55, 1.35, 3.2],
    cruise: 36,
    boost: 50,
    drain: 0.34,
    grip: 6,
    driftGrip: 3.4,
    hull: 140,
    cell: 1.1,
    gun: 'sun',
    fireGap: 0.1,
    overGap: 0.065,
    reach: 0,
    dmg: 1.05,
    bolt: [1, 1],
    bomb: 'sun',
    bombName: 'Sun',
    bombCool: 16,
    trick: 'rewind',
    trickName: 'Rewind',
    tricks: 1,
    trickCool: 4.5,
    drive: 'time',
    driveName: 'Slow',
    rollSafe: 0.5,
    rollWindow: 0.5,
    parry: 10,
    tint: [3.6, 2.5, 1],
  },
  dragonfly: {
    name: 'Dragonfly',
    relic: 'Glasswing',
    glyph: {
      craft:
        'M24 2L28 10L33 9A6.5 6.5 0 1 1 33 13L29 16V23L33 26A6.5 6.5 0 1 1 32 30L27 28L25 39H23L21 28L16 30A6.5 6.5 0 1 1 15 26L19 23V16L15 13A6.5 6.5 0 1 1 15 9L20 10Z',
      relic: 'M24 2L28 6L26 11L46 7L45 13L27 16L44 23L41 27L26 21L25 39H23L22 21L7 27L4 23L21 16L3 13L2 7L22 11L20 6Z',
    },
    say: 'A light pod between four ring fans. Same speed in every direction, and stops on the spot',
    tip: ['Dragonfly: flies any way you push, and stops on the spot', 'Dragonfly: flies any way you push, and stops on the spot'],
    bars: [0.6, 0.45, 1],
    kit: [
      ['Stingers', 'Quick darts that stick; the fifth in one target bursts them all'],
      ['Storm', 'Lightning that leaps from enemy to enemy, seven times'],
      ['Dart', 'Three quick hops any way you steer, up and down included'],
      ['Live wake', 'Leaves a crackling trail that burns enemies and stops shots'],
    ],
    trait: 'hover',
    thrust: 7,
    surge: 7,
    coast: 6.5,
    ways: [1, 1, 1],
    glow: [0.75, 2.6, 0.5],
    cruise: 40,
    boost: 60,
    drain: 0.3,
    grip: 9,
    driftGrip: 6,
    hull: 100,
    cell: 1.2,
    gun: 'sting',
    fireGap: 0.105,
    overGap: 0.065,
    reach: 0.326,
    dmg: 0.7,
    bolt: [0.75, 0.8],
    bomb: 'storm',
    bombName: 'Storm',
    bombCool: 8,
    trick: 'dart',
    trickName: 'Dart',
    tricks: 3,
    trickCool: 1.15,
    drive: 'wake',
    driveName: 'Wake',
    rollSafe: 0.3,
    rollWindow: 0.45,
    parry: 7.5,
    tint: [1.7, 3.6, 0.9],
  },
};

/** Medal rules, best first: finish at or under `time` seconds with at least `flow` peak multiplier. */
export const MEDALS: readonly MedalRule[] = [
  { id: 'S_RANK', name: 'S-Rank', time: 180, flow: 8 },
  { id: 'GOLD', name: 'Gold', time: 260, flow: 7 },
  { id: 'SILVER', name: 'Silver', time: 380, flow: 5 },
  { id: 'BRONZE', name: 'Bronze', time: Infinity, flow: 1 },
];

/** Both moods. Sky colours are linear RGB and get baked into the shaders; light colours are sRGB hex. */
export const PALETTE: { golden: Mood; eclipse: Mood } = {
  golden: {
    horizonFar: [0.5, 0.36, 0.52],
    horizonSun: [1.02, 0.5, 0.21],
    midFar: [0.21, 0.24, 0.46],
    midSun: [0.6, 0.33, 0.33],
    zenith: [0.055, 0.115, 0.3],
    sun: 0xffc48a,
    sunPower: 4.1,
    sky: 0x8fa8ff,
    ground: 0xb07a6a,
    bounce: 1.15,
    rim: 0x86b4ff,
    rimPower: 1.5,
    fog: 0.0016,
    reflect: 0.55,
    rune: [0.55, 2.1, 1.85],
  },
  eclipse: {
    horizonFar: [0.06, 0.042, 0.155],
    horizonSun: [0.36, 0.06, 0.135],
    midFar: [0.035, 0.032, 0.125],
    midSun: [0.15, 0.04, 0.17],
    zenith: [0.007, 0.01, 0.048],
    sun: 0xc79bff,
    sunPower: 2.1,
    sky: 0x6a5ce0,
    ground: 0x7a2747,
    bounce: 1.35,
    rim: 0x5fd8ff,
    rimPower: 1.7,
    fog: 0.0021,
    reflect: 1.8,
    rune: [2.7, 0.42, 1.25],
  },
};

/** 84.3 -> '1:24.3' */
export const fmtTime = (t: number) =>
  t >= 60 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` : t.toFixed(1) + ' s';

/* ---------- shared math ---------- */
export const TAU = Math.PI * 2;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Plain square root: Math.hypot guards against overflow this game can't reach, and allocates on every call. */
export const len = (x: number, y: number, z = 0) => Math.sqrt(x * x + y * y + z * z);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** Exponential approach that behaves the same at any frame rate. */
export const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
/** Exact critically damped spring. `s` is {x, v}; it never overshoots and never depends on frame rate. */
export const spring = (s: SpringState, target: number, w: number, dt: number) => {
  const d = s.x - target,
    t = (s.v + w * d) * dt,
    e = Math.exp(-w * dt);
  s.v = (s.v - w * t) * e;
  s.x = target + (d + t) * e;
  return s.x;
};
export const wrapAngle = (a: number) => {
  a = (a + Math.PI) % TAU;
  return (a < 0 ? a + TAU : a) - Math.PI;
};
export const rand = (a = 1, b?: number) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
export const seeded =
  (seed: number): Random =>
  () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
export const hash2 = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
export const noise2 = (x: number, y: number) => {
  const ix = Math.floor(x),
    iy = Math.floor(y),
    fx = x - ix,
    fy = y - iy,
    u = fx * fx * (3 - 2 * fx),
    v = fy * fy * (3 - 2 * fy);
  return lerp(lerp(hash2(ix, iy), hash2(ix + 1, iy), u), lerp(hash2(ix, iy + 1), hash2(ix + 1, iy + 1), u), v);
};
export const fbm = (x: number, y: number) =>
  noise2(x, y) * 0.57 + noise2(x * 2.1 + 7, y * 2.1 + 3) * 0.29 + noise2(x * 4.3 + 1, y * 4.3 + 9) * 0.14;
