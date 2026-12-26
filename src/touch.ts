/* SKYHENGE WARRIORS / touch.ts
   Thumb controls for phones and tablets, plus drag and pinch for the photo camera. The left stick moves the ship. The right
   thumb aims with a second stick, which starts wherever it lands: on FIRE, on BOOST or in the space around them. */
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
/** Stick travel to answer: nothing in the dead middle, then a curve that keeps small movements gentle. */
const shape = (v: number, curve = TOUCH.curve) => {
  const a = Math.abs(v);
  return a < TOUCH.dead ? 0 : Math.sign(v) * clamp((a - TOUCH.dead) / (1 - TOUCH.dead), 0, 1) ** curve;
};

/** A floating stick: it appears under the thumb, and its ring trails a thumb that slides too far, so reversing always
    answers at once. */
export class ThumbStick {
  /** Finger that owns the stick, or null while no thumb is down. */
  pointer: number | null = null;
  /** Deflection, -1 to 1 on both axes. */
  readonly tilt = new Vector2();
  private readonly origin = new Vector2();
  private readonly nub: HTMLElement | null;
  constructor(private readonly el: HTMLElement) {
    this.nub = el.querySelector('i');
  }
  down(e: PointerEvent) {
    if (this.pointer !== null) return;
    this.pointer = e.pointerId;
    this.origin.set(e.clientX, e.clientY);
    this.tilt.set(0, 0);
    this.el.classList.add('on', 'used');
    this.place();
  }
  move(e: PointerEvent) {
    if (e.pointerId !== this.pointer) return;
    const o = this.origin,
      over = len(e.clientX - o.x, e.clientY - o.y) - TOUCH.radius;
    if (over > 0) {
      const k = over / (over + TOUCH.radius);
      o.x += (e.clientX - o.x) * k;
      o.y += (e.clientY - o.y) * k;
    }
    this.tilt.set(clamp((e.clientX - o.x) / TOUCH.radius, -1, 1), clamp((e.clientY - o.y) / TOUCH.radius, -1, 1));
    this.place();
  }
  up(e: PointerEvent) {
    if (e.pointerId === this.pointer) this.release();
  }
  release() {
    this.pointer = null;
    this.tilt.set(0, 0);
    this.el.classList.remove('on');
  }
  private place() {
    this.el.style.transform = `translate(${this.origin.x}px,${this.origin.y}px)`;
    if (this.nub) this.nub.style.transform = `translate(${this.tilt.x * TOUCH.radius}px,${this.tilt.y * TOUCH.radius}px)`;
  }
}

export class TouchController {
  game: GameManager;
  el: TouchElements;
  on: boolean;
  readonly state: TouchInputState = { boost: false, fire: false };
  /** Left thumb: movement. */
  readonly fly: ThumbStick;
  /** Right thumb: aim. Starts on FIRE, on BOOST or in the space around them. */
  readonly aim: ThumbStick;
  /** The aiming stick after a little smoothing, so the view swings rather than snaps. */
  private readonly swing = new Vector2();
  private readonly fingers = new Map<number, Vector2>();
  pressed: number;
  shown: boolean | null;
  now = false;

  constructor(game: GameManager, el: TouchElements) {
    this.game = game;
    this.el = el;
    this.fly = new ThumbStick(el.stick);
    this.aim = new ThumbStick(el.aim);
    this.on = false;
    this.pressed = 0;
    this.shown = null;
    this.bindStick(el.zone, this.fly);
    this.bindStick(el.aimZone, this.aim);
    this.bindPat(el.aimZone);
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
    this.state.boost = this.state.fire = false;
    this.fly.release();
    this.aim.release();
    this.swing.set(0, 0);
    for (const b of [this.el.boost, this.el.fire, this.el.bomb]) b.classList.remove('down');
  }

  /** Folds the thumbs into this frame's input and swings the view. The keyboard still works and wins where both are used. */
  merge(inp: FlightInput, dt: number) {
    if (!this.on) return;
    const g = this.game,
      s = this.state,
      f = this.fly.tilt,
      a = this.aim.tilt,
      w = this.swing;
    if (!inp.steer) {
      inp.steer = -shape(f.x);
      inp.analog = true;
    }
    if (!inp.throttle) inp.throttle = -shape(f.y);
    inp.boost ||= s.boost;
    inp.fire ||= s.fire;
    w.set(damp(w.x, shape(a.x, TOUCH.aimCurve), 18, dt), damp(w.y, shape(a.y, TOUCH.aimCurve), 18, dt));
    const k = g.lookSpeed * (g.lock ? TOUCH.hold : 1) * dt;
    g.rig.gaze(w.x * TOUCH.turn * k, -w.y * TOUCH.rise * k * g.lookUp);
    if (g.lock && s.fire) this.track(g.lock.pos, TOUCH.assist * Math.max(0, 1 - 1.4 * len(w.x, w.y)) * dt, 1 - Math.exp(-8 * dt));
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

  /* ---------- sticks and buttons ---------- */
  /** Lets a finger that lands on `on` drive a stick for as long as it is down. */
  bindStick(on: HTMLElement, stick: ThumbStick) {
    this.game.listenTo(on, 'pointerdown', e => {
      e.preventDefault();
      on.setPointerCapture(e.pointerId);
      stick.down(e);
    });
    this.game.listenTo(on, 'pointermove', e => stick.move(e));
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.game.listenTo(on, type, e => stick.up(e));
  }
  /** Two quick taps on the empty space to the right turn the view to the next target. Only touches that begin on that empty
      space count, so the buttons keep their own taps, and a touch that slides or lingers is aiming, not tapping. */
  private bindPat(on: HTMLElement) {
    let finger: number | null = null,
      began = 0,
      far = 0,
      last = -Infinity; // when the first tap of a pair lifted
    const at = new Vector2(),
      first = new Vector2();
    this.game.listenTo(on, 'pointerdown', e => {
      if (finger !== null) return;
      finger = e.pointerId;
      began = e.timeStamp;
      far = 0;
      at.set(e.clientX, e.clientY);
    });
    this.game.listenTo(on, 'pointermove', e => {
      if (e.pointerId === finger) far = Math.max(far, len(e.clientX - at.x, e.clientY - at.y));
    });
    for (const type of ['pointerup', 'pointercancel'] as const)
      this.game.listenTo(on, type, e => {
        if (e.pointerId !== finger) return;
        finger = null;
        if (type !== 'pointerup' || e.timeStamp - began > TOUCH.pat * 1000 || far > TOUCH.patMove) {
          last = -Infinity;
        } else if (began - last < TOUCH.patGap * 1000 && at.distanceTo(first) < TOUCH.patNear) {
          last = -Infinity;
          this.game.faceNext();
        } else {
          last = e.timeStamp;
          first.copy(at);
        }
      });
  }
  /** FIRE and BOOST: held down they do their job, and sliding the same thumb aims. */
  private bindHold(which: 'fire' | 'boost', down?: () => void, up?: () => void) {
    const b = this.el[which],
      fingers = new Set<number>(),
      set = () => {
        this.state[which] = fingers.size > 0;
        b.classList.toggle('down', fingers.size > 0);
      };
    this.bindStick(b, this.aim);
    this.game.listenTo(b, 'pointerdown', e => {
      fingers.add(e.pointerId);
      set();
      down?.();
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.game.listenTo(b, type, e => {
        if (!fingers.delete(e.pointerId)) return;
        set();
        if (type === 'pointerup') up?.();
      });
  }
  bindButtons() {
    const { bomb, toggle, layer } = this.el;
    this.bindHold('fire');
    this.bindHold(
      'boost',
      () => {
        this.pressed = performance.now();
        this.game.rollBuffer = INPUT_BUFFER.roll; // same buffered parry as the Space key
      },
      () => {
        if (performance.now() - this.pressed < TOUCH.tap * 1000) this.game.freeRoll();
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
