/* Pictures of every attack and ability, in black and white, for the rule that no two may look alike.
   Nothing here can judge that for you: open shots/effects-*.png and compare them. If two can only be told apart in colour,
   they are the same effect. The pictures are staged close to the lens and slowed down so the shapes can be seen. */
import { check, openGame, run, shot } from './lib.mjs';

const SHIPS = ['interceptor', 'vanguard', 'phantom', 'orrery', 'dragonfly'];
// a point `d` metres ahead of the lens, `s` to the right and `u` up
const AT = `(d, s, u) => { const F = game.rig.sight(), e = game.rig.eye.clone(); return e.addScaledVector(F, d).add({ x: F.z * -s, y: u, z: F.x * s }); }`;

export default async ({ browser, url }) => {
  const { page, context, errors } = await openGame(browser, url, { w: 844, h: 390 });
  const fresh = async ship => {
    await page.evaluate(k => (game.toTitle(), game.pick(k)), ship);
    await page.waitForTimeout(30);
    await page.evaluate(() => {
      game.start();
      for (let i = 0; i < 40; i++) game.tick(1 / 60);
    });
    await page.waitForTimeout(30);
    await page.evaluate(() => {
      if (game.state === 'PAUSED') game.resume();
      const s = game.skiff;
      s.pos.y += 8;
      s.vel.set(0, 0, 0);
      game.rig.gaze(game.rig.yaw, 0.14);
      game.elapsed = 0; // enemies stay asleep
      document.documentElement.style.filter = 'grayscale(1)';
    });
    await run(page, 30);
  };

  // every enemy shot in a row, drifting across the view
  await fresh('dragonfly');
  await page.evaluate(at => {
    const AT = eval(at),
      F = game.rig.sight();
    ['orb', 'needle', 'slug', 'fang', 'disc', 'shard'].forEach((k, i) => {
      const from = AT(24, (i - 2.5) * 6.5 - 4, 5),
        aim = from.clone().add({ x: -F.z, y: 0, z: F.x }).addScaledVector(F, -0.5);
      game.drones.launch(from, aim, null, 0, k).v.multiplyScalar(0.12);
    });
  }, AT);
  await run(page, 50);
  await shot(page, 'effects-enemy-shots');

  for (const ship of SHIPS) {
    await fresh(ship);
    const gun = await page.evaluate(() => game.skiff.st.gun);
    if (gun === 'pulse' || gun === 'scatter' || gun === 'sting') {
      await page.evaluate(at => {
        const AT = eval(at),
          F = game.rig.sight();
        for (let i = 0; i < 5; i++) game.bolts.fire(AT(13, (i - 2) * 2.4, 3), F.clone().set(-F.z, 0.15, F.x).normalize(), 0, null, game.skiff.st, false);
        for (const b of game.bolts.pool.items) b.v.multiplyScalar(0.004);
      }, AT);
      await run(page, 3);
      await shot(page, `effects-${ship}-1-gun`);
      await page.evaluate(() => game.bolts.clear());
    }
    // the bomb in flight, drifting across, then hanging if it is one that hangs
    await page.evaluate(at => {
      const AT = eval(at),
        F = game.rig.sight();
      game.bay.launch(AT(15, -3, 3), F.clone().set(-F.z, 0, F.x), 0, null, game.skiff.st.bomb);
      for (const b of game.bay.bombs.items) if (b.life > 0) (b.v.multiplyScalar(0.06), (b.age = 0.2));
      game.stepBombs = () => {}; // it stays where it is put
    }, AT);
    await run(page, 26);
    await shot(page, `effects-${ship}-2-bomb`);
    if (ship === 'phantom' || ship === 'orrery') {
      await page.evaluate(() => {
        for (const b of game.bay.bombs.items) if (b.life > 0) ((b.well = b.kind === 'sun' ? 2.2 : 0.7), b.v.set(0, 0, 0));
      });
      await run(page, 12);
      await shot(page, `effects-${ship}-3-bomb-hanging`);
    }
    await page.evaluate(at => {
      const AT = eval(at);
      for (const b of game.bay.bombs.items) if (b.life > 0) (b.p.copy(AT(48, 0, 6)), (b.well = 0), game.explode(b));
    }, AT);
    await run(page, 4);
    await shot(page, `effects-${ship}-4-burst`);
    await run(page, 9);
    await shot(page, `effects-${ship}-5-burst-later`);
    await run(page, 150);
    await page.evaluate(() => game.skiff.vel.addScaledVector(game.rig.sight(), 30));
    await run(page, 150);
    await page.evaluate(() => game.skiff.trick(1, { ...game.inp, steer: 1, throttle: 0, lift: 0.25 }));
    await run(page, 5);
    await shot(page, `effects-${ship}-6-space-move`);
    await run(page, 200);
    await page.evaluate(() => game.skiff.onBoost());
    await run(page, 4);
    await shot(page, `effects-${ship}-7-boost`);
  }
  check(!errors.length, 'effects: every shot, bomb, Space move and boost was set off with no errors ' + errors.join(' | '));
  await context.close();
};
