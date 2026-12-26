/* SKYHENGE WARRIORS / foes.ts
   What the crystals call up: flankers in the sky, rune turrets on the islands, plated brutes in the canyon.
   Every foe belongs to a crystal. While it stands it keeps replacing them; when it breaks, they fall with it. */
import * as THREE from 'three';
import { CFG, TAU, clamp, damp, rand, seeded, smooth } from './config';
import { CANYON, CRYSTALS, TURRETS } from './layout';
import { SURFACE, TIME, rayMaterial, surfaceMaterial } from './textures';
import { GeoBatch, M, PropBatch, box, cyl } from './world';
import type { Prop, VFXPool, WorldBuilder } from './world';
import type { AudioEngine } from './audio';
import type { CrystalField, PlayerSkiff, SentinelSquad } from './entities';
import type { GameManager } from './main';
import type { FoeKind } from './types';

const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _c = new THREE.Vector3(),
  _q = new THREE.Quaternion(),
  _m = new THREE.Matrix4(),
  UP = new THREE.Vector3(0, 1, 0),
  AHEAD = new THREE.Vector3(0, 0, 1);
const COUNT: Record<FoeKind, number> = { flanker: 2, turret: TURRETS.length, brute: 2 }; // never more than two flankers in the air
/** Seconds between arrivals, how many one crystal keeps alive, and hit radius squared. */
const RULE = {
  flanker: { every: 15, cap: 1, r2: 18 },
  turret: { every: 24, cap: 9, r2: 9 },
  brute: { every: 24, cap: 1, r2: 20 },
} as const;
const HP: Record<FoeKind, number> = { flanker: CFG.flankHP, turret: CFG.turretHP, brute: CFG.bruteHP };

export class Foe {
  readonly kind: FoeKind;
  readonly i: number;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  /** The way it is facing, as a unit vector. */
  readonly face = new THREE.Vector3(0, 0, 1);
  readonly aim = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly shield = null;
  readonly parts: Prop[];
  alive = false;
  hp = 0;
  /** A brute's front plate; the others have none. */
  sh = 0;
  hit = 0;
  /** The crystal it answers to. */
  home = 0;
  state: 'roam' | 'aim' | 'fire' = 'roam';
  t = 0;
  cool = 0;
  shots = 0;
  ang = 0;
  side = 1;
  born = 0;

  constructor(kind: FoeKind, i: number, parts: Prop[]) {
    this.kind = kind;
    this.i = i;
    this.parts = parts;
  }
  get r2() {
    return RULE[this.kind].r2;
  }
  show(on: boolean) {
    for (const p of this.parts) p.visible = on;
  }
}

export class FoePack {
  readonly world: WorldBuilder;
  readonly fx: VFXPool;
  readonly audio: AudioEngine;
  readonly crystals: CrystalField;
  readonly squad: SentinelSquad;
  readonly list: Foe[] = [];
  readonly rays: Prop[];
  /** Seconds until each crystal may call again. */
  private readonly next = new Float32Array(CRYSTALS.length);
  private readonly rebuild = new Float32Array(TURRETS.length);
  private aiming = 0;
  kills = 0;
  onCall: () => void = () => {};

  constructor(
    scene: THREE.Scene,
    world: WorldBuilder,
    crystals: CrystalField,
    squad: SentinelSquad,
    fx: VFXPool,
    audio: AudioEngine,
  ) {
    this.world = world;
    this.crystals = crystals;
    this.squad = squad;
    this.fx = fx;
    this.audio = audio;
    const rng = seeded(77),
      obs = surfaceMaterial('obsidian', { vertexColors: true, envMapIntensity: 2.3 }),
      batch = () => new GeoBatch(rng, SURFACE.obsidian.scale);
    // flanker: a forward-swept knife of a thing
    const wing = batch();
    wing.add(new THREE.ConeGeometry(0.5, 3.4, 5), M(0, 0, 0.5, Math.PI / 2, 0, 0, 1, 1, 0.7), 0x241a3c, { jitter: 0.2 });
    for (const s of [-1, 1]) {
      wing.add(box(2.2, 0.12, 0.8), M(s * 1.15, 0.05, -0.2, 0, s * -0.55, s * 0.12), 0x5a3a78, { jitter: 0.2 });
      wing.add(new THREE.ConeGeometry(0.16, 1.7, 4), M(s * 2.05, 0.18, 0.75, Math.PI / 2), 0xb98242, { jitter: 0.1 });
    }
    wing.add(box(0.12, 1, 0.9), M(0, 0.5, -1), 0x8d3a5c);
    // turret: a carved plinth with a turning head
    const plinth = batch();
    plinth.add(cyl(1.5, 2, 1.1, 6), M(0, 0.4, 0), 0x3b3058, { rough: 0.1, jitter: 0.15 });
    plinth.add(cyl(0.8, 1.3, 1.5, 6), M(0, 1.6, 0), 0x2a2144, { jitter: 0.15 });
    const head = batch();
    head.add(new THREE.OctahedronGeometry(1.15, 0), M(0, 0, 0, 0, 0, 0, 1, 0.9, 1.1), 0x241a3c, { jitter: 0.2 });
    for (const s of [-1, 1]) head.add(box(0.3, 0.5, 3), M(s * 0.72, 0, 1), 0xb98242, { jitter: 0.12 });
    // brute: a slab-shouldered hulk behind a plate as wide as itself
    const hulk = batch();
    hulk.add(new THREE.DodecahedronGeometry(2.3, 0), M(0, 0, 0, 0.2, 0.3, 0, 1.1, 1, 1.1), 0x2b1a2c, { rough: 0.2, jitter: 0.2 });
    for (const s of [-1, 1]) {
      hulk.add(new THREE.DodecahedronGeometry(1.25, 0), M(s * 2.5, 0.9, -0.1), 0x3a2432, { rough: 0.15, jitter: 0.2 });
      hulk.add(new THREE.ConeGeometry(0.6, 2.6, 5), M(s * 1.4, -2.2, -0.3, Math.PI), 0x1d1224, { jitter: 0.2 });
      hulk.add(new THREE.ConeGeometry(0.4, 1.9, 5), M(s * 1.6, 2.4, -0.6, -0.5, 0, s * -0.4), 0xb98242, { jitter: 0.1 });
    }
    // the plate: nine riveted slabs curved round its front
    const slab = batch();
    for (let r = -1; r <= 1; r++)
      for (let c = -1; c <= 1; c++) {
        const a = c * 0.5,
          e = r * 0.42;
        slab.add(
          box(r ? 1.6 : 1.85, r ? 1.45 : 1.6, 0.34),
          M(Math.sin(a) * Math.cos(e) * 4, Math.sin(e) * 4.1, Math.cos(a) * Math.cos(e) * 4, -e, a),
          r === 0 && c === 0 ? 0xd9a04c : 0x9a6a3a,
          { rough: 0.05, jitter: 0.12, ao: 0.15 },
        );
        slab.add(
          new THREE.OctahedronGeometry(0.2, 0),
          M(Math.sin(a) * Math.cos(e) * 4.24, Math.sin(e) * 4.34, Math.cos(a) * Math.cos(e) * 4.24),
          0xffd58a,
        );
      }
    const eye = new THREE.IcosahedronGeometry(0.4, 1),
      n = COUNT.flanker + COUNT.turret + COUNT.brute;
    const wings = new PropBatch(scene, wing.build(), obs, COUNT.flanker, { shadow: true }),
      plinths = new PropBatch(scene, plinth.build(), obs, COUNT.turret, { shadow: true }),
      heads = new PropBatch(scene, head.build(), obs, COUNT.turret, { shadow: true }),
      hulks = new PropBatch(scene, hulk.build(), obs, COUNT.brute, { shadow: true }),
      plates = new PropBatch(
        scene,
        slab.build(),
        surfaceMaterial('metal', { vertexColors: true, metalness: 0.75, envMapIntensity: 1.6 }),
        COUNT.brute,
        {
          shadow: true,
          tint: true,
        },
      ),
      eyes = new PropBatch(scene, eye, new THREE.MeshBasicMaterial(), n, { tint: true }),
      line = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    line.rotateX(Math.PI / 2);
    line.translate(0, 0, 0.5);
    const lines = new PropBatch(scene, line, rayMaterial(), COUNT.turret, { order: 2, data: { aK: 3 } });
    for (let i = 0; i < COUNT.flanker; i++) this.list.push(new Foe('flanker', i, [wings.add(), eyes.add()]));
    for (let i = 0; i < COUNT.turret; i++) this.list.push(new Foe('turret', i, [heads.add(), eyes.add(), plinths.add()]));
    for (let i = 0; i < COUNT.brute; i++) this.list.push(new Foe('brute', i, [hulks.add(), eyes.add(), plates.add()]));
    this.rays = Array.from({ length: COUNT.turret }, () => lines.add());
    this.reset();
  }
  reset() {
    this.kills = 0;
    this.next.forEach((_, i) => (this.next[i] = rand(4, 8)));
    this.rebuild.fill(0);
    for (const f of this.list) this.clear(f);
  }
  private clear(f: Foe) {
    f.alive = false;
    f.show(false);
    if (f.kind === 'turret') this.rays[f.i].visible = false;
  }
  /** Takes one out of play. The caller does the fireworks. */
  kill(f: Foe) {
    this.clear(f);
    this.kills++;
    if (f.kind === 'turret') this.rebuild[f.i] = RULE.turret.every;
    else this.next[f.home] = Math.max(this.next[f.home], RULE[f.kind].every * 0.6);
  }
  /** Everyone answering to a crystal goes down with it; -1 clears the field. Returns how many fell. */
  release(crystal: number) {
    let n = 0;
    for (const f of this.list) {
      if (!f.alive || (crystal >= 0 && f.home !== crystal)) continue;
      this.fx.blast(f.pos.x, f.pos.y, f.pos.z, 0, 0, true);
      this.fx.shock(f.pos.x, f.pos.y, f.pos.z, 9, 0.4, 2.4, 0.5, 1.2, false);
      this.clear(f);
      n++;
    }
    return n;
  }

  private call(kind: FoeKind, home: number, at: THREE.Vector3) {
    const f = this.list.find(q => q.kind === kind && !q.alive);
    if (!f) return;
    this.raise(f, home, at);
    this.audio.summon(at.x, at.z);
    this.onCall();
  }
  private raise(f: Foe, home: number, at: THREE.Vector3) {
    f.alive = true;
    f.home = home;
    f.hp = HP[f.kind];
    f.sh = f.kind === 'brute' ? CFG.brutePlate : 0;
    f.hit = 1;
    f.state = 'roam';
    f.t = 0;
    f.shots = 0;
    f.cool = rand(1.2, 2.4);
    f.ang = rand(TAU);
    f.side = Math.random() < 0.5 ? -1 : 1;
    f.born = 0;
    f.pos.copy(at);
    f.vel.set(rand(-12, 12), 10, rand(-12, 12));
    f.face.set(Math.sin(f.ang), 0, Math.cos(f.ang));
    f.quat.setFromUnitVectors(AHEAD, f.face);
    f.show(true);
    this.fx.flash(at.x, at.y, at.z, 9, 0.25, 2.4, 0.4, 1.1);
    this.fx.shock(at.x, at.y, at.z, 8, 0.4, 2.2, 0.35, 1, false);
  }
  /** Crystals near you call for help, each with the kind that suits its height. */
  private muster(dt: number, skiff: PlayerSkiff) {
    for (const c of this.crystals.list) {
      if (!c.alive || !c.i || c.i === CANYON) continue; // the first crystal of each half is for finding your feet
      if (c.pos.distanceTo(skiff.pos) > CFG.wake) continue;
      this.next[c.i] -= dt;
      if (this.next[c.i] > 0) continue;
      const kind: FoeKind = c.base < CFG.seaY ? 'brute' : 'flanker';
      if (kind === 'flanker' && c.base < 85) continue; // flankers keep to the sky; the islands have turrets
      if (kind === 'brute' && c.base > -95) continue; // and brutes to the caverns
      let n = 0;
      for (const f of this.list) if (f.alive && f.home === c.i && f.kind === kind) n++;
      const cap = RULE[kind].cap;
      this.next[c.i] = RULE[kind].every;
      if (n < cap) this.call(kind, c.i, _a.copy(c.pos).addScaledVector(UP, kind === 'brute' ? 1 : 7));
    }
    for (const f of this.list) {
      if (f.kind !== 'turret' || f.alive) continue;
      const [x, z, under, home] = TURRETS[f.i];
      if (!this.crystals.list[home].alive) continue;
      this.rebuild[f.i] -= dt;
      if (this.rebuild[f.i] > 0) continue;
      this.raise(f, home, _a.set(x, this.world.ground(x, z, under) + 3.1, z));
      f.vel.set(0, 0, 0);
    }
  }

  update(dt: number, skiff: PlayerSkiff, live: boolean, game: GameManager) {
    this.aiming = 0;
    for (const f of this.list) if (f.alive && f.kind === 'turret' && f.state === 'aim') this.aiming++;
    if (live && !skiff.dead && !game.warden.active && !game.keeper.active) this.muster(dt, skiff);
    for (const f of this.list) {
      if (!f.alive) continue;
      f.hit = damp(f.hit, 0, 9, dt);
      f.born = Math.min(1, f.born + dt * 1.8);
      f.cool -= dt;
      const near = live && !skiff.dead;
      if (f.kind === 'flanker') this.flank(f, dt, skiff, near);
      else if (f.kind === 'turret') this.watch(f, dt, skiff, near, game);
      else this.trudge(f, dt, skiff, near, game);
      this.pose(f);
    }
  }
  /** Turns `f.face` toward a direction at a limited rate. */
  private turn(f: Foe, to: THREE.Vector3, rate: number, dt: number) {
    const a = f.face.angleTo(to);
    if (a > 1e-3) f.face.lerp(to, Math.min(1, (rate * dt) / a)).normalize();
  }
  /** Keeps a flyer out of rock: it brakes, then slides back the way it came. */
  private fly(f: Foe, dt: number) {
    const p = f.pos,
      v = f.vel,
      w = this.world;
    _c.copy(p).addScaledVector(v, 0.3);
    if (w.solid(_c.x, _c.y, _c.z)) v.y += (w.roof(p.x, p.z, p.y) < p.y + 30 ? -1 : 1) * 260 * dt;
    _c.copy(p).addScaledVector(v, dt);
    if (w.solid(_c.x, _c.y, _c.z)) v.multiplyScalar(-0.5);
    else p.copy(_c);
    p.y = clamp(p.y, CFG.lavaY + 4, CFG.ceiling);
  }

  private flank(f: Foe, dt: number, skiff: PlayerSkiff, live: boolean) {
    const home = this.crystals.list[f.home].pos,
      far = home.distanceTo(skiff.mark) > 210 || !live;
    f.ang += dt * f.side * 0.32;
    // drifts round you in a wide, even circle, and stops dead to take aim: that is the moment to hit it
    if (far) _a.copy(home).y += 14;
    else _a.copy(skiff.mark);
    const R = far ? 20 : 42;
    _a.x += Math.cos(f.ang) * R;
    _a.y += Math.sin(f.ang * 1.3 + f.i) * 6 + 6;
    _a.z += Math.sin(f.ang) * R;
    _b.copy(_a).sub(f.pos);
    if (_b.length() > 30) _b.setLength(30);
    if (f.state === 'aim') _b.set(0, 0, 0);
    f.vel.lerp(_b, 1 - Math.exp(-2 * dt));
    this.fly(f, dt);
    // a pink thread off each wingtip, so you can follow it round
    _c.set(f.face.z, 0, -f.face.x);
    for (const s of [-2.4, 2.4])
      this.fx.spark(f.pos.x + _c.x * s, f.pos.y, f.pos.z + _c.z * s, 0, 0, 0, rand(0.35, 0.6), 0.12, 2.6, 0.35, 1, 0, 0);
    _a.copy(skiff.mark).sub(f.pos);
    const dist = _a.length();
    if (f.state === 'roam') {
      this.turn(f, far || dist > 85 ? _b.copy(f.vel).normalize() : _a.normalize(), 7, dt);
      if (live && f.cool <= 0 && dist < 78 && dist > 12 && this.world.sight(f.pos, skiff.mark)) {
        f.state = 'aim';
        f.t = 0;
        f.shots = 3;
      }
    } else {
      f.t += dt;
      this.turn(f, _a.normalize(), 9, dt);
      if (f.t > 0.95) {
        f.t -= 0.2;
        this.squad.intercept(f.pos, skiff, 0, f.aim);
        f.aim.x += rand(-2.5, 2.5);
        f.aim.y += rand(-1.5, 1.5);
        f.aim.z += rand(-2.5, 2.5);
        _b.copy(f.pos).addScaledVector(f.face, 2);
        this.squad.launch(_b, f.aim, f, 7, 'needle').v.multiplyScalar(0.8);
        this.audio.dart(f.pos.x, f.pos.z);
        this.fx.flash(_b.x, _b.y, _b.z, 2.6, 0.1, 2.6, 0.9, 0.4);
        if (--f.shots <= 0) {
          f.state = 'roam';
          f.cool = rand(4, 6);
          f.side = Math.random() < 0.4 ? -f.side : f.side;
        }
      }
    }
  }

  private watch(f: Foe, dt: number, skiff: PlayerSkiff, live: boolean, game: GameManager) {
    const ray = this.rays[f.i],
      k = ray.data.aK;
    _a.copy(skiff.mark).sub(f.pos);
    const dist = _a.length();
    if (f.state === 'roam') {
      ray.visible = false;
      this.turn(f, _a.normalize(), 2.4, dt);
      if (live && f.cool <= 0 && dist < CFG.turretRange && dist > 9 && this.aiming < 1 && this.world.sight(f.pos, skiff.mark)) {
        f.state = 'aim';
        f.t = 0;
        this.aiming++;
        f.aim.copy(skiff.mark);
        this.audio.lockOn(f.pos.x, f.pos.z);
      }
      return;
    }
    f.t += dt;
    if (f.state === 'aim') {
      // follows you with a thin line, then commits: move after it stops
      const locked = f.t > 0.95;
      if (!locked) f.aim.copy(skiff.mark).addScaledVector(skiff.markV, 0.3);
      if (!live) f.state = 'roam';
      this.turn(f, _b.copy(f.aim).sub(f.pos).normalize(), 14, dt);
      k[0] = clamp(f.t / 1.25, 0, 1);
      k[1] = locked ? 1 : 0;
      if (f.t >= 1.25) {
        f.state = 'fire';
        f.t = 0;
        f.shots = 0;
        this.audio.railgun(f.pos.x, f.pos.z);
        this.fx.flash(f.pos.x, f.pos.y, f.pos.z, 7, 0.16, 3.4, 0.8, 0.5);
      }
    } else {
      k[0] = 1 - f.t / 0.3;
      k[1] = 2;
      if (f.t < 0.14 && !f.shots && live) {
        // closest approach of the hull to the beam
        const q = _b.copy(skiff.pos).sub(f.pos).dot(f.face);
        if (q > 0 && q < k[2] && _c.copy(f.pos).addScaledVector(f.face, q).distanceTo(skiff.pos) < 2.3) {
          f.shots = 1;
          game.rayHit(f);
        }
      }
      if (f.t > 0.3) {
        f.state = 'roam';
        f.cool = rand(2.2, 3.6);
        ray.visible = false;
        return;
      }
    }
    k[2] = this.world.span(f.pos, f.face, CFG.turretRange * 1.3);
    ray.visible = true;
    ray.position.copy(f.pos).addScaledVector(f.face, 2.4);
    ray.quaternion.setFromUnitVectors(AHEAD, f.face);
    const w = f.state === 'fire' ? 0.75 * k[0] : 0.09 + k[0] * 0.07;
    ray.scale.set(w, w, Math.max(1, k[2] - 2.4));
  }

  private trudge(f: Foe, dt: number, skiff: PlayerSkiff, live: boolean, game: GameManager) {
    const home = this.crystals.list[f.home].pos;
    _a.copy(skiff.mark).sub(f.pos);
    const dist = _a.length(),
      hunting = live && dist < 105 && home.distanceTo(skiff.mark) < 130;
    f.ang += dt * 0.25 * f.side;
    // stands between you and its crystal, slow to move and slower to turn
    if (hunting)
      _b.copy(skiff.mark)
        .sub(home)
        .setY(0)
        .setLength(clamp(home.distanceTo(skiff.mark) - 26, 12, 40))
        .add(home);
    else _b.set(home.x + Math.cos(f.ang) * 20, 0, home.z + Math.sin(f.ang) * 20);
    const floor = this.world.ground(f.pos.x, f.pos.z, f.pos.y),
      roof = this.world.roof(f.pos.x, f.pos.z, f.pos.y);
    _b.y = Math.min(Math.max(floor + 6, hunting ? Math.min(skiff.mark.y, floor + 18) : 0), roof - 5);
    _b.sub(f.pos);
    if (_b.length() > 12) _b.setLength(12);
    f.vel.lerp(_b, 1 - Math.exp(-1.4 * dt));
    this.fly(f, dt);
    this.turn(f, hunting ? _a.normalize() : _b.copy(f.vel).setY(0.01).normalize(), 0.95, dt);
    if (f.state === 'roam') {
      if (!hunting || f.cool > 0) return;
      if (dist < 15) {
        f.state = 'fire'; // too close: it slams
        f.t = 0;
        this.audio.slamUp(f.pos.x, f.pos.z);
      } else if (
        dist < 95 &&
        f.face.dot(_c.copy(skiff.mark).sub(f.pos).normalize()) > 0.8 &&
        this.world.sight(f.pos, skiff.mark)
      ) {
        f.state = 'aim';
        f.t = 0;
      }
      return;
    }
    f.t += dt;
    f.hit = Math.max(f.hit, f.t * 0.9);
    if (f.t < 0.65) return;
    if (f.state === 'fire') {
      this.fx.shock(f.pos.x, f.pos.y, f.pos.z, 20, 0.45, 3, 0.9, 0.3, false);
      this.fx.shock(f.pos.x, floor + 0.6, f.pos.z, 24, 0.5, 2.6, 0.8, 0.3);
      this.audio.slam(f.pos.x, f.pos.z);
      if (dist < 18) game.slam(f);
    } else {
      this.squad.intercept(f.pos, skiff, 0, f.aim);
      _a.copy(f.aim).sub(f.pos);
      for (let i = -1; i <= 1; i++) {
        _b.copy(_a)
          .applyAxisAngle(UP, i * 0.13)
          .add(f.pos);
        _c.copy(f.pos).addScaledVector(f.face, 4);
        this.squad.launch(_c, _b, f, 14, 'slug');
      }
      this.audio.mortar(clamp(1.2 - dist / 120, 0.3, 1), this.audio.panOf(f.pos.x, f.pos.z));
      this.fx.flash(_c.x, _c.y, _c.z, 9, 0.2, 3.2, 0.3, 0.12);
      for (let i = 0; i < 5; i++)
        this.fx.puff(_c.x, _c.y, _c.z, rand(-5, 5), rand(1, 6), rand(-5, 5), rand(0.6, 1.1), rand(1.2, 2.2), 0.3, 0.1, 0.08);
    }
    f.state = 'roam';
    f.t = 0;
    f.cool = rand(2.6, 3.8);
  }

  private pose(f: Foe) {
    const [body, eye, extra] = f.parts,
      t = TIME.value,
      k = smooth(0, 1, f.born);
    _m.lookAt(_a.copy(f.pos).add(f.face), f.pos, UP);
    _q.setFromRotationMatrix(_m);
    body.position.copy(f.pos);
    body.quaternion.copy(_q);
    body.scale.setScalar(k * (f.kind === 'brute' ? 1 : 1.25));
    if (f.kind === 'flanker') body.rotateZ(clamp((f.vel.x * f.face.z - f.vel.z * f.face.x) * -0.02, -1.1, 1.1)); // banks into its slide
    const glow = 1.1 + Math.sin(t * 5 + f.i) * 0.3 + f.hit * 3.5 + (f.state === 'aim' ? 2.5 : 0);
    eye.tint.setRGB(1.5 * glow, 0.12 * glow, 0.26 * glow);
    eye.position.copy(f.pos).addScaledVector(f.face, f.kind === 'brute' ? 2.2 : f.kind === 'turret' ? 1.2 : 1.1);
    eye.scale.setScalar(k * (f.kind === 'brute' ? 1.9 : f.kind === 'turret' ? 1.35 : 0.85));
    if (f.kind === 'turret') {
      extra.position.set(f.pos.x, f.pos.y - 3.1, f.pos.z);
      extra.scale.setScalar(k * 1.25);
    } else if (f.kind === 'brute') {
      extra.visible = f.sh > 0;
      extra.position.copy(f.pos);
      extra.quaternion.copy(_q);
      extra.scale.setScalar(k);
      const worn = f.sh / CFG.brutePlate; // darkens as it wears through, flares when struck
      extra.tint.setRGB(0.55 + worn * 0.6 + f.hit * 2.4, 0.4 + worn * 0.7 + f.hit * 1.1, 0.35 + worn * 0.7 + f.hit * 0.3);
    }
  }
}
