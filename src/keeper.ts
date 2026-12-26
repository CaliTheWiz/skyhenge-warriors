/* SKYHENGE WARRIORS / keeper.ts
   The Gatekeeper: a carved stone sky serpent, older than the islands, shackled in corrupted crystal and made to hold the
   clouds shut. It swims the canyon, dives under the lava and leaps out again. Break its four shackles, then the crystal
   on its brow, and it goes free: it tears the clouds open, circles the islands, and comes back for the last fight. */
import * as THREE from 'three';
import { CFG, TAU, clamp, damp, lerp, rand, seeded, smooth } from './config';
import { riverA, riverB } from './layout';
import { SURFACE, TIME, surfaceMaterial } from './textures';
import { Voxels, dressGeometry, glowOn } from './bake';
import { CARVED, patinaMaterial } from './patina';
import { GeoBatch, M, PropBatch, box } from './world';
import type { Prop, VFXPool, WorldBuilder } from './world';
import type { AudioEngine } from './audio';
import type { PlayerSkiff, SentinelSquad } from './entities';
import type { GameManager } from './main';
import type { BossPart } from './types';

const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  UP = new THREE.Vector3(0, 1, 0);
const SEGS = 26,
  GAP = 4.5,
  /** Which vertebrae wear a shackle, and which carry fins and how big. */
  SHACKLED = [3, 8, 13, 18],
  FINS: readonly (readonly [seg: number, size: number])[] = [
    [1, 1.35],
    [6, 0.95],
    [14, 0.75],
  ],
  /** The oval it swims in the canyon. Checked clear of rock and pillars for nine metres round. */
  LOOP = { x: -30, z: -70, a: 95, b: 80, y: -84 },
  STEP = 1.5,
  TRAIL = Math.ceil((SEGS * GAP + 14) / STEP) + 3;
/** Body thickness along its length: slim neck, deep chest, long tail. */
const girth = (i: number) => lerp(0.82, 1.18, smooth(0, 5, i)) * lerp(1, 0.24, smooth(8, SEGS, i));
/** Its way out: along the canyon to a shaft in the clouds, and straight up. */
const EXIT: readonly (readonly [number, number, number])[] = [
  [92, -82, -100],
  [92, -20, -100],
  [92, 150, -100],
];

type Mode = 'swim' | 'dive' | 'under' | 'leap' | 'exit' | 'roam';

export class Gatekeeper {
  readonly plates: BossPart[];
  readonly heart: BossPart;
  readonly targets: BossPart[];
  /** Head position; the body follows exactly where it has been. */
  readonly pos = new THREE.Vector3();
  readonly dir = new THREE.Vector3(0, 0, 1);
  private readonly world: WorldBuilder;
  private readonly fx: VFXPool;
  private readonly audio: AudioEngine;
  private readonly squad: SentinelSquad;
  private readonly head: Prop;
  private readonly brow: Prop;
  private readonly eyes: Prop;
  private readonly segs: Prop[];
  private readonly runes: Prop[];
  private readonly collars: Prop[];
  private readonly spikes: Prop[];
  private readonly sails: { p: Prop; side: number; seg: number; size: number }[] = [];
  private readonly pools: THREE.Vector3[] = [];
  private readonly trail = new Float32Array(TRAIL * 3);
  private readonly goal = new THREE.Vector3();
  private readonly spot = new THREE.Vector3();
  private first = 0;
  phase: 'off' | 'rise' | 'fight' | 'leaving' | 'free' = 'off';
  private mode: Mode = 'swim';
  t = 0;
  stun = 0;
  private modeT = 0;
  private speed = 0;
  private cool = 0;
  private windup = -1;
  private volleys = 0;
  private leg = 0;
  private wet = false;
  private strikeT = 0;
  /** It has gone through the clouds and torn them open. */
  private parted = false;

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool, audio: AudioEngine, squad: SentinelSquad) {
    this.world = world;
    this.fx = fx;
    this.audio = audio;
    this.squad = squad;
    const rng = seeded(4141),
      pale = CARVED.stone[0],
      warm = CARVED.warm,
      gold = 0xffffff, // the patina shader paints gold itself: these parts only carry the mark
      gilt = { jitter: 0.1, gold: 1 },
      worn = { rough: 0.16, jitter: 0.1 },
      drum = (t: number, b: number, h: number) => new THREE.CylinderGeometry(t, b, h, 8).rotateX(Math.PI / 2);
    // one vertebra: a carved drum with a gold ridge, side plates and a pale belly
    const bone = new GeoBatch(rng, SURFACE.stone.scale * 2);
    bone.patina = true;
    bone.add(drum(2.75, 2.35, 4), null, pale, worn);
    bone.add(drum(3.05, 3.05, 0.9), M(0, 0, 1), warm, worn);
    bone.add(new THREE.ConeGeometry(0.75, 3.6, 4), M(0, 3.5, -0.6, -0.62, 0.78), gold, gilt);
    for (const s of [-1, 1]) bone.add(box(0.5, 2.5, 3), M(s * 2.6, 0.6, -0.5, 0, s * -0.16, s * 0.22), warm, worn);
    bone.add(box(2.6, 0.5, 3.2), M(0, -2.4, 0), CARVED.belly, worn);
    const glyph = new GeoBatch(rng);
    for (const s of [-1, 1]) {
      glyph.add(box(0.16, 0.24, 2.4), M(s * 2.95, 0.7, -0.4, 0, s * -0.16), 0xffffff);
      glyph.add(box(0.16, 1.3, 0.24), M(s * 2.95, 0.7, 0.5, 0, s * -0.16), 0xffffff);
      glyph.add(box(0.16, 0.7, 0.24), M(s * 2.95, 0.7, -0.9, 0, s * -0.16), 0xffffff);
    }
    // the head: a long carved mask with swept horns
    const mask = new GeoBatch(rng, SURFACE.stone.scale * 2);
    mask.patina = true;
    mask.add(new THREE.OctahedronGeometry(1, 1), M(0, 0.3, 0.4, 0, 0, 0, 3.5, 3, 5.6), pale, worn);
    mask.add(new THREE.OctahedronGeometry(1, 0), M(0, -0.5, 5.6, 0.1, 0, 0, 1.9, 1.5, 4.6), warm, worn);
    mask.add(box(2.4, 0.8, 5.6), M(0, -2, 3.6, 0.16), CARVED.belly, worn);
    mask.add(new THREE.OctahedronGeometry(1, 0), M(0, 2.2, 3, 0.25, 0, 0, 0.9, 0.9, 4), gold, gilt);
    for (const s of [-1, 1]) {
      mask.add(new THREE.ConeGeometry(0.85, 9.5, 5), M(s * 2.5, 3.6, -5, -1.18, s * 0.3), gold, gilt);
      mask.add(new THREE.ConeGeometry(0.6, 6, 5), M(s * 3.4, 0.6, -4, -1.4, s * 0.55), gold, gilt);
      mask.add(box(0.5, 1.2, 3.4), M(s * 2.3, 1.5, 2.6, 0.1, s * -0.35, s * 0.4), warm, worn);
    }
    const eye = new GeoBatch(rng);
    for (const s of [-1, 1]) {
      eye.add(new THREE.OctahedronGeometry(1, 0), M(s * 2.35, 0.75, 3.3, 0, s * -0.4, 0, 0.35, 0.45, 1.1), 0xffffff);
      eye.add(box(0.2, 0.2, 3.4), M(s * 1.75, -0.6, 6, 0, s * -0.28), 0xffffff);
    }
    // the corruption: a black band with crystals growing through it
    const band = new GeoBatch(rng, SURFACE.obsidian.scale),
      thorn = new GeoBatch(rng);
    band.add(drum(3.8, 3.8, 1.7), null, 0x2c2148, { rough: 0.3, jitter: 0.25 });
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU,
        h = i % 2 ? 1.5 : 2.5;
      thorn.add(
        new THREE.OctahedronGeometry(1, 0),
        M(Math.cos(a) * 4.1, Math.sin(a) * 4.1, rand(-0.4, 0.4), 0, 0, a - Math.PI / 2, 0.62, h, 0.62),
        0xffffff,
        { jitter: 0.3 },
      );
    }
    // fins: aether stretched between gold ribs
    const fin = new GeoBatch(rng),
      A = new THREE.Vector3(1.8, 0, 2),
      B = new THREE.Vector3(12.5, 1.6, -5.5),
      C = new THREE.Vector3(7, 0.6, -5.2),
      D = new THREE.Vector3(1.8, 0, -4),
      teal = new THREE.Color(0x63e2d6),
      deep = new THREE.Color(0x2f9fb4);
    fin.tri(A, B, C, teal);
    fin.tri(A, C, D, deep);
    fin.add(box(12.6, 0.5, 0.5), M(7, 0.85, -1.7, 0, 0.61, 0.13), gold, { jitter: 0.1 });
    fin.add(box(9, 0.34, 0.34), M(4.6, 0.4, -1.7, 0, 0.94, 0.05), gold, { jitter: 0.1 });
    // the showcase boss: carved stone and gold in the patina shader, with its creases, edges and rune light baked here
    const stone = patinaMaterial('stone', { emissive: 0x4a3452, emissiveIntensity: 0.16 }, { wear: 1, dirt: 1 }, null, 'prop'),
      glow = () => new THREE.MeshBasicMaterial(),
      shiny = surfaceMaterial('obsidian', { vertexColors: true, metalness: 0.5, envMapIntensity: 1.7 }),
      carve = (g: THREE.BufferGeometry, lamps: THREE.BufferGeometry, reach: number, beside: readonly number[]) => {
        // neighbours along the spine count too: the gaps between vertebrae are the deepest creases it has
        const pos = g.attributes.position.array,
          near = [pos, ...beside.map(z => g.clone().translate(0, 0, z).attributes.position.array)],
          all = new Float32Array(pos.length * near.length);
        near.forEach((p, i) => all.set(p, i * pos.length));
        const v = Voxels.around(all, 0.22);
        v.addTriangles(all);
        return dressGeometry(g, {
          edge: 0.42,
          shade: v.shadeMesh(pos),
          gold: g.userData.gold,
          glow: glowOn(pos, lamps.attributes.position.array, reach),
        });
      },
      glyphG = glyph.build(),
      eyeG = eye.build(),
      lit = { shadow: true, data: { aRune: 3 } };
    const bones = new PropBatch(scene, carve(bone.build(), glyphG, 3.4, [GAP, -GAP]), stone, SEGS, lit),
      masks = new PropBatch(scene, carve(mask.build(), eyeG, 4.5, [-GAP - 1.1]), stone, 1, lit),
      glyphs = new PropBatch(scene, glyphG, glow(), SEGS, { tint: true }),
      eyes = new PropBatch(scene, eyeG, glow(), 1, { tint: true }),
      bands = new PropBatch(scene, band.build(), shiny, 4),
      thorns = new PropBatch(scene, thorn.build(), new THREE.MeshBasicMaterial({ vertexColors: true }), 5, { tint: true }),
      fins = new PropBatch(
        scene,
        fin.build(),
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          emissive: 0x1f8f94,
          emissiveIntensity: 0.55,
          roughness: 0.35,
          side: THREE.DoubleSide,
        }),
        FINS.length * 2 + 2,
      );
    this.head = masks.add();
    this.eyes = eyes.add(this.head);
    this.brow = thorns.add(this.head);
    this.brow.position.set(0, 3.4, 1.4);
    this.brow.rotation.x = Math.PI / 2;
    this.segs = Array.from({ length: SEGS }, () => bones.add());
    this.runes = this.segs.map(s => glyphs.add(s));
    this.collars = SHACKLED.map(i => bands.add(this.segs[i]));
    this.spikes = SHACKLED.map(i => thorns.add(this.segs[i]));
    for (const [seg, size] of [...FINS, [SEGS - 1, 3.2] as const])
      for (const side of [-1, 1]) this.sails.push({ p: fins.add(this.segs[seg]), side, seg, size });
    // lava it can dive into: river, with nothing low overhead
    const pool = (x: number, z: number) => {
      if (Math.hypot(x - LOOP.x, z - LOOP.z) < 150 && world.ground(x, z, -100) < CFG.lavaY - 2 && world.roof(x, z, -115) > -62)
        this.pools.push(new THREE.Vector3(x, CFG.lavaY, z));
    };
    for (let z = -210; z <= 60; z += 9) pool(riverA(z), z);
    for (let x = -180; x <= 110; x += 9) pool(x, riverB(x));
    const part = (role: BossPart['role'], r2: number): BossPart => ({
      kind: 'part',
      role,
      pos: new THREE.Vector3(),
      r2,
      alive: false,
      sh: 0,
      hp: 0,
      hit: 0,
    });
    this.plates = SHACKLED.map(() => part('plate', 42));
    this.heart = part('heart', 46);
    this.targets = [...this.plates, this.heart];
    this.reset();
  }
  /** Still shackled and fighting. */
  get active() {
    return this.phase === 'rise' || this.phase === 'fight';
  }
  get freed() {
    return this.phase === 'free';
  }
  get platesLeft() {
    let n = 0;
    for (const p of this.plates) if (p.hp > 0) n++;
    return n;
  }
  get health() {
    return clamp(this.heart.hp / CFG.keeperHP, 0, 1);
  }
  private show(on: boolean) {
    this.head.visible = on;
    for (const s of this.segs) s.visible = on;
  }
  reset() {
    this.phase = 'off';
    this.show(false);
    for (const p of this.targets) {
      p.alive = false;
      p.hp = p.hit = 0;
    }
    this.stun = 0;
  }
  /** Lays the body out in a straight line behind the head. */
  private lay(x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    this.pos.set(x, y, z);
    this.dir.set(dx, dy, dz).normalize();
    this.first = 0;
    for (let i = 0; i < TRAIL; i++)
      _a.copy(this.pos)
        .addScaledVector(this.dir, -i * STEP)
        .toArray(this.trail, i * 3);
  }
  private to(mode: Mode) {
    this.mode = mode;
    this.modeT = 0;
  }
  /** The stretch of lava that best suits a distance from you, preferring somewhere you can see. */
  private pool(skiff: PlayerSkiff, want: number, ahead: number) {
    let b = 1e9;
    for (const p of this.pools) {
      _a.copy(p).sub(skiff.mark).setY(0);
      const d = _a.length() || 1,
        q = Math.abs(d - want) - ((_a.x * -Math.sin(skiff.yaw) + _a.z * -Math.cos(skiff.yaw)) / d) * ahead;
      if (q < b) {
        b = q;
        this.spot.copy(p);
      }
    }
    return this.spot;
  }
  summon(skiff: PlayerSkiff) {
    this.reset();
    this.phase = 'rise';
    this.t = 0;
    this.cool = 2.4;
    this.volleys = 0;
    this.windup = -1;
    this.wet = true;
    const p = this.pool(skiff, 62, 60);
    this.lay(p.x, CFG.lavaY - 60, p.z, 0, 1, 0);
    this.to('under');
    this.show(true);
    this.heart.hp = CFG.keeperHP;
    for (const q of this.plates) q.hp = CFG.keeperPlate;
    for (let i = 0; i < 4; i++) this.collars[i].visible = this.spikes[i].visible = true;
    this.brow.visible = true;
    this.audio.song(false);
    this.audio.roar();
  }
  /** For a run picked up after it was freed. */
  roam() {
    this.reset();
    this.phase = 'free';
    this.to('roam');
    this.strikeT = 6;
    this.lay(0, 110, 262, 1, 0, 0);
    this.show(true);
    this.brow.visible = false;
    for (let i = 0; i < 4; i++) this.collars[i].visible = this.spikes[i].visible = false;
  }
  /** Returns true when this hit frees it. */
  hurt(p: BossPart, dmg: number) {
    p.hit = 1;
    if (p.role === 'plate') {
      p.hp -= dmg;
      if (p.hp > 0) return false;
      p.alive = false;
      const i = this.plates.indexOf(p);
      this.collars[i].visible = this.spikes[i].visible = false;
      this.audio.song(true);
      return false;
    }
    // the shackles feed the brow crystal: full damage only lands once they are gone
    p.hp -= dmg * (this.platesLeft ? 0.35 : 1) * (this.stun > 0 ? 1.5 : 1);
    if (p.hp > 0 || !p.alive) return false;
    this.phase = 'leaving';
    this.parted = false;
    this.t = 0;
    this.leg = 0;
    this.stun = 0;
    this.to('exit');
    for (const q of this.targets) q.alive = false;
    this.brow.visible = false;
    for (let i = 0; i < 4; i++) this.collars[i].visible = this.spikes[i].visible = false;
    this.audio.song(true);
    return true;
  }
  /** Pushes out of the body: fills `n` with the way out and returns how deep the point is. */
  touch(p: THREE.Vector3, n: THREE.Vector3) {
    let deep = 0;
    for (let i = -1; i < SEGS; i++) {
      const s = i < 0 ? this.head : this.segs[i],
        r = (i < 0 ? 4.2 : 3 * girth(i)) + 1.6;
      _a.copy(p).sub(s.position);
      const d = _a.length();
      if (r - d > deep && d > 0.01) {
        deep = r - d;
        n.copy(_a).multiplyScalar(1 / d);
      }
    }
    return deep;
  }

  update(dt: number, skiff: PlayerSkiff, game: GameManager, live: boolean) {
    if (this.phase === 'off') return;
    this.t += dt;
    this.modeT += dt;
    this.stun = Math.max(0, this.stun - dt);
    this.steer(dt, skiff, game, live);
    if (this.phase === 'leaving' && !this.parted && this.pos.y > CFG.seaY - 6) {
      this.parted = true;
      game.keeperDown();
    }
    this.pose(dt);
    if (this.phase === 'fight') this.attack(dt, skiff, live);
    if (this.phase === 'free') this.help(dt, game, live);
  }

  /** Picks where the head is going, turns toward it, moves, and records the path for the body. */
  private steer(dt: number, skiff: PlayerSkiff, game: GameManager, live: boolean) {
    const p = this.pos,
      g = this.goal,
      angry = this.health < 0.5;
    let pace = 22 + (angry ? 4 : 0),
      turn = 1.5;
    if (this.mode === 'swim') {
      const u = Math.atan2((p.z - LOOP.z) / LOOP.b, (p.x - LOOP.x) / LOOP.a) + 0.24;
      g.set(LOOP.x + Math.cos(u) * LOOP.a, LOOP.y + Math.sin(u * 2) * 7, LOOP.z + Math.sin(u) * LOOP.b);
      if (this.volleys >= (angry ? 2 : 3) && this.windup < 0 && this.stun <= 0) {
        // dives into the nearest lava that lies ahead of it
        let b = 1e9;
        for (const q of this.pools) {
          _a.copy(q).sub(p).setY(0);
          const d = _a.length(),
            c = d + (1 - _a.dot(this.dir) / (d || 1)) * 60 + (d < 34 ? 200 : 0);
          if (c < b) {
            b = c;
            this.spot.copy(q);
          }
        }
        this.to('dive');
      }
    } else if (this.mode === 'dive') {
      const d = Math.hypot(this.spot.x - p.x, this.spot.z - p.z);
      g.copy(this.spot).setY(d > 20 ? -98 : CFG.lavaY - 40);
      pace = 38;
      turn = 2.6;
      if (p.y < CFG.lavaY - 14) {
        this.volleys = 0;
        this.pool(skiff, 16, 14);
        this.to('under');
        if (live) game.warnLeap();
      }
    } else if (this.mode === 'under') {
      // out of sight now, so it can cut straight to the next pool; the lava boils where it will come up
      g.copy(this.spot).setY(CFG.lavaY - 34);
      _a.copy(g).sub(p);
      const d = _a.length();
      pace = Math.min(95, 4 + d * 3);
      turn = 9;
      const boil = 1.7;
      if (Math.floor(this.modeT / 0.28) !== Math.floor((this.modeT - dt) / 0.28))
        this.fx.shock(this.spot.x, CFG.lavaY + 1.5, this.spot.z, 26 - Math.min(1, this.modeT / boil) * 14, 0.5, 0.7, 2.6, 2.4);
      this.fx.spark(
        this.spot.x + rand(-9, 9),
        CFG.lavaY + 1,
        this.spot.z + rand(-9, 9),
        rand(-4, 4),
        rand(12, 36),
        rand(-4, 4),
        rand(0.5, 1.1),
        rand(0.12, 0.3),
        0.8,
        2.6,
        2.4,
        24,
        1,
      );
      if (this.modeT > boil && d < 16) {
        this.dir.set(0, 1, 0);
        this.to('leap');
        this.audio.roar();
      }
    } else if (this.mode === 'leap') {
      _a.set(LOOP.x - this.spot.x, 0, LOOP.z - this.spot.z).setLength(34);
      g.set(this.spot.x + _a.x, -64, this.spot.z + _a.z);
      if (p.y < -92) g.set(this.spot.x, -60, this.spot.z);
      pace = 46;
      turn = 2.2;
      if (p.y > -76 || this.modeT > 3) {
        this.to('swim');
        if (this.phase === 'rise') {
          this.phase = 'fight';
          this.audio.song(false);
        }
      }
    } else if (this.mode === 'exit') {
      const [x, y, z] = EXIT[this.leg];
      g.set(x, y, z);
      pace = 74;
      turn = 3.4;
      if (p.distanceTo(g) < 24 && ++this.leg >= EXIT.length) {
        this.phase = 'free';
        this.strikeT = 5;
        this.to('roam');
      }
      if (this.phase === 'leaving' && this.t > 9) this.leg = Math.max(this.leg, 2); // never leave the player waiting below
    } else {
      // free: wide circles outside the islands, or close round the Warden for the last stand
      const close = game.warden.phase === 'last',
        R = close ? 104 : 306,
        cz = close ? -17 : -45,
        u = Math.atan2(p.z - cz, p.x) + (close ? 0.34 : 0.14);
      g.set(Math.cos(u) * R, close ? 58 + Math.sin(u * 3) * 6 : 104 + Math.sin(u * 2) * 26, cz + Math.sin(u) * R);
      pace = p.distanceTo(g) > 90 ? 95 : close ? 34 : 30;
    }
    if (this.stun > 0) pace *= 0.22;
    this.speed = damp(this.speed, pace, 3.2, dt);
    _a.copy(g).sub(p).normalize();
    const ang = this.dir.angleTo(_a);
    if (ang > 1e-3) {
      _b.crossVectors(this.dir, _a);
      if (_b.lengthSq() < 1e-6) _b.set(1, 0, 0).cross(this.dir); // dead astern: any way round will do
      if (_b.lengthSq() < 1e-6) _b.copy(UP);
      this.dir.applyAxisAngle(_b.normalize(), Math.min(ang, turn * dt)).normalize();
    }
    p.addScaledVector(this.dir, this.speed * dt);
    // breaking the surface, either way
    const wet = p.y < CFG.lavaY;
    if (wet !== this.wet && this.phase !== 'free') {
      this.wet = wet;
      this.splash(p, wet ? 0.6 : 1);
      if (!wet && live) {
        game.rig.shake(0.45);
        const s = skiff.pos;
        if (this.phase === 'fight' && Math.hypot(s.x - p.x, s.z - p.z) < 23 && s.y < CFG.lavaY + 48) game.scorch(p, 9);
      }
    }
    // the body follows the exact path, one mark every step
    const n = this.trail;
    for (let k = 0; k < 8; k++) {
      _a.fromArray(n, this.first * 3);
      const d = _a.distanceTo(p);
      if (d < STEP) break;
      _a.lerp(p, STEP / d);
      this.first = (this.first + TRAIL - 1) % TRAIL;
      _a.toArray(n, this.first * 3);
    }
  }
  private splash(p: THREE.Vector3, k: number) {
    this.audio.boom(p.x, p.z);
    this.fx.shock(p.x, CFG.lavaY + 2, p.z, 40 * k, 0.9, 3.4, 1.4, 0.4);
    for (let i = 0; i < 70 * k; i++) {
      const a = rand(TAU),
        v = rand(6, 30);
      this.fx.spark(
        p.x + Math.cos(a) * 4,
        CFG.lavaY + 1,
        p.z + Math.sin(a) * 4,
        Math.cos(a) * v,
        rand(18, 66) * k,
        Math.sin(a) * v,
        rand(0.7, 1.6),
        rand(0.14, 0.36),
        4,
        1.6,
        0.4,
        30,
        1,
      );
    }
  }
  /** Where the body is, a distance behind the nose. */
  private along(d: number, out: THREE.Vector3) {
    const n = this.trail;
    out.fromArray(n, this.first * 3);
    const lead = out.distanceTo(this.pos);
    if (d < lead) return out.lerp(this.pos, 1 - d / lead);
    const q = (d - lead) / STEP,
      i = Math.min(TRAIL - 2, Math.floor(q));
    out.fromArray(n, ((this.first + i) % TRAIL) * 3);
    return out.lerp(_c.fromArray(n, ((this.first + i + 1) % TRAIL) * 3), Math.min(1, q - i));
  }
  private pose(dt: number) {
    const T = TIME.value,
      free = this.phase === 'free' || this.phase === 'leaving',
      quake = this.stun > 0 ? Math.sin(T * 45) * 0.3 : 0,
      beat = 0.75 + 0.25 * Math.sin(T * 5);
    this.head.position.copy(this.pos);
    this.head.position.y += quake;
    this.head.lookAt(
      _a
        .copy(this.pos)
        .add(this.dir)
        .setY(this.pos.y + this.dir.y + quake),
    );
    this.head.scale.setScalar(1.12);
    const charge = this.windup >= 0 ? this.windup / 0.8 : 0,
      hot = beat + this.heart.hit * 1.6 + charge * 1.8;
    if (free) this.eyes.tint.setRGB(0.7, 2.8, 2.6);
    else this.eyes.tint.setRGB(3 * hot, 0.5 * hot, 1.3 * hot);
    this.eyes.tint.toArray(this.head.data.aRune); // its eyes light the mask around them
    this.brow.tint.setRGB(3 * hot, 0.34 * hot, 1.25 * hot);
    this.brow.scale.setScalar(0.62 + this.heart.hit * 0.08 + charge * 0.12);
    this.brow.rotation.y = T * 0.9;
    this.heart.hit = damp(this.heart.hit, 0, 9, dt);
    this.heart.pos.set(0, 2.2, 1.6).applyQuaternion(this.head.quaternion).add(this.pos);
    for (let i = 0; i < SEGS; i++) {
      const s = this.segs[i],
        d = 5.6 + i * GAP;
      this.along(d, s.position);
      this.along(d - 2, _b);
      // a slow ripple runs down it, so it swims rather than slides
      const w = Math.sin(T * 2.6 - i * 0.42) * 0.55 * smooth(0, 6, i);
      s.position.y += w;
      _b.y += Math.sin(T * 2.6 - (i - 0.5) * 0.42) * 0.55 * smooth(0, 6, i);
      s.lookAt(_b);
      s.scale.setScalar(girth(i));
      // every shackle broken gives a quarter of the body back its own light
      const q = Math.min(3, Math.floor(i / 5.5)),
        own = free || this.plates[q].hp <= 0,
        k = 0.8 + 0.35 * Math.sin(T * 3 - i * 0.5);
      if (own) this.runes[i].tint.setRGB(0.5 * k, 2.3 * k, 2.1 * k);
      else this.runes[i].tint.setRGB(2.3 * k, 0.3 * k, 0.95 * k);
      this.runes[i].tint.toArray(s.data.aRune); // and each rune lights its own vertebra
    }
    for (const f of this.sails) {
      const tail = f.seg === SEGS - 1;
      f.p.scale.set(f.side * f.size, f.size, f.size);
      f.p.rotation.z = f.side * (Math.sin(T * 2.1 - f.seg * 0.42) * (tail ? 0.2 : 0.42) + 0.12);
    }
    for (let i = 0; i < 4; i++) {
      const c = this.plates[i];
      c.hit = damp(c.hit, 0, 9, dt);
      c.pos.copy(this.segs[SHACKLED[i]].position);
      c.alive = this.phase === 'fight' && c.hp > 0 && c.pos.y > CFG.lavaY + 1;
      const k = beat + c.hit * 2;
      this.spikes[i].tint.setRGB(2.9 * k, 0.34 * k, 1.2 * k);
      this.spikes[i].scale.setScalar(1 + c.hit * 0.12);
      this.spikes[i].rotation.z = T * 0.5;
    }
    this.heart.alive = this.phase === 'fight' && this.heart.hp > 0 && this.pos.y > CFG.lavaY + 1;
  }
  private attack(dt: number, skiff: PlayerSkiff, live: boolean) {
    if (!live || skiff.dead || this.stun > 0 || this.mode !== 'swim') {
      this.windup = -1;
      return;
    }
    const from = this.heart.pos,
      dist = from.distanceTo(skiff.pos);
    if (this.windup < 0) {
      this.cool -= dt;
      if (this.cool > 0) return;
      if (dist > 150 || !this.world.sight(from, skiff.pos)) {
        this.cool = 0.5;
        this.volleys += 0.25; // can't see you: it will come and find you instead
        return;
      }
      this.windup = 0;
      return;
    }
    this.windup += dt;
    if (this.windup < 0.8) return;
    this.windup = -1;
    this.volleys++;
    const angry = this.health < 0.5,
      n = angry ? 5 : 3;
    this.cool = angry ? 2.1 : 2.7;
    this.squad.intercept(from, skiff, 0, _a);
    _a.sub(from);
    for (let i = 0; i < n; i++) {
      _b.copy(_a)
        .applyAxisAngle(UP, (i - (n - 1) / 2) * 0.2)
        .add(from);
      this.squad.launch(from, _b, this.heart, 7).v.multiplyScalar(0.72);
    }
    this.audio.plasma(1, 0);
    this.fx.flash(from.x, from.y, from.z, 12, 0.2, 3, 0.7, 1.6);
  }
  /** Free, and on your side: during the last stand it breathes aether into the Warden's core. */
  private help(dt: number, game: GameManager, live: boolean) {
    const w = game.warden;
    if (!live || w.phase !== 'last' || !w.core.alive) return;
    this.strikeT -= dt;
    if (this.strikeT > 0 || this.pos.distanceTo(w.home) > 130) return;
    this.strikeT = 9;
    _a.copy(w.home).sub(this.pos);
    for (let i = 0; i < 90; i++) {
      const k = i / 90;
      this.fx.spark(
        this.pos.x + _a.x * k,
        this.pos.y + _a.y * k,
        this.pos.z + _a.z * k,
        _a.x * 0.35 + rand(-3, 3),
        _a.y * 0.35 + rand(-3, 3),
        _a.z * 0.35 + rand(-3, 3),
        rand(0.4, 0.9),
        rand(0.2, 0.42),
        0.7,
        3,
        2.8,
        0,
        1.4,
      );
    }
    this.fx.flash(w.home.x, w.home.y, w.home.z, 26, 0.3, 0.7, 2.6, 2.4);
    this.audio.song(true);
    game.allyStrike();
  }
}
