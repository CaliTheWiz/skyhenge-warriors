/* The installed game must open with no connection, and survive a host that answers with an error page. The game itself only
   registers its service worker on https, so this test registers the same file by hand on localhost. */
import { check, openGame, serve } from './lib.mjs';

export default async ({ browser }) => {
  const site = await serve(),
    { page, context, errors } = await openGame(browser, site.url + 'index.html', { w: 480, h: 270, debug: false }),
    opens = () => page.waitForFunction(() => document.body.classList.contains('ready'));
  const m = await page.evaluate(async () => (await fetch(document.querySelector('link[rel="manifest"]').href)).json());
  check(m.icons.length >= 3 && !!m.start_url, `installable as "${m.short_name}"`);
  check(m.short_name.length <= 13, 'the icon label is short enough to show in full');
  check(m.start_url.endsWith('index.html'), 'the icon opens index.html, not the bare folder');
  check(!errors.length, 'every file loads from a sub-folder ' + errors.join(' | '));
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('./sw.js');
    await navigator.serviceWorker.ready;
  });
  // wait for the worker to finish storing everything the page needs
  await page.waitForFunction(async () => {
    const c = await caches.open('skyhenge-warriors'),
      need = [...document.querySelectorAll('script[src],link[rel="stylesheet"]')].map(e => e.src || e.href);
    return (await Promise.all(need.map(u => c.match(u)))).every(Boolean);
  });
  site.hide.add(site.base);
  await page.goto(site.url);
  await opens();
  check(true, 'opens from the saved copy when the host answers 404');
  site.stop();
  await page.goto(site.url + '?offline');
  await opens();
  check(true, 'opens with no connection');
  await context.close();
};
