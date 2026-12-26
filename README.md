# Skyhenge Warriors

A 3D arcade flying and shooting game that runs in the browser, on desktop and phones. Start in a molten canyon under sealed
clouds, free the Gatekeeper to open the sky, then fight the Aether Warden across the whole map.

**Play:** https://calithewiz.github.io/skyhenge-warriors/

## Put it on an iPhone home screen

Open the link in Safari, tap Share, then Add to Home Screen. It opens full screen and works offline after the first launch.

## Work on it

Needs Node 22.12 or newer.

```
npm install
npm run dev        # play it locally with live reload
npm run build      # type check and build into dist/
npm run preview    # serve the built version
npm test           # play the game in a real browser and check every screen; needs Chrome
```

Every push to `main` builds the game and updates the playable link.

[AGENTS.md](AGENTS.md) has the project's rules, how the tests work, and why the game is the way it is.

## Where things are

| File | What it holds |
| --- | --- |
| `src/config.ts` | Tuning: ships, timers, damage, medals |
| `src/layout.ts` | The map: islands, crystals, rings, enemies |
| `src/crafts.ts`, `src/relics.ts` | The regular ships and their unlockable skins |
| `src/entities.ts` | Flight, crystals, drones, the ghost racer |
| `src/keeper.ts`, `src/warden.ts` | The two bosses |
| `src/foes.ts`, `src/ordnance.ts` | Other enemies, bombs and barrels |
| `src/world.ts`, `src/textures.ts` | Scenery, shaders and generated textures |
| `src/bake.ts`, `src/patina.ts` | Light worked out while the game loads, and the shared stone, gold and paint shader that uses it |
| `src/main.ts` | The game loop, HUD and menus |
| `src/touch.ts` | Thumb controls for phones |
| `tests/` | Automatic tests, with a pilot that flies whole runs |

Models, textures and sound are all generated in code. Scores, skins and the ghost are saved only on the player's own device.
