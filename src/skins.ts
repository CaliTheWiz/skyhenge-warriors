/* SKYHENGE WARRIORS / skins.ts
   Which skins have been earned and which are worn, kept on this device. Every ship starts with its own craft; its relic
   comes with beating the Aether Warden in it. */
import type { ChassisId, Skin } from './types';

const STORE = 'skyhenge-skins';
const names = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export class SkinLocker {
  private readonly earned = new Set<string>();
  private readonly worn = new Set<string>();

  /** `cleared` lists ships already seen winning, so older clears on the score board count. */
  constructor(cleared: readonly ChassisId[]) {
    try {
      const d: unknown = JSON.parse(localStorage.getItem(STORE) ?? 'null');
      if (typeof d === 'object' && d !== null) {
        if ('earned' in d) for (const k of names(d.earned)) this.earned.add(k);
        if ('worn' in d) for (const k of names(d.worn)) this.worn.add(k);
      }
    } catch {
      /* storage blocked or damaged: start with none */
    }
    for (const k of cleared) this.earned.add(k);
  }
  has(k: ChassisId) {
    return this.earned.has(k);
  }
  of(k: ChassisId): Skin {
    return this.worn.has(k) && this.earned.has(k) ? 'relic' : 'craft';
  }
  /** Returns true the first time. */
  earn(k: ChassisId) {
    if (this.earned.has(k)) return false;
    this.earned.add(k);
    this.save();
    return true;
  }
  wear(k: ChassisId, skin: Skin) {
    if (skin === 'relic') this.worn.add(k);
    else this.worn.delete(k);
    this.save();
  }
  private save() {
    try {
      localStorage.setItem(STORE, JSON.stringify({ earned: [...this.earned], worn: [...this.worn] }));
    } catch {
      /* storage blocked: lasts for this session */
    }
  }
}
