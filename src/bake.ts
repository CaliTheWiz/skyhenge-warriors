/* SKYHENGE WARRIORS / bake.ts
   Light that is worked out once, while the game loads, so that nothing here costs a frame.
     Voxels       a coarse block model of some geometry, used to ask "how much sky can this point see?"
     bakeEdges    finds the sharp outside edges of a mesh, so the shader can wear them
     IslandLight  the showcase island: a top-down map of ground shade and a small 3D grid of bounced light and rune glow
   Everything is plain arithmetic on typed arrays. patina.ts holds the shader that reads the results. */
import * as THREE from 'three';
import { clamp, hash2 } from './config';

/* ---------- a fixed fan of directions over a hemisphere, more of them near the pole ---------- */
const RAYS = 14,
  FAN = new Float32Array(RAYS * 3);
for (let i = 0; i < RAYS; i++) {
  const u = (i + 0.5) / RAYS,
    a = i * 2.39996323, // golden angle
    z = Math.sqrt(1 - u * 0.92), // cosine weighted, kept off the horizon
    r = Math.sqrt(1 - z * z);
  FAN.set([Math.cos(a) * r, Math.sin(a) * r, z], i * 3);
}
/** How far along a ray each sample sits, in cells. They spread out, because distant blockers matter less. */
const STEPS = [0.8, 1.6, 2.5, 3.6, 5, 6.8, 9, 12];

/** A block model. Cells are cubes of `cell` metres; a cell is solid or it is not. */
export class Voxels {
  readonly data: Uint8Array;
  /** Which columns addTriangles has touched: the footprint of whatever stands on the ground. */
  readonly foot: Uint8Array;
  private readonly nxy: number;
  private readonly inv: number;
  constructor(
    readonly x0: number,
    readonly y0: number,
    readonly z0: number,
    readonly cell: number,
    readonly nx: number,
    readonly ny: number,
    readonly nz: number,
  ) {
    this.data = new Uint8Array(nx * ny * nz);
    this.foot = new Uint8Array(nx * nz);
    this.nxy = nx * ny;
    this.inv = 1 / cell;
  }
  /** A grid that just holds a set of points, with `pad` cells of air around them. */
  static around(pos: ArrayLike<number>, cell: number, pad = 3) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) {
      const k = i % 3;
      if (pos[i] < b[k]) b[k] = pos[i];
      if (pos[i] > b[k + 3]) b[k + 3] = pos[i];
    }
    const n = (k: number) => Math.ceil((b[k + 3] - b[k]) / cell) + pad * 2 + 1;
    return new Voxels(b[0] - pad * cell, b[1] - pad * cell, b[2] - pad * cell, cell, n(0), n(1), n(2));
  }
  /** 1 solid, 0 empty, -1 outside the grid. */
  at(x: number, y: number, z: number) {
    const i = Math.floor((x - this.x0) * this.inv),
      j = Math.floor((y - this.y0) * this.inv),
      k = Math.floor((z - this.z0) * this.inv);
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return -1;
    return this.data[i + j * this.nx + k * this.nxy];
  }
  mark(x: number, y: number, z: number) {
    const i = Math.floor((x - this.x0) * this.inv),
      j = Math.floor((y - this.y0) * this.inv),
      k = Math.floor((z - this.z0) * this.inv);
    if (i < 0 || j < 0 || k < 0 || i >= this.nx || j >= this.ny || k >= this.nz) return;
    this.data[i + j * this.nx + k * this.nxy] = 1;
    this.foot[i + k * this.nx] = 1;
  }
  /** Fills each column from three metres under its ground up to it. `height` has one value per column, -Infinity for none. */
  fill(height: Float32Array) {
    const { nx, ny, nz, cell } = this;
    for (let k = 0, o = 0; k < nz; k++)
      for (let i = 0; i < nx; i++, o++) {
        const t = height[o];
        if (!(t > -1e8)) continue;
        const j1 = Math.min(ny - 1, Math.floor((t - this.y0) / cell - 0.5)),
          j0 = Math.max(0, Math.floor((t - 3 - this.y0) / cell));
        for (let j = j0; j <= j1; j++) this.data[i + j * nx + k * this.nxy] = 1;
      }
  }
  /** Marks the cells a triangle soup passes through. Shells are enough: rays only ever arrive from outside. */
  addTriangles(pos: ArrayLike<number>, at?: THREE.Matrix4) {
    const e = at?.elements,
      p = [0, 0, 0, 0, 0, 0, 0, 0, 0],
      h = this.cell * 0.5;
    for (let i = 0; i + 8 < pos.length; i += 9) {
      for (let q = 0; q < 9; q += 3) {
        const x = pos[i + q],
          y = pos[i + q + 1],
          z = pos[i + q + 2];
        if (e) {
          p[q] = e[0] * x + e[4] * y + e[8] * z + e[12];
          p[q + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
          p[q + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        } else {
          p[q] = x;
          p[q + 1] = y;
          p[q + 2] = z;
        }
      }
      const ux = p[3] - p[0],
        uy = p[4] - p[1],
        uz = p[5] - p[2],
        vx = p[6] - p[0],
        vy = p[7] - p[1],
        vz = p[8] - p[2],
        n = Math.max(1, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(vx - ux, vy - uy, vz - uz)) / h));
      for (let a = 0; a <= n; a++)
        for (let b = 0; a + b <= n; b++) {
          const s = a / n,
            t = b / n;
          this.mark(p[0] + ux * s + vx * t, p[1] + uy * s + vy * t, p[2] + uz * s + vz * t);
        }
    }
  }
  /** How shut in a surface point is, 0 open sky to 1 buried: the share of a fan of rays around its normal that soon hit
      something. Each ray may first climb out of the surface it starts on. `turn` spins the fan so neighbours don't match. */
  shade(px: number, py: number, pz: number, nx: number, ny: number, nz: number, turn = 0, reach = STEPS.length) {
    // any two axes square to the normal
    const s = nz < 0 ? -1 : 1,
      a = -1 / (s + nz),
      b = nx * ny * a,
      tx = 1 + s * nx * nx * a,
      ty = s * b,
      tz = -s * nx,
      bx = b,
      by = s + ny * ny * a,
      bz = -ny,
      c = Math.cos(turn),
      k = Math.sin(turn),
      far = STEPS[reach - 1] * this.cell;
    let sum = 0;
    for (let r = 0; r < RAYS; r++) {
      const fx = FAN[r * 3] * c - FAN[r * 3 + 1] * k,
        fy = FAN[r * 3] * k + FAN[r * 3 + 1] * c,
        fz = FAN[r * 3 + 2],
        dx = tx * fx + bx * fy + nx * fz,
        dy = ty * fx + by * fy + ny * fz,
        dz = tz * fx + bz * fy + nz * fz;
      let out = false;
      for (let q = 0; q < reach; q++) {
        const d = STEPS[q] * this.cell,
          v = this.at(px + dx * d, py + dy * d, pz + dz * d);
        if (v < 0) break;
        if (v === 0) out = true;
        else if (out || q > 1) {
          sum += 1 - (d / far) * 0.85;
          break;
        }
      }
    }
    return sum / RAYS;
  }
  /** Shade for every corner of a triangle soup, measured a little in from the corner so neighbouring faces don't count twice. */
  shadeMesh(pos: ArrayLike<number>, at?: THREE.Matrix4, reach = STEPS.length) {
    const out = new Float32Array(pos.length / 3),
      e = at?.elements,
      p = new Float64Array(9);
    for (let i = 0; i + 8 < pos.length; i += 9) {
      for (let q = 0; q < 9; q += 3) {
        const x = pos[i + q],
          y = pos[i + q + 1],
          z = pos[i + q + 2];
        if (e) {
          p[q] = e[0] * x + e[4] * y + e[8] * z + e[12];
          p[q + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
          p[q + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        } else {
          p[q] = x;
          p[q + 1] = y;
          p[q + 2] = z;
        }
      }
      const ux = p[3] - p[0],
        uy = p[4] - p[1],
        uz = p[5] - p[2],
        vx = p[6] - p[0],
        vy = p[7] - p[1],
        vz = p[8] - p[2];
      let nx = uy * vz - uz * vy,
        ny = uz * vx - ux * vz,
        nz = ux * vy - uy * vx;
      const L = Math.hypot(nx, ny, nz);
      if (L < 1e-9) continue;
      nx /= L;
      ny /= L;
      nz /= L;
      const cx = (p[0] + p[3] + p[6]) / 3,
        cy = (p[1] + p[4] + p[7]) / 3,
        cz = (p[2] + p[5] + p[8]) / 3,
        lift = this.cell * 0.3;
      for (let q = 0; q < 3; q++) {
        const x = p[q * 3] + (cx - p[q * 3]) * 0.14 + nx * lift,
          y = p[q * 3 + 1] + (cy - p[q * 3 + 1]) * 0.14 + ny * lift,
          z = p[q * 3 + 2] + (cz - p[q * 3 + 2]) * 0.14 + nz * lift;
        out[i / 3 + q] = this.shade(x, y, z, nx, ny, nz, hash2(x * 7.1 + z * 3.3, y * 5.7) * 6.283, reach);
      }
    }
    return out;
  }
}

/** Finds the sharp outside edges of a triangle soup. Returns three numbers per corner, one for each edge of its triangle
    (the edge opposite corner 0, 1, 2): 1 on a sharp edge, falling to 0 `width` metres into the face, and 0 everywhere on
    faces whose edge is not sharp. So a mesh without the attribute reads as "no edges", which is the safe default. */
export function bakeEdges(pos: ArrayLike<number>, width: number, sharp = 40) {
  const tris = pos.length / 9,
    out = new Float32Array(tris * 9),
    nrm = new Float32Array(tris * 3),
    mid = new Float32Array(tris * 3),
    edges = new Map<string, number>(),
    key = (i: number) => `${Math.round(pos[i] * 500)},${Math.round(pos[i + 1] * 500)},${Math.round(pos[i + 2] * 500)}`,
    limit = Math.cos((sharp * Math.PI) / 180);
  const flag = (t: number, e: number) => {
    // distance from the opposite corner to this edge is the triangle's height over it
    const a = t * 9 + ((e + 1) % 3) * 3,
      b = t * 9 + ((e + 2) % 3) * 3,
      c = t * 9 + e * 3,
      ex = pos[b] - pos[a],
      ey = pos[b + 1] - pos[a + 1],
      ez = pos[b + 2] - pos[a + 2],
      cx = pos[c] - pos[a],
      cy = pos[c + 1] - pos[a + 1],
      cz = pos[c + 2] - pos[a + 2],
      L = Math.hypot(ex, ey, ez) || 1,
      h = Math.hypot(cy * ez - cz * ey, cz * ex - cx * ez, cx * ey - cy * ex) / L;
    for (let q = 0; q < 3; q++) out[t * 9 + q * 3 + e] = q === e ? 1 - h / width : 1;
  };
  for (let t = 0; t < tris; t++) {
    const i = t * 9,
      ux = pos[i + 3] - pos[i],
      uy = pos[i + 4] - pos[i + 1],
      uz = pos[i + 5] - pos[i + 2],
      vx = pos[i + 6] - pos[i],
      vy = pos[i + 7] - pos[i + 1],
      vz = pos[i + 8] - pos[i + 2],
      x = uy * vz - uz * vy,
      y = uz * vx - ux * vz,
      z = ux * vy - uy * vx,
      L = Math.hypot(x, y, z) || 1;
    nrm.set([x / L, y / L, z / L], t * 3);
    mid.set([(pos[i] + pos[i + 3] + pos[i + 6]) / 3, (pos[i + 1] + pos[i + 4] + pos[i + 7]) / 3, (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3], t * 3);
  }
  for (let t = 0; t < tris; t++)
    for (let e = 0; e < 3; e++) {
      const a = key(t * 9 + ((e + 1) % 3) * 3),
        b = key(t * 9 + ((e + 2) % 3) * 3),
        k = a < b ? a + '|' + b : b + '|' + a,
        other = edges.get(k);
      if (other === undefined) {
        edges.set(k, t * 3 + e);
        continue;
      }
      edges.delete(k);
      const o = (other / 3) | 0,
        dot = nrm[t * 3] * nrm[o * 3] + nrm[t * 3 + 1] * nrm[o * 3 + 1] + nrm[t * 3 + 2] * nrm[o * 3 + 2],
        // the neighbour's middle lies behind this face on an outside corner, in front of it in a crease
        side =
          (mid[o * 3] - mid[t * 3]) * nrm[t * 3] + (mid[o * 3 + 1] - mid[t * 3 + 1]) * nrm[t * 3 + 1] + (mid[o * 3 + 2] - mid[t * 3 + 2]) * nrm[t * 3 + 2];
      if (dot > limit || side > 0) continue;
      flag(t, e);
      flag(o, other % 3);
    }
  // an edge with nothing on the other side is the rim of a thin sheet: a blade, a fin, a banner
  for (const v of edges.values()) flag((v / 3) | 0, v % 3);
  return out;
}

/** Adds the two attributes patina.ts reads. `shade` and `gold` are one number per corner, `glow` likewise. */
export function dressGeometry(
  g: THREE.BufferGeometry,
  { edge = 0, shade = null, gold = null, glow = null }: { edge?: number; shade?: ArrayLike<number> | null; gold?: ArrayLike<number> | null; glow?: ArrayLike<number> | null },
) {
  const pos = g.attributes.position.array,
    n = pos.length / 3,
    look = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    look[i * 3] = shade ? shade[i] : 0;
    look[i * 3 + 1] = gold ? gold[i] : 0;
    look[i * 3 + 2] = glow ? glow[i] : 0;
  }
  g.setAttribute('aLook', new THREE.BufferAttribute(look, 3));
  if (edge) g.setAttribute('aEdge', new THREE.BufferAttribute(bakeEdges(pos, edge), 3));
  return g;
}
/** How much light each corner of `pos` gets from a set of small glowing pieces, by distance alone. */
export function glowOn(pos: ArrayLike<number>, lamps: ArrayLike<number>, reach: number) {
  const out = new Float32Array(pos.length / 3);
  if (!lamps.length) return out;
  // one lamp per glowing triangle, at its middle, as strong as its area
  const L: number[] = [];
  for (let i = 0; i + 8 < lamps.length; i += 9) {
    const ux = lamps[i + 3] - lamps[i],
      uy = lamps[i + 4] - lamps[i + 1],
      uz = lamps[i + 5] - lamps[i + 2],
      vx = lamps[i + 6] - lamps[i],
      vy = lamps[i + 7] - lamps[i + 1],
      vz = lamps[i + 8] - lamps[i + 2];
    L.push(
      (lamps[i] + lamps[i + 3] + lamps[i + 6]) / 3,
      (lamps[i + 1] + lamps[i + 4] + lamps[i + 7]) / 3,
      (lamps[i + 2] + lamps[i + 5] + lamps[i + 8]) / 3,
      Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2,
    );
  }
  const r2 = reach * reach;
  for (let i = 0; i < out.length; i++) {
    let sum = 0;
    for (let q = 0; q < L.length; q += 4) {
      const d2 = (pos[i * 3] - L[q]) ** 2 + (pos[i * 3 + 1] - L[q + 1]) ** 2 + (pos[i * 3 + 2] - L[q + 2]) ** 2;
      if (d2 < r2) sum += (L[q + 3] / (d2 + r2 * 0.02)) * (1 - d2 / r2) ** 2;
    }
    out[i] = clamp(sum * 0.5, 0, 1);
  }
  return out;
}

/** [1 2 1] blur of part of a 3D block of numbers along one axis, in place. `n` cells along the axis, `step` apart; `lines`
    lists where each line starts. */
function blur(d: Float32Array, tmp: Float32Array, n: number, step: number, starts: Int32Array) {
  for (let q = 0; q < starts.length; q++) {
    const s = starts[q];
    for (let i = 0; i < n; i++) tmp[i] = d[s + i * step];
    d[s] = (tmp[0] * 3 + tmp[1]) * 0.25;
    for (let i = 1; i < n - 1; i++) d[s + i * step] = (tmp[i - 1] + tmp[i] * 2 + tmp[i + 1]) * 0.25;
    d[s + (n - 1) * step] = (tmp[n - 2] + tmp[n - 1] * 3) * 0.25;
  }
}
const range = (n: number, f: (i: number) => number) => Int32Array.from({ length: n }, (_, i) => f(i));

export interface IslandLightInput {
  /** Centre and half width of the square of ground to cover, and the heights it spans. */
  x: number;
  z: number;
  half: number;
  low: number;
  high: number;
  /** The lowest ground and how far it rises, which is what the map's height channel spans. */
  ground: readonly [low: number, range: number];
  /** Top of the ground, or -Infinity past the island's edge. */
  top: (x: number, z: number) => number;
  /** Ground colour, linear, written into `out`. */
  tint: (x: number, z: number, out: number[]) => void;
  /** Everything standing on the island, as triangle soups. */
  solids: ArrayLike<number>[];
  /** Glowing rune strokes, as a triangle soup. */
  runes: ArrayLike<number>;
  /** Direction to the sun. */
  sun: THREE.Vector3;
}
/** The showcase island's baked light. `ground` is a square map seen from above: red is how open to the sky the ground is,
    green its height, blue how much sun reaches it. `air` is a coarse 3D grid: the colour of light bounced up off sunlit
    ground, and in alpha how much rune glow reaches that spot. */
export class IslandLight {
  /** Texels across the ground map. The block model has one column per texel. */
  static readonly MAP = 192;
  /** Metres per cell of the air grid. */
  static readonly AIR = 1.6;
  /** The block model, kept only until everything standing on the island has been shaded from it. */
  voxels: Voxels | null;
  readonly ground: THREE.DataTexture;
  readonly air: THREE.Data3DTexture;
  /** x0, z0 and 1 / width of the square; then the heights green spans, and the heights the air grid spans. */
  readonly box: THREE.Vector4;
  readonly span: THREE.Vector4;
  /** Milliseconds the bake took, for the loading-time check. */
  ms: number;

  constructor(spec: IslandLightInput) {
    const t0 = performance.now(),
      { x, z, low, high, top } = spec,
      A = IslandLight.AIR,
      N = IslandLight.MAP,
      half = (Math.ceil((spec.half * 2) / A) * A) / 2, // a whole number of air cells across
      px = (half * 2) / N,
      x0 = x - half,
      z0 = z - half,
      v = (this.voxels = new Voxels(x0, low, z0, px, N, Math.ceil((high - low) / px), N)),
      [g0, gh] = spec.ground,
      height = new Float32Array(N * N);
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) height[o] = top(x0 + (i + 0.5) * px, z0 + (j + 0.5) * px);
    v.fill(height);
    for (const s of spec.solids) v.addTriangles(s);
    this.box = new THREE.Vector4(x0, z0, 1 / (half * 2), 0);
    this.span = new THREE.Vector4(g0, gh, low, Math.ceil((high - low) / A) * A);

    // --- the ground map ---
    // contact shade: the footprint of whatever stands on the ground, spread outward. What touches the ground near its foot
    // gives a tight dark ring; anything overhead, however high, adds a wide faint one.
    const shade = new Float32Array(N * N),
      loom = new Float32Array(N * N),
      sunlit = new Float32Array(N * N),
      S = spec.sun,
      step = px * 2,
      far = Math.ceil(72 / step);
    for (let j = 0, o = 0; j < N; j++)
      for (let i = 0; i < N; i++, o++) {
        const y = height[o];
        if (!(y > -1e8)) continue;
        const wx = x0 + (i + 0.5) * px,
          wz = z0 + (j + 0.5) * px;
        if (v.foot[o]) {
          loom[o] = 1;
          for (let q = 1; q < 5; q++)
            if (v.at(wx, y + q * px, wz) > 0) {
              shade[o] = 1;
              break;
            }
        }
        if ((i | j) & 1) continue;
        // every other texel sends one ray toward the sun: it is low, so shadows are long and the ray has far to go
        let lit = 1;
        for (let q = 1; q < far; q++) {
          const d = q * step,
            hit = v.at(wx + S.x * d, y + 0.4 + S.y * d, wz + S.z * d);
          if (hit < 0) break;
          if (hit) {
            lit = 0;
            break;
          }
        }
        sunlit[o] = lit;
      }
    for (let j = 0, o = 0; j < N; j++) for (let i = 0; i < N; i++, o++) sunlit[o] = sunlit[(j & ~1) * N + (i & ~1)];
    const tmp = new Float32Array(Math.max(N, 128)),
      rows = range(N, j => j * N),
      cols = range(N, i => i);
    for (let pass = 0; pass < 3; pass++) {
      if (pass < 2) {
        blur(shade, tmp, N, 1, rows);
        blur(shade, tmp, N, N, cols);
      }
      blur(sunlit, tmp, N, 1, rows);
      blur(sunlit, tmp, N, N, cols);
    }
    // the wide ring is too soft to need full detail: spread it at a quarter of the size
    const Q = N >> 2,
      wide = new Float32Array(Q * Q),
      qRows = range(Q, j => j * Q),
      qCols = range(Q, i => i);
    for (let o = 0; o < N * N; o++) wide[((o / N) >> 2) * Q + ((o % N) >> 2)] += loom[o] / 16;
    for (let pass = 0; pass < 4; pass++) {
      blur(wide, tmp, Q, 1, qRows);
      blur(wide, tmp, Q, Q, qCols);
    }
    for (let j = 0, o = 0; j < N; j++)
      for (let i = 0; i < N; i++, o++) {
        const u = clamp((i - 1.5) / 4, 0, Q - 1.001),
          w = clamp((j - 1.5) / 4, 0, Q - 1.001),
          a = (w | 0) * Q + (u | 0),
          fu = u - (u | 0),
          fw = w - (w | 0);
        loom[o] = (wide[a] * (1 - fu) + wide[a + 1] * fu) * (1 - fw) + (wide[a + Q] * (1 - fu) + wide[a + Q + 1] * fu) * fw;
      }
    const g = new Uint8Array(N * N * 4);
    for (let o = 0; o < N * N; o++) {
      const on = height[o] > -1e8;
      shade[o] = clamp(shade[o] * 0.7 + loom[o] * 1.1, 0, 0.92);
      g[o * 4] = (1 - shade[o]) * 255;
      g[o * 4 + 1] = on ? clamp((height[o] - g0) / gh, 0, 1) * 255 : 0;
      g[o * 4 + 2] = clamp(sunlit[o], 0, 1) * 255;
      g[o * 4 + 3] = on ? 255 : 0;
    }
    this.ground = new THREE.DataTexture(g, N, N, THREE.RGBAFormat);
    this.ground.magFilter = this.ground.minFilter = THREE.LinearFilter;
    this.ground.needsUpdate = true;

    // --- the air grid ---
    const ax = Math.round((half * 2) / A),
      ay = Math.ceil((high - low) / A),
      layer = ax * ay,
      cells = layer * ax,
      lum = [new Float32Array(cells), new Float32Array(cells), new Float32Array(cells), new Float32Array(cells)],
      c = [0, 0, 0],
      per = N / ax;
    // sunlit ground throws its own colour upward: one sample of colour per column of air, weighted by how much of it is lit
    let roof = 0;
    for (let k = 0; k < ax; k++)
      for (let i = 0; i < ax; i++) {
        const wx = x0 + (i + 0.5) * A,
          wz = z0 + (k + 0.5) * A,
          o = Math.floor((k + 0.5) * per) * N + Math.floor((i + 0.5) * per);
        if (!(height[o] > -1e8) || sunlit[o] < 0.02) continue;
        const j = Math.floor((height[o] + A * 0.6 - low) / A);
        if (j < 0 || j >= ay) continue;
        spec.tint(wx, wz, c);
        const q = i + j * ax + k * layer;
        lum[0][q] = c[0] * sunlit[o];
        lum[1][q] = c[1] * sunlit[o];
        lum[2][q] = c[2] * sunlit[o];
        roof = Math.max(roof, j);
      }
    // every rune stroke is a small lamp
    const R = spec.runes;
    let runeTop = 0;
    for (let i = 0; i + 8 < R.length; i += 9) {
      const ux = R[i + 3] - R[i],
        uy = R[i + 4] - R[i + 1],
        uz = R[i + 5] - R[i + 2],
        vx = R[i + 6] - R[i],
        vy = R[i + 7] - R[i + 1],
        vz = R[i + 8] - R[i + 2],
        ci = Math.floor(((R[i] + R[i + 3] + R[i + 6]) / 3 - x0) / A),
        cj = Math.floor(((R[i + 1] + R[i + 4] + R[i + 7]) / 3 - low) / A),
        ck = Math.floor(((R[i + 2] + R[i + 5] + R[i + 8]) / 3 - z0) / A);
      if (ci < 0 || cj < 0 || ck < 0 || ci >= ax || cj >= ay || ck >= ax) continue;
      lum[3][ci + cj * ax + ck * layer] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      runeTop = Math.max(runeTop, cj);
    }
    // bounce spreads wide and soft but never climbs far, so only the lowest layers are worked on; rune glow stays close
    const lowAy = Math.min(ay, roof + 8),
      alongX = (h: number) => range(h * ax, q => (q % h) * ax + Math.floor(q / h) * layer),
      alongY = range(ax * ax, q => (q % ax) + Math.floor(q / ax) * layer),
      alongZ = (h: number) => range(h * ax, q => q);
    lum.forEach((d, ch) => {
      const h = ch < 3 ? lowAy : Math.min(ay, runeTop + 4),
        xs = alongX(h),
        zs = alongZ(h);
      for (let pass = 0; pass < (ch < 3 ? 3 : 2); pass++) {
        blur(d, tmp, ax, 1, xs);
        blur(d, tmp, h, ax, alongY);
        blur(d, tmp, ax, layer, zs);
      }
    });
    const a = new Uint8Array(cells * 4);
    for (let q = 0; q < cells; q++) {
      a[q * 4] = clamp(lum[0][q] * 4, 0, 1) * 255;
      a[q * 4 + 1] = clamp(lum[1][q] * 4, 0, 1) * 255;
      a[q * 4 + 2] = clamp(lum[2][q] * 4, 0, 1) * 255;
      a[q * 4 + 3] = clamp(Math.sqrt(lum[3][q] * 3), 0, 1) * 255;
    }
    this.air = new THREE.Data3DTexture(a, ax, ay, ax);
    this.air.format = THREE.RGBAFormat;
    this.air.magFilter = this.air.minFilter = THREE.LinearFilter;
    this.air.wrapS = this.air.wrapT = this.air.wrapR = THREE.ClampToEdgeWrapping;
    this.air.unpackAlignment = 1;
    this.air.needsUpdate = true;
    this.ms = performance.now() - t0;
  }
  dispose() {
    this.ground.dispose();
    this.air.dispose();
  }
}
