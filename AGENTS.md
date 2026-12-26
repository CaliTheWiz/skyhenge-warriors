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
- **Every attack and ability has a look and a sound of its own.** No two ships share an effect for a gun, a bomb, a Space
  move or a boost, and no two enemies share one for an attack. A new ship, enemy or boss gets new ones: you should be able
  to tell what it is with the sound off, and again with your eyes shut. That means a different shape, motion and ending.
  A different colour alone is not a different effect: check new ones in black and white with `npm test -- effects`. The list
  of who owns what is under [Effects](#effects); add to it.
- Say plainly what wasn't tested on a real phone. The tests only imitate one.

## Testing

`npm test` builds the game and plays it in a real browser. It needs Chrome, or `npx playwright install chromium`.

| Test | What it checks |
| --- | --- |
| `smoke` | Launch, fly, fire, bomb, pause, restart and quit with mouse and keyboard; a clear message if 3D is missing |
| `touch` | Real multi-finger touches on the thumb controls, upright and sideways |
| `flight` | Each ship answers the stick its own way, with thumbs and with keys; none flies itself; double tap and T face the next target; the level line |
| `layout` | Every screen at ten iPhone sizes, with the notch and Safari's bars, and two desktop sizes |
| `offline` | Loads from a sub-folder, opens with no connection, survives a 404 from the host |
| `effects` | Sets off every shot, bomb, Space move and boost and saves black-and-white pictures of them to compare by eye |
| `play` | A pilot flies a full run in each ship, with keys and again with thumbs; restarts leave nothing in memory |

- Run some of them with `npm test -- layout touch`. `npm run pilots` runs only `play`; its options are at the top of
  `tests/play.mjs`.
- Pictures land in `shots/`. **Look at them.** Tests can't see ugly or confusing.
- Put anything new on screen into `BLOCKS` in `tests/layout.mjs`. Flaws left for later go in `KNOWN` there.
- Tests reach the game through `window.game`, which exists only in test builds opened with `#debug`. There, nothing moves until
  a test calls `game.tick(1 / 60)`.
- The pilot knows where everything is and never hesitates. It proves a run can be finished, not that it is fun or fair. On
  2026-12-26, with each ship flying its own way and its numbers spread apart, it finished 10 of 10 runs in 133 to 200
  seconds, with over 490 seconds left on the clock. It flies the Kestrel by looking where it wants to go, because the Kestrel can't slide sideways.
- Leaving a run lets go of the mouse a moment later. A test that quits and starts again in one step can find the new run
  paused; `fresh` in `tests/flight.mjs` shows the way round it.
- Enemies wake 2.5 seconds into a run, and one stray shot knocks a coasting ship about. `flight` keeps them asleep while it
  measures.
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

The thumbs are in the same places on every ship. What changes from ship to ship is how the ship answers the left stick (see
Ships below). Whatever a ship does, it must stop by itself when the stick is let go; `flight` checks all five, picking each
from the menu with a real tap.

### Keeping your bearings

The owner enjoys the controls but loses track of which way is up and where to go next, mostly on the phone. Two aids, both
small on purpose:

- **A faint level line beside the crosshair.** It sinks as you look up and climbs as you look down. It is a gauge, not a true
  horizon: a true one leaves the screen after about ten degrees. It stops short of the messages above the crosshair and the
  range below it.
- **Two quick taps on the empty space to the right, or T, turn the view to the nearest thing that still needs breaking**, the
  same thing the pink pointer round the crosshair leans toward. Again while still looking at it moves on to the next nearest.
  Only taps that start on empty space count, so FIRE, BOOST and BOMB keep theirs, and a touch that slides or lingers is aiming.
  It turns the view and nothing else: it never moves the ship or fires.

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
- **Each ship answers the stick its own way**, because the owner wanted the ships to feel more unlike each other. The numbers
  are in `FLIGHT` in `src/config.ts`, and the code is one block in `PlayerSkiff.step`, chosen by `trait`. Keys get the same
  handling as thumbs.

  | Ship | How it flies |
  | --- | --- |
  | Dragonfly | Free: the same in every direction, stops on the spot. This is how every ship flew before |
  | Kestrel | A jet: forward is thrust, sideways banks the view round, back brakes. It never slides sideways or backs up |
  | Scarab | A heavy hovercraft: its engine winds up while the stick is held, so it creeps for half a second and then charges, along or across. Skids for about a second when you let go |
  | Manta | A glider: slides wide through turns, and when you let go it sails on the way it was going while you look and shoot anywhere. Push against it to brake |
  | Orrery | Sideways always circles: round whatever is in its sights at a steady range, or round the point 42 m ahead when nothing is. Flying straight spins its speed up |

- **A difference has to be one of kind to be felt on a phone.** The first try changed only how quickly the Scarab, Manta and
  Orrery sped up and slowed down, and the Orrery circled only with a target locked. The owner flew it and said only the
  Kestrel felt different. So each ship now does something the others don't do at all: the Kestrel turns instead of sliding, the
  Scarab creeps before it goes, the Manta keeps sliding, the Orrery's view swings round as it sidesteps.
- The Kestrel's left stick turns the view, which sounds like the "steers its nose" scheme that was thrown out. The difference
  is that it only moves while you push, so you can always stop.
- The Scarab only eases off when the stick is eased back, and brakes hard only when it is let go or reversed. Braking hard on
  any drop made it crawl under an unsteady thumb; the pilot lost three runs in a row that way.
- **No two ships should share a number either.** After the handling was settled the owner reviewed all five side by side
  and asked for the overlaps to go. So the numbers are spread on purpose, with gaps big enough to feel: cruise speed 34 to
  54, hull 55 to 220, boost speed 50 to 88, gun reach 58 to 150 m, bombs back in 6 to 16 seconds by how strong they are.
  Check a new number against the other four ships before settling on it. The menu's Speed and Armor bars are set by hand to
  follow cruise speed and hull.
- The Scarab used to stop dead, like the Dragonfly. The heaviest ship should not stop like the lightest, so it skids.
- The Orrery's boost is slow (50) because its spin adds up to 26 on top, and at 60 a spun-up Orrery out-boosted the Kestrel.
  Its build-up is called spinning up, so that it is not confused with the Scarab's engine winding up.
- The Manta's hull was tried at 50 and the pilot lost twice to the Warden with thumbs; at 55 it finishes.
- The Manta fades out over about eight seconds after letting go, close to the glide it always had. It still has to stop: a
  glide that never ends is a ship that flies itself. The camera lets it slide further off the middle of the screen than the
  other ships, so the glide can be seen.
- The owner liked the five creature designs but not as the main ships. They are skins, unlocked by beating the Warden in that
  ship, and they change only the look.
- No open cockpits or pilots sticking out.
- **The Orrery's skin is the Star Dragon.** It was Star Rings, a core hung inside turning rune rings. On 2026-12-26 the
  owner asked for a cosmic, celestial dragon instead, and said in the same message that the Horned Beetle feels too stiff.
  So this one is built to move: a chain of carved plates, each a hinge on the one before, that swims as it flies. The head
  looks into a turn at once and the turn runs down the body a plate at a time. It keeps the Orrery's orbits as a pearl and a
  moon circling its chest, and the beam comes from its mouth. The Horned Beetle has not been changed.
- The Star Dragon is about sixty moving pieces, several times any other hull, so only its body plates throw a shadow
  (`shade` in `Yard.piece`). Count the pieces before building another hull like it.

### Effects

- **The owner asked for this on 2026-12-25**, after the ships' numbers were spread apart: the effects for each craft's attacks
  and abilities need to be unique, and the same goes for the enemies. Before that, every enemy fired the same orange ball
  with the same sound, all five bombs were the same ball in the same hoops, and three Space moves shared a shield or a sound.
- **Recolouring does not count.** The first attempt gave each one its own colour and little else, and the owner said so in
  plain words. An effect of its own is a different shape, a different motion and a different kind of ending, as well as a
  different sound. The check is to look at it in black and white: `npm test -- effects` stages every one of them and saves
  the pictures, already grey, as `shots/effects-*.png`. If two can only be told apart in colour, they are the same effect.
- Who owns what. Sounds are functions in `src/audio.ts`.

  | Ship | Gun | Bomb in flight | Bomb's end | Space move | Boost starts with |
  | --- | --- | --- | --- | --- | --- |
  | Kestrel | Long bolts, `pew` | A small pod that opens (`fan`) into eight corkscrewing seekers | Each seeker pops (`seeker`) | The hex shell, `roll` | Fire out the back |
  | Scarab | Tumbling lumps of shot shedding embers, `scatter` | A dark rock in two glowing bands, smoking | A fireball, thrown rock and dust | A ring of stone plates thrown outward, `bulwark` | A bow wave: two walls of dust and grit peeling away behind |
  | Manta | A ray, `lance` | A black speck in a flat spinning disc, which widens as it pulls (`well`) | Falls in to a point, then two thin jets | A slit in the air at each end and a thread between, `blink` | Light falling in to where it was, `phase` |
  | Orrery | A beam, `sear` | A bright ball in two slow orbits, throwing spikes (`sunHum`) | Straight rays inside one flat ring | The path it flew lit up, flat rings, `rewind` | A great sphere and a ripple |
  | Dragonfly | Flat barbed darts, `sting`, bursting with `stingBurst` | No body: a knot of arcs | A bolt down from the sky, then `leap` for each jump | A dashed line down the hop and a pinwheel left by each fan, `hop` | Four thin jets, one from each fan, then its trail |

  | Enemy | Attack | Shape | Moves | Sound |
  | --- | --- | --- | --- | --- |
  | Sentinel | Charged shot | A boiling ball | Straight | `charge`, then `plasma` |
  | Flanker | Three darts | A four-sided spike | Draws a thread behind it | `dart` |
  | Turret | Beam | A thin line that thickens | | `lockOn`, then `railgun` |
  | Brute | Three-shot spread | A lump of rock | End over end, smoking | `mortar` |
  | Brute | Slam | Rings along the ground | | `slamUp`, then `slam` |
  | Gatekeeper | Volley | A crescent | Wheels, flinging sparks off its tips | `spit`; its roar is `roar()` |
  | Warden's core | Volley | A hollow ring, face on | Breathes, leaves hoops of motes | `charge(…, true)`, then `toll`; its roar is `roar(true)` |
  | Warden's anchors | Single shot | A caltrop | Tumbles slowly, shedding glitter | `splinter` |
  | Warden | Sweeping beams, falling lances | As they were | | `beamWarn`, `beamFire` |

- Where they live: enemy shots are one pool drawn as six shapes, `SHOTS` in `src/entities.ts`. Bolt shapes are
  `BOLT_SHAPES` in `src/world.ts`. What a bomb is in flight is `shape` in `src/ordnance.ts`, and how it ends is `burst`.
- **Shared on purpose.** Sparks where a shot lands say what was hit (shield, plate or hull), not what hit it. Things blowing
  up share `boom`. A shot you throw back turns pale green whoever fired it, because it is yours now.
- There are only 10 rings and 6 flashes to go round (`VFXPool` in `src/world.ts`), so an effect that is on screen all the
  time must be built from sparks, not rings.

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
- **A spark with no speed was not drawn.** Sparks are stretched along the way they move, and one standing still had no
  direction, so it vanished. That hid the flankers' wing threads from the day they were written. Fixed in `VFXPool.update`.
- **Drawing is batched.** Repeated objects go through `PropBatch` in `src/world.ts`, and shots, sparks and pickups are pooled.
  Create objects once and reuse them, or phones stutter.
- **GitHub Pages ignores `public/_headers`.** It only does something on hosts such as Netlify or Cloudflare Pages.
- **`minify: 'esbuild'`** in `vite.config.ts` is an option Vite has marked as deprecated, so a major Vite update may need it
  changed.
