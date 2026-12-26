/* SKYHENGE WARRIORS / audio.ts
   Every sound is synthesised here. Signal flow:

     engine, wind, foley, one-shots ─┬─► master ─► slow-motion filter ─► compressor ─► speakers
     music (own ducking bus) ────────┤                                      ▲
                                     └─► echo send ─► canyon convolver ─────┘  (parallel, never dries out the direct sound) */
import { CFG, clamp, rand, smooth, len } from './config';
import type { ChassisConfig, ToneOptions } from './types';

type BombKind = ChassisConfig['bomb'];

/* =====================================================================
   3. AUDIO ENGINE (everything synthesised, no samples)
   ===================================================================== */
const BASS_FULL = [1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 1],
  BASS_HALF = [1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0],
  ARP = [0, 1, 2, 3, 2, 1, 3, 2]; // chord note per step
const CHORDS = [
  [146.8, 220, 277.2, 329.6],
  [123.5, 185, 293.7, 370],
  [98, 196, 246.9, 370],
  [110, 220, 277.2, 329.6],
];
const ROOTS = [73.42, 61.74, 48.99, 55];
// D minor turn for the eclipse
const DREAD = [
  [146.8, 220, 293.7, 349.2],
  [116.5, 174.6, 293.7, 349.2],
  [98, 196, 233.1, 293.7],
  [110, 220, 277.2, 329.6],
];
const DREAD_ROOTS = [73.42, 58.27, 48.99, 55];
const ENGINE: readonly (readonly [OscillatorType, number, number])[] = [
  // wave, pitch ratio, level
  ['sawtooth', 1, 0.34],
  ['sawtooth', 1.507, 0.2],
  ['sine', 0.5, 0.8],
  ['triangle', 3.01, 0],
];
/** A panner where the browser has one, otherwise a plain pass-through. */
type Panner = StereoPannerNode | GainNode;
export class AudioEngine {
  ctx: AudioContext | null;
  muted: boolean;
  step: number;
  nextStep: number;
  heat: number;
  dread: boolean;
  voices: Map<AudioScheduledSourceNode, AudioParam>;
  ear: { x: number; z: number; yaw: number };
  master!: GainNode;
  muffle!: BiquadFilterNode;
  noise!: AudioBuffer;
  wet!: GainNode;
  engLP!: BiquadFilterNode;
  engG!: GainNode;
  engO!: [OscillatorNode, number][];
  engHarm!: AudioParam;
  windF!: BiquadFilterNode;
  windG!: GainNode;
  whine!: OscillatorNode;
  whineG!: GainNode;
  scrapeG!: GainNode;
  scrapeP!: Panner;
  scrapeF!: [BiquadFilterNode, number][];
  fallsG!: GainNode;
  fallsP!: Panner;
  music!: GainNode;
  duck!: GainNode;
  padLP!: BiquadFilterNode;
  padG!: GainNode;
  pad!: [OscillatorNode, number][];
  bassLP!: BiquadFilterNode;
  bassV!: GainNode;
  bassO!: OscillatorNode[];
  arpLP!: BiquadFilterNode;
  arpG!: GainNode;
  arp!: { a: OscillatorNode; b: OscillatorNode; v: GainNode }[];
  kickO!: OscillatorNode;
  kickV!: GainNode;
  hatV!: GainNode;
  snareV!: GainNode;

  constructor() {
    this.ctx = null;
    this.muted = false;
    this.step = 0;
    this.nextStep = 0;
    this.heat = 0;
    this.dread = false;
    this.voices = new Map(); // one-shot source -> its volume
    this.ear = { x: 0, z: 0, yaw: 0 };
  }
  unlock() {
    if (this.ctx) {
      if (this.ctx.state !== 'running') this.ctx.resume(); // also covers iOS 'interrupted' after a call or an app switch
      return;
    }
    const AC = window.AudioContext;
    if (!AC) return;
    const c = (this.ctx = new AC());
    this.master = this.gain(this.muted ? 0 : 0.8);
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 14;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.16; // master bus glue, stops stacked explosions from clipping
    const trim = this.gain(0.92);
    this.muffle = c.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    this.master.connect(this.muffle).connect(comp).connect(trim).connect(c.destination);
    const len = c.sampleRate * 2,
      nb = (this.noise = c.createBuffer(1, len, c.sampleRate)),
      nd = nb.getChannelData(0);
    for (let i = 0; i < len; i++) nd[i] = Math.random() * 2 - 1;
    const verb = c.createConvolver(),
      pre = c.createDelay(0.2),
      hp = c.createBiquadFilter(),
      back = this.gain(0.85);
    verb.buffer = this.canyon(3.4);
    pre.delayTime.value = 0.024;
    hp.type = 'highpass';
    hp.frequency.value = 180; // keep the low end out of the echo so it stays clear
    this.wet = this.gain(0.5);
    this.wet.connect(pre).connect(hp).connect(verb).connect(back).connect(this.muffle);

    // engine: two saws + sub through a low-pass, plus band-passed wind and a drift whine
    this.engLP = c.createBiquadFilter();
    this.engLP.type = 'lowpass';
    this.engLP.frequency.value = 260;
    this.engLP.Q.value = 3;
    this.engG = this.gain(0);
    this.engLP.connect(this.engG).connect(this.master);
    this.engO = ENGINE.map(([t, r, g], i): [OscillatorNode, number] => {
      const o = c.createOscillator(),
        a = this.gain(g);
      if (i === 3) this.engHarm = a.gain;
      o.type = t;
      o.frequency.value = 52 * r;
      o.connect(a).connect(this.engLP);
      o.start();
      return [o, r];
    });
    const wind = c.createBufferSource();
    wind.buffer = nb;
    wind.loop = true;
    this.windF = c.createBiquadFilter();
    this.windF.type = 'bandpass';
    this.windF.Q.value = 0.8;
    this.windG = this.gain(0);
    wind.connect(this.windF).connect(this.windG).connect(this.master);
    wind.start();
    this.foley(c, wind);
    this.whine = c.createOscillator();
    this.whine.type = 'triangle';
    this.whineG = this.gain(0);
    this.whine.connect(this.whineG).connect(this.master);
    this.whineG.connect(this.wet);
    this.whine.start();

    this.score(c, nb);
  }
  /** Canyon impulse: a few hard slaps off opposite walls, each duller than the last, over a diffuse tail. */
  canyon(sec: number) {
    const c = this.live,
      sr = c.sampleRate,
      ir = c.createBuffer(2, sr * sec, sr),
      slaps = [
        [0.071, 0.85, 0.2],
        [0.118, 0.7, 0.8],
        [0.193, 0.58, 0.1],
        [0.284, 0.46, 0.9],
        [0.402, 0.34, 0.35],
        [0.561, 0.24, 0.65],
        [0.78, 0.15, 0.5],
      ];
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / sr,
          k = 0.75 * Math.exp(-t * 1.5) + 0.05;
        lp += (Math.random() * 2 - 1 - lp) * k;
        d[i] = lp * Math.exp(-t * 2.5) * 0.34 * smooth(0, 0.05, t);
      } // the tail darkens as it decays
      for (const [at, vol, side] of slaps) {
        const a = (ch ? side : 1 - side) * vol,
          n = Math.floor(at * sr),
          w = Math.floor(sr * (0.003 + at * 0.016));
        for (let i = 0; i < w && n + i < d.length; i++) d[n + i] += (Math.random() * 2 - 1) * a * (1 - i / w) ** 2;
      }
    }
    return ir;
  }
  /** Continuous foley voices: hull scrape (noise ringing three metal modes) and distant falling water. Silent until driven. */
  foley(c: AudioContext, src: AudioNode) {
    this.scrapeG = this.gain(0);
    this.scrapeP = this.panner();
    this.scrapeG.connect(this.scrapeP).connect(this.master);
    this.scrapeP.connect(this.wet);
    this.scrapeF = [
      [1130, 14, 0.9],
      [2370, 20, 0.7],
      [4080, 24, 0.5],
    ].map(([f, q, v]): [BiquadFilterNode, number] => {
      const b = c.createBiquadFilter(),
        g = this.gain(v * 2.6);
      b.type = 'bandpass';
      b.frequency.value = f;
      b.Q.value = q;
      src.connect(b).connect(g).connect(this.scrapeG);
      return [b, f];
    });
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    this.fallsG = this.gain(0);
    this.fallsP = this.panner();
    src.connect(lp).connect(this.fallsG).connect(this.fallsP).connect(this.master);
  }
  /** Grinding metal for glancing hits. Pitch follows speed; the gain falls away by itself when contact ends. */
  scrape(speed: number, force: number, pan: number) {
    if (!this.ctx) return;
    const t = this.now,
      g = this.scrapeG.gain;
    for (const [b, f] of this.scrapeF) b.frequency.setTargetAtTime(f * (0.72 + speed * 0.5) * rand(0.92, 1.08), t, 0.02);
    if ('pan' in this.scrapeP) this.scrapeP.pan.setTargetAtTime(pan, t, 0.02);
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0.1 + force * 0.26, t, 0.006);
    g.setTargetAtTime(0, t + 0.05, 0.05);
  }
  falls(vol: number, pan: number) {
    if (!this.ctx) return;
    this.fallsG.gain.setTargetAtTime(vol, this.now, 0.25);
    if ('pan' in this.fallsP) this.fallsP.pan.setTargetAtTime(pan, this.now, 0.15);
  }
  /** Where a sound sits for the listener: stereo position, loudness, and how much echo distance adds. */
  place(x: number, z: number) {
    const d = len(x - this.ear.x, z - this.ear.z) || 1;
    return {
      pan: this.panOf(x, z),
      vol: clamp(1.18 - d / 150, 0.22, 1),
      wet: 0.25 + clamp(d / 110, 0, 1) * 0.55,
    };
  }
  /** Stereo position alone, for sounds that are re-aimed every frame. */
  panOf(x: number, z: number) {
    const e = this.ear,
      dx = x - e.x,
      dz = z - e.z,
      d = len(dx, dz) || 1;
    return clamp((dx * Math.cos(e.yaw) - dz * Math.sin(e.yaw)) / d, -1, 1) * 0.8 * smooth(2, 16, d);
  }
  /** Music voices are built once and only ever re-triggered by parameter automation, so the score allocates nothing while it plays. */
  score(c: AudioContext, nb: AudioBuffer) {
    const osc = (type: OscillatorType, f: number, det = 0) => {
      const o = c.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = det;
      o.start();
      return o;
    };
    const filt = (type: BiquadFilterType, f: number, q = 0.7) => {
      const b = c.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };
    this.music = this.gain(0.9);
    this.music.connect(this.master);
    this.duck = this.gain(1);
    this.duck.connect(this.music);
    // pad: four gliding voices through the adaptive low-pass
    this.padLP = filt('lowpass', 600, 1.1);
    this.padG = this.gain(0.055);
    this.padLP.connect(this.padG).connect(this.duck);
    this.padG.connect(this.wet);
    this.pad = [];
    for (let i = 0; i < 4; i++)
      for (const det of [-6, 6]) {
        const o = osc('sawtooth', 146, det),
          g = this.gain(0.25);
        o.connect(g).connect(this.padLP);
        this.pad.push([o, i]);
      }
    // bassline: saw + square sub
    this.bassLP = filt('lowpass', 220, 5);
    this.bassV = this.gain(0);
    this.bassO = [osc('sawtooth', 73), osc('square', 36.7)];
    const bs = this.gain(0.5);
    this.bassO[0].connect(this.bassLP);
    this.bassO[1].connect(bs).connect(this.bassLP);
    this.bassLP.connect(this.bassV).connect(this.duck);
    // arpeggio: three round-robin plucks
    this.arpLP = filt('lowpass', 900, 3);
    this.arpG = this.gain(0.5);
    this.arpLP.connect(this.arpG).connect(this.duck);
    this.arpG.connect(this.wet);
    this.arp = Array.from({ length: 3 }, () => {
      const a = osc('triangle', 440),
        b = osc('sawtooth', 440, 8),
        bg = this.gain(0.3),
        v = this.gain(0);
      a.connect(v);
      b.connect(bg).connect(v);
      v.connect(this.arpLP);
      return { a, b, v };
    });
    // percussion: one sine kick, one looping noise source split into gated snare and hat bands
    this.kickO = osc('sine', 45);
    this.kickV = this.gain(0);
    this.kickO.connect(this.kickV).connect(this.music);
    const n = c.createBufferSource();
    n.buffer = nb;
    n.loop = true;
    n.start();
    const hp = filt('highpass', 7800),
      bp = filt('bandpass', 1900, 0.8);
    this.hatV = this.gain(0);
    this.snareV = this.gain(0);
    n.connect(hp).connect(this.hatV).connect(this.music);
    n.connect(bp).connect(this.snareV).connect(this.music);
    this.snareV.connect(this.wet);
  }
  /** Look-ahead sequencer. heat (0..1) follows speed + Flow: it opens the filters and brings layers in one at a time. */
  sequence(heat: number, live: boolean) {
    const t = this.now;
    this.heat += (heat - this.heat) * 0.02;
    const h = this.heat;
    this.padLP.frequency.setTargetAtTime(480 + h * h * 3600, t, 0.2);
    this.bassLP.frequency.setTargetAtTime(170 + h * h * 1500, t, 0.15);
    this.arpLP.frequency.setTargetAtTime(700 + h * h * 5200, t, 0.15);
    if (this.nextStep < t - 0.25) this.nextStep = t + 0.04;
    while (this.nextStep < t + 0.13) {
      this.playStep(this.step++, this.nextStep, h, live);
      this.nextStep += 60 / 122 / 4;
    }
  }
  pluck(v: GainNode, at: number, vol: number, hold: number, rel: number) {
    v.gain.setTargetAtTime(vol, at, 0.004);
    v.gain.setTargetAtTime(0, at + hold, rel);
  }
  playStep(n: number, at: number, h: number, live: boolean) {
    const CH = this.dread ? DREAD : CHORDS,
      bar = n >> 4,
      k = n & 15,
      ch = CH[(bar >> 1) % CH.length],
      root = (this.dread ? DREAD_ROOTS : ROOTS)[(bar >> 1) % CH.length];
    if (n % 32 === 0) for (const [o, i] of this.pad) o.frequency.setTargetAtTime(ch[i], at, 0.16);
    // layer 1 (always while flying): bass, busier as heat rises
    const bassHit = h > 0.55 ? BASS_FULL[k] : h > 0.22 ? BASS_HALF[k] : k === 0 || k === 10;
    if (live && bassHit) {
      const oct = (k === 6 || k === 14) && h > 0.3 ? 2 : k === 11 ? 1.5 : 1;
      this.bassO[0].frequency.setValueAtTime(root * oct, at);
      this.bassO[1].frequency.setValueAtTime((root * oct) / 2, at);
      this.pluck(this.bassV, at, 0.15 + h * 0.06, 0.07, 0.05);
    }
    // layer 2: arpeggio over the chord, eighths then sixteenths
    if (h > 0.5 || (k % 2 === 0 && (h > 0.12 || k % 8 === 0))) {
      const i = (h > 0.5 ? n : n >> 1) % 8,
        f = ch[ARP[i]] * (i > 4 || (h > 0.75 && k % 4 === 3) ? 4 : 2),
        v = this.arp[n % 3];
      v.a.frequency.setValueAtTime(f, at);
      v.b.frequency.setValueAtTime(f, at);
      this.pluck(v.v, at, (k % 4 ? 0.05 : 0.075) * (0.55 + h * 0.6), 0.035, 0.07 + h * 0.05);
    }
    if (!live) return;
    // layers 3-6: kick, hats, snare, then a sixteenth-note drive
    if ((h > 0.2 && k % 4 === 0) || (h > 0.72 && k === 14)) {
      this.kickO.frequency.setValueAtTime(155, at);
      this.kickO.frequency.exponentialRampToValueAtTime(44, at + 0.11);
      this.pluck(this.kickV, at, 0.34 + h * 0.16, 0.06, 0.06);
      this.duck.gain.setTargetAtTime(0.45, at, 0.004);
      this.duck.gain.setTargetAtTime(1, at + 0.05, 0.09);
    }
    if ((h > 0.36 && k % 4 === 2) || (h > 0.62 && k % 2 === 1))
      this.pluck(this.hatV, at, k % 4 === 2 ? 0.085 : 0.04, 0.006, k % 4 === 2 && h > 0.6 ? 0.05 : 0.016);
    if ((h > 0.5 && (k === 4 || k === 12)) || (h > 0.8 && k === 15 && bar % 2)) this.pluck(this.snareV, at, 0.24, 0.012, 0.055);
  }
  panner(): Panner {
    return 'createStereoPanner' in this.live ? this.live.createStereoPanner() : this.gain(1);
  }
  gain(v: number) {
    const g = this.live.createGain();
    g.gain.value = v;
    return g;
  }
  /** The running context, for code that only runs once sound is unlocked. */
  get live() {
    if (!this.ctx) throw new Error('Sound is still locked');
    return this.ctx;
  }
  get now() {
    return this.live.currentTime;
  }
  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.now, 0.03);
  }
  /** Slow motion sounds like it: everything ducks behind a low-pass. */
  slow(on: boolean) {
    if (this.ctx) this.muffle.frequency.setTargetAtTime(on ? 780 : 20000, this.now, on ? 0.06 : 0.18);
  }
  suspend(on: boolean) {
    if (this.ctx) on ? this.ctx.suspend() : this.ctx.resume();
  }

  engine(speed01: number, boost: number, drift: number, charge: number, alive: number, flow = 1, live = false) {
    if (!this.ctx) return;
    const t = this.now,
      fl = (flow - 1) / 7,
      f = (50 + speed01 * 82 + boost * 34 + drift * 14) * (1 + fl * 0.26);
    this.engHarm.setTargetAtTime(0.02 + fl * 0.3, t, 0.15);
    for (const [o, r] of this.engO) o.frequency.setTargetAtTime(f * r, t, 0.07);
    this.engLP.frequency.setTargetAtTime(230 + speed01 * 700 + boost * 1100, t, 0.08);
    this.engG.gain.setTargetAtTime(alive * (0.09 + speed01 * 0.07 + boost * 0.06), t, 0.1);
    this.windF.frequency.setTargetAtTime(420 + speed01 * 1300 + boost * 900, t, 0.1);
    this.windG.gain.setTargetAtTime(alive * (speed01 * speed01 * 0.07 + boost * 0.07 + drift * 0.05), t, 0.1);
    this.whine.frequency.setTargetAtTime(330 + charge * 660, t, 0.04);
    this.whineG.gain.setTargetAtTime(alive * drift * (0.012 + charge * 0.03), t, 0.05);
    this.sequence(live ? clamp(speed01 * 0.42 + fl * 0.78, this.dread ? 0.74 : 0, 1) : 0.04, live); // the boss never lets the drums drop out
  }
  /** Unplugs a one-shot voice the moment it ends, and remembers it until then so a restart can cut it short. */
  track(src: AudioScheduledSourceNode, out: GainNode, ...chain: AudioNode[]) {
    this.voices.set(src, out.gain);
    src.onended = () => {
      this.voices.delete(src);
      src.disconnect();
      out.disconnect();
      for (const n of chain) n.disconnect();
    };
  }
  /** Stops every one-shot still ringing. The engine and music keep running. */
  hush() {
    if (!this.ctx) return;
    for (const [src, vol] of this.voices) {
      vol.cancelScheduledValues(this.now);
      vol.setTargetAtTime(0, this.now, 0.01);
      src.stop(this.now + 0.05);
    }
  }
  close() {
    if (!this.ctx) return;
    this.hush();
    this.ctx.close();
    this.ctx = null;
  }
  tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    { at = 0, attack = 0.004, wet = 0, pan = 0 }: ToneOptions = {},
  ) {
    const c = this.live,
      t = this.now + at,
      o = c.createOscillator(),
      g = this.gain(0);
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    o.connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      g.connect(p).connect(this.master);
    } else g.connect(this.master);
    if (wet) {
      const w = this.gain(wet);
      g.connect(w).connect(this.wet);
    }
    o.start(t);
    o.stop(t + dur + 0.03);
    this.track(o, g);
    return o;
  }
  hiss(type: BiquadFilterType, f0: number, f1: number, dur: number, vol: number, q = 1, wet = 0, pan = 0, at = 0) {
    const c = this.live,
      t = this.now + at,
      s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = this.gain(0);
    s.buffer = this.noise;
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(f0, t);
    f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    if (at) g.gain.setValueAtTime(0, this.now);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur);
    s.connect(f).connect(g);
    if (pan && c.createStereoPanner) {
      const p = c.createStereoPanner();
      p.pan.value = pan;
      g.connect(p).connect(this.master);
    } else g.connect(this.master);
    if (wet) {
      const w = this.gain(wet);
      g.connect(w).connect(this.wet);
    }
    s.start(t, Math.random());
    s.stop(t + dur + 0.03);
    this.track(s, g, f);
  }
  pew(deep = 1) {
    // 2-operator FM zap
    if (!this.ctx) return;
    const c = this.live,
      t = this.now,
      k = deep * rand(0.92, 1.08);
    const car = this.tone('sine', 1250 * k, 240, 0.15, 0.15, { attack: 0.002, wet: 0.18 });
    const mod = c.createOscillator(),
      mg = this.gain(0);
    mod.frequency.setValueAtTime(2600 * k, t);
    mod.frequency.exponentialRampToValueAtTime(310, t + 0.13);
    mg.gain.setValueAtTime(1700, t);
    mg.gain.exponentialRampToValueAtTime(8, t + 0.12);
    mod.connect(mg).connect(car.frequency);
    mod.start(t);
    mod.stop(t + 0.18);
    this.track(mod, mg);
  }
  tick() {
    if (this.ctx) {
      this.tone('triangle', 2100, 1500, 0.07, 0.1);
      this.hiss('highpass', 3500, 5200, 0.05, 0.09);
    }
  }
  boom(x?: number, z?: number) {
    // sub drop, body, glass; pitched +/-8% so no two match
    if (!this.ctx) return;
    const { pan, vol, wet } = x === undefined || z === undefined ? { pan: 0, vol: 1, wet: 0.5 } : this.place(x, z),
      k = rand(0.92, 1.08);
    this.tone('sine', 118 * k, 27, 0.85, 0.85 * vol, { attack: 0.003, pan: pan * 0.4 });
    this.hiss('lowpass', 2600 * k, 70, 0.75, 0.6 * vol, 0.7, wet, pan);
    this.hiss('highpass', 2600 * k, 7200, 0.28, 0.2 * vol, 0.8, wet, pan);
    for (let i = 0; i < 6; i++) {
      const f = rand(1900, 5200) * k;
      this.tone('sine', f, f * 0.97, rand(0.25, 0.7), 0.035 * vol, { at: rand(0.09), wet: wet + 0.2, pan });
    }
  }
  /** First-stage hit: brittle snap plus a short falling ring. */
  crack(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z),
      k = rand(0.92, 1.08);
    this.hiss('highpass', 3200 * k, 900, 0.11, 0.5 * vol, 0.9, wet, pan);
    this.tone('square', 1700 * k, 240, 0.07, 0.14 * vol, { pan });
    for (let i = 0; i < 4; i++)
      this.tone('triangle', rand(1400, 3600) * k, rand(900, 1300), 0.22, 0.05 * vol, { at: i * 0.018, wet: wet + 0.1, pan });
  }
  thud(k: number) {
    if (this.ctx) {
      this.tone('triangle', 150, 38, 0.3, 0.3 + 0.35 * k);
      this.hiss('bandpass', 900, 200, 0.22, 0.35 * k + 0.1, 1.2);
    }
  }
  charge(vol: number, pan: number, D = CFG.charge, low = false) {
    // 1.2 s telegraph: rising tone with a quickening tremolo. The Warden's is an octave down and growls, so it is never
    // taken for a sentinel's
    if (!this.ctx) return null;
    const c = this.live,
      t = this.now,
      o = c.createOscillator(),
      f = c.createBiquadFilter(),
      g = this.gain(0),
      trem = this.gain(0.55),
      l = c.createOscillator(),
      lg = this.gain(0.45),
      p = this.panner();
    o.type = low ? 'square' : 'sawtooth';
    o.frequency.setValueAtTime(low ? 62 : 170, t);
    o.frequency.exponentialRampToValueAtTime(low ? 370 : 1320, t + D);
    f.type = 'bandpass';
    f.Q.value = low ? 1.2 : 2.5;
    f.frequency.setValueAtTime(low ? 180 : 420, t);
    f.frequency.exponentialRampToValueAtTime(low ? 1100 : 3000, t + D);
    l.type = low ? 'sine' : 'square';
    l.frequency.setValueAtTime(low ? 3 : 7, t);
    l.frequency.linearRampToValueAtTime(low ? 11 : 30, t + D);
    l.connect(lg).connect(trem.gain);
    g.gain.linearRampToValueAtTime(vol, t + D * 0.9);
    g.gain.linearRampToValueAtTime(0, t + D + 0.02);
    if ('pan' in p) p.pan.value = pan;
    o.connect(f).connect(trem).connect(g).connect(p).connect(this.master);
    o.start(t);
    l.start(t);
    o.stop(t + D + 0.05);
    l.stop(t + D + 0.05);
    this.track(o, g, f, trem, p);
    this.track(l, lg);
    return {
      stop: () => {
        g.gain.cancelScheduledValues(this.now);
        g.gain.setTargetAtTime(0, this.now, 0.02);
        o.stop(this.now + 0.12);
        l.stop(this.now + 0.12);
      },
    };
  }
  plasma(vol: number, pan: number) {
    if (this.ctx) {
      this.tone('square', 760, 88, 0.34, 0.16 * vol, { wet: 0.4, pan });
      this.tone('sine', 220, 48, 0.4, 0.4 * vol, { pan });
      this.hiss('bandpass', 2400, 320, 0.3, 0.22 * vol, 1.4, 0.3);
    }
  }
  /* Every enemy that shoots has a voice of its own. `plasma` is the sentinels'; the five below are the others'. */
  /** A brute's shot: a mortar's cough, all low end. */
  mortar(vol: number, pan: number) {
    if (!this.ctx) return;
    this.tone('sine', 132, 34, 0.5, 0.6 * vol, { attack: 0.002, pan });
    this.tone('triangle', 66, 40, 0.3, 0.3 * vol, { pan });
    this.hiss('lowpass', 1100, 140, 0.4, 0.5 * vol, 0.8, 0.25, pan);
  }
  /** A brute winding up its slam: a growl that climbs for as long as you have to get clear. */
  slamUp(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('sawtooth', 48, 132, 0.66, 0.3 * vol, { attack: 0.3, wet, pan });
    this.tone('square', 96, 198, 0.66, 0.1 * vol, { attack: 0.4, pan });
  }
  /** ...and the slam: stone on stone, with rubble after it. */
  slam(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('sine', 84, 24, 0.7, 0.9 * vol, { attack: 0.002, pan: pan * 0.4 });
    this.hiss('lowpass', 1500, 80, 0.55, 0.7 * vol, 0.8, wet, pan);
    for (let i = 0; i < 6; i++) this.tone('triangle', rand(120, 300), rand(50, 90), 0.1, 0.16 * vol, { at: rand(0.08, 0.6), pan });
  }
  /** The Gatekeeper's volley: a serpent's hiss with a rattle in it. */
  spit() {
    if (!this.ctx) return;
    this.hiss('highpass', 2600, 6800, 0.55, 0.42, 1, 0.5);
    this.tone('sine', 300, 140, 0.45, 0.28, { wet: 0.5 });
    for (let i = 0; i < 5; i++) this.tone('square', 900, 700, 0.03, 0.06, { at: i * 0.05, wet: 0.3 });
  }
  /** One shot from the Warden's core: a struck bell over a low drone. */
  toll() {
    if (!this.ctx) return;
    const k = rand(0.97, 1.03);
    this.tone('sine', 523 * k, 517 * k, 0.6, 0.2, { attack: 0.002, wet: 0.7 });
    this.tone('sine', 1411 * k, 1400 * k, 0.3, 0.07, { attack: 0.002, wet: 0.7 });
    this.tone('triangle', 131, 58, 0.4, 0.3);
  }
  /** One shot from a Warden anchor: glass splitting off. */
  splinter(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('triangle', 2100, 1850, 0.28, 0.14 * vol, { attack: 0.002, wet: wet + 0.4, pan });
    this.tone('square', 1050, 320, 0.09, 0.07 * vol, { pan });
    this.hiss('highpass', 7000, 4200, 0.08, 0.16 * vol, 2, wet, pan);
  }
  /* Every ship's bomb leaves, hangs and bursts with a voice of its own. */
  bombAway(kind: BombKind) {
    if (!this.ctx) return;
    if (kind === 'swarm') {
      // light and quick: a clutch of seekers
      this.tone('sine', 330, 96, 0.2, 0.42);
      this.hiss('bandpass', 1500, 5600, 0.22, 0.26, 1.4, 0.3);
    } else if (kind === 'siege') {
      // a heavy shell leaving a short barrel
      this.tone('sine', 120, 30, 0.6, 0.8);
      this.tone('square', 60, 44, 0.3, 0.12);
      this.hiss('lowpass', 900, 110, 0.5, 0.5, 0.8, 0.2);
    } else if (kind === 'well') {
      // falls away instead of rising: something being swallowed
      this.tone('sine', 280, 52, 0.5, 0.5, { wet: 0.5 });
      this.tone('sawtooth', 640, 120, 0.34, 0.07, { wet: 0.6 });
    } else if (kind === 'sun') {
      // a warm fifth opening up
      this.tone('triangle', 330, 495, 0.42, 0.2, { attack: 0.05, wet: 0.6 });
      this.tone('sine', 165, 110, 0.5, 0.4);
      this.hiss('bandpass', 900, 2400, 0.4, 0.16, 1, 0.4);
    } else {
      // storm: a spark jumping a gap
      this.tone('square', 240, 980, 0.1, 0.1);
      this.tone('sine', 180, 60, 0.3, 0.4);
      this.hiss('highpass', 5200, 8200, 0.26, 0.24, 1, 0.3);
    }
  }
  bombBurst(x: number, z: number, kind: BombKind) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    if (kind === 'well') {
      // an implosion: everything rushes in, then one dull thump
      this.hiss('bandpass', 300, 4200, 0.24, 0.5 * vol, 1.2, wet, pan);
      this.tone('sawtooth', 110, 880, 0.24, 0.1 * vol, { pan });
      this.tone('sine', 74, 20, 1.2, 0.95 * vol, { at: 0.22, attack: 0.003, pan: pan * 0.3 });
      this.hiss('lowpass', 900, 50, 0.9, 0.5 * vol, 0.7, wet, pan, 0.22);
    } else if (kind === 'sun') {
      // a flare going out: a bright fall with a sizzle that climbs away
      this.tone('sawtooth', 660, 55, 0.9, 0.2 * vol, { wet: wet + 0.3, pan });
      this.tone('sine', 110, 30, 1.1, 0.7 * vol, { pan: pan * 0.3 });
      this.hiss('highpass', 2200, 7600, 0.9, 0.4 * vol, 0.8, wet + 0.2, pan);
    } else if (kind === 'storm') {
      // a thunderclap: the crack first, the rumble after
      this.hiss('highpass', 8000, 700, 0.18, 0.8 * vol, 0.9, wet, pan);
      this.tone('square', 170, 38, 0.5, 0.2 * vol, { pan });
      this.hiss('lowpass', 700, 50, 1.4, 0.7 * vol, 0.7, wet + 0.2, pan, 0.08);
    } else if (kind === 'siege') {
      // the big one: longest and lowest
      this.tone('sine', 70, 17, 2, 1 * vol, { attack: 0.003, pan: pan * 0.3 });
      this.tone('square', 220, 36, 0.4, 0.16 * vol, { pan });
      this.hiss('lowpass', 2600, 45, 1.7, 0.85 * vol, 0.7, wet, pan);
      for (let i = 0; i < 6; i++) this.tone('triangle', rand(140, 320), rand(50, 90), 0.12, 0.14 * vol, { at: rand(0.3, 1.3), pan });
    } else {
      // swarm, when it hits something before it can open
      this.tone('sine', 150, 40, 0.6, 0.7 * vol, { attack: 0.003, pan: pan * 0.3 });
      this.hiss('bandpass', 2600, 500, 0.5, 0.5 * vol, 1, wet, pan);
    }
  }
  /** The Kestrel's bomb opening into seekers: eight quick releases. */
  fan() {
    if (!this.ctx) return;
    for (let i = 0; i < 8; i++) this.tone('triangle', 700 + i * 110, 1100 + i * 140, 0.05, 0.07, { at: i * 0.014, wet: 0.3 });
    this.hiss('bandpass', 1800, 5200, 0.2, 0.2, 1.5, 0.3);
  }
  /** One seeker going off: a short flat pop. */
  seeker(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z),
      k = rand(0.9, 1.1);
    this.tone('sine', 540 * k, 130, 0.09, 0.3 * vol, { attack: 0.002, pan });
    this.hiss('bandpass', 1900 * k, 700, 0.1, 0.34 * vol, 1.2, wet, pan);
  }
  /** The Orrery's little sun while it hangs: a steady burning chord, where the Manta's vortex climbs. */
  sunHum(x: number, z: number, dur: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('triangle', 196, 202, dur, 0.2 * vol, { attack: 0.2, wet, pan });
    this.tone('sine', 294, 290, dur, 0.12 * vol, { attack: 0.3, wet: wet + 0.3, pan });
    this.hiss('bandpass', 2400, 2000, dur, 0.07 * vol, 3, wet, pan);
  }
  /** The Dragonfly's stingers: a dry, high tick, nothing like the Kestrel's zap. */
  sting() {
    if (!this.ctx) return;
    const k = rand(0.92, 1.08);
    this.tone('triangle', 3300 * k, 1700, 0.045, 0.09, { attack: 0.001 });
    this.hiss('bandpass', 6400 * k, 4200, 0.04, 0.12, 4);
  }
  /** The fifth stinger setting off the rest: glass going all at once. */
  stingBurst(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    for (let i = 0; i < 5; i++)
      this.tone('triangle', 2600 - i * 330, 2500 - i * 330, 0.16, 0.08 * vol, { at: i * 0.022, attack: 0.001, wet: wet + 0.3, pan });
    this.tone('sine', 220, 70, 0.2, 0.34 * vol, { pan });
    this.hiss('highpass', 6800, 2600, 0.16, 0.3 * vol, 1, wet, pan);
  }
  /** The Dragonfly's dart: one beat of its wings. */
  hop() {
    if (!this.ctx) return;
    this.tone('sawtooth', 220, 610, 0.1, 0.09, { attack: 0.002 });
    this.tone('square', 440, 1220, 0.1, 0.04, { attack: 0.002 });
    this.hiss('highpass', 4200, 7400, 0.09, 0.12, 2);
  }
  /** The Manta's blink: gone with one soft pop, back with another. */
  blink() {
    if (!this.ctx) return;
    this.tone('sine', 980, 300, 0.09, 0.2, { wet: 0.6 });
    this.tone('sine', 300, 1180, 0.11, 0.2, { at: 0.1, wet: 0.6 });
    this.hiss('bandpass', 2400, 600, 0.1, 0.1, 2, 0.4);
  }
  /** The Orrery's rewind: its boost's clock run backwards, quickening and climbing. */
  rewind() {
    if (!this.ctx) return;
    for (let i = 0; i < 6; i++)
      this.tone('triangle', 1175 * 2 ** (i / 12), 1170 * 2 ** (i / 12), 0.07, 0.05 + i * 0.012, { at: 0.42 - 0.42 * (1 - i / 6) ** 2, wet: 0.7 });
    this.tone('sine', 82, 330, 0.5, 0.3, { attack: 0.3, wet: 0.6 });
  }
  /** A crystal calling for help. */
  summon(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('sawtooth', 70, 160, 0.55, 0.13 * vol, { attack: 0.12, wet, pan });
    this.tone('sine', 420, 300, 0.6, 0.12 * vol, { attack: 0.08, wet: wet + 0.3, pan });
  }
  dart(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol } = this.place(x, z);
    this.tone('square', 1250, 260, 0.13, 0.09 * vol, { pan });
  }
  lockOn(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol } = this.place(x, z);
    for (let i = 0; i < 4; i++) this.tone('triangle', 980 + i * 90, 980 + i * 90, 0.09, 0.11 * vol, { at: i * 0.26, pan });
  }
  railgun(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('sawtooth', 1900, 90, 0.3, 0.2 * vol, { pan });
    this.hiss('highpass', 6000, 900, 0.32, 0.34 * vol, 0.8, wet, pan);
  }
  /** The Orrery's sunbeam: one short overlapping note per tick, rising as it heats. */
  sear(heat: number) {
    if (!this.ctx) return;
    this.tone('sawtooth', 210 + heat * 210, 216 + heat * 220, 0.16, 0.035 + heat * 0.03, { attack: 0.03, wet: 0.3 });
    this.tone('sine', 420 + heat * 420, 424 + heat * 424, 0.18, 0.06, { attack: 0.03, wet: 0.4 });
  }
  /** Each ship's boost has its own voice. */
  drive(kind: 'afterburner' | 'ram' | 'phase' | 'time' | 'wake') {
    if (!this.ctx) return;
    if (kind === 'afterburner') {
      this.tone('triangle', 1500, 2300, 0.16, 0.1, { wet: 0.5 }); // a falcon's cry
      this.tone('triangle', 2300, 1300, 0.3, 0.09, { at: 0.14, wet: 0.6 });
      this.hiss('bandpass', 700, 4200, 0.5, 0.4, 1, 0.3);
    } else if (kind === 'ram') {
      this.tone('sawtooth', 62, 98, 0.7, 0.2, { attack: 0.08, wet: 0.2 });
      this.tone('square', 124, 170, 0.5, 0.05, { attack: 0.1 });
      this.hiss('lowpass', 300, 1400, 0.6, 0.3, 0.8, 0.2);
    } else if (kind === 'time') {
      for (let i = 0; i < 4; i++)
        this.tone('triangle', 1568, 1560, 0.1, 0.1 - i * 0.015, { at: 0.08 * i * (1 + i * 0.5), wet: 0.7 }); // a clock running down
      this.tone('sine', 330, 82, 1, 0.3, { wet: 0.6 });
    } else if (kind === 'wake') {
      for (let i = 0; i < 5; i++) this.tone('square', 190 + i * 60, 260 + i * 90, 0.06, 0.05, { at: i * 0.035, wet: 0.2 });
      this.hiss('highpass', 5200, 7600, 0.4, 0.14, 1, 0.3);
    }
  }
  /** Lightning, one leap at a time. */
  leap(x: number, z: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.hiss('highpass', 7600, 1800, 0.16, 0.34 * vol, 0.9, wet, pan);
    this.tone('square', 1300, 120, 0.12, 0.08 * vol, { pan });
  }
  /** The Manta's lance; `k` is how far it was charged. */
  lance(k: number) {
    if (!this.ctx) return;
    this.tone('sawtooth', 900 + 700 * k, 70, 0.22 + 0.2 * k, 0.12 + 0.12 * k, { wet: 0.4 });
    this.tone('sine', 150, 36, 0.4, 0.5 * k);
    this.hiss('highpass', 7000, 1400, 0.25, 0.14 + 0.2 * k, 0.8, 0.4);
  }
  scatter() {
    if (!this.ctx) return;
    this.tone('sine', 170, 44, 0.24, 0.5);
    this.hiss('lowpass', 4200, 260, 0.26, 0.46, 0.7, 0.15);
  }
  bulwark() {
    if (!this.ctx) return;
    this.tone('sine', 190, 46, 0.7, 0.6, { wet: 0.4 });
    this.tone('triangle', 620, 1240, 0.35, 0.16, { wet: 0.7 });
    this.hiss('bandpass', 420, 2600, 0.45, 0.3, 1, 0.4);
  }
  /** Something pulling everything toward it. */
  well(x: number, z: number, dur: number) {
    if (!this.ctx) return;
    const { pan, vol, wet } = this.place(x, z);
    this.tone('sine', 58, 170, dur, 0.55 * vol, { attack: 0.1, pan });
    this.tone('sawtooth', 90, 520, dur, 0.09 * vol, { attack: 0.2, wet, pan });
  }
  /** Picked up a bomb charge. */
  cell(n: number) {
    if (this.ctx)
      [0, 5, 12].forEach((k, i) =>
        this.tone('triangle', 330 * 2 ** ((k + n) / 12), 332 * 2 ** ((k + n) / 12), 0.42, 0.16, { at: i * 0.06, wet: 0.6 }),
      );
  }
  /** Bomb key with nothing to fire. */
  empty() {
    if (this.ctx) this.tone('square', 150, 110, 0.09, 0.07);
  }
  parry() {
    if (this.ctx) {
      this.tone('sine', 1760, 1740, 0.7, 0.2, { wet: 0.8 });
      this.tone('triangle', 2637, 2620, 0.5, 0.12, { at: 0.02, wet: 0.8 });
      this.tone('square', 240, 1500, 0.13, 0.09);
      this.hiss('highpass', 5200, 2400, 0.14, 0.22, 0.8, 0.3);
    }
  }
  roll() {
    if (this.ctx) this.hiss('bandpass', 520, 3300, 0.4, 0.26, 1.3, 0.2);
  }
  shield(k: number) {
    if (this.ctx) {
      this.tone('sine', 880 + k * 260, 620, 0.16, 0.1, { wet: 0.5 });
      this.hiss('bandpass', 5200, 2600, 0.07, 0.12, 3);
    }
  }
  shieldBreak(x = this.ear.x, z = this.ear.z) {
    if (this.ctx) {
      const { pan, vol } = this.place(x, z),
        k = rand(0.92, 1.08);
      this.tone('sawtooth', 980 * k, 120, 0.38, 0.12 * vol, { wet: 0.5, pan });
      this.hiss('highpass', 6400 * k, 1500, 0.4, 0.26 * vol, 0.9, 0.5, pan);
    }
  }
  soul() {
    if (this.ctx)
      [0, 7, 12].forEach((n, i) =>
        this.tone('sine', 880 * 2 ** (n / 12), 885 * 2 ** (n / 12), 0.5, 0.13, { at: i * 0.045, wet: 0.8 }),
      );
  }
  crumble() {
    if (this.ctx) {
      this.hiss('lowpass', 900, 70, 1.3, 0.7, 0.8, 0.2);
      this.tone('sine', 70, 30, 0.8, 0.5);
      for (let i = 0; i < 7; i++) this.tone('triangle', rand(90, 220), rand(40, 70), 0.12, 0.2, { at: rand(0.05, 0.9) });
    }
  }
  zap() {
    if (this.ctx) {
      this.tone('sawtooth', 1900, 90, 0.3, 0.18);
      this.hiss('highpass', 3000, 900, 0.28, 0.3);
    }
  }
  flowUp(n: number) {
    if (this.ctx) {
      const f = 440 * 2 ** ([0, 2, 4, 7, 9, 12, 14, 16][n - 1] / 12);
      this.tone('triangle', f, f, 0.22, 0.1, { wet: 0.6 });
      this.tone('triangle', f * 1.5, f * 1.5, 0.3, 0.08, { at: 0.06, wet: 0.6 });
    }
  }
  flowDown() {
    if (this.ctx) this.tone('sawtooth', 330, 82, 0.4, 0.09, { wet: 0.3 });
  }
  /** The serpent's voice: low and bent out of tune while it is shackled, open fifths once it is free. */
  song(free: boolean) {
    if (!this.ctx) return;
    const notes = free ? [196, 294, 392, 587] : [98, 139, 185];
    notes.forEach((f, i) => {
      this.tone('sine', f, f * (free ? 1.5 : 0.84), 2.2, 0.2 - i * 0.03, { attack: 0.5, at: i * (free ? 0.16 : 0.1), wet: 0.95 });
      this.tone('triangle', f * 2, f * (free ? 3 : 1.7), 1.7, 0.05, { attack: 0.6, at: i * 0.16, wet: 0.95 });
    });
  }
  /** The Gatekeeper's roar is a beast's. The Warden's is a machine's: lower, steadier, with a ring of struck metal in it. */
  roar(warden = false) {
    if (!this.ctx) return;
    if (warden) {
      this.tone('square', 36, 30, 3, 0.34, { attack: 0.5, wet: 0.6 });
      this.tone('sawtooth', 54, 49, 2.8, 0.3, { attack: 0.6, wet: 0.7 });
      for (const f of [311, 466, 740]) this.tone('sine', f, f * 0.985, 2.4, 0.07, { attack: 0.02, wet: 0.9 });
      this.hiss('bandpass', 1400, 300, 2.4, 0.3, 2, 0.7);
      return;
    }
    this.tone('sawtooth', 62, 31, 2.6, 0.42, { attack: 0.35, wet: 0.7 });
    this.tone('sawtooth', 93.5, 45, 2.4, 0.26, { attack: 0.45, wet: 0.7 });
    this.tone('square', 41, 28, 2.8, 0.22, { attack: 0.2, wet: 0.5 });
    this.hiss('bandpass', 260, 900, 2.2, 0.5, 1.1, 0.7);
  }
  beamWarn(D: number) {
    if (this.ctx) {
      this.tone('triangle', 420, 1260, D, 0.11, { attack: D * 0.7, wet: 0.4 });
      for (let i = 0; i < 4; i++) this.tone('square', 1480, 1480, 0.06, 0.05, { at: D * (0.35 + i * 0.17), wet: 0.3 });
    }
  }
  beamFire(D: number) {
    if (this.ctx) {
      this.tone('sawtooth', 146, 110, D, 0.2, { attack: 0.02, wet: 0.4 });
      this.tone('sawtooth', 219.6, 164, D, 0.13, { attack: 0.02, wet: 0.4 });
      this.hiss('bandpass', 1900, 700, D, 0.34, 1.6, 0.4);
      this.tone('sine', 90, 36, 0.5, 0.6);
    }
  }
  stagger() {
    if (this.ctx) {
      this.tone('sine', 150, 26, 1.1, 0.8);
      this.tone('sawtooth', 700, 60, 0.9, 0.22, { wet: 0.6 });
      this.hiss('lowpass', 3200, 120, 0.9, 0.5, 0.9, 0.5);
      for (let i = 0; i < 5; i++) this.tone('sine', rand(900, 2400), rand(700, 900), 0.7, 0.06, { at: i * 0.05, wet: 0.9 });
    }
  }
  phase() {
    if (this.ctx) {
      this.tone('sine', 420, 1680, 0.3, 0.1, { wet: 0.7 });
      this.tone('triangle', 1680, 420, 0.34, 0.07, { at: 0.04, wet: 0.7 });
      this.hiss('bandpass', 900, 5200, 0.3, 0.16, 2, 0.5);
    }
  }
  shutter() {
    if (this.ctx) {
      this.hiss('highpass', 4200, 6000, 0.035, 0.3);
      this.tone('square', 210, 120, 0.04, 0.12, { at: 0.05 });
    }
  }
  medal() {
    if (this.ctx)
      [0, 7, 12, 16, 19].forEach((n, i) => {
        const f = 587.33 * 2 ** (n / 12);
        this.tone('sine', f, f, 1.5, 0.11, { at: 0.1 + i * 0.07, wet: 0.9 });
      });
  }
  rustle() {
    if (this.ctx) this.hiss('bandpass', 3800, 1500, 0.28, 0.2, 0.7);
  }
  chime(step: number) {
    if (!this.ctx) return;
    const scale = [0, 2, 4, 7, 9],
      root = 587.33;
    for (let i = 0; i < 5; i++) {
      const n = step + i * 2,
        f = root * 2 ** ((scale[n % 5] + 12 * Math.floor(n / 5)) / 12 - 1);
      this.tone('sine', f, f, 0.85, 0.13, { at: i * 0.062, wet: 0.8 });
      this.tone('triangle', f * 2, f * 2, 0.35, 0.03, { at: i * 0.062, wet: 0.8 });
    }
  }
  whoosh(k: number) {
    if (this.ctx) {
      this.hiss('bandpass', 380, 2700, 0.45, 0.22 + 0.3 * k, 1.1, 0.3);
      this.tone('sawtooth', 90, 230 + 160 * k, 0.32, 0.1);
    }
  }
  fanfare() {
    if (this.ctx)
      [0, 4, 7, 12, 16, 19, 24].forEach((s, i) => {
        const f = 293.66 * 2 ** (s / 12);
        this.tone('triangle', f, f, 2.4, 0.13, { at: i * 0.1, wet: 0.9 });
        this.tone('sine', f * 2, f * 2, 1.6, 0.05, { at: i * 0.1, wet: 0.9 });
      });
  }
  fall() {
    if (this.ctx)
      [7, 3, 0, -5].forEach((s, i) => {
        const f = 293.66 * 2 ** (s / 12);
        this.tone('triangle', f, f * 0.985, 1.1, 0.13, { at: i * 0.16, wet: 0.8 });
      });
  }
}
