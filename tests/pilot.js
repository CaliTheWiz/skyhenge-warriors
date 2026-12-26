/* The automated pilot. play.mjs loads this into the page, where `game` is the running game.
   It works the same controls a player has: keys and mouse look, or only the two thumb sticks and the buttons. It cheats by
   knowing where everything is, so it proves a run can be finished. It says nothing about whether the run is fun or fair. */
(() => {
  const CELL = 7,
    X0 = -350,
    Y0 = -127,
    Z0 = -400,
    NX = 101,
    NY = 47,
    NZ = 103,
    clamp = (v, a, b) => Math.max(a, Math.min(b, v)),
    wrap = a => Math.atan2(Math.sin(a), Math.cos(a)),
    dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z),
    // how close each cannon likes to fight, in metres
    REACH = { pulse: 52, scatter: 26, lance: 56, sun: 48, sting: 46 };

  /* ---------- finding a way round the rock ---------- */
  let grid = null;
  /** Marks every cell too close to rock, a pillar or the Sun Gate. Built once: the map never changes. */
  const survey = w => {
    grid = new Uint8Array(NX * NY * NZ);
    const pad = 3.4,
      near = [[0, 0, 0], [pad, 0, 0], [-pad, 0, 0], [0, 0, pad], [0, 0, -pad], [0, pad, 0], [0, -pad, 0]];
    for (let j = 0; j < NY; j++)
      for (let k = 0; k < NZ; k++)
        for (let i = 0; i < NX; i++) {
          const x = X0 + i * CELL,
            y = Y0 + j * CELL,
            z = Z0 + k * CELL;
          if (Math.hypot(x, z + 45) > 335 || near.some(([a, b, c]) => w.solid(x + a, y + b, z + c) || w.inGate(x + a, y + b, z + c)))
            grid[i + NX * (k + NZ * j)] = 1;
        }
    for (const c of w.colliders) {
      const r = c.r + 4;
      for (let j = 0; j < NY; j++) {
        const y = Y0 + j * CELL;
        if (y < c.low - 3 || y > c.top + 3) continue;
        for (let k = Math.ceil((c.z - r - Z0) / CELL); k <= (c.z + r - Z0) / CELL; k++)
          for (let i = Math.ceil((c.x - r - X0) / CELL); i <= (c.x + r - X0) / CELL; i++)
            if (i >= 0 && k >= 0 && i < NX && k < NZ && Math.hypot(X0 + i * CELL - c.x, Z0 + k * CELL - c.z) < r) grid[i + NX * (k + NZ * j)] = 1;
      }
    }
  };
  const at = (i, j, k) => i + NX * (k + NZ * j),
    cellOf = p => [
      clamp(Math.round((p.x - X0) / CELL), 0, NX - 1),
      clamp(Math.round((p.y - Y0) / CELL), 0, NY - 1),
      clamp(Math.round((p.z - Z0) / CELL), 0, NZ - 1),
    ],
    /** The nearest open cell to a point. */
    openNear = (p, top) => {
      const [a, b, c] = cellOf(p);
      let best = null,
        bd = 1e9;
      for (let r = 0; r <= 5 && !best; r++)
        for (let j = Math.max(0, b - r); j <= Math.min(top, b + r); j++)
          for (let k = Math.max(0, c - r); k <= Math.min(NZ - 1, c + r); k++)
            for (let i = Math.max(0, a - r); i <= Math.min(NX - 1, a + r); i++) {
              const d = (i - a) ** 2 + (j - b) ** 2 + (k - c) ** 2;
              if (!grid[at(i, j, k)] && d < bd) ((bd = d), (best = [i, j, k]));
            }
      return best;
    },
    clear = (a, b) => {
      const n = Math.ceil(dist(a, b) / 3);
      for (let s = 1; s <= n; s++) {
        const q = s / n,
          c = cellOf({ x: a.x + (b.x - a.x) * q, y: a.y + (b.y - a.y) * q, z: a.z + (b.z - a.z) * q });
        if (grid[at(...c)]) return false;
      }
      return true;
    };
  const G = new Float32Array(NX * NY * NZ),
    FROM = new Int32Array(NX * NY * NZ);
  /** A* over the grid. Returns the way as points, or null. `lid` is the highest you may fly. */
  const route = (from, to, lid) => {
    const top = Math.min(NY - 1, Math.floor((lid - 3 - Y0) / CELL)),
      s = openNear(from, top),
      e = openNear(to, top);
    if (!s || !e) return null;
    G.fill(Infinity);
    const heap = [],
      push = (f, n) => {
        let i = heap.push([f, n]) - 1;
        while (i && heap[(i - 1) >> 1][0] > f) ((heap[i] = heap[(i - 1) >> 1]), (i = (i - 1) >> 1));
        heap[i] = [f, n];
      },
      pop = () => {
        const out = heap[0],
          last = heap.pop();
        if (heap.length) {
          let i = 0;
          for (;;) {
            let c = 2 * i + 1;
            if (c >= heap.length) break;
            if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++;
            if (heap[c][0] >= last[0]) break;
            heap[i] = heap[c];
            i = c;
          }
          heap[i] = last;
        }
        return out;
      },
      goal = at(...e),
      guess = (i, j, k) => Math.hypot(i - e[0], j - e[1], k - e[2]) * 1.2;
    G[at(...s)] = 0;
    FROM[at(...s)] = -1;
    push(guess(...s), at(...s));
    while (heap.length) {
      const [f, n] = pop(),
        i = n % NX,
        k = Math.floor(n / NX) % NZ,
        j = Math.floor(n / (NX * NZ));
      if (n === goal) {
        const way = [];
        for (let c = n; c >= 0; c = FROM[c])
          way.push({ x: X0 + (c % NX) * CELL, y: Y0 + Math.floor(c / (NX * NZ)) * CELL, z: Z0 + (Math.floor(c / NX) % NZ) * CELL });
        return way.reverse();
      }
      if (f > G[n] + guess(i, j, k) + 1e-3) continue;
      for (let dj = -1; dj <= 1; dj++)
        for (let dk = -1; dk <= 1; dk++)
          for (let di = -1; di <= 1; di++) {
            const a = i + di,
              b = j + dj,
              c = k + dk;
            if (a < 0 || b < 0 || c < 0 || a >= NX || b > top || c >= NZ || (!di && !dj && !dk)) continue;
            const m = at(a, b, c),
              g = G[n] + Math.hypot(di, dj, dk);
            if (grid[m] || g >= G[m]) continue;
            G[m] = g;
            FROM[m] = n;
            push(g + guess(a, b, c), m);
          }
    }
    return null;
  };

  /* ---------- deciding what to do ---------- */
  /** What the run needs next: something to shoot, or somewhere to be. */
  const objective = (g, was) => {
    const p = g.skiff.pos,
      nearest = list => list.reduce((b, c) => (!b || dist(c.pos, p) - (c === was ? 25 : 0) < dist(b.pos, p) - (b === was ? 25 : 0) ? c : b), null);
    if (g.stage === 'keeper') return nearest(g.keeper.plates.filter(c => c.alive)) ?? (g.keeper.heart.alive ? g.keeper.heart : { pos: { x: -30, y: -78, z: -70 }, wait: true });
    if (g.stage === 'warden') {
      const w = g.warden;
      return nearest(w.nodes.filter(n => n.alive)) ?? (w.core.alive ? w.core : { pos: w.home, wait: true });
    }
    return nearest(g.crystals.list.filter(c => c.alive && !c.dormant)) ?? { pos: { x: p.x, y: p.y, z: p.z }, wait: true };
  };

  /** hands: 'keys' for mouse and keyboard, 'thumbs' for the touch controls alone. */
  window.makePilot = (g, hands) => {
    if (!grid) survey(g.world);
    const thumbs = hands === 'thumbs',
      w = g.world;
    let goal = null,
      way = null,
      plan = 0,
      side = 1,
      flip = 0,
      stuck = 0,
      loose = 0,
      away = null,
      t = 0;
    const last = { x: 0, y: 0, z: 0 };
    return dt => {
      const s = g.skiff,
        p = s.pos,
        st = s.st;
      t += dt;
      plan -= dt;
      flip -= dt;
      goal = objective(g, goal);
      const big = goal.kind === 'core' ? 22 : 0,
        want = (goal.wait ? 45 : REACH[st.gun]) + big,
        d = dist(goal.pos, p),
        sees = w.sight(p, goal.pos),
        fight = d < Math.min(82, want * 1.45) && sees;

      // where to go
      let to;
      if (fight || (goal.wait && d < want)) {
        way = null;
        if (flip <= 0) {
          side = Math.random() < 0.5 ? -1 : 1;
          flip = 1.5 + Math.random() * 2;
        }
        // circle it, keeping to the range the cannon likes and off the floor
        const x = (p.x - goal.pos.x) / d,
          z = (p.z - goal.pos.z) / d,
          out = (want - d) * 0.6,
          up = clamp((goal.pos.y + 7 - p.y) * 0.7, -14, 14);
        to = { x: p.x + x * out - z * side * 16, y: p.y + up, z: p.z + z * out + x * side * 16 };
        if (!clear(p, to)) ((side = -side), (flip = 1.5));
        const k = g.keeper;
        if (g.stage === 'keeper' && (k.mode === 'under' || k.mode === 'dive') && Math.hypot(p.x - k.spot.x, p.z - k.spot.z) < 34) {
          const L = Math.hypot(p.x - k.spot.x, p.z - k.spot.z) || 1; // boiling lava: get away from it
          to = { x: p.x + ((p.x - k.spot.x) / L) * 20, y: p.y + 6, z: p.z + ((p.z - k.spot.z) / L) * 20 };
        }
      } else {
        if (plan <= 0 || !way) {
          way = route(p, goal.pos, w.lid);
          plan = 1.2;
        }
        to = goal.pos;
        if (way) {
          let i = Math.min(way.length - 1, 9);
          while (i > 0 && !clear(p, way[i])) i--;
          to = way[i];
          way.splice(0, Math.max(0, i - 2));
        }
      }
      // hardly moved for a while on the road: shake loose and plan again
      stuck = fight ? 0 : stuck + dt;
      if (stuck > 1.5) {
        if (dist(p, last) < 6) ((plan = 0), (way = null), (flip = 1), (loose = 0.7), (away = { x: p.x + Math.random() * 60 - 30, y: p.y + 14, z: p.z + Math.random() * 60 - 30 }));
        Object.assign(last, { x: p.x, y: p.y, z: p.z });
        stuck = 0;
      }
      if ((loose -= dt) > 0) to = away; // long enough to actually get clear of whatever it was pressed against

      // what to look at: the job when in range, an enemy that is aiming, otherwise the road
      let look = fight ? goal.pos : to,
        shoot = fight && !goal.wait;
      if (!fight || goal.kind === 'crystal') {
        let b = 48;
        for (const f of g.targets) {
          if (!f.alive || !['drone', 'flanker', 'turret', 'brute'].includes(f.kind)) continue;
          const q = dist(f.pos, p);
          if (q < b && w.sight(p, f.pos)) ((b = q), (look = f.pos), (shoot = true));
        }
      }
      const eye = shoot ? g.rig.eye : p,
        dx = look.x - eye.x,
        dy = look.y - eye.y,
        dz = look.z - eye.z,
        ey = wrap(Math.atan2(-dx, -dz) - g.rig.yaw),
        ep = clamp(Math.atan2(dy, Math.hypot(dx, dz)), -1.3, 1.3) - g.rig.pitch,
        on = Math.abs(ey) < 0.12 && Math.abs(ep) < 0.12,
        fire = shoot && Math.abs(ey) < 0.3 && Math.abs(ep) < 0.3;

      // the push needed, split into the ship's own forward, sideways and straight up
      const L = dist(to, p) || 1,
        ease = clamp(L / 12, 0.25, 1),
        X = ((to.x - p.x) / L) * ease,
        Y = ((to.y - p.y) / L) * ease,
        Z = ((to.z - p.z) / L) * ease,
        S = Math.sin(g.rig.yaw),
        C = Math.cos(g.rig.yaw),
        sp = Math.sin(g.rig.pitch),
        cp = Math.cos(g.rig.pitch),
        ahead = -S * cp * X + sp * Y - C * cp * Z,
        left = st.trait === 'stoop' ? 0 : -(C * X - S * Z), // the Kestrel banks instead of sliding sideways, so its pilot steers by looking
        up = Y - ahead * sp,
        boost = !fight && !shoot && on && L > 24 && (s.boosting ? s.boost > 0.05 : s.boost > 0.45);

      // the Space move, timed to send a shot back
      const o = g.drones.threat;
      if (o && o.life > 0 && !o.back && o.tti < Math.min(0.3, st.rollWindow * 0.6) && s.tricks > 0) g.rollBuffer = 0.08;
      if (fight && !goal.wait && on && (g.bombT <= 0 || g.charges > 0) && d < 70) g.bombBuffer = 0.15;

      if (thumbs) {
        const T = g.touch,
          stick = v => (Math.abs(v) < 0.05 ? 0 : Math.sign(v) * (0.1 + 0.9 * Math.abs(v) ** (1 / 1.35)));
        T.fly.tilt.set(clamp(-stick(left), -1, 1), clamp(-stick(ahead), -1, 1));
        T.aim.tilt.set(clamp(-ey * 2.6, -1, 1), clamp(-ep * 3.4, -1, 1));
        T.state.fire = fire && !boost; // one thumb: FIRE or BOOST, never both
        T.state.boost = boost;
      } else {
        const k = g.keys,
          key = (code, down) => (down ? k.add(code) : k.delete(code)),
          most = 5 * dt, // turns no faster than a quick wrist
          n = L > 3 ? 1 / ease : 0; // keys are all or nothing, so they go by the direction alone until it has arrived
        g.rig.gaze(clamp(-ey * 9 * dt, -most, most), clamp(ep * 9 * dt, -most, most));
        key('KeyW', ahead * n > 0.3);
        key('KeyS', ahead * n < -0.3);
        key('KeyA', left * n > 0.35);
        key('KeyD', left * n < -0.35);
        key('KeyE', up * n > 0.3);
        key('KeyQ', up * n < -0.3);
        key('ShiftLeft', boost);
        g.mouse = fire;
      }
    };
  };
})();
