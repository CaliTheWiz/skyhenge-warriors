/* Each ship answers the stick its own way, and none of them flies itself. Checked with real touches on a phone held
   sideways, then with keys. Also the two aids for keeping your bearings: the level line and turning to the next target. */
import { check, fingers, openGame, shot } from './lib.mjs';

/** Moves the game on by whole frames, like `run` in lib.mjs, but with the enemies kept asleep: they wake 2.5 seconds into a
    run, and one stray shot knocks a coasting ship about enough to spoil a measurement. */
const run = (page, frames) =>
  page.evaluate(n => {
    for (let i = 0; i < n; i++) {
      game.elapsed = Math.min(game.elapsed, 2);
      game.tick(1 / 60);
    }
    game.touch.sync();
    game.draw();
  }, frames);

const SHIPS = { interceptor: 'Kestrel', vanguard: 'Scarab', phantom: 'Manta', orrery: 'Orrery', dragonfly: 'Dragonfly' };

/** Speed along the view, across it (right is positive) and in total, plus where the view points. */
const read = page =>
  page.evaluate(() => {
    const s = game.skiff;
    return { fwd: s.fwd, side: s.side, speed: s.vel.length(), yaw: game.rig.yaw, pitch: game.rig.pitch, x: s.pos.x, y: s.pos.y, z: s.pos.z, fire: game.inp.fire };
  });
/** A fresh run in one ship, a moment after launch. */
const fresh = async (page, ship) => {
  await page.evaluate(k => (game.toTitle(), game.pick(k)), ship);
  await page.waitForTimeout(30); // leaving a run lets go of the mouse a moment later, and that must not land in the next run as a pause
  await page.evaluate(() => {
    game.start();
    for (let i = 0; i < 40; i++) game.tick(1 / 60);
  });
  await page.waitForTimeout(30);
  await page.evaluate(() => game.state === 'PAUSED' && game.resume());
};
/** How far off the crosshair the nearest thing that needs breaking is, in radians, and which one it is. */
const facing = page =>
  page.evaluate(() => {
    const p = game.skiff.pos,
      eye = game.rig.eye,
      F = game.rig.sight(),
      goals = game.targets.filter(c => c.alive && ['crystal', 'part', 'node', 'core'].includes(c.kind)).sort((a, b) => a.pos.distanceTo(p) - b.pos.distanceTo(p)),
      off = c => {
        const d = c.pos.clone().sub(eye);
        return Math.acos(Math.min(1, d.dot(F) / d.length()));
      };
    return goals.map(off);
  });

export default async ({ browser, url }) => {
  /* ---------- thumbs ---------- */
  {
    const { page, context, errors } = await openGame(browser, url, { w: 852, h: 393, phone: true }),
      touch = await fingers(page),
      box = await page.evaluate(() => {
        const r = document.getElementById('stickZone').getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }),
      /** Holds the left stick at x, y (each -1 to 1; up is forward) for some frames. */
      stick = async (x, y, frames) => {
        await touch('touchStart', [[1, ...box]]);
        await touch('touchMove', [[1, box[0] + x * 29, box[1] - y * 29]]);
        await touch('touchMove', [[1, box[0] + x * 58, box[1] - y * 58]]);
        await run(page, frames);
      },
      let_go = async frames => {
        await touch('touchEnd', []);
        await run(page, frames);
      };

    // picked the way a player picks them, from the menu, because a style that only a test can switch on is no use
    for (const [ship, name] of Object.entries(SHIPS)) {
      await page.evaluate(() => game.state !== 'TITLE' && game.toTitle());
      await run(page, 5);
      await page.tap(`#ships [data-k="${ship}"]`);
      await page.tap('#launch');
      await run(page, 40);
      const flown = await page.evaluate(() => game.skiff.kind);
      await stick(0, 1, 180);
      const go = await read(page);
      await let_go(300);
      const five = await read(page);
      await run(page, 180);
      const eight = await read(page);
      // the Manta is a glider, so it gets longer to fade out, but it still has to stop
      check(
        flown === ship && go.speed > 25 && (ship === 'phantom' ? five.speed < go.speed / 4 && eight.speed < 3 : five.speed < 3),
        `${name}: picked from the menu, it flies when the stick is pushed (${go.speed.toFixed(0)} m/s) and stops by itself when it is let go (${five.speed.toFixed(1)} m/s after five seconds, ${eight.speed.toFixed(1)} after eight)`,
      );
    }

    // Kestrel: a jet
    await fresh(page, 'interceptor');
    let a = await read(page);
    await stick(0, 1, 90);
    let b = await read(page);
    check(Math.abs(b.yaw - a.yaw) < 0.01, 'Kestrel: a push straight ahead flies straight');
    await let_go(1);
    await stick(1, 0.6, 60);
    let c = await read(page);
    check(c.yaw < b.yaw - 0.5 && Math.abs(c.side) < 12, `Kestrel: the stick to the right banks it round to the right (${(b.yaw - c.yaw).toFixed(2)} rad in a second) without sliding sideways`);
    await shot(page, 'flight-kestrel-bank');
    await let_go(1);
    await stick(0, 1, 120);
    await let_go(1);
    await stick(0, -1, 50);
    b = await read(page);
    await run(page, 120);
    c = await read(page);
    check(b.speed < 8 && c.fwd > -1 && c.speed < 1.5, `Kestrel: pulling back brakes hard (${b.speed.toFixed(1)} m/s within a second) and never backs up`);
    await let_go(1);

    // Dragonfly: free in every direction
    await fresh(page, 'dragonfly');
    a = await read(page);
    await stick(1, 0, 60);
    b = await read(page);
    check(b.side > 25 && Math.abs(b.yaw - a.yaw) < 0.01, `Dragonfly: the stick to the right slides it right (${b.side.toFixed(0)} m/s) and leaves the view alone`);
    await let_go(1);

    // Scarab: its engine winds up, so it creeps and then charges, and it skids to a stop
    await fresh(page, 'vanguard');
    const top = await page.evaluate(() => game.skiff.st.cruise);
    await touch('touchStart', [[1, ...box]]);
    await touch('touchMove', [[1, box[0], box[1] - 58]]);
    await run(page, 30);
    a = await read(page);
    await run(page, 120);
    b = await read(page);
    await let_go(15);
    c = await read(page);
    await run(page, 60);
    const d = await read(page);
    check(
      a.fwd < top * 0.15 && b.fwd > top * 0.8 && c.speed > top * 0.35 && d.speed < 3,
      `Scarab: creeps while its engine winds up (${a.fwd.toFixed(0)} of ${top} m/s after half a second), then charges (${b.fwd.toFixed(0)} m/s after two and a half) and skids to a stop (${c.speed.toFixed(0)} m/s a quarter second after letting go, ${d.speed.toFixed(1)} a second after that)`,
    );
    await run(page, 60); // long enough for the engine to go cold
    await stick(1, 0, 30);
    a = await read(page);
    await run(page, 120);
    b = await read(page);
    check(a.side < 6 && b.side > top * 0.5, `Scarab: sideways is heavy too (${a.side.toFixed(0)} m/s after half a second, ${b.side.toFixed(0)} after two and a half)`);
    await let_go(1);

    // Manta: keeps its course while you look elsewhere
    await fresh(page, 'phantom');
    await stick(0, 1, 150);
    a = await read(page);
    await let_go(1);
    await page.evaluate(() => game.rig.gaze(Math.PI / 2, 0)); // look hard right
    await run(page, 45);
    b = await read(page);
    const course = Math.atan2(-(b.x - a.x), -(b.z - a.z)); // the way it actually went, as a view angle
    check(Math.abs(Math.atan2(Math.sin(course - a.yaw), Math.cos(course - a.yaw))) < 0.25 && b.speed > 18, `Manta: let go and it glides on the way it was going while you look elsewhere (still ${b.speed.toFixed(0)} m/s after 0.75 s)`);
    // and with the stick still pushed it slides wide through a turn, where the Dragonfly just goes the new way
    const slide = async ship => {
      await fresh(page, ship);
      await stick(0, 1, 150);
      await page.evaluate(() => game.rig.gaze(Math.PI / 2, 0)); // look hard right, stick still forward
      await run(page, 30);
      const r = await read(page);
      await let_go(1);
      return -r.side; // what is left of the old course, which is now to the left
    };
    const manta = await slide('phantom'),
      fly = await slide('dragonfly');
    check(manta > 18 && fly < 3, `Manta: slides wide through a turn (${manta.toFixed(0)} m/s still on its old course half a second after turning; the Dragonfly ${fly.toFixed(0)})`);
    await fresh(page, 'phantom');
    await stick(0, 1, 150);
    await let_go(1);
    await stick(0, -1, 40);
    c = await read(page);
    check(c.fwd < 12, `Manta: pulling back brakes the glide (${c.fwd.toFixed(0)} m/s forward after 0.7 s)`);
    await let_go(1);

    // Orrery: circles what is in its sights
    await fresh(page, 'orrery');
    const ring = async () =>
      page.evaluate(() => {
        // hang in clear air 40 m from the nearest crystal, looking at it
        const s = game.skiff,
          c = game.crystals.list.filter(c => c.alive).sort((a, b) => a.pos.distanceTo(s.pos) - b.pos.distanceTo(s.pos))[0];
        let best = null;
        for (let a = 0; a < 6.28 && !best; a += 0.2) {
          const at = s.pos.clone().set(c.pos.x + Math.sin(a) * 40, c.pos.y + 6, c.pos.z + Math.cos(a) * 40);
          let ok = game.world.sight(at, c.pos) && !game.world.solid(at.x, at.y, at.z);
          for (let q = a - 2.4; q <= a + 0.01 && ok; q += 0.15) {
            const on = s.pos.clone().set(c.pos.x + Math.sin(q) * 40, at.y, c.pos.z + Math.cos(q) * 40);
            ok = !game.world.solid(on.x, on.y, on.z) && !game.world.solid(on.x, on.y - 3, on.z) && game.world.sight(on, c.pos);
          }
          if (ok) best = at;
        }
        if (!best) return null;
        s.pos.set(best.x, best.y, best.z);
        s.vel.set(0, 0, 0);
        const look = () => {
          const e = game.rig.eye;
          game.rig.yaw = Math.atan2(-(c.pos.x - e.x), -(c.pos.z - e.z));
          game.rig.pitch = Math.atan2(c.pos.y - e.y, Math.hypot(c.pos.x - e.x, c.pos.z - e.z));
        };
        for (let i = 0; i < 30; i++) (look(), game.tick(1 / 60)); // the lens swings in behind the ship
        window.hub = c;
        return { lock: game.lock === c, d: c.pos.distanceTo(s.pos) };
      });
    const set = await ring();
    check(set?.lock, 'Orrery: found a crystal with room to circle it, and locked on');
    const where = () =>
      page.evaluate(() => {
        const s = game.skiff.pos,
          c = hub.pos,
          e = game.rig.eye,
          F = game.rig.sight(),
          d = c.clone().sub(e);
        return { d: Math.hypot(c.x - s.x, c.z - s.z), at: Math.atan2(s.x - c.x, s.z - c.z), off: Math.acos(Math.min(1, d.dot(F) / d.length())), hp: hub.sh + (hub.alive ? 1 : 0) };
      });
    a = await where();
    await stick(1, 0, 180);
    b = await where();
    const swept = Math.abs(Math.atan2(Math.sin(b.at - a.at), Math.cos(b.at - a.at)));
    check(swept > 1.2 && Math.abs(b.d - a.d) < 6 && b.off < 0.12, `Orrery: the stick to the side circles its target (${swept.toFixed(1)} rad round in three seconds, range ${a.d.toFixed(0)} to ${b.d.toFixed(0)} m, target ${b.off.toFixed(2)} rad off the crosshair)`);
    await shot(page, 'flight-orrery-circle');
    await let_go(200);
    c = await read(page);
    check(c.speed < 3, `Orrery: stops circling when the stick is let go (${c.speed.toFixed(1)} m/s)`);
    await fresh(page, 'orrery');
    await page.evaluate(() => {
      // looking over the middle of the map, a little up, with nothing in its sights
      const p = game.skiff.pos;
      game.rig.yaw = Math.atan2(p.x, p.z + 45);
      game.rig.pitch = 0.45;
    });
    await run(page, 20);
    a = await read(page);
    const free = await page.evaluate(() => game.lock === null);
    await stick(1, 0, 120);
    b = await read(page);
    const round = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw)),
      // the middle of the circle it flew, from where it is now: straight ahead, as far as it travelled per radian turned
      ahead = Math.hypot(b.x - a.x, b.z - a.z) / (2 * Math.sin(Math.abs(round) / 2));
    check(free && round > 0.8 && b.side > 20 && Math.abs(b.fwd) < 6 && ahead > 30 && ahead < 55, `Orrery: with nothing in its sights the stick to the side circles the point ahead (${round.toFixed(1)} rad round in two seconds, ${ahead.toFixed(0)} m away, ${b.side.toFixed(0)} m/s across and ${b.fwd.toFixed(0)} along${free ? '' : ', but something was in its sights'})`);
    await let_go(1);

    // double tap on the empty space to the right
    for (const [name, w, h] of [
      ['sideways', 852, 393],
      ['upright', 393, 852],
    ]) {
      await page.setViewportSize({ width: w, height: h });
      await page.evaluate(() => dispatchEvent(new Event('resize')));
      await fresh(page, 'dragonfly');
      const say = text => `${name}: ${text}`,
        spot = await page.evaluate(() => {
          // somewhere on the right that is nothing but empty space
          for (let y = 0.3; y < 0.7; y += 0.05)
            for (let x = 0.62; x < 0.95; x += 0.03) if (document.elementFromPoint(innerWidth * x, innerHeight * y)?.id === 'aimZone') return [innerWidth * x, innerHeight * y];
          return null;
        }),
        mid = async id => {
          const r = await page.locator(id).boundingBox();
          return [r.x + r.width / 2, r.y + r.height / 2];
        },
        tap = async at => {
          await touch('touchStart', [[5, ...at]]);
          await touch('touchEnd', [[5, ...at]]);
        },
        away = async () => {
          await page.evaluate(() => game.rig.gaze(2.4, 0.5));
          await run(page, 20);
          return (await facing(page))[0];
        };
      check(!!spot, say('there is empty space on the right to tap'));
      let off = await away();
      await tap(spot);
      await run(page, 60);
      check(Math.abs((await facing(page))[0] - off) < 0.05, say('one tap on the right does nothing'));
      await page.waitForTimeout(500);
      await tap(spot);
      await tap(spot);
      await run(page, 60);
      let now = await facing(page);
      check(off > 1 && now[0] < 0.05 && !(await read(page)).fire, say(`two quick taps turn the view to the nearest target (${off.toFixed(1)} rad off, then ${now[0].toFixed(2)}) without firing`));
      if (name === 'sideways') await shot(page, 'flight-faced');
      await page.waitForTimeout(500);
      await tap(spot);
      await tap(spot);
      await run(page, 60);
      now = await facing(page);
      check(now[1] < 0.05, say('two more taps move on to the next nearest'));
      // a slide is aiming, however short
      await page.waitForTimeout(500);
      off = await away();
      for (let i = 0; i < 2; i++) {
        await touch('touchStart', [[5, ...spot]]);
        await touch('touchMove', [[5, spot[0] - 40, spot[1]]]);
        await touch('touchEnd', [[5, spot[0] - 40, spot[1]]]);
      }
      const slid = await page.evaluate(() => game.face.at === null);
      check(slid, say('two quick slides on the right are aiming, not a double tap'));
      // the buttons keep their own taps
      await page.waitForTimeout(500);
      off = await away();
      const F = await mid('#btnFire'),
        B = await mid('#btnBoost'),
        tricks = await page.evaluate(() => game.skiff.tricks);
      await tap(F);
      await tap(F);
      const onFire = await page.evaluate(() => game.face.at === null);
      await page.waitForTimeout(500);
      await tap(B);
      await tap(B);
      await run(page, 4);
      const onBoost = await page.evaluate(() => game.face.at === null);
      check(onFire && onBoost && (await page.evaluate(() => game.skiff.tricks)) < tricks, say('double taps on FIRE and BOOST stay with those buttons: no turn, and BOOST still does the Space move'));
      // sliding to aim takes the view back half way through a turn
      await page.waitForTimeout(500);
      await away();
      await tap(spot);
      await tap(spot);
      await run(page, 2);
      await touch('touchStart', [[5, ...F]]);
      await touch('touchMove', [[5, F[0] - 58, F[1]]]);
      await run(page, 6);
      check(await page.evaluate(() => game.face.at === null && game.inp.fire), say('sliding on FIRE during the turn takes the view back and shoots'));
      await touch('touchEnd', []);
    }
    check(!errors.length, 'thumbs: no errors ' + errors.join(' | '));
    await context.close();
  }

  /* ---------- keys ---------- */
  {
    const { page, context, errors } = await openGame(browser, url),
      hold = async (code, frames) => {
        await page.keyboard.down(code);
        await run(page, frames);
        await page.keyboard.up(code);
      };
    await page.evaluate(() => game.touch.setMode(false, false));
    for (const [ship, name] of Object.entries(SHIPS)) {
      await fresh(page, ship);
      await hold('KeyW', 150);
      const go = await read(page);
      await run(page, 300);
      const still = await read(page);
      await run(page, 180);
      const eight = await read(page);
      check(
        go.speed > 25 && (ship === 'phantom' ? still.speed < go.speed / 4 && eight.speed < 3 : still.speed < 3),
        `${name}, keys: W flies (${go.speed.toFixed(0)} m/s) and it stops by itself (${still.speed.toFixed(1)} m/s after five seconds, ${eight.speed.toFixed(1)} after eight)`,
      );
    }
    await fresh(page, 'interceptor');
    let a = await read(page);
    await hold('KeyA', 60);
    let b = await read(page);
    check(b.yaw > a.yaw + 0.8 && Math.abs(b.side) < 5, `Kestrel, keys: A banks it round to the left (${(b.yaw - a.yaw).toFixed(2)} rad in a second)`);
    await hold('KeyD', 60);
    a = await read(page);
    check(a.yaw < b.yaw - 0.8, 'Kestrel, keys: D banks it round to the right');
    await hold('KeyW', 120);
    await hold('KeyS', 150);
    a = await read(page);
    check(a.speed < 1.5 && a.fwd > -1, 'Kestrel, keys: S brakes to a stop and never backs up');
    await fresh(page, 'dragonfly');
    a = await read(page);
    await hold('KeyA', 60);
    b = await read(page);
    check(Math.abs(b.yaw - a.yaw) < 0.01 && b.side < -25, 'Dragonfly, keys: A slides left and leaves the view alone');
    // T turns to the next target, and the level line follows the view
    await page.evaluate(() => game.rig.gaze(2.4, 0.5));
    await run(page, 20);
    const off = (await facing(page))[0];
    await page.keyboard.press('KeyT');
    await run(page, 60);
    let now = await facing(page);
    check(off > 1 && now[0] < 0.05, `T turns the view to the nearest target (${off.toFixed(1)} rad off, then ${now[0].toFixed(2)})`);
    await page.keyboard.press('KeyT');
    await run(page, 60);
    now = await facing(page);
    check(now[1] < 0.05, 'T again moves on to the next nearest');
    const line = async pitch => {
      await page.evaluate(p => ((game.rig.pitch = p), (game.face.at = null)), pitch);
      await run(page, 2);
      return page.evaluate(() => {
        const l = document.querySelector('#level path').getBoundingClientRect(),
          r = document.querySelector('#reticle .dot').getBoundingClientRect();
        return (l.top + l.bottom) / 2 - (r.top + r.bottom) / 2;
      });
    };
    const flat = await line(0),
      up = await line(0.7),
      down = await line(-0.7);
    await shot(page, 'flight-level-down');
    check(Math.abs(flat) < 4 && up > 25 && down < -25, `the level line sits by the crosshair when level (${flat.toFixed(0)} px), below it looking up (${up.toFixed(0)}) and above it looking down (${down.toFixed(0)})`);
    check(!errors.length, 'keys: no errors ' + errors.join(' | '));
    await context.close();
  }
};
