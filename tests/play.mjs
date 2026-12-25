/* The automated pilot flies whole runs, then the game restarts over and over to catch leaks.

   npm run pilots                     every ship, with keys and with thumbs
   PILOT_SHIPS=orrery npm run pilots  only the ships named (interceptor, vanguard, phantom, orrery, dragonfly)
   PILOT_HANDS=thumbs                 only one set of controls (keys or thumbs)
   PILOT_SEED=7                       other luck. The same seed and code always give the same runs

   A pilot that loses uses the game's own Continue button, like a player would, up to three times. What is checked is that
   every run can be finished; the losses are printed because they are the first sign of a change in difficulty. */
import path from 'node:path';
import { ROOT, check, openGame, run, shot } from './lib.mjs';

const list = (name, all) => process.env[name]?.split(',') ?? all,
  SHIPS = list('PILOT_SHIPS', ['interceptor', 'vanguard', 'phantom', 'orrery', 'dragonfly']),
  HANDS = list('PILOT_HANDS', ['keys', 'thumbs']),
  SEED = Number(process.env.PILOT_SEED) || 1,
  CONTINUES = 3;

/** Flies until the run ends, in slices so the page stays responsive. */
const fly = async (page, hands, how) => {
  await page.evaluate(
    ([hands, how]) => {
      if (how === 'carry') game.start(true);
      else game.start();
      window.pilot = makePilot(game, hands);
      window.rock = 0;
    },
    [hands, how],
  );
  for (;;) {
    const r = await page.evaluate(() => {
      const p = game.skiff.pos;
      for (let i = 0; i < 1200 && game.state !== 'SUMMARY'; i++) {
        if (game.flying) pilot(1 / 60);
        game.tick(1 / 60);
        if (game.flying && !game.skiff.phased && game.world.solid(p.x, p.y, p.z)) rock++;
      }
      return {
        over: game.state === 'SUMMARY',
        won: game.warden.phase === 'dying',
        stage: game.stage + (game.stage === 'warden' ? '/' + game.warden.phase : ''),
        sec: game.elapsed,
        left: game.time,
        score: game.score,
        hull: Math.round(game.skiff.hull),
        flow: game.flowPeak,
        rock,
      };
    });
    if (r.over || r.sec > 1500) return r;
  }
};

export default async ({ browser, url }) => {
  for (const hands of HANDS) {
    const { page, context, errors } = await openGame(browser, url, { w: 480, h: 270, phone: hands === 'thumbs', seed: SEED });
    await page.addScriptTag({ path: path.join(ROOT, 'tests/pilot.js') });
    await page.evaluate(on => game.touch.setMode(on, false), hands === 'thumbs');
    for (const ship of SHIPS) {
      await page.evaluate(k => (game.toTitle(), game.pick(k)), ship);
      const lost = [];
      let r = await fly(page, hands, 'fresh'),
        rock = r.rock;
      while (!r.won && lost.length < CONTINUES) {
        lost.push(`${r.left <= 0 ? 'ran out of time' : 'hull gone'} at ${r.stage}`);
        if (!(await page.evaluate(() => game.checkpoint !== null))) await page.evaluate(() => game.toTitle());
        r = await fly(page, hands, (await page.evaluate(() => game.checkpoint !== null)) ? 'carry' : 'fresh');
        rock += r.rock;
      }
      const tale = `${r.sec.toFixed(0)} s, ${Math.max(0, r.left).toFixed(0)} s to spare, score ${Math.round(r.score)}, Flow ${r.flow}x`;
      check(r.won, `${ship}, ${hands}: ${r.won ? 'finished' : `stopped at ${r.stage}`} in ${tale}${lost.length ? `. Lost ${lost.length}: ${lost.join(', ')}` : ''}`);
      check(rock < 30, `${ship}, ${hands}: never stuck inside rock (${rock} frames)`);
    }
    await run(page, 1);
    await shot(page, `play-over-${hands}`);
    if (hands === HANDS[0]) {
      const stats = () =>
          page.evaluate(() => {
            game.toTitle();
            game.tick(1 / 60);
            game.draw();
            const { geometries, textures } = game.renderer.info.memory;
            return `${geometries} geometries, ${textures} textures, ${game.renderer.info.programs.length} shaders`;
          }),
        first = await stats();
      await page.evaluate(() => {
        for (let i = 0; i < 20; i++) {
          game.start();
          for (let k = 0; k < 20; k++) game.tick(1 / 60);
          game.draw();
        }
      });
      const last = await stats();
      check(first === last, `20 restarts leave nothing behind: ${first === last ? last : `${first} became ${last}`}`);
    }
    check(!errors.length, `${hands}: no errors ${errors.join(' | ')}`);
    await context.close();
  }
};
