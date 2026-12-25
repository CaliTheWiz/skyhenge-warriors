/* SKYHENGE WARRIORS / ordnance.ts
   The energy bomb and the charges that refill it: what they look like and how they move. The rules live in GameManager. */
import * as THREE from 'three';
import { CFG, TAU, clamp, damp, rand, seeded, smooth } from './config';
import { BARRELS, CHARGES, SHELLS } from './layout';
import { surfaceMaterial } from './textures';
import { GeoBatch, M, ObjectPool, PropBatch, cyl } from './world';
import type { VFXPool, WorldBuilder } from './world';
import type { Barrel, Bomb, Charge, ChassisConfig, Missile, Shell, Target } from './types';

const _to = new THREE.Vector3();
const CORE = new THREE.Color(0.42, 0.95, 3.6),
  SUN = new THREE.Color(4.2, 2.3, 0.6),
  STORM = new THREE.Color(1.3, 3.6, 0.7),
  HOOP = new THREE.Color(0.16, 0.5, 2.5),
  SEEK = new THREE.Color(1.2, 3.4, 3),
  ETHER = new THREE.Color(1.5, 3, 0.35);

export class BombBay {
  readonly fx: VFXPool;
  readonly bombs: ObjectPool<Bomb>;
  readonly charges: Charge[];
  readonly missiles: ObjectPool<Missile>;
  readonly barrels: Barrel[] = [];
  readonly shells: Shell[] = [];

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool) {
    this.fx = fx;
    const size = 4,
      spots = CHARGES.length + SHELLS.length + 1,
      glow = () => new THREE.MeshBasicMaterial({ fog: false }),
      seekers = CFG.missiles * 3,
      cores = new PropBatch(scene, new THREE.IcosahedronGeometry(1, 1), glow(), size + spots + seekers, { tint: true }),
      hoops = new PropBatch(scene, new THREE.TorusGeometry(1, 0.07, 5, 28), glow(), size * 2 + spots, { tint: true });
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
    }));
    const at = CHARGES.map(([x, z, under, up]) => new THREE.Vector3(x, world.ground(x, z, under) + up, z));
    at.push(new THREE.Vector3(world.gate.x, world.gate.y + 20, world.gate.z)); // the gap in the Sun Gate's crown
    this.missiles = new ObjectPool<Missile>(seekers, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      t: null,
      life: 0,
      body: prop(cores, SEEK),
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
    b.core.tint.copy(kind === 'sun' ? SUN : kind === 'storm' ? STORM : CORE);
    for (const h of b.hoops) h.tint.copy(kind === 'sun' ? SUN : kind === 'storm' ? STORM : HOOP);
    b.well = 0;
    b.t = target;
    b.life = CFG.bombLife;
    b.age = 0;
    b.core.visible = b.hoops[0].visible = b.hoops[1].visible = true;
  }
  douse(b: Bomb) {
    b.life = 0;
    b.core.visible = b.hoops[0].visible = b.hoops[1].visible = false;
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
      const size = b.kind === 'siege' ? 1.5 : b.kind === 'swarm' ? 0.8 : 1,
        pull = b.well > 0 && b.kind === 'sun' ? 2.7 * smooth(0, 0.5, b.well) : b.well > 0 ? 1 + (CFG.wellTime - b.well) * 1.6 : 1,
        k = (0.55 + smooth(0, 0.12, b.age) * 0.6 + Math.sin(b.age * 34) * 0.09) * size * pull;
      b.core.position.copy(b.p).addScaledVector(b.v, ahead);
      b.core.scale.setScalar(k);
      b.core.rotation.set(b.age * 9, b.age * 7, 0);
      for (let i = 0; i < 2; i++) {
        const h = b.hoops[i];
        h.position.copy(b.core.position);
        h.scale.setScalar(k * 1.75);
        h.rotation.set(b.age * (i ? 11 : -8), b.age * 9 + i * 1.6, 0);
      }
      for (let i = 0; i < 3; i++)
        this.fx.spark(
          b.p.x + rand(-0.8, 0.8),
          b.p.y + rand(-0.8, 0.8),
          b.p.z + rand(-0.8, 0.8),
          b.v.x * 0.12 + rand(-6, 6),
          b.v.y * 0.12 + rand(-6, 6),
          b.v.z * 0.12 + rand(-6, 6),
          rand(0.25, 0.6),
          rand(0.1, 0.24),
          0.9,
          1.9,
          4.6,
          0,
          1.5,
        );
    }
    for (const m of this.missiles.items) {
      if (m.life <= 0) continue;
      m.body.position.copy(m.p).addScaledVector(m.v, ahead);
      m.body.scale.setScalar(0.32);
      this.fx.spark(
        m.p.x,
        m.p.y,
        m.p.z,
        m.v.x * 0.1,
        m.v.y * 0.1,
        m.v.z * 0.1,
        rand(0.2, 0.45),
        rand(0.08, 0.17),
        1.1,
        3,
        2.7,
        0,
        1,
      );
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
  /** The detonation: two expanding shells, a hot flash, and sparks thrown the full width of the blast. */
  burst(p: THREE.Vector3, floor: number, R: number = CFG.bombBlast) {
    const fx = this.fx,
      big = R / CFG.bombBlast;
    fx.flash(p.x, p.y, p.z, 24 * big, 0.24, 1.6, 2.4, 4.4);
    fx.flash(p.x, p.y, p.z, 13 * big, 0.34, 3.4, 3.6, 4.2);
    fx.shock(p.x, p.y, p.z, R * 1.5, 0.5, 0.8, 1.6, 4.4, false);
    fx.shock(p.x, p.y, p.z, R * 0.9, 0.34, 2.6, 2.9, 4, false);
    if (p.y - floor < R) fx.shock(p.x, Math.max(floor + 0.6, p.y - 1), p.z, R * 1.8, 0.65, 0.6, 1.3, 3.6);
    fx.light(p.x, p.y + 1, p.z, 0x6fa4ff, 620, 0.6);
    for (let i = 0; i < 120; i++) {
      const a = rand(TAU),
        y = rand(-1, 1),
        h = Math.sqrt(1 - y * y),
        v = rand(18, 74) * big,
        hot = clamp(rand(-0.4, 1), 0, 1);
      fx.spark(
        p.x,
        p.y,
        p.z,
        Math.cos(a) * h * v,
        y * v,
        Math.sin(a) * h * v,
        rand(0.3, 0.9),
        rand(0.1, 0.28),
        1 + hot * 2.4,
        2 + hot * 1.4,
        4.6,
        8,
        2.6,
      );
    }
    for (let i = 0; i < 14; i++)
      fx.puff(p.x, p.y, p.z, rand(-20, 20), rand(-8, 14), rand(-20, 20), rand(0.6, 1.3), rand(1.2, 2.8), 0.34, 0.38, 0.62);
  }
}
