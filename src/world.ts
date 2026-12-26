/* SKYHENGE WARRIORS / world.ts
   The archipelago and everything ambient in it, plus the pre-allocated effect pools. */
import * as THREE from 'three';
import { CFG, GATE, PALETTE, TAU, clamp, damp, fbm, hash2, lerp, noise2, rand, seeded, smooth, wrapAngle, len } from './config';
import {
  DEEP,
  ECL,
  GL_NOISE,
  GL_SKY,
  SUN,
  SURFACE,
  TIME,
  billowMaterial,
  cloudSeaMaterial,
  lensFade,
  mistMaterial,
  skyMaterial,
  draftMaterial,
  lavaMaterial,
  surfaceMaterial,
  waterfallMaterial,
} from './textures';
import { IslandLight, dressGeometry } from './bake';
import { CARVED, GL_ISLAND, PATINA, lightIsland, patinaMaterial } from './patina';
import { BARRELS, CRYSTALS, DRAFTS, ISLANDS, KEEPER, LINKS, RIVER_RINGS, SHELLS, TURRETS, riverA, riverB } from './layout';
import type {
  BatchOptions,
  Bolt,
  ChassisConfig,
  Collider,
  Draft,
  EnergyRing,
  Island,
  LaserGate,
  Part,
  ParticlePool,
  PoolableEntity,
  PropOptions,
  RGB,
  Random,
  ScenerySlot,
  Section,
  Soul,
  Target,
  Tree,
  Waterfall,
} from './types';
import type { AudioEngine } from './audio';
import type { PlayerSkiff } from './entities';
import type { GameManager } from './main';

/* ---------- scratch objects, reused so the frame loop allocates nothing ---------- */
export const _v1 = new THREE.Vector3(),
  _v2 = new THREE.Vector3(),
  _v3 = new THREE.Vector3();
export const _q1 = new THREE.Quaternion(),
  _m1 = new THREE.Matrix4(),
  _e1 = new THREE.Euler();
export const UP = new THREE.Vector3(0, 1, 0);
/** Integrates angular velocity into a quaternion without allocating. */
export const spinQuat = (q: THREE.Quaternion, wx: number, wy: number, wz: number, dt: number) => {
  const hx = wx * dt * 0.5,
    hy = wy * dt * 0.5,
    hz = wz * dt * 0.5,
    { x, y, z, w } = q;
  return q
    .set(x + hx * w + hy * z - hz * y, y + hy * w + hz * x - hx * z, z + hz * w + hx * y - hy * x, w - hx * x - hy * y - hz * z)
    .normalize();
};

/* =====================================================================
   GEOMETRY TOOLKIT
   ===================================================================== */
export const _c1 = new THREE.Color(),
  _c2 = new THREE.Color();
/** Box-projects UVs triangle by triangle along the dominant axis, so tiling maps never stretch down a wall. */
export function planarUV(g: THREE.BufferGeometry, scale: number) {
  const p = g.attributes.position.array,
    uv = new Float32Array((p.length / 3) * 2),
    a = _v1,
    b = _v2;
  for (let i = 0, o = 0; i < p.length; i += 9, o += 6) {
    a.set(p[i + 3] - p[i], p[i + 4] - p[i + 1], p[i + 5] - p[i + 2]);
    b.set(p[i + 6] - p[i], p[i + 7] - p[i + 1], p[i + 8] - p[i + 2]);
    a.cross(b);
    const x = Math.abs(a.x),
      y = Math.abs(a.y),
      z = Math.abs(a.z),
      U = y >= x && y >= z ? 0 : x > z ? 2 : 0,
      V = y >= x && y >= z ? 2 : 1;
    for (let k = 0; k < 3; k++) {
      uv[o + k * 2] = p[i + k * 3 + U] * scale;
      uv[o + k * 2 + 1] = p[i + k * 3 + V] * scale;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
/** Collects many small primitives into one flat-shaded, vertex-coloured mesh. */
export class GeoBatch {
  pos: number[];
  col: number[];
  rng: Random;
  scale: number;
  /** Set for meshes drawn with the patina shader: shade and moss then come from the bake, not from these vertex colours,
      and `gold` records which corners are gold. Random numbers are still drawn exactly as before, so the map doesn't shift. */
  patina = false;
  gold: number[] = [];

  constructor(rng: Random | null, scale = SURFACE.stone.scale) {
    this.pos = [];
    this.col = [];
    this.rng = rng || Math.random;
    this.scale = scale;
  }
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color, gold = 0) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i++) this.col.push(color.r, color.g, color.b);
    if (this.patina) this.gold.push(gold, gold, gold);
  }
  add(
    geo: THREE.BufferGeometry,
    mat: THREE.Matrix4 | null,
    color: THREE.ColorRepresentation,
    { rough = 0, ao = 0, jitter = 0.07, moss = 0, gold = 0 }: BatchOptions = {},
  ) {
    if (this.patina) ao = 0;
    const g = geo.index ? geo.toNonIndexed() : geo,
      p = g.attributes.position;
    g.computeBoundingBox();
    const size = g.boundingBox ?? new THREE.Box3(),
      y0 = size.min.y,
      yh = Math.max(size.max.y - y0, 1e-4);
    const V = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      K = [0, 0, 0];
    const base = new THREE.Color(color),
      mossC = new THREE.Color(0x8d8a3f),
      n = new THREE.Vector3();
    for (let i = 0; i < p.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        const v = V[k].fromBufferAttribute(p, i + k);
        K[k] = 1 - ao * (1 - clamp((v.y - y0) / yh, 0, 1));
        if (mat) v.applyMatrix4(mat);
        if (rough) {
          // same point -> same offset, so no cracks
          const a = Math.round(v.x * 40),
            b = Math.round(v.y * 40),
            c = Math.round(v.z * 40);
          v.x += (hash2(a + c * 1.7, b) - 0.5) * rough;
          v.y += (hash2(b + a, c) - 0.5) * rough;
          v.z += (hash2(c, a + b * 2.3) - 0.5) * rough;
        }
      }
      n.crossVectors(_v1.subVectors(V[1], V[0]), _v2.subVectors(V[2], V[0])).normalize();
      const t = 1 + (this.rng() - 0.5) * 2 * jitter;
      _c1.copy(base);
      if (moss && n.y > 0.55) {
        const m = moss * (0.5 + this.rng() * 0.5);
        if (!this.patina) _c1.lerp(mossC, m);
      }
      for (let k = 0; k < 3; k++) {
        this.pos.push(V[k].x, V[k].y, V[k].z);
        this.col.push(_c1.r * t * K[k], _c1.g * t * K[k], _c1.b * t * K[k]);
      }
      if (this.patina) this.gold.push(gold, gold, gold);
    }
    return this;
  }
  build(wire?: boolean) {
    const g = new THREE.BufferGeometry();
    if (wire) {
      const b = new Float32Array(this.pos.length);
      for (let i = 0; i < b.length; i += 9) b[i] = b[i + 4] = b[i + 8] = 1;
      g.setAttribute('aBary', new THREE.BufferAttribute(b, 3));
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    planarUV(g, this.scale);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    if (this.patina) g.userData.gold = Float32Array.from(this.gold);
    this.pos.length = this.col.length = this.gold.length = 0;
    return g;
  }
}
/** Welds geometries that share a material into one, each with its own placement, so they cost one draw. */
export function weld(parts: readonly Part[], names = ['position', 'normal']) {
  const g = new THREE.BufferGeometry(),
    flat = parts.map(([geo, at]) => {
      const q = geo.index ? geo.toNonIndexed() : geo.clone();
      if (at) q.applyMatrix4(at);
      return q;
    });
  for (const k of names) {
    const size = flat[0].attributes[k].itemSize,
      a = new Float32Array(flat.reduce((s, q) => s + q.attributes[k].count, 0) * size);
    let o = 0;
    for (const q of flat) {
      a.set(q.attributes[k].array, o);
      o += q.attributes[k].array.length;
    }
    g.setAttribute(k, new THREE.BufferAttribute(a, size));
  }
  return g;
}

/* =====================================================================
   BATCHING
   ===================================================================== */
/** Fixed scenery sharing one material: a single multi-draw that still skips whatever is off screen. */
export function staticBatch(scene: THREE.Scene, geos: THREE.BufferGeometry[], mat: THREE.Material, shadow: boolean) {
  const m = new THREE.BatchedMesh(
    geos.length,
    geos.reduce((s, g) => s + g.attributes.position.count, 0),
    0,
    mat,
  );
  for (const g of geos) m.setMatrixAt(m.addInstance(m.addGeometry(g)), _m1.identity());
  m.castShadow = m.receiveShadow = !!shadow;
  m.frustumCulled = false; // pieces are culled one by one inside the batch
  scene.add(m);
  return m;
}
/** One prop: moves like any Object3D, plus a colour and the shader values its batch uploads. */
export class Prop extends THREE.Object3D {
  tint: THREE.Color;
  data: Record<string, Float32Array>;

  constructor(sizes: Record<string, number>) {
    super();
    this.tint = new THREE.Color();
    this.data = {};
    for (const k in sizes) this.data[k] = new Float32Array(sizes[k]);
  }
}
/** Moving props sharing one shape and material. Each prop is a plain Object3D the game moves as usual;
    sync() copies the visible ones into a single instanced draw. `tint` and `data` carry per-prop shader values. */
export class PropBatch {
  nodes: Prop[];
  sizes: Record<string, number>;
  data: [string, THREE.InstancedBufferAttribute, number][];
  mesh: THREE.InstancedMesh;

  static readonly all = new Set<PropBatch>();
  constructor(
    scene: THREE.Scene,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    max: number,
    { shadow = false, order = 0, tint = false, data = {} }: PropOptions = {},
  ) {
    this.nodes = [];
    this.sizes = data;
    this.data = [];
    const keys = Object.keys(data),
      g = keys.length ? geo.clone() : geo;
    for (const k of keys) {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(max * data[k]), data[k]).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(k, a);
      this.data.push([k, a, data[k]]);
    }
    const m = (this.mesh = new THREE.InstancedMesh(g, mat, max));
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    if (tint) tintsOf(m).setUsage(THREE.DynamicDrawUsage);
    m.castShadow = m.receiveShadow = shadow;
    m.frustumCulled = false;
    m.renderOrder = order;
    scene.add(m);
    PropBatch.all.add(this);
  }
  /** Adds a prop, optionally under a parent it should follow. */
  add(parent: THREE.Object3D | null = null) {
    const n = new Prop(this.sizes);
    if (parent) parent.add(n);
    this.nodes.push(n);
    return n;
  }
  sync() {
    const m = this.mesh;
    let n = 0;
    for (const o of this.nodes) {
      let up: THREE.Object3D | null = o;
      while (up && up.visible) up = up.parent;
      if (up) continue; // it or something it hangs from is hidden
      o.updateWorldMatrix(true, false);
      o.matrixWorld.toArray(m.instanceMatrix.array, n * 16);
      if (m.instanceColor) o.tint.toArray(m.instanceColor.array, n * 3);
      for (const [k, a, size] of this.data) a.array.set(o.data[k], n * size);
      n++;
    }
    m.visible = n > 0;
    if (!n) return;
    m.count = n;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    for (const [, a] of this.data) a.needsUpdate = true;
  }
  static syncAll() {
    for (const b of PropBatch.all) b.sync();
  }
}

/** Frees everything a scene object holds on the GPU: geometry, materials, every texture they reference
    (procedural CanvasTextures included), instance buffers and shadow maps. Safe on shared resources, since disposing twice does nothing. */
export function disposeObject(obj: THREE.Object3D): void {
  const texture = (v: unknown) => {
      if (v instanceof THREE.Texture) v.dispose();
    },
    material = (m: THREE.Material) => {
      for (const v of Object.values(m)) texture(v);
      if (m instanceof THREE.ShaderMaterial) for (const u of Object.values(m.uniforms)) texture(u.value);
      m.dispose();
    };
  obj.traverse(o => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) material(m);
    }
    if (o instanceof THREE.InstancedMesh || o instanceof THREE.BatchedMesh || o instanceof THREE.Light) o.dispose();
  });
  obj.removeFromParent();
  obj.clear();
}

/** Per-instance colours of a mesh, created white on first use. */
export function tintsOf(m: THREE.InstancedMesh): THREE.InstancedBufferAttribute {
  return (m.instanceColor ??= new THREE.InstancedBufferAttribute(new Float32Array(m.instanceMatrix.count * 3).fill(1), 3));
}
/** Fixed set of reusable objects. claim() hands out slots in turn, so the oldest is recycled when all are busy. */
export class ObjectPool<T extends PoolableEntity> {
  readonly items: readonly T[];
  private head = 0;
  constructor(
    readonly size: number,
    make: () => T,
  ) {
    this.items = Array.from({ length: size }, make);
  }
  /** Slot that the next claim() will use. */
  get next() {
    return this.head;
  }
  claim(): T {
    const it = this.items[this.head];
    this.head = (this.head + 1) % this.size;
    return it;
  }
  clear(): void {
    for (const it of this.items) it.life = 0;
  }
}

export const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')),
    new THREE.Vector3(sx, sy, sz),
  );
export const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);
export const cyl = (t: number, b: number, h: number, n = 8) => new THREE.CylinderGeometry(t, b, h, n);
/** Skins cross-sections {z,w,h,y,p,drop} into a closed hull; p is the superellipse exponent. */
export function loft(
  batch: GeoBatch,
  sections: readonly Section[],
  n: number,
  colour: (c: THREE.Color, i: number, j: number) => void,
  mat?: THREE.Matrix4,
) {
  const rings = sections.map(s =>
    Array.from({ length: n }, (_, j) => {
      const a = ((j + 0.5) / n) * TAU,
        c = Math.cos(a),
        k = Math.sin(a),
        e = 2 / (s.p || 2);
      const v = new THREE.Vector3(
        (s.x || 0) + s.w * Math.sign(c) * Math.abs(c) ** e,
        (s.y || 0) + s.h * (k < 0 ? s.drop || 1 : 1) * Math.sign(k) * Math.abs(k) ** e,
        s.z,
      );
      return mat ? v.applyMatrix4(mat) : v;
    }),
  );
  const c = new THREE.Color();
  for (let i = 0; i < rings.length - 1; i++)
    for (let j = 0; j < n; j++) {
      const a = rings[i][j],
        b = rings[i][(j + 1) % n],
        q = rings[i + 1][(j + 1) % n],
        d = rings[i + 1][j];
      colour(c, i, j);
      batch.tri(a, b, d, c);
      batch.tri(b, q, d, c);
    }
  for (const flip of [true, false]) {
    const ring = flip ? rings[0] : rings[rings.length - 1];
    const m = ring.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(1 / n);
    colour(c, flip ? 0 : rings.length - 2, 0);
    for (let j = 0; j < n; j++) {
      const a = ring[j],
        b = ring[(j + 1) % n];
      if (flip) batch.tri(m, b, a, c);
      else batch.tri(m, a, b, c);
    }
  }
}

/* =====================================================================
   WORLD BUILDER
   ===================================================================== */
export const STONE = [0xe3cdab, 0xd9bf9c, 0xcdb394, 0xead8ba];
/** The canyon floor is one square height map: samples per side, metres across, and the depths it plays between. */
const FLOOR = { n: 137, size: 1040, bed: -116, river: -137, rim: -46 };

export class WorldBuilder {
  scene: THREE.Scene;
  rng: () => number;
  colliders: Collider[];
  trees: Tree[];
  falls: Waterfall[];
  rings: EnergyRing[];
  /** Spots to leave clear: x, z, radius, and the height of the surface they are on. */
  keepouts: [number, number, number, number][];
  readonly islands: Island[];
  readonly drafts: Draft[];
  /** Openings in the cloud layer: x, z, radius. */
  readonly wells: THREE.Vector3[];
  private readonly wellR: number[];
  /** 0 while the clouds are sealed, 1 once they have torn open and the wind columns blow. */
  open = 1;
  opening = 1;
  readonly windU = { value: 1 };
  /** Set to 1 when something huge falls through the clouds: tears a hole that stays open. */
  tear = 0;
  /** Straight corridors through the canyon's rings: x, z, bearing, and the floor level inside. Nothing is built in them. */
  readonly lanes: [x: number, z: number, yaw: number, level: number][] = [];
  readonly bed = new Float32Array(FLOOR.n * FLOOR.n);
  /** The island being built, so the ruin kit knows which surface it stands on. Null means the canyon floor. */
  private on: Island | null = null;
  stoneMat: THREE.MeshStandardMaterial;
  turfMat: THREE.MeshStandardMaterial;
  cliffMat: THREE.MeshStandardMaterial;
  leafMat: THREE.MeshStandardMaterial;
  glyphMat: THREE.MeshBasicMaterial;
  ruinMat: THREE.MeshStandardMaterial;
  still: Record<ScenerySlot, THREE.BufferGeometry[]>;
  /** The showcase island's scenery, which is drawn with the patina materials and lit by its own bake. */
  private show: Record<ScenerySlot, THREE.BufferGeometry[]> = { turf: [], cliff: [], ruin: [], leaf: [], glyph: [] };
  /** Where terrain() and ruins() put what they make. */
  private bin!: Record<ScenerySlot, THREE.BufferGeometry[]>;
  /** Which island gets the showcase treatment. */
  static readonly SHOWCASE = 0;
  light!: IslandLight;
  /** What every patina material shares. Here so the look test can switch one layer off and show what it adds. */
  readonly patina = PATINA;
  skyMat!: THREE.ShaderMaterial;
  dome!: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
  envTargets!: THREE.WebGLRenderTarget[];
  env!: THREE.CubeTexture<unknown>[];
  sun!: THREE.DirectionalLight;
  hemi!: THREE.HemisphereLight;
  rim!: THREE.DirectionalLight;
  sunQ!: THREE.Quaternion;
  sunQi!: THREE.Quaternion;
  gate!: { x: number; y: number; z: number };
  gates!: LaserGate[];
  ringStones!: PropBatch;
  grassU!: { uSk: { value: THREE.Vector4 }; uWave: { value: THREE.Vector4 } };
  dustU!: { uTime: { value: number }; uEcl: { value: number }; uCam: { value: THREE.Vector3 }; uVel: { value: THREE.Vector3 } };

  readonly fog = new THREE.FogExp2(0x000000, 0.002);
  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.rng = seeded(20417);
    this.colliders = [];
    this.trees = [];
    this.falls = [];
    this.rings = [];
    this.keepouts = [];
    this.islands = ISLANDS.map(([x, z, R, base, rise, depth, kind, hole], i) => {
      const seed = i * 13.7 + 2.3,
        rim = Float32Array.from({ length: 257 }, (_, k) => {
          const a = (k / 256) * TAU;
          return R * (0.8 + 0.34 * fbm(Math.cos(a) * 1.5 + seed, Math.sin(a) * 1.5 + seed));
        });
      return { x, z, R, base, rise, depth, kind, hole, seed, reach: Math.max(...rim) ** 2, rim };
    });
    this.planLanes();
    this.carve();
    this.drafts = DRAFTS.map(([x, z, r, y1]) => ({ x, z, r, y0: Math.max(this.ground(x, z, CFG.seaY - 6), CFG.lavaY) - 1, y1 }));
    this.wells = this.drafts.map((d, i) => new THREE.Vector3(d.x, d.z, i ? 27 : 19));
    this.wellR = this.wells.map(w => w.z);
    this.wells.push(new THREE.Vector3(-225, -168, -60)); // where the Warden falls through
    this.sky();
    this.lights();
    this.planRings();
    for (const [x, z, , roam, under, fly] of CRYSTALS) if (fly === undefined) this.keep(x, z, roam + 9, under);
    for (const d of this.drafts) for (const isl of this.islands) this.keep(d.x, d.z, d.r + 4, isl.base + 30);
    for (const d of this.drafts) this.keep(d.x, d.z, d.r + 5, -90);
    this.keep(KEEPER[0], KEEPER[2], 48, -60);
    for (const [x, z, under] of TURRETS) this.keep(x, z, 4, under);
    for (const [x, z, under] of BARRELS) this.keep(x, z, 6, under);
    for (const [x, z, under] of SHELLS) this.keep(x, z, 5, under);
    this.planHazards();
    this.planFalls();
    for (const [x, z, r] of [
      [0, 180, 15],
      [0, 146, 10],
      [0, 4, 16],
      [0, -17, 21],
    ])
      this.keep(x, z, r, 40);
    this.stoneMat = surfaceMaterial('stone', { vertexColors: true });
    this.turfMat = surfaceMaterial('turf', { vertexColors: true });
    this.cliffMat = surfaceMaterial('cliff', { vertexColors: true });
    this.leafMat = surfaceMaterial('turf', { vertexColors: true }, lensFade, 'fade');
    this.glyphMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.55, 2.1, 1.85) });
    this.leafMat.name = 'leaf';
    this.ruinMat = surfaceMaterial('stone', { vertexColors: true }, lensFade, 'fade'); // ruins dissolve when they get between the lens and the skiff
    this.still = { turf: [], cliff: [], ruin: [], leaf: [], glyph: [] }; // finished scenery, waiting to be batched by material
    this.islands.forEach((isl, i) => {
      this.on = isl;
      this.bin = i === WorldBuilder.SHOWCASE ? this.show : this.still;
      this.terrain(isl);
      this.ruins(isl, i);
    });
    this.on = null;
    this.bin = this.still;
    this.bakeShowcase();
    this.canyon();
    this.grass();
    this.backdrop();
    this.cloudSea();
    this.waterfalls();
    this.banners();
    this.wind();
    staticBatch(scene, this.still.turf, this.turfMat, true);
    staticBatch(scene, this.still.cliff, this.cliffMat, true);
    staticBatch(scene, this.still.ruin, this.ruinMat, true);
    staticBatch(scene, this.still.leaf, this.leafMat, true);
    staticBatch(scene, this.still.glyph, this.glyphMat, false);
    this.still = { turf: [], cliff: [], ruin: [], leaf: [], glyph: [] };
    // the showcase island: the same four kinds of scenery, in the patina materials. They share two compiled shaders.
    const fine = { dirt: 0.55, bare: true };
    staticBatch(scene, this.show.turf, patinaMaterial('turf', {}, fine, null, 'still'), true);
    staticBatch(scene, this.show.cliff, patinaMaterial('cliff', {}, fine, null, 'still'), true);
    staticBatch(scene, this.show.ruin, patinaMaterial('stone', {}, { wear: 1, moss: 1, dirt: 1 }, lensFade, 'fade'), true);
    staticBatch(scene, this.show.leaf, patinaMaterial('turf', {}, { wear: 0, moss: 0, dirt: 0.3 }, lensFade, 'fade'), true);
    this.show = { turf: [], cliff: [], ruin: [], leaf: [], glyph: [] };
    this.dust();
    this.birds();
  }

  /* ---- the solid shape of the world, shared by the meshes and the physics ---- */
  radiusAt(isl: Island, ang: number) {
    const k = ((ang / TAU) % 1) * 256,
      q = k < 0 ? k + 256 : k,
      i = q | 0;
    return lerp(isl.rim[i], isl.rim[i + 1], q - i);
  }
  /** How far out a point is, from 0 in the middle to 1 at the rim. */
  private outAt(isl: Island, dx: number, dz: number, d2: number) {
    return Math.sqrt(d2) / this.radiusAt(isl, Math.atan2(dz, dx));
  }
  private topAt(isl: Island, x: number, z: number, out: number, d: number) {
    const t = isl.kind === 'shelf' ? smooth(1, 0.7, out) : smooth(1, 0.42, out);
    return (
      isl.base +
      isl.rise * t +
      (fbm(x * 0.055 + 40, z * 0.055 + 40) - 0.5) * 3.6 * t +
      (isl.hole ? smooth(isl.hole + 7, isl.hole, d) * 0.8 : 0)
    );
  }
  private bellyAt(isl: Island, out: number) {
    return isl.base - isl.depth * (1 - out ** 1.61) ** 1.15 - 0.6;
  }
  /** Top surface of one island, or its rim height past the edge. */
  islandHeight(isl: Island, x: number, z: number) {
    const dx = x - isl.x,
      dz = z - isl.z,
      d2 = dx * dx + dz * dz;
    return this.topAt(isl, x, z, Math.min(this.outAt(isl, dx, dz, d2), 1), Math.sqrt(d2));
  }
  /** Height of the canyon floor, on the same triangles that are drawn. */
  floor(x: number, z: number) {
    const { n, size } = FLOOR,
      u = clamp((x / size + 0.5) * (n - 1), 0, n - 1.001),
      v = clamp(((z - CFG.middle) / size + 0.5) * (n - 1), 0, n - 1.001),
      i = u | 0,
      j = v | 0,
      fu = u - i,
      fv = v - j,
      o = j * n + i,
      b = this.bed,
      h =
        fu + fv < 1
          ? b[o] + (b[o + 1] - b[o]) * fu + (b[o + n] - b[o]) * fv
          : b[o + n + 1] + (b[o + n] - b[o + n + 1]) * (1 - fu) + (b[o + 1] - b[o + n + 1]) * (1 - fv);
    return Math.max(h, CFG.lavaY);
  }
  /** The surface below a point: the highest one it is above, or has only just sunk into. Several can be stacked over the same spot. */
  ground(x: number, z: number, y: number) {
    let h = this.floor(x, z);
    for (const isl of this.islands) {
      const dx = x - isl.x,
        dz = z - isl.z,
        d2 = dx * dx + dz * dz;
      if (d2 >= isl.reach || d2 < isl.hole * isl.hole) continue; // most calls stop here for nearly every island
      const out = this.outAt(isl, dx, dz, d2);
      if (out >= 1) continue;
      const top = this.topAt(isl, x, z, out, Math.sqrt(d2));
      if (top <= h || (y < top && (y < top - (isl.hole ? 4 : 9) || y < (top + this.bellyAt(isl, out)) / 2))) continue;
      h = top;
    }
    return h;
  }
  /** The underside above a point, or Infinity under open sky. */
  roof(x: number, z: number, y: number) {
    let h = Infinity;
    for (const isl of this.islands) {
      const dx = x - isl.x,
        dz = z - isl.z,
        d2 = dx * dx + dz * dz;
      if (y > isl.base + isl.rise + 3 || d2 >= isl.reach || d2 < isl.hole * isl.hole) continue;
      const out = this.outAt(isl, dx, dz, d2);
      if (out >= 1) continue;
      const low = this.bellyAt(isl, out);
      if (low < h && y < (low + this.topAt(isl, x, z, out, Math.sqrt(d2))) / 2) h = low;
    }
    return h;
  }
  /** True inside rock. */
  solid(x: number, y: number, z: number) {
    if (y < CFG.seaY && y < this.floor(x, z)) return true;
    for (const isl of this.islands) {
      const dx = x - isl.x,
        dz = z - isl.z,
        d2 = dx * dx + dz * dz;
      if (y > isl.base + isl.rise + 3 || y < isl.base - isl.depth - 1 || d2 >= isl.reach || d2 < isl.hole * isl.hole) continue;
      const out = this.outAt(isl, dx, dz, d2);
      if (out < 1 && y > this.bellyAt(isl, out) && y < this.topAt(isl, x, z, out, Math.sqrt(d2))) return true;
    }
    return false;
  }
  /** True if nothing solid lies between two points. */
  sight(a: THREE.Vector3, b: THREE.Vector3) {
    const n = Math.ceil(a.distanceTo(b) / 7);
    for (let i = 1; i < n; i++) {
      const k = i / n;
      if (this.solid(lerp(a.x, b.x, k), lerp(a.y, b.y, k), lerp(a.z, b.z, k))) return false;
    }
    return true;
  }
  /** Metres from a point to the first rock or pillar along a direction, up to `far`. */
  span(p: THREE.Vector3, d: THREE.Vector3, far: number) {
    for (let s = 3; s < far; s += 2.5) {
      const x = p.x + d.x * s,
        y = p.y + d.y * s,
        z = p.z + d.z * s;
      if (this.solid(x, y, z) || this.inGate(x, y, z)) return s;
      if (s > 5)
        for (const c of this.colliders) if (y < c.top && y > c.low && (x - c.x) ** 2 + (z - c.z) ** 2 < c.r * c.r) return s;
    }
    return far;
  }
  /** Shuts the clouds at once, or starts them opening. */
  seal(shut: boolean, now = false) {
    this.opening = shut ? 0 : 1;
    if (shut || now) this.part(this.opening);
  }
  private part(k: number) {
    this.open = this.windU.value = k;
    this.wellR.forEach((r, i) => (this.wells[i].z = r * k - 60 * (1 - k)));
  }
  /** The highest you can fly: just under the clouds until they open. */
  get lid() {
    return this.open > 0.5 ? CFG.ceiling : CFG.lid;
  }
  /** Strength of the rising air at a point, 0 to 1, fading at the column's edge and top. */
  draftAt(x: number, y: number, z: number) {
    if (this.open < 0.6) return 0;
    for (const d of this.drafts) {
      if (y < d.y0 || y > d.y1) continue;
      const q = len(x - d.x, z - d.z);
      if (q < d.r) return smooth(d.r, d.r * 0.7, q) * smooth(d.y1, d.y1 - 18, y);
    }
    return 0;
  }
  /** Height to build at: the island in hand, or the canyon floor. */
  private lay(x: number, z: number) {
    return this.on ? this.islandHeight(this.on, x, z) : this.floor(x, z);
  }
  keep(x: number, z: number, r: number, under: number) {
    this.keepouts.push([x, z, r, this.ground(x, z, under)]);
  }
  free(x: number, z: number, r: number) {
    const y = this.lay(x, z),
      near = (h: number) => Math.abs(h - y) < 26;
    for (const k of this.keepouts) if (near(k[3]) && len(k[0] - x, k[1] - z) < k[2] + Math.max(r, -1)) return false;
    for (const c of this.colliders) if (near(c.low) && len(c.x - x, c.z - z) < c.r + r + 4.6) return false;
    for (const t of this.trees) if (near(t.low) && len(t.x - x, t.z - z) < 2.4 + Math.max(r, 0)) return false;
    return true;
  }
  /** An upright solid cylinder standing on the surface being built on. */
  collide(x: number, z: number, r: number, top: number, low = this.lay(x, z) - 3) {
    const c: Collider = { x, z, r, low, top, nm: 0, mono: false };
    this.colliders.push(c);
    return c;
  }

  planLanes() {
    const step = 4;
    for (const z of RIVER_RINGS.a)
      this.lanes.push([riverA(z), z, Math.atan2(riverA(z + step) - riverA(z - step), step * 2), FLOOR.river]);
    for (const x of RIVER_RINGS.b)
      this.lanes.push([x, riverB(x), Math.atan2(step * 2, riverB(x + step) - riverB(x - step)), FLOOR.river]);
  }
  /** 1 inside a lane, falling to 0 a few metres outside it. `pad` widens it. */
  private inLane([x0, z0, yaw]: [number, number, number, number], x: number, z: number, pad = 0) {
    const dx = x - x0,
      dz = z - z0,
      S = Math.sin(yaw),
      C = Math.cos(yaw);
    return smooth(25 + pad, 13 + pad, Math.abs(dx * C - dz * S)) * smooth(62 + pad, 46 + pad, Math.abs(dx * S + dz * C));
  }
  /** Shapes the canyon: broken ledges, two winding rivers, and walls that close it in under the clouds. */
  carve() {
    const { n, size, bed, river, rim } = FLOOR;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1) - 0.5) * size,
          z = (j / (n - 1) - 0.5) * size + CFG.middle;
        let h = bed + (fbm(x * 0.013 + 5, z * 0.013) - 0.5) * 30 + (fbm(x * 0.05 + 7, z * 0.05) - 0.5) * 9;
        h = lerp(h, Math.round(h / 7) * 7, 0.6);
        const a = Math.abs(x - riverA(z)) * 0.9,
          b = Math.abs(z - riverB(x)) * 0.9;
        h = lerp(h, river, Math.max(smooth(34, 13, a), smooth(30, 11, b)));
        for (const l of this.lanes) h = lerp(h, l[3], this.inLane(l, x, z));
        const r = len(x, z - CFG.middle) + (fbm(x * 0.02, z * 0.02 + 8) - 0.5) * 90;
        this.bed[j * n + i] = Math.min(lerp(h, rim, smooth(CFG.bounds - 25, CFG.bounds + 85, r)), rim);
      }
  }
  /** The canyon floor, its rivers, freestanding rock towers, and the pillars that hold up the shelves. */
  canyon() {
    const { n, size } = FLOOR,
      rng = this.rng,
      cell = size / (n - 1),
      at = (i: number, j: number) =>
        new THREE.Vector3((i / (n - 1) - 0.5) * size, this.bed[j * n + i], (j / (n - 1) - 0.5) * size + CFG.middle),
      basalt = new THREE.Color(0x6d5568),
      ledge = new THREE.Color(0x9a7470),
      scorched = new THREE.Color(0xd06a3a),
      c = new THREE.Color(),
      nrm = new THREE.Vector3(),
      part = 34; // cells per piece, so what is off screen is skipped
    for (let J = 0; J < n - 1; J += part)
      for (let I = 0; I < n - 1; I += part) {
        const b = new GeoBatch(rng, SURFACE.cliff.scale);
        for (let j = J; j < Math.min(J + part, n - 1); j++)
          for (let i = I; i < Math.min(I + part, n - 1); i++) {
            const p = at(i, j),
              q = at(i + 1, j),
              r = at(i, j + 1),
              s = at(i + 1, j + 1);
            for (const [u, v, w] of [
              [p, r, q],
              [q, r, s],
            ]) {
              nrm.crossVectors(_v1.subVectors(v, u), _v2.subVectors(w, u)).normalize();
              const y = (u.y + v.y + w.y) / 3;
              c.copy(basalt).lerp(ledge, smooth(0.86, 0.99, nrm.y) * 0.7);
              c.lerp(scorched, smooth(CFG.lavaY + 9, CFG.lavaY, y) * 0.75);
              c.multiplyScalar(1 + (rng() - 0.5) * 0.2);
              b.tri(u, v, w, c);
            }
          }
        this.still.cliff.push(b.build());
      }
    const lava = new THREE.Mesh(new THREE.PlaneGeometry(size - cell * 2, size - cell * 2), lavaMaterial());
    lava.rotation.x = -Math.PI / 2;
    lava.position.set(0, CFG.lavaY, CFG.middle);
    this.scene.add(lava);
    const b = new GeoBatch(rng, SURFACE.cliff.scale),
      rock = [0x7d6272, 0x8d6e74, 0x6a5266],
      tower = (x: number, z: number, r: number, foot: number, top: number, waist: number) => {
        // three rough drums, narrowest in the middle
        const h = top - foot,
          rs = [r * 1.35, r, r * waist, r * 1.12];
        for (let k = 0; k < 3; k++)
          b.add(cyl(rs[k + 1], rs[k], h / 3 + 0.4, 9), M(x, foot + (h * (k + 0.5)) / 3, z, 0, rng() * 6), rock[(rng() * 3) | 0], {
            rough: r * 0.3,
            jitter: 0.12,
            ao: k ? 0 : 0.35,
          });
        this.collide(x, z, r * 1.08, top, foot - 6);
      };
    for (const isl of this.islands) {
      if (isl.kind !== 'shelf') continue;
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * TAU + isl.seed,
          out = 0.62 + rng() * 0.16,
          d = this.radiusAt(isl, a) * out,
          x = isl.x + Math.cos(a) * d,
          z = isl.z + Math.sin(a) * d;
        if (
          this.floor(x, z) < CFG.lavaY + 3 ||
          this.lanes.some(q => this.inLane(q, x, z, 7) > 0) ||
          this.drafts.some(q => len(q.x - x, q.z - z) < q.r + 9)
        )
          continue;
        tower(x, z, 4 + rng() * 2.5, this.floor(x, z) - 3, this.bellyAt(isl, out) + 2, 0.72);
      }
    }
    for (let k = 0, made = 0; k < 400 && made < 30; k++) {
      const a = rng() * TAU,
        d = Math.sqrt(rng()) * (CFG.bounds - 10),
        x = Math.cos(a) * d,
        z = Math.sin(a) * d + CFG.middle,
        y = this.floor(x, z),
        r = 6 + rng() * 8;
      if (y < CFG.lavaY + 4 || y > -92 || this.lanes.some(q => this.inLane(q, x, z, r + 2) > 0) || !this.free(x, z, r + 6))
        continue;
      if (this.islands.some(i => i.kind === 'shelf' && len(i.x - x, i.z - z) < i.R + r + 8)) continue;
      made++;
      tower(x, z, r, y - 4, y + 22 + rng() * 40, 0.8);
    }
    this.still.cliff.push(b.build());
  }

  sky() {
    this.skyMat = skyMaterial();
    const geo = new THREE.SphereGeometry(10, 48, 32);
    this.dome = new THREE.Mesh(geo, this.skyMat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    this.scene.add(this.dome);
    this.scene.fog = this.fog;
  }
  environment(renderer: THREE.WebGLRenderer) {
    // image-based light from our own sky, one map per mood
    const pm = new THREE.PMREMGenerator(renderer),
      sc = new THREE.Scene(),
      d = new THREE.Mesh(this.dome.geometry, this.skyMat);
    d.frustumCulled = false;
    sc.add(d);
    this.skyMat.uniforms.uSun.value = 0;
    this.envTargets = [];
    this.env = [0, 1].map(e => {
      ECL.value = e;
      const rt = pm.fromScene(sc, 0.02, 0.1, 100);
      this.envTargets.push(rt);
      return rt.texture;
    });
    this.skyMat.uniforms.uSun.value = 1;
    pm.dispose();
    this.setEclipse(0);
  }
  /** One dial for the whole mood: dome, fog, sun, sky bounce, rim, reflections and rune colour all come from PALETTE. */
  setEclipse(e: number) {
    ECL.value = e;
    const a = PALETTE.golden,
      b = PALETTE.eclipse,
      f = this.fog,
      mix = (light: THREE.Color, k: 'sun' | 'sky' | 'ground' | 'rim') => light.lerpColors(_c1.set(a[k]), _c2.set(b[k]), e),
      n = (k: 'fog' | 'sunPower' | 'bounce' | 'rimPower' | 'reflect') => lerp(a[k], b[k], e);
    f.color.r = f.color.b = e;
    this.haze = n('fog');
    mix(this.sun.color, 'sun');
    this.sun.intensity = n('sunPower');
    mix(this.hemi.color, 'sky');
    mix(this.hemi.groundColor, 'ground');
    this.hemi.intensity = n('bounce');
    mix(this.rim.color, 'rim');
    this.rim.intensity = n('rimPower');
    if (this.glyphMat)
      this.glyphMat.color.setRGB(lerp(a.rune[0], b.rune[0], e), lerp(a.rune[1], b.rune[1], e), lerp(a.rune[2], b.rune[2], e));
    // the baked light is colourless: what the ground throws back and what the runes shed follow the mood
    PATINA.uPatSun.value.copy(this.sun.color).multiplyScalar(this.sun.intensity * 0.85);
    PATINA.uPatRune.value.setRGB(lerp(a.rune[0], b.rune[0], e), lerp(a.rune[1], b.rune[1], e), lerp(a.rune[2], b.rune[2], e)).multiplyScalar(1.7);
    const map = this.env[e > 0.5 ? 1 : 0];
    if (this.scene.environment !== map) this.scene.environment = map;
    this.scene.environmentIntensity = n('reflect') * (1 - 0.75 * Math.exp(-(((e - 0.5) * 8) ** 2))); // dips while the reflection map swaps
  }
  haze = 0.002;
  /** Called every frame with the lens position: how far under the clouds it is decides the haze and the light on the dome. */
  dive(y: number) {
    const k = smooth(CFG.seaY + 9, CFG.seaY - 9, y);
    DEEP.value = this.fog.color.g = k;
    this.fog.density = lerp(this.haze, 0.0042, k);
  }
  /** How thick the vapour is right at the lens, for the moment you punch through the layer. */
  veil(p: THREE.Vector3) {
    let open = 1;
    for (const w of this.wells) open = Math.min(open, smooth(w.z - 7, w.z + 6, len(p.x - w.x, p.z - w.y)));
    return Math.exp(-(((p.y - CFG.seaY) / 5) ** 2)) * open;
  }
  lights() {
    const s = (this.sun = new THREE.DirectionalLight(PALETTE.golden.sun, PALETTE.golden.sunPower));
    s.castShadow = true;
    s.shadow.mapSize.set(2048, 2048);
    const c = s.shadow.camera;
    c.left = c.bottom = -78;
    c.right = c.top = 78;
    c.near = 1;
    c.far = 420;
    s.shadow.bias = -0.0006;
    s.shadow.normalBias = 0.09;
    s.shadow.radius = 2.2;
    this.hemi = new THREE.HemisphereLight(0x8fa8ff, 0xb07a6a, 1.15);
    this.rim = new THREE.DirectionalLight(PALETTE.golden.rim, PALETTE.golden.rimPower);
    this.scene.add(s, s.target, this.hemi, this.rim, this.rim.target);
    this.sunQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(SUN, new THREE.Vector3(), UP));
    this.sunQi = this.sunQ.clone().invert();
  }
  followSun(p: THREE.Vector3, fx: number, fz: number) {
    // shadow box tracks the skiff, snapped to texels so edges don't crawl
    const texel = 156 / this.sun.shadow.mapSize.x;
    _v1.set(p.x + fx * 34, p.y - 8, p.z + fz * 34).applyQuaternion(this.sunQi);
    _v1.x = Math.round(_v1.x / texel) * texel;
    _v1.y = Math.round(_v1.y / texel) * texel;
    _v1.applyQuaternion(this.sunQ);
    this.sun.target.position.copy(_v1);
    this.sun.position.copy(_v1).addScaledVector(SUN, 210);
  }

  /** Cool light that always sits behind the scene as the lens sees it, so every silhouette gets a bright edge against the fog. */
  followRim(cam: THREE.Camera) {
    const m = cam.matrixWorld.elements,
      x = -m[8],
      z = -m[10],
      L = len(x, z) || 1;
    this.rim.target.position.copy(cam.position);
    this.rim.position.set(
      cam.position.x + (x / L) * 60 + (z / L) * 26,
      cam.position.y + 34,
      cam.position.z + (z / L) * 60 - (x / L) * 26,
    );
  }

  terrain(isl: Island) {
    const rng = this.rng,
      b = new GeoBatch(rng, SURFACE.turf.scale),
      u = new GeoBatch(rng, SURFACE.cliff.scale),
      seg = isl.R > 30 ? 60 : 40,
      rings = isl.R > 30 ? 17 : 11,
      cx = isl.x,
      cz = isl.z;
    const top = Array.from({ length: rings + 1 }, (_, i) =>
      Array.from({ length: seg }, (_, j) => {
        const a = ((j + (i % 2) * 0.5) / seg) * TAU,
          r = lerp(isl.hole, this.radiusAt(isl, a), Math.min((i / rings) ** 0.86, 0.9995));
        const x = cx + Math.cos(a) * r,
          z = cz + Math.sin(a) * r;
        return new THREE.Vector3(x, this.islandHeight(isl, x, z), z);
      }),
    );
    const depth = isl.depth,
      under = isl.R > 30 ? 9 : 6;
    const bot = Array.from({ length: under + 1 }, (_, i) =>
      Array.from({ length: seg }, (_, j) => {
        if (i === 0) return top[rings][j];
        const a = ((j + (rings % 2) * 0.5) / seg) * TAU,
          t = i / under,
          n = fbm(Math.cos(a) * 3.4 + isl.seed * 2, Math.sin(a) * 3.4 + t * 2.2);
        const r = Math.max(this.radiusAt(isl, a) * (1 - t) ** 0.62 * (0.8 + n * 0.42) + 0.3, isl.hole);
        return new THREE.Vector3(
          cx + Math.cos(a) * r,
          isl.base - depth * t ** 1.15 * (0.75 + n * 0.5) - 0.6,
          cz + Math.sin(a) * r,
        );
      }),
    );
    if (isl.hole) for (let k = 1; k <= 5; k++) bot.push(bot[under].map((p, j) => p.clone().lerp(top[0][j], k / 5))); // the shaft wall, back up to the rim
    const [, , , ro, de] = WorldBuilder.TURF[isl.kind],
      rock = new THREE.Color(ro),
      deep = new THREE.Color(de);
    const c = new THREE.Color(),
      n = new THREE.Vector3(),
      m = new THREE.Vector3();
    const face = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3, isTop: boolean) => {
      n.crossVectors(_v1.subVectors(q, p), _v2.subVectors(r, p)).normalize();
      m.copy(p)
        .add(q)
        .add(r)
        .multiplyScalar(1 / 3);
      if (isTop) this.turfColour(isl, m.x, m.y, m.z, n.y, c);
      else c.copy(rock).lerp(deep, smooth(isl.base - 1.5, isl.base - 1.5 - depth * 0.75, m.y));
      c.multiplyScalar(1 + (rng() - 0.5) * 0.16);
      (isTop ? b : u).tri(p, q, r, c);
    };
    const skin = (rows: THREE.Vector3[][], isTop: boolean) => {
      for (let i = 0; i < rows.length - 1; i++)
        for (let j = 0; j < seg; j++) {
          const k = (j + 1) % seg,
            a = rows[i],
            d = rows[i + 1];
          if (isTop && i % 2) {
            face(a[j], a[k], d[k], isTop);
            face(a[j], d[k], d[j], isTop);
          } else {
            face(a[j], a[k], d[j], isTop);
            face(a[k], d[k], d[j], isTop);
          }
        }
    };
    skin(top, true);
    skin(bot, false);
    this.bin[isl.kind === 'shelf' ? 'cliff' : 'turf'].push(b.build());
    this.bin.cliff.push(u.build());
  }
  /** Colour of an island's top at a point, as terrain() paints it. `up` is how level the ground is there. */
  private turfColour(isl: Island, x: number, y: number, z: number, up: number, c: THREE.Color) {
    const [ga, gb, sa] = WorldBuilder.TURF[isl.kind];
    c.setHex(ga).lerp(_c2.setHex(gb), smooth(0.32, 0.68, fbm(x * 0.045 + 9, z * 0.045)));
    return c.lerp(
      _c2.setHex(sa),
      Math.max(smooth(isl.base + 3.9, isl.base + 1.3, y) * (isl.kind === 'mid' ? 1 : 0.6), smooth(0.93, 0.82, up)),
    );
  }
  /** Grass, grass, sand, rock and deep rock for each kind of island. */
  private static readonly TURF = {
    mid: [0x9aa04a, 0x5f8a4c, 0xd9b27c, 0x9c7768, 0x54456b],
    sky: [0xb9b26a, 0x7fa07a, 0xe6d3b4, 0xb09aa8, 0x6d6396],
    shelf: [0x8d6e74, 0x745a6c, 0x9a7470, 0x7d6272, 0x5a4058],
  };
  /** Works out the showcase island's light once its scenery exists: shade for every corner of its ruins and trees, a map
      of how open the ground is, and the grid of bounced light. About a tenth of a second on a desktop. */
  private bakeShowcase() {
    const isl = this.islands[WorldBuilder.SHOWCASE],
      c = new THREE.Color(),
      soup = (list: THREE.BufferGeometry[]) => list.map(g => g.attributes.position.array),
      top = (x: number, z: number) => {
        const dx = x - isl.x,
          dz = z - isl.z,
          d2 = dx * dx + dz * dz;
        if (d2 >= isl.reach || d2 < isl.hole * isl.hole) return -Infinity;
        const out = this.outAt(isl, dx, dz, d2);
        return out < 1 ? this.topAt(isl, x, z, out, Math.sqrt(d2)) : -Infinity;
      };
    const light = (this.light = new IslandLight({
      x: isl.x,
      z: isl.z,
      half: Math.sqrt(isl.reach) + 4,
      low: isl.base - 4,
      high: isl.base + isl.rise + 44,
      ground: [isl.base - 2, isl.rise + 8],
      top,
      tint: (x, z, out) => {
        this.turfColour(isl, x, top(x, z), z, 1, c);
        out[0] = c.r;
        out[1] = c.g;
        out[2] = c.b;
      },
      solids: [...soup(this.show.ruin), ...soup(this.show.leaf)],
      runes: this.show.glyph.flatMap(g => Array.from(g.attributes.position.array)),
      sun: SUN,
    }));
    const t1 = performance.now(),
      blocks = light.voxels!;
    for (const g of this.show.ruin) dressGeometry(g, { edge: 0.6, shade: blocks.shadeMesh(g.attributes.position.array), gold: g.userData.gold });
    light.voxels = null; // several megabytes, and nothing needs it again
    this.still.glyph.push(...this.show.glyph);
    lightIsland(light);
    light.ms += performance.now() - t1;
  }

  /* ---- ruin kit ---- */
  stone() {
    return (this.bin === this.show ? CARVED.stone : STONE)[(this.rng() * STONE.length) | 0];
  }
  column(b: GeoBatch, x: number, z: number, h: number, r: number, broken: boolean) {
    const y = this.lay(x, z) - 0.5,
      o = { rough: 0.1, ao: 0.3, moss: 0.55 };
    b.add(box(r * 3.5, 0.9, r * 3.5), M(x, y + 0.45, z), this.stone(), o);
    b.add(box(r * 2.9, 0.6, r * 2.9), M(x, y + 1.2, z), this.stone(), o);
    let at = y + 1.5;
    const drums = Math.max(2, Math.round(h / 2.6));
    for (let i = 0; i < drums; i++) {
      const dh = h / drums,
        k = 1 - (0.16 * i) / drums,
        last = broken && i === drums - 1;
      b.add(
        cyl(r * (k - 0.02), r * k, dh * 0.97, 10),
        M(
          x + (this.rng() - 0.5) * 0.16,
          at + dh / 2,
          z + (this.rng() - 0.5) * 0.16,
          last ? 0.09 : 0,
          this.rng() * 6,
          last ? 0.1 : 0,
        ),
        this.stone(),
        { rough: last ? 0.5 : 0.1, ao: i ? 0.08 : 0.3, moss: 0.5 },
      );
      at += dh;
    }
    if (!broken) {
      b.add(cyl(r * 1.45, r * 0.84, 0.9, 10), M(x, at + 0.4, z), this.stone(), { ...o, gold: 1 }); // a gilded capital, where the patina shader draws it
      b.add(box(r * 3.1, 0.55, r * 3.1), M(x, at + 1.05, z), this.stone(), o);
    } else {
      const a = this.rng() * TAU,
        d = r * 3 + 1.4,
        fx = x + Math.cos(a) * d,
        fz = z + Math.sin(a) * d;
      b.add(cyl(r * 0.85, r * 0.85, 2, 10), M(fx, this.lay(fx, fz) + r * 0.55, fz, 0, a, Math.PI / 2), this.stone(), {
        rough: 0.2,
        ao: 0.25,
        moss: 0.5,
      });
    }
    this.collide(x, z, r * 1.35, at + 1);
    return at + 1.3;
  }
  monolith(b: GeoBatch, g: GeoBatch, x: number, z: number, h: number, r: number, dark = false) {
    const y = this.lay(x, z) - 0.6,
      spin = this.rng() * TAU,
      o = { rough: 0.16, ao: 0.28, moss: 0.6 };
    for (let i = 0; i < 3; i++) {
      const w = r * (3.5 - i * 0.62);
      b.add(box(w, 0.8, w), M(x, y + 0.4 + i * 0.75, z, 0, spin), this.stone(), o);
    }
    const lean = (this.rng() - 0.5) * 0.07,
      mat = M(x, y + 2.1 + h / 2, z, lean, spin, lean);
    b.add(cyl(r * 0.78, r * 1.12, h, 4), mat.clone().multiply(M(0, 0, 0, 0, Math.PI / 4)), dark ? 0x4a3d6b : 0xbfa58c, {
      rough: 0.3,
      ao: 0.35,
    });
    b.add(
      cyl(0.02, r * 0.78, r * 0.9, 4),
      mat.clone().multiply(M(0, h / 2 + r * 0.45, 0, 0, Math.PI / 4)),
      dark ? 0x5a4a80 : 0xcab096,
      {
        rough: 0.1,
        gold: 1, // and a gilded tip
      },
    );
    for (let s = 0; s < 4; s++) {
      // carved light-lines on every face
      const f = mat.clone().multiply(M(0, 0, 0, 0, (s * Math.PI) / 2));
      let yy = -h * 0.3;
      while (yy < h * 0.36) {
        const len = 0.8 + this.rng() * 1.1,
          k = lerp(1.12, 0.78, (yy + h / 2) / h) * r * 0.7071;
        const put = (w: number, hh: number, gx: number, gy: number, rz = 0) =>
            g.add(box(w, hh, 0.1), f.clone().multiply(M(gx, gy, k + 0.03, -0.02, 0, rz)), 0xffffff, { jitter: 0.3 }),
          side = this.rng() < 0.5 ? -1 : 1,
          kind = this.rng();
        if (kind < 0.3) {
          put(0.15, len, side * 0.3, yy + len / 2);
          put(0.55, 0.15, 0, yy + len * 0.3);
          put(0.34, 0.15, side * -0.1, yy + len * 0.75);
        } // branch
        else if (kind < 0.55) {
          put(0.15, len * 0.8, side * 0.22, yy + len / 2, side * 0.5);
          put(0.15, len * 0.8, side * -0.22, yy + len / 2, side * -0.5);
        } // chevron
        else if (kind < 0.8) {
          put(0.8, 0.15, 0, yy);
          put(0.15, len, side * -0.33, yy + len / 2);
          put(0.8, 0.15, 0, yy + len);
        } // gate
        else {
          put(0.22, 0.22, 0, yy + 0.1, 0.785);
          put(0.22, 0.22, 0, yy + 0.6, 0.785);
          put(0.22, 0.22, 0, yy + 1.1, 0.785);
        } // dots
        yy += len + 0.75;
      }
    }
    this.collide(x, z, r * 1.25, y + h + 3);
    this.colliders[this.colliders.length - 1].mono = true;
  }
  cypress(b: GeoBatch, x: number, z: number, h: number) {
    const y = this.lay(x, z) - 0.2,
      r = h * 0.13,
      tint = [0x3f6b4c, 0x4c7750, 0x35604c, 0x6b7f45][(this.rng() * 4) | 0];
    b.add(cyl(0.16, 0.26, h * 0.2, 5), M(x, y + h * 0.1, z), 0x6d4c41);
    const pr = [
      [0.02, 0.1],
      [0.72, 0.22],
      [1, 0.42],
      [0.8, 0.66],
      [0.42, 0.86],
      [0.02, 1],
    ].map(([a, t]) => new THREE.Vector2(a * r, t * h));
    b.add(
      new THREE.LatheGeometry(pr, 7),
      M(x, y, z, (this.rng() - 0.5) * 0.08, this.rng() * 6, (this.rng() - 0.5) * 0.08),
      tint,
      { rough: 0.34, ao: 0.45, jitter: 0.16 },
    );
    this.trees.push({ x, z, low: y, top: y + h, r: r * 0.8, cool: 0 });
  }
  spot(isl: Island, rmin: number, rmax: number, clear: number) {
    // rejection-sample a clear place on an island
    for (let i = 0; i < 40; i++) {
      const a = this.rng() * TAU,
        r = this.radiusAt(isl, a) * lerp(rmin, rmax, this.rng()),
        x = isl.x + Math.cos(a) * r,
        z = isl.z + Math.sin(a) * r;
      if (this.free(x, z, clear)) return [x, z];
    }
    return null;
  }
  ruins(isl: Island, i: number) {
    const b = new GeoBatch(this.rng),
      g = new GeoBatch(this.rng),
      leaf = new GeoBatch(this.rng, SURFACE.turf.scale * 2),
      rng = this.rng,
      sky = isl.kind === 'sky',
      shelf = isl.kind === 'shelf',
      big = i === 0;
    b.patina = this.bin === this.show;
    if (big) {
      this.sunGate(b, g);
      this.shaftRim(b, g, isl);
    }
    // colonnade arc with a surviving lintel or two
    const a0 = [2.45, 2.7, 2.2, 0.3, 2.9, -0.2, 1.5, 0.4, 0][i] ?? rng() * TAU,
      rad = isl.R * (big ? 0.66 : 0.56),
      n = big ? 9 : sky ? (isl.R > 28 ? 5 : 3) : 6;
    let prev = null;
    for (let k = 0; k < n; k++) {
      const a = a0 + (k - n / 2) * (big ? 0.2 : 0.3),
        x = isl.x + Math.cos(a) * rad,
        z = isl.z + Math.sin(a) * rad;
      if (!this.free(x, z, 0)) {
        prev = null;
        continue;
      }
      const broken = rng() < 0.42,
        topY = this.column(b, x, z, broken ? 2.5 + rng() * 4 : 9, 0.95, broken);
      if (prev && !broken && Math.abs(topY - prev[1]) < 2.4) {
        const dx = x - prev[0],
          dz = z - prev[2],
          L = len(dx, dz);
        b.add(
          box(L + 1.6, 1.3, 2.1),
          M(
            (x + prev[0]) / 2,
            (topY + prev[1]) / 2 + 0.5,
            (z + prev[2]) / 2,
            0,
            -Math.atan2(dz, dx),
            Math.atan2(topY - prev[1], L),
          ),
          this.stone(),
          { rough: 0.16, moss: 0.8 },
        );
      }
      prev = broken ? null : [x, topY, z];
    }
    for (let k = 0, m = big ? 5 : i === 1 ? 1 : sky ? (isl.R > 28 ? 6 : 2) : 3; k < m; k++) {
      const s = this.spot(isl, big ? 0.42 : 0.34, 0.8, sky ? 1 : 3);
      if (s)
        this.monolith(b, g, s[0], s[1], sky ? 15 + rng() * (isl.R > 28 ? 22 : 11) : 9 + rng() * 7, 2 + rng() * 0.6, sky || shelf); // the sky islands carry the tall dark spires
    }
    for (let k = 0, m = big ? 26 : shelf ? 0 : sky ? 4 : 13; k < m; k++) {
      const s = this.spot(isl, 0.5, 0.9, -2.6);
      if (s) this.cypress(leaf, s[0], s[1], 6 + rng() * 6.5);
    }
    for (let k = 0, m = big ? 44 : sky ? 7 : 20; k < m; k++) {
      const a = rng() * TAU,
        r = this.radiusAt(isl, a) * (0.25 + rng() * 0.68) + isl.hole * 0.3,
        x = isl.x + Math.cos(a) * r,
        z = isl.z + Math.sin(a) * r,
        s = 0.35 + rng() * 0.95;
      b.add(
        new THREE.DodecahedronGeometry(s, 0),
        M(x, this.lay(x, z) + s * 0.15, z, rng() * 6, rng() * 6, 0, 1, 0.7, 1),
        shelf ? 0x8d6e74 : rng() < 0.5 ? 0xbd9c86 : this.stone(),
        { rough: 0.2, ao: 0.2, moss: 0.6 },
      );
    }
    this.bin.ruin.push(b.build());
    if (leaf.pos.length) this.bin.leaf.push(leaf.build());
    if (g.pos.length) this.bin.glyph.push(g.build());
  }
  /** A worn kerb of carved blocks around the mouth of the shaft. */
  shaftRim(b: GeoBatch, g: GeoBatch, isl: Island) {
    const n = 18,
      R = isl.hole + 1.5;
    for (let k = 0; k < n; k++) {
      if (k % 6 === 4) continue; // a few have fallen in
      const a = ((k + 0.5) / n) * TAU,
        x = isl.x + Math.cos(a) * R,
        z = isl.z + Math.sin(a) * R,
        tall = k % 3 === 0,
        h = tall ? 2.7 : 1.4,
        y = this.lay(x, z) - 0.5,
        at = M(x, y + h / 2, z, 0, -a + Math.PI / 2 + ((k % 4) - 1.5) * 0.03);
      b.add(box(((TAU * R) / n) * 0.9, h, 2.4), at, this.stone(), { rough: 0.22, ao: 0.3, moss: 0.6 });
      for (const s of [-1, 1])
        g.add(box(tall ? 0.24 : 1.5, tall ? 1.5 : 0.2, 0.12), at.clone().multiply(M(0, 0.25, s * 1.22)), 0xffffff);
    }
  }
  /** Planned with the other rings, then lifted to its height once the ground under it is known. */
  gateRing!: EnergyRing;
  sunGate(b: GeoBatch, g: GeoBatch) {
    // the landmark: a colossal broken ring you can fly through
    const R = 21,
      cy = this.lay(0, 3.2) + 13.5,
      z = 3,
      n = 30;
    this.gate = { x: 0, y: cy, z };
    for (let i = 0; i < n; i++) {
      if (i >= 5 && i <= 9) continue; // the missing crown frames the Warden
      const a = ((i + 0.5) / n) * TAU,
        w = ((TAU * R) / n) * 0.95,
        d = i % 5 === 0 ? 6.4 : 5.2,
        off = i === 4 ? -0.12 : i === 10 ? 0.12 : 0;
      b.add(
        box(w, i % 5 === 0 ? 5.6 : 4.6, d),
        M(Math.cos(a) * R, cy + Math.sin(a) * R, z, 0, 0, a - Math.PI / 2 + off),
        this.stone(),
        { rough: 0.28, ao: 0.1, jitter: 0.05, moss: 0.5 },
      );
      for (const s of [-1, 1])
        g.add(
          box(w * 0.62, 0.22, 0.12),
          M(Math.cos(a) * (R - 0.6), cy + Math.sin(a) * (R - 0.6), z + s * (d / 2 + 0.03), 0, 0, a - Math.PI / 2 + off),
          0xffffff,
          { jitter: 0.1 },
        );
    }
    for (const s of [-1, 1]) {
      b.add(box(9, 3, 10), M(s * 18.5, this.lay(s * 18.5, z) + 0.6, z), this.stone(), { rough: 0.3, ao: 0.3, moss: 0.7 });
      b.add(box(6.5, 3, 8), M(s * 19, this.lay(s * 18.5, z) + 3, z), this.stone(), { rough: 0.3, moss: 0.5 });
      this.collide(s * 18.5, z, 4.4, this.lay(s * 18.5, z) + 6); // the ring above it has its own test
    }
    this.gateRing.y = cy;
  }

  /* ---- energy rings ---- */
  addRing(x: number, y: number, z: number, yaw: number, R: number, gate = false) {
    const ring: EnergyRing = {
      x,
      y,
      z,
      yaw,
      R,
      gate,
      nx: Math.sin(yaw),
      nz: Math.cos(yaw),
      cool: 0,
      side: 0,
      pulse: 0,
      disc: null,
      stone: null,
      glow: null,
    };
    this.rings.push(ring);
    return ring;
  }
  planRings() {
    for (const [i, j] of LINKS) {
      const a = this.islands[i],
        b = this.islands[j],
        dx = b.x - a.x,
        dz = b.z - a.z,
        L = len(dx, dz),
        t = Math.atan2(dz, dx);
      const ra = this.radiusAt(a, t),
        rb = this.radiusAt(b, t + Math.PI),
        m = (ra + (L - rb)) / 2 / L,
        x = a.x + dx * m,
        z = a.z + dz * m;
      // between islands at very different heights it rides higher, so the line through it clears the upper one
      this.addRing(x, lerp(a.base, b.base, 0.5) + 6 + Math.max(0, Math.abs(a.base - b.base) - 14), z, Math.atan2(dx, dz), 7.4);
    }
    for (const [x, z, yaw, level] of this.lanes) if (level === FLOOR.river) this.addRing(x, CFG.lavaY + 15, z, yaw, 7.4);
    this.gateRing = this.addRing(0, 0, 3, 0, 18, true);
  }
  planHazards() {
    this.gates = [];
    for (const [i, j, w] of [
      [2, 0, 1.05],
      [3, 0, -1.2],
      [4, 0, 1.3],
      [7, 0, -1.1],
    ]) {
      const a = this.islands[i],
        b = this.islands[j],
        dx = b.x - a.x,
        dz = b.z - a.z,
        L = len(dx, dz),
        t = Math.atan2(dz, dx),
        m = (this.radiusAt(a, t) + L - this.radiusAt(b, t + Math.PI)) / 2 / L;
      const x = a.x + dx * m,
        z = a.z + dz * m;
      const yaw = Math.atan2(dx, dz);
      this.gates.push({
        x,
        z,
        y: lerp(a.base, b.base, m) + 6,
        yaw,
        spin: w,
        nx: Math.sin(yaw),
        nz: Math.cos(yaw),
        ang: 0,
        side: 0,
        hit: false,
        cross: false,
        ring: null,
        rot: null,
      });
    }
  }
  /** Inside the stone of the Sun Gate's ring. `pad` narrows the test. */
  inGate(x: number, y: number, z: number, pad = 1.3) {
    const G = this.gate;
    if (Math.abs(z - G.z) > GATE.depth - pad) return false;
    const dx = x - G.x,
      dy = y - G.y;
    return Math.abs(len(dx, dy) - GATE.R) < GATE.half - pad && !(dy > 0 && Math.abs(dx) < dy * GATE.crown);
  }
  /** Each island gets a stream on whichever side is furthest from the flight lanes. */
  planFalls() {
    this.islands.forEach((isl, i) => {
      if (isl.kind === 'shelf' || (isl.kind === 'sky' && i % 2)) return;
      const lanes: number[] = [];
      for (const [a, b] of LINKS)
        if (a === i || b === i) {
          const o = this.islands[a === i ? b : a];
          lanes.push(Math.atan2(o.z - isl.z, o.x - isl.x));
        }
      if (!lanes.length) lanes.push(0);
      for (const g of this.gates)
        if (len(g.x - isl.x, g.z - isl.z) < isl.R + 30) lanes.push(Math.atan2(g.z - isl.z, g.x - isl.x));
      const score = (a: number) => Math.min(...lanes.map(l => Math.abs(wrapAngle(a - l)))),
        picks: number[] = [];
      for (let n = 0; n < (i === 0 ? 2 : 1); n++) {
        let best = 0,
          bs = -1;
        for (let k = 0; k < 48; k++) {
          const a = (k / 48) * TAU,
            q = Math.min(score(a), ...picks.map(p => Math.abs(wrapAngle(a - p)) * 0.5));
          if (q > bs) {
            bs = q;
            best = a;
          }
        }
        picks.push(best);
      }
      for (const a of picks) {
        const R = this.radiusAt(isl, a),
          c = Math.cos(a),
          s = Math.sin(a);
        const drop = isl.kind === 'sky' ? 58 : isl.base - CFG.seaY + 2; // the high ones blow away as spray before they land
        this.falls.push({ isl, a, R, c, s, x: isl.x + c * (R + 5), y: isl.base - drop, z: isl.z + s * (R + 5), drop });
        for (let k = 0.55; k < 1; k += 0.14) this.keep(isl.x + c * R * k, isl.z + s * R * k, 3.2, isl.base + 20);
      }
    });
  }
  buildRings() {
    const b = new GeoBatch(this.rng),
      n = 16;
    for (let i = 0; i < n; i++) {
      if (i === 6) continue;
      const a = ((i + 0.5) / n) * TAU,
        big = i % 4 === 0;
      b.add(
        box(((TAU * 8.6) / n) * 0.88, big ? 2.2 : 1.5, big ? 2.2 : 1.6),
        M(Math.cos(a) * 8.6, Math.sin(a) * 8.6, 0, 0, 0, a - Math.PI / 2 + ((i % 3) - 1) * 0.04),
        this.stone(),
        { rough: 0.16, moss: 0.3 },
      );
    }
    const n1 = this.rings.length,
      stone = (this.ringStones = new PropBatch(
        this.scene,
        b.build(),
        surfaceMaterial('stone', { vertexColors: true }, lensFade, 'fade'),
        n1 + this.gates.length,
        { shadow: true, tint: true },
      )),
      glow = new PropBatch(this.scene, new THREE.TorusGeometry(7.35, 0.13, 6, 56), new THREE.MeshBasicMaterial(), n1, {
        tint: true,
      }),
      disc = new PropBatch(
        this.scene,
        new THREE.CircleGeometry(7.3, 48),
        new THREE.ShaderMaterial({
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          uniforms: { uTime: TIME },
          vertexShader: `
          attribute vec2 aState;
          varying vec2 vP,vS;
          varying float vF;
          void main(){
            vP = uv*2.-1.;
            vS = aState;
            vec4 m = modelViewMatrix*instanceMatrix*vec4(position,1.);
            vF = exp(-dot(m.xyz,m.xyz)*.000012);
            gl_Position = projectionMatrix*m;
          }
        `,
          fragmentShader: `
          ${GL_NOISE}
          uniform float uTime;
          varying vec2 vS;
          varying vec2 vP;
          varying float vF;
          void main(){
            float uOn = vS.x, uPulse = vS.y, r = length(vP), a = atan(vP.y,vP.x);
            float w = fbm(vec2(a*1.6+uTime*.5, r*4.-uTime*1.4)) ;
            float rim = smoothstep(.55,1.,r);
            float v = rim*rim*(.20+w*.65) + smoothstep(.62,.8,w)*.10*r;
            v += uPulse*(1.-abs(r-(1.-uPulse))*3.)*.9*step(0.,1.-abs(r-(1.-uPulse))*3.);
            vec3 c = mix(vec3(.25,1.25,1.1), vec3(1.9,1.35,.6), uPulse);
            gl_FragColor = vec4(c*v*uOn*vF, 1.);
          }
        `,
        }),
        n1,
        { data: { aState: 2 } }, // glow level, pass-through pulse
      );
    for (const r of this.rings) {
      const grp = new THREE.Object3D();
      grp.position.set(r.x, r.y, r.z);
      grp.rotation.y = r.yaw;
      r.disc = disc.add(grp);
      r.disc.scale.setScalar(r.R / 7.4);
      r.disc.data.aState[0] = 1;
      if (!r.gate) {
        r.stone = stone.add(grp);
        r.glow = glow.add(grp);
      }
    }
  }

  /* ---- instanced dressing ---- */
  grass() {
    const N = 13000,
      geo = new THREE.BufferGeometry(),
      p = [],
      rng = this.rng;
    for (let k = 0; k < 4; k++) {
      const a = k * 1.7,
        s = Math.sin(a),
        c = Math.cos(a),
        w = 0.11,
        h = 0.75 + (k % 2) * 0.4,
        ox = c * 0.16,
        oz = s * 0.16;
      p.push(ox - s * w, 0, oz + c * w, ox + s * w, 0, oz - c * w, ox + c * 0.3, h, oz + s * 0.3);
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(
        p.map((_, i) => (i % 3 === 1 ? 1 : 0)),
        3,
      ),
    );
    const mat = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
    this.grassU = { uSk: { value: new THREE.Vector4(0, 0, 0, 0) }, uWave: { value: new THREE.Vector4(0, 0, 0, 0) } };
    mat.onBeforeCompile = (s: THREE.WebGLProgramParametersWithUniforms) => {
      s.uniforms.uTime = TIME;
      Object.assign(s.uniforms, this.grassU, { uPatGround: PATINA.uPatGround, uPatBox: PATINA.uPatBox, uPatSpan: PATINA.uPatSpan });
      s.vertexShader =
        `uniform float uTime; uniform vec4 uSk, uWave; varying float vTip, vShade;\n${GL_ISLAND}\n` +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          `
            #include <begin_vertex>
            vTip = position.y;
            vec4 gi = patGround(instanceMatrix[3].xz); // grass in a contact shadow is as dark as the ground it grows from
            vShade = mix(1., .25 + .75 * gi.r, gi.a);
            float gp = instanceMatrix[3].x*.16 + instanceMatrix[3].z*.12;
            transformed.x += position.y*(sin(uTime*1.7+gp)*.20+sin(uTime*3.9+gp*2.3)*.06);
            vec2 aw = instanceMatrix[3].xz - uSk.xy;
            float ad = length(aw), bend = (1.-smoothstep(1.,6.5,ad))*uSk.z; // flattened by the skiff's downwash
            vec2 sw = instanceMatrix[3].xz - uWave.xy;
            float sd = length(sw), ring = exp(-pow((sd-uWave.z)*.28,2.))*uWave.w; // and by passing shockwaves
            vec3 push = vec3(aw/max(ad,.1)*bend + sw/max(sd,.1)*ring*1.5, 0.).xzy;
            push = normalize(push*mat3(instanceMatrix)+1e-5)*length(push);
            transformed.xz += push.xz*position.y*1.1;
            transformed.y *= 1.-min(length(push),1.)*.45;
          `,
        );
      s.fragmentShader =
        'varying float vTip, vShade;\n' +
        s.fragmentShader
          .replace('#include <color_fragment>', `#include <color_fragment>\n diffuseColor.rgb *= (.62 + vTip*.75) * vShade;`)
          .replace(
            '#include <normal_fragment_begin>',
            'vec3 normal = normalize((viewMatrix * vec4(0.,1.,0.,0.)).xyz); vec3 nonPerturbedNormal = normal;',
          );
    };
    const mesh = new THREE.InstancedMesh(geo, mat, N),
      tones = [0xb0ac52, 0x8aa04e, 0x6f974f, 0xc7b660, 0x7fa65a],
      bloom = [0xfff0d8, 0xff9c8a, 0xffd27a];
    let n = 0,
      tries = 0;
    while (n < N && tries++ < 90000) {
      const u = rng(),
        isl = this.islands[u < 0.3 ? 0 : u < 0.84 ? 1 + ((rng() * 8) | 0) : 9 + ((rng() * 10) | 0)],
        a = rng() * TAU,
        r = this.radiusAt(isl, a) * Math.sqrt(rng()) * 0.84,
        x = isl.x + Math.cos(a) * r,
        z = isl.z + Math.sin(a) * r;
      if (noise2(x * 0.11, z * 0.11) < 0.36 || r < isl.hole + 4) continue;
      const y = this.islandHeight(isl, x, z);
      if (y < isl.base + 3.2) continue;
      const s = 0.5 + rng() * 0.42;
      mesh.setMatrixAt(n, M(x, y - 0.06, z, 0, rng() * TAU, 0, s, s * (0.8 + rng() * 0.5), s));
      mesh.setColorAt(n++, _c1.setHex(rng() < 0.09 ? bloom[(rng() * 3) | 0] : tones[(rng() * 5) | 0]));
    }
    mesh.count = n;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }
  backdrop() {
    // far isles for depth and silhouette
    const b = new GeoBatch(this.rng, 0.035),
      rng = this.rng;
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * TAU + rng() * 0.25,
        d = 470 + rng() * 300,
        x = Math.cos(a) * d,
        z = Math.sin(a) * d + CFG.middle,
        y = -10 + rng() * (i % 3 ? 70 : 210),
        r = 18 + rng() * 36;
      b.add(new THREE.ConeGeometry(r, r * 1.7, 11, 3), M(x, y - r * 0.85, z, Math.PI, rng() * 6), 0x7a6070, {
        rough: r * 0.26,
        jitter: 0.1,
      });
      b.add(cyl(r * 0.86, r * 1.02, r * 0.16, 11), M(x, y + r * 0.06, z, 0, rng() * 6), 0x8f9550, { rough: r * 0.1 });
      for (let k = 0; k < 5; k++) {
        const h = 7 + rng() * 24,
          px = x + (rng() - 0.5) * r,
          pz = z + (rng() - 0.5) * r;
        b.add(
          k < 2 ? box(r * 0.13, h, r * 0.13) : cyl(0.1, r * 0.08, h * 0.6, 6),
          M(px, y + (k < 2 ? h : h * 0.6) / 2, pz),
          k < 2 ? 0xd2b795 : 0x4c7050,
          { ao: 0.2 },
        );
      }
    }
    this.scene.add(new THREE.Mesh(b.build(), this.stoneMat));
  }
  cloudSea() {
    // the sea itself: a warped grid (dense near the arena) with layered wave displacement
    const g = new THREE.PlaneGeometry(2, 2, 190, 190);
    g.rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const w = (v: number) => Math.sign(v) * (Math.abs(v) * 400 + Math.abs(v) ** 5 * 1000);
      p.setXYZ(i, w(p.getX(i)) + (hash2(i, 1) - 0.5) * 1.6, 0, w(p.getZ(i)) + (hash2(i, 2) - 0.5) * 1.6);
    }
    // where each island's root pierces the cloud layer: that ring gets swell and foam
    const roots = this.islands
      .filter(isl => isl.kind === 'mid' && isl.base - isl.depth < CFG.seaY - 1)
      .map(isl => {
        const t = clamp(((isl.base - 0.6 - CFG.seaY) / isl.depth) ** (1 / 1.15), 0, 0.97);
        return new THREE.Vector3(isl.x, isl.z, isl.R * 0.98 * (1 - t) ** 0.62 * 1.01);
      });
    const sea = new THREE.Mesh(g, cloudSeaMaterial(roots, this.wells));
    sea.position.y = CFG.seaY;
    sea.renderOrder = -1;
    sea.frustumCulled = false;
    sea.receiveShadow = true;
    this.scene.add(sea);
    // billows: soft-lit low-poly puffs half sunk in the sea
    const N = 460,
      rng = this.rng,
      puff = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 2), billowMaterial(), N);
    for (let c = 0, i = 0; i < N && c < 900; c++) {
      const far = c % 3 === 0,
        a = rng() * TAU,
        d = far ? 430 + rng() * 420 : 60 + rng() * 360,
        cx = Math.cos(a) * d,
        cz = Math.sin(a) * d + CFG.middle,
        S = far ? 30 + rng() * 38 : 9 + rng() * 8;
      if ([...roots, ...this.wells].some(q => len(q.x - cx, q.y - cz) < q.z + S * 1.6 + 8)) continue;
      for (let k = 0; k < 5 && i < N; k++) {
        const s = S * (1 - k * 0.13),
          o = S * 1.15;
        puff.setMatrixAt(
          i++,
          M(
            cx + (rng() - 0.5) * 2 * o,
            CFG.seaY - 2 + (far ? k * 3 : 0),
            cz + (rng() - 0.5) * 2 * o,
            0,
            rng() * 6,
            0,
            s,
            s * (far ? 0.62 : 0.5),
            s,
          ),
        );
      }
    }
    puff.frustumCulled = false;
    puff.receiveShadow = true;
    this.scene.add(puff);
  }
  waterfalls() {
    // streams that run to the rim and pour into the cloud sea, merged into one ribbon mesh
    const pos = [],
      uv = [],
      len = [],
      idx = [],
      rows = 34;
    for (const f of this.falls) {
      const base = pos.length / 3,
        start = 0.56,
        drop = f.drop,
        run = f.R * (1 - start),
        total = run + drop * 1.15;
      for (let i = 0; i <= rows; i++) {
        const t = (i / rows) * total;
        let r, y;
        if (t < run) {
          r = f.R * start + t;
          const x = f.isl.x + f.c * r,
            z = f.isl.z + f.s * r;
          y = this.islandHeight(f.isl, x, z) + 0.16;
        } else {
          const k = (t - run) / (drop * 1.15);
          r = f.R + 1.0 + Math.sqrt(k) * 4.2;
          y = f.isl.base + 0.2 - drop * k ** 1.25;
        }
        const w = lerp(1.1, 3.0, smooth(0, 0.5, t / total)) * (1 + 0.1 * Math.sin(i * 1.7 + f.a * 5));
        for (let e = 0; e < 3; e++) {
          const o = (e - 1) * w;
          let py = y;
          const px = f.isl.x + f.c * r - f.s * o,
            pz = f.isl.z + f.s * r + f.c * o;
          if (t < run) py = this.islandHeight(f.isl, px, pz) + 0.16;
          pos.push(px, py, pz);
          uv.push(e / 2, i / rows);
          len.push(total);
        }
        if (i < rows)
          for (let e = 0; e < 2; e++) {
            const q = base + i * 3 + e;
            idx.push(q, q + 1, q + 3, q + 1, q + 4, q + 3);
          }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, waterfallMaterial());
    m.frustumCulled = false;
    m.renderOrder = 1;
    this.scene.add(m);
    const per = 18,
      mist = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), mistMaterial(), this.falls.length * per);
    this.falls.forEach((f, i) => {
      for (let k = 0; k < per; k++) mist.setMatrixAt(i * per + k, _m1.makeScale(this.rng(), 1, 1).setPosition(f.x, f.y - 2, f.z));
    });
    mist.frustumCulled = false;
    mist.renderOrder = 2;
    this.scene.add(mist);
  }
  banners() {
    // cloth on poles, rippled by the same wind as the grass
    const poles = new GeoBatch(this.rng, SURFACE.metal.scale),
      spots: [x: number, z: number, turn: number, ground: number][] = [];
    this.islands.forEach((isl, i) => {
      this.on = isl;
      for (let n = 0; n < (i ? (isl.kind === 'mid' ? 2 : 1) : 4); n++) {
        const s = this.spot(isl, 0.45, 0.82, 0.4);
        if (s) spots.push([s[0], s[1], this.rng() * TAU, this.lay(s[0], s[1])]);
      }
    });
    this.on = null;
    const H = 4.8,
      geo = new THREE.PlaneGeometry(1.7, H, 6, 14);
    geo.translate(0.98, -H / 2, 0);
    const mat = surfaceMaterial(
      'cloth',
      { side: THREE.DoubleSide, flatShading: false },
      s => {
        s.uniforms.uTime = TIME;
        s.vertexShader =
          'uniform float uTime;\n' +
          s.vertexShader.replace(
            '#include <begin_vertex>',
            `
              vec3 transformed = position;
              float hang = clamp(-position.y/${H.toFixed(1)},0.,1.), out1 = position.x, ph = instanceMatrix[3].x*.31+instanceMatrix[3].z*.23, gust = .65+.35*sin(uTime*.7+ph);
              transformed.z += (sin(uTime*3.1-hang*4.6-out1*1.7+ph)*.34 + sin(uTime*5.3-hang*8.+ph*2.)*.11)*hang*gust + hang*hang*1.15*gust;
              transformed.y += hang*hang*.34*gust;
            `,
          );
        s.fragmentShader = s.fragmentShader.replace(
          '#include <color_fragment>',
          `
            #include <color_fragment>
            vec2 em = (vBumpMapUv-vec2(.5,.60))*vec2(1.7,${H.toFixed(1)});
            float ring = smoothstep(.05,.02,abs(length(em)-.46)) + smoothstep(.20,.17,abs(em.x)+abs(em.y));
            float hem = smoothstep(.055,.045,vBumpMapUv.y) + smoothstep(.02,.012,abs(vBumpMapUv.y-.10));
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,.86,.55), clamp(ring+hem,0.,1.)*.9);
          `,
        );
      },
      'banner',
    );
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length),
      dye = [0xc8452f, 0x1f7f86, 0x8a4fb0, 0xd98a2b];
    spots.forEach(([x, z, a, ground], i) => {
      const y = ground - 0.3,
        h = 8.2;
      poles.add(cyl(0.1, 0.16, h, 6), M(x, y + h / 2, z), 0x8d6a4a);
      poles.add(
        cyl(0.07, 0.07, 2.3, 6),
        M(x + Math.cos(a) * 1.0, y + h - 0.35, z - Math.sin(a) * 1.0, 0, a, Math.PI / 2),
        0xe0a356,
      );
      poles.add(new THREE.OctahedronGeometry(0.26, 0), M(x, y + h + 0.2, z), 0xe0a356);
      mesh.setMatrixAt(i, M(x, y + h - 0.42, z, 0, a));
      mesh.setColorAt(i, _c1.setHex(dye[i % 4]));
    });
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.still.ruin.push(poles.build());
    this.scene.add(mesh);
  }
  wind() {
    const geo = new THREE.CylinderGeometry(1, 1, 1, 40, 1, true);
    geo.translate(0, 0.5, 0);
    const m = new THREE.InstancedMesh(geo, draftMaterial(this.windU), this.drafts.length);
    this.drafts.forEach((d, i) => m.setMatrixAt(i, M(d.x, d.y0, d.z, 0, 0, 0, d.r, d.y1 - d.y0, d.r)));
    m.frustumCulled = false;
    m.renderOrder = 2;
    this.scene.add(m);
  }
  dust() {
    // pollen: wraps around the camera in the vertex shader, zero CPU cost
    const N = 620,
      geo = new THREE.OctahedronGeometry(1, 0),
      seed = new Float32Array(N * 4);
    for (let i = 0; i < N * 4; i++) seed[i] = this.rng();
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    this.dustU = { uTime: TIME, uEcl: ECL, uCam: { value: new THREE.Vector3() }, uVel: { value: new THREE.Vector3() } };
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: this.dustU,
      vertexShader: `
        uniform float uTime;
        uniform vec3 uCam,uVel;
        attribute vec4 aSeed;
        varying float vA;
        varying vec3 vDir;
        void main(){
          vec3 B = vec3(96.,34.,96.);
          vec3 p = aSeed.xyz*B + vec3(uTime*(1.4+aSeed.w*1.6), sin(uTime*.6+aSeed.w*40.)*1.3, -uTime*.9);
          p = mod(p-uCam, B) - B*.5;
          float d = length(p);
          float sp = length(uVel);
          float sz = (.028+.06*aSeed.w*aSeed.w);
          vec3 q = position*sz;
          if (sp > 1.) {
            vec3 n = uVel/sp;
            float st = clamp((sp-38.)*.07, 0., 2.2);
            q += n*dot(position,n)*st;
          }
          vA = smoothstep(48.,26.,length(p.xz))*smoothstep(1.5,5.,d)*(.5+.5*sin(uTime*(1.+aSeed.w*2.)+aSeed.x*50.));
          vDir = p;
          gl_Position = projectionMatrix*viewMatrix*vec4(uCam+p+q, 1.);
        }
      `,
      fragmentShader: `
        ${GL_SKY}
        uniform float uEcl;
        varying float vA;
        varying vec3 vDir;
        void main(){
          float s = max(dot(normalize(vDir),SUN_DIR),0.);
          gl_FragColor = vec4(mix(vec3(1.5,1.02,.55), vec3(1.1,.45,1.5), uEcl)*vA*(.35+s*s*1.3), 1.);
        }
      `,
    });
    const m = new THREE.InstancedMesh(geo, mat, N);
    for (let i = 0; i < N; i++) m.setMatrixAt(i, _m1.identity());
    m.frustumCulled = false;
    this.scene.add(m);
  }
  birds() {
    const N = 24,
      geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0, 0, -0.62, 0, 0, 0.34, 1.9, 0, 0.72, 0, 0, -0.62, -1.9, 0, 0.72, 0, 0, 0.34], 3),
    );
    geo.computeVertexNormals();
    const mat = new THREE.MeshBasicMaterial({ color: 0x4a3558, side: THREE.DoubleSide });
    mat.onBeforeCompile = (s: THREE.WebGLProgramParametersWithUniforms) => {
      s.uniforms.uTime = TIME;
      s.vertexShader =
        'uniform float uTime;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          `
            vec3 transformed = position;
            vec4 I = instanceMatrix[3];
            transformed.y += abs(position.x)*sin(uTime*(5.+fract(I.x)*3.)+I.z)*.55;
            float a = uTime*.09+fract(I.x*.37)*1.1+floor(mod(I.z,3.))*2.1;
            float R = 62.+fract(I.z*.61)*46.;
            float c=cos(a), n=sin(a);
            transformed.xz = mat2(c,n,-n,c)*transformed.xz;
            transformed += vec3(c*R, sin(uTime*.3+I.x)*3., n*R*1.4-20.);
          `,
        );
    };
    const m = new THREE.InstancedMesh(geo, mat, N);
    for (let i = 0; i < N; i++) m.setMatrixAt(i, M((this.rng() - 0.5) * 26, 27 + this.rng() * 18, (this.rng() - 0.5) * 26));
    m.frustumCulled = false;
    this.scene.add(m);
  }

  update(dt: number) {
    if (this.open !== this.opening) this.part(Math.min(1, this.open + dt / 2.6));
    const hole = this.wells[this.wells.length - 1];
    hole.z = this.tear ? damp(hole.z, 46, 2.2, dt) : -60;
    for (const t of this.trees) if (t.cool > 0) t.cool -= dt;
    for (const r of this.rings) {
      r.cool = Math.max(0, r.cool - dt);
      r.pulse = Math.max(0, r.pulse - dt * 1.5);
      const on = r.gate && ECL.value > 0.3 ? 0 : r.cool > 0 ? 0.12 : 1;
      if (!r.disc) continue;
      const s = r.disc.data.aState,
        k = (s[0] = damp(s[0], Math.max(on, r.pulse), 6, dt));
      s[1] = r.pulse;
      if (r.glow) r.glow.tint.setRGB(lerp(0.5 * k, 3.4, r.pulse), lerp(2.3 * k, 2.3, r.pulse), lerp(2 * k, 0.9, r.pulse));
      if (r.stone) r.stone.rotation.z += dt * (0.12 + r.pulse * 2.6);
    }
  }
}

/* =====================================================================
   HAZARDS: laser gates
   ===================================================================== */
export class Hazards {
  world: WorldBuilder;
  fx: VFXPool;
  audio: AudioEngine;

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool, audio: AudioEngine) {
    this.world = world;
    this.fx = fx;
    this.audio = audio;
    const rng = seeded(909);
    const haloM = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime: TIME },
        vertexShader: `
          varying vec3 vP;
          varying float vD;
          void main(){
            vP=position;
            vec4 m=modelViewMatrix*instanceMatrix*vec4(position,1.);
            vD=length(m.xyz);
            gl_Position=projectionMatrix*m;
          }
        `,
        fragmentShader: `
          uniform float uTime;
          varying vec3 vP;
          varying float vD;
          void main(){
            float r=length(vP.xy), a=atan(vP.y,vP.x);
            float s=mod(a*2.+6.2832,6.2832)/6.2832;
            float t=pow(s,7.)*smoothstep(9.3,8.,r)*smoothstep(.6,2.,r);
            gl_FragColor=vec4(vec3(1.7,.42,.12)*t*exp(-vD*.004),1.);
          }
        `,
      }),
      count = world.gates.length,
      halos = new PropBatch(scene, new THREE.CircleGeometry(9.3, 48), haloM, count),
      beams = new PropBatch(
        scene,
        weld([[new THREE.CylinderGeometry(0.17, 0.17, 18.4, 8)], [new THREE.OctahedronGeometry(0.95, 0)]]),
        new THREE.MeshBasicMaterial({ color: new THREE.Color(3.4, 0.8, 0.22) }),
        count,
      );
    for (const g of world.gates) {
      const grp = new THREE.Object3D(),
        ring = world.ringStones.add(grp);
      grp.position.set(g.x, g.y, g.z);
      grp.rotation.y = g.yaw;
      ring.scale.setScalar(1.18);
      ring.tint.setRGB(0.3, 0.2, 0.3); // burnt black, so nobody mistakes one for a speed ring
      g.rot = beams.add(grp);
      const halo = halos.add(g.rot);
      halo.rotation.z = Math.PI / 2;
      if (g.spin < 0) halo.rotation.set(0, Math.PI, Math.PI / 2);
      g.ring = ring;
      g.ang = rng() * 3;
    }
    this.reset();
  }
  reset() {
    for (const g of this.world.gates) {
      g.side = 0;
      g.hit = g.cross = false;
    }
  }
  update(dt: number) {
    for (const g of this.world.gates) {
      g.ang += g.spin * dt;
      if (g.rot) g.rot.rotation.z = g.ang;
      if (g.ring) g.ring.rotation.z -= g.spin * dt * 0.12;
    }
  }
  /** Skiff vs gates. Works on the side-of-plane sign, so nothing is missed at speed. */
  contacts(skiff: PlayerSkiff, game: GameManager) {
    const p = skiff.pos;
    for (const g of this.world.gates) {
      const dx = p.x - g.x,
        dz = p.z - g.z,
        side = dx * g.nx + dz * g.nz,
        lat = dx * g.nz - dz * g.nx,
        dy = p.y - g.y,
        near = Math.abs(side) < 8 && len(lat, dy) < 9.4;
      if (near && Math.abs(side) < 1.7 && !g.hit) {
        if (Math.abs(lat * Math.cos(g.ang) + dy * Math.sin(g.ang)) < 1.35) {
          g.hit = true;
          game.gateHit(g);
        }
      }
      if (near && g.side && Math.sign(side) !== Math.sign(g.side)) g.cross = true;
      if (g.cross && Math.abs(side) > 1.7) {
        g.cross = false;
        if (!g.hit) game.gateClear(g);
      }
      if (!near) {
        g.hit = false;
        g.cross = false;
      }
      g.side = near ? side || 0.01 : 0;
    }
  }
}

/* =====================================================================
   EFFECT POOLS (everything is allocated once at load and recycled)
   ===================================================================== */
/** Owns every short-lived thing on screen: sparks, puffs, debris, shockwaves, flashes, bolts, ether orbs and wind streaks. */
export class VFXPool {
  world: WorldBuilder;
  density: number;
  owed: number;
  sparks: { n: number; head: number; d: Float32Array<ArrayBuffer>; k: number };
  sparkM: THREE.InstancedMesh;
  puffs: { n: number; head: number; d: Float32Array<ArrayBuffer>; k: number };
  puffM: THREE.InstancedMesh;
  shards: { n: number; head: number; d: Float32Array<ArrayBuffer>; k: number };
  shardM: THREE.InstancedMesh;
  shocks: {
    m: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
    t: number;
    dur: number;
    size: number;
    c: THREE.Color;
    flat: boolean;
  }[];
  shockHead: number;
  flashes: { m: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>; t: number; dur: number; size: number; c: THREE.Color }[];
  flashHead: number;
  lights: { l: THREE.PointLight; t: number; dur: number; p: number }[];
  lightHead: number;
  bolts: BoltPool;
  souls: SoulPool;
  windU!: { uScroll: { value: number }; uPower: { value: number } };
  windM!: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;

  constructor(scene: THREE.Scene, world: WorldBuilder) {
    this.world = world;
    const inst = (geo: THREE.BufferGeometry, mat: THREE.Material, n: number, shadow?: boolean) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      tintsOf(m).setUsage(THREE.DynamicDrawUsage);
      m.instanceMatrix.array.fill(0);
      m.frustumCulled = false;
      m.castShadow = !!shadow;
      scene.add(m);
      return m;
    };
    this.density = 1; // share of requested particles that are actually made; lowered on phones that can't keep up
    this.owed = 0;
    const pool = (n: number, k: number) => ({ n, head: 0, d: new Float32Array(n * k), k });
    // sparks: x y z vx vy vz life max size grav drag
    this.sparks = pool(720, 11);
    this.sparkM = inst(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ fog: false }), 720);
    // puffs: x y z vx vy vz life max size
    this.puffs = pool(110, 9);
    this.puffM = inst(
      new THREE.IcosahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ roughness: 1, emissive: 0x4a3440, transparent: true, opacity: 0.42, depthWrite: false }),
      110,
    );
    // shards: x y z vx vy vz life max size qx qy qz qw wx wy wz
    this.shards = pool(260, 16);
    const sg = new THREE.TetrahedronGeometry(1, 0);
    sg.scale(0.62, 1.25, 0.5);
    this.shardM = inst(
      sg,
      new THREE.MeshStandardMaterial({ roughness: 0.16, metalness: 0.35, flatShading: true, envMapIntensity: 2 }),
      260,
      true,
    );
    // shock rings and flash billboards
    const sgeo = new THREE.RingGeometry(0.55, 1, 64, 1);
    this.shocks = Array.from({ length: 10 }, () => {
      const m = new THREE.Mesh(
        sgeo,
        new THREE.ShaderMaterial({
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          side: THREE.DoubleSide,
          uniforms: { uC: { value: new THREE.Color() } },
          vertexShader: `
            varying float vR;
            void main(){
              vR=length(position.xy);
              gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            }
          `,
          fragmentShader: `
            uniform vec3 uC;
            varying float vR;
            void main(){
              float e=clamp((vR-.55)/.45,0.,1.);
              gl_FragColor=vec4(uC*pow(e,3.)*(1.-smoothstep(.93,1.,e)),1.);
            }
          `,
        }),
      );
      m.frustumCulled = false;
      m.visible = false;
      scene.add(m);
      return { m, t: 1, dur: 1, size: 1, c: new THREE.Color(), flat: true };
    });
    this.shockHead = 0;
    const fm = () =>
      new THREE.ShaderMaterial({
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        uniforms: { uC: { value: new THREE.Color() } },
        vertexShader: `
          varying vec2 v;
          void main(){
            v=uv*2.-1.;
            vec4 m = modelViewMatrix*vec4(0,0,0,1);
            m.xy += position.xy*length(modelMatrix[0].xyz);
            gl_Position=projectionMatrix*m;
          }
        `,
        fragmentShader: `
          uniform vec3 uC;
          varying vec2 v;
          void main(){
            float r=length(v);
            float a = atan(v.y,v.x);
            float g = pow(max(1.-r,0.),2.4)+pow(max(1.-r,0.),1.2)*.25*pow(abs(cos(a*3.+.4)),12.);
            gl_FragColor=vec4(uC*g,1.);
          }
        `,
      });
    const pg = new THREE.PlaneGeometry(2, 2);
    this.flashes = Array.from({ length: 6 }, () => {
      const m = new THREE.Mesh(pg, fm());
      m.frustumCulled = false;
      m.visible = false;
      scene.add(m);
      return { m, t: 1, dur: 1, size: 1, c: new THREE.Color() };
    });
    this.flashHead = 0;
    this.lights = Array.from({ length: 2 }, () => {
      const l = new THREE.PointLight(0xffffff, 0, 70, 1.6);
      scene.add(l);
      return { l, t: 1, dur: 1, p: 0 };
    });
    this.lightHead = 0;
    this.windStreaks(scene);
    this.bolts = new BoltPool(scene);
    this.souls = new SoulPool(scene, this);
  }
  /** Speed lines: thin streaks in view space that rush past the lens. One instanced draw, no per-frame CPU work. */
  windStreaks(scene: THREE.Scene) {
    const N = 72,
      g = new THREE.PlaneGeometry(1, 1),
      seed = new Float32Array(N * 4).map(() => Math.random());
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
    this.windU = { uScroll: { value: 0 }, uPower: { value: 0 } };
    const m = new THREE.InstancedMesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        depthTest: false,
        blending: THREE.AdditiveBlending,
        uniforms: this.windU,
        vertexShader: `
          uniform float uScroll,uPower;
          attribute vec4 aSeed;
          varying float vA;
          varying vec2 vP;
          void main(){
            float a=aSeed.x*6.2832, R=5.5+aSeed.y*9.;
            float z=-mix(74.,2.,fract(aSeed.z+uScroll*(.7+aSeed.w*.6)));
            vec2 c=vec2(cos(a),sin(a));
            vec3 o=vec3(c*R,z);
            vec2 t=vec2(-c.y,c.x);
            vec3 p=o+vec3(t*position.x*(.022+aSeed.w*.03),0.)+vec3(0.,0.,position.y*(4.+uPower*13.));
            vP=position.xy;
            vA=uPower*smoothstep(-74.,-48.,z)*smoothstep(-2.,-9.,z)*(.35+.65*aSeed.w);
            gl_Position=projectionMatrix*vec4(p,1.);
          }
        `,
        fragmentShader: `
          varying float vA;
          varying vec2 vP;
          void main(){
            float e=(1.-abs(vP.x)*2.)*(1.-pow(abs(vP.y)*2.,2.));
            gl_FragColor=vec4(vec3(.95,.92,1.)*max(e,0.)*vA*.5,1.);
          }
        `,
      }),
      N,
    );
    for (let i = 0; i < N; i++) m.setMatrixAt(i, _m1.identity());
    m.frustumCulled = false;
    m.renderOrder = 6;
    scene.add(m);
    this.windM = m;
  }
  wind(power: number, speed: number, dt: number) {
    this.windU.uPower.value = damp(this.windU.uPower.value, power, 6, dt);
    this.windM.visible = this.windU.uPower.value > 0.004;
    this.windU.uScroll.value = (this.windU.uScroll.value + (speed * dt) / 72) % 1000;
  }
  /** Drops an even share of particles when density is below 1. */
  skip() {
    if (this.density >= 1) return false;
    this.owed += this.density;
    if (this.owed < 1) return true;
    this.owed--;
    return false;
  }
  slot(p: ParticlePool) {
    const i = p.head;
    p.head = (p.head + 1) % p.n;
    return i;
  }
  spark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
    grav = 14,
    drag = 1.6,
  ) {
    if (this.skip()) return;
    const i = this.slot(this.sparks),
      d = this.sparks.d,
      o = i * 11;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = d[o + 7] = life;
    d[o + 8] = size;
    d[o + 9] = grav;
    d[o + 10] = drag;
    const tint = tintsOf(this.sparkM),
      c = tint.array;
    c[i * 3] = r;
    c[i * 3 + 1] = g;
    c[i * 3 + 2] = b;
    tint.needsUpdate = true;
  }
  puff(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
  ) {
    if (this.skip()) return;
    const i = this.slot(this.puffs),
      d = this.puffs.d,
      o = i * 9;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = d[o + 7] = life;
    d[o + 8] = size;
    const tint = tintsOf(this.puffM),
      c = tint.array;
    c[i * 3] = r;
    c[i * 3 + 1] = g;
    c[i * 3 + 2] = b;
    tint.needsUpdate = true;
  }
  shard(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    size: number,
    r: number,
    g: number,
    b: number,
  ) {
    if (this.skip()) return;
    const i = this.slot(this.shards),
      d = this.shards.d,
      o = i * 16;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = vx;
    d[o + 4] = vy;
    d[o + 5] = vz;
    d[o + 6] = d[o + 7] = life;
    d[o + 8] = size;
    _q1.setFromEuler(_e1.set(rand(6), rand(6), rand(6)));
    d[o + 9] = _q1.x;
    d[o + 10] = _q1.y;
    d[o + 11] = _q1.z;
    d[o + 12] = _q1.w;
    d[o + 13] = rand(-9, 9);
    d[o + 14] = rand(-9, 9);
    d[o + 15] = rand(-9, 9);
    const tint = tintsOf(this.shardM),
      c = tint.array;
    c[i * 3] = r;
    c[i * 3 + 1] = g;
    c[i * 3 + 2] = b;
    tint.needsUpdate = true;
  }
  shock(x: number, y: number, z: number, size: number, dur: number, r: number, g: number, b: number, flat = true) {
    const s = this.shocks[this.shockHead++ % this.shocks.length];
    s.t = 0;
    s.dur = dur;
    s.size = size;
    s.c.setRGB(r, g, b);
    s.flat = flat;
    s.m.position.set(x, y, z);
    s.m.rotation.set(flat ? -Math.PI / 2 : 0, 0, 0);
  }
  flash(x: number, y: number, z: number, size: number, dur: number, r: number, g: number, b: number) {
    const s = this.flashes[this.flashHead++ % this.flashes.length];
    s.t = 0;
    s.dur = dur;
    s.size = size;
    s.c.setRGB(r, g, b);
    s.m.position.set(x, y, z);
  }
  light(x: number, y: number, z: number, color: THREE.ColorRepresentation, power: number, dur: number) {
    const s = this.lights[this.lightHead++ % 2];
    s.t = 0;
    s.dur = dur;
    s.p = power;
    s.l.color.set(color);
    s.l.position.set(x, y, z);
  }

  /** Stage one: a hit splits the shell. A handful of plates fly off along the shot and the core shows. */
  crack(x: number, y: number, z: number, dir: THREE.Vector3, r = 0.9, g = 0.14, b = 0.34) {
    for (let i = 0; i < 9; i++)
      this.shard(
        x + rand(-1, 1),
        y + rand(-2, 2),
        z + rand(-1, 1),
        dir.x * rand(4, 20) + rand(-11, 11),
        rand(3, 15),
        dir.z * rand(4, 20) + rand(-11, 11),
        rand(1, 1.9),
        rand(0.3, 0.8),
        i % 3 ? 0.1 : r,
        i % 3 ? 0.07 : g,
        i % 3 ? 0.16 : b,
      );
    for (let i = 0; i < 34; i++)
      this.spark(
        x - dir.x * 2,
        y - dir.y * 2,
        z - dir.z * 2,
        -dir.x * rand(6, 30) + rand(-16, 16),
        rand(-6, 22),
        -dir.z * rand(6, 30) + rand(-16, 16),
        rand(0.2, 0.7),
        rand(0.06, 0.16),
        4,
        rand(0.4, 2),
        1.3,
        14,
        2.2,
      );
    this.shock(x, y, z, 7.5, 0.24, 2, 0.7, 1.1, false);
    this.flash(x, y, z, 6, 0.12, 2, 0.8, 1.1);
  }
  /** Stage two: the burst. `dir` is the direction the killing shot was travelling, and most of the debris leaves with it. */
  shatter(x: number, y: number, z: number, vx: number, vz: number, dir?: THREE.Vector3) {
    const d = dir || _v3.set(0, 0, 0),
      k = dir ? 1 : 0;
    for (let i = 0; i < 30; i++) {
      const a = rand(TAU),
        u = rand(-0.5, 1),
        s = rand(6, 19),
        h = Math.sqrt(1 - u * u * 0.8),
        hot = Math.random() < 0.28,
        t = k * rand(8, 46) * (i % 4 ? 1 : 0.15);
      this.shard(
        x + Math.cos(a) * h * 1.6,
        y + u * 3,
        z + Math.sin(a) * h * 1.6,
        Math.cos(a) * h * s + d.x * t + vx * 0.2,
        u * s * 0.8 + 6 + d.y * t * 0.5,
        Math.sin(a) * h * s + d.z * t + vz * 0.2,
        rand(1.5, 2.8),
        rand(0.4, 1.25),
        hot ? 0.9 : 0.1,
        hot ? 0.1 : 0.07,
        hot ? 0.34 : 0.16,
      );
    }
    for (let i = 0; i < 104; i++) {
      const a = rand(TAU),
        u = rand(-1, 1),
        h = Math.sqrt(1 - u * u),
        s = rand(10, 42),
        q = Math.random(),
        t = k * (i % 3 ? rand(14, 72) : 0);
      this.spark(
        x,
        y,
        z,
        Math.cos(a) * h * s + d.x * t,
        u * s + 4 + d.y * t,
        Math.sin(a) * h * s + d.z * t,
        rand(0.35, 1.05),
        rand(0.07, 0.2),
        q < 0.6 ? 4.2 : 3.6,
        q < 0.6 ? 0.55 : 2.1,
        q < 0.6 ? 1.5 : 0.8,
        12,
        2.4,
      );
    }
    for (let i = 0; i < 14; i++) {
      const a = rand(TAU),
        s = rand(9, 22);
      this.puff(
        x + Math.cos(a) * 1.5,
        y + rand(-2, 2),
        z + Math.sin(a) * 1.5,
        Math.cos(a) * s + d.x * 14 * k,
        rand(1, 9),
        Math.sin(a) * s + d.z * 14 * k,
        rand(0.6, 1.3),
        rand(0.8, 1.9),
        0.34,
        0.22,
        0.4,
      );
    }
    this.shock(x, y - 1.5, z, 24, 0.55, 2.4, 0.7, 1.1);
    this.shock(x, y, z, 11, 0.34, 3, 2, 1.4, false);
    this.flash(x, y, z, 13, 0.22, 2.6, 1.1, 1.5);
    this.light(x, y + 2, z, 0xff5f8f, 420, 0.45);
  }
  blast(x: number, y: number, z: number, vx: number, vz: number, quiet?: boolean) {
    // drone wreck
    for (let i = 0; i < 13; i++) {
      const a = rand(TAU),
        v = rand(8, 24);
      this.shard(
        x,
        y,
        z,
        Math.cos(a) * v + vx,
        rand(3, 17),
        Math.sin(a) * v + vz,
        rand(1.2, 2.2),
        rand(0.3, 0.85),
        i % 4 ? 0.1 : 1.1,
        i % 4 ? 0.07 : 0.35,
        i % 4 ? 0.16 : 0.08,
      );
    }
    for (let i = 0; i < 64; i++) {
      const a = rand(TAU),
        u = rand(-1, 1),
        h = Math.sqrt(1 - u * u),
        v = rand(10, 50);
      this.spark(
        x,
        y,
        z,
        Math.cos(a) * h * v,
        u * v + 3,
        Math.sin(a) * h * v,
        rand(0.3, 0.9),
        rand(0.07, 0.18),
        4,
        i % 3 ? 1.3 : 2.6,
        i % 3 ? 0.35 : 1.3,
        13,
        2.4,
      );
    }
    for (let i = 0; i < 8; i++)
      this.puff(x, y, z, rand(-14, 14), rand(-3, 9), rand(-14, 14), rand(0.5, 1.1), rand(0.7, 1.6), 0.42, 0.26, 0.3);
    if (quiet) return;
    this.shock(x, y, z, 10, 0.34, 3, 1.4, 0.5, false);
    this.shock(x, y - 1, z, 15, 0.45, 2.2, 0.8, 0.3);
    this.flash(x, y, z, 11, 0.2, 2.8, 1.4, 0.6);
    this.light(x, y, z, 0xff8a3f, 320, 0.4);
  }
  hit(x: number, y: number, z: number, nx: number, nz: number, r = 3.4, g = 2.2, b = 1.1) {
    for (let i = 0; i < 9; i++)
      this.spark(
        x,
        y,
        z,
        nx * 12 + rand(-12, 12),
        rand(-3, 13),
        nz * 12 + rand(-12, 12),
        rand(0.15, 0.42),
        rand(0.05, 0.11),
        r,
        g,
        b,
      );
    this.flash(x, y, z, 2.4, 0.1, r * 0.5, g * 0.5, b * 0.5);
  }
  clear() {
    this.bolts.clear();
    this.souls.clear();
    this.windU.uPower.value = 0;
    this.sparks.d.fill(0);
    this.puffs.d.fill(0);
    this.shards.d.fill(0);
    for (const l of [this.shocks, this.flashes, this.lights]) for (const s of l) s.t = s.dur;
  }

  update(dt: number, cam: THREE.Camera) {
    {
      const { d, n } = this.sparks,
        m = this.sparkM.instanceMatrix.array;
      let live = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 11,
          j = i * 16;
        if (d[o + 6] <= 0) {
          if (m[j + 15]) {
            for (let q = 0; q < 16; q++) m[j + q] = 0;
          }
          continue;
        }
        live++;
        d[o + 6] -= dt;
        const k = Math.exp(-d[o + 10] * dt);
        d[o + 3] *= k;
        d[o + 4] = d[o + 4] * k - d[o + 9] * dt;
        d[o + 5] *= k;
        d[o] += d[o + 3] * dt;
        d[o + 1] += d[o + 4] * dt;
        d[o + 2] += d[o + 5] * dt;
        const s = d[o + 8] * clamp((d[o + 6] / d[o + 7]) * 1.6, 0, 1);
        let vx = d[o + 3],
          vy = d[o + 4],
          vz = d[o + 5];
        const v = len(vx, vy, vz) || 1;
        vx /= v;
        vy /= v;
        vz /= v;
        const L = s * (1 + v * 0.13);
        let ax = vz,
          az = -vx,
          al = len(ax, az);
        if (al < 1e-3) {
          ax = 1;
          az = 0;
          al = 1;
        }
        ax /= al;
        az /= al;
        const bx = vy * az,
          by = vz * ax - vx * az,
          bz = -vy * ax; // orthonormal basis along velocity
        m[j] = ax * s;
        m[j + 1] = 0;
        m[j + 2] = az * s;
        m[j + 4] = bx * s;
        m[j + 5] = by * s;
        m[j + 6] = bz * s;
        m[j + 8] = vx * L;
        m[j + 9] = vy * L;
        m[j + 10] = vz * L;
        m[j + 12] = d[o];
        m[j + 13] = d[o + 1];
        m[j + 14] = d[o + 2];
        m[j + 15] = 1;
      }
      this.sparkM.visible = live > 0;
      this.sparkM.instanceMatrix.needsUpdate = true;
    }
    {
      const { d, n } = this.puffs,
        m = this.puffM.instanceMatrix.array;
      let live = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 9,
          j = i * 16;
        if (d[o + 6] <= 0) {
          m[j] = m[j + 5] = m[j + 10] = m[j + 15] = 0;
          continue;
        }
        live++;
        d[o + 6] -= dt;
        const k = Math.exp(-2.2 * dt);
        d[o + 3] *= k;
        d[o + 4] *= k;
        d[o + 5] *= k;
        d[o] += d[o + 3] * dt;
        d[o + 1] += d[o + 4] * dt;
        d[o + 2] += d[o + 5] * dt;
        const t = 1 - clamp(d[o + 6] / d[o + 7], 0, 1),
          s = d[o + 8] * Math.sin(Math.pow(t, 0.5) * Math.PI);
        m[j] = s;
        m[j + 5] = s * 0.8;
        m[j + 10] = s;
        m[j + 12] = d[o];
        m[j + 13] = d[o + 1];
        m[j + 14] = d[o + 2];
        m[j + 15] = 1;
      }
      this.puffM.visible = live > 0;
      this.puffM.instanceMatrix.needsUpdate = true;
    }
    {
      const { d, n } = this.shards,
        m = this.shardM.instanceMatrix.array;
      let live = 0;
      for (let i = 0; i < n; i++) {
        const o = i * 16;
        if (d[o + 6] <= 0) {
          if (m[o + 15]) for (let q = 0; q < 16; q++) m[o + q] = 0;
          continue;
        }
        live++;
        d[o + 6] -= dt;
        d[o + 4] -= 24 * dt;
        d[o] += d[o + 3] * dt;
        d[o + 1] += d[o + 4] * dt;
        d[o + 2] += d[o + 5] * dt;
        if (d[o + 4] < 0) {
          const g = this.world.ground(d[o], d[o + 2], d[o + 1] + 1);
          if (d[o + 1] < g + 0.3 && d[o + 1] > g - 2.5) {
            d[o + 1] = g + 0.3;
            d[o + 4] *= -0.42;
            d[o + 3] *= 0.7;
            d[o + 5] *= 0.7;
            d[o + 13] *= 0.6;
            d[o + 14] *= 0.6;
            d[o + 15] *= 0.6;
          }
        }
        spinQuat(_q1.set(d[o + 9], d[o + 10], d[o + 11], d[o + 12]), d[o + 13], d[o + 14], d[o + 15], dt);
        d[o + 9] = _q1.x;
        d[o + 10] = _q1.y;
        d[o + 11] = _q1.z;
        d[o + 12] = _q1.w;
        const s = d[o + 8] * clamp(d[o + 6] / 0.5, 0, 1);
        _m1.compose(_v1.set(d[o], d[o + 1], d[o + 2]), _q1, _v2.set(s, s, s)).toArray(m, o);
      }
      this.shardM.visible = live > 0;
      this.shardM.instanceMatrix.needsUpdate = true;
    }
    for (const s of this.shocks) {
      s.t = Math.min(s.t + dt, s.dur);
      const t = s.t / s.dur,
        e = 1 - (1 - t) ** 3;
      s.m.visible = t < 1; // idle rings cost nothing
      if (t >= 1) continue;
      s.m.scale.setScalar(s.size * e + 0.01);
      s.m.material.uniforms.uC.value.copy(s.c).multiplyScalar((1 - t) ** 1.6);
      if (!s.flat) s.m.quaternion.copy(cam.quaternion);
    }
    for (const s of this.flashes) {
      s.t = Math.min(s.t + dt, s.dur);
      const t = s.t / s.dur;
      s.m.visible = t < 1;
      if (t >= 1) continue;
      s.m.scale.setScalar(s.size * (0.6 + t * 0.5));
      s.m.material.uniforms.uC.value.copy(s.c).multiplyScalar((1 - t) ** 1.5);
    }
    for (const s of this.lights) {
      s.t = Math.min(s.t + dt, s.dur);
      s.l.intensity = s.p * (1 - s.t / s.dur) ** 2;
    }
  }
}

/** Camera-facing ribbon that lives in one fixed buffer. */
export class Ribbon {
  n: number;
  w: number;
  p: Float32Array<ArrayBuffer>;
  c: Float32Array<ArrayBuffer>;
  clock: number;
  g: THREE.BufferGeometry;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;

  constructor(scene: THREE.Scene, n: number, width: number) {
    this.n = n;
    this.w = width;
    this.p = new Float32Array(n * 3);
    this.c = new Float32Array(n * 4);
    this.clock = 0;
    const g = (this.g = new THREE.BufferGeometry());
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aCol', new THREE.BufferAttribute(new Float32Array(n * 8), 4).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < n - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setIndex(idx);
    const side = new Float32Array(n * 2).map((_, i) => (i % 2) * 2 - 1);
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    this.mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        vertexShader: `
          attribute vec4 aCol;
          attribute float aSide;
          varying vec4 vC;
          varying float vS;
          void main(){
            vC=aCol;
            vS=aSide;
            gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
          }
        `,
        fragmentShader: `
          varying vec4 vC;
          varying float vS;
          void main(){
            float e = max(1.-vS*vS,0.);
            gl_FragColor=vec4((vC.rgb*e + vec3(.45)*pow(e,8.)*vC.a)*vC.a,1.);
          }
        `,
      }),
    );
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }
  reset(v: THREE.Vector3) {
    for (let i = 0; i < this.n; i++) {
      this.p[i * 3] = v.x;
      this.p[i * 3 + 1] = v.y;
      this.p[i * 3 + 2] = v.z;
      this.c[i * 4 + 3] = 0;
    }
  }
  update(dt: number, v: THREE.Vector3, r: number, g: number, b: number, a: number, cam: THREE.Vector3) {
    const { p, c, n } = this;
    this.clock += dt;
    while (this.clock > 1 / 60) {
      this.clock -= 1 / 60;
      p.copyWithin(3, 0, (n - 1) * 3);
      c.copyWithin(4, 0, (n - 1) * 4);
    }
    p[0] = v.x;
    p[1] = v.y;
    p[2] = v.z;
    c[0] = r;
    c[1] = g;
    c[2] = b;
    c[3] = a;
    const P = this.g.attributes.position.array,
      C = this.g.attributes.aCol.array;
    for (let i = 0; i < n; i++) {
      const o = i * 3,
        q = Math.min(i + 1, n - 1) * 3,
        s = Math.max(i - 1, 0) * 3;
      _v1.set(p[s] - p[q], p[s + 1] - p[q + 1], p[s + 2] - p[q + 2]);
      _v2.set(cam.x - p[o], cam.y - p[o + 1], cam.z - p[o + 2]);
      const t = 1 - i / (n - 1),
        w = this.w * (0.3 + 0.7 * t) * Math.min(1, 0.25 + i * 0.2);
      _v3.crossVectors(_v1, _v2);
      const L = _v3.length();
      L > 1e-5 ? _v3.multiplyScalar(w / L) : _v3.set(0, 0, 0);
      for (let k = 0; k < 2; k++) {
        const e = k * 2 - 1,
          u = i * 6 + k * 3,
          h = i * 8 + k * 4;
        P[u] = p[o] + _v3.x * e;
        P[u + 1] = p[o + 1] + _v3.y * e;
        P[u + 2] = p[o + 2] + _v3.z * e;
        C[h] = c[i * 4];
        C[h + 1] = c[i * 4 + 1];
        C[h + 2] = c[i * 4 + 2];
        C[h + 3] = c[i * 4 + 3] * t * t;
      }
    }
    this.g.attributes.position.needsUpdate = this.g.attributes.aCol.needsUpdate = true;
  }
}

const HOT: RGB = [4.2, 2.7, 0.7]; // bolts in overdrive
export class BoltPool {
  readonly pool: ObjectPool<Bolt>;
  readonly tints: THREE.InstancedBufferAttribute;
  m: THREE.InstancedMesh<THREE.IcosahedronGeometry, THREE.MeshBasicMaterial>;

  constructor(scene: THREE.Scene) {
    this.pool = new ObjectPool<Bolt>(110, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      life: 0,
      t: null,
      last: null,
      dmg: 1,
      w: 1,
      l: 1,
    }));
    const g = new THREE.IcosahedronGeometry(1, 1);
    g.scale(0.13, 0.13, 1.7);
    this.m = new THREE.InstancedMesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false }), this.pool.size);
    this.tints = tintsOf(this.m);
    this.m.instanceMatrix.array.fill(0);
    this.m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.frustumCulled = false;
    scene.add(this.m);
  }
  fire(p: THREE.Vector3, dir: THREE.Vector3, extra: number, target: Target | null, st: ChassisConfig, hot: boolean) {
    const i = this.pool.next,
      b = this.pool.claim();
    b.p.copy(p);
    b.v.copy(dir).multiplyScalar(CFG.boltSpeed + extra);
    b.life = st.reach;
    b.t = target;
    b.last = null;
    b.dmg = st.dmg;
    b.w = st.bolt[0];
    b.l = st.bolt[1];
    const c = this.tints.array,
      t = hot ? HOT : st.tint;
    c[i * 3] = t[0];
    c[i * 3 + 1] = t[1];
    c[i * 3 + 2] = t[2];
    this.tints.needsUpdate = true;
  }
  clear() {
    this.pool.clear();
  }
  /** `ahead` is the unspent part of a physics step, so bolts glide between fixed ticks. */
  draw(ahead = 0) {
    const a = this.m.instanceMatrix.array;
    let live = 0;
    for (let i = 0; i < this.pool.size; i++) {
      const b = this.pool.items[i];
      if (b.life <= 0) {
        a.fill(0, i * 16, i * 16 + 16);
        continue;
      }
      live++;
      _q1.setFromUnitVectors(_v2.set(0, 0, 1), _v1.copy(b.v).normalize());
      _m1.compose(_v3.copy(b.p).addScaledVector(b.v, ahead), _q1, _v2.set(b.w, b.w, b.l)).toArray(a, i * 16);
    }
    this.m.visible = live > 0;
    this.m.instanceMatrix.needsUpdate = true;
  }
}

/* =====================================================================
   ETHER ORBS (magnetic pickups)
   ===================================================================== */
export class SoulPool {
  fx: VFXPool;
  readonly pool: ObjectPool<Soul>;
  readonly tints: THREE.InstancedBufferAttribute;
  m: THREE.InstancedMesh<THREE.OctahedronGeometry, THREE.MeshBasicMaterial>;

  constructor(scene: THREE.Scene, fx: VFXPool) {
    this.fx = fx;
    this.pool = new ObjectPool<Soul>(20, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      t: 0,
      life: 0,
      time: 0,
      swirl: 1,
      e: 0,
    }));
    this.m = new THREE.InstancedMesh(
      new THREE.OctahedronGeometry(0.62, 1),
      new THREE.MeshBasicMaterial({ fog: false }),
      this.pool.size,
    );
    this.tints = tintsOf(this.m);
    this.m.instanceMatrix.array.fill(0);
    this.m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.m.frustumCulled = false;
    scene.add(this.m);
  }
  get pending() {
    for (const s of this.pool.items) if (s.life > 0 && s.time) return true;
    return false;
  }
  clear() {
    this.pool.clear();
  }
  spawn(p: THREE.Vector3, time: number) {
    const i = this.pool.next,
      s = this.pool.claim();
    s.p.copy(p);
    const a = rand(TAU);
    s.v.set(Math.cos(a) * 9, 17, Math.sin(a) * 9);
    s.t = 0;
    s.life = 1;
    s.time = time;
    s.swirl = Math.random() < 0.5 ? -1 : 1;
    s.e = 0;
    const c = this.tints.array;
    c[i * 3] = time ? 0.9 : 3;
    c[i * 3 + 1] = time ? 3.2 : 2;
    c[i * 3 + 2] = time ? 2.8 : 0.7;
    this.tints.needsUpdate = true;
  }
  update(dt: number, skiff: PlayerSkiff, onTake: (o: Soul) => void) {
    const m = this.m.instanceMatrix.array,
      c = this.tints.array;
    let live = 0;
    for (let i = 0; i < this.pool.size; i++) {
      const s = this.pool.items[i],
        j = i * 16;
      if (s.life <= 0) {
        m.fill(0, j, j + 16);
        continue;
      }
      live++;
      s.t += dt;
      _v1.copy(skiff.pos).sub(s.p);
      const D = _v1.length();
      if (D < 3.2 && s.t > 0.25 && !skiff.dead) {
        s.life = 0;
        m.fill(0, j, j + 16);
        onTake(s);
        continue;
      }
      // hang for a beat, then a pull that keeps growing; the sideways term bends the path into an arc
      const pull = smooth(0.28, 1.1, s.t),
        sp = 24 + 150 * pull * pull + s.t * 26;
      _v1.multiplyScalar(1 / (D || 1));
      _v2.set(-_v1.z, 0.25, _v1.x).multiplyScalar(s.swirl * clamp(D / 38, 0, 1) * 0.85);
      _v1.add(_v2).normalize().multiplyScalar(sp);
      s.v.lerp(_v1, 1 - Math.exp(-(0.4 + pull * 9) * dt));
      s.p.addScaledVector(s.v, dt);
      _e1.set(s.t * 5, s.t * 7, 0);
      _q1.setFromEuler(_e1);
      const k = Math.min(1, s.t * 6) * (1 + Math.sin(s.t * 16) * 0.14);
      _m1.compose(s.p, _q1, _v2.set(k, k, k)).toArray(m, j);
      s.e += dt * 75;
      while (s.e > 1) {
        s.e--;
        this.fx.spark(
          s.p.x,
          s.p.y,
          s.p.z,
          s.v.x * 0.08 + rand(-1.5, 1.5),
          s.v.y * 0.08 + rand(-1.5, 1.5),
          s.v.z * 0.08 + rand(-1.5, 1.5),
          rand(0.3, 0.7),
          rand(0.08, 0.17),
          c[i * 3],
          c[i * 3 + 1],
          c[i * 3 + 2],
          0,
          1,
        );
      }
    }
    this.m.visible = live > 0;
    this.m.instanceMatrix.needsUpdate = true;
  }
}
