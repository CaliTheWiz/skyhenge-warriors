# Working on Skyhenge Warriors

A 3D flying action game for the browser: strict TypeScript, Three.js, Vite. Read `README.md` for how to run it and where things
are. This file holds what the code can't tell you: the rules, how to test, and why things are the way they are.

This repo is public. Keep names, email addresses, local paths, keys and private links out of it.

## Rules

- **Pushing to `main` updates the live game.** Run `npm test` and `npm run build` first.
- **Don't rename the repo.** Shared links and home screen icons point at its address.
- **Every change must work with mouse and keyboard and on an iPhone**, upright and sideways, with nothing overlapping or off
  screen.
- **Keep loading fast.** Everything is generated in code: no image, model or sound files, and nothing loaded from other sites.
- **Scores stay on the player's device.** No accounts, no server, no online leaderboard.
- **New ships, enemies and bosses are carved stone, gold and runes.** Generic spaceships and plain machines don't fit.
- Say plainly what wasn't tested on a real phone. The tests only imitate one.

## Testing

`npm test` builds the game and plays it in a real browser. It needs Chrome, or `npx playwright install chromium`.

| Test | What it checks |
| --- | --- |
| `smoke` | Launch, fly, fire, bomb, pause, restart and quit with mouse and keyboard; a clear message if 3D is missing |
| `touch` | Real multi-finger touches on the thumb controls, upright and sideways |
| `layout` | Every screen at ten iPhone sizes, with the notch and Safari's bars, and two desktop sizes |
| `offline` | Loads from a sub-folder, opens with no connection, survives a 404 from the host |
| `play` | A pilot flies a full run in each ship, with keys and again with thumbs; restarts leave nothing in memory |

- Run some of them with `npm test -- layout touch`. `npm run pilots` runs only `play`; its options are at the top of
  `tests/play.mjs`.
- Pictures land in `shots/`. **Look at them.** Tests can't see ugly or confusing.
- `node tests/look.mjs` poses the showcase scene and saves pictures for judging lighting and materials. It checks nothing. Run it
  on two versions and compare the pictures stacked, at no more than 1000 px wide: some viewers shrink wider ones and the
  shrunken picture looks hazy.
- Put anything new on screen into `BLOCKS` in `tests/layout.mjs`. Flaws left for later go in `KNOWN` there.
- Tests reach the game through `window.game`, which exists only in test builds opened with `#debug`. There, nothing moves until
  a test calls `game.tick(1 / 60)`.
- The pilot knows where everything is and never hesitates. It proves a run can be finished, not that it is fun or fair. On
  2026-12-25 it finished 10 of 10 runs in 131 to 184 seconds, with over 500 seconds left on the clock.
- Tests draw in software, so they say nothing about frame rate, heat, sound or how steering feels in the hand.

## Decisions, and why

### Phone controls

What works now came from trying three other schemes. Don't bring these back:

| Tried | Why it went |
| --- | --- |
| Dragging the screen to look, with auto-fire | The right thumb was busy with the camera, so it couldn't fight |
| The ship flies itself and the left stick steers its nose | There was no way to stop or control speed |
| A STOP button added to that | The owner didn't like it |

Now the left stick moves the ship: push further to go faster, let go to stop. FIRE shoots while held and aims when the same thumb
slides. BOOST aims the same way, and a quick tap does the ship's special move. Empty space on the right turns the view without
shooting. The cost is that one thumb can't hold FIRE and BOOST together. While FIRE is held, the view drifts gently onto a
target; that is aim help, not auto-fire.

### Shape of a run

- **Two halves.** The first version put everything in one run, and the owner ran out of time with too much to do. Now it is four
  canyon crystals and the Gatekeeper, then six crystals on the islands and the Aether Warden. A lost run can continue from
  either boss or from the islands.
- **The clouds stay sealed** and the wind columns stay off until the Gatekeeper goes free.
- **The clock pushes you along, it isn't meant to beat you.**
- **Few flying enemies.** The owner found the first ones too many, too fast and impossible to aim at. At most two are out at
  once, they stop before they shoot, and shots lead their targets.
- **No archways.** They confused people. Their bonus moved into the speed rings.
- **Rings need a clear path** in and out. Early ones were blocked by rock.
- **Three height tiers.** The first map was built for ground level and felt wrong once ships could really fly.

### Bosses

- The first mini boss didn't suit the game's look. The Gatekeeper replaced it: a carved stone sky serpent that you free from
  its shackles rather than kill, and that comes back to help in the last fight.
- The Warden's four phases move around the whole map on purpose. A line under its health bar always says what to do next.

### Ships

- Five ships, each with its own handling, gun, bomb, special move and boost. Tuning is in `CHASSIS_CONFIGS` in `src/config.ts`.
- The owner liked the five creature designs but not as the main ships. They are skins, unlocked by beating the Warden in that
  ship, and they change only the look.
- No open cockpits or pilots sticking out.

### Lighting and materials

- The owner asked what big games do to make lighting and textures sit together, and chose to see it on **one showcase scene
  first**: the Sun Gate island, the Kestrel and the Gatekeeper. Everything else still uses the older materials on purpose, until
  the owner has judged the look.
- The showcase gets four things, all from `src/bake.ts` and `src/patina.ts`: shade baked into creases and under whatever stands
  on the ground, one shared stone, gold and rune material, worn edges with grime in the hollows, and light that travels (warm
  bounce off sunlit ground, rune glow on the stone around it, lava light from below in the canyon).
- It is worked out once while the game loads, not every frame, because phones can't afford it live. That is why the sun doesn't
  move.
- What it costs, measured in the test browser on 2026-12-26 (software drawing, so only a rough guide): about 0.2 s of baking
  at load, four more shaders (82 instead of 78), and the busiest view of the island draws about 13% slower. Open ground is
  drawn with a shorter version of the shader (`bare`) because it fills most of the screen. None of this has been measured on
  a real phone.
- A change to the look has to be obvious in before and after pictures taken from the same spot. Recolouring alone has been
  turned down before.

### Menus

- The pause and end screens both have a Main menu button. It ends the run without asking.
- The mouse cursor never shows as a "+" in flight. If the browser won't lock the mouse, holding it near an edge keeps turning.

## Traps

- **Old names in saves.** The game was first called Aether Drift. `src/carry.ts` moves old saves over, and must be imported
  before anything reads one. Ship ids (`interceptor`, `vanguard`, `phantom`) are the old names of Kestrel, Scarab and Manta.
  Scores and ghosts store them, so don't rename them. Saved keys start with `skyhenge-`.
- **The icon opens `index.html`, not the bare folder.** After the rename, GitHub kept serving an old 404 at the folder address
  and broke home screen icons. `public/sw.js` also falls back to its saved copy when the host answers with an error.
- **Shaders can be built twice.** `prepare()` compiles them for the off-screen target the game draws into. Compiling for the
  screen as well nearly doubled the work (140 instead of 78). The `play` test prints the count.
- **The loading screen can hide things.** It once covered error messages and swallowed taps while it faded. `#fail` must sit on
  top of it, and it must let taps through.
- **iPhone height is smaller than it looks.** Sideways in Safari leaves about 330 px, and the notch takes 59 px off each side.
  Use `--t --r --b --l` near screen edges.
- **The map depends on the order random numbers are drawn.** `WorldBuilder` places everything from one seeded generator, so one
  extra or missing draw while building scenery moves every island after it. The patina path keeps drawing the numbers it no
  longer uses for exactly this reason.
- **Patina shaders are shared by key.** `patinaMaterial` compiles one program per key (`still`, `fade`, `mesh`, `prop`), not per
  material. A new key is a new program on every phone.
- **Drawing is batched.** Repeated objects go through `PropBatch` in `src/world.ts`, and shots, sparks and pickups are pooled.
  Create objects once and reuse them, or phones stutter.
- **GitHub Pages ignores `public/_headers`.** It only does something on hosts such as Netlify or Cloudflare Pages.
- **`minify: 'esbuild'`** in `vite.config.ts` is an option Vite has marked as deprecated, so a major Vite update may need it
  changed.
