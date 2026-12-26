/* SKYHENGE WARRIORS / textures.ts
   Procedural PBR maps painted on offscreen canvases, and every custom GLSL material in the game. */
import * as THREE from 'three';
import { CFG, PALETTE, clamp, hash2, seeded, smooth } from './config';
import type { Uniforms, SurfaceKind, ShaderPatch, SurfaceSpec } from './types';

/* ---------- uniforms shared by every shader ---------- */
export const TIME = { value: 0 }; // simulation clock: freezes with the game
export const ECL = { value: 0 }; // 0 golden hour, 1 eclipse
export const DEEP = { value: 0 }; // 0 above the clouds, 1 in the canyon
export const SUN = new THREE.Vector3(-0.52, 0.27, -0.81).normalize();

/* =====================================================================
   PROCEDURAL SURFACES
   Each 256 px canvas packs height in red and roughness in green, so one
   upload serves both bumpMap (reads .r) and roughnessMap (reads .g).
   ===================================================================== */
const SIZE = 256;

/** Tileable gradient (Perlin) noise with a given lattice period, sampled on 0..1. */
function perlin(period: number, seed: number) {
  const r = seeded(seed),
    n = period * period,
    gx = new Float32Array(n),
    gy = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2;
    gx[i] = Math.cos(a);
    gy[i] = Math.sin(a);
  }
  return (u: number, v: number) => {
    const x = u * period,
      y = v * period,
      ix = Math.floor(x),
      iy = Math.floor(y),
      fx = x - ix,
      fy = y - iy,
      x0 = ((ix % period) + period) % period,
      x1 = x0 + 1 === period ? 0 : x0 + 1,
      y0 = (((iy % period) + period) % period) * period,
      y1 = y0 + period === n ? 0 : y0 + period,
      sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10),
      sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10),
      a = gx[y0 + x0] * fx + gy[y0 + x0] * fy,
      b = gx[y0 + x1] * (fx - 1) + gy[y0 + x1] * fy,
      c = gx[y1 + x0] * fx + gy[y1 + x0] * (fy - 1),
      d = gx[y1 + x1] * (fx - 1) + gy[y1 + x1] * (fy - 1),
      top = a + (b - a) * sx;
    return top + (c + (d - c) * sx - top) * sy;
  };
}
/** Fractal sum of tileable octaves, remapped to roughly 0..1. */
function octaves(period: number, count: number, seed: number, gain = 0.5) {
  const n = Array.from({ length: count }, (_, i) => perlin(period << i, seed + i * 17));
  return (u: number, v: number) => {
    let s = 0,
      a = 1,
      t = 0;
    for (const f of n) {
      s += f(u, v) * a;
      t += a;
      a *= gain;
    }
    return clamp((s / t) * 1.5 + 0.5, 0, 1);
  };
}

type Painter = (u: number, v: number) => [height: number, roughness: number];
/** Painters return [height, roughness] for a point on the tile. */
const PAINT: Record<SurfaceKind, () => Painter> = {
  stone() {
    // weathered blocks: soft swell, pores, hairline cracks
    const swell = octaves(4, 6, 11, 0.62),
      pore = octaves(24, 2, 23),
      vein = octaves(3, 5, 37, 0.62),
      gate = octaves(4, 2, 41);
    return (u: number, v: number) => {
      const crack = smooth(0.014, 0, Math.abs(vein(u, v) - 0.5)) * smooth(0.46, 0.62, gate(u, v)),
        pit = smooth(0.6, 0.74, pore(u, v));
      return [swell(u, v) * 0.85 + 0.12 - crack * 0.42 - pit * 0.24, 0.78 + swell(v, u) * 0.16 + pit * 0.1];
    };
  },
  cliff() {
    // stratified sediment: warped, stepped beds with crumbly edges
    const warp = octaves(3, 4, 51),
      grain = octaves(12, 4, 67),
      chip = octaves(8, 3, 83);
    return (u: number, v: number) => {
      const b = (v + (warp(u, v) - 0.5) * 0.16) * 9,
        f = b - Math.floor(b),
        bed = hash2(((Math.floor(b) % 9) + 9) % 9, 3),
        lip = smooth(0, 0.16, f) * smooth(1, 0.78, f);
      return [bed * 0.34 + lip * 0.34 + grain(u, v) * 0.3 - smooth(0.62, 0.72, chip(u, v)) * 0.2, 0.84 + grain(v, u) * 0.14];
    };
  },
  turf() {
    const clump = octaves(7, 5, 101),
      root = octaves(30, 2, 113);
    return (u: number, v: number) => [clump(u, v) * 0.75 + root(u, v) * 0.25, 0.9 + clump(v, u) * 0.1];
  },
  metal() {
    // brushed plating: long scratches, panel seams, rivets
    const r = seeded(131),
      rows = Float32Array.from({ length: SIZE }, () => r()),
      brush = octaves(6, 3, 149),
      wear = octaves(4, 4, 163);
    return (u: number, v: number) => {
      const y = Math.floor(v * SIZE) % SIZE,
        line = rows[y] * 0.6 + rows[(y * 7 + 3) % SIZE] * 0.4,
        fleck = brush(u * 1, (v * 8) % 1);
      const pu = Math.min((u * 2) % 1, 1 - ((u * 2) % 1)),
        pv = Math.min((v * 3 + (u > 0.5 ? 0.5 : 0)) % 1, 1 - ((v * 3 + (u > 0.5 ? 0.5 : 0)) % 1)),
        seam = Math.max(smooth(0.016, 0.004, pu), smooth(0.024, 0.006, pv)),
        rivet = smooth(0.03, 0.018, Math.hypot(pu - 0.06, (pv - 0.09) * 0.67));
      return [
        0.55 + line * 0.1 + fleck * 0.06 - seam * 0.5 + rivet * 0.35,
        clamp(0.26 + line * 0.16 + smooth(0.52, 0.78, wear(u, v)) * 0.3 + seam * 0.3, 0, 1),
      ];
    };
  },
  obsidian() {
    // conchoidal glass: rippled shells with polished faces
    const shell = octaves(3, 3, 181),
      fine = octaves(14, 3, 197);
    return (u: number, v: number) => {
      const s = shell(u, v),
        wave = 0.5 + 0.5 * Math.sin(s * 62);
      return [s * 0.55 + wave * 0.16 + fine(u, v) * 0.16, clamp(0.08 + fine(v, u) * 0.2 + smooth(0.72, 1, wave) * 0.14, 0, 1)];
    };
  },
  cloth() {
    const fold = octaves(4, 3, 211);
    return (u: number, v: number) => {
      const w = 0.5 + 0.25 * Math.sin(u * Math.PI * 2 * 64) + 0.25 * Math.sin(v * Math.PI * 2 * 64);
      return [w * 0.6 + fold(u, v) * 0.4, 0.86];
    };
  },
};
/** scale: tiles per world unit. bump: relief in world units. tone: how far height darkens or lifts the base colour. */
export const SURFACE: Record<SurfaceKind, SurfaceSpec> = {
  stone: { scale: 0.16, bump: 0.34, tone: [0.7, 1.2], metalness: 0 },
  cliff: { scale: 0.075, bump: 0.95, tone: [0.6, 1.26], metalness: 0 },
  turf: { scale: 0.11, bump: 0.4, tone: [0.72, 1.22], metalness: 0 },
  metal: { scale: 0.42, bump: 0.035, tone: [0.8, 1.1], metalness: 0.28 },
  obsidian: { scale: 0.3, bump: 0.1, tone: [0.7, 1.35], metalness: 0.42 },
  cloth: { scale: 1, bump: 0.02, tone: [0.82, 1.1], metalness: 0 },
};
const atlas: Partial<Record<SurfaceKind, THREE.CanvasTexture>> = {};
export function surfaceTexture(kind: SurfaceKind): THREE.CanvasTexture {
  const ready = atlas[kind];
  if (ready) return ready;
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable');
  const img = ctx.createImageData(SIZE, SIZE),
    f = PAINT[kind](),
    d = img.data;
  for (let y = 0, o = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++, o += 4) {
      const [h, r] = f(x / SIZE, y / SIZE);
      d[o] = clamp(h, 0, 1) * 255;
      d[o + 1] = clamp(r, 0, 1) * 255;
      d[o + 2] = d[o];
      d[o + 3] = 255;
    }
  ctx.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  t.colorSpace = THREE.NoColorSpace;
  return (atlas[kind] = t);
}
/** MeshStandardMaterial wearing one of the procedural surfaces. `patch` may edit the shader further; `key` must name that edit. */
export function surfaceMaterial(
  kind: SurfaceKind,
  params: THREE.MeshStandardMaterialParameters = {},
  patch: ShaderPatch | null = null,
  key = '',
) {
  const s = SURFACE[kind],
    t = surfaceTexture(kind),
    m = new THREE.MeshStandardMaterial({
      roughness: 1,
      metalness: s.metalness,
      flatShading: true,
      bumpMap: t,
      roughnessMap: t,
      bumpScale: s.bump,
      ...params,
    });
  m.onBeforeCompile = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      '#include <color_fragment>',
      `
        #include <color_fragment>
        diffuseColor.rgb *= mix(${s.tone[0].toFixed(3)}, ${s.tone[1].toFixed(3)}, texture2D(bumpMap, vBumpMapUv).r);
      `,
    );
    if (patch) patch(sh);
  };
  m.customProgramCacheKey = () => `surface-${kind}-${key}`;
  return m;
}
/** Screen-door dissolve for anything that crowds the lens. */
export const lensFade = (sh: THREE.WebGLProgramParametersWithUniforms) => {
  sh.fragmentShader = sh.fragmentShader.replace(
    '#include <map_fragment>',
    `
      float lens = smoothstep(4.0, 9.0, length(vViewPosition));
      if (lens < fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))))) discard;
    `,
  );
};

/* =====================================================================
   SKY + DIRECTION-AWARE FOG
   Fog takes the sky colour behind each pixel, so distant islands melt
   into the dome with no seam. fogColor.r carries the eclipse amount.
   ===================================================================== */
const rgb = (c: readonly number[]) => `vec3(${c.map(v => v.toFixed(4)).join(',')})`;
export const GL_SKY = /* glsl */ `
  const vec3 SUN_DIR = ${rgb(SUN.toArray())};
  vec3 skyBase(vec3 d, float e){
    float h = max(d.y, 0.0);
    float s = dot(normalize(d.xz + 1e-5), normalize(SUN_DIR.xz)) * .5 + .5;
    float s2 = s * s;
    vec3 hor = mix(${rgb(PALETTE.golden.horizonFar)}, ${rgb(PALETTE.golden.horizonSun)}, s2);
    vec3 mid = mix(${rgb(PALETTE.golden.midFar)}, ${rgb(PALETTE.golden.midSun)}, s2);
    vec3 zen = ${rgb(PALETTE.golden.zenith)};
    vec3 c = mix(hor, mid, smoothstep(0., .26, h));
    c = mix(c, zen, smoothstep(.14, .82, h));
    float a = max(dot(d, SUN_DIR), 0.);
    c += vec3(1., .47, .17) * (pow(a, 7.) * .20 + pow(a, 48.) * .16);
    if (e <= 0.) return c;
    vec3 k = mix(mix(${rgb(PALETTE.eclipse.horizonFar)}, ${rgb(PALETTE.eclipse.horizonSun)}, s2*s2), mix(${rgb(PALETTE.eclipse.midFar)}, ${rgb(PALETTE.eclipse.midSun)}, s2), smoothstep(0., .24, h));
    k = mix(k, ${rgb(PALETTE.eclipse.zenith)}, smoothstep(.12, .70, h)) + vec3(.42,.20,.46) * (pow(a, 9.) * .10 + pow(a, 60.) * .16);
    return mix(c, k, e);
  }
`;
/** Haze under the clouds: ember light low down, bruised violet above. */
export const GL_DEEP = /* glsl */ `
  vec3 deepBase(vec3 d, float e){
    vec3 c = mix(vec3(.30,.085,.055), vec3(.155,.066,.12), smoothstep(-.35,.05,d.y));
    c = mix(c, vec3(.075,.05,.13), smoothstep(.05,.6,d.y));
    return mix(c, c*vec3(.75,.5,.9), e);
  }
`;
export const GL_NOISE = /* glsl */ `
  float h21(vec2 p){
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float vn(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(h21(i), h21(i+vec2(1,0)), f.x), mix(h21(i+vec2(0,1)), h21(i+vec2(1,1)), f.x), f.y);
  }
  float fbm(vec2 p){
    return vn(p)*.52 + vn(p*2.07+3.1)*.27 + vn(p*4.13+7.7)*.14 + vn(p*8.3+1.9)*.07;
  }
`;

Object.assign(THREE.ShaderChunk, {
  fog_pars_vertex: `#ifdef USE_FOG\n varying vec3 vFogRay;\n#endif`,
  fog_vertex: `#ifdef USE_FOG\n vFogRay = mvPosition.xyz * mat3(viewMatrix);\n#endif`,
  fog_pars_fragment: `
    #ifdef USE_FOG
    uniform vec3 fogColor;
    varying vec3 vFogRay;
    uniform float fogDensity;
    ${GL_SKY}
    ${GL_DEEP}
    #endif
  `,
  fog_fragment: `
    #ifdef USE_FOG
    float fogD = length(vFogRay);
    float fogFactor = 1.0 - exp(-fogDensity * fogDensity * fogD * fogD);
    // everything under the clouds sits in their shade, warmed from below by the rivers. fogColor.g is how deep the lens is.
    float fogY = vFogRay.y + cameraPosition.y, shade = smoothstep(${(CFG.seaY + 4).toFixed(1)}, ${(CFG.seaY - 24).toFixed(1)}, fogY);
    gl_FragColor.rgb *= mix(vec3(1.), vec3(.40,.30,.46) + vec3(.62,.20,.05)*smoothstep(-84., ${CFG.lavaY.toFixed(1)}, fogY), shade);
    vec3 fogDir = vFogRay / max(fogD, 1e-4);
    vec3 fogTone = skyBase(fogDir, fogColor.r);
    float fogDeep = max(fogColor.g, shade*.75);
    if (fogDeep > 0.) fogTone = mix(fogTone, deepBase(fogDir, fogColor.r), fogDeep);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogTone, fogFactor);
    #endif
  `,
});

export const skyMaterial = () =>
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: { uTime: TIME, uEcl: ECL, uDeep: DEEP, uSun: { value: 1 } },
    vertexShader: `
      varying vec3 vD;
      void main(){
        vD = position;
        vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
        gl_Position = p.xyww;
      }
    `,
    fragmentShader: `
      ${GL_SKY}
      ${GL_DEEP}
      ${GL_NOISE}
      uniform float uTime, uSun, uEcl, uDeep;
      varying vec3 vD;
      void main(){
        vec3 d = normalize(vD);
        vec3 c = skyBase(d, uEcl);
        float a = max(dot(d, SUN_DIR), 0.);
        if (d.y > 0.) {
          vec2 p = d.xz / (d.y + .16);
          float w = fbm(p * vec2(1.1, 2.6) + uTime * .006 + fbm(p * 2.) * .9);
          float cl = smoothstep(.50, .80, w) * smoothstep(0., .16, d.y) * smoothstep(1.1, .3, d.y);
          vec3 lit = mix(vec3(.78,.44,.48), vec3(1.25,.74,.42), pow(a, 3.) * .7 + .25);
          lit = mix(lit, mix(vec3(.07,.05,.17), vec3(.46,.11,.26), pow(a, 3.)), uEcl);
          c = mix(c, lit, cl * .62);
        }
        // sun disc: its own little shader with limb shading, drifting granulation, haze bars and a turning corona
        vec3 sx = normalize(cross(vec3(0.,1.,0.), SUN_DIR)), sy = cross(SUN_DIR, sx);
        vec2 q = vec2(dot(d, sx), dot(d, sy)) / .086;
        float sr = length(q), sa = atan(q.y, q.x);
        if (a > .5) {
          float disc = 1. - smoothstep(.965, 1., sr);
          float limb = sqrt(max(1. - sr*sr, 0.));
          vec3 body = mix(vec3(1.7,.44,.18), vec3(2.7,1.62,.62), smoothstep(-.9, .8, q.y)) * (.60 + .46*limb);
          body *= .88 + .24*fbm(q*3.2 + vec2(uTime*.05, -uTime*.03));
          float bars = smoothstep(.50, .60, fbm(vec2(q.x*.55 + uTime*.018, q.y*4.6))) * smoothstep(.55, -.75, q.y);
          body = mix(body, vec3(.92,.42,.25), bars*.8);
          float rays = .55 + .45*vn(vec2(sa*5. + uTime*.07, 3.)) * vn(vec2(sa*11. - uTime*.05, 9.));
          vec3 cor = vec3(.80,.36,.12) * exp(-max(sr-1., 0.)*1.9) * rays * .62 + vec3(1.2,.62,.22) * exp(-abs(sr-1.)*22.) * .5;
          c += uSun * mix(cor * (1.-uEcl), vec3(0.), disc);
          c = mix(c, body, disc * uSun);
          // the moon slides across; at totality only the streaming corona and one bead of light remain
          float moon = 1. - smoothstep(.99, 1.03, length(q - vec2(.93,.42)*(1.-uEcl)*2.7));
          c = mix(c, vec3(.010,.007,.026), moon * smoothstep(0., .04, uEcl) * uSun);
          float tot = smoothstep(.72, 1., uEcl) * uSun;
          float stream = .35 + .9*vn(vec2(sa*3. + uTime*.05, 1.))*vn(vec2(sa*8. - uTime*.04, 5.));
          c += tot * step(1., sr) * (vec3(.62,.42,.72)*exp(-(sr-1.)*1.15)*stream + vec3(1.5,1.05,1.4)*exp(-(sr-1.)*16.));
          c += tot * vec3(4.2,3.1,3.) * exp(-dot(q-vec2(.74,.70), q-vec2(.74,.70))*38.);
        }
        if (uEcl > .01 && d.y > .03) {
          vec3 g = d*190., gi = floor(g);
          float st = h21(gi.xy + gi.z*7.13);
          c += vec3(.85,.88,1.1)*step(.9955, st)*smoothstep(.42,.05,length(fract(g)-.5))*uEcl*(.7+.5*sin(uTime*2.3+st*999.))*smoothstep(.03,.35,d.y)*1.3;
        }
        c = mix(c, deepBase(d, uEcl), uDeep*smoothstep(.75,.3,d.y)); // under the clouds only the light straight up gets through
        gl_FragColor = vec4(c, 1.);
      }
    `,
  });

/* =====================================================================
   CLOUD SEA
   ===================================================================== */
/** Displaced vapour layer, seen from both sides. `roots` are vec3(x, z, radius) where an island pierces it: those rings get swell and
    foam. `wells` are openings over the wind columns, where the layer funnels down and tears away. */
export function cloudSeaMaterial(roots: THREE.Vector3[], wells: THREE.Vector3[]) {
  const holes = `
    float well(vec2 q){
      float e = 1e3;
      for (int i = 0; i < ${wells.length}; i++) e = min(e, length(q-uWell[i].xy) - uWell[i].z);
      return e;
    }
  `;
  const wave = `
    float sea(vec2 q){
      float t = uTime;
      vec2 w = q + vec2(sin(q.y*.021+t*.12), cos(q.x*.019-t*.1))*9.;
      float n = vn(w*.030+vec2(t*.05,-t*.03));
      n = 1.-abs(n*2.-1.);
      return n*n*7.5 + sin(w.x*.045+t*.5)*1.3 + sin(w.y*.06-t*.42)*1.1 + vn(w*.11+t*.12)*2.4 - 5.;
    }
    float shore(vec2 q, out float lap){
      float f = 0.;
      lap = 0.;
      float wob = (vn(q*.13+uTime*.16)-.5)*8.;
      for (int i = 0; i < ${roots.length}; i++) {
        float e = length(q-uIsl[i].xy) - uIsl[i].z + wob;
        float b = smoothstep(13.,0.,e);
        if (b > f) {
          f = b;
          lap = e;
        }
      }
      return f;
    }
  `;
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    flatShading: true,
    envMapIntensity: 0.6,
    side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (s: THREE.WebGLProgramParametersWithUniforms) => {
    s.uniforms.uTime = TIME;
    s.uniforms.uIsl = { value: roots };
    s.uniforms.uWell = { value: wells };
    s.vertexShader =
      `
        uniform float uTime;
        uniform vec3 uIsl[${roots.length}];
        uniform vec3 uWell[${wells.length}];
        varying float vH;
        varying vec2 vW;
        ${GL_NOISE}
        ${wave}
        ${holes}
      ` +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
          vec3 transformed = position;
          vW = position.xz;
          float lp;
          float sh = shore(position.xz, lp);
          vH = sea(position.xz) + sh*(2.2 + sin(lp*.6+uTime*1.4)*1.1);
          float we = well(position.xz);
          transformed.y += vH * smoothstep(0.,16.,we) - 7.*smoothstep(15.,-3.,we);
        `,
      );
    s.fragmentShader =
      `
        uniform float uTime;
        uniform vec3 uIsl[${roots.length}];
        uniform vec3 uWell[${wells.length}];
        varying float vH;
        varying vec2 vW;
        ${GL_NOISE}
        ${wave}
        ${holes}
      ` +
      s.fragmentShader
        .replace(
          '#include <color_fragment>',
          `
            float we = well(vW) + (vn(vW*.16+uTime*.12)-.5)*9. + (vn(vW*.6-uTime*.3)-.5)*3.;
            if (we < 0.) discard;
            float torn = smoothstep(7.,0.,we);
            float k = smoothstep(-5.,5.5,vH);
            diffuseColor.rgb = mix(vec3(.42,.36,.64), vec3(1.,.88,.82), k);
            float lap;
            float sh = shore(vW, lap);
            float lace = vn(vW*.42+vec2(uTime*.22,-uTime*.15))*.6 + vn(vW*1.05-uTime*.2)*.4;
            float foam = sh*smoothstep(.50,.62, lace*.55 + (.5+.5*sin(lap*.95+uTime*1.7))*.38 + sh*.22); // breakers lapping outward from the rock
            foam = max(foam, smoothstep(1.6,4.6,vH)*smoothstep(.50,.60,lace)*.85);
            foam = clamp(foam + torn*.7, 0., 1.); // whitecaps on the tallest waves
            diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,.97,.93), foam);
          `,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
            totalEmissiveRadiance += mix(vec3(.085,.06,.16), vec3(.20,.11,.09), k) + vec3(.22,.17,.15)*foam;
            totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(.035,.018,.075)*(.5+k) + vec3(.10,.045,.12)*foam, fogColor.r);
            if (!gl_FrontFacing) {
              // from the canyon: a low ceiling, lit in patches by the rivers and glowing around the openings
              diffuseColor.rgb *= .30;
              totalEmissiveRadiance = vec3(.030,.020,.055) + vec3(.13,.038,.018)*(1.-k) + vec3(.62,.42,.30)*torn*(1.-fogColor.r*.6);
            }
            vec3 seaN = normalize((vec4(normal, 0.)*viewMatrix).xyz);
            vec3 seaR = reflect(normalize(vFogRay), normalize(seaN + vec3(0.,1.1,0.)));
            float path = max(dot(seaR, SUN_DIR), 0.);
            totalEmissiveRadiance += mix(vec3(1.9,.86,.30), vec3(.95,.36,.70), fogColor.r)*(pow(path, 26.)*.55 + pow(path, 160.)*1.6*step(.52, lace))*(gl_FrontFacing ? 1. : 0.); // glitter road under the sun
          `,
        );
  };
  mat.customProgramCacheKey = () => 'cloud-sea';
  return mat;
}
/** Soft-lit cumulus billows that sit half sunk in the sea. */
export function billowMaterial() {
  const mat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true, envMapIntensity: 0.6 });
  mat.onBeforeCompile = (s: THREE.WebGLProgramParametersWithUniforms) => {
    s.uniforms.uTime = TIME;
    s.vertexShader =
      `uniform float uTime; varying float vK;\n${GL_NOISE}\n` +
      s.vertexShader.replace(
        '#include <begin_vertex>',
        `
          vec3 transformed = position;
          vec2 id = instanceMatrix[3].xz;
          transformed *= .86 + .30*vn(position.xz*2.1+position.y*1.7+id*.37+uTime*.05);
          transformed.y += sin(uTime*.25+id.x)*.05;
          vK = position.y;
        `,
      );
    s.fragmentShader =
      'varying float vK;\n' +
      s.fragmentShader
        .replace(
          '#include <color_fragment>',
          `diffuseColor.rgb = mix(vec3(.55,.45,.68), vec3(1.,.93,.88), smoothstep(-.3,.75,vK));`,
        )
        .replace(
          '#include <emissivemap_fragment>',
          `
            totalEmissiveRadiance += mix(vec3(.10,.07,.16), vec3(.20,.12,.10), smoothstep(-.3,.8,vK));
            totalEmissiveRadiance = mix(totalEmissiveRadiance, vec3(.03,.015,.06), fogColor.r);
          `,
        );
  };
  mat.customProgramCacheKey = () => 'billow';
  return mat;
}
/** Falling water: two noise layers scroll down the ribbon's UVs and tear into threads near the bottom. */
export function waterfallMaterial() {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: `
      uniform float uTime;
      attribute float aLen;
      varying vec2 vUv;
      varying float vLen;
      #include <fog_pars_vertex>
      void main(){
        vUv=uv;
        vLen=aLen;
        vec3 p=position;
        float sway=smoothstep(.25,1.,uv.y);
        p.x+=sin(uTime*1.3+uv.y*9.+position.z)*.22*sway;
        p.z+=cos(uTime*1.1+uv.y*7.+position.x)*.22*sway;
        vec4 mvPosition=modelViewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vUv;
      varying float vLen;
      ${GL_NOISE}
      #include <fog_pars_fragment>
      void main(){
        float e=fogColor.r, y=vUv.y*vLen;
        float a=vn(vec2(vUv.x*7., y*.16-uTime*1.9)), b=vn(vec2(vUv.x*19.+3., y*.42-uTime*3.3));
        float n=a*.55+b*.45;
        float side=smoothstep(0.,.14,vUv.x)*smoothstep(1.,.86,vUv.x), torn=smoothstep(.30,.95,vUv.y);
        float body=mix(.62, smoothstep(.34,.66,n), .35+torn*.65);
        float al=side*body*smoothstep(1.,.86,vUv.y)*.88;
        vec3 c=mix(mix(vec3(.46,.62,.78),vec3(.20,.20,.52),e), mix(vec3(1.05,.97,.92),vec3(.80,.58,.98),e), smoothstep(.38,.74,n));
        c+=mix(vec3(.55,.30,.12),vec3(.25,.08,.25),e)*pow(b,4.);
        gl_FragColor=vec4(c,al);
      #include <fog_fragment>
      }
    `,
  });
  m.uniforms.uTime = TIME;
  return m;
}
/** Spray at the foot of a waterfall: instanced puffs that rise, swell and thin out entirely on the GPU. */
export function mistMaterial() {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: `
      uniform float uTime;
      varying vec2 vP;
      varying float vA;
      #include <fog_pars_vertex>
      void main(){
        vec3 o=instanceMatrix[3].xyz;
        float seed=instanceMatrix[0].x, t=fract(uTime*(.16+seed*.10)+seed*7.3);
        float ang=seed*43.;
        o+=vec3(cos(ang),0.,sin(ang))*(1.2+seed*3.4+t*8.);
        o.y+=t*(5.+seed*7.);
        vA=smoothstep(0.,.18,t)*smoothstep(1.,.45,t);
        vP=position.xy;
        vec4 mvPosition=viewMatrix*vec4(o,1.);
        mvPosition.xy+=position.xy*(2.+t*4.6);
        gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }
    `,
    fragmentShader: `
      varying vec2 vP;
      varying float vA;
      #include <fog_pars_fragment>
      void main(){
        float g=max(1.-length(vP),0.);
        gl_FragColor=vec4(mix(vec3(1.02,.94,.92),vec3(.62,.44,.86),fogColor.r), g*g*vA*.30);
      #include <fog_fragment>
      }
    `,
  });
  m.uniforms.uTime = TIME;
  return m;
}

/* =====================================================================
   ENERGY SHIELDS, BEAMS, PLASMA, HOLOGRAM
   ===================================================================== */
/** Geodesic sphere whose triangles carry barycentrics: the border between the two nearest corners draws perfect hexagons with no UV seam. */
export const shieldGeometry = (detail: number) => {
  const g = new THREE.IcosahedronGeometry(1, detail),
    p = g.attributes.position,
    n = p.count,
    bary = new Float32Array(n * 3),
    seed = new Float32Array(n * 3),
    id = (i: number) => hash2(Math.round(p.getX(i) * 90) + 3, Math.round(p.getY(i) * 90) + Math.round(p.getZ(i) * 90) * 1.37);
  for (let i = 0; i < n; i += 3) {
    const a = id(i),
      b = id(i + 1),
      c = id(i + 2);
    for (let k = 0; k < 3; k++) {
      bary[(i + k) * 3 + k] = 1;
      seed.set([a, b, c], (i + k) * 3);
    }
  }
  g.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
  return g;
};
/** Fresnel rim, hex lattice, and ripples that spread from up to four world-space impacts. */
export const shieldMaterial = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: TIME },
    vertexShader: `
      attribute vec3 aBary, aSeed;
      attribute vec4 aTint, aImp0, aImp1, aImp2, aImp3; // rgb + power, then direction + time of the last four hits
      varying vec3 vB, vS, vDir, vN, vV;
      varying vec4 vTint, vI0, vI1, vI2, vI3;
      void main(){
        vTint=aTint;
        vI0=aImp0; vI1=aImp1; vI2=aImp2; vI3=aImp3;
        vB=aBary;
        vS=aSeed;
        vDir=position;
        mat3 I=mat3(instanceMatrix);
        vec4 m=modelViewMatrix*instanceMatrix*vec4(position,1.);
        vN=normalMatrix*(I*(position/vec3(dot(I[0],I[0]),dot(I[1],I[1]),dot(I[2],I[2]))));
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vB,vS,vDir,vN,vV;
      varying vec4 vTint,vI0,vI1,vI2,vI3;
      void main(){
        vec3 uC=vTint.rgb;
        float uPower=vTint.a;
        vec4 uImp[4];
        uImp[0]=vI0; uImp[1]=vI1; uImp[2]=vI2; uImp[3]=vI3;
        float hi=max(vB.x,max(vB.y,vB.z)), lo=min(vB.x,min(vB.y,vB.z)), mid=1.-hi-lo;
        float edge=1.-smoothstep(.02,.13,hi-mid);
        float id = hi==vB.x ? vS.x : hi==vB.y ? vS.y : vS.z;
        vec3 dir=normalize(vDir);
        float fres=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.6);
        float hot=0., ring=0.;
        for(int i=0;i<4;i++){
          float age=uTime-uImp[i].w;
          if(age<0.||age>1.4) continue;
          float ang=acos(clamp(dot(dir,uImp[i].xyz),-1.,1.));
          hot+=exp(-ang*ang*16.)*exp(-age*6.5)*3.2;
          float w=(ang-age*3.4)*6.5;
          ring+=exp(-w*w)*exp(-age*2.6)*1.5;
        }
        float cell=smoothstep(.72,1.,sin(uTime*1.6+id*40.)*.5+.5)*.16;
        float scan=smoothstep(.92,1.,sin(dir.y*7.-uTime*2.2))*.10;
        float v=fres*.80 + edge*(.035+fres*.65+cell+scan+hot*.8+ring*1.5) + hot + ring*(.18+id*.45) + cell*fres;
        gl_FragColor=vec4(mix(uC,vec3(1.9,1.8,1.7),clamp(hot*.45,0.,.8))*v*uPower,1.);
      }
    `,
  });
/** Drone sightline: a wide dashed wash that tightens into a white-hot thread as it locks. */
export const sightlineMaterial = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: TIME, uK: { value: 0 }, uLock: { value: 0 }, uL: { value: 1 } },
    vertexShader: `
      varying float vZ;
      varying vec3 vN,vV;
      void main(){
        vZ=position.z;
        vec4 m=modelViewMatrix*vec4(position,1.);
        vN=normalMatrix*vec3(position.xy,0.);
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      uniform float uTime,uK,uLock,uL;
      varying float vZ;
      varying vec3 vN,vV;
      void main(){
        float f=abs(dot(normalize(vN),normalize(vV)));
        float dash=.55+.45*smoothstep(.2,.5,abs(fract(vZ*uL*.16-uTime*(1.+uK*3.5))-.5)*2.);
        vec3 c=mix(vec3(1.5,.50,.12),vec3(3.6,.75,.22),uK);
        c=mix(c,vec3(4.2,2.8,2.),uLock);
        gl_FragColor=vec4(c*mix(pow(f,.6)*.16,pow(f,1.5),uK)*mix(dash,1.,uLock)*(.35+uK*.75),1.);
      }
    `,
  });
/** `wobble` is how much the surface boils: a ball of plasma a lot, anything with edges hardly at all. */
export const plasmaMaterial = (wobble = 0.16) =>
  new THREE.ShaderMaterial({
    uniforms: { uTime: TIME, uWobble: { value: wobble } },
    vertexShader: `
      uniform float uTime,uWobble;
      varying vec3 vN,vV,vC;
      varying float vP;
      void main(){
        vC=instanceColor;
        vP=sin(position.x*5.+uTime*19.)*sin(position.y*6.-uTime*15.)*sin(position.z*5.+uTime*12.);
        vec4 m=modelViewMatrix*instanceMatrix*vec4(position*(1.+vP*uWobble),1.);
        vN=normalMatrix*mat3(instanceMatrix)*normal;
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      varying vec3 vN,vV,vC;
      varying float vP;
      void main(){
        float f=abs(dot(normalize(vN),normalize(vV)));
        gl_FragColor=vec4(mix(vC*.75,vC+vec3(1.6),smoothstep(.45,1.,f+vP*.25)),1.);
      }
    `,
  });
/** The Warden's sweeping beam and pylon tethers. uHot 0 is a dashed warning, 1 is the burning core. */
export const beamMaterial = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: TIME, uHot: { value: 0 }, uA: { value: 1 }, uL: { value: 1 } },
    vertexShader: `
      varying float vZ;
      varying vec3 vN,vV;
      void main(){
        vZ=position.z;
        vec4 m=modelViewMatrix*vec4(position,1.);
        vN=normalMatrix*vec3(position.xy,0.);
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      uniform float uTime,uHot,uA,uL;
      varying float vZ;
      varying vec3 vN,vV;
      void main(){
        float f=abs(dot(normalize(vN),normalize(vV)));
        float z=vZ*uL;
        float w=.75+.25*sin(z*.9-uTime*38.)*sin(z*.37+uTime*21.);
        float dash=.35+.65*step(.5,fract(z*.13-uTime*2.2));
        vec3 c=mix(vec3(1.5,.16,.42)*dash*f*.7, vec3(1.15,.12,.34)*pow(f,1.2)*w+vec3(1.9,1.5,1.7)*pow(f,9.), uHot);
        gl_FragColor=vec4(c*uA,1.);
      }
    `,
  });
/** Ground path the beam will follow: chevrons first, then a burn that chases uHead. */
export const beamPathMaterial = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    uniforms: { uTime: TIME, uWarn: { value: 0 }, uHead: { value: -1 }, uLen: { value: 1 }, uA: { value: 1 } },
    vertexShader: `
      varying vec2 v;
      void main(){
        v=uv;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader: `
      uniform float uTime,uWarn,uHead,uLen,uA;
      varying vec2 v;
      void main(){
        float x=abs(v.y*2.-1.);
        float edge=smoothstep(.80,.92,x)*smoothstep(1.,.96,x);
        float ch=smoothstep(.5,.62,fract(v.x*uLen*.16+x*.42-uTime*2.6));
        float shown=step(v.x,uWarn*1.02);
        vec3 c=vec3(1.15,.14,.28)*(edge*.9+ch*.34*max(1.-x,0.)+.05)*shown*step(uHead,v.x);
        float burn=step(v.x,uHead)*exp(-(uHead-v.x)*7.);
        c+=mix(vec3(2.4,.35,.2),vec3(3.2,1.9,1.4),burn)*burn*pow(max(1.-x,0.),1.5)*.6;
        gl_FragColor=vec4(c*uA,1.);
      }
    `,
  });
/** Cyan wireframe hologram for the ghost racer. Needs an aBary attribute. */
export const hologramMaterial = (uniforms: Uniforms) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms,
    vertexShader: `
      attribute vec3 aBary;
      varying vec3 vB,vN,vV;
      varying float vY;
      void main(){
        vB=aBary;
        vec4 m=modelViewMatrix*vec4(position,1.);
        vY=(modelMatrix*vec4(position,1.)).y;
        vN=normalMatrix*normal;
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      uniform float uTime,uA;
      varying vec3 vB,vN,vV;
      varying float vY;
      void main(){
        vec3 w=fwidth(vB);
        vec3 e=smoothstep(vec3(0.),w*1.3,vB);
        float line=1.-min(e.x,min(e.y,e.z));
        float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.);
        float scan=.72+.28*sin(vY*16.-uTime*7.);
        gl_FragColor=vec4(vec3(.07,.60,.74)*(f*.62+line*.60+.05)*scan*uA,1.);
      }
    `,
  });

/* =====================================================================
   CANYON RIVERS AND WIND COLUMNS
   ===================================================================== */
/** Molten rivers: dark crust plates drifting on a bright seam. */
export const lavaMaterial = () => {
  const m = new THREE.ShaderMaterial({
    fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    vertexShader: `
      varying vec2 vW;
      #include <fog_pars_vertex>
      void main(){
        vec4 w=modelMatrix*vec4(position,1.);
        vW=w.xz;
        vec4 mvPosition=viewMatrix*w;
        gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec2 vW;
      ${GL_NOISE}
      #include <fog_pars_fragment>
      void main(){
        vec2 p=vW*.045+vec2(uTime*.02,-uTime*.03);
        vec2 q=p+vec2(fbm(p*1.7+uTime*.03),fbm(p*1.7+9.-uTime*.02))*1.4;
        float n=fbm(q*1.6), crust=smoothstep(.40,.62,n), seam=1.-smoothstep(0.,.085,abs(n-.42));
        vec3 hot=mix(vec3(2.6,.62,.10), vec3(4.2,1.9,.45), seam);
        hot=mix(hot, vec3(2.4,.25,.85)+seam*vec3(1.6,.5,1.2), fogColor.r*.8);
        gl_FragColor=vec4(mix(hot, vec3(.11,.035,.045)+hot*seam*.5, crust), 1.);
      #include <fog_fragment>
      }
    `,
  });
  m.uniforms.uTime = TIME;
  return m;
};
/** Rising air: threads winding up an open cylinder, brightest at the edges, with a pulse travelling upward. */
export const draftMaterial = (blow: { value: number }) =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: TIME, uEcl: ECL, uBlow: blow },
    vertexShader: `
      varying vec3 vW,vN,vV;
      varying float vK,vA;
      void main(){
        vec4 w=instanceMatrix*vec4(position,1.);
        vW=w.xyz;
        vK=position.y;
        vA=atan(position.z,position.x);
        vN=normalize(vec3(position.x,0.,position.z));
        vV=cameraPosition-w.xyz;
        gl_Position=projectionMatrix*viewMatrix*w;
      }
    `,
    fragmentShader: `
      uniform float uTime,uEcl,uBlow;
      varying vec3 vW,vN,vV;
      varying float vK,vA;
      ${GL_NOISE}
      void main(){
        float d=length(vV), a=vA/6.28318;
        float twist=a*7.+vW.y*.022;
        float t1=vn(vec2(twist*2., vW.y*.035-uTime*2.1)), t2=vn(vec2(twist*5.+3., vW.y*.07-uTime*3.4));
        float thread=smoothstep(.55,.95,t1)*.8+smoothstep(.62,.98,t2)*.7;
        float seam=smoothstep(0.,.04,a+.5)*smoothstep(.5,.46,a); // hides where the angle wraps
        float pulse=pow(.5+.5*sin(vW.y*.12-uTime*5.),10.)*.35;
        float edge=1.-abs(dot(vN, normalize(vec3(vV.x,0.,vV.z))));
        float k=(thread*seam+pulse)*(.16+edge*edge*.9);
        k*=smoothstep(0.,.06,vK)*smoothstep(1.,.82,vK)*smoothstep(3.,16.,d)*exp(-d*.0026)*uBlow*step(vK, uBlow*1.02);
        gl_FragColor=vec4(mix(vec3(.55,1.5,1.45), vec3(1.2,.75,1.9), uEcl)*k, 1.);
      }
    `,
  });
/** Turret beam, instanced: a dashed thread while it follows you, solid once it commits, a white-hot bar when it fires. aK = charge, stage, length. */
export const rayMaterial = () =>
  new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: TIME },
    vertexShader: `
      attribute vec3 aK;
      varying vec3 vK,vN,vV;
      varying float vZ;
      void main(){
        vK=aK;
        vZ=position.z;
        vec4 m=modelViewMatrix*instanceMatrix*vec4(position,1.);
        vN=normalMatrix*mat3(instanceMatrix)*vec3(position.xy,0.);
        vV=-m.xyz;
        gl_Position=projectionMatrix*m;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      varying vec3 vK,vN,vV;
      varying float vZ;
      void main(){
        float f=abs(dot(normalize(vN),normalize(vV)));
        float dash=.4+.6*smoothstep(.2,.5,abs(fract(vZ*vK.z*.12-uTime*3.)-.5)*2.);
        float lock=step(.5,vK.y), hot=step(1.5,vK.y);
        vec3 c=mix(vec3(2.2,.25,.55)*dash*(.35+vK.x*.8), vec3(4.,1.1,1.2), lock);
        c=mix(c, vec3(6.,3.4,3.)*vK.x, hot);
        gl_FragColor=vec4(c*pow(f,1.4),1.);
      }
    `,
  });
