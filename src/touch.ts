/* AETHER DRIFT / touch.ts
   Thumb controls for phones and tablets, plus drag and pinch for the photo camera.
   Everything runs on Pointer Events, so the same code can be tried with a mouse on desktop. */
import { Vector2 } from 'three';
import { INPUT_BUFFER, TOUCH, clamp, len } from './config';
import { VIEW } from './state';
import type { FlightInput, TouchElements, TouchInputState } from './types';
import type { GameManager } from './main';

/** True on phones and tablets. Laptops that merely have a touchscreen keep desktop quality and controls. */
export const TOUCH_DEVICE = 'ontouchstart' in window && matchMedia('(pointer: coarse)').matches;

const MODE = 'aether-drift-touch',
  AUTO = 'aether-drift-autofire';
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

export class TouchController {
  game: GameManager;
  el: TouchElements;
  on: boolean;
  auto: boolean;
  readonly state: TouchInputState = { pointer: null, origin: new Vector2(), tilt: new Vector2(), boost: false, fire: false };
  private readonly fingers = new Map<number, Vector2>();
  pressed: number;
  shown: boolean | null;
  now = false;

  constructor(game: GameManager, el: TouchElements) {
    this.game = game;
    this.el = el;
    this.on = false;
    this.auto = read(AUTO) !== '0';
    this.pressed = 0;
    this.shown = null;
    this.bindStick();
    this.bindLook(el.look);
    this.bindLook(el.fire);
    this.bindButtons();
    this.bindPhoto(game.canvas);
    this.setAuto(this.auto);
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
  setAuto(on: boolean) {
    this.auto = on;
    this.el.auto.setAttribute('aria-pressed', String(on));
    write(AUTO, on ? '1' : '0');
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
    this.state.boost = this.state.fire = false;
    this.el.stick.classList.remove('on');
    for (const b of [this.el.boost, this.el.fire, this.el.bomb]) b.classList.remove('down');
  }

  /** Folds the thumbs into this frame's input. The keyboard still works and wins where both are used. */
  merge(inp: FlightInput) {
    if (!this.on) return;
    const s = this.state,
      x = shape(s.tilt.x),
      y = shape(s.tilt.y);
    if (!inp.steer) {
      inp.steer = -x;
      inp.analog = true;
    }
    if (!inp.throttle) inp.throttle = -y;
    inp.boost ||= s.boost;
    inp.fire ||= s.fire || (this.auto && !!this.game.lock);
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

  /* ---------- right thumb: dragging turns the view, on the open glass or from the fire button ---------- */
  bindLook(zone: HTMLElement) {
    let id: number | null = null,
      x = 0,
      y = 0;
    this.game.listenTo(zone, 'pointerdown', e => {
      e.preventDefault();
      if (id !== null) return;
      id = e.pointerId;
      x = e.clientX;
      y = e.clientY;
      zone.setPointerCapture(id);
    });
    this.game.listenTo(zone, 'pointermove', e => {
      if (e.pointerId !== id) return;
      const k = TOUCH.look * this.game.lookSpeed;
      this.game.rig.gaze((e.clientX - x) * k, (y - e.clientY) * k * this.game.lookUp);
      x = e.clientX;
      y = e.clientY;
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      this.game.listenTo(zone, type, e => {
        if (e.pointerId === id) id = null;
      });
  }

  /* ---------- right thumb: buttons ---------- */
  bindButtons() {
    const { boost, fire, bomb, auto, toggle, layer } = this.el,
      hold = (b: HTMLElement, down: () => void, up: (lifted: boolean) => void) => {
        let id: number | null = null;
        this.game.listenTo(b, 'pointerdown', e => {
          e.preventDefault();
          if (id !== null) return;
          id = e.pointerId;
          b.setPointerCapture(id);
          b.classList.add('down');
          down();
        });
        const end = (e: PointerEvent) => {
          if (e.pointerId !== id) return;
          id = null;
          b.classList.remove('down');
          up(e.type === 'pointerup');
        };
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) this.game.listenTo(b, type, end);
      };
    hold(
      boost,
      () => {
        this.state.boost = true;
        this.pressed = performance.now();
        this.game.rollBuffer = INPUT_BUFFER.roll; // same buffered parry as the Space key
      },
      lifted => {
        this.state.boost = false;
        if (lifted && performance.now() - this.pressed < TOUCH.tap * 1000) this.game.freeRoll();
      },
    );
    hold(
      fire,
      () => (this.state.fire = true),
      () => (this.state.fire = false),
    );
    hold(
      bomb,
      () => (this.game.bombBuffer = INPUT_BUFFER.bomb),
      () => {},
    );
    this.game.listenTo(auto, 'pointerdown', e => {
      e.preventDefault();
      this.setAuto(!this.auto);
    });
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
