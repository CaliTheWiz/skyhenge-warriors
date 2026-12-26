/* SKYHENGE WARRIORS / yard.ts
   What every hull is built with: faceted solids, wing panels, and the Yard that sorts them into meshes by material. */
import * as THREE from 'three';
import { hash2, lerp, seeded } from './config';
import { SURFACE, TIME } from './textures';
import { Voxels, dressGeometry, glowOn } from './bake';
import { GeoBatch } from './world';
import type { Hull, HullMaterials, HullMotion, Part, Pod, RGB } from './types';

export type Paint = (c: THREE.Color, i: number, j: number) => void;
const _c = new THREE.Color(),
  _mid = new THREE.Vector3(),
  _u = new THREE.Vector3(),
  _w = new THREE.Vector3(),
  _n = new THREE.Vector3();
export const sides = [-1, 1] as const;

/** Adds a convex solid from corner points, turning every face outward. */
export function facets(
  b: GeoBatch,
  pts: THREE.Vector3[],
  faces: readonly (readonly [number, number, number])[],
  hex: number,
  vary = 0.08,
) {
  _mid.set(0, 0, 0);
  for (const p of pts) _mid.addScaledVector(p, 1 / pts.length);
  faces.forEach(([i, j, k], n) => {
    const p = pts[i],
      q = pts[j],
      r = pts[k];
    _n.crossVectors(_u.subVectors(q, p), _w.subVectors(r, p));
    _u.copy(p).add(q).add(r).divideScalar(3).sub(_mid);
    _c.setHex(hex).multiplyScalar(1 + (hash2(n + pts[0].x * 7, pts[1].z * 3) - 0.5) * 2 * vary);
    if (_n.dot(_u) >= 0) b.tri(p, q, r, _c);
    else b.tri(p, r, q, _c);
  });
}
/** A feather, horn or fin: a long faceted kite that starts at the origin and runs back along +z. */
export function blade(
  b: GeoBatch,
  length: number,
  width: number,
  thick: number,
  hex: number,
  at: THREE.Matrix4,
  bend = 0,
  belly = 0.36,
) {
  const z = length * belly,
    pts = [
      [0, 0, 0],
      [-width / 2, bend * 0.2, z],
      [width / 2, bend * 0.2, z],
      [0, thick + bend * 0.2, z * 0.9],
      [0, -thick * 0.5 + bend * 0.2, z * 0.9],
      [0, bend, length],
    ].map(([x, y, q]) => new THREE.Vector3(x, y, q).applyMatrix4(at));
  facets(
    b,
    pts,
    [
      [0, 1, 3],
      [0, 3, 2],
      [1, 5, 3],
      [3, 5, 2],
      [0, 4, 1],
      [0, 2, 4],
      [1, 4, 5],
      [4, 2, 5],
    ],
    hex,
  );
}
/** One stretch of a flat wing between two chords: x, leading z, trailing z, thickness and height at each end. */
export type Chord = readonly [x: number, lead: number, trail: number, thick: number, y: number];
export function panel(b: GeoBatch, k: number, a: Chord, c: Chord, top: number, under: number) {
  const ends = [a, c].map(([x, l, t, h, y]) => {
    const m = lerp(l, t, 0.38);
    return [
      new THREE.Vector3(k * x, y, l),
      new THREE.Vector3(k * x, y + h, m),
      new THREE.Vector3(k * x, y, t),
      new THREE.Vector3(k * x, y - h * 0.7, m),
    ];
  });
  const [p, q] = ends,
    pts = [...p, ...q];
  facets(b, pts, [[0, 1, 4], [1, 5, 4], [1, 2, 5], [2, 6, 5]], top); // prettier-ignore
  facets(b, pts, [[0, 4, 3], [3, 4, 7], [3, 7, 2], [2, 7, 6], [0, 3, 1], [1, 3, 2], [4, 5, 7], [5, 6, 7]], under); // prettier-ignore
}
/** The same skin facing the other way, for shells you can see the inside of. */
export function inside(g: THREE.BufferGeometry) {
  const f = g.toNonIndexed(),
    p = f.attributes.position.array;
  for (let i = 0; i < p.length; i += 9) for (let q = 0; q < 3; q++) [p[i + q], p[i + 3 + q]] = [p[i + 3 + q], p[i + q]];
  return f;
}

/** Collects one hull: `on(parent)` opens batches for a moving piece, `seal` turns them into meshes. */
export class Yard {
  readonly group = new THREE.Group();
  readonly pods: Pod[] = [];
  private readonly skin: THREE.Mesh[] = [];
  private readonly lamps: THREE.Mesh[] = [];
  private readonly mats: HullMaterials;
  private seed = 5;
  /** `patina` is for a hull whose paint and gold are patina materials: its creases, edges and glow are baked in done(). */
  constructor(
    mats: HullMaterials,
    private readonly patina = false,
  ) {
    this.mats = mats;
  }
  hinge(x = 0, y = 0, z = 0, parent: THREE.Object3D = this.group) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    parent.add(g);
    return g;
  }
  piece(parent: THREE.Object3D, fill: (b: Record<keyof HullMaterials, GeoBatch>) => void) {
    const batch = () => new GeoBatch(seeded(this.seed++), SURFACE.metal.scale),
      b = { paint: batch(), gold: batch(), gem: batch(), film: batch(), glow: batch() };
    fill(b);
    for (const k of ['paint', 'gold', 'gem', 'film', 'glow'] as const) {
      const g = b[k].build(true);
      if (!g.attributes.position.count) continue;
      const m = new THREE.Mesh(g, this.mats[k]);
      m.castShadow = k !== 'glow';
      m.receiveShadow = k === 'paint' || k === 'gold';
      if (k === 'film') m.renderOrder = 1;
      parent.add(m);
      if (k !== 'glow') this.skin.push(m);
      else this.lamps.push(m);
    }
  }
  /** Where aether runs out: a wisp that lengthens with speed. There are always two. */
  vent(k: number, x: number, y: number, z: number, size: number, parent: THREE.Object3D = this.group) {
    const grp = this.hinge(k * x, y, z, parent),
      geo = new THREE.ConeGeometry(0.33, 1, 12, 6, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    grp.scale.setScalar(size);
    const fm = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: TIME, uC: { value: new THREE.Color() }, uL: { value: 1 } },
      vertexShader: `
        uniform float uTime,uL;
        varying float vZ;
        varying vec3 vN,vV;
        void main(){
          vZ=position.z;
          vec3 p=position;
          p.xy*=1.+sin(uTime*21.+p.z*11.)*.12*p.z+.22*sin(p.z*3.14);
          p.z*=uL*(1.+sin(uTime*37.)*.04);
          p.xy+=vec2(sin(uTime*9.+p.z*2.4),cos(uTime*7.+p.z*2.))*.09*position.z*position.z*uL;
          vec4 m=modelViewMatrix*vec4(p,1.);
          vN=normalize(normalMatrix*normal);
          vV=normalize(-m.xyz);
          gl_Position=projectionMatrix*m;
        }
      `,
      fragmentShader: `
        uniform vec3 uC;
        varying float vZ;
        varying vec3 vN,vV;
        void main(){
          float f=abs(dot(normalize(vN),normalize(vV)));
          float q=max(1.-vZ,0.);
          gl_FragColor=vec4((uC*q*q*.62+vec3(.42)*pow(q,7.))*pow(f,1.6),1.);
        }
      `,
    });
    grp.add(new THREE.Mesh(geo, fm));
    this.pods.push({ grp, fm, s: k });
  }
  /** Shade where parts meet, sharp edges to wear, and the reach of the hull's own glowing strips, all at rest pose. */
  private bake() {
    const solid = this.skin.filter(m => m.material !== this.mats.film),
      soups = solid.map(placed),
      all = new Float32Array(soups.reduce((n, s) => n + s.length, 0)),
      lamps = this.lamps.flatMap(m => Array.from(placed(m)));
    let o = 0;
    for (const s of soups) {
      all.set(s, o);
      o += s.length;
    }
    const v = Voxels.around(all, 0.08);
    v.addTriangles(all);
    solid.forEach((m, i) => {
      if (m.material !== this.mats.paint && m.material !== this.mats.gold) return;
      dressGeometry(m.geometry, {
        edge: m.material === this.mats.gold ? 0.05 : 0.1,
        shade: v.shadeMesh(soups[i], undefined, 7),
        glow: glowOn(soups[i], lamps, 1.6),
      });
    });
  }
  done(gun: RGB, flex: (m: HullMotion) => void): Hull {
    flex({ t: 0, pace: 0, boost: 0, steer: 0, drift: 0, turn: 0, rise: 0, dt: 0 });
    this.group.updateMatrixWorld(true);
    if (this.patina) this.bake();
    const holo: Part[] = this.skin.map(m => [m.geometry, m.matrixWorld.clone()] as const);
    return { group: this.group, pods: this.pods, holo, gun, flex };
  }
}
/** Every corner of a mesh where it sits in the finished hull, as one flat list. */
const placed = (m: THREE.Mesh) => {
  const p = m.geometry.attributes.position.clone().applyMatrix4(m.matrixWorld);
  return p.array as Float32Array;
};
export const mottled =
  (pick: (i: number, a: number) => number): Paint =>
  (c, i, j) =>
    c.setHex(pick(i, (j + 1) / 16)).multiplyScalar(0.95 + hash2(i, j) * 0.1);
