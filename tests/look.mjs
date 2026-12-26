/* Poses the showcase scene and takes pictures of it, for judging lighting and materials by eye.

   node tests/look.mjs                 every view, into shots/look/
   LOOK_OUT=before node tests/look.mjs  into shots/before/, to compare two versions of the game side by side
   LOOK_VIEWS=gate,ship                only the views named
   LOOK_SCALE=2                        sharper pictures (slower)
   LOOK_EVAL='game.world.setEclipse(1)' runs a line in the page first, to try a mood or switch one effect off

   Nothing here checks anything: look at the pictures. */
import fs from 'node:fs';
import path from 'node:path';
import { SHOTS, build, openBrowser, openGame, serve } from './lib.mjs';

/** ship: x, z, yaw and height above the ground. eye and at: where the camera is and what it looks at (rel: measured
    from the ship).
    chase: the game's own camera, as in play. keeper: head position and heading, to bring the Gatekeeper into the picture. deep: the fight in the canyon. */
export const VIEWS = {
  gate: { ship: [6, 62, 0.1, 5], eye: [15, 9.5, 84], at: [0, 13, 3], fov: 52 },
  ruins: { ship: [-33, 30, 2.2, 2.2], eye: [-22, 4.6, 34], at: [-39, 5.5, 14], fov: 50 },
  ship: { ship: [22, 36, 2.97, 2.6], rel: true, eye: [-8.2, 2.3, 4.9], at: [0, 0.3, 0], fov: 38 },
  chase: { ship: [5, 44, 0.12, 5.5], chase: true },
  monolith: { ship: [30, 40, -0.6, 3], eye: [24, 4, 44], at: [36, 7, 28], fov: 50 },
  keeper: { ship: [34, 62, 0.5, 8], eye: [44, 16, 78], at: [4, 22, 20], fov: 50, keeper: [20, 22, 36, -1, 0.12, 0.25] },
  canyon: { ship: [-52, -40, 2.4, 9], eye: [-62, -96, -30], at: [-30, -90, -66], fov: 50, deep: [-30, -86, -66, 0.9, 0.05, 0.5] },
  phone: { ship: [6, 62, 0.1, 5], eye: [11, 8.5, 80], at: [0, 12, 3], fov: 78, w: 390, h: 844 },
};

const setup = () => {
  game.checkpoint = { score: 0, at: 'islands' };
  game.start(true);
  game.drones.dismiss();
  game.crystals.reset();
  for (let i = 0; i < 90; i++) game.tick(1 / 60);
};
const pose = v => {
  const s = game.skiff,
    k = game.keeper,
    [x, z, yaw, up] = v.ship;
  if (v.deep) {
    game.world.seal(true, true);
    game.keeper.summon(s);
    k.phase = 'fight';
    k.mode = 'swim';
    k.lay(...v.deep);
    for (const p of k.plates) p.hp = 1;
  } else {
    game.world.seal(false, true);
    if (v.keeper) k.lay(...v.keeper);
    else k.lay(0, 110, 400, 1, 0, 0);
  }
  s.reset(x, z, yaw, v.deep ? -60 : 60);
  s.pos.y = s.mark.y = (v.deep ? -137 : game.world.ground(x, z, 60)) + up;
  const keep = [k.pos.clone(), k.dir.clone(), k.trail.slice(), k.first];
  for (let i = 0; i < (v.chase ? 90 : 3); i++) {
    game.tick(1 / 60);
    k.pos.copy(keep[0]);
    k.dir.copy(keep[1]);
    k.trail.set(keep[2]);
    k.first = keep[3];
    s.pos.set(x, s.mark.y, z);
    s.vel.set(0, 0, 0);
  }
  k.pose(0);
  const c = game.camera;
  if (v.chase) return game.draw();
  c.clearViewOffset();
  c.fov = v.fov;
  const o = v.rel ? [x, s.mark.y, z] : [0, 0, 0],
    at = v.at.map((n, i) => n + o[i]);
  c.position.set(...v.eye.map((n, i) => n + o[i]));
  c.up.set(0, 1, 0);
  c.lookAt(...at);
  c.updateProjectionMatrix();
  c.updateMatrixWorld();
  game.world.followSun(s.view, c.position.x < at[0] ? 0.5 : -0.5, c.position.z < at[2] ? 0.5 : -0.5);
  game.world.followRim(c);
  game.world.dive(c.position.y);
  game.grade.uniforms.uVeil.value = 0;
  game.grade.uniforms.uFast.value = 0;
  game.draw();
};

const out = path.join(SHOTS, process.env.LOOK_OUT ?? 'look'),
  names = process.env.LOOK_VIEWS?.split(',') ?? Object.keys(VIEWS),
  scale = Number(process.env.LOOK_SCALE) || 1;
if (!process.env.LOOK_KEEP) build();
fs.mkdirSync(out, { recursive: true });
const browser = await openBrowser(),
  site = await serve();
for (const size of new Set(names.map(n => `${VIEWS[n].w ?? 1280}x${VIEWS[n].h ?? 720}`))) {
  const [w, h] = size.split('x').map(Number),
    { page, context, errors } = await openGame(browser, site.url, { w, h, phone: w < 600, seed: 3, scale });
  await page.addStyleTag({ content: 'body > *:not(#view){display:none !important}' });
  await page.evaluate(setup);
  if (process.env.LOOK_EVAL) await page.evaluate(process.env.LOOK_EVAL);
  for (const n of names) {
    if (`${VIEWS[n].w ?? 1280}x${VIEWS[n].h ?? 720}` !== size) continue;
    await page.evaluate(pose, VIEWS[n]);
    await page.screenshot({ path: path.join(out, n + '.png') });
    console.log('  ' + n);
  }
  if (errors.length) console.log('  errors: ' + errors.join(' | '));
  await context.close();
}
await browser.close();
site.stop();
process.exit();
