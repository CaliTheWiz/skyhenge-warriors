/* SKYHENGE WARRIORS / layout.ts
   The map as plain data. Three tiers share one sky: the canyon under the clouds, the main islands, and the sky islands.
   Heights are metres; the cloud layer sits at CFG.seaY. Every `under` value is a height to look down from, so a spot can
   name the surface it means where several are stacked (90 finds the main islands, -40 the canyon). */
import type { CrystalSpot, IslandSpec } from './types';

/** x, z, radius, rim height, how far the top rises above the rim, how deep the root hangs, kind, hole radius. */
export const ISLANDS: readonly IslandSpec[] = [
  // the main islands, staggered
  [0, -17, 72, -2.5, 6, 45, 'mid', 14],
  [0, 170, 36, 4, 4.5, 23, 'mid', 0],
  [-138, 104, 40, 22, 6.6, 25, 'mid', 0],
  [148, 110, 42, -9, 5.4, 27, 'mid', 0],
  [-196, -44, 38, 40, 7.4, 24, 'mid', 0],
  [188, -52, 40, 28, 7, 25, 'mid', 0],
  [-112, -176, 42, 8, 6, 26, 'mid', 0],
  [106, -180, 38, 45, 7.6, 24, 'mid', 0],
  [0, -282, 40, 24, 6.4, 25, 'mid', 0],
  // sky islands
  [-60, 62, 22, 116, 4, 19, 'sky', 0],
  [84, 44, 22, 136, 4, 19, 'sky', 0],
  [150, -116, 24, 122, 4, 21, 'sky', 0],
  [-150, -112, 25, 144, 4, 22, 'sky', 0],
  [0, -112, 31, 156, 4.6, 27, 'sky', 0],
  [-20, 124, 17, 94, 3.6, 15, 'sky', 0],
  [72, -232, 20, 110, 4, 18, 'sky', 0],
  [-92, -252, 20, 128, 4, 18, 'sky', 0],
  [-222, 40, 19, 102, 3.6, 17, 'sky', 0],
  [212, 60, 19, 112, 3.6, 17, 'sky', 0],
  // rock shelves over the canyon floor, with caverns beneath; two have a skylight above their crystal
  [-118, 28, 56, -72, 5, 13, 'shelf', 17],
  [132, -34, 54, -76, 5, 13, 'shelf', 17],
  [8, -204, 50, -80, 5, 12, 'shelf', 0],
];
/** Pairs of islands with a ring hanging between them. */
export const LINKS: readonly (readonly [number, number])[] = [
  [1, 0],
  [1, 2],
  [1, 3],
  [2, 4],
  [3, 5],
  [4, 6],
  [5, 7],
  [0, 6],
  [0, 5],
  [6, 8],
  [7, 8],
  // sky
  [14, 10],
  [9, 10],
  [10, 18],
  [9, 13],
  [10, 13],
  [13, 11],
  [13, 12],
  [15, 11],
  [16, 12],
];
/** The canyon's two rivers, as curves: one runs north to south, the other east to west. */
export const riverA = (z: number) => 70 * Math.sin(z * 0.0135 + 0.4) + 4;
export const riverB = (x: number) => -104 + 62 * Math.sin(x * 0.0125 + 1.1);
/** Rings over the rivers, each turned to face along the flow: distance along river A (z) or river B (x). */
export const RIVER_RINGS = { a: [186, 118, 46, -190], b: [-205, -92, 78, 196] };
/** Where a run begins: over the southern end of river A. */
export const START_Z = 236;
/** The Gatekeeper rises where the two rivers meet. */
export const KEEPER = [-8, -97, -48] as const;
/** How many of the crystals below are in the canyon, and so belong to the first half of a run. */
export const CANYON = 4;
/** x, z, guards, roam radius, under, and a fixed height for crystals that float free. */
export const CRYSTALS: readonly CrystalSpot[] = [
  // the canyon, in the order you meet them
  [-30, 132, 0, 8, -50, -100],
  [-118, 28, 2, 0, -88],
  [132, -34, 2, 0, -90],
  [8, -208, 0, 0, -50],
  // the islands and the sky
  [0, 38, 0, 0, 60],
  [150, 104, 0, 0, 60],
  [-198, -48, 3, 0, 90],
  [84, 42, 0, 0, 200],
  [-150, -114, 3, 0, 200],
  [0, -116, 3, 0, 200],
];
/** Crystals with a Sentinel Drone on patrol. */
export const POSTS: readonly number[] = [1, 3, 5, 6, 8, 9];
/** Bomb charges: x, z, under, metres above that surface. */
export const CHARGES: readonly (readonly [x: number, z: number, under: number, up: number])[] = [
  [-14, 184, 60, 9],
  [-150, 116, 90, 12],
  [118, -168, 100, 10],
  [-62, 66, 200, 9],
  [150, -112, 200, 9],
  [-92, -250, 200, 9],
  [212, 62, 200, 9],
  [-104, 4, -88, 12],
  [120, -8, -90, 12],
  [-8, -190, -90, 11],
  [58, 118, -50, 10],
];
/** Wind columns that carry the skiff between tiers: x, z, radius, top. The first runs through the shaft in the main island. */
export const DRAFTS: readonly (readonly [x: number, z: number, r: number, top: number])[] = [
  [0, -17, 11.5, 150],
  [-72, 132, 10, 132],
  [100, 12, 10, 158],
  [-172, 26, 10, 128],
  [92, -100, 10, 146],
  [-40, -232, 10, 150],
];

/** Rune turrets: x, z, under, and the crystal that powers them. */
export const TURRETS: readonly (readonly [x: number, z: number, under: number, crystal: number])[] = [
  [-17, -196, -50, 3],
  [34, -220, -50, 3],
  [128, 122, 60, 5],
  [170, 94, 60, 5],
  [-214, -30, 90, 6],
  [-184, -68, 90, 6],
  [15, -98, 200, 9],
];
/** Clusters of ether barrels: x, z, under, how many. */
export const BARRELS: readonly (readonly [x: number, z: number, under: number, n: number])[] = [
  [17, 44, 60, 3],
  [162, 118, 60, 4],
  [-184, -36, 90, 4],
  [-14, -298, 90, 3],
  [96, 50, 200, 3],
  [-162, -106, 200, 3],
  [-12, -124, 200, 3],
  [-134, 44, -88, 4],
  [146, -20, -90, 4],
  [22, -196, -50, 4],
  [-24, 150, -50, 3],
];
/** Cracked shells with a bomb charge sealed inside: x, z, under. */
export const SHELLS: readonly (readonly [x: number, z: number, under: number])[] = [
  [-128, -192, 60],
  [-158, 90, 90],
  [204, -64, 90],
  [-148, -98, 200],
  [70, -240, 200],
  [-150, 52, -88],
  [104, -56, -90],
  [-24, -222, -90],
  [214, 44, -50],
];
