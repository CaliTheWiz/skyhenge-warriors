/* AETHER DRIFT / leaderboard.ts
   Top pilots, kept in this device's own storage. Nothing is sent anywhere.
   Leaderboard holds the scores. BoardPanel draws them. */
import { BOARD, CHASSIS_CONFIGS, DEV_TARGETS, fmtTime } from './config';
import type { StoredRun, LeaderboardEntry, RunResult, PanelElements, SubmitResult } from './types';

const STORE = 'aether-drift-board',
  CALLSIGN = 'aether-drift-callsign';

/* ---------- storage that never throws (private windows can block it) ---------- */
const load = (key: string, fallback: unknown): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
};
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false; // storage blocked or full: scores last until the page closes
  }
};

/** Shown whenever a callsign doesn't fit. */
const CALLSIGN_RULE = 'Use 3 to 12 letters or numbers.';
const ARCADE = ['PILOT', 'DRIFTER', 'SKIFF', 'COMET', 'RAVEN', 'ZEPHYR', 'NOVA', 'EMBER'];
/** Callsigns are 3 to 12 characters, A-Z and 0-9 only. */
export const isCallsign = (text: string) => /^[A-Z0-9]{3,12}$/.test(text);
export const cleanName = (text: unknown) =>
  String(text ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, BOARD.nameMax);
/** A made-up arcade tag, so nobody feels asked for a real name. */
const arcadeTag = () => ARCADE[Math.floor(Math.random() * ARCADE.length)] + String(Math.floor(Math.random() * 900) + 100);
/** The callsign used last time, or a fresh arcade tag. */
export const suggestCallsign = () => {
  const last = cleanName(load(CALLSIGN, ''));
  return isCallsign(last) ? last : arcadeTag();
};

/** One id per run, so the same run can never be saved twice. */
export const runId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

/** Turns a stored row into a safe one: saved data can be old, edited or damaged. */
const tidy = (row: Partial<StoredRun>, target = false): LeaderboardEntry => ({
  id: String(row.id),
  name: cleanName(row.name) || 'PILOT',
  score: Math.max(0, Math.round(Number(row.score) || 0)),
  time: typeof row.time_seconds === 'number' && Number.isFinite(row.time_seconds) ? row.time_seconds : null,
  ship: row.chassis && row.chassis in CHASSIS_CONFIGS ? row.chassis : 'interceptor',
  at: Date.parse(row.created_at ?? '') || 0,
  target,
});
const byRank = (a: LeaderboardEntry, b: LeaderboardEntry) =>
  b.score - a.score || (a.time ?? 1e9) - (b.time ?? 1e9) || a.at - b.at;

export class LeaderboardService {
  saved: StoredRun[];
  listeners: (() => void)[];
  fresh: string | null;
  all!: LeaderboardEntry[];
  rows!: LeaderboardEntry[];

  constructor() {
    const stored = load(STORE, []);
    this.saved = Array.isArray(stored) ? stored.filter((r): r is StoredRun => typeof r === 'object' && r !== null) : [];
    this.listeners = [];
    this.fresh = null;
    this.rank();
  }
  onChange(fn: () => void) {
    this.listeners.push(fn);
  }
  /** Merges your runs with the developer targets, best first. */
  rank() {
    this.all = [...DEV_TARGETS.map((r, i) => tidy({ ...r, id: 'target-' + i }, true)), ...this.saved.map(r => tidy(r))].sort(
      byRank,
    );
    this.rows = this.all.slice(0, BOARD.size);
  }
  /** Saves a run once. Returns { ok, rank, kept } or { ok: false, message }. */
  submit(run: RunResult, name: string): SubmitResult {
    const callsign = cleanName(name);
    if (!isCallsign(callsign)) return { ok: false, message: CALLSIGN_RULE };
    if (this.saved.some(r => r.id === run.id)) return { ok: false, message: 'This run is already on the board.' };
    const row: StoredRun = {
      id: run.id,
      name: callsign,
      score: Math.round(run.score),
      time_seconds: run.time === null ? null : +run.time.toFixed(2),
      chassis: run.chassis,
      created_at: new Date().toISOString(),
    };
    this.saved = [...this.saved, row].sort((a, b) => b.score - a.score);
    this.rank();
    const rank = this.all.findIndex(r => r.id === row.id) + 1;
    this.saved = this.saved.slice(0, BOARD.keep);
    const kept = save(STORE, this.saved);
    save(CALLSIGN, callsign);
    this.fresh = row.id;
    for (const fn of this.listeners) fn();
    this.fresh = null;
    return { ok: true, rank, kept };
  }
}

/** Draws the board. Rows slide to their new rank and a new score glows. */
export class BoardPanel {
  private readonly board: LeaderboardService;
  private readonly list: HTMLElement;
  private readonly note: HTMLElement;
  mine: string | null;

  constructor(board: LeaderboardService, { list, note }: PanelElements) {
    this.board = board;
    this.list = list;
    this.note = note;
    this.mine = null;
    board.onChange(() => this.draw());
    this.draw();
  }
  draw() {
    const b = this.board,
      rows = () => this.list.querySelectorAll<HTMLElement>(':scope > li'),
      before = new Map(Array.from(rows(), e => [e.dataset.id, e.offsetTop]));
    this.note.hidden = !b.rows.some(r => r.target);
    this.list.replaceChildren(...b.rows.map((r, i) => this.row(r, i)));
    if (!before.size || this.list.offsetParent === null) return;
    for (const e of rows()) {
      const was = before.get(e.dataset.id);
      if (was !== undefined && was !== e.offsetTop)
        e.animate([{ transform: `translateY(${was - e.offsetTop}px)` }, { transform: 'none' }], {
          duration: 420,
          easing: 'cubic-bezier(.2,.8,.3,1)',
        });
    }
  }
  row(r: LeaderboardEntry, i: number) {
    const li = document.createElement('li'),
      cell = (tag: keyof HTMLElementTagNameMap, cls: string, text: string) => {
        const e = document.createElement(tag);
        e.className = cls;
        e.textContent = text;
        li.append(e);
        return e;
      };
    li.dataset.id = r.id;
    li.className = [r.id === this.board.fresh ? 'new' : '', r.id === this.mine ? 'mine' : '', r.target ? 'target' : '']
      .join(' ')
      .trim();
    cell('span', 'rank', '#' + (i + 1));
    cell('span', 'name', r.name);
    const ship = CHASSIS_CONFIGS[r.ship].name,
      badge = cell('span', 'badge ' + r.ship, ship.slice(0, 3)),
      rest = document.createElement('i');
    badge.title = ship;
    rest.textContent = ship.slice(3);
    badge.append(rest);
    cell('b', 'pts', r.score.toLocaleString('en-US'));
    cell('span', 'time', r.time === null ? '–' : fmtTime(r.time)).title = r.time === null ? 'Did not finish' : 'Completion time';
    return li;
  }
}
