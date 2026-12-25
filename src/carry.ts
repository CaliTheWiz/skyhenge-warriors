/* SKYHENGE WARRIORS / carry.ts
   The game was first called Aether Drift. This moves scores, skins and settings saved under that name to the new one.
   main.ts imports it before anything that reads a save. */
const OLD = 'aether-drift-',
  NEW = 'skyhenge-';
try {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(OLD)) continue;
    const to = NEW + key.slice(OLD.length),
      value = localStorage.getItem(key);
    if (value !== null && localStorage.getItem(to) === null) localStorage.setItem(to, value);
    localStorage.removeItem(key);
  }
} catch {
  /* storage is off: there is nothing to move */
}
