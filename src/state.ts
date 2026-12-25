/* SKYHENGE WARRIORS / state.ts
   The one place that knows what the game is doing. A run moves through phases; PAUSED and PHOTO_MODE
   sit on top of whichever phase is underway and hand back to it when they close. */
import type { GameState, Overlay, RunPhase, StateView } from './types';
export const STATE = {
  TITLE: 'TITLE',
  PLAYING: 'PLAYING',
  BOSS_INTRO: 'BOSS_INTRO', // the Warden is arriving; you keep flying
  FINALE: 'FINALE', // slow-motion victory shot before the results
  SUMMARY: 'SUMMARY',
  PAUSED: 'PAUSED',
  PHOTO_MODE: 'PHOTO_MODE',
} as const satisfies Record<GameState, GameState>;
const { TITLE, PLAYING, BOSS_INTRO, FINALE, SUMMARY, PAUSED, PHOTO_MODE } = STATE;

/** Which phase may follow which. Anything else is a bug and is refused. */
const NEXT: Record<RunPhase, readonly RunPhase[]> = {
  TITLE: [PLAYING],
  PLAYING: [BOSS_INTRO, FINALE, SUMMARY, PLAYING, TITLE],
  BOSS_INTRO: [PLAYING, SUMMARY, TITLE],
  FINALE: [SUMMARY, PLAYING, TITLE],
  SUMMARY: [PLAYING, TITLE],
};
/** What each state shows. Overlays, HUD and thumb controls read only this table, so they can't disagree. */
export const VIEW: Record<GameState, StateView> = {
  TITLE: { screen: 'title', hud: false, controls: false },
  PLAYING: { screen: null, hud: true, controls: true },
  BOSS_INTRO: { screen: null, hud: true, controls: true },
  FINALE: { screen: null, hud: false, controls: false },
  SUMMARY: { screen: 'summary', hud: false, controls: false },
  PAUSED: { screen: 'pause', hud: true, controls: false },
  PHOTO_MODE: { screen: null, hud: false, controls: false },
};

export class StateMachine {
  private readonly onChange: (now: GameState, was: GameState) => void;
  phase: RunPhase;
  private readonly covers: Overlay[];

  constructor(onChange: (now: GameState, was: GameState) => void) {
    this.onChange = onChange;
    this.phase = TITLE;
    this.covers = []; // PAUSED and PHOTO_MODE, most recent last
  }
  /** What the player sees right now. */
  get now(): GameState {
    return this.covers.at(-1) ?? this.phase;
  }
  /** A run is underway, whether or not something is laid over it. */
  get flying() {
    return this.phase === PLAYING || this.phase === BOSS_INTRO;
  }
  /** The player has the controls. */
  get inControl() {
    return this.flying && !this.covers.length;
  }
  is(state: GameState) {
    return this.now === state;
  }
  /** Moves the run on. An open overlay stays open: photo mode in slow motion can outlive the run it is filming. */
  to(phase: RunPhase) {
    if (!NEXT[this.phase].includes(phase)) return false;
    const was = this.now;
    this.phase = phase;
    this.onChange(this.now, was);
    return true;
  }
  /** Leaves every overlay and moves on: restart and back to title. */
  leave(phase: RunPhase) {
    this.covers.length = 0;
    return this.to(phase);
  }
  cover(state: Overlay) {
    if ((state !== PAUSED && state !== PHOTO_MODE) || this.covers.includes(state)) return false;
    if (state === PAUSED && !this.inControl) return false;
    const was = this.now;
    this.covers.push(state);
    this.onChange(this.now, was);
    return true;
  }
  uncover(state: Overlay) {
    if (this.now !== state || !this.covers.length) return false;
    this.covers.pop();
    this.onChange(this.now, state);
    return true;
  }
}
