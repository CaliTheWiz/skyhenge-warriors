/* SKYHENGE WARRIORS / ordnance.ts
   The energy bomb and the charges that refill it: what they look like and how they move. The rules live in GameManager. */
import * as THREE from 'three';
import { CFG, TAU, clamp, damp, lerp, rand, seeded, smooth } from './config';
import { BARRELS, CHARGES, SHELLS } from './layout';
import { surfaceMaterial } from './textures';
import { GeoBatch, M, ObjectPool, PropBatch, cyl } from './world';
import type { VFXPool, WorldBuilder } from './world';
import type { Barrel, Bomb, Charge, ChassisConfig, Missile, Shell, Target } from './types';

const _to = new THREE.Vector3();
type BombKind = ChassisConfig['bomb'];
/** Every ship's bomb has colours of its own, from the moment it leaves to the burst. A new bomb gets a new row, a burst of
    its own in `burst` below, and sounds of its own in audio.ts. */
export const BOMBS: Record<BombKind, { core: THREE.Color; hoop: THREE.Color; spark: readonly [number, number, number]; light: number }> = {
  swarm: { core: new THREE.Color(0.5, 3.3, 3), hoop: new THREE.Color(0.2, 1.8, 1.7), spark: [0.6, 3, 2.8], light: 0x6fffe6 }, // Kestrel: teal
  siege: { core: new THREE.Color(3.8, 1.1, 0.25), hoop: new THREE.Color(2.4, 0.5, 0.1), spark: [3.6, 1.1, 0.3], light: 0xff7a3a }, // Scarab: ember
  well: { core: new THREE.Color(2.2, 0.8, 4.2), hoop: new THREE.Color(1, 0.3, 2.6), spark: [1.8, 0.8, 4.2], light: 0xa070ff }, // Manta: violet
  sun: { core: new THREE.Color(4.4, 3.6, 1.5), hoop: new THREE.Color(4.2, 2.3, 0.6), spark: [4.2, 3, 1], light: 0xffe08a }, // Orrery: white gold
  storm: { core: new THREE.Color(1.3, 3.6, 0.7), hoop: new THREE.Color(0.6, 2.4, 0.3), spark: [1.4, 3.8, 0.8], light: 0x9dff6a }, // Dragonfly: green
};
const _q = new THREE.Quaternion(),
  _z = new THREE.Vector3(0, 0, 1),
  _side = new THREE.Vector3();
const ROCK = new THREE.Color(0.2, 0.08, 0.05),
  CORE = new THREE.Color(0.42, 0.95, 3.6),
  HOOP = new THREE.Color(0.16, 0.5, 2.5),
  SEEK = new THREE.Color(1.2, 3.4, 3),
  ETHER = new THREE.Color(1.5, 3, 0.35);

export class BombBay {
  readonly fx: VFXPool;
  readonly world: WorldBuilder;
  readonly bombs: ObjectPool<Bomb>;
  readonly charges: Charge[];
  readonly missiles: ObjectPool<Missile>;
  readonly barrels: Barrel[] = [];
  readonly shells: Shell[] = [];

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool) {
    this.fx = fx;
    this.world = world;
    const size = 4,
      spots = CHARGES.length + SHELLS.length + 1,
      glow = () => new THREE.MeshBasicMaterial({ fog: false }),
      seekers = CFG.missiles * 3,
      cores = new PropBatch(scene, new THREE.IcosahedronGeometry(1, 1), glow(), size + spots + seekers, { tint: true }),
      hoops = new PropBatch(scene, new THREE.TorusGeometry(1, 0.07, 5, 28), glow(), size * 2 + spots, { tint: true }),
      rocks = new PropBatch(scene, new THREE.DodecahedronGeometry(1, 0), glow(), size, { tint: true }),
      darts = new PropBatch(scene, new THREE.ConeGeometry(0.3, 1.7, 4).rotateX(Math.PI / 2), glow(), seekers, { tint: true });
    const prop = (batch: PropBatch, tint: THREE.Color) => {
      const p = batch.add();
      p.tint.copy(tint);
      p.visible = false;
      return p;
    };
    this.bombs = new ObjectPool<Bomb>(size, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      t: null,
      life: 0,
      age: 0,
      kind: 'siege',
      well: 0,
      core: prop(cores, CORE),
      hoops: [prop(hoops, HOOP), prop(hoops, HOOP)],
      rock: prop(rocks, ROCK),
    }));
    const at = CHARGES.map(([x, z, under, up]) => new THREE.Vector3(x, world.ground(x, z, under) + up, z));
    at.push(new THREE.Vector3(world.gate.x, world.gate.y + 20, world.gate.z)); // the gap in the Sun Gate's crown
    this.missiles = new ObjectPool<Missile>(seekers, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      t: null,
      life: 0,
      body: prop(darts, SEEK),
    }));
    this.stock(scene, world);
    for (const s of this.shells) at.push(s.p.clone());
    this.charges = at.map((p, i) => {
      const shell = this.shells[i - (at.length - this.shells.length)] ?? null,
        c = { p, shell, away: 0, core: prop(cores, CORE), hoop: prop(hoops, HOOP) };
      c.core.position.copy(p);
      c.hoop.position.copy(p);
      return c;
    });
  }
  /** Ether barrels in loose clusters, and the cracked shells. */
  private stock(scene: THREE.Scene, world: WorldBuilder) {
    const rng = seeded(515),
      cage = new GeoBatch(rng, 0.42),
      husk = new GeoBatch(rng),
      total = BARRELS.reduce((n, b) => n + b[3], 0);
    for (const y of [-1.05, 0, 1.05])
      cage.add(new THREE.TorusGeometry(0.78, 0.11, 5, 12), M(0, y, 0, Math.PI / 2), 0xb98242, { jitter: 0.1 });
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * TAU;
      cage.add(cyl(0.08, 0.08, 2.3, 5), M(Math.cos(a) * 0.78, 0, Math.sin(a) * 0.78), 0x6d4a34);
    }
    // a hollow dome of blocks with gaps, so the glow inside leaks out
    for (let r = 0; r < 4; r++) {
      const el = [-0.35, 0.18, 0.66, 1.15][r],
        n = [9, 9, 7, 3][r];
      for (let k = 0; k < n; k++) {
        const a = ((k + (r % 2) * 0.5) / n) * TAU,
          w = ((TAU * Math.cos(el) * 2.9) / n) * 0.84;
        husk.add(
          new THREE.BoxGeometry(w, 1.42, 0.8),
          M(Math.sin(a) * Math.cos(el) * 2.9, Math.sin(el) * 2.9, Math.cos(a) * Math.cos(el) * 2.9, -el, a),
          [0xbfa58c, 0xa88f7c, 0xcab096][(rng() * 3) | 0],
          { rough: 0.24, ao: 0.2, moss: 0.4, jitter: 0.1 },
        );
      }
    }
    const cages = new PropBatch(scene, cage.build(), surfaceMaterial('metal', { vertexColors: true, metalness: 0.7 }), total, {
        shadow: true,
      }),
      ether = new PropBatch(scene, cyl(0.6, 0.6, 1.9, 9), new THREE.MeshBasicMaterial({ fog: false }), total, { tint: true }),
      husks = new PropBatch(scene, husk.build(), surfaceMaterial('stone', { vertexColors: true }), SHELLS.length, {
        shadow: true,
      });
    for (const [x, z, under, n] of BARRELS)
      for (let k = 0; k < n; k++) {
        const a = (k / n) * TAU + rng(),
          r = 2.2 + rng() * 1.2,
          px = x + Math.cos(a) * r,
          pz = z + Math.sin(a) * r,
          p = new THREE.Vector3(px, world.ground(px, pz, under) + 1.15, pz),
          b = { p, alive: true, fuse: -1, cage: cages.add(), core: ether.add() };
        b.cage.position.copy(p);
        b.cage.rotation.set((rng() - 0.5) * 0.16, rng() * TAU, (rng() - 0.5) * 0.16);
        b.core.position.copy(p);
        b.core.quaternion.copy(b.cage.quaternion);
        this.barrels.push(b);
      }
    for (const [x, z, under] of SHELLS) {
      const s = { p: new THREE.Vector3(x, world.ground(x, z, under) + 1.4, z), hp: CFG.shellHP, hit: 0, body: husks.add() };
      s.body.position.copy(s.p);
      s.body.rotation.y = rng() * TAU;
      this.shells.push(s);
    }
  }
  reset() {
    for (const b of this.bombs.items) this.douse(b);
    for (const m of this.missiles.items) this.spend(m);
    for (const c of this.charges) c.away = 0;
    for (const b of this.barrels) {
      b.alive = b.cage.visible = b.core.visible = true;
      b.fuse = -1;
    }
    for (const s of this.shells) {
      s.hp = CFG.shellHP;
      s.hit = 0;
      s.body.visible = true;
    }
  }
  spend(m: Missile) {
    m.life = 0;
    m.body.visible = false;
  }
  /** Sets a barrel off after a moment; a shorter fuse wins. */
  light(b: Barrel, fuse: number) {
    if (b.alive) b.fuse = b.fuse < 0 ? fuse : Math.min(b.fuse, fuse);
  }
  /** One of the Kestrel's seekers. */
  seek(from: THREE.Vector3, v: THREE.Vector3, target: Target | null) {
    const m = this.missiles.claim();
    m.p.copy(from);
    m.v.copy(v);
    m.t = target;
    m.life = 1.9;
    m.body.visible = true;
    return m;
  }
  launch(from: THREE.Vector3, dir: THREE.Vector3, extra: number, target: Target | null, kind: ChassisConfig['bomb']) {
    const b = this.bombs.claim();
    b.p.copy(from);
    b.v.copy(dir).multiplyScalar(CFG.bombSpeed * (kind === 'siege' ? 0.74 : kind === 'sun' ? 0.66 : 1) + extra);
    b.kind = kind;
    b.core.tint.copy(BOMBS[kind].core);
    for (const h of b.hoops) h.tint.copy(BOMBS[kind].hoop);
    b.well = 0;
    b.t = target;
    b.life = CFG.bombLife;
    b.age = 0;
    b.core.visible = b.hoops[0].visible = b.hoops[1].visible = b.rock.visible = false; // `update` shows what this kind is made of
  }
  douse(b: Bomb) {
    b.life = 0;
    b.core.visible = b.hoops[0].visible = b.hoops[1].visible = b.rock.visible = false;
  }
  /** Moves one bomb. It leans toward the target it was fired at, but far less than the cannon's bolts do. */
  fly(b: Bomb, dt: number) {
    b.life -= dt;
    b.age += dt;
    if (b.t && b.t.alive) {
      const sp = b.v.length();
      _to.copy(b.t.pos).sub(b.p).normalize().multiplyScalar(sp);
      b.v.lerp(_to, 1 - Math.exp(-3.5 * dt)).setLength(sp);
    }
    b.p.addScaledVector(b.v, dt);
  }
  take(c: Charge) {
    c.away = CFG.chargeBack;
    c.core.visible = c.hoop.visible = false;
  }
  update(dt: number, ahead: number, t: number) {
    for (const b of this.bombs.items) {
      if (b.life <= 0) continue;
      this.shape(b, ahead);
    }
    for (const m of this.missiles.items) {
      if (m.life <= 0) continue;
      // a seeker: a small dart corkscrewing in, so eight of them braid their trails
      const turn = m.life * 16 + m.p.x;
      _to.copy(m.v).normalize();
      _side.set(_to.z, 0, -_to.x).normalize().multiplyScalar(Math.cos(turn) * 0.9);
      _side.y += Math.sin(turn) * 0.9;
      m.body.position.copy(m.p).addScaledVector(m.v, ahead).add(_side);
      m.body.quaternion.setFromUnitVectors(_z, _to);
      m.body.scale.setScalar(1);
      const q = m.body.position;
      this.fx.spark(q.x, q.y, q.z, 0, 0, 0, rand(0.25, 0.4), 0.09, 1.1, 3, 2.7, 0, 0);
    }
    const throb = 0.75 + 0.25 * Math.sin(t * 3.2);
    for (const b of this.barrels) {
      if (!b.alive) continue;
      const k = b.fuse >= 0 ? 3 : throb;
      b.core.tint.copy(ETHER).multiplyScalar(k);
      b.core.scale.setScalar(b.fuse >= 0 ? 1.25 : 1);
    }
    for (const s of this.shells) {
      if (s.hp <= 0) continue;
      s.hit = damp(s.hit, 0, 12, dt);
      s.body.scale.setScalar(1 + s.hit * 0.07);
    }
    this.charges.forEach((c, i) => {
      if (c.away > 0) {
        c.away -= dt;
        if (c.away > 0) return;
        this.fx.shock(c.p.x, c.p.y, c.p.z, 6, 0.4, 0.5, 1.1, 3, false);
      }
      c.away = 0;
      c.core.visible = c.hoop.visible = true;
      const bob = Math.sin(t * 1.8 + i * 2) * 0.5;
      c.core.position.y = c.hoop.position.y = c.p.y + bob;
      const sealed = c.shell !== null && c.shell.hp > 0;
      c.hoop.visible = !sealed;
      c.core.scale.setScalar((sealed ? 1.9 : 1.05) + Math.sin(t * 5 + i) * 0.12);
      c.core.rotation.set(t * 1.1 + i, t * 1.6, 0);
      c.hoop.scale.setScalar(2.5);
      c.hoop.rotation.set(Math.sin(t * 0.9 + i) * 0.5, t * 1.4 + i, 0);
      if (Math.random() < dt * 9) {
        const a = rand(TAU);
        this.fx.spark(
          c.p.x + Math.cos(a) * 2.4,
          c.p.y + bob + rand(-1, 1),
          c.p.z + Math.sin(a) * 2.4,
          0,
          rand(1, 4),
          0,
          rand(0.5, 1.1),
          rand(0.07, 0.14),
          0.6,
          1.3,
          3.8,
          -1,
          0.5,
        );
      }
    });
  }
  /** A barrel going up: a green-gold gout, meant to be seen from across the arena. */
  gout(p: THREE.Vector3, floor: number) {
    const fx = this.fx,
      R = CFG.barrelBlast;
    fx.flash(p.x, p.y, p.z, 17, 0.22, 3, 3.4, 1);
    fx.shock(p.x, p.y, p.z, R * 1.4, 0.42, 1.6, 2.6, 0.5, false);
    if (p.y - floor < R) fx.shock(p.x, floor + 0.6, p.z, R * 1.6, 0.5, 1.8, 2.4, 0.5);
    fx.light(p.x, p.y + 1, p.z, 0xd8ff6a, 420, 0.5);
    for (let i = 0; i < 60; i++) {
      const a = rand(TAU),
        y = rand(-0.3, 1),
        h = Math.sqrt(1 - y * y),
        v = rand(14, 52);
      fx.spark(
        p.x,
        p.y,
        p.z,
        Math.cos(a) * h * v,
        y * v,
        Math.sin(a) * h * v,
        rand(0.3, 0.9),
        rand(0.1, 0.24),
        2.2 + rand(1.6),
        3,
        0.5,
        14,
        2.4,
      );
    }
    for (let i = 0; i < 8; i++)
      fx.puff(p.x, p.y, p.z, rand(-13, 13), rand(0, 12), rand(-13, 13), rand(0.6, 1.2), rand(1, 2.2), 0.5, 0.52, 0.3);
  }
  /** What each bomb is while it flies and while it hangs. None is another one recoloured:
      swarm  a small bright pod, gone in a blink as it opens
      siege  a lump of dark rock bound with two glowing bands, turning end over end and smoking
      well   a black speck inside a flat spinning disc of two rings, which widens as it pulls
      sun    a bright ball inside two slow tilted orbits, throwing off spikes of light
      storm  no body at all: a knot of arcs that never holds still */
  private shape(b: Bomb, ahead: number) {
    const p = b.core.position.copy(b.p).addScaledVector(b.v, ahead),
      [r, g, bl] = BOMBS[b.kind].spark,
      [h0, h1] = b.hoops,
      a = b.age,
      born = smooth(0, 0.12, a),
      fx = this.fx;
    h0.position.copy(p);
    h1.position.copy(p);
    b.rock.position.copy(p);
    if (b.kind === 'siege') {
      b.rock.visible = h0.visible = h1.visible = true;
      b.rock.scale.setScalar(1.45 * born);
      b.rock.rotation.set(a * 4.2, a * 2.7, 0);
      h0.scale.setScalar(1.5 * born);
      h1.scale.setScalar(1.5 * born);
      h0.rotation.copy(b.rock.rotation);
      h1.quaternion.setFromEuler(b.rock.rotation).multiply(_q.setFromAxisAngle(_side.set(1, 0, 0), Math.PI / 2)); // the second band crosses the first
      fx.puff(p.x, p.y, p.z, rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.7, 1.2), rand(1, 1.8), 0.28, 0.14, 0.1);
      fx.spark(p.x, p.y, p.z, rand(-4, 4), rand(-8, -1), rand(-4, 4), rand(0.4, 0.8), 0.18, r, g, bl, 24, 1);
    } else if (b.kind === 'swarm') {
      b.core.visible = true;
      b.core.scale.setScalar(0.75 * born);
      fx.spark(p.x, p.y, p.z, rand(-3, 3), rand(-3, 3), rand(-3, 3), 0.3, 0.12, r, g, bl, 0, 1.5);
    } else if (b.kind === 'well') {
      const wide = b.well > 0 ? 1 + (CFG.wellTime - b.well) * 2.4 : 1,
        spin = a * (b.well > 0 ? 17 : 9);
      b.core.visible = h0.visible = h1.visible = true;
      b.core.tint.setRGB(0.08, 0.02, 0.2);
      b.core.scale.setScalar(0.5 * born * (b.well > 0 ? 1.6 : 1));
      // both rings in one plane, tipped toward you a little: a disc, not a cage
      h0.rotation.set(1.15, 0, spin);
      h1.rotation.set(1.15, 0, -spin * 0.7);
      h0.scale.setScalar(2 * born * wide);
      h1.scale.setScalar(1.15 * born * wide);
      for (let i = 0; i < 2; i++) {
        // motes riding the disc inward
        const t = rand(TAU),
          d = rand(1.2, 2.6) * wide;
        fx.spark(p.x + Math.cos(t) * d, p.y + Math.sin(t) * d * 0.42, p.z + Math.sin(t) * d * 0.9, -Math.sin(t) * 14, 0, Math.cos(t) * 14, 0.3, 0.09, r, g, bl, 0, 3);
      }
    } else if (b.kind === 'sun') {
      const big = b.well > 0 ? 2.5 * smooth(0, 0.5, b.well) : 1;
      b.core.visible = h0.visible = h1.visible = true;
      b.core.scale.setScalar((0.8 + Math.sin(a * 9) * 0.05) * born * big);
      b.core.rotation.set(0, a * 2, 0);
      h0.rotation.set(Math.PI / 2 + 0.35, a * 1.3, 0);
      h1.rotation.set(Math.PI / 2 - 0.5, -a * 0.9, 0.6);
      h0.scale.setScalar(1.7 * born * big);
      h1.scale.setScalar(2.3 * born * big);
      // a spike of light straight out, a few a second
      if (Math.random() < 0.5) {
        const t = rand(TAU),
          u = rand(-1, 1),
          h = Math.sqrt(1 - u * u);
        for (let i = 1; i <= 5; i++) fx.spark(p.x, p.y, p.z, Math.cos(t) * h * i * 9 * big, u * i * 9 * big, Math.sin(t) * h * i * 9 * big, 0.3, 0.16 - i * 0.02, r, g, bl, 0, 1);
      }
    } else {
      // storm: a flickering spark at the heart, and two short arcs a frame between points picked afresh each time
      b.core.visible = Math.random() < 0.7;
      b.core.scale.setScalar(rand(0.2, 0.5) * born);
      for (let n = 0; n < 2; n++) {
        const t0 = rand(TAU),
          t1 = t0 + rand(1.5, 3.5),
          y0 = rand(-1.4, 1.4),
          y1 = rand(-1.4, 1.4);
        for (let i = 0; i <= 6; i++) {
          const k = i / 6,
            t = lerp(t0, t1, k),
            d = 1.5 + rand(-0.35, 0.35);
          fx.spark(p.x + Math.cos(t) * d, p.y + lerp(y0, y1, k) + rand(-0.3, 0.3), p.z + Math.sin(t) * d, 0, 0, 0, rand(0.06, 0.14), 0.2, r, g, bl, 0, 0);
        }
      }
    }
  }
  /** The detonation. Each bomb ends as a different event, not the same ball of light in another colour:
      siege  the plain big blast: a fireball, a ring along the ground, lumps of rock thrown out and dust left hanging
      well   nothing flies out. Everything falls in to a point, then two thin jets shoot up and down from it
      sun    no fireball: it goes out in straight rays, inside one flat ring
      storm  a bolt comes down out of the sky onto the spot, and it crackles
      swarm  if it hits before it opens, a small pop */
  burst(p: THREE.Vector3, floor: number, R: number = CFG.bombBlast, kind: BombKind = 'siege') {
    const fx = this.fx,
      big = R / CFG.bombBlast,
      [r, g, b] = BOMBS[kind].spark,
      ball = (out: THREE.Vector3) => {
        const a = rand(TAU),
          y = rand(-1, 1),
          h = Math.sqrt(1 - y * y);
        return out.set(Math.cos(a) * h, y, Math.sin(a) * h);
      };
    fx.light(p.x, p.y + 1, p.z, BOMBS[kind].light, kind === 'swarm' ? 300 : 620, kind === 'sun' ? 0.9 : 0.6);
    if (kind === 'well') {
      fx.flash(p.x, p.y, p.z, 7 * big, 0.3, r, g, b);
      fx.shock(p.x, p.y, p.z, R * 1.1, 0.4, r, g, b); // flat: the disc it was, let go
      for (let i = 0; i < 110; i++) {
        const d = ball(_to),
          far = rand(0.5, 1.1) * R;
        fx.spark(p.x + d.x * far, p.y + d.y * far, p.z + d.z * far, -d.x * far * 3.2, -d.y * far * 3.2, -d.z * far * 3.2, 0.3, rand(0.1, 0.22), r, g, b, 0, 0);
      }
      for (let i = 0; i < 70; i++) {
        const e = i % 2 ? 1 : -1,
          v = rand(40, 190);
        fx.spark(p.x + rand(-0.4, 0.4), p.y, p.z + rand(-0.4, 0.4), rand(-2, 2), e * v, rand(-2, 2), rand(0.35, 0.6), rand(0.12, 0.26), r + 1, g + 1, b, 0, 1.2);
      }
      return;
    }
    if (kind === 'sun') {
      fx.flash(p.x, p.y, p.z, 12 * big, 0.7, 4.4, 4, 3);
      fx.shock(p.x, p.y, p.z, R * 1.5, 0.7, r, g * 0.7, b * 0.4); // flat
      for (let n = 0; n < 14; n++) {
        const d = ball(_to);
        for (let i = 1; i <= 12; i++)
          fx.spark(p.x, p.y, p.z, d.x * i * 9 * big, d.y * i * 9 * big, d.z * i * 9 * big, 0.8, 0.26 - i * 0.012, r, g, b * (1 + i * 0.1), 0, 0.5);
      }
      return;
    }
    if (kind === 'storm') {
      fx.flash(p.x, p.y, p.z, 9 * big, 0.2, r, g, b);
      // the bolt: a crooked line from high above, drawn whole in one frame
      let x = p.x + rand(-14, 14),
        z = p.z + rand(-14, 14);
      const top = Math.min(p.y + 95, this.world.roof(p.x, p.z, p.y) - 1, this.world.lid > p.y ? this.world.lid : Infinity), // from the sky, or from whatever is overhead
        steps = 46;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        if (i % 4 === 0) {
          x = lerp(x, p.x, 0.35) + rand(-3.5, 3.5) * (1 - k);
          z = lerp(z, p.z, 0.35) + rand(-3.5, 3.5) * (1 - k);
        }
        // each mote is drawn stretched along the way it moves, so sent downward they join up into one crooked stroke
        fx.spark(lerp(x, p.x, k * k), lerp(top, p.y, k), lerp(z, p.z, k * k), rand(-4, 4), -34, rand(-4, 4), rand(0.2, 0.36), 0.62, r + 1.5, g + 1, b + 1.5, 0, 0);
      }
      for (let i = 0; i < 4; i++) {
        const d = ball(_to),
          far = rand(0.2, 0.8) * R;
        fx.flash(p.x + d.x * far, p.y + d.y * far, p.z + d.z * far, rand(3, 6), rand(0.1, 0.3), r, g, b);
      }
      for (let i = 0; i < 80; i++) {
        const d = ball(_to),
          v = rand(30, 110) * big;
        fx.spark(p.x, p.y, p.z, d.x * v, d.y * v, d.z * v, rand(0.12, 0.3), rand(0.06, 0.14), r, g, b, 0, 7);
      }
      return;
    }
    if (kind === 'swarm') {
      fx.flash(p.x, p.y, p.z, 12 * big, 0.2, r, g, b);
      fx.shock(p.x, p.y, p.z, R * 0.8, 0.3, r, g, b, false);
      for (let i = 0; i < 50; i++) {
        const d = ball(_to),
          v = rand(14, 50) * big;
        fx.spark(p.x, p.y, p.z, d.x * v, d.y * v, d.z * v, rand(0.3, 0.6), rand(0.08, 0.18), r, g, b, 6, 2.6);
      }
      return;
    }
    fx.flash(p.x, p.y, p.z, 24 * big, 0.24, r, g, b);
    fx.flash(p.x, p.y, p.z, 13 * big, 0.34, 4.2, 3.2, 2);
    fx.shock(p.x, p.y, p.z, R * 1.5, 0.5, r * 0.7, g * 0.7, b * 0.7, false);
    fx.shock(p.x, p.y, p.z, R * 0.9, 0.34, r, g * 1.6, b * 2, false);
    if (p.y - floor < R) fx.shock(p.x, Math.max(floor + 0.6, p.y - 1), p.z, R * 1.8, 0.65, r * 0.6, g * 0.6, b * 0.6);
    for (let i = 0; i < 90; i++) {
      const d = ball(_to),
        v = rand(18, 74) * big,
        hot = clamp(rand(-0.4, 1), 0, 1);
      fx.spark(p.x, p.y, p.z, d.x * v, d.y * v, d.z * v, rand(0.3, 0.9), rand(0.1, 0.28), r + hot * 0.6, g + hot * 1.6, b + hot * 1.2, 8, 2.6);
    }
    for (let i = 0; i < 18; i++) {
      // the rock it was
      const d = ball(_to),
        v = rand(14, 44) * big;
      fx.shard(p.x, p.y, p.z, d.x * v, Math.abs(d.y) * v + 6, d.z * v, rand(1.2, 2.2), rand(0.4, 1), 0.2, 0.09, 0.06);
    }
    for (let i = 0; i < 22; i++)
      fx.puff(p.x, p.y, p.z, rand(-20, 20), rand(-8, 14), rand(-20, 20), rand(0.6, 1.5), rand(1.2, 3), 0.42, 0.3, 0.24);
  }
}
