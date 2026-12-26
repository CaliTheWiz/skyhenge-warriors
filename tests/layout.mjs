/* Opens every screen at real iPhone sizes, notch and Safari bars included, and measures: nothing may overlap, spill out of
   its box or leave the safe area. Plain width-by-height tests miss these. Desktop sizes get the same checks. */
import { check, openGame, run, shot } from './lib.mjs';

// name, width, height, then safe area: sides, top, bottom
const PHONES = [
    ['se-sideways', 667, 325, 0, 0, 0],
    ['mini-sideways-safari', 812, 326, 50, 0, 21],
    ['15-sideways-safari', 852, 342, 59, 0, 21],
    ['15-sideways-app', 852, 393, 59, 0, 21],
    ['pro-sideways-app', 874, 402, 62, 0, 21],
    ['max-sideways-safari', 932, 379, 59, 0, 21],
    ['se-upright', 375, 548, 0, 0, 0],
    ['15-upright-safari', 393, 660, 0, 0, 0],
    ['15-upright-app', 393, 852, 0, 59, 34],
    ['max-upright-app', 430, 932, 0, 59, 34],
  ],
  DESKTOPS = [
    ['laptop', 1280, 720, 0, 0, 0],
    ['wide', 1920, 1080, 0, 0, 0],
  ];
/* Blocks that must never cover each other. Add yours here when you put something new on screen. */
const BLOCKS = [
    // title
    ['#mark', '#title .hero > p', '#ships', '#about', '#launch', '#skins', '#board', '#rotate'],
    // in flight; #trick and #bomb are the desktop gauges, the rest of the buttons are for thumbs
    ['#top', '#score', '#boss', '#goal', '#toast', '#reticle', '#level', '#up', '#down', '#dist', '#stick', '#btnPause', '#btnTouch', '#dash', '#trick', '#bomb', '#btnFire', '#btnBoost', '#btnBomb'],
    ['#photoBar', '#lens'],
  ],
  ROUND = ['#reticle', '#stick', '#btnFire', '#btnBoost', '#btnBomb', '#btnPause', '#btnTouch'];
/* Flaws you decide to live with for now, as [pattern, why]. They are printed but do not fail the run. */
const KNOWN = [];

const audit = (page, size) =>
  page.evaluate(
    ({ BLOCKS, ROUND, size: [, , , side, top, bottom] }) => {
      const out = [],
        safe = { l: side, r: innerWidth - side, t: top, b: innerHeight - bottom },
        seen = e => {
          for (let n = e; n; n = n.parentElement) {
            const s = getComputedStyle(n);
            if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity < 0.05) return null;
          }
          const r = e.getBoundingClientRect();
          return r.width > 1 && r.height > 1 ? r : null;
        },
        /** The box it scrolls in, if any: things may run past the screen there, because you can reach them. */
        scroller = e => {
          for (let n = e.parentElement; n; n = n.parentElement)
            if (/auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight > n.clientHeight + 1) return n;
          return null;
        };
      for (const e of document.querySelectorAll('button,p,h2,dt,dd,li,label,input,.glass,#mark,#clock')) {
        const r = seen(e);
        if (!r || e.closest('#load')) continue;
        const name = (e.id ? '#' + e.id : e.matches('.card') ? '.card' : e.tagName.toLowerCase()) + ' "' + (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 18) + '"',
          over = Math.ceil(Math.max(safe.t - r.top, r.bottom - safe.b));
        if (r.left < safe.l - 1 || r.right > safe.r + 1) out.push('off the side: ' + name);
        if (!scroller(e) && over > 1) out.push(`off the top or bottom by ${over} px: ${name}`);
        const s = getComputedStyle(e);
        if (e.scrollWidth > e.clientWidth + 2 && s.display !== 'inline' && s.textOverflow !== 'ellipsis' && !/auto|scroll/.test(s.overflowX))
          out.push('text spills out: ' + name);
      }
      for (const group of BLOCKS) {
        const boxes = group.flatMap(q => {
          const e = document.querySelector(q);
          let r = e && seen(q === '#stick' ? e.querySelector('i') : e);
          if (r && q === '#stick') r = new DOMRect(r.x + r.width / 2 - 66, r.y + r.height / 2 - 66, 132, 132); // the ring round it is drawn in CSS
          if (r && q === '#reticle') r = new DOMRect(r.x + 5, r.y + 5, r.width - 10, r.height - 10); // its corners are empty
          return r ? [[q, r]] : [];
        });
        for (let i = 0; i < boxes.length; i++)
          for (let j = i + 1; j < boxes.length; j++) {
            const [p, a] = boxes[i],
              [q, b] = boxes[j],
              x = Math.min(a.right, b.right) - Math.max(a.left, b.left),
              y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top),
              nested = document.querySelector(p).contains(document.querySelector(q)) || document.querySelector(q).contains(document.querySelector(p)),
              // round buttons may share a corner of their boxes without touching
              apart =
                ROUND.includes(p) &&
                ROUND.includes(q) &&
                Math.hypot(a.x + a.width / 2 - b.x - b.width / 2, a.y + a.height / 2 - b.y - b.height / 2) > (a.width + b.width) / 2;
            if (x > 1 && y > 1 && !apart && !nested) out.push(`${p} and ${q} overlap by ${Math.round(x)} by ${Math.round(y)} px`);
          }
      }
      return [...new Set(out)];
    },
    { BLOCKS, ROUND, size },
  );

export default async ({ browser, url }) => {
  const left = [...PHONES, ...DESKTOPS],
    one = async size => {
    const [name, w, h, side, top, bottom] = size,
      phone = PHONES.includes(size),
      { page, context, errors } = await openGame(browser, url, { w, h, phone, insets: { left: side, right: side, top, bottom } }),
      found = [];
    await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
    const look = async screen => {
      await run(page, 1);
      for (const f of await audit(page, size)) found.push(`${screen}: ${f}`);
      await shot(page, `${name}-${screen}`);
    };
    await page.evaluate(() => dispatchEvent(new Event('resize')));
    await look('title');
    const low = await page.evaluate(b => document.getElementById('launch').getBoundingClientRect().bottom > innerHeight - b, bottom);
    if (low) found.push('title: the launch button is below the bottom of the screen');
    if (phone) {
      // the start menu has to leave the scene in view
      const open = await page.evaluate(() => (document.getElementById('ships').getBoundingClientRect().top - document.getElementById('mark').getBoundingClientRect().bottom) / innerHeight);
      if (open < 0.35) found.push(`title: only ${Math.round(open * 100)}% of the height is left clear for the scene`);
    }
    for (const tab of ['tabPilots', 'tabShip', 'tabHelp']) {
      await page.click('#' + tab);
      await look(tab);
    }
    // in flight, with the longest message the game shows
    await page.evaluate(() => {
      game.openPanel(false);
      game.start();
      for (let i = 0; i < 60; i++) game.tick(1 / 60);
      game.hud.toast('The Gatekeeper wakes. Break the four crystal shackles on its body', 9000);
    });
    await page.waitForTimeout(1200); // messages fade in on the real clock
    await look('canyon');
    await page.evaluate(() => {
      game.wakeKeeper();
      for (let i = 0; i < 30; i++) game.tick(1 / 60);
      game.hud.toast('The Gatekeeper wakes. Break the four crystal shackles on its body', 9000);
    });
    await page.waitForTimeout(1200);
    await look('gatekeeper');
    await page.evaluate(() => {
      game.keeperDown();
      game.keeper.roam();
      for (const c of game.crystals.list) c.alive = false;
      game.summon();
      for (let i = 0; i < 260; i++) ((game.skiff.hull = game.skiff.st.hull), game.tick(1 / 60));
      game.hud.toast('The Gatekeeper wakes. Break the four crystal shackles on its body', 9000);
    });
    await page.waitForTimeout(1200);
    await look('warden');
    await page.evaluate(() => game.pause());
    await look('paused');
    await page.evaluate(() => {
      game.resume();
      game.enterPhoto();
    });
    await look('photo');
    await page.evaluate(() => {
      game.leavePhoto();
      game.score = 123456;
      game.lose('hull');
      for (let i = 0; i < 400 && game.state !== 'SUMMARY'; i++) game.tick(1 / 60);
    });
    await look('lost');
    await page.evaluate(() => {
      game.start();
      game.warden.phase = 'dying';
      game.elapsed = 170;
      game.score = 223456;
      game.flowPeak = 8;
      game.win();
      for (let i = 0; i < 900 && game.state !== 'SUMMARY'; i++) game.tick(1 / 60);
    });
    await look('won');
    if ((await page.evaluate(() => game.state)) !== 'SUMMARY') found.push('won: the end screen never came');
    await page.evaluate(() => game.saveScore());
    await look('saved');
    const known = KNOWN.filter(([test]) => found.some(f => test.test(f))),
      fresh = [...found.filter(f => !KNOWN.some(([test]) => test.test(f))), ...errors];
    check(!fresh.length, name + fresh.map(f => '\n         ' + f).join('') + known.map(([, why]) => '\n         known: ' + why).join(''));
    await context.close();
  };
  // a few sizes side by side, because each one draws in software and takes a while
  await Promise.all([1, 2, 3].map(async () => { while (left.length) await one(left.shift()); }));
};
