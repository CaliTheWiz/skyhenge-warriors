/* SKYHENGE WARRIORS / entities.ts
   Everything that flies, shoots or gets shot: PlayerSkiff, SentinelDrone, AetherWarden, GhostRacer and their targets. */
import * as THREE from 'three';
import {
  CFG,
  CHASSIS_CONFIGS,
  FLIGHT,
  GATE,
  GLANCE,
  TOUCH,
  TAU,
  clamp,
  damp,
  lerp,
  rand,
  seeded,
  smooth,
  wrapAngle,
  len,
} from './config';
import { CANYON, CRYSTALS, POSTS } from './layout';
import type { Foe } from './foes';
import {
  SURFACE,
  TIME,
  ECL,
  GL_NOISE,
  hologramMaterial,
  shieldMaterial,
  plasmaMaterial,
  sightlineMaterial,
  surfaceMaterial,
} from './textures';
import {
  GeoBatch,
  M,
  PropBatch,
  Ribbon,
  UP,
  _c1,
  _m1,
  _q1,
  _v1,
  _v2,
  _v3,
  loft,
  planarUV,
  weld,
  tintsOf,
  ObjectPool,
} from './world';
import type {
  BossPart,
  ChassisConfig,
  ChassisId,
  Crystal,
  CrystalSpot,
  Cue,
  DroneKit,
  FlightInput,
  GhostMeta,
  GhostRun,
  Hull,
  HullMaterials,
  HullMotion,
  Orbit,
  PlasmaOrb,
  Pod,
  RGB,
  ShotLook,
  Skin,
  Target,
  WardenCore,
  WardenNode,
} from './types';
import { CRAFTS } from './crafts';
import { RELICS } from './relics';
import type { AudioEngine } from './audio';
import type { GameManager } from './main';
import type { Prop, WorldBuilder, VFXPool } from './world';

const _white = new THREE.Color(1, 1, 1);

/* =====================================================================
   PLAYER SKIFF
   ===================================================================== */
export class PlayerSkiff {
  scene: THREE.Scene;
  world: WorldBuilder;
  fx: VFXPool;
  audio: AudioEngine;
  pos: THREE.Vector3;
  view: THREE.Vector3;
  viewYaw: number;
  ahead: number;
  vel: THREE.Vector3;
  muzzle: THREE.Vector3[];
  vent: THREE.Vector3[];
  trails: Ribbon[];
  root!: THREE.Group;
  paint!: THREE.MeshStandardMaterial;
  brass!: THREE.MeshStandardMaterial;
  gem!: THREE.MeshStandardMaterial;
  film!: THREE.MeshStandardMaterial;
  glow!: THREE.MeshBasicMaterial;
  bodies!: Record<ChassisId, Hull>;
  /** Relic skins, built the first time each is worn or looked at. */
  private readonly relics = new Map<ChassisId, Hull>();
  private mats!: HullMaterials;
  /** The hull on show. */
  private body!: Hull;
  arcU!: {
    uTime: { value: number };
    uFill: { value: number };
    uCell: { value: number };
    uC: { value: THREE.Color };
    uShow: { value: number };
  };
  arc!: THREE.Mesh<THREE.RingGeometry, THREE.ShaderMaterial>;
  foot!: { nx: number; nz: number; w: number; l: number; on: Float32Array<ArrayBuffer> };
  pool!: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  lamp!: THREE.PointLight;
  kind!: ChassisId;
  st!: ChassisConfig;
  pods!: readonly Pod[];
  /** What the hull's moving parts are told each frame. */
  private readonly motion: HullMotion = { t: 0, dt: 0, pace: 0, boost: 0, steer: 0, drift: 0, turn: 0, rise: 0 };
  gunAt!: RGB;
  hull = 0;
  yaw = 0;
  yawRate = 0;
  steer = 0;
  roll = 0;
  pitch = 0;
  g = 0;
  nose = 0;
  slope = 0;
  /** Velocity along the view, across it (right is positive) and up from it, plus the plain total. */
  fwd = 0;
  side = 0;
  rise = 0;
  speed = 0;
  /** Forward speed a burst hands over on the next step. */
  shove = 0;
  /** The part of the vertical speed that comes from the up and down keys. */
  climb = 0;
  /** And the part that comes from riding a wind column. */
  lift = 0;
  accel = 0;
  scrape = 0;
  boost = 0;
  parryT = 0;
  phaseT = 0;
  boostCd = 0;
  /** The Orrery's flywheel, 0 to 1. */
  spool = 0;
  /** How far the ship itself has turned the view since it was last collected, in radians: the Kestrel banking, the Orrery
      circling. Left is positive. */
  veer = 0;
  /** The Scarab's engine, 0 cold to 1 wound up. */
  revs = 0;
  private look = 0;
  /** The last two seconds, ten samples each: x, y, z, hull. Lets the Orrery step back into them. */
  private readonly past = new Float32Array(20 * 4);
  private pastN = 0;
  private pastT = 0;
  smoke = 0;
  flow = 0;
  drift = false;
  charge = 0;
  burst = 0;
  burstPow = 0;
  boosting = false;
  boostVis = 0;
  driftVis = 0;
  hurt = 0;
  flash = 0;
  fireT = 0;
  gun = 0;
  rollT = 0;
  /** Space moves in hand, and progress toward the next. */
  tricks = 1;
  trickT = 0;
  /** Where enemies think you are, and how it is moving: the decoy while one is out, otherwise the ship. */
  readonly mark = new THREE.Vector3();
  readonly markV = new THREE.Vector3();
  lureT = 0;
  readonly lure = new THREE.Vector3();
  /** Where the Space move began. A parry covers this spot too, so jumping aside doesn't carry you out of reach of the shot. */
  readonly guard = new THREE.Vector3();
  rollDir = 0;
  rollCd = 0;
  safe = 0;
  bestDrift = 0;
  recoil = 0;
  dead = false;
  nearMono = false;
  tr = 0;
  tg = 0;
  tb = 0;
  pw = 0;

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool, audio: AudioEngine, shields: PropBatch) {
    this.scene = scene;
    this.world = world;
    this.fx = fx;
    this.audio = audio;
    this.pos = new THREE.Vector3();
    this.view = new THREE.Vector3();
    this.viewYaw = 0;
    this.ahead = 0;
    this.vel = new THREE.Vector3();
    this.muzzle = [new THREE.Vector3(), new THREE.Vector3()];
    this.vent = [new THREE.Vector3(), new THREE.Vector3()];
    this.bubble = new EnergyShield(shields, [0.22, 1.05, 0.95], 4.3, 3.0);
    this.mesh();
    this.trails = [new Ribbon(scene, 46, 0.34), new Ribbon(scene, 46, 0.34)];
    this.reset(0, 180, 0);
  }
  /** Barrel-roll shield, shared with the other small shields. */
  readonly bubble: EnergyShield;
  /** Hologram left behind by a blink. */
  readonly decoyU = { uTime: TIME, uA: { value: 0 } };
  decoy!: THREE.Mesh;
  plate!: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
  onDamage: (n: number, nx: number, nz: number) => void = () => {};
  onBurst: (k: number) => void = () => {};
  onBoost: () => void = () => {};
  onBulwark: () => void = () => {};
  onBlink: () => void = () => {};
  onRewind: (path: Float32Array, n: number) => void = () => {};
  onDart: () => void = () => {};
  onScrape: (nx: number, nz: number, speed: number, force: number) => void = () => {};
  mesh() {
    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    this.scene.add(this.root);
    this.paint = surfaceMaterial('metal', {
      vertexColors: true,
      metalness: 0.16,
      emissive: 0xffffff,
      emissiveIntensity: 0,
      envMapIntensity: 1.15,
    });
    this.brass = surfaceMaterial('metal', { color: 0xe0a356, metalness: 1, envMapIntensity: 1.7 });
    this.gem = new THREE.MeshStandardMaterial({ roughness: 0.05, metalness: 0.72, flatShading: true, envMapIntensity: 3 });
    this.film = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.2,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.66,
      depthWrite: false,
      envMapIntensity: 1.8,
    });
    this.glow = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const mats = (this.mats = { paint: this.paint, gold: this.brass, gem: this.gem, film: this.film, glow: this.glow });
    this.bodies = {
      interceptor: CRAFTS.interceptor(mats),
      vanguard: CRAFTS.vanguard(mats),
      phantom: CRAFTS.phantom(mats),
      orrery: CRAFTS.orrery(mats),
      dragonfly: CRAFTS.dragonfly(mats),
    };
    for (const b of Object.values(this.bodies)) this.root.add(b.group);
    this.decoy = new THREE.Mesh(weld(this.bodies.phantom.holo, ['position', 'normal', 'aBary']), hologramMaterial(this.decoyU));
    this.decoy.renderOrder = 2;
    this.decoy.visible = false;
    this.scene.add(this.decoy);
    const cap = new THREE.SphereGeometry(4.6, 9, 4, 0, TAU, 0, 0.72);
    cap.rotateX(-Math.PI / 2);
    this.plate = new THREE.Mesh(
      cap,
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(3, 1.9, 0.5),
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        wireframe: true,
      }),
    );
    this.plate.position.z = -0.4;
    this.plate.visible = false;
    this.root.add(this.plate);
    // holographic boost arc curving around the tail: length = charge, notches every quarter cell
    this.arcU = { uTime: TIME, uFill: { value: 1 }, uCell: { value: 1 }, uC: { value: new THREE.Color() }, uShow: { value: 1 } };
    const arc = new THREE.Mesh(
      new THREE.RingGeometry(1.12, 1.32, 72, 1, Math.PI * 1.1, Math.PI * 0.8),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        uniforms: this.arcU,
        vertexShader: `
          varying vec2 vP;
          void main(){
            vP=position.xy;
            float x=position.x/1.32;
            vec3 p=position;
            p.z-=x*x*.9;
            gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
          }
        `,
        fragmentShader: `
          uniform float uTime,uFill,uCell,uShow;
          uniform vec3 uC;
          varying vec2 vP;
          void main(){
            float a=atan(vP.x,-vP.y);
            float t=clamp(a/2.5133+.5,0.,1.), r=(length(vP)-1.12)/.20;
            float seg=fract(t*uCell*8.);
            float bar=smoothstep(0.,.10,seg)*smoothstep(1.,.90,seg);
            float on=smoothstep(.012,-.004,t-uFill);
            float rail=smoothstep(.10,.0,r)+smoothstep(.93,1.,r);
            float edge=exp(-abs(t-uFill)*70.);
            float scan=.8+.2*sin(r*24.-uTime*9.);
            gl_FragColor=vec4(uC*(on*bar*scan*.55+rail*.13+edge*.8*step(.01,uFill))*uShow*smoothstep(0.,.04,t)*smoothstep(1.,.96,t),1.);
          }
        `,
      }),
    );
    arc.position.set(0, 0.18, 3.3);
    arc.rotation.x = -0.16;
    arc.renderOrder = 2;
    this.root.add(arc);
    this.arc = arc;
    // contact projector: a small grid draped over the terrain that lays down both the hull's shadow and the hover glow
    const PX = 8,
      PZ = 10;
    this.foot = { nx: PX + 1, nz: PZ + 1, w: 8.4, l: 10.5, on: new Float32Array((PX + 1) * (PZ + 1)) };
    const pg = new THREE.PlaneGeometry(1, 1, PX, PZ);
    pg.rotateX(-Math.PI / 2);
    (pg.attributes.position as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
    pg.setAttribute('aOn', new THREE.BufferAttribute(this.foot.on, 1).setUsage(THREE.DynamicDrawUsage));
    this.pool = new THREE.Mesh(
      pg,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        blending: THREE.CustomBlending,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        uniforms: { uC: { value: new THREE.Color() }, uH: { value: 0 } },
        vertexShader: `
          attribute float aOn;
          varying vec2 v;
          varying float vOn;
          void main(){
            v=uv*2.-1.;
            vOn=aOn;
            gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
          }
        `,
        fragmentShader: `
          uniform vec3 uC;
          uniform float uH;
          varying vec2 v;
          varying float vOn;
          void main(){
            float soft=.30+uH*.55;
            float hull=1.-smoothstep(1.-soft,1.+soft*.5,length(v/vec2(.22,.62)));
            float wing=1.-smoothstep(1.-soft,1.+soft*.5,length((v-vec2(0.,-.12))/vec2(.70,.20)));
            float sh=max(hull,wing)*mix(.62,.16,clamp(uH,0.,1.));
            float g=max(1.-length(v),0.);
            float rim=smoothstep(1.,.96,max(abs(v.x),abs(v.y)));
            gl_FragColor=vec4(uC*g*g*vOn*rim, sh*vOn*rim);
          }
        `,
      }),
    );
    this.pool.frustumCulled = false;
    this.scene.add(this.pool);
    this.lamp = new THREE.PointLight(0x6ff5e0, 0, 26, 1.7);
    this.lamp.position.set(0, -0.5, 4.6);
    this.root.add(this.lamp);
    this.setChassis('interceptor');
  }
  /** Drapes the projector grid over the ground under the hull. */
  project() {
    const f = this.foot,
      p = this.pool.geometry.attributes.position.array,
      S = Math.sin(this.viewYaw),
      C = Math.cos(this.viewYaw),
      w = this.world;
    let i = 0;
    for (let z = 0; z < f.nz; z++)
      for (let x = 0; x < f.nx; x++, i++) {
        const lx = (x / (f.nx - 1) - 0.5) * f.w,
          lz = (z / (f.nz - 1) - 0.5) * f.l,
          px = this.view.x + lx * C + lz * S,
          pz = this.view.z - lx * S + lz * C,
          g = w.ground(px, pz, this.view.y);
        p[i * 3] = px;
        p[i * 3 + 1] = g + 0.17;
        p[i * 3 + 2] = pz;
        f.on[i] = smooth(26, 14, this.view.y - g) * smooth(CFG.lavaY + 0.1, CFG.lavaY + 0.6, g);
      }
    this.pool.geometry.attributes.position.needsUpdate = this.pool.geometry.attributes.aOn.needsUpdate = true;
  }
  /** Hides the skiff but never its lamp: changing the light count would make every lit material recompile. */
  reveal(on: boolean) {
    this.body.group.visible = this.arc.visible = this.pool.visible = on;
    if (!on) this.lamp.intensity = 0;
  }
  private relic(kind: ChassisId) {
    let h = this.relics.get(kind);
    if (!h) {
      h = RELICS[kind](this.mats);
      this.relics.set(kind, h);
      this.root.add(h.group);
    }
    return h;
  }
  setChassis(kind: ChassisId, skin: Skin = 'craft') {
    this.kind = kind;
    this.st = CHASSIS_CONFIGS[kind];
    const b = (this.body = skin === 'relic' ? this.relic(kind) : this.bodies[kind]);
    for (const h of [...Object.values(this.bodies), ...this.relics.values()]) h.group.visible = h === b;
    if (kind === 'phantom') {
      // the decoy a blink leaves behind looks like whatever is being flown
      this.decoy.geometry.dispose();
      this.decoy.geometry = weld(b.holo, ['position', 'normal', 'aBary']);
    }
    this.pods = b.pods;
    this.gunAt = b.gun;
    const [r, g, b1] = this.st.glow,
      top = Math.max(r, g, b1);
    this.gem.color.setRGB(0.04 + (r / top) * 0.5, 0.04 + (g / top) * 0.5, 0.04 + (b1 / top) * 0.5);
    this.gem.emissive.setRGB(r / top, g / top, b1 / top).multiplyScalar(0.07);
    this.film.color.setRGB(r / top, g / top, b1 / top).lerp(_white, 0.22);
    this.film.emissive.copy(this.gem.emissive).multiplyScalar(3);
    this.arcU.uCell.value = this.st.cell;
    this.hull = this.st.hull;
  }
  reset(x: number, z: number, yaw: number, under = 60) {
    this.yaw = yaw;
    this.yawRate = 0;
    this.steer = 0;
    this.roll = this.pitch = 0;
    this.vel.set(0, 0, 0);
    this.g = this.world.ground(x, z, under);
    this.lift = 0;
    this.pos.set(x, this.g + CFG.hover, z);
    this.nose = this.slope = 0;
    this.fwd = 0;
    this.side = this.rise = this.speed = this.shove = this.climb = 0;
    this.accel = 0;
    this.ahead = 0;
    this.scrape = 0;
    this.settle();
    this.boost = this.st.cell;
    this.hull = this.st.hull;
    this.parryT = 0;
    this.phaseT = 0;
    this.boostCd = 0;
    this.spool = 0;
    this.veer = 0;
    this.revs = 0;
    this.pastN = 0;
    this.smoke = 0;
    this.flow = 1;
    this.drift = false;
    this.charge = 0;
    this.burst = 0;
    this.burstPow = 0;
    this.boosting = false;
    this.boostVis = 0;
    this.driftVis = 0;
    this.hurt = 0;
    this.flash = 0;
    this.fireT = 0;
    this.gun = 0;
    this.rollT = 0;
    this.rollDir = 1;
    this.rollCd = 0;
    this.tricks = this.st.tricks;
    this.trickT = 0;
    this.lureT = 0;
    this.decoy.visible = false;
    this.mark.copy(this.pos);
    this.markV.set(0, 0, 0);
    this.safe = 0;
    this.bestDrift = 0;
    this.recoil = 0;
    this.dead = false;
    this.nearMono = false;
    this.reveal(true);
    this.pose(0);
    for (let i = 0; i < 2; i++) this.trails[i].reset(this.vent[i]);
    this.bubble.hide();
  }
  damage(n: number, nx: number, nz: number) {
    if (this.hurt > 0 || this.safe > 0 || this.dead) return false;
    this.hull = Math.max(0, this.hull - n);
    this.hurt = 0.8;
    this.flash = 1;
    this.spool *= 0.4;
    this.onDamage(n, nx, nz);
    return true;
  }
  kick(k: number) {
    this.burst = Math.max(this.burst, 0.45 + 0.85 * k);
    this.burstPow = k;
    this.shove = 50 + 26 * k;
    this.onBurst(k);
  }

  /** The Scarab's plate is up: shots from the front are swallowed and ramming costs nothing. */
  get plated() {
    return this.st.drive === 'ram' && this.boosting && this.speed > 26;
  }
  /** Slipped out of phase: nothing solid or hostile connects. */
  get phased() {
    return this.phaseT > 0;
  }
  /** The Space move. Each ship has its own, and all of them send a well-timed shot back. */
  trick(dir: number, inp: FlightInput) {
    const st = this.st;
    if (this.tricks <= 0 || this.rollCd > 0 || this.dead) return false;
    this.tricks--;
    this.guard.copy(this.pos);
    this.safe = Math.max(this.safe, st.rollSafe);
    this.parryT = st.rollSafe;
    this.rollCd = 0.34;
    const C = Math.cos(this.yaw),
      S = Math.sin(this.yaw);
    // only the Kestrel's roll raises the shell. The other Space moves each show themselves some other way, in main.ts
    if (st.trick === 'roll') {
      // full roll with a sideways hop, shield bubble up
      this.rollT = CFG.rollTime;
      this.rollDir = dir;
      this.vel.x -= C * dir * 66;
      this.vel.z += S * dir * 66;
      this.bubble.raise();
      this.audio.roll();
    } else if (st.trick === 'bulwark') {
      this.onBulwark();
    } else if (st.trick === 'rewind') this.rewind();
    else if (st.trick === 'dart') {
      // a short hop the way you are steering, up and down included
      this.vel.addScaledVector(this.heading(inp), 74);
      this.rollCd = 0.17;
      this.onDart();
    } else this.blink(inp);
    return true;
  }
  /** The way the keys are pushing, in the world. Straight ahead when they aren't. */
  private heading(inp: FlightInput) {
    const S = Math.sin(inp.yaw),
      C = Math.cos(inp.yaw),
      sp = Math.sin(inp.pitch),
      cp = Math.cos(inp.pitch),
      side = inp.steer,
      idle = Math.abs(side) + Math.abs(inp.throttle) + Math.abs(inp.lift) < 0.2,
      f = idle ? 1 : inp.throttle;
    return _v3.set(-S * cp * f - C * side, sp * f + inp.lift, -C * cp * f + S * side).normalize();
  }
  /** Steps back to where it was two seconds ago, with the hull it had then. */
  private rewind() {
    const q = this.past,
      n = this.pastN,
      i = (n > 20 ? n % 20 : 0) * 4;
    this.lure.copy(this.pos);
    if (n) {
      this.pos.fromArray(q, i);
      this.hull = Math.max(this.hull, q[i + 3]);
    }
    this.vel.multiplyScalar(0.6);
    this.climb = this.lift = 0;
    this.onRewind(q, Math.min(n, 20));
    this.pastN = 0; // those two seconds are spent
  }
  /** Jumps the way you are steering, or straight ahead, stopping short of rock. What stays behind keeps drawing fire. */
  private blink(inp: FlightInput) {
    const d = this.heading(inp),
      p = this.pos,
      w = this.world;
    this.lure.copy(p);
    this.lureT = CFG.decoy;
    this.decoy.position.copy(this.root.position);
    this.decoy.quaternion.copy(this.root.quaternion);
    this.decoy.visible = true;
    let far = 0;
    for (let s = 2; s <= CFG.blink; s += 2) {
      const x = p.x + d.x * s,
        y = p.y + d.y * s,
        z = p.z + d.z * s;
      if (w.solid(x, y - 2, z) || w.solid(x, y + 2, z) || y > w.lid - 2) break;
      far = s;
    }
    p.addScaledVector(d, far);
    this.vel.copy(d).multiplyScalar(Math.max(this.speed, 40));
    this.speed = this.vel.length();
    this.climb = this.lift = 0;
    this.onBlink();
  }
  /** One fixed-size physics slice. The view is the frame of reference: W flies where the crosshair points, up and down included.
      What the stick asks for is the same on every ship; how the ship answers is its own, and is chosen by `trait`. */
  step(dt: number, inp: FlightInput) {
    const st = this.st,
      v = this.vel,
      p = this.pos,
      w = this.world,
      jet = st.trait === 'stoop',
      yaw = inp.yaw + this.veer, // turns the ship made itself count at once, before the camera has collected them
      S = Math.sin(yaw),
      C = Math.cos(yaw),
      sp = Math.sin(inp.pitch),
      cp = Math.cos(inp.pitch);
    v.y -= this.climb + this.lift; // the height keys and the wind act on the world, everything else on the view
    // forward (-S cp, sp, -C cp), right (C, 0, -S), up (S sp, cp, C sp)
    let f = -v.x * S * cp + v.y * sp - v.z * C * cp,
      s = v.x * C - v.z * S,
      u = v.x * S * sp + v.y * cp + v.z * C * sp;
    if (this.shove) {
      f = Math.max(f, this.shove); // bursts lift forward speed instantly
      this.shove = 0;
    }
    const lean = inp.steer;
    this.steer = damp(this.steer, lean, lean ? 11 : 9, dt);
    // drift state
    const leaning = Math.abs(lean) > (inp.analog ? (this.drift ? TOUCH.drift * 0.45 : TOUCH.drift) : 0.1); // a thumb leans on purpose before it drifts
    if (!this.drift && inp.boost && leaning && this.speed > 15) {
      this.drift = true;
      this.charge = 0;
    }
    if (this.drift) {
      this.nearMono = false;
      for (const c of w.colliders)
        if (c.mono && p.y < c.top + 6 && p.y > c.low && (c.x - p.x) ** 2 + (c.z - p.z) ** 2 < 400) {
          this.nearMono = true;
          break;
        }
      this.charge = Math.min(1, this.charge + dt * (this.nearMono ? 1.5 : 0.72));
      this.bestDrift = Math.max(this.bestDrift, this.charge);
      if (!inp.boost || !leaning || this.speed < 8) {
        this.drift = false;
        if (this.charge > 0.22) {
          this.boost = Math.min(st.cell, this.boost + this.charge * 0.4);
          this.kick(this.charge);
        }
        this.charge = 0;
      }
    }
    this.burst = Math.max(0, this.burst - dt);
    const was = this.boosting;
    this.boosting = inp.boost && this.boost > 0;
    if (this.boosting) this.boost = Math.max(0, this.boost - dt * (this.drift ? st.drain * 0.35 : st.drain));
    else this.boost = Math.min(st.cell, this.boost + dt * (inp.boost ? 0 : 0.09)); // an empty cell refills once you let go
    if (this.boosting && !was && this.boostCd <= 0) {
      this.boostCd = 0.9;
      if (st.drive === 'afterburner') this.shove = 84; // the stoop: straight to full speed
      this.onBoost();
    }
    if (st.drive === 'phase' && this.boosting) {
      this.phaseT = 0.14;
      this.safe = Math.max(this.safe, 0.14);
    } // the Manta is out of phase for as long as the boost burns
    if (this.tricks < st.tricks) {
      this.trickT += dt;
      if (this.trickT >= st.trickCool) {
        this.tricks++;
        this.trickT = 0;
      }
    }
    // the velocity being asked for, in view space, with height keys always meaning straight up
    const push = this.boosting || this.burst > 0;
    let top = this.burst > 0 ? st.boost + 24 * this.burstPow : this.boosting ? st.boost : st.cruise;
    // the Orrery circles at its full speed for as long as the stick is pushed sideways
    const circling = st.trait === 'flywheel' && Math.abs(inp.steer) > 0.12,
      braking = jet && inp.throttle < 0;
    let wf = braking ? 0 : inp.throttle * (inp.throttle < 0 ? st.ways[0] : 1),
      ws = jet ? 0 : -inp.steer * (circling ? 1 : st.ways[1]),
      wu = inp.lift * st.ways[2];
    if (push && Math.abs(wf) + Math.abs(ws) + Math.abs(wu) < 0.05 && !braking) wf = 1; // boost alone means go
    if (jet) {
      top -= wf * sp * (wf * sp < 0 ? 24 : 6); // falls fast, climbs a little slower
      // the Kestrel: a sideways push banks it round instead of sliding it sideways
      const lean = Math.abs(this.steer);
      if (lean > FLIGHT.bankDead)
        this.veer +=
          Math.sign(this.steer) * ((lean - FLIGHT.bankDead) / (1 - FLIGHT.bankDead)) * FLIGHT.bank * (this.boosting && !this.drift ? FLIGHT.bankBoost : 1) * dt;
    } else if (st.trait === 'flywheel') {
      // straight flight winds it up; turning, stopping and being hit let it run down
      const turn = Math.abs(wrapAngle(yaw - this.look)) / dt;
      this.spool = clamp(this.spool + dt * ((wf > 0.5 && this.speed > 18 ? 0.24 : -0.6) - Math.min(turn, 4) * 0.22), 0, 1);
      top += this.spool * 26;
      if (circling) {
        // round whatever is in its sights, or the point ahead when nothing is. The view swings round with the ship, and a
        // pull toward the middle keeps the circle from opening out
        const hub = inp.orbit,
          turn = clamp(s / (hub ? Math.max(len(hub.x - p.x, hub.z - p.z), FLIGHT.orbitNear) : FLIGHT.orbitFree), -FLIGHT.orbitTurn, FLIGHT.orbitTurn),
          off = hub ? wrapAngle(Math.atan2(p.x - hub.x, p.z - hub.z) - yaw) : 0;
        this.veer += (turn + clamp(off * FLIGHT.orbitHold, -FLIGHT.orbitHoldMost, FLIGHT.orbitHoldMost)) * dt;
        f += s * turn * cp * dt;
        u -= s * turn * sp * dt;
      }
    }
    this.look = yaw;
    const over = Math.max(1, len(wf, ws, wu));
    wf *= top / over;
    ws *= top / over;
    wu *= top / over;
    const f0 = f,
      s0 = s,
      u0 = u,
      grip = this.drift ? st.driftGrip : st.grip;
    if (st.trait === 'glide') {
      // the Manta: one pace for every direction, so it keeps the course it had whatever you look at
      const k =
        this.burst > 0
          ? 5
          : this.drift
            ? st.driftGrip
            : this.boosting
              ? st.surge
              : !wf && !ws
                ? st.coast
                : wf * f + ws * s < 0
                  ? FLIGHT.airbrake
                  : st.thrust;
      f = damp(f, wf, k, dt);
      s = damp(s, ws, k, dt);
      u = damp(u, 0, k, dt);
    } else if (st.trait === 'planted') {
      // the Scarab: its engine winds up while the stick is held, so it creeps and then charges, along or across, and it skids
      // to a stop when the stick is let go. Boost has it wound up at once
      // (easing the stick back a little only eases the speed back, or an unsteady thumb would keep slamming the brakes)
      const held = Math.abs(wf) + Math.abs(ws) > 0.05 * top;
      this.revs = clamp(this.revs + dt * (push ? 4 : held ? 1 / FLIGHT.windUp : -1 / FLIGHT.windDown), 0, 1);
      const lug = lerp(FLIGHT.lug[0], FLIGHT.lug[1], this.revs * this.revs),
        pace = (want: number, has: number, go: number, stop: number) =>
          !want || want * has < 0 ? stop : Math.abs(want) > Math.abs(has) ? go * lug : FLIGHT.ease;
      f = damp(f, wf, this.burst > 0 ? 5 : this.boosting ? st.surge : pace(wf, f, st.thrust, st.coast), dt);
      s = damp(s, ws, this.drift ? grip : pace(ws, s, FLIGHT.heave, FLIGHT.halt), dt);
      u = damp(u, 0, grip, dt);
    } else {
      f = damp(f, wf, this.burst > 0 ? 5 : this.boosting ? st.surge : braking ? FLIGHT.brake : wf > 0 ? st.thrust : wf < 0 ? st.thrust * 1.2 : st.coast, dt);
      s = damp(s, ws, grip, dt);
      u = damp(u, 0, grip, dt);
    }
    this.climb = damp(this.climb, wu, 5, dt);
    const air = w.draftAt(p.x, p.y, p.z),
      sinking = wf * sp + wu < -6; // point down or hold the down key and the wind lets go
    this.lift = damp(this.lift, air * CFG.draft * (sinking ? 0.15 : 1), air ? 3 : 1.6, dt);
    if (air) this.boost = Math.min(st.cell, this.boost + dt * 0.5);
    this.accel = damp(this.accel, (f - f0) / dt, 8, dt);
    // most of a scrubbed slide is fed back into forward speed, so hard turns stay fast
    if (wf > 0 && f > 5 && st.trait !== 'glide') {
      const slide = Math.max(0, s0 * s0 - s * s) + Math.max(0, u0 * u0 - u * u);
      f = Math.min(Math.sqrt(f * f + slide * 0.8), Math.max(f0, 80));
    }
    f = Math.min(f, 98);
    v.x = -S * cp * f + C * s + S * sp * u;
    v.y = sp * f + cp * u + this.climb + this.lift;
    v.z = -C * cp * f - S * s + C * sp * u;
    // the hull swings round to follow the view
    this.yawRate = clamp(wrapAngle(yaw - this.yaw) * 13, -9, 9);
    this.yaw += this.yawRate * dt;
    this.nose = damp(this.nose, inp.pitch * 0.85, 12, dt);
    p.x += v.x * dt;
    p.z += v.z * dt;
    // soft wall at the edge of the archipelago
    const cz = p.z - CFG.middle,
      R = len(p.x, cz);
    if (R > CFG.bounds) {
      const nx = p.x / R,
        nz = cz / R,
        o = R - CFG.bounds;
      v.x -= nx * o * 7 * dt;
      v.z -= nz * o * 7 * dt;
      const vn = v.x * nx + v.z * nz;
      if (o > 16 && vn > 0) {
        v.x -= vn * nx;
        v.z -= vn * nz;
      }
    }
    // height: free between a cushion over whatever is below (looking ahead, so slopes are climbed before they arrive) and the ceiling
    const g0 = w.ground(p.x, p.z, p.y),
      g1 = w.ground(p.x + v.x * 0.16, p.z + v.z * 0.16, p.y),
      g2 = w.ground(p.x + v.x * 0.32, p.z + v.z * 0.32, p.y),
      low = Math.max(g0, g1, g2 - 0.6) + CFG.hover + Math.sin(TIME.value * 2.1) * 0.14 + Math.sin(TIME.value * 3.7 + 1) * 0.05,
      gap = p.y - low,
      sink = Math.min(-gap * 7, 45);
    this.g = g0;
    if (v.y < sink) {
      v.y = gap < 0 ? damp(v.y, sink, 15, dt) : sink;
    } else if (gap < 1.6 && wf * sp + wu < 1.5 && v.y < 4) v.y = damp(v.y, -gap * 5, 6, dt); // settles onto the cushion and rides it
    if (gap < 8 && this.climb < 0) this.climb = clamp(v.y, this.climb, 0); // the ground takes the fall out of the down key
    v.y = Math.min(v.y, Math.max((w.lid - p.y) * 4, -20));
    p.y += v.y * dt;
    this.underside();
    if (p.y < g0 + 0.9) {
      p.y = g0 + 0.9;
      if (v.y < 0) v.y = 0;
    }
    this.slope = damp(this.slope, Math.atan2(g1 - g0, Math.max(len(v.x, v.z) * 0.16, 3)) * smooth(7, 1.5, gap), 7, dt);
    this.speed = v.length();
    // solid ruins
    for (const c of w.colliders) {
      if (this.phased || p.y > c.top + 1.2 || p.y < c.low) continue;
      const dx = p.x - c.x,
        dz = p.z - c.z,
        rr = c.r + 1.3,
        d2 = dx * dx + dz * dz;
      if (d2 < rr * rr) {
        if (p.y > c.top - 0.6) {
          // came down on top of it
          p.y = c.top + 1.2;
          if (v.y < 0) v.y = 0;
          continue;
        }
        c.nm = 2;
        const d = Math.sqrt(d2) || 1,
          nx = dx / d,
          nz = dz / d;
        p.x = c.x + nx * rr;
        p.z = c.z + nz * rr;
        this.repel(nx, 0, nz, 0.3);
      } else if (d2 < 460 && this.speed > 12 && p.y < c.top) {
        // hull field: a light nudge past pillars you'd only clip
        const L = len(v.x, v.z) || 1,
          ux = v.x / L,
          uz = v.z / L,
          al = -dx * ux - dz * uz,
          lat = -dx * uz + dz * ux; // where the pillar sits: positive is to the left of the flight path
        if (al > 0 && Math.abs(lat) < c.r + 3.2) {
          const q = (Math.sign(lat) || 1) * (1 - al / 22) * 34 * dt;
          v.x -= uz * q;
          v.z += ux * q;
        }
      }
    }
    if (!this.phased) this.sunGate();
    this.fwd = -v.x * S * cp + v.y * sp - v.z * C * cp;
    this.side = v.x * C - v.z * S;
    this.rise = v.x * S * sp + v.y * cp + v.z * C * sp;
    this.speed = v.length();
    this.hurt = Math.max(0, this.hurt - dt);
    this.safe = Math.max(0, this.safe - dt);
    this.parryT = Math.max(0, this.parryT - dt);
    this.phaseT = Math.max(0, this.phaseT - dt);
    this.boostCd -= dt;
    this.rollT = Math.max(0, this.rollT - dt);
    this.rollCd -= dt;
    this.fireT -= dt;
    if (st.trick === 'rewind' && (this.pastT -= dt) <= 0) {
      this.pastT = 0.1;
      const i = (this.pastN % 20) * 4;
      p.toArray(this.past, i);
      this.past[i + 3] = this.hull;
      this.pastN++;
    }
    this.lureT = Math.max(0, this.lureT - dt);
    if (this.lureT > 0) {
      this.mark.copy(this.lure);
      this.markV.set(0, 0, 0);
    } else {
      this.mark.copy(this.pos);
      this.markV.copy(this.vel);
      this.decoy.visible = false;
    }
  }
  /** Rock overhead and the walls of the shaft. The islands are as solid from below as from above. */
  underside() {
    const w = this.world,
      p = this.pos,
      v = this.vel;
    for (const isl of w.islands) {
      if (!isl.hole) continue;
      const dx = p.x - isl.x,
        dz = p.z - isl.z,
        d = len(dx, dz),
        wall = isl.hole - 1.5;
      if (d < wall || d > isl.hole + 5 || p.y > isl.base + isl.rise * 0.4 || p.y < isl.base - isl.depth * 0.9) continue;
      p.x = isl.x + (dx / d) * wall;
      p.z = isl.z + (dz / d) * wall;
      this.repel(-dx / d, 0, -dz / d, 0.3);
      return;
    }
    const top = w.roof(p.x, p.z, p.y),
      room = top - 1.8 - p.y;
    if (room > 6) return;
    if (room > 0) {
      if (v.y > room * 8) v.y = room * 8;
      return;
    }
    // touching: slide along the slope of the rock
    const slope = (x: number, z: number) => {
      const h = w.roof(x, z, p.y);
      return h < 1e4 ? h - top : 0;
    };
    p.y += Math.max(room, -1.2);
    const nx = slope(p.x + 1, p.z),
      nz = slope(p.x, p.z + 1),
      L = len(nx, 1, nz);
    this.repel(nx / L, -1 / L, nz / L, 0.3);
    if (this.climb > 0) this.climb = Math.min(this.climb, Math.max(v.y, 0));
    if (this.lift > 0) this.lift = Math.min(this.lift, Math.max(v.y, 0));
  }
  /** The great ring is solid stone all the way round, apart from its broken crown. */
  sunGate() {
    const G = this.world.gate,
      p = this.pos,
      dz = p.z - G.z,
      deep = GATE.depth - Math.abs(dz);
    if (deep <= 0) return;
    const dx = p.x - G.x,
      dy = p.y - G.y,
      r = len(dx, dy) || 1,
      off = r - GATE.R,
      thick = GATE.half - Math.abs(off);
    if (thick <= 0 || (dy > 0 && Math.abs(dx) < dy * GATE.crown)) return;
    if (deep < thick) {
      const n = Math.sign(dz) || 1;
      p.z = G.z + n * GATE.depth;
      this.repel(0, 0, n, 0.3);
    } else {
      const n = Math.sign(off) || 1;
      p.x += (dx / r) * n * thick;
      p.y += (dy / r) * n * thick;
      this.repel((dx / r) * n, (dy / r) * n, 0, 0.3);
    }
  }
  /** Contact with something solid; the normal points away from it. Under 45 degrees the hull slides along and scrapes, steeper is a real crash. */
  repel(nx: number, ny: number, nz: number, k: number) {
    const v = this.vel,
      vn = v.x * nx + v.y * ny + v.z * nz;
    if (vn >= 0) return;
    const speed = v.length();
    if (speed > GLANCE.minSpeed && -vn / speed < Math.sin((GLANCE.angle * Math.PI) / 180)) {
      const tx = v.x - vn * nx,
        ty = v.y - vn * ny,
        tz = v.z - vn * nz,
        q = (speed * GLANCE.keep) / (len(tx, ty, tz) || 1);
      v.set(tx * q + nx * 0.9, ty * q + ny * 0.9, tz * q + nz * 0.9); // all the speed goes into the slide
      this.scrape = 1;
      this.onScrape(nx, nz, clamp(speed / 60, 0.2, 1), clamp((-vn / speed) * 1.6, 0.15, 1));
      return;
    }
    v.x -= 1.45 * vn * nx;
    v.y -= 1.45 * vn * ny;
    v.z -= 1.45 * vn * nz;
    if (vn < -10) this.damage(clamp((-vn - 8) * k, 3, 8), nx, nz);
  }

  /** Where to draw the hull: the last physics tick plus the unspent slice of time. */
  settle() {
    this.view.copy(this.pos).addScaledVector(this.vel, this.ahead);
    this.viewYaw = this.yaw + this.yawRate * this.ahead;
  }
  /** Visual pose, thrusters, trail. dt = sim time, so hitstop freezes it too. */
  pose(dt: number) {
    const lat = clamp(this.yawRate, -2.6, 2.6) * clamp(this.fwd / 40, 0.15, 1.4);
    this.roll = damp(
      this.roll,
      lat * 0.19 + this.steer * (this.st.trait === 'stoop' ? FLIGHT.roll : 0.26) + (this.drift ? Math.sign(this.steer) * 0.12 : 0),
      8,
      dt,
    );
    this.pitch = damp(this.pitch, clamp(this.accel * 0.0062, -0.24, 0.22) + this.slope * 0.6 + this.nose, 9, dt);
    this.boostVis = damp(this.boostVis, this.boosting ? 1 : this.burst > 0 ? 0.8 + this.burstPow * 0.5 : 0, 9, dt);
    this.driftVis = damp(this.driftVis, this.drift ? 1 : 0, 8, dt);
    this.recoil = damp(this.recoil, 0, 16, dt);
    this.flash = damp(this.flash, 0, 9, dt);
    this.settle();
    this.root.position.copy(this.view);
    this.root.rotation.set(
      this.pitch + Math.sin(TIME.value * 1.3) * 0.012 + this.recoil * 0.02,
      this.viewYaw + this.driftVis * Math.sign(this.steer) * 0.1,
      this.roll +
        Math.sin(TIME.value * 1.7) * 0.015 +
        (this.rollT > 0 ? this.rollDir * TAU * smooth(0, 1, 1 - this.rollT / CFG.rollTime) : 0),
    );
    this.bubble.mesh.position.copy(this.view);
    if (this.parryT <= 0 && this.bubble.up) this.bubble.drop();
    this.bubble.update(dt);
    const ph = clamp(this.phaseT / 0.14, 0, 1);
    this.plate.visible = this.plated && !this.dead;
    this.plate.material.opacity = 0.3 + 0.12 * Math.sin(TIME.value * 30) + this.flash * 0.6;
    this.decoyU.uA.value = damp(this.decoyU.uA.value, this.lureT > 0 ? 1.3 : 0, 9, dt);
    this.paint.emissive.setRGB(1 - ph * 0.45, 1 - ph * 0.75, 1);
    this.paint.emissiveIntensity = Math.max(this.flash * 0.9, ph * 0.55);
    const pw = clamp(this.speed / this.st.cruise, 0, 1);
    // colour story: the ship's own aether at cruise, white-gold as drift charge fills, coral-gold on burst
    const h = this.burst > 0 ? 1 : this.charge,
      [gr, gg, gb] = this.st.glow,
      r = lerp(gr, 3.2, h),
      g = lerp(gg, 1.75, h),
      b = lerp(gb, 0.5, h),
      k = 0.55 + pw * 0.35 + this.boostVis * 0.55;
    this.glow.color.setRGB(r * k * 0.72 + 0.1, g * k * 0.72 + 0.1, b * k * 0.72 + 0.1);
    for (const p of this.pods) {
      p.grp.rotation.set(-this.accel * 0.004 - this.boostVis * 0.05, this.steer * 0.42, 0);
      p.fm.uniforms.uL.value = 0.9 + pw * 1.8 + this.boostVis * 3 + this.driftVis * 0.7;
      p.fm.uniforms.uC.value.setRGB(r * k, g * k, b * k);
    }
    this.lamp.color.setRGB(clamp(r / 3, 0, 1), clamp(g / 3, 0, 1), clamp(b / 3, 0, 1));
    this.lamp.intensity = 5 + pw * 3 + this.boostVis * 14;
    const m = this.motion;
    m.t = TIME.value;
    m.dt = dt;
    m.pace = pw;
    m.boost = this.boostVis;
    m.steer = this.steer;
    m.drift = this.driftVis;
    m.turn = damp(m.turn, clamp(this.yawRate, -3, 3), 6, dt);
    m.rise = damp(m.rise, clamp(this.vel.y / 38, -1, 1), 5, dt);
    this.body.flex(m);
    const g0 = this.g;
    this.project();
    const pu = this.pool.material.uniforms;
    pu.uH.value = damp(pu.uH.value, clamp((this.view.y - g0 - 1.6) / 5, 0, 1), 12, dt);
    pu.uC.value.setRGB(r, g, b).multiplyScalar(0.055 + this.boostVis * 0.13);
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) this.vent[i].set(0, 0, 0.25).applyMatrix4(this.pods[i].grp.matrixWorld);
    this.muzzle[0].set(-this.gunAt[0], this.gunAt[1], this.gunAt[2]).applyMatrix4(this.root.matrixWorld);
    this.muzzle[1].set(this.gunAt[0], this.gunAt[1], this.gunAt[2]).applyMatrix4(this.root.matrixWorld);
    const fill = this.boost / this.st.cell,
      au = this.arcU;
    au.uFill.value = damp(au.uFill.value, fill, 14, dt);
    this.burst > 0 || this.charge > 0.95
      ? au.uC.value.setRGB(2.6, 1.6, 0.5)
      : fill < 0.2
        ? au.uC.value.setRGB(2.2, 0.5, 0.5)
        : au.uC.value.setRGB(0.45, 1.9, 1.7);
    au.uShow.value = 0.8 + this.boostVis * 0.5;
    this.tr = r;
    this.tg = g;
    this.tb = b;
    this.pw = pw;
  }
  /** Wingtip ribbons carry the Flow colour: cyan at 1x, gold at 5x, magenta at 8x. */
  trail(dt: number, cam: THREE.Vector3) {
    const a = this.dead ? 0 : smooth(6, 44, this.speed) * 0.34 + this.boostVis * 0.26 + this.driftVis * 0.2,
      f = this.flow,
      hot = clamp((f - 5) / 3, 0, 1),
      k = clamp((f - 1) / 4, 0, 1);
    const r = lerp(lerp(0.28, 2.6, k), 2.7, hot),
      g = lerp(lerp(1.85, 1.5, k), 0.3, hot),
      b = lerp(lerp(1.75, 0.35, k), 2.1, hot);
    for (let i = 0; i < 2; i++) this.trails[i].update(dt, this.vent[i], r, g, b, a, cam);
  }
  /** Damage you can see: smoke from the vents below 30%, with sparks jumping off the hull. */
  distress(dt: number) {
    if (this.dead || this.hull > this.st.hull * 0.3) return;
    const bad = 1 - this.hull / (this.st.hull * 0.3);
    this.smoke += dt * (16 + bad * 22);
    while (this.smoke > 1) {
      this.smoke--;
      const v = this.vent[(Math.random() * 2) | 0],
        d = rand(0.05, 0.1);
      this.fx.puff(
        lerp(v.x, this.pos.x, rand(0.8)),
        v.y + rand(0.1, 0.5),
        lerp(v.z, this.pos.z, rand(0.8)),
        this.vel.x * 0.35 + rand(-1, 1),
        rand(2, 5),
        this.vel.z * 0.35 + rand(-1, 1),
        rand(0.5, 0.95),
        rand(0.22, 0.5),
        d,
        d * 0.9,
        d * 1.2,
      );
      if (Math.random() < 0.5)
        this.fx.spark(
          this.pos.x + rand(-1, 1),
          this.pos.y + 0.4,
          this.pos.z + rand(-1, 1),
          this.vel.x * 0.6 + rand(-9, 9),
          rand(3, 11),
          this.vel.z * 0.6 + rand(-9, 9),
          rand(0.2, 0.5),
          rand(0.05, 0.1),
          4,
          rand(1, 2.4),
          0.5,
          18,
          1,
        );
    }
  }
}

/* =====================================================================
   ENERGY SHIELD
   ===================================================================== */
export class EnergyShield {
  size: THREE.Vector3;
  head: number;
  up: boolean;
  pop: number;
  power: number;
  mesh: Prop;
  hits: Float32Array[];

  /** Every shield of one mesh density shares a single instanced draw. */
  static batch(scene: THREE.Scene, geo: THREE.BufferGeometry, max: number) {
    return new PropBatch(scene, geo, shieldMaterial(), max, {
      order: 3,
      data: { aTint: 4, aImp0: 4, aImp1: 4, aImp2: 4, aImp3: 4 },
    });
  }
  constructor(batch: PropBatch, color: RGB, sx: number, sy = sx) {
    this.size = new THREE.Vector3(sx, sy, sx);
    this.head = 0;
    this.up = true;
    this.pop = 0;
    this.power = 1;
    this.mesh = batch.add();
    this.mesh.data.aTint.set([...color, 1]);
    this.hits = [this.mesh.data.aImp0, this.mesh.data.aImp1, this.mesh.data.aImp2, this.mesh.data.aImp3];
    for (const h of this.hits) h.set([0, 1, 0, -99]);
    this.mesh.scale.copy(this.size);
  }
  /** World-space impact point -> direction on the shell, so the flare stays glued to the hit even while the target moves. */
  hit(x: number, y: number, z: number) {
    const m = this.mesh.position,
      d = this.size;
    _v1.set((x - m.x) / d.x, (y - m.y) / d.y, (z - m.z) / d.z).normalize();
    const h = this.hits[this.head++ & 3];
    h[0] = _v1.x;
    h[1] = _v1.y;
    h[2] = _v1.z;
    h[3] = TIME.value;
  }
  raise() {
    this.up = true;
    this.pop = 0;
    this.power = 1;
    this.mesh.visible = true;
    for (const h of this.hits) h[3] = -99;
    this.update(0);
  }
  drop() {
    this.up = false;
    this.pop = 1;
  }
  hide() {
    this.up = false;
    this.pop = 0;
    this.mesh.visible = false;
  }
  update(dt: number) {
    if (!this.mesh.visible) return;
    if (!this.up) {
      this.pop -= dt * 3.4;
      if (this.pop <= 0) {
        this.mesh.visible = false;
        return;
      }
    }
    const q = this.up ? 0 : 1 - this.pop;
    this.mesh.scale.copy(this.size).multiplyScalar(1 + q * 0.75);
    this.mesh.data.aTint[3] = this.up ? this.power : 3.2 * this.pop * this.pop;
  }
}

/* =====================================================================
   CORRUPTION CRYSTALS
   ===================================================================== */
export class CrystalField {
  world: WorldBuilder;
  list: Crystal[];
  heal!: Float32Array;

  constructor(scene: THREE.Scene, world: WorldBuilder, fx: VFXPool, shields: PropBatch) {
    this.world = world;
    this.list = [];
    // shell: 20 faceted obsidian plates pulled apart around a glowing core
    const ico = new THREE.IcosahedronGeometry(1, 0),
      P = ico.attributes.position,
      pos: number[] = [],
      dir: number[] = [],
      a = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
      rng = seeded(77);
    for (let i = 0; i < P.count; i += 3) {
      for (let k = 0; k < 3; k++) {
        a[k].fromBufferAttribute(P, i + k);
        a[k].y *= 1.75;
        a[k].multiplyScalar(2.15);
      }
      const c = a[0]
          .clone()
          .add(a[1])
          .add(a[2])
          .multiplyScalar(1 / 3),
        n = c.clone().normalize(),
        out = a.map(v => c.clone().lerp(v, 0.93)),
        inn = a.map(v => c.clone().lerp(v, 0.62).multiplyScalar(0.66)),
        tip = c.clone().addScaledVector(n, 0.22 + rng() * 0.5);
      const T = (p: THREE.Vector3, q: THREE.Vector3, r: THREE.Vector3) => {
        for (const v of [p, q, r]) {
          pos.push(v.x, v.y, v.z);
          dir.push(n.x, n.y, n.z);
        }
      };
      for (let k = 0; k < 3; k++) {
        const m = (k + 1) % 3;
        T(out[k], out[m], tip);
        T(out[m], out[k], inn[k]);
        T(out[m], inn[k], inn[m]);
      }
      T(inn[0], inn[2], inn[1]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aDir', new THREE.Float32BufferAttribute(dir, 3));
    planarUV(g, SURFACE.obsidian.scale);
    g.computeVertexNormals();
    const core = new THREE.IcosahedronGeometry(1.25, 0);
    core.scale(1, 1.75, 1);
    const beamG = new THREE.CylinderGeometry(0.6, 0.9, 250, 8, 1, true);
    beamG.translate(0, 35, 0); // reaches down as well, so the high ones can be seen from below
    const sat = new THREE.OctahedronGeometry(0.8, 0);
    sat.scale(0.7, 1.6, 0.7);
    const satM = surfaceMaterial('obsidian', { color: 0x1b1030, emissive: 0xff2a66, emissiveIntensity: 0.5, envMapIntensity: 2 });
    // cracked shells lose plates and splay open; every crystal carries its own open / crack / hit values
    const shellM = surfaceMaterial(
      'obsidian',
      { color: 0x1a1030, envMapIntensity: 2.3 },
      s => {
        s.vertexShader =
          'attribute vec3 aDir, aState; varying float vIn, vHit;\n' +
          s.vertexShader.replace(
            '#include <begin_vertex>',
            `
              float plate = fract(sin(dot(aDir, vec3(12.99,78.23,37.72)))*43758.5);
              float gone = step(plate, aState.y*.42);
              vec3 transformed = position*(1.-gone) + aDir*(aState.x + aState.y*(.35+plate*1.5));
              vIn = 1.-smoothstep(1.45,2.05,length(position/vec3(1.,1.75,1.)));
              vHit = aState.z;
            `,
          );
        s.fragmentShader =
          'varying float vIn, vHit;\n' +
          s.fragmentShader.replace(
            '#include <emissivemap_fragment>',
            'totalEmissiveRadiance += vec3(2.4,.16,.62)*vIn*vIn*1.3 + vec3(1.6,.8,1.)*vHit;',
          );
      },
      'crystal',
    );
    const beamM = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: { uTime: TIME },
      vertexShader: `
        varying float vY;
        varying vec3 vN,vV;
        varying float vD;
        void main(){
          vY=abs(position.y)/160.;
          vec4 m=modelViewMatrix*instanceMatrix*vec4(position,1.);
          vN=normalize(normalMatrix*normal);
          vV=normalize(-m.xyz);
          vD=length(m.xyz);
          gl_Position=projectionMatrix*m;
        }
      `,
      fragmentShader: `
        uniform float uTime;
        varying float vY,vD;
        varying vec3 vN,vV;
        void main(){
          float f=abs(dot(normalize(vN),normalize(vV)));
          float s=.75+.25*sin(vY*70.-uTime*5.);
          gl_FragColor=vec4(vec3(1.5,.22,.52)*pow(max(1.-vY,0.),2.2)*f*s*(.35+.65*smoothstep(8.,70.,vD))*exp(-vD*.0012),1.);
        }
      `,
    });
    const max = CRYSTALS.length,
      shells = new PropBatch(scene, g, shellM, max, { shadow: true, data: { aState: 3 } }),
      cores = new PropBatch(scene, core, new THREE.MeshBasicMaterial(), max, { tint: true }),
      beams = new PropBatch(scene, beamG, beamM, max),
      guardsAll = CRYSTALS.reduce((n, c) => n + c[2], 0),
      sats = new PropBatch(scene, sat, satM, guardsAll, { shadow: true });
    CRYSTALS.forEach(([x, z, guards, roam, under, fly], i) => {
      const ground = fly ?? world.ground(x, z, under),
        grp = new THREE.Object3D(),
        beam = beams.add(grp);
      beam.position.y = 2;
      this.list.push({
        kind: 'crystal',
        i,
        grp,
        shell: shells.add(grp),
        core: cores.add(grp),
        sats: Array.from({ length: guards }, () => sats.add()),
        home: [x, z],
        base: ground,
        roam,
        pos: new THREE.Vector3(),
        alive: true,
        cracked: false,
        hold: 0,
        hit: 0,
        crack: 0,
        spin: 0,
        sh: 0,
        phase: i * 1.7,
        blight: fly === undefined,
        dormant: false,
        shield: i !== 0 && i !== CANYON ? new EnergyShield(shields, [1.35, 0.3, 0.95], 4.1, 5.6) : null,
      });
    });
    this.blight(scene);
    this.reset();
  }
  /** Corrupted ground around each fixed crystal, all in one mesh. Every patch heals on its own when its crystal breaks. */
  blight(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry(),
      n = 7,
      seg = 40,
      p = [],
      uv = [],
      who = [],
      id = [];
    for (const c of this.list) {
      if (!c.blight) continue;
      const base = p.length / 3,
        [x, z] = c.home;
      for (let i = 0; i <= n; i++)
        for (let j = 0; j <= seg; j++) {
          const a = (j / seg) * TAU,
            r = (i / n) * 9,
            px = x + Math.cos(a) * r,
            pz = z + Math.sin(a) * r;
          p.push(px, this.world.ground(px, pz, c.base + 6) + 0.16, pz);
          uv.push((Math.cos(a) * i) / n, (Math.sin(a) * i) / n);
          who.push(c.i);
        }
      for (let i = 0; i < n; i++)
        for (let j = 0; j < seg; j++) {
          const a = base + i * (seg + 1) + j,
            b = a + seg + 1;
          id.push(a, a + 1, b, a + 1, b + 1, b);
        }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aWho', new THREE.Float32BufferAttribute(who, 1));
    g.setIndex(id);
    this.heal = new Float32Array(this.list.length).fill(1);
    const m = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        side: THREE.DoubleSide,
        uniforms: { uTime: TIME, uHeal: { value: this.heal } },
        vertexShader: `
          uniform float uHeal[${this.list.length}];
          attribute float aWho;
          varying vec2 v;
          varying float uA;
          void main(){
            v=uv;
            uA=uHeal[int(aWho+.5)];
            gl_Position=uA<=-.6 ? vec4(2.,2.,2.,1.) : projectionMatrix*modelViewMatrix*vec4(position,1.); // healed patches fold away
          }
        `,
        fragmentShader: `
          ${GL_NOISE}
          uniform float uTime;
          varying vec2 v;
          varying float uA;
          void main(){
            float r=length(v), n=fbm(v*5.+3.);
            float m=smoothstep(uA, uA-.35, r+(n-.5)*.7);
            float cr=1.-smoothstep(0.,.05,abs(fbm(v*6.5+9.)-.5));
            vec3 c=mix(vec3(.05,.02,.09), vec3(2.2,.14,.55)*(.7+.3*sin(uTime*2.6-r*6.)), cr*(1.-r));
            gl_FragColor=vec4(c, m*.86);
          }
        `,
      }),
    );
    m.frustumCulled = false;
    m.renderOrder = 1;
    scene.add(m);
  }
  reset() {
    for (const c of this.list) {
      this.kill(c);
      c.dormant = true;
      this.heal[c.i] = 1;
    }
  }
  /** Brings up the crystals of one half of the run: 1 the canyon, 2 the islands and sky. */
  wake(half: 1 | 2) {
    for (const c of this.list) {
      if (c.i < CANYON !== (half === 1)) continue;
      c.dormant = false;
      c.alive = true;
      c.cracked = false;
      c.hold = 0;
      c.spin = 0;
      c.crack = 0;
      c.sh = c.shield ? CFG.crystalShield : 0;
      if (c.shield) c.shield.raise();
      c.hit = 0;
      c.grp.visible = true;
      for (const s of c.sats) s.visible = true;
    }
    this.update(0);
  }
  get left() {
    let n = 0;
    for (const c of this.list) if (c.alive) n++;
    return n;
  }
  kill(c: Crystal) {
    c.alive = false;
    if (c.shield) c.shield.hide();
    c.grp.visible = false;
    for (const s of c.sats) s.visible = false;
  }
  update(dt: number) {
    const t = TIME.value;
    for (const c of this.list) {
      if (c.blight && !c.alive && !c.dormant) this.heal[c.i] = Math.max(-0.6, this.heal[c.i] - dt * 1.3);
      if (!c.alive) continue;
      const a = t * 0.5 + c.phase,
        x = c.home[0] + Math.cos(a) * c.roam,
        z = c.home[1] + Math.sin(a) * c.roam;
      c.pos.set(x, c.base + 4.6 + Math.sin(t * 1.3 + c.phase) * 0.35, z);
      c.grp.position.copy(c.pos);
      if (c.shield) {
        c.shield.mesh.position.copy(c.pos);
        c.shield.update(dt);
      }
      c.hit = damp(c.hit, 0, 11, dt);
      const beat = Math.pow(0.5 + 0.5 * Math.sin(t * 3.1 + c.phase), 3),
        wound = c.cracked ? 1 : 0;
      c.hold = Math.max(0, c.hold - dt);
      c.crack = damp(c.crack, wound, 16, dt);
      c.spin += dt * (0.55 + wound * 9);
      c.shell.rotation.y = t * 0.55 + c.phase;
      c.core.rotation.set(wound * c.spin * 0.35, c.spin + c.phase, 0);
      const state = c.shell.data.aState;
      state[0] = 0.05 + beat * 0.14 + wound * 0.18 + c.hit * 0.35;
      state[1] = c.crack;
      state[2] = c.hit;
      const k = 1.5 + beat * 1.5 + wound * 1.4 + c.hit * 4;
      c.core.tint.setRGB(1.25 * k, 0.12 * k + c.hit * 2, 0.36 * k + c.hit * 2);
      c.core.scale.setScalar(0.86 + beat * 0.1 + c.crack * 0.34);
      c.shell.scale.setScalar(1 + c.hit * 0.07);
      for (let i = 0; i < c.sats.length; i++) {
        const q = t * 1.15 + (i / c.sats.length) * TAU + c.phase,
          s = c.sats[i];
        s.position.set(c.pos.x + Math.cos(q) * 7.4, c.pos.y - 1.3 + Math.sin(t * 2 + i * 2) * 0.5, c.pos.z + Math.sin(q) * 7.4);
        s.rotation.set(t * 1.4 + i, t * 2, 0);
      }
    }
  }
}
/* =====================================================================
   SENTINEL DRONES + PLASMA ORBS
   ===================================================================== */
/** One Sentinel Drone: patrols its crystal, then tracks, locks and fires with a full 1.2 s of warning. */
export class SentinelDrone {
  readonly kind = 'drone';
  i: number;
  home: number;
  orbit: Orbit;
  dir: number;
  pos: THREE.Vector3;
  aim: THREE.Vector3;
  eyeW: THREE.Vector3;
  cue: Cue | null;
  grp: THREE.Object3D;
  rotor: THREE.Object3D;
  hull: Prop;
  blades: Prop[];
  eye: Prop;
  lm: THREE.ShaderMaterial;
  laser: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  shield: EnergyShield;
  alive = false;
  hp = 0;
  sh = 0;
  hit = 0;
  t = 0;
  open = 0;
  ang = 0;
  locked = false;
  state!: 'patrol' | 'charge';
  cool = 0;
  pan = 0;

  constructor(scene: THREE.Scene, kit: DroneKit, home: number, i: number, orbit: Orbit) {
    this.i = i;
    this.home = home;
    this.orbit = orbit;
    this.dir = i % 2 ? 1 : -1;
    this.pos = new THREE.Vector3();
    this.aim = new THREE.Vector3();
    this.eyeW = new THREE.Vector3();
    this.cue = null;
    this.grp = new THREE.Object3D();
    this.rotor = new THREE.Object3D();
    this.grp.add(this.rotor);
    this.hull = kit.hulls.add(this.grp);
    this.blades = Array.from({ length: 4 }, () => kit.blades.add(this.rotor));
    this.eye = kit.eyes.add(this.grp);
    this.eye.position.z = 0.86;
    this.lm = sightlineMaterial();
    this.laser = new THREE.Mesh(kit.laserG, this.lm);
    this.laser.frustumCulled = false;
    this.laser.visible = false;
    this.laser.renderOrder = 2;
    scene.add(this.laser);
    this.shield = new EnergyShield(kit.shields, [1.9, 0.62, 0.22], 2.7);
  }
  reset(crystal: Crystal) {
    this.relax(1 + this.i * 0.35);
    this.alive = true;
    this.hp = CFG.droneHP;
    this.sh = CFG.droneShield;
    this.hit = 0;
    this.t = 0;
    this.open = 0;
    this.ang = this.i * 1.9;
    this.locked = false;
    this.grp.visible = true;
    this.shield.raise();
    this.pos.set(
      crystal.pos.x + Math.cos(this.ang) * this.orbit.R,
      crystal.pos.y + this.orbit.h,
      crystal.pos.z + Math.sin(this.ang) * this.orbit.R,
    );
  }
  relax(cool: number) {
    this.state = 'patrol';
    this.cool = cool;
    this.laser.visible = false;
    if (this.cue) {
      this.cue.stop();
      this.cue = null;
    }
  }
  fall() {
    this.alive = false;
    this.grp.visible = false;
    this.shield.hide();
    this.relax(9);
  }
  update(dt: number, skiff: PlayerSkiff | null, live: boolean, squad: SentinelSquad) {
    this.shield.update(dt);
    if (!this.alive) return;
    const c = squad.crystals.list[this.home],
      busy = this.state === 'charge';
    this.ang += dt * this.dir * (busy ? 0.12 : 0.42);
    const t = TIME.value,
      tx = c.pos.x + Math.cos(this.ang) * this.orbit.R,
      tz = c.pos.z + Math.sin(this.ang) * this.orbit.R,
      ty = c.pos.y + this.orbit.h + Math.sin(t * 1.4 + this.i * 2) * 0.6;
    this.pos.set(damp(this.pos.x, tx, 3, dt), damp(this.pos.y, ty, 3, dt), damp(this.pos.z, tz, 3, dt));
    this.hit = damp(this.hit, 0, 10, dt);
    const dist = skiff ? this.pos.distanceTo(skiff.mark) : 999,
      sees = live && skiff && !skiff.dead && dist < CFG.droneRange;
    this.cool -= dt;
    // face the skiff when it's near, otherwise look along the patrol
    if (busy) _v2.copy(this.aim);
    else if (sees) _v2.copy(skiff.mark);
    else _v2.set(this.pos.x - Math.sin(this.ang) * this.dir, this.pos.y, this.pos.z + Math.cos(this.ang) * this.dir);
    _m1.lookAt(_v2, this.pos, UP);
    _q1.setFromRotationMatrix(_m1);
    this.grp.quaternion.slerp(_q1, 1 - Math.exp(-(busy ? 14 : 5) * dt));
    this.grp.position.copy(this.pos);
    this.shield.mesh.position.copy(this.pos);
    this.shield.power = 1 + this.hit * 0.8;
    if (!busy) {
      if (sees && dist > 24 && this.cool <= 0 && squad.charging < CFG.maxCharging) {
        squad.charging++;
        this.state = 'charge';
        this.t = 0;
        this.locked = false;
        this.aim.copy(skiff.mark);
        this.pan = squad.panOf(this, skiff);
        this.cue = squad.audio.charge(clamp(1.15 - dist / 120, 0.25, 1) * 0.2, this.pan);
        squad.onCharge();
      }
    } else {
      this.t += dt;
      if (!live || !skiff || skiff.dead || dist > CFG.droneRange * 1.5) this.relax(1);
      else if (this.t < CFG.lockAt)
        this.aim.copy(skiff.mark); // tracking: the beam rides the hull
      else if (!this.locked) {
        this.locked = true;
        squad.intercept(this.eyeW, skiff, CFG.charge - CFG.lockAt, this.aim);
      } // locked: it commits, so turning now dodges
      if (this.state === 'charge' && this.t >= CFG.charge) {
        squad.fire(this, dist);
        this.relax(rand(2.1, 3.1));
        this.hit = 0.6;
      }
    }
    const k = this.state === 'charge' ? clamp(this.t / CFG.charge, 0, 1) : 0;
    this.open = damp(this.open, k, 12, dt);
    this.rotor.rotation.z += dt * (1.1 + this.open * 13) * this.dir;
    for (let i = 0; i < 4; i++) {
      const b = this.blades[i],
        a = (i * Math.PI) / 2,
        R = 1.25 + this.open * 0.55;
      b.position.set(Math.cos(a) * R, Math.sin(a) * R, -0.25 + this.open * 0.5);
      b.rotation.set(0, 0, a);
    }
    const glow = 1.1 + Math.sin(t * 3 + this.i) * 0.25 + k * 3.4 + this.hit * 3;
    this.eye.tint.setRGB(1.5 * glow, 0.42 * glow, 0.12 * glow);
    this.eye.scale.setScalar(1 + k * 0.55);
    this.grp.updateMatrixWorld(true);
    this.eyeW.set(0, 0, 1.3).applyMatrix4(this.grp.matrixWorld);
    if (this.state === 'charge') {
      _v2.copy(this.aim).sub(this.eyeW);
      const L = _v2.length() + (this.locked ? 12 : 0),
        w = lerp(0.95, 0.055, smooth(0, 0.98, k)) + (this.locked ? 0.05 : 0);
      this.laser.visible = true;
      this.laser.position.copy(this.eyeW);
      this.laser.quaternion.setFromUnitVectors(_v1.set(0, 0, 1), _v2.normalize());
      this.laser.scale.set(w, w, L);
      this.lm.uniforms.uK.value = k;
      this.lm.uniforms.uLock.value = this.locked ? 1 : 0;
      this.lm.uniforms.uL.value = L;
      if (Math.random() < dt * 40 * k) {
        const a = rand(TAU),
          e = rand(-1, 1);
        squad.fx.spark(
          this.eyeW.x + Math.cos(a) * 3,
          this.eyeW.y + e * 3,
          this.eyeW.z + Math.sin(a) * 3,
          -Math.cos(a) * 11,
          -e * 11,
          -Math.sin(a) * 11,
          0.26,
          0.07,
          3.4,
          1.1,
          0.3,
          0,
          0,
        );
      }
    }
  }
}
/** The patrol: owns the drones, the shared orb pool, and who may aim when. */
const ORBS = 48;
/** How each enemy's shot is drawn, so you can tell who fired it without seeing them, and without colour: each is a different
    solid that moves its own way and leaves its own kind of trail. A new enemy that shoots gets a new row here, and a sound of
    its own in audio.ts. `size` is across, up and along; `wobble` is how much the surface boils.
      move:  'fly' points along its path, 'roll' spins about its path, 'tumble' turns end over end
      trail: 'glow' loose sparks, 'line' a hard straight thread, 'smoke' dark puffs, 'fling' sparks thrown off sideways,
             'drip' sparks that fall away, 'rings' a fading ring left behind every few metres */
const SHOTS: Record<
  ShotLook,
  { geo: () => THREE.BufferGeometry; tint: RGB; size: RGB; wobble: number; move: 'fly' | 'roll' | 'tumble'; spin: number; trail: string; rate: number }
> = {
  // sentinel: a boiling ball
  orb: { geo: () => new THREE.IcosahedronGeometry(1, 2), tint: [3.4, 0.95, 0.25], size: [1.05, 1.05, 1.05], wobble: 0.16, move: 'fly', spin: 0, trail: 'glow', rate: 85 },
  // flanker: a four-sided spike drawing a straight thread behind it
  needle: { geo: () => new THREE.OctahedronGeometry(1, 0), tint: [3.3, 0.4, 1.5], size: [0.34, 0.34, 2.6], wobble: 0, move: 'fly', spin: 0, trail: 'line', rate: 120 },
  // brute: a lump of rock, end over end, smoking
  slug: { geo: () => new THREE.DodecahedronGeometry(1, 0), tint: [2.3, 0.08, 0.05], size: [1.6, 1.6, 1.6], wobble: 0.03, move: 'tumble', spin: 5, trail: 'smoke', rate: 40 },
  // Gatekeeper: a crescent, wheeling
  fang: { geo: () => new THREE.TorusGeometry(1, 0.2, 4, 10, Math.PI * 1.1), tint: [3, 2.7, 2.2], size: [1.5, 1.5, 1.5], wobble: 0, move: 'roll', spin: 11, trail: 'fling', rate: 45 },
  // Warden's core: a hollow ring, face on, breathing
  disc: { geo: () => new THREE.TorusGeometry(1, 0.17, 5, 22), tint: [1.7, 0.9, 4.2], size: [1.7, 1.7, 1.7], wobble: 0, move: 'fly', spin: 0, trail: 'rings', rate: 9 },
  // its anchors: a caltrop, tumbling slowly, shedding glitter
  shard: { geo: () => new THREE.TetrahedronGeometry(1, 0), tint: [3.5, 2.5, 0.6], size: [1.25, 1.25, 1.25], wobble: 0, move: 'tumble', spin: 2.6, trail: 'drip', rate: 30 },
};
const LOOKS = Object.keys(SHOTS) as ShotLook[];
const _oe = new THREE.Euler(),
  _oq = new THREE.Quaternion(),
  _om = new THREE.Matrix4(),
  _os = new THREE.Vector3();
const _ox = new THREE.Vector3(),
  _oy = new THREE.Vector3(),
  _oz = new THREE.Vector3();
export class SentinelSquad {
  world: WorldBuilder;
  crystals: CrystalField;
  fx: VFXPool;
  audio: AudioEngine;
  kills: number;
  deflects: number;
  list: SentinelDrone[];
  readonly orbs: ObjectPool<PlasmaOrb>;
  /** One batch for each kind of shot. They share the pool, so slot `i` is drawn in one of them and empty in the rest. */
  orbM: Record<ShotLook, THREE.InstancedMesh>;
  threat!: PlasmaOrb | null;
  charging = 0;

  /** Called when any drone starts to aim. */
  onCharge: () => void = () => {};
  constructor(
    scene: THREE.Scene,
    world: WorldBuilder,
    crystals: CrystalField,
    fx: VFXPool,
    audio: AudioEngine,
    shields: PropBatch,
  ) {
    this.world = world;
    this.crystals = crystals;
    this.fx = fx;
    this.audio = audio;
    this.kills = 0;
    this.deflects = 0;
    const obs = surfaceMaterial('obsidian', { vertexColors: true, envMapIntensity: 2.3 });
    const body = new GeoBatch(seeded(31), SURFACE.obsidian.scale);
    body.add(new THREE.IcosahedronGeometry(1, 0), M(0, 0, 0, 0, 0.3, 0, 0.95, 1.15, 1.05), 0x1c1430, { jitter: 0.25 });
    body.add(new THREE.ConeGeometry(0.42, 1.7, 5), M(0, 1.55, -0.2, -0.25), 0x241a3c, { jitter: 0.2 });
    body.add(new THREE.ConeGeometry(0.42, 2.1, 5), M(0, -1.7, -0.2, Math.PI + 0.25), 0x241a3c, { jitter: 0.2 });
    body.add(new THREE.TorusGeometry(0.58, 0.13, 5, 9), M(0, 0, 0.82), 0xb98242, { jitter: 0.1 });
    const blade = new GeoBatch(seeded(32), SURFACE.obsidian.scale);
    loft(
      blade,
      [
        { z: -0.8, w: 0.06, h: 0.06 },
        { z: -0.3, w: 0.16, h: 0.42 },
        { z: 0.5, w: 0.14, h: 0.34 },
        { z: 1.9, w: 0.03, h: 0.04 },
      ],
      6,
      (c, i, j) => c.setHex(j % 2 ? 0x2a1f46 : 0x171026),
    );
    const bg = body.build(),
      kg = blade.build();
    const eyeG = new THREE.IcosahedronGeometry(0.44, 1),
      laserG = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
    laserG.rotateX(Math.PI / 2);
    laserG.translate(0, 0, 0.5);
    const n = POSTS.length,
      kit = {
        hulls: new PropBatch(scene, bg, obs, n, { shadow: true }),
        blades: new PropBatch(scene, kg, obs, n * 4, { shadow: true }),
        eyes: new PropBatch(scene, eyeG, new THREE.MeshBasicMaterial(), n, { tint: true }),
        laserG,
        shields,
      };
    this.list = POSTS.map((home, i) => new SentinelDrone(scene, kit, home, i, this.perch(CRYSTALS[home])));
    // plasma orbs: one instanced pool shared by enemy fire and deflected returns
    this.orbs = new ObjectPool<PlasmaOrb>(ORBS, () => ({
      p: new THREE.Vector3(),
      v: new THREE.Vector3(),
      life: 0,
      back: false,
      src: null,
      dst: null,
      near: 99,
      dmg: 0,
      t: 0,
      tti: 99,
      passed: false,
      puff: 0,
      look: 'orb',
    }));
    this.orbM = {} as Record<ShotLook, THREE.InstancedMesh>;
    for (const k of LOOKS) {
      const m = (this.orbM[k] = new THREE.InstancedMesh(SHOTS[k].geo(), plasmaMaterial(SHOTS[k].wobble), ORBS));
      tintsOf(m);
      m.instanceMatrix.array.fill(0);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.visible = false;
      scene.add(m);
    }
  }
  /** Pick an orbit around the guarded crystal that never clips a ruin. */
  perch([x, z, , roam, under, fly]: CrystalSpot) {
    const base = fly ?? this.world.ground(x, z, under);
    let best: [number, number] = [14, 6],
      bs = -1;
    for (let R = 11; R <= 19; R += 2)
      for (let h = 4; h <= 13; h += 1.5) {
        let gap = 6;
        for (let k = 0; k < 24; k++) {
          const px = x + Math.cos((k / 24) * TAU) * R,
            pz = z + Math.sin((k / 24) * TAU) * R,
            y = base + 4.6 + h;
          for (const c of this.world.colliders)
            if (y - 2.4 < c.top && y + 2.4 > c.low) gap = Math.min(gap, len(c.x - px, c.z - pz) - c.r - 2.4);
          gap = Math.min(gap, y - this.world.ground(px, pz, y) - 3, this.world.roof(px, pz, y - 2) - y - 3);
        }
        const q = Math.min(gap, 2) - h * 0.12 - Math.abs(R - 14) * 0.05;
        if (q > bs || bs === -1) {
          bs = q;
          best = [R, h];
        }
      }
    return { R: best[0], h: best[1] };
  }
  get alive() {
    let n = 0;
    for (const d of this.list) if (d.alive) n++;
    return n;
  }
  reset() {
    this.kills = this.deflects = 0;
    this.threat = null;
    this.orbs.clear();
    for (const d of this.list) d.fall();
    this.update(0, null, false);
    this.draw();
  }
  /** Posts a drone at every crystal that has just come up. */
  wake() {
    for (const d of this.list) {
      const c = this.crystals.list[d.home];
      if (c.alive && !d.alive) d.reset(c);
    }
  }
  kill(d: SentinelDrone) {
    d.fall();
    this.kills++;
  }
  update(dt: number, skiff: PlayerSkiff | null, live: boolean) {
    this.charging = 0;
    for (const d of this.list) if (d.alive && d.state === 'charge') this.charging++;
    for (const d of this.list) d.update(dt, skiff, live, this);
  }
  panOf(d: SentinelDrone, s: PlayerSkiff) {
    const dx = d.pos.x - s.pos.x,
      dz = d.pos.z - s.pos.z,
      L = len(dx, dz) || 1;
    return clamp((dx * Math.cos(s.yaw) - dz * Math.sin(s.yaw)) / L, -1, 1) * 0.8;
  }
  launch(
    from: THREE.Vector3,
    aim: THREE.Vector3,
    src: SentinelDrone | Foe | BossPart | WardenNode | WardenCore,
    dmg = CFG.orbDamage,
    look: ShotLook = 'orb',
  ) {
    const o = this.orbs.claim();
    o.look = look;
    o.p.copy(from);
    o.v.copy(aim).sub(from).setLength(CFG.orbSpeed);
    o.life = 3.2;
    o.dmg = dmg;
    o.back = false;
    o.src = src;
    o.dst = null;
    o.near = 999;
    o.passed = false;
    o.t = 0;
    return o;
  }
  /** Where to shoot so a shot fired after `wait` seconds meets a target that keeps its course. */
  intercept(from: THREE.Vector3, skiff: PlayerSkiff, wait: number, out: THREE.Vector3) {
    let fly = from.distanceTo(skiff.mark) / CFG.orbSpeed;
    for (let k = 0; k < 6; k++) {
      out.copy(skiff.mark).addScaledVector(skiff.markV, fly + wait);
      fly = Math.min(out.distanceTo(from) / CFG.orbSpeed, 1.6);
    }
    out.y = clamp(out.y, this.world.ground(out.x, out.z, skiff.mark.y) + CFG.hover, this.world.lid);
    return out;
  }
  /** The Warden calls the survivors home: they burst without scoring. */
  dismiss() {
    for (const d of this.list)
      if (d.alive) {
        d.fall();
        this.fx.blast(d.pos.x, d.pos.y, d.pos.z, 0, 0);
      }
  }
  fire(d: SentinelDrone, dist: number) {
    const o = this.launch(d.eyeW, d.aim, d);
    this.audio.plasma(clamp(1.2 - dist / 120, 0.3, 1), d.pan);
    this.fx.flash(o.p.x, o.p.y, o.p.z, 5, 0.16, 2.6, 1, 0.3);
    this.fx.shock(o.p.x, o.p.y, o.p.z, 5, 0.25, 2.4, 0.8, 0.25, false);
  }
  deflect(o: PlasmaOrb, skiff: PlayerSkiff) {
    o.back = true;
    o.life = 4;
    let t: Target | null = o.src && o.src.alive ? o.src : null,
      b = 1e9;
    if (!t) {
      for (const q of this.list)
        if (q.alive) {
          const e = q.pos.distanceTo(skiff.pos);
          if (e < b) {
            b = e;
            t = q;
          }
        }
      for (const q of this.crystals.list)
        if (q.alive) {
          const e = q.pos.distanceTo(skiff.pos) * 1.4;
          if (e < b) {
            b = e;
            t = q;
          }
        }
    }
    o.dst = t;
    if (t) _v1.copy(t.pos).sub(o.p).normalize();
    else _v1.copy(o.v).normalize().negate();
    o.v.copy(_v1).multiplyScalar(125);
    this.deflects++;
  }
  /** One physics slice for every live orb. Calls back into the game for hits so scoring stays in one place. */
  step(dt: number, skiff: PlayerSkiff | null, game: GameManager) {
    this.threat = null;
    let soon = 1.25;
    for (const o of this.orbs.items) {
      if (o.life <= 0) continue;
      o.life -= dt;
      o.t += dt;
      if (o.back) {
        if (o.dst && o.dst.alive) {
          _v1.copy(o.dst.pos).sub(o.p);
          const L = _v1.length();
          if (L < (o.dst.kind === 'core' ? o.dst.rad : o.dst.kind === 'part' || o.dst.kind === 'node' ? 6 : 3.4)) {
            o.life = 0;
            game.returnHit(o.dst, o);
            continue;
          }
          o.v.lerp(_v1.multiplyScalar(170 / L), 1 - Math.exp(-11 * dt));
        }
        o.p.addScaledVector(o.v, dt);
        continue;
      }
      if (skiff && !skiff.dead && !o.passed && o.t < 2.2) {
        // bends toward the hull, then commits for the last stretch so a late dodge still works
        _v1.copy(skiff.mark).sub(o.p);
        const D = _v1.length(),
          tt = Math.min(D / CFG.orbSpeed, 1.2);
        const u = skiff.markV,
          shut = ((o.v.x - u.x) * _v1.x + (o.v.y - u.y) * _v1.y + (o.v.z - u.z) * _v1.z) / (D || 1);
        if (shut > 1 && D / shut > CFG.orbCommit) {
          _v1.addScaledVector(skiff.markV, tt);
          _v1.normalize();
          _v2.copy(o.v).normalize();
          const a = _v2.angleTo(_v1);
          if (a > 1e-3) {
            const pace = o.v.length();
            _v2.lerp(_v1, Math.min(1, (CFG.orbTurn * dt) / a)).normalize();
            o.v.copy(_v2).multiplyScalar(pace);
          }
        }
      }
      o.p.addScaledVector(o.v, dt);
      const floor = this.world.ground(o.p.x, o.p.z, o.p.y + 2);
      if (o.p.y < floor + 1.1) {
        if (o.passed || o.p.y < floor - 2.5) {
          this.fizz(o);
          continue;
        }
        o.p.y = floor + 1.1;
        if (o.v.y < 0) o.v.y *= 0.5;
      } // skims slopes
      let blocked = this.world.solid(o.p.x, o.p.y, o.p.z);
      for (const c of this.world.colliders) {
        const dx = o.p.x - c.x,
          dz = o.p.z - c.z;
        if (o.p.y < c.top && o.p.y > c.low && dx * dx + dz * dz < c.r * c.r) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        this.fizz(o);
        continue;
      }
      if (!skiff || skiff.dead) continue;
      _v1.copy(o.p).sub(skiff.pos);
      const D = _v1.length(),
        close = -((o.v.x - skiff.vel.x) * _v1.x + (o.v.y - skiff.vel.y) * _v1.y + (o.v.z - skiff.vel.z) * _v1.z) / (D || 1);
      if (skiff.lureT > 0 && o.p.distanceToSquared(skiff.lure) < 9) {
        this.fizz(o); // spent itself on the decoy
        continue;
      }
      if (skiff.parryT > 0 && (D < skiff.st.parry || o.p.distanceTo(skiff.guard) < skiff.st.parry)) {
        this.deflect(o, skiff);
        game.parried(o);
        continue;
      }
      if (D < 1.9 && !(skiff.safe > 0)) {
        o.life = 0;
        game.orbHit(o);
        continue;
      } // phased skiffs let it pass
      if (D < o.near) o.near = D;
      else if (o.near < 6.5 && !o.passed) {
        o.passed = true;
        game.closeCall();
      }
      const miss =
          close > 1
            ? Math.sqrt(
                Math.max(0, D * D - ((close * D) / len(o.v.x - skiff.vel.x, o.v.y - skiff.vel.y, o.v.z - skiff.vel.z)) ** 2),
              )
            : 99,
        tti = close > 1 ? D / close : 99;
      if (tti < soon && miss < 9) {
        soon = tti;
        this.threat = o;
        o.tti = tti;
      }
    }
  }
  fizz(o: PlasmaOrb) {
    o.life = 0;
    const [r, g, b] = SHOTS[o.look].tint;
    this.fx.hit(o.p.x, o.p.y, o.p.z, 0, 0, r, g, b);
    this.fx.shock(o.p.x, o.p.y, o.p.z, 4, 0.25, r * 0.6, g * 0.6, b * 0.6, false);
  }
  draw(dt = 0) {
    const live: Partial<Record<ShotLook, number>> = {};
    for (const k of LOOKS) this.orbM[k].instanceMatrix.array.fill(0);
    for (let i = 0; i < this.orbs.size; i++) {
      const o = this.orbs.items[i],
        j = i * 16;
      if (o.life <= 0) {
        o.passed = false;
        continue;
      }
      const L = SHOTS[o.look],
        mesh = this.orbM[o.look],
        c = mesh.instanceColor!.array,
        grow = (o.back ? 0.8 : 1) * Math.min(1, o.t * 9) * (o.look === 'disc' ? 1 + 0.16 * Math.sin(o.t * 14) : 1);
      live[o.look] = 1;
      if (L.move === 'tumble') _oq.setFromEuler(_oe.set(o.t * L.spin, o.t * L.spin * 0.77, 0));
      else {
        // nose along its path, then a roll about it
        _oz.copy(o.v).normalize();
        _ox.set(_oz.z, 0, -_oz.x);
        if (_ox.lengthSq() < 1e-6) _ox.set(1, 0, 0);
        _ox.normalize();
        _oy.crossVectors(_oz, _ox);
        _oq.setFromRotationMatrix(_om.makeBasis(_ox, _oy, _oz));
        if (L.spin) _oq.multiply(_q1.setFromAxisAngle(_os.set(0, 0, 1), o.t * L.spin));
      }
      _om.compose(o.p, _oq, _os.set(L.size[0] * grow, L.size[1] * grow, L.size[2] * grow)).toArray(mesh.instanceMatrix.array, j);
      const dim = 1 - ECL.value * 0.42,
        r = (c[i * 3] = (o.back ? 0.5 : L.tint[0]) * dim), // thrown back, every shot turns the same pale green: it is yours now
        g = (c[i * 3 + 1] = (o.back ? 2.8 : L.tint[1]) * dim),
        b = (c[i * 3 + 2] = (o.back ? 2.5 : L.tint[2]) * dim),
        { x, y, z } = o.p;
      o.puff = o.puff + dt * L.rate;
      while (o.puff > 1) {
        o.puff--;
        if (L.trail === 'line') this.fx.spark(x, y, z, 0, 0, 0, 0.3, 0.05, r, g, b, 0, 0);
        else if (L.trail === 'smoke') {
          this.fx.puff(x, y, z, rand(-2, 2), rand(1, 4), rand(-2, 2), rand(0.6, 1.1), rand(0.9, 1.7), 0.3, 0.1, 0.08);
          this.fx.spark(x, y, z, rand(-3, 3), rand(-6, -1), rand(-3, 3), rand(0.3, 0.6), 0.16, r, g, b, 20, 1);
        } else if (L.trail === 'fling') {
          // off the two tips as it wheels
          _os.set(Math.cos(o.t * L.spin), Math.sin(o.t * L.spin), 0).applyQuaternion(_oq.setFromRotationMatrix(_om.makeBasis(_ox, _oy, _oz)));
          const e = Math.random() < 0.5 ? 1 : -1;
          this.fx.spark(x + _os.x * e * 1.4, y + _os.y * e * 1.4, z + _os.z * e * 1.4, _os.x * e * 9, _os.y * e * 9, _os.z * e * 9, 0.3, 0.09, r, g, b, 0, 2);
        } else if (L.trail === 'rings') {
          // a hoop of motes where it was, hanging a moment
          for (let n = 0; n < 10; n++) {
            const a = (n / 10) * TAU;
            this.fx.spark(
              x + (_ox.x * Math.cos(a) + _oy.x * Math.sin(a)) * 1.7,
              y + (_ox.y * Math.cos(a) + _oy.y * Math.sin(a)) * 1.7,
              z + (_ox.z * Math.cos(a) + _oy.z * Math.sin(a)) * 1.7,
              0,
              0,
              0,
              0.4,
              0.06,
              r,
              g,
              b,
              0,
              0,
            );
          }
        }
        else if (L.trail === 'drip') this.fx.spark(x + rand(-0.6, 0.6), y + rand(-0.6, 0.6), z + rand(-0.6, 0.6), 0, 0, 0, rand(0.5, 0.9), 0.07, r, g, b, 26, 0.5);
        else
          this.fx.spark(
            x + rand(-0.4, 0.4),
            y + rand(-0.4, 0.4),
            z + rand(-0.4, 0.4),
            o.v.x * 0.12 + rand(-2, 2),
            rand(-2, 2),
            o.v.z * 0.12 + rand(-2, 2),
            rand(0.2, 0.45),
            rand(0.1, 0.2),
            r,
            g,
            b,
            0,
            2,
          );
      }
    }
    for (const k of LOOKS) {
      const m = this.orbM[k];
      m.visible = !!live[k];
      m.instanceMatrix.needsUpdate = m.instanceColor!.needsUpdate = true;
    }
  }
}

/* =====================================================================
   GHOST RACER (10 Hz path of the best full clear, kept in localStorage)
   ===================================================================== */
/** Checks a saved ghost before trusting it: storage can hold anything. */
function isGhostRun(d: unknown): d is GhostRun {
  if (typeof d !== 'object' || d === null) return false;
  const g = d as Partial<Record<keyof GhostRun, unknown>>;
  return (
    typeof g.time === 'number' &&
    g.time > 0 &&
    typeof g.path === 'string' &&
    typeof g.ship === 'string' &&
    Array.isArray(g.splits)
  );
}
export class GhostRacer {
  key: string;
  enabled: boolean;
  max: number;
  rec: Int16Array<ArrayBuffer>;
  n: number;
  splits: number[];
  best: (GhostRun & { data: Int16Array }) | null;
  pp: THREE.Vector3;
  pq: THREE.Quaternion;
  pt: number;
  q0: THREE.Quaternion;
  q1: THREE.Quaternion;
  u: { uTime: { value: number }; uA: { value: number } };
  root: THREE.Group;
  kinds: Record<ChassisId, THREE.Mesh>;

  constructor(scene: THREE.Scene, skiff: PlayerSkiff) {
    this.key = 'skyhenge-ghost-4';
    this.enabled = true;
    this.max = 4000;
    this.rec = new Int16Array(this.max * 7);
    this.n = 0;
    this.splits = [];
    this.best = null;
    this.pp = new THREE.Vector3();
    this.pq = new THREE.Quaternion();
    this.pt = 0;
    this.q0 = new THREE.Quaternion();
    this.q1 = new THREE.Quaternion();
    this.u = { uTime: TIME, uA: { value: 0 } };
    const mat = hologramMaterial(this.u);
    this.root = new THREE.Group();
    this.root.visible = false;
    scene.add(this.root);
    const hologram = (k: ChassisId) => {
      const g = new THREE.Mesh(weld(skiff.bodies[k].holo, ['position', 'normal', 'aBary']), mat);
      g.renderOrder = 2;
      g.visible = false;
      this.root.add(g);
      return g;
    };
    this.kinds = {
      interceptor: hologram('interceptor'),
      vanguard: hologram('vanguard'),
      phantom: hologram('phantom'),
      orrery: hologram('orrery'),
      dragonfly: hologram('dragonfly'),
    };
    this.load();
  }
  load() {
    try {
      const d: unknown = JSON.parse(localStorage.getItem(this.key) ?? 'null');
      if (!isGhostRun(d) || !(d.ship in this.kinds)) return;
      const s = atob(d.path),
        u = new Uint8Array(s.length);
      for (let i = 0; i < u.length; i++) u[i] = s.charCodeAt(i);
      if (u.length < 280 || u.length % 14) return;
      this.best = { ...d, data: new Int16Array(u.buffer) };
    } catch {
      /* storage blocked or damaged: race without a ghost */
    }
  }
  begin(skiff: PlayerSkiff) {
    this.n = 0;
    this.pt = 0;
    this.splits.length = 0;
    this.pp.copy(skiff.view);
    this.pq.copy(skiff.root.quaternion);
    const best = this.enabled ? this.best : null;
    this.root.visible = best !== null;
    for (const [k, m] of Object.entries(this.kinds)) m.visible = k === best?.ship;
    this.u.uA.value = 0;
  }
  stop() {
    this.root.visible = false;
  }
  /** Samples land on exact tenths of a second, interpolated between frames, so playback never stutters. */
  record(t: number, skiff: PlayerSkiff) {
    const p = skiff.view,
      q = skiff.root.quaternion;
    while (this.n * 0.1 <= t && this.n < this.max) {
      const k = clamp((this.n * 0.1 - this.pt) / Math.max(t - this.pt, 1e-6), 0, 1),
        o = this.n * 7,
        r = this.rec;
      r[o] = lerp(this.pp.x, p.x, k) * 50;
      r[o + 1] = lerp(this.pp.y, p.y, k) * 50;
      r[o + 2] = lerp(this.pp.z, p.z, k) * 50;
      _q1.copy(this.pq).slerp(q, k);
      r[o + 3] = _q1.x * 32767;
      r[o + 4] = _q1.y * 32767;
      r[o + 5] = _q1.z * 32767;
      r[o + 6] = _q1.w * 32767;
      this.n++;
    }
    this.pp.copy(p);
    this.pq.copy(q);
    this.pt = t;
  }
  split(t: number) {
    this.splits.push(+t.toFixed(2));
    const b = this.best && this.best.splits;
    return b && b[this.splits.length - 1] !== undefined ? t - b[this.splits.length - 1] : null;
  }
  /** Keeps the run if it is the fastest. Returns the previous best time, or null. */
  finish(time: number, meta: GhostMeta) {
    const old = this.best ? this.best.time : null;
    if (old !== null && time >= old) return old;
    const data = this.rec.slice(0, this.n * 7),
      u = new Uint8Array(data.buffer);
    let s = '';
    for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    const d: GhostRun = { v: 1, time: +time.toFixed(2), splits: this.splits.slice(), ...meta, path: btoa(s) };
    this.best = { ...d, data };
    try {
      localStorage.setItem(this.key, JSON.stringify(d));
    } catch {
      /* keep it for this session only */
    }
    return old;
  }
  /** Catmull-Rom through four recorded samples of one coordinate. */
  curve(d: Int16Array, N: number, i: number, k: number, c: number) {
    const a = d[Math.max(i - 1, 0) * 7 + c] / 50,
      b = d[i * 7 + c] / 50,
      e = d[Math.min(i + 1, N - 1) * 7 + c] / 50,
      g = d[Math.min(i + 2, N - 1) * 7 + c] / 50;
    return b + 0.5 * k * (e - a + k * (2 * a - 5 * b + 4 * e - g + k * (3 * (b - e) + g - a)));
  }
  update(t: number, skiff: PlayerSkiff, dt: number) {
    if (!this.root.visible || !this.best) return;
    const d = this.best.data,
      N = d.length / 7,
      f = Math.min(t * 10, N - 1.001),
      i = Math.floor(f),
      k = f - i;
    this.root.position.set(this.curve(d, N, i, k, 0), this.curve(d, N, i, k, 1), this.curve(d, N, i, k, 2));
    const o = i * 7,
      m = Math.min(i + 1, N - 1) * 7;
    this.q0.set(d[o + 3], d[o + 4], d[o + 5], d[o + 6]).normalize();
    this.q1.set(d[m + 3], d[m + 4], d[m + 5], d[m + 6]).normalize();
    this.root.quaternion.copy(this.q0.slerp(this.q1, k));
    const done = t * 10 > N - 1,
      near = smooth(2, 7, this.root.position.distanceTo(skiff.pos));
    this.u.uA.value = damp(this.u.uA.value, done ? 0 : near, 4, dt);
    if (done && this.u.uA.value < 0.02) this.root.visible = false;
  }
}
