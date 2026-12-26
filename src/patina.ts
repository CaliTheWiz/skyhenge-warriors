/* SKYHENGE WARRIORS / patina.ts
   One shader for everything carved: stone, gold and painted hulls all answer to the same light and wear the same way.
   It adds four things to the standard lit material, the way big games do:
     shade    creases and contact points go dark, from light baked while the game loads (bake.ts)
     wear     sharp outside edges are chipped pale, or rubbed back to bright gold
     dirt     grime sits in the hollows of the surface and wherever the sky can't reach; moss takes the sheltered tops
     bounce   sunlit ground throws its colour back up, rune strokes light the stone around them, lava lights from below
   A mesh opts in with two attributes, aLook (shade, gold, glow) and aEdge (see bake.ts). Open ground has neither: it is drawn
   `bare`, with the baked island light and nothing else, because it fills most of the screen and must stay cheap.
   Only the showcase scene uses this so far: the Sun Gate island, the Kestrel and the Gatekeeper. */
import * as THREE from 'three';
import { CFG } from './config';
import { SURFACE, surfaceTexture } from './textures';
import type { IslandLight } from './bake';
import type { ShaderPatch, SurfaceKind } from './types';

/** The carved stone everything in the showcase is cut from, palest first, and the dark stone of the sky spires. */
export const CARVED = { stone: [0xd9c6a4, 0xcdb793, 0xc2aa88, 0xb89f80], warm: 0xb9997c, belly: 0xe2d2b8, dark: 0x4a3d6b };
/** How strongly each kind of surface takes each layer. `under` is what wear exposes: 0 paler stone, 1 the gold beneath paint. */
export interface PatinaSpec {
  wear?: number;
  moss?: number;
  dirt?: number;
  /** 1 makes the whole material gold; otherwise the mesh marks its gold parts in aLook. */
  gold?: number;
  under?: number;
  /** 0 wears every edge evenly, as on old stone; 1 breaks the wear into chips, as on paint. */
  chip?: number;
  /** How far the surface's own relief darkens and lifts its colour, in place of the surface's usual range. */
  tone?: [number, number];
  /** For open ground: baked light and grime only, in a shorter shader. The mesh needs no aLook or aEdge. */
  bare?: boolean;
}

const blank2 = new THREE.DataTexture(new Uint8Array([255, 0, 255, 0]), 1, 1, THREE.RGBAFormat),
  blank3 = new THREE.Data3DTexture(new Uint8Array(4), 1, 1, 1);
blank2.needsUpdate = blank3.needsUpdate = true;
/** Shared by every patina material. The island's baked light is plugged in by `lightIsland`. */
export const PATINA = {
  uPatGround: { value: blank2 as THREE.Texture },
  uPatAir: { value: blank3 as THREE.Texture },
  /** x0, z0, 1 / width of the baked square, and 1 once it exists. */
  uPatBox: { value: new THREE.Vector4(0, 0, 1, 0) },
  /** Lowest ground and its range; lowest air cell and its range. */
  uPatSpan: { value: new THREE.Vector4(0, 1, 0, 1) },
  /** Sunlight as the ground returns it. */
  uPatSun: { value: new THREE.Color(0, 0, 0) },
  /** The colour runes burn in the current mood. */
  uPatRune: { value: new THREE.Color(0, 0, 0) },
};
export function lightIsland(l: IslandLight) {
  PATINA.uPatGround.value = l.ground;
  PATINA.uPatAir.value = l.air;
  PATINA.uPatBox.value.copy(l.box).setW(1);
  PATINA.uPatSpan.value.copy(l.span);
}
/** GLSL that finds a world position in the baked square. Used here and by the grass. */
export const GL_ISLAND = /* glsl */ `
  uniform sampler2D uPatGround;
  uniform vec4 uPatBox, uPatSpan;
  /** rgb: open sky, height, sunlight. a: 1 on the island, fading to 0 past its edge. */
  vec4 patGround(vec2 xz){
    vec2 uv = (xz - uPatBox.xy) * uPatBox.z;
    vec4 g = texture2D(uPatGround, uv);
    g.a *= uPatBox.w * step(0., min(uv.x, uv.y)) * step(max(uv.x, uv.y), 1.);
    return g;
  }
`;

const VERT_PARS = /* glsl */ `
  varying vec3 vPatW;
  #ifndef PAT_BARE
    attribute vec3 aEdge, aLook;
    varying vec3 vEdge, vLook, vRune;
    #ifdef USE_INSTANCING
      attribute vec3 aRune;
    #else
      uniform vec3 uPatGlow;
    #endif
  #endif
`;
const VERT = /* glsl */ `
  #include <project_vertex>
  vec4 patW = vec4(transformed, 1.);
  #ifdef USE_BATCHING
    patW = batchingMatrix * patW;
  #endif
  #ifdef USE_INSTANCING
    patW = instanceMatrix * patW;
  #endif
  vPatW = (modelMatrix * patW).xyz;
  #ifndef PAT_BARE
    #ifdef USE_INSTANCING
      vRune = aRune;
    #else
      vRune = uPatGlow;
    #endif
    vEdge = aEdge;
    vLook = aLook;
  #endif
`;
const FRAG_PARS = /* glsl */ `
  ${GL_ISLAND}
  uniform highp sampler3D uPatAir;
  uniform vec3 uPatSun, uPatRune;
  uniform vec4 uPatSurf; // tone low, tone high, gold, wear
  uniform vec4 uPatMix; // moss, dirt, what wear exposes, how chipped the wear is
  varying vec3 vPatW;
  #ifdef PAT_BARE
    const vec3 vLook = vec3(0.);
    const vec3 vRune = vec3(0.);
  #else
    varying vec3 vEdge, vLook, vRune;
  #endif
  const vec3 PAT_GOLD = vec3(.95, .52, .13);
  float patHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float patNoise(vec2 p){
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(patHash(i), patHash(i + vec2(1., 0.)), f.x), mix(patHash(i + vec2(0., 1.)), patHash(i + vec2(1.)), f.x), f.y);
  }
`;
/** Runs where the base colour is settled: works out the layers and paints them into the colour. */
const FRAG_COLOUR = /* glsl */ `
  #include <color_fragment>
  float patH = texture2D(bumpMap, vBumpMapUv).r;
  diffuseColor.rgb *= mix(uPatSurf.x, uPatSurf.y, patH);
  vec3 patN = normalize(cross(dFdx(vPatW), dFdy(vPatW)));
  // --- baked light ---
  vec4 patG = patGround(vPatW.xz);
  float patUp = vPatW.y - (uPatSpan.x + patG.g * uPatSpan.y);
  // the ground's own shade climbs a little way up whatever stands on it
  float patFoot = (1. - patG.r) * patG.a * exp(-max(patUp, 0.) * .7);
  patFoot *= mix(.3, 1., smoothstep(.3, .05, patUp) * smoothstep(.45, .85, patN.y)); // in full only on the ground itself
  float patOcc = 1. - (1. - vLook.x) * (1. - patFoot);
  vec3 patAt = vPatW + patN * 1.1;
  vec3 patUvw = vec3((patAt.x - uPatBox.x) * uPatBox.z, (patAt.y - uPatSpan.z) / uPatSpan.w, (patAt.z - uPatBox.y) * uPatBox.z);
  vec3 patEdge = smoothstep(vec3(0.), vec3(.06), patUvw) * smoothstep(vec3(1.), vec3(.94), patUvw);
  vec4 patAir = texture(uPatAir, patUvw) * (uPatBox.w * patEdge.x * patEdge.y * patEdge.z);
  // --- layers ---
  #ifdef PAT_BARE
    // open ground has no edges to wear and nothing to gild: it takes the baked light and a little grime, and that is all
    float patWear = 0., patGold = 0., patMoss = 0.;
    float patDirt = clamp(patOcc * 1.1 + (1. - patH) * .6 - .62, 0., .8) * uPatMix.y;
    diffuseColor.rgb *= mix(vec3(1.), vec3(.58, .45, .36), patDirt);
  #else
  float patWide = texture2D(bumpMap, vBumpMapUv * .23 + .37).r;
  float patNear = max(vEdge.x, max(vEdge.y, vEdge.z));
  // wear starts at the edges and breaks up into chips; on paint a few chips reach the open panels too
  float patGrit = patNoise(vBumpMapUv * 21.);
  float patChip = (patH - .5) * .5 + (patWide - .5) * .3 + (patGrit - .5) * (.5 + uPatMix.w * 1.3) - uPatMix.w * .34;
  float patWear = smoothstep(.5, .8, patNear * 1.15 + patChip) * uPatSurf.w;
  // grime and moss climb a little way up whatever stands on the island
  float patClimb = patG.a * exp(-max(patUp, 0.) * .9) * uPatMix.x;
  float patGold = max(vLook.y, uPatSurf.z);
  float patStreak = texture2D(bumpMap, vec2((vPatW.x + vPatW.z) * .31, vPatW.y * .017)).g;
  float patDirt = clamp(patOcc * 1.1 + patClimb * .55 + (1. - patH) * .6 + (patStreak - .86) * 2.2 * (1. - abs(patN.y)) - .62, 0., .8) * uPatMix.y * (1. - patWear);
  float patMoss = smoothstep(.62, .86, patWide * .5 + max(patN.y, 0.) * .35 + patOcc * .55 + patClimb * .3 + (1. - patH) * .12) * uPatMix.x * (1. - patGold) * (1. - patWear);
  vec3 patBase = diffuseColor.rgb;
  patBase *= mix(vec3(1.), vec3(.58, .45, .36), patDirt);
  patBase = mix(patBase, patBase * 1.5 + .07, patWear * (1. - uPatMix.z));
  patBase = mix(patBase, vec3(.30, .32, .10) * (.75 + patH * .6), patMoss * .8);
  patGold = max(patGold, patWear * uPatMix.z);
  vec3 patMetal = PAT_GOLD * (.78 + patH * .3);
  patMetal = mix(patMetal, patMetal * vec3(.50, .40, .30), patDirt * .9);
  patMetal = mix(patMetal, vec3(1., .66, .24), patWear * .5);
  diffuseColor.rgb = mix(patBase, patMetal, patGold);
  #endif
`;
const FRAG_ROUGH = /* glsl */ `
  #include <roughnessmap_fragment>
  roughnessFactor = mix(roughnessFactor, .40 + patH * .2, patGold);
  roughnessFactor = clamp(roughnessFactor + patDirt * .3 + patMoss * .25 - patWear * patGold * .12, .06, 1.);
`;
const FRAG_METAL = /* glsl */ `
  #include <metalnessmap_fragment>
  metalnessFactor = mix(metalnessFactor, 1., patGold) * (1. - patMoss);
`;
/** Runs after the lights: shade takes the sky light out of shut-in places, then the baked bounce and glow go in. */
const FRAG_LIGHT = /* glsl */ `
  float patVis = 1. - patOcc * .92;
  reflectedLight.indirectDiffuse *= patVis;
  reflectedLight.indirectSpecular *= patVis * patVis;
  // tight creases lose some sun as well, which is what plants an object on the ground
  float patSun = (1. - vLook.x * .6) * (1. - patFoot * .75);
  reflectedLight.directDiffuse *= patSun;
  // gold may glint, but a glint is small: left alone, one facet catching the low sun blooms across the whole screen
  reflectedLight.directSpecular = min(reflectedLight.directSpecular * patSun, vec3(1.8));
  // On the island the light from below is the baked bounce, so the flat fill the sky light gives every underside comes out
  // first. Shadowed corners go cooler and darker; anything beside sunlit ground is warmed by that ground's own colour.
  float patBelow = .5 - .5 * patN.y;
  reflectedLight.indirectDiffuse *= 1. - .55 * patBelow * patG.a;
  vec3 patLight = patAir.rgb * uPatSun * patBelow * patVis;
  patLight += uPatRune * patAir.a * patAir.a + vRune * vLook.z;
  // under the clouds the rivers light everything from beneath
  float patDeep = smoothstep(${(CFG.seaY + 4).toFixed(1)}, ${(CFG.seaY - 24).toFixed(1)}, vPatW.y);
  patLight += vec3(2.6, .62, .12) * patDeep * (.5 - .5 * patN.y) * (.35 + .65 * smoothstep(-70., ${CFG.lavaY.toFixed(1)}, vPatW.y)) * patVis;
  reflectedLight.indirectDiffuse += patLight * BRDF_Lambert(material.diffuseContribution);
  reflectedLight.indirectSpecular += patLight * RECIPROCAL_PI * material.specularColorBlended * (.35 + .65 * material.roughness);
`;

/** A lit material wearing one of the procedural surfaces, with the patina layers. Materials that differ only in their
    numbers share one compiled shader, so the look costs four programs however widely it is used. */
export function patinaMaterial(
  kind: SurfaceKind,
  params: THREE.MeshStandardMaterialParameters = {},
  spec: PatinaSpec = {},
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
      vertexColors: true,
      ...params,
    }),
    own = {
      uPatSurf: { value: new THREE.Vector4(...(spec.tone ?? s.tone), spec.gold ?? 0, spec.wear ?? 1) },
      uPatMix: { value: new THREE.Vector4(spec.moss ?? 0, spec.dirt ?? 1, spec.under ?? 0, spec.chip ?? 0) },
      uPatGlow: { value: new THREE.Color(0, 0, 0) },
    };
  m.userData.patina = own;
  m.onBeforeCompile = (sh: THREE.WebGLProgramParametersWithUniforms) => {
    Object.assign(sh.uniforms, PATINA, own);
    const bare = spec.bare ? '#define PAT_BARE\n' : '';
    sh.vertexShader = bare + VERT_PARS + sh.vertexShader.replace('#include <project_vertex>', VERT);
    sh.fragmentShader =
      bare +
      FRAG_PARS +
      sh.fragmentShader
        .replace('#include <color_fragment>', FRAG_COLOUR)
        .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
        .replace('#include <metalnessmap_fragment>', FRAG_METAL)
        .replace('#include <aomap_fragment>', FRAG_LIGHT);
    if (patch) patch(sh);
  };
  m.customProgramCacheKey = () => `patina-${key}${spec.bare ? '-bare' : ''}`;
  return m;
}
/** The colour a patina material's own glowing parts throw on it (aLook.z says where). */
export const patinaGlow = (m: THREE.Material): THREE.Color => (m.userData.patina as { uPatGlow: { value: THREE.Color } }).uPatGlow.value;
