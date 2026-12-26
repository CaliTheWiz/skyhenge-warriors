/* SKYHENGE WARRIORS / warden.ts
   The Aether Warden: a gyroscope of obsidian rune plates round a burning core. The fight crosses the whole map.
   anchors  it hangs over the altar, tied to four pylons in four corners of the world
   sky      cut loose, it flies the rim of the sky islands with its core open
   deep     it falls through the clouds into the canyon and feeds from three pylons there
   last     it climbs back over the altar and throws its rings wide */
import * as THREE from 'three';
import { CFG, TAU, clamp, damp, len, lerp, rand, seeded, smooth, wrapAngle } from './config';
import { TIME, beamMaterial, beamPathMaterial, surfaceMaterial } from './textures';
import { EnergyShield } from './entities';
import { GeoBatch, M, PropBatch, box, spinQuat } from './world';
import type { Prop, VFXPool, WorldBuilder } from './world';
import type { AudioEngine } from './audio';
import type { PlayerSkiff, SentinelSquad } from './entities';
import type { GameManager } from './main';
import type { Cue, RigidBit, WardenBeam, WardenCore, WardenNode, WardenPhase } from './types';

const _v1 = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3(),
  _m1 = new THREE.Matrix4(),
  _c1 = new THREE.Color();
type Spot = readonly [x: number, y: number, z: number];
/** Over the main island: where it rises, and where it makes its last stand. */
const ALTAR: Spot = [0, 72, -17];
/** West, north, east, and one down in the canyon. Each has a clear line to the altar, so its tether shows the way. */
const ANCHORS: readonly Spot[] = [
  [-177, 69, 29],
  [20, 102, -228],
  [176, 67, 12],
  [101, -79, 59],
];
/** The lap it flies round the outside of the sky islands. */
const CIRCUIT = { r: 240, y: 170, z: -60 };
/** The stretch of river it falls to, open to the sky. */
const PIT: Spot = [-225, -86, -168];
/** Core health, 0 to 1, at which the sky chase and the canyon fight end. */
const SKY_ENDS = 0.74,
  DEEP_ENDS = 0.48;
const FAN = [0, -0.9, 0.9, -0.35, 0.35]; // sideways spread of each orb in a volley
/** A column of light. */
interface Lance {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  readonly from: THREE.Vector3;
  readonly to: THREE.Vector3;
  t: number;
  state: 'idle' | 'warn' | 'fire' | 'fade';
}

export class AetherWarden {
  scene: THREE.Scene;
  world: WorldBuilder;
  fx: VFXPool;
  audio: AudioEngine;
  orbs: SentinelSquad;
  home: THREE.Vector3;
  size: number;
  phase: WardenPhase;
  aimV: THREE.Vector3;
  muzzle: THREE.Vector3;
  obs: THREE.MeshStandardMaterial;
  obsProp: THREE.MeshStandardMaterial;
  runeM: THREE.MeshBasicMaterial;
  root: THREE.Group;
  plates: { ring: THREE.Group; m: THREE.Matrix4; s: THREE.Vector3 }[];
  rings: { a: number[]; k: number; R: number; n: number; w: number; d: number; tilt: number[]; v: number[]; g: THREE.Group }[];
  crown: THREE.Group;
  heartM: THREE.MeshBasicMaterial;
  heart: THREE.Mesh;
  shell: { m: Prop; d: THREE.Vector3 }[];
  shield: EnergyShield;
  nodes: WardenNode[];
  core: WardenCore;
  targets: (WardenNode | WardenCore)[];
  beams: WardenBeam[];
  wreck: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
  bits: (RigidBit & { on: boolean; k: number })[];
  t = 0;
  stagger = 0;
  open = 0;
  fury = 0;
  /** Rings thrown wide for the last stand, 0 to 1, and the crown folded away for travel. */
  spread = 0;
  crownK = 1;
  volley = 0;
  shotN = 0;
  shotT = 0;
  beamCd = 0;
  booms = 0;
  cue!: Cue | null;
  charge = 0;
  readonly lances: Lance[];
  private lanceT = 0;
  /** Bearing on the sky circuit, and what is left of a flight between places. */
  private lap = 0;
  private route: THREE.Vector3[] = [];
  private readonly drift = new THREE.Vector3();
  private below = false;

  constructor(
    scene: THREE.Scene,
    world: WorldBuilder,
    fx: VFXPool,
    audio: AudioEngine,
    orbs: SentinelSquad,
    bigShields: PropBatch,
    smallShields: PropBatch,
  ) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.audio = audio;
    this.orbs = orbs;
    this.home = new THREE.Vector3(...ALTAR);
    this.size = 2.1;
    this.phase = 'off';
    this.aimV = new THREE.Vector3();
    this.muzzle = new THREE.Vector3();
    const rng = seeded(4242);
    this.obs = surfaceMaterial('obsidian', { vertexColors: true, metalness: 0.5, envMapIntensity: 1.7 });
    this.obsProp = surfaceMaterial('obsidian', { vertexColors: true, metalness: 0.5, envMapIntensity: 1.7 }); // same look for instanced parts, so neither kind forces shader re-checks
    this.runeM = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const runeProp = new THREE.MeshBasicMaterial();
    runeProp.color = this.runeM.color; // one colour drives both
    this.root = new THREE.Group();
    this.root.position.copy(this.home);
    this.root.scale.setScalar(this.size);
    scene.add(this.root);
    this.plates = [];
    const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, shadow = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = shadow;
      parent.add(m);
      return m;
    };
    // three counter-rotating gyro rings of obsidian plates, each carrying glowing rune slabs
    this.rings = [
      { R: 14, n: 24, w: 2.5, d: 3.6, tilt: [0.25, 0], v: [0.05, 0.22, 0.34] },
      { R: 10.3, n: 18, w: 2.0, d: 2.9, tilt: [1.25, 0.4], v: [-0.13, -0.17, -0.52] },
      { R: 7.1, n: 13, w: 1.5, d: 2.2, tilt: [0.7, 1.3], v: [0.24, 0.19, 0.82] },
    ].map((R, k) => {
      const g = new THREE.Group(),
        b = new GeoBatch(rng, 0.14),
        u = new GeoBatch(rng, 0.14);
      this.root.add(g);
      for (let i = 0; i < R.n; i++) {
        const a = ((i + 0.5) / R.n) * TAU,
          big = i % 3 === 0,
          len = ((TAU * R.R) / R.n) * 0.9,
          w = R.w * (big ? 1.35 : 0.85),
          d = R.d * (big ? 1.2 : 0.9),
          m = M(Math.cos(a) * R.R, Math.sin(a) * R.R, 0, 0, 0, a - Math.PI / 2);
        b.add(new THREE.BoxGeometry(len, w, d), m, big ? 0x4a3a72 : 0x2c2148, { rough: 0.22, jitter: 0.22 });
        if (big) b.add(new THREE.ConeGeometry(0.62, 2.4, 4), m.clone().multiply(M(0, w / 2 + 1, 0)), 0x584684, { jitter: 0.2 });
        this.plates.push({ ring: g, m, s: new THREE.Vector3(len, w, d) });
        for (const z of [-1, 1]) {
          const f = m.clone().multiply(M(0, 0, z * (d / 2 + 0.06)));
          u.add(box(len * 0.55, 0.16, 0.08), f, 0xffffff, { jitter: 0.2 });
          if (big) {
            u.add(box(0.18, w * 0.7, 0.08), f, 0xffffff);
            u.add(box(0.18, w * 0.4, 0.08), f.clone().multiply(M(len * 0.28, 0, 0)), 0xffffff);
            u.add(box(0.18, w * 0.4, 0.08), f.clone().multiply(M(-len * 0.28, 0, 0)), 0xffffff);
          }
        }
      }
      mesh(b.build(), this.obs, g);
      mesh(u.build(), this.runeM, g, false);
      return { g, ...R, a: [R.tilt[0], R.tilt[1], 0], k };
    });
    // crown: a slow halo of hanging spires that makes the silhouette tower
    this.crown = new THREE.Group();
    this.root.add(this.crown);
    {
      const b = new GeoBatch(rng, 0.14),
        u = new GeoBatch(rng, 0.14);
      for (let i = 0; i < 9; i++) {
        const a = (i / 9) * TAU,
          big = i % 3 === 0,
          R = big ? 5.5 : 9.5,
          h = big ? 13 : 7,
          y = big ? 24 : 19.5;
        b.add(
          new THREE.OctahedronGeometry(1, 0),
          M(Math.cos(a) * R, y, Math.sin(a) * R, 0.1, -a, 0, big ? 1.35 : 0.85, h / 2, big ? 1.35 : 0.85),
          big ? 0x4a3a72 : 0x2c2148,
          { rough: 0.1, jitter: 0.25 },
        );
        u.add(
          box(0.2, h * 0.4, 0.2),
          M(Math.cos(a) * (R + (big ? 1 : 0.62)), y, Math.sin(a) * (R + (big ? 1 : 0.62)), 0, -a),
          0xffffff,
        );
      }
      b.add(new THREE.OctahedronGeometry(1, 0), M(0, 27, 0, 0, 0.4, 0, 2.1, 11, 2.1), 0x4a3a72, { rough: 0.2, jitter: 0.25 });
      mesh(b.build(), this.obs, this.crown);
      mesh(u.build(), this.runeM, this.crown, false);
    }
    // core: burning heart inside eight shell plates that swing open in phase 2
    this.heartM = new THREE.MeshBasicMaterial();
    this.heart = mesh(new THREE.IcosahedronGeometry(2.5, 1), this.heartM, this.root, false);
    this.shell = [];
    const sg = new GeoBatch(rng, 0.14);
    {
      const o = [new THREE.Vector3(3.9, 0, 0), new THREE.Vector3(0, 3.9, 0), new THREE.Vector3(0, 0, 3.9)],
        c = new THREE.Vector3(1, 1, 1).multiplyScalar(0.95),
        tip = new THREE.Vector3(1, 1, 1).multiplyScalar(2.15),
        col = new THREE.Color(0x30244e),
        hi = new THREE.Color(0x57448a);
      const q = o.map(v => v.clone().lerp(c, 0.1)),
        T = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, k: THREE.Color) => sg.tri(a, b, d, k);
      T(q[0], q[1], tip, col);
      T(q[1], q[2], tip, hi);
      T(q[2], q[0], tip, col);
      T(q[1], q[0], c, hi);
      T(q[2], q[1], c, col);
      T(q[0], q[2], c, hi);
    }
    const plate = sg.build(),
      shellM = surfaceMaterial('obsidian', { vertexColors: true, metalness: 0.5, envMapIntensity: 1.7, side: THREE.DoubleSide });
    const plates = new PropBatch(scene, plate, shellM, 8, { shadow: true });
    for (let i = 0; i < 8; i++) {
      const d = new THREE.Vector3(i & 1 ? -1 : 1, i & 2 ? -1 : 1, i & 4 ? -1 : 1),
        m = plates.add(this.root);
      m.scale.copy(d);
      this.shell.push({ m, d: d.clone().normalize() });
    }
    this.shield = new EnergyShield(bigShields, [0.85, 0.16, 0.5], 12.4);
    this.shield.hide();
    // targets the player can lock: four pylons, then the core
    const pg = new GeoBatch(rng, 0.14),
      pu = new GeoBatch(rng, 0.14);
    pg.add(new THREE.OctahedronGeometry(1, 0), M(0, 0, 0, 0, 0, 0, 1.1, 2.9, 1.1), 0x2c2148, { jitter: 0.25 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      pg.add(
        new THREE.OctahedronGeometry(1, 0),
        M(Math.cos(a) * 1.75, -0.2, Math.sin(a) * 1.75, 0, -a, 0.25, 0.3, 1.7, 0.5),
        0x4a3a72,
        { jitter: 0.2 },
      );
    }
    pu.add(new THREE.TorusGeometry(1.5, 0.1, 5, 20), M(0, 0, 0, Math.PI / 2), 0xffffff);
    pu.add(new THREE.OctahedronGeometry(0.75, 0), M(0, 0, 0, 0, 0.78), 0xffffff);
    const pG = pg.build(),
      pU = pu.build();
    const cg = new GeoBatch(rng, 0.14);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * TAU,
        up = i % 2 ? 1 : -1;
      cg.add(
        new THREE.OctahedronGeometry(1, 0),
        M(Math.cos(a) * 1.55, up * 1.5, Math.sin(a) * 1.55, up * 0.5, -a, 0.5, 0.42, 1.5, 0.6),
        i % 2 ? 0x2c2148 : 0x4a3a72,
        { rough: 0.16, jitter: 0.25 },
      );
    }
    const pC = cg.build(),
      hG = new THREE.OctahedronGeometry(0.95, 0),
      hM = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.8, 1.5) }); // cracked pylons splay apart around a bare, spinning core
    const beamG = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
    beamG.rotateX(Math.PI / 2);
    beamG.translate(0, 0, 0.5);
    const beamM = beamMaterial;
    const wholes = new PropBatch(scene, pG, this.obsProp, 4, { shadow: true }),
      splits = new PropBatch(scene, pC, this.obsProp, 4, { shadow: true }),
      hearts = new PropBatch(scene, hG, hM, 4),
      runes = new PropBatch(scene, pU, runeProp, 4);
    this.nodes = Array.from({ length: 4 }, (_, i): WardenNode => {
      const g = new THREE.Object3D(),
        whole = wholes.add(g),
        split = splits.add(g),
        heart = hearts.add(g);
      runes.add(g);
      const tm = beamM(),
        tether = new THREE.Mesh(beamG, tm);
      tether.frustumCulled = false;
      tether.renderOrder = 2;
      scene.add(tether);
      tm.uniforms.uHot.value = 0.55;
      return {
        kind: 'node',
        up: false,
        i,
        g,
        whole,
        split,
        heart,
        cracked: false,
        hold: 0,
        tether,
        tm,
        pos: new THREE.Vector3(),
        alive: false,
        sh: 0,
        hit: 0,
        r2: [34, 21],
        from: new THREE.Vector3(),
        cool: 0,
        shield: new EnergyShield(smallShields, [1.1, 0.2, 0.6], 6),
      };
    });
    this.core = { kind: 'core', pos: this.home, alive: false, hp: 0, sh: 0, hit: 0, r2: [120, 120], rad: 10.8 };
    this.targets = [...this.nodes, this.core];
    // sweeping beams: a scorch path is painted on the ground first, then the cylinder follows it
    const seg = 44;
    this.beams = Array.from({ length: 2 }, (): WardenBeam => {
      const bm = beamM(),
        beam = new THREE.Mesh(beamG, bm);
      beam.frustumCulled = false;
      beam.renderOrder = 2;
      scene.add(beam);
      const g = new THREE.BufferGeometry(),
        uv = [],
        id = [];
      for (let i = 0; i <= seg; i++) {
        uv.push(i / seg, 0, i / seg, 1);
        if (i < seg) id.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
      }
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array((seg + 1) * 6), 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.setIndex(id);
      const pm = beamPathMaterial();
      const path = new THREE.Mesh(g, pm);
      path.frustumCulled = false;
      path.renderOrder = 1;
      scene.add(path);
      return {
        beam,
        bm,
        path,
        pm,
        seg,
        state: 'idle',
        t: 0,
        a0: 0,
        a1: 0,
        R: 40,
        y: 0,
        tip: new THREE.Vector3(),
        way: 1,
        tickT: 0,
      };
    });
    // lances: columns of light that fall on marked spots, or burst up out of the lava
    this.lances = Array.from({ length: 5 }, (): Lance => {
      const mat = beamM(),
        mesh = new THREE.Mesh(beamG, mat);
      mesh.frustumCulled = false;
      mesh.renderOrder = 2;
      mesh.visible = false;
      scene.add(mesh);
      return { mesh, mat, from: new THREE.Vector3(), to: new THREE.Vector3(), t: 0, state: 'idle' };
    });
    // the finale: every ring plate becomes a tumbling body from this pre-allocated pool
    const db = new GeoBatch(rng, 0.14);
    db.add(new THREE.BoxGeometry(1, 1, 1, 2, 1, 2), null, 0xffffff, { rough: 0.16, jitter: 0.2 });
    this.wreck = new THREE.InstancedMesh(
      db.build(),
      surfaceMaterial('obsidian', { vertexColors: true, metalness: 0.5, envMapIntensity: 1.7 }),
      this.plates.length,
    );
    this.wreck.castShadow = true;
    this.wreck.frustumCulled = false;
    this.wreck.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < this.plates.length; i++) this.wreck.setColorAt(i, _c1.setHex(i % 3 ? 0x2c2148 : 0x4a3a72));
    scene.add(this.wreck);
    this.bits = this.plates.map(() => ({
      p: new THREE.Vector3(),
      q: new THREE.Quaternion(),
      v: new THREE.Vector3(),
      w: new THREE.Vector3(),
      on: false,
      k: 1,
    }));
    this.reset();
  }
  get active() {
    return this.phase !== 'off' && this.phase !== 'dying';
  }
  /** On its way from one place to another, and out of reach. */
  get moving() {
    return this.phase === 'climb' || this.phase === 'dive' || this.phase === 'rise';
  }
  get nodesLeft() {
    let n = 0;
    for (const c of this.nodes) if (c.up) n++;
    return n;
  }
  /** 0..1 for the HUD bar. */
  get health() {
    return clamp(this.core.hp / CFG.coreHP, 0, 1);
  }
  private hush() {
    if (this.cue) this.cue.stop();
    this.cue = null;
  }
  reset() {
    this.phase = 'off';
    this.home.set(...ALTAR);
    this.drift.set(0, 0, 0);
    this.route = [];
    this.below = false;
    this.world.tear = 0;
    this.crownK = 1;
    this.t = this.stagger = this.open = this.fury = this.spread = this.volley = 0;
    this.shotN = this.shotT = this.beamCd = this.booms = this.lanceT = 0;
    this.hush();
    this.root.visible = false;
    this.shield.hide();
    this.core.alive = false;
    this.core.hp = CFG.coreHP;
    this.core.hit = 0;
    for (const n of this.nodes) {
      n.alive = n.up = false;
      n.g.visible = n.tether.visible = false;
      n.shield.hide();
    }
    for (const b of this.beams) {
      b.state = 'idle';
      b.beam.visible = b.path.visible = false;
    }
    for (const l of this.lances) {
      l.state = 'idle';
      l.mesh.visible = false;
    }
    for (const b of this.bits) b.on = false;
    this.wreck.instanceMatrix.array.fill(0);
    this.wreck.instanceMatrix.needsUpdate = true;
    this.wreck.visible = false;
    for (const r of this.rings) ((r.a[0] = r.tilt[0]), (r.a[1] = r.tilt[1]), (r.a[2] = 0));
  }
  summon() {
    this.reset();
    this.phase = 'arrive';
    this.root.visible = true;
    this.raise(4, CFG.nodeShield);
    this.audio.roar(true);
  }
  /** Brings up its pylons around it. */
  private raise(count: number, shield: number) {
    for (const n of this.nodes) {
      if (n.i >= count) continue;
      n.up = true;
      n.sh = shield;
      n.hit = n.hold = 0;
      n.cool = 1.5 + n.i * 0.7;
      n.cracked = false;
      n.whole.visible = true;
      n.split.visible = n.heart.visible = false;
      n.g.visible = true;
    }
  }
  crackNode(n: WardenNode) {
    n.cracked = true;
    n.whole.visible = false;
    n.split.visible = n.heart.visible = true;
  }
  /** Returns true when that was the last one. */
  loseNode(n: WardenNode) {
    n.alive = n.up = false;
    n.g.visible = n.tether.visible = false;
    n.shield.hide();
    this.shield.hit(n.pos.x, n.pos.y, n.pos.z);
    this.fx.blast(n.pos.x, n.pos.y, n.pos.z, 0, 0);
    if (this.nodesLeft) return false;
    const h = this.home;
    this.shield.drop();
    this.fx.shock(h.x, h.y, h.z, 60, 0.9, 1.1, 0.4, 0.6, false);
    this.audio.shieldBreak();
    this.audio.roar(true);
    return true;
  }
  /** Moves the fight on. */
  private go(phase: WardenPhase, game: GameManager) {
    this.phase = phase;
    this.t = 0;
    this.stagger = 0;
    this.shotN = 0;
    this.volley = 2;
    this.lanceT = 2.4;
    this.beamCd = 1.6;
    this.hush();
    for (const b of this.beams) this.douse(b);
    this.core.alive = phase === 'sky' || phase === 'last';
    game.wardenTurn(phase);
  }
  /** Damage to the core. Each phase ends at its own mark, so none can be skipped. Returns true when it dies. */
  harm(dmg: number) {
    const c = this.core,
      floor = this.phase === 'sky' ? SKY_ENDS : this.phase === 'deep' ? DEEP_ENDS : 0;
    c.hp = Math.max(floor * CFG.coreHP, c.hp - dmg * (this.stagger > 0 ? 2 : 1));
    c.hit = Math.max(c.hit, clamp(dmg * 0.25, 0.25, 1));
    return c.hp <= 0;
  }
  /** A returned orb landed: the rings stall and the core lies open to double damage. */
  stun() {
    const fresh = this.stagger <= 0;
    this.stagger = CFG.stagger;
    this.shotN = 0;
    this.volley = CFG.stagger + 0.9;
    this.hush();
    return fresh;
  }
  die() {
    this.phase = 'dying';
    this.t = 0;
    this.booms = 0;
    this.core.alive = false;
    this.hush();
    for (const l of this.lances) l.mesh.visible = false;
    for (const b of this.beams) {
      b.state = 'idle';
      b.beam.visible = b.path.visible = false;
    }
    this.root.updateMatrixWorld(true);
    this.wreck.visible = true;
    const h = this.home;
    this.plates.forEach((pl, i) => {
      const b = this.bits[i];
      _m1.multiplyMatrices(pl.ring.matrixWorld, pl.m).decompose(b.p, b.q, _v3);
      b.k = _v3.x;
      _v1.copy(b.p).sub(h);
      const L = _v1.length() || 1;
      _v1.multiplyScalar(1 / L);
      b.v.copy(_v1).multiplyScalar(rand(18, 52));
      b.v.y += rand(4, 18);
      b.w.set(rand(-5, 5), rand(-5, 5), rand(-5, 5));
      b.on = true;
    });
    this.root.visible = false;
    for (let i = 0; i < 90; i++) {
      const a = rand(TAU),
        u = rand(-1, 1),
        q = Math.sqrt(1 - u * u),
        v = rand(14, 56);
      this.fx.shard(
        h.x + Math.cos(a) * q * 4,
        h.y + u * 4,
        h.z + Math.sin(a) * q * 4,
        Math.cos(a) * q * v,
        u * v + 9,
        Math.sin(a) * q * v,
        rand(2, 3.4),
        rand(0.7, 2.3),
        i % 3 ? 0.2 : 1.6,
        i % 3 ? 0.12 : 0.2,
        i % 3 ? 0.34 : 0.7,
      );
    }
    for (let i = 0; i < 260; i++) {
      const a = rand(TAU),
        u = rand(-1, 1),
        q = Math.sqrt(1 - u * u),
        v = rand(20, 95),
        g = Math.random() < 0.5;
      this.fx.spark(
        h.x,
        h.y,
        h.z,
        Math.cos(a) * q * v,
        u * v,
        Math.sin(a) * q * v,
        rand(0.8, 2),
        rand(0.12, 0.34),
        g ? 3 : 2.6,
        g ? 1.7 : 0.5,
        g ? 0.7 : 1.4,
        9,
        1.1,
      );
    }
    this.fx.shock(h.x, h.y, h.z, 75, 1.3, 1.2, 0.62, 0.8, false);
    this.fx.shock(h.x, h.y, h.z, 100, 1.9, 1.1, 0.7, 0.42);
    this.fx.flash(h.x, h.y, h.z, 30, 0.1, 1.6, 1.1, 1.2);
    this.fx.light(h.x, h.y, h.z, 0xffb0d0, 900, 0.5);
  }

  update(dt: number, skiff: PlayerSkiff, game: GameManager, live: boolean) {
    if (this.phase === 'off') return;
    this.t += dt;
    const h = this.home,
      T = TIME.value;
    this.shield.update(dt);
    this.core.hit = damp(this.core.hit, 0, 9, dt);
    this.stagger = Math.max(0, this.stagger - dt);
    if (this.phase === 'dying') {
      this.debris(dt);
      if (this.booms < 14 && this.t > this.booms * 0.085) {
        this.booms++;
        const a = rand(TAU),
          u = rand(-1, 1),
          R = rand(4, 15);
        this.fx.blast(h.x + Math.cos(a) * R, h.y + u * 10, h.z + Math.sin(a) * R, 0, 0, true);
      }
      return;
    }
    // arrival: rings spiral in from above over the same three seconds as the eclipse
    const inn = this.phase === 'arrive' ? clamp(this.t / 3.2, 0, 1) : 1;
    if (this.phase === 'arrive' && this.t >= 3.3) {
      this.shield.raise();
      for (const n of this.nodes) n.from.copy(n.pos);
      this.go('anchors', game);
    }
    this.travel(dt, skiff, game);
    const over = this.core.alive || this.moving,
      last = this.phase === 'last',
      want = this.stagger > 0 ? 0.08 : last ? 2.2 : over ? 3 : 1;
    this.spread = damp(this.spread, last ? 1 : 0, 1.4, dt);
    this.crownK = damp(this.crownK, last || this.phase === 'arrive' || this.phase === 'anchors' ? 1 : 0, 2.4, dt);
    this.fury = damp(this.fury, want, this.stagger > 0 ? 7 : 2.2, dt);
    this.open = damp(this.open, over ? (this.stagger > 0 ? 1.7 : 1) : 0, 5, dt);
    for (const r of this.rings) {
      for (let i = 0; i < 3; i++) r.a[i] += r.v[i] * this.fury * dt;
      r.g.rotation.set(r.a[0], r.a[1], r.a[2]);
      const q = smooth(r.k * 0.16, 0.62 + r.k * 0.16, inn);
      r.g.scale.setScalar(Math.max(0.001, q) * (1 + (1 - q) * 1.4) * (1 + this.spread * [1.15, 0.85, 0.5][r.k])); // for the last stand they swing out wide enough to fly through
      r.g.position.y = (1 - q) * 55;
    }
    this.crown.rotation.y += dt * 0.22 * this.fury;
    this.crown.position.y = (1 - smooth(0.3, 1, inn)) * 60 + Math.sin(T * 0.7) * 0.5 - (1 - this.crownK) * 5;
    this.crown.scale.setScalar(lerp(0.5, 1, this.crownK));
    this.root.position.set(
      h.x + (this.stagger > 0 ? Math.sin(T * 41) * 0.22 * this.stagger : 0),
      h.y - (1 - smooth(0, 1, inn)) * 130,
      h.z,
    ); // climbs out of the shaft
    const beat = 0.5 + 0.5 * Math.sin(T * (over ? 9 : 3)),
      ch = this.charge,
      k = (over ? 1.6 : 0.9) + beat * 0.5 + ch * 2.6 + this.core.hit * 2.4 + (this.stagger > 0 ? 1.8 : 0);
    this.heartM.color.setRGB((over ? 2.0 : 1.4) * k, (this.stagger > 0 ? 1.0 : over ? 0.52 : 0.16) * k, (over ? 0.22 : 0.55) * k);
    this.heart.scale.setScalar(smooth(0.35, 0.95, inn) * (0.9 + beat * 0.06 + ch * 0.3 + this.open * 0.12) + 0.001);
    this.heart.rotation.y += dt * 1.4 * this.fury;
    const ru = 1.0 + Math.sin(T * 2.2) * 0.25 + this.core.hit;
    over
      ? this.runeM.color.setRGB(3.0 * ru, (this.stagger > 0 ? 1.7 : 0.75) * ru, 0.3 * ru)
      : this.runeM.color.setRGB(2.3 * ru, 0.28 * ru, 0.95 * ru);
    for (const p of this.shell) {
      p.m.position.copy(p.d).multiplyScalar(0.15 + this.open * 2.4 + this.core.hit * 0.4);
      p.m.scale.set(Math.sign(p.d.x), Math.sign(p.d.y), Math.sign(p.d.z)).multiplyScalar(smooth(0.35, 0.95, inn) + 0.001);
    }
    this.shield.mesh.position.copy(h);
    this.shield.power = 0.8;
    // pylons: anchored far across the map at first, then close about it in the canyon
    const far = this.phase === 'anchors' || this.phase === 'arrive';
    for (const n of this.nodes) {
      n.shield.update(dt);
      if (!n.up) continue;
      const a = T * 0.34 + (n.i * TAU) / (far ? 4 : 3);
      if (this.phase === 'anchors') {
        const k = smooth(0, 1, clamp((this.t - n.i * 0.25) / 2.4, 0, 1)),
          [x, y, z] = ANCHORS[n.i];
        n.pos.set(
          lerp(n.from.x, x, k),
          lerp(n.from.y, y, k) + Math.sin(k * Math.PI) * 26 + Math.sin(T * 1.1 + n.i * 1.7) * 1.6 * k,
          lerp(n.from.z, z, k),
        );
        if (k >= 1 && !n.alive) {
          n.alive = true;
          n.shield.raise();
          this.fx.shock(n.pos.x, n.pos.y, n.pos.z, 34, 0.8, 1.6, 0.4, 0.9, false);
          this.audio.boom(n.pos.x, n.pos.z);
        }
        if (n.alive && live) this.snipe(n, dt, skiff);
      } else {
        n.pos.set(
          h.x + Math.cos(a) * 34,
          h.y + 4 + Math.sin(T * 1.1 + n.i * 2.1) * 9 + (1 - smooth(0.4, 1, inn)) * 60,
          h.z + Math.sin(a) * 34,
        );
        if (this.phase === 'deep' && !n.alive) {
          n.alive = true;
          n.shield.raise();
        }
      }
      n.hit = damp(n.hit, 0, 10, dt);
      n.hold = Math.max(0, n.hold - dt);
      if (n.cracked) {
        n.heart.rotation.y += dt * 11;
        n.heart.rotation.x += dt * 4;
        n.heart.scale.setScalar(1 + Math.sin(T * 22) * 0.14);
      }
      n.g.position.copy(n.pos);
      n.g.rotation.y = T * 1.3;
      n.g.scale.setScalar(1.75 + n.hit * 0.2);
      n.shield.mesh.position.copy(n.pos);
      n.tether.visible = this.phase !== 'arrive';
      this.point(n.tether, n.tm, n.pos, h, (this.phase === 'anchors' ? 1 : 0.35) + n.hit * 0.6, 12);
      n.tm.uniforms.uA.value = 0.5 + n.hit;
    }
    // sweeping beams, wherever it stands still
    const planted = this.phase === 'anchors' || last || (this.phase === 'deep' && !this.core.alive);
    if (planted && live && this.stagger <= 0) {
      this.beamCd -= dt;
      const p = skiff.pos,
        same = p.y < CFG.seaY === h.y < CFG.seaY;
      if (this.beamCd <= 0 && same && this.t > 2) {
        const two = last ? this.core.hp < CFG.coreHP * 0.24 : this.nodesLeft <= 2;
        this.sweep(this.beams[0], skiff, 0);
        if (two) this.sweep(this.beams[1], skiff, 1);
        this.beamCd = CFG.beamWarn + CFG.beamFire + (last ? 3.4 : 2.2);
      }
    }
    for (const b of this.beams) this.burn(b, dt, skiff, game, live);
    // lances, once it is on the move
    if (live && !skiff.dead && this.stagger <= 0 && (this.phase === 'sky' || this.phase === 'deep' || last)) {
      this.lanceT -= dt;
      if (this.lanceT <= 0) {
        this.lanceT = this.phase === 'deep' ? 4.2 : 5;
        this.rain(skiff, this.phase === 'sky' ? 3 : last ? 4 : 5);
      }
    }
    for (const l of this.lances) this.fall(l, dt, skiff, game, live);
    // plasma volleys
    this.charge = 0;
    if (this.core.alive && live && !skiff.dead && this.stagger <= 0 && (this.shotN > 0 || h.distanceTo(skiff.pos) < 190)) {
      this.volley -= dt;
      if (this.volley <= 0.95 && this.shotN === 0 && !this.cue) {
        this.cue = this.audio.charge(0.2, 0, 0.95, true);
      }
      if (this.shotN === 0) this.charge = clamp(1 - this.volley / 0.95, 0, 1);
      if (this.charge > 0 && Math.random() < dt * 70) {
        const a = rand(TAU),
          u = rand(-1, 1);
        this.fx.spark(
          h.x + Math.cos(a) * 15,
          h.y + u * 8,
          h.z + Math.sin(a) * 15,
          -Math.cos(a) * 34,
          -u * 30,
          -Math.sin(a) * 34,
          0.26,
          0.14,
          4,
          1.3,
          0.4,
          0,
          0,
        );
      }
      if (this.volley <= 0) {
        this.shotT -= dt;
        if (this.shotT <= 0) {
          this.shoot(skiff);
          this.shotT = 0.21;
          if (++this.shotN >= (last ? 5 : 4)) {
            this.shotN = 0;
            this.shotT = 0;
            this.volley = last ? 3 : 2.5;
            this.cue = null;
          }
        }
      }
    }
  }
  /** First orb of a volley is dead-on; the rest fan around it so running wide is punished and rolling is rewarded. */
  shoot(skiff: PlayerSkiff) {
    const h = this.home,
      off = FAN[this.shotN],
      a = this.orbs.intercept(h, skiff, 0, this.aimV),
      dx = a.x - h.x,
      dz = a.z - h.z,
      L = len(dx, dz) || 1;
    this.muzzle.set(h.x + (dx / L) * 10, h.y, h.z + (dz / L) * 10);
    this.orbs.intercept(this.muzzle, skiff, 0, a);
    a.x += (-dz / L) * off * 9;
    a.z += (dx / L) * off * 9;
    this.orbs.launch(this.muzzle, a, this.core, undefined, 'disc');
    this.audio.toll();
    this.fx.flash(this.muzzle.x, this.muzzle.y, this.muzzle.z, 7, 0.14, 1.7, 0.9, 4.2);
  }
  /** An anchor defends itself, one slow shot at a time. */
  private snipe(n: WardenNode, dt: number, skiff: PlayerSkiff) {
    if (skiff.dead) return;
    n.cool -= dt;
    if (n.cool > 0) return;
    n.cool = 0.5;
    if (n.pos.distanceTo(skiff.pos) > 105 || !this.world.sight(n.pos, skiff.pos)) return;
    n.cool = 3.6;
    this.orbs.intercept(n.pos, skiff, 0, this.aimV);
    this.orbs.launch(n.pos, this.aimV, n, 11, 'shard').v.multiplyScalar(0.8);
    this.audio.splinter(n.pos.x, n.pos.z);
    this.fx.flash(n.pos.x, n.pos.y, n.pos.z, 9, 0.16, 3.5, 2.5, 0.6);
  }
  /** Circles the whole map, dives through the clouds to the canyon, and climbs back to the altar. */
  private travel(dt: number, skiff: PlayerSkiff, game: GameManager) {
    const h = this.home,
      v = this.drift;
    if (this.phase === 'anchors' && !this.nodesLeft) {
      this.go('climb', game);
      this.route = [new THREE.Vector3(0, CIRCUIT.y, ALTAR[2]), new THREE.Vector3(0, CIRCUIT.y, CIRCUIT.z + CIRCUIT.r)];
    } else if (this.phase === 'sky') {
      const done = this.core.hp <= SKY_ENDS * CFG.coreHP + 0.01,
        away = h.distanceTo(skiff.pos);
      if (done) {
        this.lap = Math.atan2(h.z - CIRCUIT.z, h.x);
        this.go('dive', game);
      } else {
        const pace = this.stagger > 0 ? 3 : away > 170 ? 12 : away > 110 ? 22 : 31; // waits for you if you fall behind
        this.lap -= (pace / CIRCUIT.r) * dt;
        _v1.set(
          Math.cos(this.lap) * CIRCUIT.r,
          CIRCUIT.y + Math.sin(this.t * 0.5) * 4,
          CIRCUIT.z + Math.sin(this.lap) * CIRCUIT.r,
        );
        h.lerp(_v1, 1 - Math.exp(-2.5 * dt));
      }
    } else if (this.phase === 'dive' && !this.route.length) {
      const end = Math.atan2(PIT[2] - CIRCUIT.z, PIT[0]),
        off = wrapAngle(end - this.lap);
      if (Math.abs(off) > 0.06) {
        this.lap += Math.sign(off) * Math.min(Math.abs(off), (Math.min(88, 20 + this.t * 40) / CIRCUIT.r) * dt);
        _v1.set(Math.cos(this.lap) * CIRCUIT.r, CIRCUIT.y, CIRCUIT.z + Math.sin(this.lap) * CIRCUIT.r);
        h.lerp(_v1, 1 - Math.exp(-4 * dt));
      } else this.route = [new THREE.Vector3(PIT[0], CIRCUIT.y, PIT[2]), new THREE.Vector3(...PIT)];
    } else if (this.phase === 'deep' && !this.nodesLeft && !this.core.alive) {
      this.core.alive = true;
      this.volley = 1.8;
      for (const b of this.beams) this.douse(b);
    } else if (this.phase === 'deep' && this.core.hp <= DEEP_ENDS * CFG.coreHP + 0.01) {
      this.go('rise', game);
      this.route = [new THREE.Vector3(PIT[0], ALTAR[1], PIT[2]), new THREE.Vector3(...ALTAR)];
    }
    if (!this.route.length) {
      v.set(0, 0, 0);
      return;
    }
    const to = this.route[0];
    _v1.copy(to).sub(h);
    const d = _v1.length(),
      final = this.route.length === 1;
    _v1.setLength(Math.min(78, final ? 5 + d * 1.7 : 78));
    v.lerp(_v1, 1 - Math.exp(-3 * dt));
    h.addScaledVector(v, dt);
    // tearing through the cloud layer
    const below = h.y < CFG.seaY;
    if (below !== this.below) {
      this.below = below;
      this.world.tear = 1;
      this.fx.shock(h.x, CFG.seaY + 2, h.z, 120, 2, 1.6, 0.6, 1.2);
      this.fx.shock(h.x, CFG.seaY + 2, h.z, 70, 1.3, 2.4, 0.8, 1.5);
      this.audio.boom(h.x, h.z);
      game.rig.shake(0.6);
    }
    if (d < (final ? 2.5 : 14)) {
      this.route.shift();
      if (this.route.length) return;
      if (this.phase === 'climb') {
        this.lap = Math.PI / 2;
        this.go('sky', game);
      } else if (this.phase === 'dive') {
        this.raise(3, CFG.nodeShield * 0.35);
        this.go('deep', game);
      } else this.go('last', game);
    }
  }
  /** Marks columns ahead of you and around you. They strike a second later. */
  private rain(skiff: PlayerSkiff, n: number) {
    const w = this.world,
      p = skiff.pos,
      side = rand(TAU);
    for (let i = 0; i < n; i++) {
      const l = this.lances[i],
        a = side + (i / Math.max(1, n - 1)) * TAU,
        R = i ? rand(17, 34) : 0,
        x = p.x + skiff.vel.x * 1.15 + Math.cos(a) * R,
        z = p.z + skiff.vel.z * 1.15 + Math.sin(a) * R,
        lo = Math.max(w.ground(x, z, p.y), CFG.lavaY);
      l.from.set(x, lo, z);
      l.to.set(x, Math.min(w.roof(x, z, p.y), Math.max(lo + 60, p.y + 130)), z);
      l.state = 'warn';
      l.t = 0;
      l.mesh.visible = true;
      this.fx.shock(x, lo + 1, z, 9, 1, 1.8, 0.4, 0.9);
    }
    this.audio.beamWarn(1.05);
  }
  private fall(l: Lance, dt: number, skiff: PlayerSkiff, game: GameManager, live: boolean) {
    if (l.state === 'idle') return;
    l.t += dt;
    const u = l.mat.uniforms;
    if (l.state === 'warn') {
      this.point(l.mesh, l.mat, l.from, l.to, 0.35 + 0.25 * Math.sin(l.t * 24));
      u.uHot.value = 0;
      u.uA.value = Math.min(1, l.t * 4);
      if (l.t < 1.1) return;
      l.state = 'fire';
      l.t = 0;
      if (l === this.lances[0]) {
        this.audio.beamFire(0.55);
        game.rig.shake(0.2);
      }
      for (let i = 0; i < 14; i++)
        this.fx.spark(
          l.from.x,
          l.from.y + 1,
          l.from.z,
          rand(-22, 22),
          rand(10, 50),
          rand(-22, 22),
          rand(0.4, 1),
          rand(0.12, 0.28),
          4,
          0.8,
          1.6,
          26,
          1,
        );
    } else if (l.state === 'fire') {
      this.point(l.mesh, l.mat, l.from, l.to, 4.6 * smooth(0, 0.08, l.t) + Math.sin(l.t * 60) * 0.2);
      u.uHot.value = 1;
      u.uA.value = clamp(skiff.pos.distanceTo(_v1.set(l.from.x, skiff.pos.y, l.from.z)) / 45, 0.22, 0.8); // softer up close, so it never blinds you
      const p = skiff.pos;
      if (live && !skiff.dead && p.y > l.from.y - 2 && p.y < l.to.y && len(p.x - l.from.x, p.z - l.from.z) < 5.6) game.beamHit();
      if (l.t > 0.55) {
        l.state = 'fade';
        l.t = 0;
      }
    } else {
      const k = clamp(l.t / 0.3, 0, 1);
      this.point(l.mesh, l.mat, l.from, l.to, 4.6 * (1 - k) + 0.05);
      u.uA.value = (1 - k) * 0.3;
      if (k >= 1) {
        l.state = 'idle';
        l.mesh.visible = false;
      }
    }
  }
  sweep(b: WardenBeam, skiff: PlayerSkiff, k: number) {
    const h = this.home,
      px = skiff.pos.x + skiff.vel.x * 0.75 - h.x,
      pz = skiff.pos.z + skiff.vel.z * 0.75 - h.z,
      mid = Math.atan2(pz, px),
      R = clamp(len(px, pz) + k * 14, 22, 270),
      half = Math.min(1.05, 46 / R),
      way = (k ? -1 : 1) * (Math.random() < 0.5 ? -1 : 1) * (b.way = k ? this.beams[0].way : 1);
    if (!k) b.way = way;
    b.state = 'warn';
    b.t = 0;
    b.R = R;
    b.y = clamp(skiff.pos.y + skiff.vel.y * 0.75, h.y < CFG.seaY ? CFG.lavaY + 4 : 0, h.y + 70) - 1.4; // a skiff in the air gets its path painted in the air
    b.a0 = mid - half * way;
    b.a1 = mid + half * way;
    b.pm.uniforms.uLen.value = 2 * half * R;
    const p = b.path.geometry.attributes.position.array,
      w = 3;
    for (let i = 0; i <= b.seg; i++) {
      const a = lerp(b.a0, b.a1, i / b.seg),
        c = Math.cos(a),
        s = Math.sin(a);
      for (let e = 0; e < 2; e++) {
        const r = R + (e * 2 - 1) * w,
          x = h.x + c * r,
          z = h.z + s * r,
          o = i * 6 + e * 3;
        p[o] = x;
        p[o + 1] = Math.max(this.world.ground(x, z, b.y + 6) + 0.45, b.y);
        p[o + 2] = z;
      }
    }
    b.path.geometry.attributes.position.needsUpdate = true;
    b.path.visible = b.beam.visible = true;
    if (!k) this.audio.beamWarn(CFG.beamWarn);
  }
  douse(b: WardenBeam) {
    if (b.state !== 'idle') {
      b.state = 'fade';
      b.t = 0;
    }
  }
  point(mesh: THREE.Mesh, mat: THREE.ShaderMaterial, from: THREE.Vector3, to: THREE.Vector3, w: number, trim = 0) {
    _v1.copy(to).sub(from);
    const L = Math.max(0.1, _v1.length() - trim);
    mesh.position.copy(from);
    mesh.quaternion.setFromUnitVectors(_v2.set(0, 0, 1), _v1.normalize());
    mesh.scale.set(w, w, L);
    mat.uniforms.uL.value = L;
  }
  /** Puts the beam's tip `k` of the way along its painted path. */
  seek(b: WardenBeam, k: number) {
    const h = this.home,
      a = lerp(b.a0, b.a1, k),
      x = h.x + Math.cos(a) * b.R,
      z = h.z + Math.sin(a) * b.R;
    b.tip.set(x, Math.max(this.world.ground(x, z, b.y + 6) + 0.3, b.y), z);
  }
  burn(b: WardenBeam, dt: number, skiff: PlayerSkiff, game: GameManager, live: boolean) {
    if (b.state === 'idle') return;
    b.t += dt;
    const h = this.home,
      u = b.pm.uniforms,
      m = b.bm.uniforms;
    if (b.state === 'warn') {
      const k = clamp(b.t / CFG.beamWarn, 0, 1);
      u.uWarn.value = smooth(0, 0.6, k);
      u.uHead.value = -1;
      u.uA.value = 0.8 + 0.5 * (Math.sin(b.t * (10 + k * 26)) * 0.5 + 0.5) * k;
      this.seek(b, k < 0.6 ? smooth(0, 0.6, k) : 0);
      this.point(b.beam, b.bm, h, b.tip, 0.16);
      m.uHot.value = 0;
      m.uA.value = 0.9;
      if (b.t >= CFG.beamWarn) {
        b.state = 'fire';
        b.t = 0;
        if (b === this.beams[0]) this.audio.beamFire(CFG.beamFire);
      }
    } else if (b.state === 'fire') {
      const k = clamp(b.t / CFG.beamFire, 0, 1);
      this.seek(b, k);
      u.uHead.value = k;
      u.uA.value = 1;
      this.point(b.beam, b.bm, h, b.tip, 1.5 + Math.sin(b.t * 55) * 0.12);
      m.uHot.value = 1;
      m.uA.value = 1;
      const p = b.tip;
      b.tickT += dt * 60;
      while (b.tickT > 1) {
        b.tickT--;
        this.fx.spark(
          p.x,
          p.y,
          p.z,
          rand(-20, 20),
          rand(6, 30),
          rand(-20, 20),
          rand(0.25, 0.7),
          rand(0.08, 0.2),
          4,
          rand(0.6, 2),
          0.8,
          26,
          1,
        );
        if (Math.random() < 0.16)
          this.fx.puff(
            p.x + rand(-2, 2),
            p.y + 0.6,
            p.z + rand(-2, 2),
            rand(-3, 3),
            rand(3, 8),
            rand(-3, 3),
            rand(0.5, 1),
            rand(0.8, 1.7),
            0.42,
            0.28,
            0.4,
          );
      }
      if (b === this.beams[0] && this.fx.lights[0].t > 0.06) this.fx.light(p.x, p.y + 3, p.z, 0xff4f86, 70, 0.3);
      if (live && !skiff.dead) {
        // closest approach of the hull to the beam segment
        _v1.copy(p).sub(h);
        const L2 = _v1.lengthSq();
        _v2.copy(skiff.pos).sub(h);
        const q = clamp(_v2.dot(_v1) / L2, 0, 1);
        _v3.copy(h).addScaledVector(_v1, q);
        if (_v3.distanceTo(skiff.pos) < 3.1) game.beamHit();
      }
      if (k >= 1) {
        b.state = 'fade';
        b.t = 0;
      }
    } else {
      const k = clamp(b.t / 0.5, 0, 1);
      u.uA.value = 1 - k;
      m.uA.value = (1 - k) * (1 - k);
      if (k >= 1) {
        b.state = 'idle';
        b.beam.visible = b.path.visible = false;
      }
    }
  }
  debris(dt: number) {
    const a = this.wreck.instanceMatrix.array;
    for (let i = 0; i < this.bits.length; i++) {
      const b = this.bits[i];
      if (!b.on) continue;
      b.v.y -= 20 * dt;
      b.p.addScaledVector(b.v, dt);
      spinQuat(b.q, b.w.x, b.w.y, b.w.z, dt);
      const g = this.world.ground(b.p.x, b.p.z, b.p.y + 1);
      if (b.p.y < g + 0.9 && b.p.y > g - 5) {
        b.p.y = g + 0.9;
        b.v.y = Math.abs(b.v.y) > 3 ? -b.v.y * 0.3 : 0;
        b.v.x *= 0.7;
        b.v.z *= 0.7;
        b.w.multiplyScalar(0.6);
      } else if (b.p.y < CFG.lavaY - 16) b.on = false;
      _m1.compose(b.p, b.q, _v3.copy(this.plates[i].s).multiplyScalar(b.k)).toArray(a, i * 16);
    }
    this.wreck.instanceMatrix.needsUpdate = true;
  }
}
