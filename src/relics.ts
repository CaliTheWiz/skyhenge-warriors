/* SKYHENGE WARRIORS / relics.ts
   The second skin of each skiff, earned by beating the Aether Warden in it: relics of whoever raised the islands.
     Kestrel    Stone Falcon    a falcon of layered stone feathers
     Scarab     Horned Beetle   its wing cases open when it charges
     Manta      Obsidian Ray    ripples through the air
     Orrery     Star Rings      a core hung inside turning rune rings
     Dragonfly  Glasswing       four aether wings on a jointed body
   A hull faces -z. Moving pieces are their own groups and are driven by `flex`. */
import * as THREE from 'three';
import { TAU, clamp, lerp } from './config';
import { GeoBatch, M, box, cyl, loft } from './world';
import { Yard, blade, inside, mottled, panel, sides } from './yard';
import type { ChassisId, Hull, HullMaterials } from './types';
import type { Chord } from './yard';

/* ---------- Kestrel ---------- */
function kestrel(mats: HullMaterials): Hull {
  const y = new Yard(mats),
    IVORY = 0xf4e6cb,
    CORAL = 0xe0603f,
    TEAL = 0x1f6f78,
    INK = 0x2d2a4a;
  y.piece(y.group, b => {
    loft(
      b.paint,
      [
        { z: -4.0, w: 0.16, h: 0.2, y: 0.16 },
        { z: -3.5, w: 0.46, h: 0.44, y: 0.2, p: 2.2 },
        { z: -2.7, w: 0.52, h: 0.46, y: 0.2, p: 2.2 },
        { z: -1.9, w: 0.6, h: 0.46, y: 0.14, p: 2.3 },
        { z: -0.8, w: 0.95, h: 0.6, y: 0.06, p: 2.4, drop: 0.85 },
        { z: 0.6, w: 0.86, h: 0.54, y: 0.06, p: 2.4, drop: 0.8 },
        { z: 1.9, w: 0.46, h: 0.34, y: 0.12 },
        { z: 2.6, w: 0.18, h: 0.16, y: 0.14 },
      ],
      16,
      mottled((i, a) => (a > 0.56 && a < 0.96 ? TEAL : (i === 0 || i === 1) && a > 0.12 && a < 0.42 ? CORAL : IVORY)),
    );
    // hooked beak and brow
    b.gold.add(new THREE.ConeGeometry(0.25, 0.72, 5), M(0, 0.1, -4.12, -1.85), 0xffffff);
    b.gold.add(new THREE.ConeGeometry(0.13, 0.46, 5), M(0, -0.1, -4.42, -2.75), 0xffffff);
    for (const k of sides) {
      blade(b.gold, 1.7, 0.24, 0.1, 0xffffff, M(k * 0.34, 0.44, -3.75, 0, k * 0.1, 0));
      b.glow.add(new THREE.OctahedronGeometry(0.13, 0), M(k * 0.42, 0.3, -3.5, 0, k * -0.3, 0, 0.6, 0.7, 1.7), 0xffffff);
      b.glow.add(box(0.05, 0.05, 1.5), M(k * 0.7, 0.42, -0.4, 0.05, k * 0.14, 0), 0xffffff);
      b.gold.add(new THREE.TorusGeometry(0.34, 0.07, 5, 12), M(k * 0.56, 0.02, 1.75), 0xffffff);
      y.vent(k, 0.56, 0.02, 1.8, 1);
    }
    // the core, sealed under a faceted crest
    loft(
      b.gem,
      [
        { z: -2.0, w: 0.05, h: 0.05, y: 0.55 },
        { z: -1.3, w: 0.36, h: 0.36, y: 0.56 },
        { z: -0.4, w: 0.42, h: 0.42, y: 0.56 },
        { z: 0.7, w: 0.06, h: 0.08, y: 0.6 },
      ],
      8,
      c => c.setHex(0xffffff),
    );
    b.gold.add(new THREE.TorusGeometry(0.5, 0.05, 5, 16), M(0, 0.55, -0.62, Math.PI / 2, 0, 0, 0.95, 2.5, 1), 0xffffff);
    // a crest of short feathers down the back
    for (let i = 0; i < 4; i++)
      blade(b.paint, 1.15 - i * 0.12, 0.34, 0.08, i % 2 ? IVORY : CORAL, M(0, 0.62 - i * 0.05, 0.35 + i * 0.42, 0.42));
  });
  const wings = sides.map(k => {
    const arm = y.hinge(k * 0.72, 0.18, -0.9);
    y.piece(arm, b => {
      panel(b.paint, k, [0, -0.5, 1.1, 0.24, 0], [1.75, 0.15, 1.25, 0.15, 0.12], IVORY, TEAL);
      b.gold.add(cyl(0.07, 0.1, 1.95, 6), M(k * 0.88, 0.07, -0.16, 0, k * -0.36, Math.PI / 2 - k * 0.07), 0xffffff);
      b.glow.add(box(1.5, 0.05, 0.07), M(k * 0.9, 0.15, 0.62, 0, k * -0.05, k * 0.05), 0xffffff);
      for (let i = 0; i < 4; i++) {
        const x = 0.2 + i * 0.46;
        blade(
          b.paint,
          1.9 + i * 0.12,
          0.62,
          0.06,
          i % 2 ? 0xe7d3ae : IVORY,
          M(k * x, 0.03 + i * 0.02, 0.6, 0, k * (0.06 + i * 0.07)),
        );
        blade(b.paint, 1.15, 0.5, 0.05, CORAL, M(k * (x + 0.05), 0.12 + i * 0.02, 0.42, 0, k * (0.06 + i * 0.07)));
      }
    });
    const hand = y.hinge(k * 1.72, 0.12, 0.35, arm);
    y.piece(hand, b => {
      b.gold.add(new THREE.OctahedronGeometry(0.2, 0), M(0, 0.02, -0.1), 0xffffff);
      for (let i = 0; i < 6; i++) {
        const a = k * (0.38 + i * 0.2);
        blade(b.paint, 2.15 + i * 0.13, 0.46, 0.06, i % 2 ? 0xe7d3ae : IVORY, M(0, i * 0.028, 0, 0, a), 0.12);
        blade(
          b.paint,
          0.7,
          0.24,
          0.045,
          i === 5 ? CORAL : TEAL,
          M(Math.sin(a) * (1.46 + i * 0.13), 0.07 + i * 0.028, Math.cos(a) * (1.46 + i * 0.13), 0, a),
          0.03,
        );
        if (i % 2) b.glow.add(box(0.04, 0.03, 1.0), M(Math.sin(a) * 0.8, 0.09 + i * 0.03, Math.cos(a) * 0.8, 0, a), 0xffffff);
      }
      blade(b.gold, 2.5, 0.2, 0.09, 0xffffff, M(0, 0.03, -0.1, 0, k * 1.5), 0.14, 0.2);
    });
    return { k, arm, hand };
  });
  const tail = y.hinge(0, 0.14, 2.1);
  y.piece(tail, b => {
    for (const k of sides)
      for (let i = 0; i < 3; i++)
        blade(
          b.paint,
          1.5 + i * 0.42,
          0.46,
          0.06,
          i === 2 ? CORAL : IVORY,
          M(k * (0.08 + i * 0.12), i * -0.025, 0, 0, k * (0.1 + i * 0.2)),
        );
    b.paint.add(box(0.2, 0.16, 0.5), M(0, 0.02, 0.1), INK);
  });
  return y.done([0.62, 0.0, -3.4], m => {
    const beat = Math.sin(m.t * 2.4) * 0.05 * (1 - m.boost);
    for (const w of wings) {
      const lean = m.steer * w.k;
      w.arm.rotation.z = w.k * (0.2 + beat + lean * 0.16 - m.boost * 0.3);
      w.arm.rotation.y = w.k * (m.boost * 0.24 - m.rise * 0.1);
      w.hand.rotation.y = w.k * (-0.12 - m.boost * 0.5 + lean * 0.14 + m.drift * 0.25); // folds back into a stoop
      w.hand.rotation.z = w.k * (0.1 + beat * 1.6 - m.boost * 0.06);
    }
    tail.rotation.set(-m.rise * 0.22, m.steer * 0.3, m.steer * -0.3);
    tail.scale.x = 1 - m.boost * 0.3 + m.drift * 0.45;
  });
}

/* ---------- Scarab ---------- */
function scarab(mats: HullMaterials): Hull {
  const y = new Yard(mats),
    JADE = 0x2c8068,
    DEEP = 0x1d4a4a,
    SAND = 0xd9b67c,
    DARK = 0x3a3340;
  y.piece(y.group, b => {
    loft(
      b.paint,
      [
        { z: -3.5, w: 0.5, h: 0.24, y: 0.02, p: 2.6 },
        { z: -3.1, w: 0.95, h: 0.42, y: 0.04, p: 2.8 },
        { z: -2.45, w: 1.05, h: 0.5, y: 0.08, p: 2.8 },
        { z: -2.2, w: 1.5, h: 0.74, y: 0.12, p: 2.7, drop: 0.7 },
        { z: -1.4, w: 1.72, h: 0.92, y: 0.12, p: 2.6, drop: 0.6 },
        { z: -1.1, w: 1.45, h: 0.66, y: 0.05, p: 2.6, drop: 0.8 },
        { z: 0.8, w: 1.5, h: 0.62, y: 0.05, p: 2.6, drop: 0.85 },
        { z: 2.2, w: 1.0, h: 0.5, y: 0.08, p: 2.4 },
        { z: 2.8, w: 0.45, h: 0.26, y: 0.1 },
      ],
      16,
      mottled((i, a) => (a > 0.54 && a < 0.98 ? SAND : i < 2 ? DEEP : i < 5 ? JADE : DARK)),
    );
    // the great forked horn, and a smaller one behind it
    const horn = (h: number, z: number, n: number, s: number) => {
      const at = (q: number) => new THREE.Vector3(0, h + q * q * 1.25 * s, z - q * 2.1 * s);
      for (let i = 0; i < n; i++) {
        const a = at(i / n),
          c = at((i + 1) / n),
          d = c.clone().sub(a),
          L = d.length(),
          thin = (q: number) => 0.27 * s * (1 - q * 0.72);
        b.gold.add(
          cyl(thin((i + 1) / n), thin(i / n), L * 1.08, 6),
          M((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2, Math.atan2(d.z, d.y)),
          0xffffff,
        );
      }
      return at(1);
    };
    const fork = horn(0.2, -3.2, 7, 1.15);
    horn(0.86, -2.1, 5, 0.66);
    for (const k of sides) {
      blade(b.gold, 1.05, 0.24, 0.12, 0xffffff, M(0, fork.y - 0.04, fork.z + 0.1, 0.62, Math.PI + k * 0.55));
      // mandibles, eyes, folded legs
      blade(b.gold, 1.25, 0.34, 0.12, 0xffffff, M(k * 0.5, -0.12, -3.3, 0, Math.PI - k * 0.34));
      b.gem.add(new THREE.OctahedronGeometry(0.3, 1), M(k * 0.86, 0.2, -3.0), 0xffffff);
      b.glow.add(box(0.05, 0.34, 0.1), M(k * 1.02, 0.52, -1.95, 0, 0, k * -0.5), 0xffffff);
      for (let i = 0; i < 3; i++) {
        const a = 1.25 - i * 0.3,
          z = -1.7 + i * 0.95;
        blade(b.gold, 1.25, 0.26, 0.13, 0xffffff, M(k * 1.05, -0.28, z, 0.28, k * a));
        blade(b.gold, 1.0, 0.2, 0.09, 0xffffff, M(k * (1.05 + Math.sin(a) * 1.12), -0.6, z + Math.cos(a) * 1.12, 0.22, k * 0.12));
      }
      b.gold.add(new THREE.TorusGeometry(0.42, 0.09, 5, 12), M(k * 0.62, 0.0, 2.72), 0xffffff);
      y.vent(k, 0.62, 0.0, 2.76, 0.95);
      blade(b.gold, 1.3, 0.34, 0.14, 0xffffff, M(k * 1.2, 0.0, 1.9, 0.1, k * 0.16));
    }
    // collar rim, and the core glowing under the cases
    b.gold.add(new THREE.TorusGeometry(1, 0.05, 5, 22, Math.PI), M(0, 0.14, -1.3, 0, 0, 0, 1.76, 0.95, 1.4), 0xffffff);
    b.gem.add(new THREE.IcosahedronGeometry(0.72, 1), M(0, 0.5, 0.2, 0, 0, 0, 1.15, 0.8, 1.7), 0xffffff);
    b.glow.add(box(0.1, 0.06, 2.6), M(0, 0.98, 0.5), 0xffffff);
  });
  const cases = sides.map(k => {
    const px = k * 0.3,
      py = 0.6,
      pz = -1.05,
      grp = y.hinge(px, py, pz),
      at = M(-px, 0.12 - py, 0.72 - pz, 0, 0, 0, 1.86, 1.2, 2.1);
    y.piece(grp, b => {
      const shell = new THREE.SphereGeometry(1, 8, 7, k > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI, 0, Math.PI * 0.54);
      b.paint.add(shell, at, JADE, { jitter: 0.12 });
      b.paint.add(inside(shell), M(-px, 0.1 - py, 0.72 - pz, 0, 0, 0, 1.78, 1.13, 2.03), DARK);
      // gold ribs over the shell, a seam down the middle, and a rune
      for (const q of [0.0, 0.52, 1.02]) {
        const rib = new THREE.TorusGeometry(1.01, q ? 0.018 : 0.03, 4, 14, Math.PI * 0.94).rotateZ(0.09).rotateY(Math.PI / 2);
        b.gold.add(rib, M(-px + k * 0.02, 0.12 - py, 0.72 - pz, 0, 0, -k * q, 1.86, 1.2, 2.1), 0xffffff);
      }
      const mark = (x: number, h: number, z: number, w: number, d: number) =>
        b.glow.add(box(w, 0.05, d), M(-px + k * x, h - py, z - pz, 0, 0, -k * 0.62), 0xffffff);
      for (let i = 0; i < 4; i++)
        // bands of gold across the back of the case, stepping down to the tail
        b.gold.add(
          new THREE.TorusGeometry(1, 0.016, 4, 12, Math.PI / 2 - 0.12).rotateZ(k > 0 ? 0.06 : Math.PI / 2 + 0.06),
          M(
            -px,
            0.12 - py,
            1.2 + i * 0.38 - pz,
            0,
            0,
            0,
            1.88 * Math.sqrt(1 - ((0.48 + i * 0.38) / 2.1) ** 2),
            1.22 * Math.sqrt(1 - ((0.48 + i * 0.38) / 2.1) ** 2),
            1,
          ),
          0xffffff,
        );
      mark(0.98, 1.17, 0.7, 0.1, 1.3);
      mark(1.12, 1.07, 0.35, 0.44, 0.1);
      mark(1.12, 1.07, 1.05, 0.44, 0.1);
    });
    const wing = y.hinge(k * 0.5, 0.62, -0.3);
    y.piece(wing, b => {
      blade(b.film, 4.3, 1.5, 0.03, 0xffffff, M(0, 0, 0, 0, k * 0.92), 0.2, 0.62);
      blade(b.film, 3.3, 1.1, 0.03, 0xd8ffe9, M(0, -0.08, 0.4, 0, k * 0.46), 0.05, 0.62);
      blade(b.gold, 4.0, 0.1, 0.05, 0xffffff, M(0, 0.03, -0.1, 0, k * 1.06), 0.2, 0.2);
    });
    return { k, grp, wing };
  });
  return y.done([1.0, -0.05, -3.2], m => {
    const open = clamp(m.boost, 0, 1.2),
      buzz = Math.sin(m.t * 74) * 0.2 * open;
    for (const c of cases) {
      c.grp.rotation.set(open * 0.34, c.k * open * 0.62, c.k * (0.02 + open * 0.42 + Math.sin(m.t * 1.6) * 0.012));
      c.wing.scale.setScalar(Math.max(0.001, open));
      c.wing.rotation.set(0, 0, c.k * (0.2 + buzz));
    }
  });
}

/* ---------- Manta ---------- */
function manta(mats: HullMaterials): Hull {
  const y = new Yard(mats),
    NIGHT = 0x4a4078,
    DEEP = 0x2b2450,
    PALE = 0xb9a8e6;
  y.piece(y.group, b => {
    loft(
      b.paint,
      [
        { z: -3.3, w: 0.42, h: 0.1, y: 0.0, p: 2.6 },
        { z: -2.8, w: 0.86, h: 0.24, y: 0.02, p: 2.5 },
        { z: -1.6, w: 1.12, h: 0.42, y: 0.06, p: 2.2, drop: 0.7 },
        { z: -0.2, w: 1.12, h: 0.46, y: 0.07, p: 2.1, drop: 0.7 },
        { z: 1.2, w: 0.72, h: 0.34, y: 0.06, p: 2.1, drop: 0.8 },
        { z: 2.3, w: 0.26, h: 0.2, y: 0.08 },
      ],
      16,
      mottled((i, a) => (a > 0.54 && a < 0.98 ? PALE : i % 2 ? NIGHT : DEEP)),
    );
    // a long sealed blister of aether, flush with the back
    loft(
      b.gem,
      [
        { z: -2.5, w: 0.05, h: 0.03, y: 0.26 },
        { z: -1.7, w: 0.34, h: 0.24, y: 0.36 },
        { z: -0.5, w: 0.36, h: 0.26, y: 0.42 },
        { z: 1.1, w: 0.04, h: 0.03, y: 0.38 },
      ],
      8,
      c => c.setHex(0xffffff),
    );
    for (const k of sides) {
      // the two curled horns that steer its food, or here, its aim
      blade(b.paint, 1.25, 0.42, 0.12, NIGHT, M(k * 0.72, 0.0, -2.7, 0, Math.PI - k * 0.12), -0.1);
      blade(b.gold, 0.95, 0.24, 0.09, 0xffffff, M(k * 0.86, -0.05, -3.6, 0, Math.PI + k * 0.34), 0.12);
      b.glow.add(new THREE.OctahedronGeometry(0.12, 0), M(k * 0.92, 0.12, -2.35, 0, 0, 0, 0.7, 0.6, 2), 0xffffff);
      b.gold.add(box(0.06, 0.05, 3.1), M(k * 0.46, 0.4, -0.7, 0.02, k * 0.05), 0xffffff);
      // gill slits
      for (let i = 0; i < 4; i++)
        b.glow.add(box(0.34, 0.04, 0.06), M(k * 0.82, 0.38 - i * 0.012, -0.9 + i * 0.3, 0, k * 0.35, k * -0.35), 0xffffff);
      y.vent(k, 0.62, 0.04, 1.5, 0.8);
      b.gold.add(new THREE.TorusGeometry(0.28, 0.05, 5, 12), M(k * 0.62, 0.04, 1.45), 0xffffff);
      blade(b.paint, 1.1, 0.3, 0.08, DEEP, M(k * 0.3, 0.2, 1.5, 0.3, k * 0.3, k * -0.5), 0.3);
    }
  });
  // each wing is three stretches that pass a wave along to the tip
  const chords: Chord[] = [
      [0, -2.2, 1.35, 0.3, 0],
      [1.25, -1.35, 1.6, 0.2, 0.02],
      [2.4, -0.05, 1.75, 0.12, 0.04],
      [3.6, 1.55, 2.15, 0.03, 0.06],
    ],
    wings = sides.map(k => {
      const joints: THREE.Group[] = [];
      let parent: THREE.Object3D = y.group,
        ox = 0;
      for (let i = 0; i < 3; i++) {
        const a = chords[i],
          c = chords[i + 1],
          j = y.hinge(k * (i ? a[0] - ox : 0.62), i ? 0 : 0.05, 0, parent),
          rel = (q: Chord): Chord => [q[0] - a[0], q[1], q[2], q[3], q[4]];
        y.piece(j, b => {
          const p = rel(a),
            q = rel(c);
          panel(b.paint, k, p, q, i === 1 ? DEEP : NIGHT, PALE);
          // glowing leading edge, gold trailing edge
          const edge = (z0: number, z1: number, h: number, to: GeoBatch, r: number) => {
            const L = Math.hypot(q[0], z1 - z0);
            to.add(box(L, r, r), M((k * q[0]) / 2, h, (z0 + z1) / 2, 0, Math.atan2(-(z1 - z0), k * q[0]), 0), 0xffffff);
          };
          edge(p[1], q[1], 0.03, b.glow, 0.075);
          edge(p[2], q[2], 0.02, b.gold, 0.06);
          for (let n = 0; n < 3 - i; n++)
            b.glow.add(
              new THREE.CylinderGeometry(0.1 - n * 0.02, 0.1 - n * 0.02, 0.04, 6),
              M(k * (0.35 + n * 0.28), p[3] * 0.86 - n * 0.02, lerp(p[1], p[2], 0.45) + n * 0.4),
              0xffffff,
            );
        });
        joints.push(j);
        parent = j;
        ox = a[0];
      }
      return { k, joints };
    });
  const tail: THREE.Group[] = [];
  let hold: THREE.Object3D = y.group;
  for (let i = 0; i < 6; i++) {
    const j = y.hinge(0, i ? 0 : 0.08, i ? 0.66 : 2.15, hold),
      r = 0.17 - i * 0.022;
    y.piece(j, b => {
      blade(b.paint, 0.9, r * 2.4, r, i % 2 ? NIGHT : DEEP, M(0, 0, 0), 0, 0.3);
      if (i === 5) blade(b.glow, 0.9, 0.3, 0.12, 0xffffff, M(0, 0, 0.5));
      else if (i % 2) b.gold.add(new THREE.TorusGeometry(r * 1.05, 0.03, 4, 8), M(0, 0, 0.28), 0xffffff);
    });
    tail.push(j);
    hold = j;
  }
  return y.done([0.34, -0.06, -3.9], m => {
    const deep = 0.16 + m.pace * 0.1 + m.boost * 0.08,
      w = m.t * (2.1 + m.pace * 1.3 + m.boost * 2);
    for (const s of wings)
      s.joints.forEach((j, i) => {
        j.rotation.z =
          s.k * (Math.sin(w - i * 0.95) * deep * (0.5 + i * 0.42) + (i ? 0.05 : -0.03) + m.steer * s.k * 0.09 - m.rise * 0.06);
      });
    tail.forEach((j, i) =>
      j.rotation.set(
        Math.sin(w * 0.9 - i * 0.6) * 0.07 + m.rise * 0.05,
        Math.sin(m.t * 1.7 - i * 0.5) * 0.09 + m.steer * -0.14 - m.turn * 0.03,
        0,
      ),
    );
  });
}

/* ---------- Orrery ---------- */
function orrery(mats: HullMaterials): Hull {
  const y = new Yard(mats),
    MARBLE = 0xefe6da,
    SLATE = 0x35406e;
  y.piece(y.group, b => {
    // the pointer of a great sundial, with the core caged behind it
    blade(b.gold, 3.9, 0.36, 0.16, 0xffffff, M(0, 0.1, -0.9, 0, Math.PI), 0.02, 0.24);
    b.gold.add(new THREE.TorusGeometry(0.3, 0.05, 5, 12), M(0, 0.1, -2.3), 0xffffff);
    b.glow.add(new THREE.OctahedronGeometry(0.13, 0), M(0, 0.12, -4.75, 0, 0, 0, 1, 1, 2.4), 0xffffff);
    for (const k of sides) {
      blade(b.paint, 2.5, 0.6, 0.18, MARBLE, M(k * 0.5, 0.08, -0.6, 0, Math.PI - k * 0.13), 0, 0.3);
      blade(b.paint, 1.7, 0.44, 0.14, MARBLE, M(k * 0.62, -0.18, 0.5, 0.1, k * 0.2), -0.1);
      b.gold.add(cyl(0.05, 0.05, 1.3, 5), M(k * 0.95, 0.06, 0.62, 0.2, 0, Math.PI / 2 - k * 0.2), 0xffffff);
      b.gold.add(cyl(0.2, 0.28, 0.5, 8), M(k * 0.92, 0.02, 0.95, Math.PI / 2), 0xffffff);
      y.vent(k, 0.92, 0.02, 1.2, 0.85);
    }
    for (let i = 0; i < 3; i++)
      b.gold.add(new THREE.TorusGeometry(0.93, 0.055, 5, 24), M(0, 0.1, 0, 0, (i * Math.PI) / 3, 0), 0xffffff);
    // a crescent moon for a rudder
    for (let i = 0; i < 9; i++) {
      const a = -1.15 + i * 0.2875,
        f = 1 - Math.abs(i - 4) / 5;
      b.paint.add(
        box(0.14 + f * 0.06, 0.4, 0.16 + f * 0.42),
        M(0, 0.1 + Math.sin(a) * 1.35, 0.85 + Math.cos(a) * 1.2, -a),
        i % 2 ? MARBLE : 0xdccfc0,
      );
    }
    b.glow.add(new THREE.OctahedronGeometry(0.17, 0), M(0, 0.1, 1.45, 0, 0, 0, 1, 1.6, 1), 0xffffff);
  });
  const heart = y.hinge(0, 0.1, 0);
  y.piece(heart, b => b.gem.add(new THREE.IcosahedronGeometry(0.74, 1), null, 0xffffff));
  const spark = y.hinge(0, 0.1, 0);
  y.piece(spark, b => b.glow.add(new THREE.OctahedronGeometry(0.34, 0), null, 0xffffff));
  // the outer ring of rune stones, and two gold ones inside it, each carrying a small moon
  const ring = (R: number, fill: (b: Record<keyof HullMaterials, GeoBatch>) => void) => {
    const tilt = y.hinge(0, 0.1, 0),
      spin = y.hinge(0, 0, 0, tilt);
    y.piece(spin, fill);
    return { tilt, spin, R };
  };
  const outer = ring(2.75, b => {
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU,
          at = (r: number, sx: number, sy: number, sz: number, to: GeoBatch, hex: number, z = 0) =>
            to.add(box(sx, sy, sz), M(Math.cos(a) * r, Math.sin(a) * r, z, 0, 0, a), hex, { jitter: 0.05 });
        if (i % 3 === 0) at(2.75, 0.5, 0.86, 0.54, b.gold, 0xffffff);
        else at(2.75, 0.34, 1.16, 0.42, b.paint, i % 2 ? MARBLE : 0xdccfc0);
        for (const z of sides) at(2.75, 0.07, 0.56, 0.04, b.glow, 0xffffff, z * (i % 3 === 0 ? 0.28 : 0.22));
      }
      b.gold.add(new THREE.TorusGeometry(2.56, 0.035, 4, 48), null, 0xffffff);
    }),
    mid = ring(2.12, b => {
      b.gold.add(new THREE.TorusGeometry(2.12, 0.06, 5, 44), null, 0xffffff);
      b.paint.add(new THREE.IcosahedronGeometry(0.24, 1), M(2.12, 0, 0), SLATE);
      b.gem.add(new THREE.IcosahedronGeometry(0.17, 0), M(-2.12, 0, 0), 0xffffff);
      for (let i = 0; i < 24; i++)
        b.gold.add(
          box(0.03, 0.14, 0.03),
          M(Math.cos((i / 24) * TAU) * 2.0, Math.sin((i / 24) * TAU) * 2.0, 0, 0, 0, (i / 24) * TAU + Math.PI / 2),
          0xffffff,
        );
    }),
    inner = ring(1.5, b => {
      b.gold.add(new THREE.TorusGeometry(1.5, 0.05, 5, 36), null, 0xffffff);
      b.paint.add(new THREE.IcosahedronGeometry(0.17, 1), M(0, 1.5, 0), 0xe0835a);
    });
  let wound = 0;
  return y.done([0.12, 0.1, -4.3], m => {
    wound += m.dt * (0.5 + m.pace * 2.2 + m.boost * 5);
    const T = m.t;
    outer.tilt.rotation.set(0.24 + m.rise * 0.3 + Math.sin(T * 0.6) * 0.05, m.steer * -0.55 - m.turn * 0.06, 0);
    outer.spin.rotation.z = wound * 0.55;
    mid.tilt.rotation.set(1.15 + Math.sin(T * 0.5) * 0.1, wound * 0.32, 0.35);
    mid.spin.rotation.z = -wound * 1.1;
    inner.tilt.rotation.set(0.6, -wound * 0.5, 0.9 + Math.sin(T * 0.7) * 0.1);
    inner.spin.rotation.z = wound * 1.7;
    heart.rotation.set(T * 0.5, T * 0.8, 0);
    spark.scale.setScalar(1 + Math.sin(T * 5) * 0.12 + m.boost * 0.6);
    outer.spin.scale.setScalar(1 + m.boost * 0.12);
  });
}

/* ---------- Dragonfly ---------- */
function dragonfly(mats: HullMaterials): Hull {
  const y = new Yard(mats),
    MOSS = 0x2f7a4d,
    DEEP = 0x174444,
    SAND = 0xe8d9b0;
  y.piece(y.group, b => {
    loft(
      b.paint,
      [
        { z: -3.35, w: 0.22, h: 0.22, y: 0.0 },
        { z: -3.0, w: 0.48, h: 0.42, y: 0.04 },
        { z: -2.45, w: 0.36, h: 0.32, y: 0.06 },
        { z: -2.1, w: 0.62, h: 0.58, y: 0.12, p: 2.4 },
        { z: -1.1, w: 0.84, h: 0.78, y: 0.16, p: 2.4, drop: 0.85 },
        { z: -0.2, w: 0.72, h: 0.62, y: 0.12, p: 2.3 },
        { z: 0.35, w: 0.36, h: 0.34, y: 0.08 },
      ],
      16,
      mottled((i, a) => (a > 0.56 && a < 0.96 ? SAND : i === 3 || i === 5 ? DEEP : MOSS)),
    );
    for (const k of sides) {
      b.gem.add(new THREE.IcosahedronGeometry(0.44, 1), M(k * 0.4, 0.18, -3.1, 0, 0, 0, 0.95, 1.05, 1.15), 0xffffff);
      b.gold.add(new THREE.TorusGeometry(0.44, 0.05, 5, 14), M(k * 0.36, 0.16, -2.84, 0, k * 0.5, 0), 0xffffff);
      blade(b.gold, 0.8, 0.12, 0.05, 0xffffff, M(k * 0.16, -0.12, -3.3, 0.2, Math.PI - k * 0.24)); // jaws
      b.glow.add(box(0.05, 0.05, 1.3), M(k * 0.56, 0.66, -1.05, 0.02, k * 0.1), 0xffffff);
      b.gold.add(box(0.1, 0.12, 1.6), M(k * 0.3, 0.84, -1.05, 0.03), 0xffffff);
      for (let i = 0; i < 3; i++)
        blade(b.gold, 1.05, 0.13, 0.07, 0xffffff, M(k * 0.42, -0.42, -1.9 + i * 0.55, 0.42, k * (0.55 - i * 0.14)), -0.15);
      b.gold.add(new THREE.TorusGeometry(0.24, 0.05, 5, 10), M(k * 0.52, 0.0, 0.12), 0xffffff);
      y.vent(k, 0.52, 0.0, 0.16, 0.72);
    }
    // the core sits in the hump between the wings
    b.gem.add(new THREE.IcosahedronGeometry(0.4, 1), M(0, 0.86, -1.05, 0, 0, 0, 0.72, 0.6, 1.9), 0xffffff);
  });
  const wings = sides.flatMap(k =>
    [0, 1].map(n => {
      const g = y.hinge(k * 0.42, 0.74, n ? -0.55 : -1.55);
      y.piece(g, b => {
        const L = n ? 3.7 : 4.1,
          at = M(0, 0, 0, 0, (k * Math.PI) / 2);
        blade(b.film, L, n ? 1.35 : 1.05, 0.025, n ? 0xd9ffd0 : 0xffffff, at, 0.1, 0.66);
        // gold vein along the leading edge, cross veins, and a bright cell near the tip
        b.gold.add(cyl(0.025, 0.07, L * 0.95, 5), M((k * L) / 2, 0.05, n ? -0.32 : -0.26, 0, 0, (k * -Math.PI) / 2), 0xffffff);
        for (let i = 0; i < 4; i++)
          b.gold.add(box(0.03, 0.03, 0.42 + i * 0.13), M(k * L * (0.22 + i * 0.15), 0.05, 0.05), 0xffffff);
        b.glow.add(box(0.42, 0.05, 0.13), M(k * L * 0.86, 0.1, -0.16), 0xffffff);
      });
      return { k, n, g };
    }),
  );
  const tail: THREE.Group[] = [];
  let hold: THREE.Object3D = y.group;
  for (let i = 0; i < 7; i++) {
    const j = y.hinge(0, i ? 0 : 0.1, i ? 0.72 : 0.3, hold),
      r = 0.27 - i * 0.014 + (i > 4 ? 0.05 : 0);
    y.piece(j, b => {
      b.paint.add(new THREE.CylinderGeometry(r * 0.86, r, 0.68, 8).rotateX(Math.PI / 2), M(0, 0, 0.34), i % 2 ? DEEP : MOSS, {
        jitter: 0.08,
      });
      b.gold.add(new THREE.TorusGeometry(r, 0.035, 4, 10), M(0, 0, 0.02), 0xffffff);
      if (i % 2 === 0) b.glow.add(box(0.05, 0.05, 0.4), M(0, r * 0.94, 0.34), 0xffffff);
      if (i === 6) {
        for (const k of sides) blade(b.gold, 0.9, 0.16, 0.06, 0xffffff, M(k * 0.1, 0, 0.6, 0, k * 0.34));
        b.glow.add(new THREE.OctahedronGeometry(0.15, 0), M(0, 0, 0.86, 0, 0, 0, 1, 1, 2), 0xffffff);
      }
    });
    tail.push(j);
    hold = j;
  }
  return y.done([0.3, -0.1, -3.7], m => {
    const flick = 0.09 + m.boost * 0.1;
    for (const w of wings) {
      const beat = Math.sin(m.t * 58 + w.n * 1.9) * flick;
      w.g.rotation.set(
        m.rise * 0.2,
        w.k * (w.n ? 0.2 - m.boost * -0.34 : -0.16 + m.boost * 0.3) * -1,
        w.k * ((w.n ? -0.02 : 0.27) + beat + m.steer * w.k * 0.12),
      );
    }
    tail.forEach((j, i) =>
      j.rotation.set(
        (i ? -0.035 : -0.04) + Math.sin(m.t * 1.8 - i * 0.5) * 0.02 + m.rise * 0.07 + m.boost * 0.035,
        m.steer * -0.09 - m.turn * 0.025 + Math.sin(m.t * 1.3 - i * 0.4) * 0.02,
        0,
      ),
    );
  });
}

export const RELICS: Record<ChassisId, (m: HullMaterials) => Hull> = {
  interceptor: kestrel,
  vanguard: scarab,
  phantom: manta,
  orrery,
  dragonfly,
};
