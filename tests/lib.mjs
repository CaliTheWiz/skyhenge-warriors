/* Shared by every test: builds the game, serves it from a sub-folder the way GitHub Pages does, and opens a browser. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const OUT = path.join(ROOT, '.test-build');
export const SHOTS = path.join(ROOT, 'shots');
const BASE = '/skyhenge-warriors/';
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};

/** A build in Vite's `test` mode. It is the real game, plus `window.game` when the address ends in #debug. */
export const build = () => {
  const vite = path.join(ROOT, 'node_modules/vite/bin/vite.js'),
    r = spawnSync(process.execPath, [vite, 'build', '--mode', 'test', '--outDir', OUT, '--logLevel', 'error'], {
      cwd: ROOT,
      encoding: 'utf8',
    });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
};
/** `hide` holds paths to answer with 404, for testing a host that misbehaves. */
export const serve = async () => {
  const hide = new Set(),
    server = http.createServer((q, r) => {
      const url = q.url.split('?')[0],
        full = path.join(OUT, path.normalize(url.slice(BASE.length) || 'index.html'));
      if (!url.startsWith(BASE) || hide.has(url) || !full.startsWith(OUT) || !fs.existsSync(full)) {
        r.writeHead(404);
        return r.end('not found');
      }
      r.writeHead(200, { 'content-type': TYPES[path.extname(full)] ?? 'application/octet-stream' });
      r.end(fs.readFileSync(full));
    });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://localhost:${server.address().port}${BASE}`,
    base: BASE,
    hide,
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
};

const CHROMES = [
  process.env.CHROME_PATH,
  '/opt/pw-browsers/chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
];
export const openBrowser = async () => {
  const { chromium } = await import('playwright'),
    executablePath = CHROMES.find(p => p && fs.existsSync(p));
  try {
    // the flags draw 3D in software, so this works on machines with no graphics card
    return await chromium.launch({
      executablePath,
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    });
  } catch (e) {
    throw new Error('No browser found for the tests. Install Chrome, or run: npx playwright install chromium\n' + e.message);
  }
};

/** Opens the game and waits until it is ready. With `debug`, `window.game` exists and nothing moves until a test calls
    game.tick(). Without it, the game runs exactly as a player gets it. `seed` makes chance repeatable. */
export const openGame = async (browser, url, { w = 1280, h = 720, phone = false, debug = true, insets = null, seed = 0, scale = 1 } = {}) => {
  const context = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: phone, isMobile: phone, deviceScaleFactor: scale }),
    page = await context.newPage(),
    errors = [];
  page.setDefaultTimeout(120000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => m.type() === 'error' && errors.push(m.text()));
  page.on('response', r => r.status() >= 400 && errors.push(`${r.status()} ${r.url()}`));
  if (insets) {
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets });
  }
  if (seed)
    await page.addInitScript(s => {
      Math.random = () => {
        s = (s + 0x6d2b79f5) | 0;
        let t = Math.imul(s ^ (s >>> 15), 1 | s);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    }, seed);
  await page.goto(url + (debug ? '#debug' : ''));
  await page.waitForFunction(() => document.body.classList.contains('ready') || document.getElementById('fail').offsetHeight > 0);
  if (debug) await page.waitForFunction(() => window.game);
  return { page, context, errors };
};
/** Moves the game on by whole frames at 60 a second, then draws the last one. */
export const run = (page, frames) =>
  page.evaluate(n => {
    for (let i = 0; i < n; i++) game.tick(1 / 60);
    game.touch.sync();
    game.draw();
  }, frames);
export const shot = async (page, name) => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, name + '.png') });
};
/** Sends real touches, any number of fingers. For touchStart and touchMove, [[id, x, y], ...] lists every finger that is down;
    for touchEnd it lists the ones that lift, and [] lifts them all. */
export const fingers = async page => {
  const cdp = await page.context().newCDPSession(page);
  return async (type, points) => {
    await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
    await page.waitForTimeout(40);
  };
};
export const check = (ok, text) => {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${text}`);
  if (!ok) process.exitCode = 1;
};
