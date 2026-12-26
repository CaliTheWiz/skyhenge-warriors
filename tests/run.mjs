/* npm test                       runs everything
   npm test -- layout touch       runs only those
   npm run pilots                 flies full runs with every ship (slow); see play.mjs for its options */
import { build, openBrowser, serve } from './lib.mjs';

const ALL = ['smoke', 'touch', 'flight', 'layout', 'effects', 'offline', 'play'],
  asked = process.argv.slice(2),
  names = asked.length ? asked : ALL;
for (const n of names) if (!ALL.includes(n)) throw new Error(`No test called ${n}. Choose from: ${ALL.join(', ')}`);
console.log('building');
build();
const browser = await openBrowser(),
  site = await serve();
for (const n of names) {
  console.log(n);
  try {
    await (await import(`./${n}.mjs`)).default({ browser, url: site.url });
  } catch (e) {
    console.log('  FAIL ' + e.message);
    process.exitCode = 1;
  }
}
await browser.close();
site.stop();
console.log(process.exitCode ? 'Something failed.' : 'All good. Look at the pictures in shots/ too.');
process.exit(); // a test that failed half way can leave its own server running
