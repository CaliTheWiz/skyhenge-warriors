/* SKYHENGE WARRIORS / touch.ts
   Thumb controls for phones and tablets, plus drag and pinch for the photo camera. The left thumb points the nose and the
   ship flies itself forward, which leaves the right thumb free for the weapons and the boost.
   Everything runs on Pointer Events, so the same code can be tried with a mouse on desktop. */
import { Vector2, type Vector3 } from 'three';
import { INPUT_BUFFER, TOUCH, clamp, damp, len, wrapAngle } from './config';
import { VIEW } from './state';
import type { FlightInput, TouchElements, TouchInputState } from './types';
import type { GameManager } from './main';

/** True on phones and tablets. Laptops that merely have a touchscreen keep desktop quality and controls. */
export const TOUCH_DEVICE = 'ontouchstart' in window && matchMedia('(pointer: coarse)').matches;

const MODE = 'skyhenge-touch';
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
};
/** Dead zone plus a soft curve, so small thumb movements make small corrections. */
const shape = (v: number) => {
  const a = Math.abs(v);
  return a < TOUCH.dead ? 0 : Math.sign(v) * clamp((a - TOUCH.dead) / (1 - TOUCH.dead), 0, 1) ** TOUCH.curve;
};

type Held = 'fire' | 'boost' | 'stop';
const HELD: readonly Held[] = ['fire', 'boost', 'stop'];

export class TouchController {
  game: GameManager;
  el: TouchElements;
  on: boolean;
  readonly state: TouchInputState = {
    pointer: null,
    origin: new Vector2(),
    tilt: new Vector2(),
    away: false,
    parked: false,
    brake: false,
    boost: false,
    fire: false,
  };
  /** The stick after a little smoothing, so the nose swings rather than snaps. */
  private readonly swing = new Vector2();
  private idle = 0;
  /** Fingers on FIRE, BOOST and STOP. One that slides from any of them onto another holds both. */
  private readonly holds = new Map<number, { own: Held; over: Held | null }>();
  private readonly fingers = new Map<number, Vector2>();
  pressed: number;
  shown: boolean | null;
  now = false;

  constructor(game: GameManager, el: TouchElements) {
    this.game = game;
    this.el = el;
    this.on = false;
    this.pressed = 0;
    this.shown = null;
    this.bindStick();
    this.bindButtons();
    this.bindPhoto(game.canvas);
    const saved = read(MODE);
    this.setMode(saved === null ? TOUCH_DEVICE : saved === '1', false);
    // a finger on the glass turns the controls on for hybrid laptops, unless they were switched off by hand
    this.game.listenTo(window, 'pointerdown', e => {
      if (e.pointerType === 'touch' && !this.on && read(MODE) !== '0') this.setMode(true, false);
    });
    for (const type of ['gesturestart', 'gesturechange'])
      this.game.listenTo(document, type, e => e.preventDefault(), { passive: false }); // iOS pinch-zoom
  }

  /* ---------- mode ---------- */
  setMode(on: boolean, remember = true) {
    this.on = on;
    document.body.classList.toggle('touch', on);
    this.el.toggle.setAttribute('aria-pressed', String(on));
    if (remember) write(MODE, on ? '1' : '0');
    if (!on) this.release();
    this.sync();
    this.game.touchModeChanged();
  }
  /** Shows the controls only while you are flying. Called every frame; does nothing unless something changed. */
  sync() {
    const g = this.game,
      show = this.on && VIEW[g.state].controls;
    if (show !== this.shown) {
      this.shown = show;
      this.el.layer.classList.toggle('on', show);
      if (!show) this.release();
    }
    if (!show) return;
    const o = g.drones.threat,
      now = !!o && o.life > 0 && !o.back && o.tti < g.skiff.st.rollWindow;
    if (now !== this.now) {
      this.now = now;
      this.el.boost.classList.toggle('now', now); // the button lights up while a roll would parry
    }
  }
  release() {
    this.state.pointer = null;
    this.state.tilt.set(0, 0);
    this.state.away = this.state.boost = this.state.fire = this.state.brake = false;
    this.park(false);
    this.swing.set(0, 0);
    this.holds.clear();
    this.el.stick.classList.remove('on');
    for (const b of [this.el.boost, this.el.fire, this.el.stop, this.el.bomb]) b.classList.remove('down');
  }

  /** Folds the thumbs into this frame's input and swings the view, which the nose follows. The view never rolls. The
      keyboard still works and wins where both are used. */
  merge(inp: FlightInput, dt: number) {
    if (!this.on) return;
    const g = this.game,
      rig = g.rig,
      s = this.state,
      w = this.swing;
    w.set(damp(w.x, shape(s.tilt.x), 16, dt), damp(w.y, shape(s.tilt.y), 16, dt));
    const k = g.lookSpeed * (g.lock ? TOUCH.hold : 1) * dt;
    rig.gaze(w.x * TOUCH.turn * k, -w.y * TOUCH.rise * k * g.lookUp);
    if (g.lock && s.fire) this.track(g.lock.pos, TOUCH.assist * Math.max(0, 1 - 1.4 * len(w.x, w.y)) * dt, 1 - Math.exp(-8 * dt));
    rig.pitch = clamp(rig.pitch, -TOUCH.steep, TOUCH.steep);
    inp.turn = -shape(s.tilt.x);
    if (!inp.steer) inp.analog = true;
    const still = !s.boost && (s.parked || s.brake);
    if (!inp.throttle) {
      if (still) inp.throttle = g.skiff.vel.dot(rig.sight()) > TOUCH.still ? -1 : 0;
      else if (s.away) inp.throttle = s.fire && !s.boost ? TOUCH.steady : 1;
    }
    inp.boost ||= s.boost;
    inp.fire ||= s.fire;
    // hands off and nothing to shoot at: settle level
    this.idle = s.pointer === null && s.away && !still && !s.fire && !g.lock ? this.idle + dt : 0;
    if (this.idle > TOUCH.wait) rig.pitch = damp(rig.pitch, 0, TOUCH.level, dt);
  }

  /** Drifts the crosshair a `share` of the way to a point, by at most `most` radians. */
  private track(at: Vector3, most: number, share: number) {
    const rig = this.game.rig,
      dx = at.x - rig.eye.x,
      dy = at.y - rig.eye.y,
      dz = at.z - rig.eye.z;
    rig.yaw = wrapAngle(rig.yaw + clamp(wrapAngle(Math.atan2(-dx, -dz) - rig.yaw) * share, -most, most));
    rig.pitch += clamp((Math.atan2(dy, len(dx, dz)) - rig.pitch) * share, -most, most);
  }

  /* ---------- left thumb ---------- */
  bindStick() {
    const { zone, stick } = this.el,
      nub = stick.querySelector('i'),
      s = this.state,
      place = () => {
        stick.style.transform = `translate(${s.origin.x}px,${s.origin.y}px)`;
        if (nub) nub.style.transform = `translate(${s.tilt.x * TOUCH.radius}px,${s.tilt.y * TOUCH.radius}px)`;
      };
    this.game.listenTo(zone, 'pointerdown', e => {
      e.preventDefault();
      if (s.pointer !== null) return;
      s.pointer = e.pointerId;
      s.away = true;
      s.origin.set(e.clientX, e.clientY);
      s.tilt.set(0, 0);
      zone.setPointerCapture(e.pointerId);
      stick.classList.add('on', 'used');
      place();
    });
    this.game.listenTo(zone, 'pointermove', e => {
      if (e.pointerId !== s.pointer) return;
      let dx = e.clientX - s.origin.x,
        dy = e.clientY - s.origin.y;
      const d = len(dx, dy),
        over = d - TOUCH.radius;
      if (over > 0) {
        // the ring trails a thumb that slides too far, so reversing always answers at once
        s.origin.x += (dx / d) * over;
        s.origin.y += (dy / d) * over;
        dx = e.clientX - s.origin.x;
        dy = e.clientY - s.origin.y;
      }
      s.tilt.x = clamp(dx / TOUCH.radius, -1, 1);
      s.tilt.y = clamp(dy / TOUCH.radius, -1, 1);
      place();
    });
    const up = (e: PointerEvent) => {
      if (e.pointerId !== s.pointer) return;
      s.pointer = null;
      s.tilt.set(0, 0);
      stick.classList.remove('on');
    };
    this.game.listenTo(zone, 'pointerup', up);
    this.game.listenTo(zone, 'pointercancel', up);
    this.game.listenTo(zone, 'lostpointercapture', up);
  }

  /* ---------- right thumb: buttons ---------- */
  /** Works out what is held from every finger on the three hold buttons. */
  private grip() {
    const s = this.state,
      on = { fire: false, boost: false, stop: false };
    for (const h of this.holds.values()) {
      on[h.own] = true;
      if (h.over) on[h.over] = true;
    }
    s.fire = on.fire;
    s.boost = on.boost;
    s.brake = on.stop;
    if (s.boost) {
      s.away = true;
      if (s.parked) this.park(false);
    }
    for (const k of HELD) this.el[k].classList.toggle('down', on[k]);
  }
  private park(on: boolean) {
    this.state.parked = on;
    this.el.stop.textContent = on ? 'GO' : 'STOP';
    this.el.stop.classList.toggle('parked', on);
  }
  private bindHold(own: Held, down: () => void, up: (lifted: boolean, slid: boolean) => void) {
    const b = this.el[own];
    this.game.listenTo(b, 'pointerdown', e => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      this.holds.set(e.pointerId, { own, over: null });
      this.grip();
      down();
    });
    this.game.listenTo(b, 'pointermove', e => {
      const h = this.holds.get(e.pointerId);
      if (!h) return;
      let over: Held | null = null;
      for (const k of HELD) {
        const o = this.el[k].getBoundingClientRect();
        if (k !== own && len(e.clientX - o.x - o.width / 2, e.clientY - o.y - o.height / 2) < o.width / 2 + 4) over = k;
      }
      if (over === h.over) return;
      h.over = over;
      this.grip();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.game.listenTo(b, type, e => {
        const h = this.holds.get(e.pointerId);
        if (!h) return;
        this.holds.delete(e.pointerId);
        this.grip();
        up(type === 'pointerup', h.over !== null);
      });
  }
  bindButtons() {
    const { bomb, toggle, layer } = this.el;
    this.bindHold(
      'boost',
      () => {
        this.pressed = performance.now();
        this.game.rollBuffer = INPUT_BUFFER.roll; // same buffered parry as the Space key
      },
      lifted => {
        if (lifted && performance.now() - this.pressed < TOUCH.tap * 1000) this.game.freeRoll();
      },
    );
    this.bindHold(
      'fire',
      () => {},
      () => {},
    );
    // a tap stops the ship until the next tap; holding it only brakes for as long as it is held
    let was = false,
      since = 0;
    this.bindHold(
      'stop',
      () => {
        was = this.state.parked;
        since = performance.now();
      },
      (lifted, slid) => {
        this.state.away = true;
        this.park(lifted && !slid && !was && performance.now() - since < TOUCH.tap * 1000);
      },
    );
    this.game.listenTo(bomb, 'pointerdown', e => {
      e.preventDefault();
      bomb.classList.add('down');
      this.game.bombBuffer = INPUT_BUFFER.bomb;
    });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const)
      this.game.listenTo(bomb, type, () => bomb.classList.remove('down'));
    this.game.listenTo(toggle, 'click', () => {
      this.setMode(!this.on);
      toggle.blur();
    });
    this.game.listenTo(layer, 'contextmenu', e => e.preventDefault()); // long-press menu
    this.game.listenTo(layer, 'pointerdown', e => e.preventDefault()); // stops ghost mouse clicks from firing the cannon
  }

  /* ---------- photo mode: one finger orbits, two pinch to zoom and drag to pan ---------- */
  bindPhoto(canvas: HTMLCanvasElement) {
    const fingers = this.fingers;
    this.game.listenTo(canvas, 'pointerdown', e => {
      if (e.pointerType !== 'touch' || !this.game.photo) return;
      e.preventDefault();
      canvas.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, new Vector2(e.clientX, e.clientY));
    });
    this.game.listenTo(canvas, 'pointermove', e => {
      const f = fingers.get(e.pointerId),
        rig = this.game.rig;
      if (!f || !rig.free) return;
      const dx = e.clientX - f.x,
        dy = e.clientY - f.y;
      if (fingers.size === 1) {
        rig.free.drag = 'orbit';
        rig.turn(dx, dy);
      } else {
        let other = f;
        for (const [id, at] of fingers) if (id !== e.pointerId) other = at;
        const was = len(f.x - other.x, f.y - other.y),
          is = len(e.clientX - other.x, e.clientY - other.y);
        rig.zoom((was - is) * 6);
        rig.free.drag = 'pan';
        rig.turn(dx * 0.5, dy * 0.5);
      }
      f.x = e.clientX;
      f.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      if (fingers.delete(e.pointerId) && this.game.rig.free) this.game.rig.free.drag = null;
    };
    this.game.listenTo(canvas, 'pointerup', end);
    this.game.listenTo(canvas, 'pointercancel', end);
  }
}
