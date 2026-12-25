/* Loads, launches, pauses, restarts and quits with mouse and keyboard, without a single error. */
import { check, openGame, run, shot } from './lib.mjs';

export default async ({ browser, url }) => {
  const { page, context, errors } = await openGame(browser, url),
    state = () => page.evaluate(() => game.state),
    at = () => page.evaluate(() => game.skiff.pos.toArray());
  await run(page, 30);
  await shot(page, 'desktop-title');
  check((await state()) === 'TITLE', 'opens on the title screen');
  await page.click('#launch');
  await run(page, 60);
  check((await state()) === 'PLAYING', 'the launch button starts a run');
  const from = await at();
  await page.keyboard.down('KeyW');
  await run(page, 60);
  await page.keyboard.up('KeyW');
  const to = await at();
  check(Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) > 15, 'W flies');
  const yaw = await page.evaluate(() => game.rig.yaw);
  await page.mouse.move(640, 360);
  await page.mouse.move(720, 360, { steps: 4 });
  check((await page.evaluate(() => game.rig.yaw)) < yaw - 0.05, 'moving the mouse right turns right');
  await page.mouse.down();
  await run(page, 30);
  await page.mouse.up();
  check((await page.evaluate(() => game.shots)) > 0, 'the left button fires');
  await page.mouse.click(640, 360, { button: 'right' });
  await run(page, 3);
  check((await page.evaluate(() => game.bombT)) > 0, 'the right button throws a bomb');
  await shot(page, 'desktop-playing');
  await page.keyboard.press('Escape');
  check((await state()) === 'PAUSED', 'Escape pauses');
  await shot(page, 'desktop-paused');
  await page.click('#resume');
  check((await state()) === 'PLAYING', 'Resume goes on');
  await page.keyboard.press('KeyR');
  check((await page.evaluate(() => game.elapsed)) === 0, 'R restarts');
  await page.keyboard.press('Escape');
  await page.click('#quit');
  check((await state()) === 'TITLE', 'Main menu goes back to the title');
  const ships = [];
  for (let i = 1; i <= 5; i++) {
    await page.keyboard.press('Digit' + i);
    ships.push(await page.evaluate(() => game.ship));
  }
  check(new Set(ships).size === 5, 'keys 1 to 5 pick five ships');
  check(!errors.length, 'no errors ' + errors.join(' | '));
  await context.close();

  // the same build without the test handle: the game's own frame loop has to run
  const live = await openGame(browser, url, { w: 480, h: 270, debug: false });
  check(!(await live.page.evaluate(() => 'game' in window)), 'players do not get the test handle');
  await live.page.click('#launch', { force: true });
  await live.page.waitForFunction(() => document.getElementById('clock').textContent !== '180.0');
  check(!live.errors.length, 'the clock runs by itself ' + live.errors.join(' | '));
  await live.context.close();

  // a browser without 3D must say so instead of loading forever
  const broken = await browser.newContext(),
    p = await broken.newPage();
  await p.addInitScript(() => (HTMLCanvasElement.prototype.getContext = () => null));
  await p.goto(url);
  await p.waitForTimeout(1500);
  const top = await p.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('#fail')?.id);
  check(top === 'fail', 'shows its message, on top, when the game cannot start');
  await broken.close();
};
