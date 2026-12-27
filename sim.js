// Deterministic factory simulation. No DOM, integer maths only.
// The same queue always yields the same finish tick.
(function (root) {
'use strict';
const W = 36, H = 22, N = W * H, TPS = 10;
const GOAL = 2000, START = 90, JUMP_COST = 4, MAX_JUMP = 3;
const MAX_TICKS = 20 * 60 * TPS, STALL_TICKS = 90 * TPS;
const ORE = 1, PLATE = 2, COAL = 3;
const HUB = { x: 17, y: 9, s: 3 };
const EMPTY = 0, OHUB = 1, OBELT = 2, OM = 3; // occupancy codes; OM + i is machine i
const WORK = 80000, BUF = 4;

// speed: work per tick (for miners, per ore tile covered); an item takes WORK.
const DEFS = {
  belt:    { name: 'Belt', cost: 1, desc: '5 items/s. Drag from one thing to another and it routes itself.' },
  miner:   { name: 'Miner', cost: 10, speed: 1000, group: 'mine', desc: '0.5/s on 4 ore tiles. No power needed.' },
  drill:   { name: 'Electric drill', cost: 35, speed: 4000, power: 3, group: 'mine', desc: '2/s on 4 ore tiles. Uses 3 power.' },
  furnace: { name: 'Coal furnace', cost: 20, speed: 8000, group: 'smelt', desc: 'Turns 1 ore into 1 plate, 1 per second (2 full miners). Burns 1 coal per 5 plates.' },
  arc:     { name: 'Arc furnace', cost: 50, speed: 20000, power: 5, group: 'smelt', desc: 'Turns 1 ore into 1 plate, 2.5 per second (5 full miners). Uses 5 power, no coal.' },
  gen:     { name: 'Coal generator', cost: 60, supply: 12, desc: 'Makes 12 power. Burns up to 0.4 coal/s.' },
  solar:   { name: 'Solar panel', cost: 25, supply: 2, desc: 'Makes 2 power. No fuel, no belts.' },
  remove:  { name: 'Demolish', cost: 0, desc: 'Drag a box. Refunds half the cost.' },
};
const UPGRADE = { drill: 'miner', arc: 'furnace' };

const ground = new Uint8Array(N);
function patch(x, y, rows, type) {
  rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') ground[(y + j) * W + x + i] = type; }));
}
patch(5, 4, ['.####', '#####', '#####', '####.'], ORE);
patch(26, 13, ['..####.', '.######', '#######', '#######', '######.', '..###..'], ORE);
patch(11, 14, ['###', '###', '###'], COAL);
patch(25, 2, ['.####', '#####', '#####', '.###.'], COAL);

const inHub = (x, y) => x >= HUB.x && x < HUB.x + HUB.s && y >= HUB.y && y < HUB.y + HUB.s;
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
function nb(c, d) {
  const x = c % W + DX[d], y = (c / W | 0) + DY[d];
  return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
}
const quad = (x, y) => [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1];

function newWorld() {
  const w = {
    tick: 0, stock: START, delivered: 0, wasted: 0, qi: 0, lastPlate: 0,
    next: new Int16Array(N).fill(-1), alt: new Int16Array(N).fill(-1),
    belt: new Uint8Array(N), s0: new Uint8Array(N), s1: new Uint8Array(N),
    rr: new Uint8Array(N), src: new Int16Array(N).fill(-1),
    from: new Int16Array(N).fill(-1), mv: new Uint8Array(N),
    machines: [], supply: 0, demand: 0, topo: null,
  };
  rebuild(w);
  return w;
}
function clone(w) {
  const o = Object.assign({}, w);
  for (const k of ['next', 'alt', 'belt', 's0', 's1', 'rr', 'src', 'from', 'mv']) o[k] = w[k].slice();
  o.machines = w.machines.map(m => Object.assign({}, m));
  return o;
}

// Derived lookups. Never mutated after creation, so snapshots can share them.
function rebuild(w) {
  const occ = new Int16Array(N);
  for (let y = 0; y < HUB.s; y++) for (let x = 0; x < HUB.s; x++) occ[(HUB.y + y) * W + HUB.x + x] = OHUB;
  const cells = [];
  for (let c = 0; c < N; c++) if (w.belt[c]) { occ[c] = OBELT; cells.push(c); }
  w.machines.forEach((m, i) => quad(m.x, m.y).forEach(c => { occ[c] = OM + i; }));
  const sources = {}, order = [], seen = new Uint8Array(N), reach = new Uint8Array(N);
  const outs = c => [w.next[c], w.alt[c]].filter(n => n >= 0);
  for (const c of cells) sources[c] = [];
  for (const c of cells) if (w.alt[c] < 0 && w.next[c] >= 0 && occ[w.next[c]] === OBELT) sources[w.next[c]].push(c);
  const visit = c => {
    seen[c] = 1;
    for (const n of outs(c)) {
      if (occ[n] === OHUB) reach[c] = 1;
      else if (occ[n] === OBELT) { if (!seen[n]) visit(n); if (reach[n]) reach[c] = 1; }
    }
    order.push(c); // post-order: downstream first
  };
  for (const c of cells) if (!seen[c]) visit(c);
  const links = w.machines.map((m, i) => {
    const belts = [], mach = []; let hub = false;
    for (const c of quad(m.x, m.y)) for (let d = 0; d < 4; d++) {
      const n = nb(c, d); if (n < 0) continue;
      const o = occ[n];
      if (o === OBELT) { if (!belts.includes(n)) belts.push(n); }
      else if (o === OHUB) hub = true;
      else if (o >= OM && o !== OM + i && !mach.includes(o - OM)) mach.push(o - OM);
    }
    return { belts, mach, hub, plateBelts: null };
  });
  // Cells that can carry ore or coal: everything downstream of a miner.
  const raw = new Uint8Array(N), todo = [];
  w.machines.forEach((m, i) => { if (DEFS[m.t].group === 'mine') todo.push(...links[i].belts); });
  while (todo.length) {
    const c = todo.pop(); if (raw[c]) continue;
    raw[c] = 1;
    for (const n of outs(c)) if (occ[n] === OBELT) todo.push(n);
  }
  // Plates only go on belts that lead to the hub, and on a clean one if there is a choice.
  for (const L of links) {
    const good = L.belts.filter(c => reach[c]), clean = good.filter(c => !raw[c]);
    L.plateBelts = clean.length ? clean : good;
  }
  w.topo = { occ, sources, order, reach, links };
}

function oreUnder(x, y) {
  let a = 0, b = 0;
  for (const c of quad(x, y)) { if (ground[c] === ORE) a++; else if (ground[c] === COAL) b++; }
  return b > a ? { item: COAL, tiles: b } : { item: ORE, tiles: a };
}
const isJump = (a, b) => Math.abs(a % W - b % W) + Math.abs((a / W | 0) - (b / W | 0)) > 1;

// Returns {cost, ok, why}. Cost may be negative (demolition refund).
function check(w, it) {
  const occ = w.topo.occ, no = why => ({ ok: false, cost: 0, why });
  if (it.t === 'belt') {
    const p = it.path; let cost = 0;
    for (let i = 0; i < p.length; i++) {
      const o = occ[p[i]];
      if (i === 0 && o === OBELT && p.length > 1) {
        const n = w.next[p[0]], live = n >= 0 && (occ[n] === OBELT || occ[n] === OHUB);
        if (live && w.alt[p[0]] >= 0) return no('That belt already splits');
      } else if (o !== EMPTY) return no('Something is in the way');
      else cost++;
      const to = i + 1 < p.length ? p[i + 1] : it.end;
      if (to >= 0 && isJump(p[i], to)) cost += JUMP_COST;
    }
    return { ok: true, cost };
  }
  if (it.t === 'remove') {
    let val = 0, any = false;
    for (let y = it.y; y <= it.y1; y++) for (let x = it.x; x <= it.x1; x++) if (w.belt[y * W + x]) { any = true; val++; }
    for (const m of w.machines) if (hits(m, it)) { any = true; val += DEFS[m.t].cost; }
    return any ? { ok: true, cost: -(val >> 1) } : no('Nothing to demolish');
  }
  if (it.x < 0 || it.y < 0 || it.x > W - 2 || it.y > H - 2) return no('Outside the map');
  const d = DEFS[it.t];
  if (d.group === 'mine' && !oreUnder(it.x, it.y).tiles) return no('Needs ore or coal underneath');
  const cs = quad(it.x, it.y), old = occ[cs[0]] >= OM ? w.machines[occ[cs[0]] - OM] : null;
  if (old && UPGRADE[it.t] === old.t && old.x === it.x && old.y === it.y)
    return { ok: true, cost: d.cost - (DEFS[old.t].cost >> 1), upgrade: true };
  if (cs.some(c => occ[c] !== EMPTY)) return no('Something is in the way');
  return { ok: true, cost: d.cost };
}
const hits = (m, r) => m.x + 1 >= r.x && m.x <= r.x1 && m.y + 1 >= r.y && m.y <= r.y1;

function apply(w, it, qi) {
  if (it.t === 'belt') {
    it.path.forEach((c, i) => {
      const to = i + 1 < it.path.length ? it.path[i + 1] : it.end;
      if (w.belt[c]) {
        const n = w.next[c], o = n >= 0 ? w.topo.occ[n] : EMPTY;
        if (o === OBELT || o === OHUB) w.alt[c] = to; else w.next[c] = to;
      } else { w.belt[c] = 1; w.next[c] = to; w.src[c] = qi; }
    });
  } else if (it.t === 'remove') {
    for (let y = it.y; y <= it.y1; y++) for (let x = it.x; x <= it.x1; x++) {
      const c = y * W + x;
      if (!w.belt[c]) continue;
      w.belt[c] = w.s0[c] = w.s1[c] = w.mv[c] = 0; w.next[c] = w.alt[c] = w.src[c] = w.from[c] = -1;
    }
    w.machines = w.machines.filter(m => !hits(m, it));
    // a splitter that lost a branch becomes a plain belt again
    for (let c = 0; c < N; c++) if (w.belt[c] && w.alt[c] >= 0) {
      const gone = n => !w.belt[n] && !inHub(n % W, n / W | 0);
      if (gone(w.alt[c])) w.alt[c] = -1;
      else if (gone(w.next[c])) { w.next[c] = w.alt[c]; w.alt[c] = -1; }
    }
  } else {
    const m = { t: it.t, x: it.x, y: it.y, qi, ore: 0, coal: 0, fuel: 0, out: 0, prog: 0, rr: 0, busy: 0, born: w.tick, st: 'idle', item: PLATE, tiles: 0 };
    if (DEFS[it.t].group === 'mine') { const u = oreUnder(it.x, it.y); m.item = u.item; m.tiles = u.tiles; }
    const i = w.machines.findIndex(o => o.x === it.x && o.y === it.y);
    if (i >= 0) w.machines[i] = m; else w.machines.push(m);
  }
  rebuild(w);
}

function deliver(w, item) {
  if (item === PLATE) { w.stock++; w.delivered++; w.lastPlate = w.tick; } else w.wasted++;
}

function stepBelts(w) {
  const { occ, sources, order } = w.topo, { next, alt, s0, s1, rr, from, mv } = w;
  for (const c of order) {
    mv[c] = 0;
    if (s1[c]) {
      if (alt[c] >= 0) { // splitter: alternate, fall back to the free side
        for (let k = 0; k < 2; k++) {
          const n = (rr[c] + k) & 1 ? alt[c] : next[c];
          if (occ[n] === OHUB) deliver(w, s1[c]);
          else if (occ[n] === OBELT && !s0[n]) { s0[n] = s1[c]; from[n] = c; mv[n] |= 1; }
          else continue;
          s1[c] = 0; rr[c] = (rr[c] + k + 1) & 1; break;
        }
      } else if (next[c] >= 0 && occ[next[c]] === OHUB) { deliver(w, s1[c]); s1[c] = 0; }
    }
    if (!s1[c] && s0[c]) { s1[c] = s0[c]; s0[c] = 0; mv[c] |= 2; }
    if (!s0[c]) {
      const S = sources[c];
      for (let k = 0; k < S.length; k++) {
        const j = (alt[c] >= 0 ? k : (rr[c] + k) % S.length), b = S[j];
        if (s1[b]) { s0[c] = s1[b]; s1[b] = 0; from[c] = b; mv[c] |= 1; if (alt[c] < 0) rr[c] = (j + 1) % S.length; break; }
      }
    }
  }
}

function wants(m, item) {
  if (item === ORE) return DEFS[m.t].group === 'smelt' && m.ore < BUF;
  if (item === COAL) return (m.t === 'furnace' || m.t === 'gen') && m.coal < BUF;
  return false;
}
const take = (m, item) => { if (item === ORE) m.ore++; else m.coal++; };

function stepMachines(w) {
  const { links } = w.topo, M = w.machines, { s0, s1, mv } = w;
  // 1. grab from touching belts
  for (let i = 0; i < M.length; i++) {
    const m = M[i];
    if (DEFS[m.t].group !== 'smelt' && m.t !== 'gen') continue;
    for (const c of links[i].belts) {
      if (s1[c] && wants(m, s1[c])) { take(m, s1[c]); s1[c] = 0; }
      else if (s0[c] && wants(m, s0[c])) { take(m, s0[c]); s0[c] = 0; }
    }
  }
  // 2. who can work, and power balance
  let demand = 0, solar = 0, gens = 0;
  for (let i = 0; i < M.length; i++) {
    const m = M[i], d = DEFS[m.t];
    if (m.t === 'solar') { solar += d.supply; m.st = 'ok'; }
    else if (m.t === 'gen') {
      if (m.fuel <= 0 && m.coal > 0) { m.coal--; m.fuel += 25000; }
      if (m.fuel > 0) { gens += d.supply; m.st = 'ok'; } else m.st = 'coal';
    } else {
      if (m.t === 'furnace' && m.fuel <= 0 && m.coal > 0) { m.coal--; m.fuel += 5; }
      m.st = m.out >= 2 ? (d.group === 'smelt' && !links[i].hub && !links[i].plateBelts.length ? 'nohub' : 'full') : d.group === 'smelt' && !m.ore ? 'ore' : m.t === 'furnace' && m.fuel <= 0 ? 'coal' : 'ok';
      if (d.power && m.st === 'ok') demand += d.power;
    }
  }
  w.demand = demand; w.supply = solar + gens;
  const sat = demand ? Math.min(1000, Math.floor(w.supply * 1000 / demand)) : 1000;
  const load = gens ? Math.min(1000, Math.floor(Math.max(0, demand - solar) * 1000 / gens)) : 0;
  // 3. work, then push output
  for (let i = 0; i < M.length; i++) {
    const m = M[i], d = DEFS[m.t];
    if (d.supply) { if (m.t === 'gen' && m.fuel > 0) { m.fuel -= load; m.busy += load; } continue; }
    if (m.st === 'ok') {
      const k = d.power ? sat : 1000;
      if (k < 1000) m.st = 'power';
      m.busy += k;
      m.prog += Math.floor(d.speed * (m.tiles || 1) * k / 1000);
      if (m.prog >= WORK) {
        m.prog -= WORK; m.out++;
        if (d.group === 'smelt') { m.ore--; if (m.t === 'furnace') m.fuel--; }
      }
    }
    if (!m.out) continue;
    const L = links[i];
    if (m.item === PLATE && L.hub) { while (m.out) { m.out--; deliver(w, PLATE); } continue; }
    const belts = m.item === PLATE ? L.plateBelts : L.belts, nM = m.item === PLATE ? 0 : L.mach.length, n = belts.length + nM;
    for (let k = 0; k < n; k++) {
      const j = (m.rr + k) % n;
      if (j < nM) { const o = M[L.mach[j]]; if (!wants(o, m.item)) continue; take(o, m.item); }
      else {
        const c = belts[j - nM];
        if (!s0[c]) { s0[c] = m.item; mv[c] &= ~1; } else if (!s1[c]) { s1[c] = m.item; mv[c] &= ~2; } else continue;
      }
      m.out--; m.rr = (j + 1) % n; break;
    }
  }
}

// Advance one tick. log[i] receives when each queue item was built, or why not.
function step(w, queue, log) {
  while (w.qi < queue.length) {
    const it = queue[w.qi], r = check(w, it);
    if (!r.ok) { if (log) log[w.qi] = { blocked: r.why }; w.qi++; continue; }
    if (w.stock < r.cost) break;
    w.stock -= r.cost;
    apply(w, it, w.qi);
    if (log) log[w.qi] = { tick: w.tick, cost: r.cost };
    w.qi++;
  }
  if (w.tick % 2 === 0) stepBelts(w);
  stepMachines(w);
  w.tick++;
}

function run(queue, opt = {}) {
  const w = newWorld(), log = [], curve = [], snaps = [], max = opt.maxTicks || MAX_TICKS;
  let finish = null;
  while (w.tick < max) {
    if (opt.record) {
      if (w.tick % 100 === 0) snaps.push(clone(w));
      if (w.tick % 10 === 0) curve.push(w.delivered);
    }
    step(w, queue, log);
    if (w.stock >= GOAL && w.qi >= queue.length) { finish = w.tick; break; }
    if (w.tick - w.lastPlate > STALL_TICKS) break;
  }
  curve.push(w.delivered);
  return { finish, log, curve, snaps, end: w.tick, final: w };
}

// Layout after the first k orders, ignoring cost and time.
function layoutAt(queue, k) {
  const w = newWorld();
  for (let i = 0; i < k; i++) if (check(w, queue[i]).ok) apply(w, queue[i], i);
  return w;
}

// Cheapest belt from one cell to another. Hops over existing belts.
function route(w, from, to, avoid) {
  const occ = w.topo.occ, free = c => c >= 0 && occ[c] === EMPTY && !(avoid && avoid[c]);
  const oTo = occ[to], oFrom = occ[from];
  const inTarget = c => c >= 0 && (oTo === EMPTY || oTo === OBELT ? c === to : occ[c] === oTo);
  const dist = new Float64Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1), done = new Uint8Array(N * 4);
  if (from === to) return free(from) ? { t: 'belt', path: [from], end: nb(from, 0) } : null;
  const open = [];
  const relax = (s, d, p) => { if (d < dist[s]) { dist[s] = d; prev[s] = p; open.push(s); } };
  const starts = [];
  if (oFrom === EMPTY || oFrom === OBELT) { if (oFrom === OBELT || free(from)) starts.push(from); }
  else for (let c = 0; c < N; c++) if (occ[c] === oFrom) for (let d = 0; d < 4; d++) if (free(nb(c, d))) starts.push(nb(c, d));
  for (const c of starts) for (let d = 0; d < 4; d++) relax(c * 4 + d, 0, -1);
  let best = null;
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
    const s = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (done[s]) continue; done[s] = 1;
    const c = s >> 2, dir = s & 3;
    if (oTo === EMPTY && c === to) { best = { s, end: nb(c, dir) }; break; }
    if (oTo !== EMPTY) {
      let e = -1;
      for (const d of [dir, 0, 1, 2, 3]) { const n = nb(c, d); if (inTarget(n)) { e = n; break; } }
      if (e >= 0 && !(c === from && oFrom === OBELT)) { best = { s, end: e }; break; }
    }
    for (let d = 0; d < 4; d++) {
      const turn = d === dir ? 0 : 0.3; let n = nb(c, d);
      if (free(n)) { relax(n * 4 + d, dist[s] + 1 + turn, s); continue; }
      if (oFrom === OBELT && c === from) continue;
      let k = 0;
      while (n >= 0 && occ[n] === OBELT && k < MAX_JUMP) { n = nb(n, d); k++; }
      if (k && free(n)) relax(n * 4 + d, dist[s] + 1 + JUMP_COST + turn, s);
    }
  }
  if (!best) return null;
  const path = [];
  for (let s = best.s; s >= 0; s = prev[s]) path.push(s >> 2);
  return { t: 'belt', path: path.reverse(), end: best.end };
}

root.Sim = { W, H, N, TPS, GOAL, START, ORE, PLATE, COAL, HUB, DEFS, EMPTY, OHUB, OBELT, OM, ground, newWorld, clone, step, run, check, apply, layoutAt, route, oreUnder, quad, nb, isJump };
if (typeof module !== 'undefined') module.exports = root.Sim;
})(typeof window !== 'undefined' ? window : globalThis);
