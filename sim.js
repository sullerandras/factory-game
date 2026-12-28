// Deterministic factory simulation. No DOM, integer maths only.
// The same queue always yields the same finish tick.
(function (root) {
'use strict';
const L = root.Levels || require('./levels.js');
const { LEVELS, ITEMS, ORE, PLATE, COAL, COPPER, CPLATE, IDUST, CDUST, WIRE, CIRCUIT, STEEL } = L;
const W = 36, H = 22, N = W * H, TPS = 10;
const START = 90, BRIDGE_COST = 5, MAX_BRIDGE = 5, SPLIT_COST = 5;
const MAX_TICKS = 20 * 60 * TPS, STALL_TICKS = 90 * TPS;
const HUB = { x: 17, y: 9, s: 3 };
const EMPTY = 0, OHUB = 1, OBELT = 2, OM = 3; // occupancy codes; OM + i is machine i
const WORK = 80000, BUF = 4;

// speed: work per tick (for miners, per ore tile covered); one batch takes WORK.
// a, b: items each input takes, na, nb: how many a batch uses. Slot a holds one kind at a time, unless a machine
// has a single product. make: product, by kind in slot a if it varies.
// c, nc: a second recipe that uses these in place of b, at speedC. Used only for batches that start without enough b.
const SMELT = { [ORE]: PLATE, [IDUST]: PLATE, [COPPER]: CPLATE, [CDUST]: CPLATE };
const smelter = { group: 'make', a: [ORE, IDUST, COPPER, CDUST], na: 1, make: SMELT };
const DEFS = {
  belt:    { name: 'Belt', cost: 1, desc: '5 items/s. Drag from a source to a destination. It only connects to those two, never to what it passes.' },
  bridge:  { name: 'Bridge', cost: BRIDGE_COST, desc: `Crosses over anything in a straight line, up to ${MAX_BRIDGE} tiles. Drag from where it starts to where it lands, then connect belts to its ends.` },
  miner:   { name: 'Miner', cost: 10, speed: 1000, group: 'mine', desc: '0.5/s on 4 ore tiles. No power needed.' },
  drill:   { name: 'Electric drill', cost: 35, speed: 4000, power: 3, group: 'mine', desc: '2/s on 4 ore tiles. Uses 3 power.' },
  furnace: { name: 'Coal furnace', cost: 20, speed: 8000, ...smelter, b: [COAL], desc: 'Turns 1 ore into 1 plate, 1 per second (2 full miners). Burns 1 coal per 5 plates.' },
  arc:     { name: 'Arc furnace', cost: 50, speed: 20000, power: 5, ...smelter, desc: 'Turns 1 ore into 1 plate, 2.5 per second (5 full miners). Uses 5 power, no coal.' },
  gen:     { name: 'Coal generator', cost: 60, supply: 12, b: [COAL], desc: 'Makes 12 power. Burns up to 0.4 coal/s.' },
  solar:   { name: 'Solar panel', cost: 25, supply: 2, desc: 'Makes 2 power. No fuel, no belts.' },
  crusher: { name: 'Crusher', cost: 25, speed: 16000, power: 2, group: 'make', a: [ORE, COPPER], na: 1, make: { [ORE]: IDUST, [COPPER]: CDUST }, yield: 2, desc: 'Turns 1 ore into 2 crushed ore, up to 2 ore per second. Smelt crushed ore like ore. Uses 2 power.' },
  wire:    { name: 'Wire mill', cost: 20, speed: 8000, power: 1, group: 'make', a: [CPLATE], na: 1, make: { [CPLATE]: WIRE }, yield: 2, desc: 'Turns 1 copper plate into 2 wire, 1 plate per second. Assemblers work twice as fast with wire as with copper plates. Uses 1 power.' },
  asm:     { name: 'Assembler', cost: 60, speed: 8000, power: 4, group: 'make', a: [PLATE], na: 1, b: [WIRE], nb: 3, c: [CPLATE], nc: 2, speedC: 4000, make: { [PLATE]: CIRCUIT }, desc: 'Makes circuits, in one of two ways. With wire: 1 iron plate + 3 wire, 1 per second. Without: 1 iron plate + 2 copper plates, 0.5 per second. Uses 4 power.' },
  mill:    { name: 'Steel mill', cost: 80, speed: 4000, group: 'make', a: [PLATE], na: 2, b: [COAL], nb: 1, make: { [PLATE]: STEEL }, desc: 'Turns 2 iron plates and 1 coal into 1 steel, 0.5 per second. No power needed.' },
  blast:   { name: 'Blast furnace', cost: 90, speed: 8000, power: 5, group: 'make', a: [ORE, IDUST], na: 2, b: [COAL], nb: 1, make: { [ORE]: STEEL, [IDUST]: STEEL }, desc: 'Turns 2 iron ore (or crushed iron) and 1 coal into 1 steel, 1 per second. Uses 5 power.' },
  remove:  { name: 'Demolish', cost: 0, desc: 'Drag a box. Refunds half the cost.' },
};
const UPGRADE = { drill: 'miner', arc: 'furnace' };

// Works out a level's goal list and ground from its data.
function prepare(l) {
  l.goals = Object.entries(l.goal).map(([i, n]) => [+i, n]);
  l.ground = new Uint8Array(N);
  for (const [x, y, rows, type] of l.patches)
    rows.forEach((r, j) => [...r].forEach((ch, i) => { if (ch === '#') l.ground[(y + j) * W + x + i] = type; }));
  return l;
}
LEVELS.forEach(prepare);

const inHub = (x, y) => x >= HUB.x && x < HUB.x + HUB.s && y >= HUB.y && y < HUB.y + HUB.s;
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
function nb(c, d) {
  const x = c % W + DX[d], y = (c / W | 0) + DY[d];
  return x < 0 || y < 0 || x >= W || y >= H ? -1 : y * W + x;
}
// Which side of cell a faces b. Belt hops keep to a straight line, so this holds for them too.
const side = (a, b) => { const dx = b % W - a % W; return dx > 0 ? 0 : dx < 0 ? 2 : b > a ? 1 : 3; };
const quad = (x, y) => [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1];

const NONE = []; // link lists are replaced, never mutated, so snapshots can share them
function newWorld(level = LEVELS[0]) {
  const w = {
    level, got: {}, // goal items in the hub, other than plates
    tick: 0, stock: START, delivered: 0, wasted: 0, qi: 0, lastPlate: 0, lastGoal: 0, lastBuilt: 0,
    out: new Array(N).fill(NONE),  // cells each belt sends to
    feed: new Array(N).fill(NONE), // machine cells each belt loads from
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
  for (const k of ['out', 'feed', 'belt', 's0', 's1', 'rr', 'src', 'from', 'mv']) o[k] = w[k].slice();
  o.got = Object.assign({}, w.got);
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
  // Links whose other end is missing stay stored but do nothing until something stands there.
  const pipes = [], sides = new Uint8Array(N), flow = new Array(N).fill(NONE), taps = flow.slice(), sources = flow.slice(), tapped = [];
  const links = w.machines.map(() => ({ belts: [], mach: [], hub: false }));
  for (const c of cells) { flow[c] = []; taps[c] = []; sources[c] = []; }
  for (const c of cells) {
    for (const n of w.out[c]) {
      if (occ[n] === EMPTY) continue;
      pipes.push([c, n]);
      if (occ[n] >= OM) taps[c].push(occ[n] - OM); else flow[c].push(n);
    }
    for (const n of w.feed[c]) if (occ[n] >= OM) { pipes.push([n, c]); links[occ[n] - OM].belts.push(c); }
  }
  for (const [a, b] of pipes) { sides[a] |= 1 << side(a, b); sides[b] |= 1 << side(b, a); }
  // Splitters push; plain belts are pulled from, so that merging lines take turns.
  for (const c of cells) if (flow[c].length === 1 && occ[flow[c][0]] === OBELT) sources[flow[c][0]].push(c);
  const order = [], seen = new Uint8Array(N);
  const visit = c => {
    seen[c] = 1;
    for (const n of flow[c]) if (occ[n] === OBELT && !seen[n]) visit(n);
    order.push(c); // post-order: downstream first
  };
  for (const c of cells) if (!seen[c]) visit(c);
  // Machines that touch hand over directly.
  const touch = [];
  w.machines.forEach((m, i) => {
    const L = links[i];
    for (const c of quad(m.x, m.y)) for (let d = 0; d < 4; d++) {
      const n = nb(c, d); if (n < 0) continue;
      const o = occ[n], j = o - OM;
      if (o === OHUB) { if (!L.hub && makes(m).some(it => counts(w, it))) touch.push([c, n]); L.hub = true; }
      else if (j >= 0 && j !== i && DEFS[m.t].group && !L.mach.includes(j) && makes(m).some(it => accepts(w.machines[j].t, it))) { L.mach.push(j); touch.push([c, n]); }
    }
  });
  for (const c of order) if (taps[c].length) tapped.push(c);
  w.topo = { occ, pipes, sides, flow, taps, tapped, sources, order, links, touch };
}

// The kind of ore covering most of a 2x2 spot, and how many tiles of it.
function oreUnder(level, x, y) {
  const n = {}; let item = ORE;
  for (const c of quad(x, y)) { const t = level.ground[c]; if (t) n[t] = (n[t] || 0) + 1; }
  for (const t in n) if (n[t] > (n[item] || 0)) item = +t;
  return { item, tiles: n[item] || 0 };
}
const span = (a, b) => Math.abs(a % W - b % W) + Math.abs((a / W | 0) - (b / W | 0));
const isJump = (a, b) => span(a, b) > 1;
const isLine = it => it.t === 'belt' || it.t === 'bridge'; // orders made of links

// Links a belt order makes, in flow order. `from` is a machine cell or -1, `end` any cell or -1.
// An empty path joins a machine to a belt it touches.
function pipesOf(it) {
  const all = [it.from, ...it.path, it.end].filter(c => c >= 0);
  return all.slice(1).map((c, i) => [all[i], c]);
}
// A side of a belt carries one link, so a new link replaces a dead one there.
function addLink(w, a, b) {
  for (const [c, o] of [[a, b], [b, a]]) if (w.belt[c]) {
    const other = n => side(c, n) !== side(c, o);
    w.out[c] = w.out[c].filter(other); w.feed[c] = w.feed[c].filter(other);
  }
  if (w.belt[a]) w.out[a] = [...w.out[a], b]; else w.feed[b] = [...w.feed[b], a];
}

// What a belt tile is worth: its half of every link, plus its splits.
function beltValue(w, c) {
  let v = 0, outs = 0;
  for (const [a, b] of w.topo.pipes) {
    if (a === c) outs++; else if (b !== c) continue;
    v += (isJump(a, b) ? span(a, b) * BRIDGE_COST : 1) / 2;
  }
  return v + Math.max(0, outs - 1) * SPLIT_COST;
}

// Returns {cost, ok, why}. Cost may be negative (demolition refund).
function check(w, it) {
  const occ = w.topo.occ, no = why => ({ ok: false, cost: 0, why });
  if (isLine(it)) {
    const p = it.path, L = pipesOf(it), used = (a, b) => w.belt[a] && w.topo.sides[a] >> side(a, b) & 1;
    if (it.t === 'bridge') {
      const [a, b] = p, n = span(a, b);
      if (a % W !== b % W && (a / W | 0) !== (b / W | 0)) return no('A bridge has to be straight');
      if (n < 2) return no('Too short for a bridge, use a belt');
      if (n > MAX_BRIDGE) return no(`A bridge spans at most ${MAX_BRIDGE} tiles`);
      if (p.some(c => occ[c] !== EMPTY && occ[c] !== OBELT)) return no('A bridge has to start and land on open ground or a belt');
    }
    for (let i = 0; i < p.length; i++) {
      if (occ[p[i]] !== EMPTY) { // only an open end may be an existing belt: that is where the two join
        const open = (i === 0 && it.from < 0) || (i === p.length - 1 && it.end < 0);
        if (!open || occ[p[i]] !== OBELT || !L.length) return no('Something is in the way');
      }
    }
    if (!p.length && occ[it.end] !== OBELT) return no('The belt it connects to is missing');
    const src = it.from >= 0 ? occ[it.from] : EMPTY, dst = it.end >= 0 ? occ[it.end] : EMPTY;
    if (src >= OM && !DEFS[w.machines[src - OM].t].group) return no(`${DEFS[w.machines[src - OM].t].name}: nothing to carry away`);
    if (dst >= OM) { const t = w.machines[dst - OM].t; if (!DEFS[t].a && !DEFS[t].b) return no(`${DEFS[t].name}: takes no deliveries`); }
    // Priced by what is drawn: half a plate per half segment, rounded up per order.
    const isBelt = c => w.belt[c] || p.includes(c);
    let halves = 0, len = 0, bridge = 0, splits = 0;
    for (const [a, b] of L) {
      if (used(a, b) || used(b, a)) return no('That side of the belt is already connected');
      if (isJump(a, b)) { len += span(a, b); bridge += span(a, b) * BRIDGE_COST; }
      else halves += (isBelt(a) ? 1 : 0) + (isBelt(b) ? 1 : 0);
      // every way out of a tile after the first is a split, whether it feeds a belt or a machine
      if (w.belt[a] && w.out[a].some(n => side(a, n) !== side(a, b))) splits++;
    }
    const flat = Math.ceil(halves / 2) || (bridge ? 0 : 1), split = splits * SPLIT_COST;
    return { ok: true, cost: flat + bridge + split, len: len + flat, split };
  }
  if (it.t === 'remove') {
    let val = 0, any = false;
    for (let y = it.y; y <= it.y1; y++) for (let x = it.x; x <= it.x1; x++) if (w.belt[y * W + x]) { any = true; val += beltValue(w, y * W + x); }
    for (const m of w.machines) if (hits(m, it)) { any = true; val += DEFS[m.t].cost; }
    return any ? { ok: true, cost: -Math.floor(val / 2) } : no('Nothing to demolish');
  }
  if (it.x < 0 || it.y < 0 || it.x > W - 2 || it.y > H - 2) return no('Outside the map');
  const d = DEFS[it.t];
  if (d.group === 'mine' && !oreUnder(w.level, it.x, it.y).tiles) return no('Needs ore or coal underneath');
  const cs = quad(it.x, it.y), old = occ[cs[0]] >= OM ? w.machines[occ[cs[0]] - OM] : null;
  if (old && UPGRADE[it.t] === old.t && old.x === it.x && old.y === it.y)
    return { ok: true, cost: d.cost - (DEFS[old.t].cost >> 1), upgrade: true };
  if (cs.some(c => occ[c] !== EMPTY)) return no('Something is in the way');
  return { ok: true, cost: d.cost };
}
const hits = (m, r) => m.x + 1 >= r.x && m.x <= r.x1 && m.y + 1 >= r.y && m.y <= r.y1;

function apply(w, it, qi) {
  if (isLine(it)) {
    for (const c of it.path) if (!w.belt[c]) { w.belt[c] = 1; w.src[c] = qi; }
    for (const [a, b] of pipesOf(it)) addLink(w, a, b);
  } else if (it.t === 'remove') {
    for (let y = it.y; y <= it.y1; y++) for (let x = it.x; x <= it.x1; x++) {
      const c = y * W + x;
      if (!w.belt[c]) continue;
      w.belt[c] = w.s0[c] = w.s1[c] = w.mv[c] = 0; w.src[c] = w.from[c] = -1; w.out[c] = w.feed[c] = NONE;
    }
    w.machines = w.machines.filter(m => !hits(m, it));
    // drop links to whatever is gone
    const there = n => w.belt[n] || inHub(n % W, n / W | 0) || w.machines.some(m => quad(m.x, m.y).includes(n));
    for (let c = 0; c < N; c++) if (w.belt[c]) { w.out[c] = w.out[c].filter(there); w.feed[c] = w.feed[c].filter(there); }
  } else {
    const m = { t: it.t, x: it.x, y: it.y, qi, a: 0, b: 0, c: 0, rec: '', kind: 0, fuel: 0, out: 0, prog: 0, rr: 0, busy: 0, born: w.tick, st: 'idle', item: 0, tiles: 0 };
    if (DEFS[it.t].group === 'mine') { const u = oreUnder(w.level, it.x, it.y); m.item = u.item; m.tiles = u.tiles; }
    const i = w.machines.findIndex(o => o.x === it.x && o.y === it.y);
    if (i >= 0) w.machines[i] = m; else w.machines.push(m);
  }
  rebuild(w);
}

function deliver(w, item) {
  if (item === PLATE) { w.stock++; w.delivered++; w.lastPlate = w.tick; }
  else if (w.level.goal[item]) { w.got[item] = (w.got[item] || 0) + 1; if (w.got[item] <= w.level.goal[item]) w.lastGoal = w.tick; }
  else w.wasted++;
}
const have = (w, item) => item === PLATE ? w.stock : w.got[item] || 0;
const goalMet = w => w.level.goals.every(([i, n]) => have(w, i) >= n);
const counts = (w, item) => item === PLATE || w.level.goal[item] > 0; // worth something in the hub

function stepBelts(w) {
  const { occ, sources, order, flow, taps, tapped } = w.topo, { s0, s1, rr, from, mv } = w;
  // Connected machines take what they need first, the rest travels on.
  for (const c of tapped) for (const i of taps[c]) if (s1[c] && wants(w.machines[i], s1[c])) { take(w.machines[i], s1[c]); s1[c] = 0; }
  for (const c of order) {
    const F = flow[c], split = F.length > 1;
    mv[c] = 0;
    if (s1[c] && split) { // splitter: take turns, skipping sides that are full
      for (let k = 0; k < F.length; k++) {
        const j = (rr[c] + k) % F.length, n = F[j];
        if (occ[n] === OHUB) deliver(w, s1[c]);
        else if (!s0[n]) { s0[n] = s1[c]; from[n] = c; mv[n] |= 1; }
        else continue;
        s1[c] = 0; rr[c] = (j + 1) % F.length; break;
      }
    } else if (s1[c] && F.length && occ[F[0]] === OHUB) { deliver(w, s1[c]); s1[c] = 0; }
    if (!s1[c] && s0[c]) { s1[c] = s0[c]; s0[c] = 0; mv[c] |= 2; }
    if (!s0[c]) {
      const S = sources[c];
      for (let k = 0; k < S.length; k++) {
        const j = (split ? k : (rr[c] + k) % S.length), b = S[j];
        if (s1[b]) { s0[c] = s1[b]; s1[b] = 0; from[c] = b; mv[c] |= 1; if (!split) rr[c] = (j + 1) % S.length; break; }
      }
    }
  }
}

for (const k in DEFS) { // lookups by item, for speed
  const d = DEFS[k]; d.inA = []; d.inC = []; d.takes = [];
  for (const i in ITEMS) { d.inA[i] = !!d.a && d.a.includes(+i); d.inC[i] = !!d.c && d.c.includes(+i); d.takes[i] = d.inA[i] || d.inC[i] || (!!d.b && d.b.includes(+i)); }
  d.single = !!d.make && new Set(Object.values(d.make)).size === 1;
}
const accepts = (t, item) => DEFS[t].takes[item];
const makes = m => DEFS[m.t].group === 'mine' ? [m.item] : DEFS[m.t].make ? Object.values(DEFS[m.t].make) : [];
const wants = (m, item) => { const d = DEFS[m.t]; return d.takes[item] && (d.inA[item] ? m.a < BUF && (!m.a || m.kind === item || d.single) : d.inC[item] ? m.c < BUF : m.b < BUF); };
const take = (m, item) => { const d = DEFS[m.t]; if (d.inA[item]) { m.a++; m.kind = item; } else if (d.inC[item]) m.c++; else m.b++; };
// Which recipe the batch in progress uses, 'b' or 'c'. It is chosen when the batch starts and kept until it is done.
const choose = (m, d) => m.rec || (d.nb && m.b < d.nb ? (d.nc && m.c >= d.nc ? 'c' : '') : 'b');

function stepMachines(w) {
  const { links } = w.topo, M = w.machines, { s0, s1, mv, from } = w;
  // 1. who can work, and power balance
  let demand = 0, solar = 0, gens = 0;
  for (let i = 0; i < M.length; i++) {
    const m = M[i], d = DEFS[m.t];
    if (m.t === 'solar') { solar += d.supply; m.st = 'ok'; }
    else if (m.t === 'gen') {
      if (m.fuel <= 0 && m.b > 0) { m.b--; m.fuel += 25000; }
      if (m.fuel > 0) { gens += d.supply; m.st = 'ok'; } else m.st = 'b';
    } else {
      if (m.t === 'furnace' && m.fuel <= 0 && m.b > 0) { m.b--; m.fuel += 5; }
      const L = links[i], next = d.make && m.a ? d.make[m.kind] : m.item;
      // a new kind of product waits until the last of the old kind is out
      if (m.out >= 2 || (m.out && next !== m.item)) m.st = L.belts.length || L.mach.length || (L.hub && d.make && counts(w, m.item)) ? 'full' : 'noout';
      else if (d.make && m.a < d.na) m.st = 'a';
      else if (m.t === 'furnace' ? m.fuel <= 0 : !choose(m, d)) m.st = 'b';
      else { m.st = 'ok'; m.rec = choose(m, d); }
      if (d.power && m.st === 'ok') demand += d.power;
    }
  }
  w.demand = demand; w.supply = solar + gens;
  const sat = demand ? Math.min(1000, Math.floor(w.supply * 1000 / demand)) : 1000;
  const load = gens ? Math.min(1000, Math.floor(Math.max(0, demand - solar) * 1000 / gens)) : 0;
  // 2. work, then push output
  for (let i = 0; i < M.length; i++) {
    const m = M[i], d = DEFS[m.t];
    if (d.supply) { if (m.t === 'gen' && m.fuel > 0) { m.fuel -= load; m.busy += load; } continue; }
    if (m.st === 'ok') {
      const k = d.power ? sat : 1000;
      if (k < 1000) m.st = 'power';
      m.busy += k;
      m.prog += Math.floor((m.rec === 'c' ? d.speedC : d.speed) * (m.tiles || 1) * k / 1000);
      if (m.prog >= WORK) {
        m.prog -= WORK; m.out += d.yield || 1;
        if (d.make) { m.item = d.make[m.kind]; m.a -= d.na; if (m.rec === 'c') m.c -= d.nc; else if (d.nb) m.b -= d.nb; if (m.t === 'furnace') m.fuel--; }
        m.rec = '';
      }
    }
    if (!m.out) continue;
    const L = links[i];
    if (L.hub && d.make && counts(w, m.item)) { while (m.out) { m.out--; deliver(w, m.item); } continue; }
    const belts = L.belts, nM = L.mach.length, n = belts.length + nM;
    for (let k = 0; k < n; k++) {
      const j = (m.rr + k) % n;
      if (j < nM) { const o = M[L.mach[j]]; if (!wants(o, m.item)) continue; take(o, m.item); }
      else {
        const c = belts[j - nM];
        if (!s0[c]) { s0[c] = m.item; mv[c] |= 1; from[c] = w.feed[c].find(s => w.topo.occ[s] === OM + i); } else if (!s1[c]) { s1[c] = m.item; mv[c] &= ~2; } else continue;
      }
      m.out--; m.rr = (j + 1) % n;
      if (m.st === 'full') m.st = 'ok'; // something just left, so it is not blocked any more
      break;
    }
  }
}

// Advance one tick. log[i] receives when each queue item was built, or why not.
function step(w, queue, log) {
  while (w.qi < queue.length) {
    const it = queue[w.qi];
    // nothing changes the layout while an order waits for plates, so check it once
    if (!w.pend || w.pend.it !== it || w.pend.qi !== w.qi) w.pend = { it, qi: w.qi, r: check(w, it) };
    const r = w.pend.r;
    if (!r.ok) { if (log) log[w.qi] = { blocked: r.why }; w.qi++; continue; }
    if (w.stock < r.cost) break;
    w.stock -= r.cost;
    apply(w, it, w.qi); w.pend = null; w.lastBuilt = w.tick;
    if (log) log[w.qi] = { tick: w.tick, cost: r.cost, len: r.len };
    w.qi++;
  }
  if (w.tick % 2 === 0) stepBelts(w);
  stepMachines(w);
  w.tick++;
}

// Items towards the goal so far; surplus of one does not make up for another. Plates count as delivered, not net.
function progress(w) {
  let n = 0;
  for (const [i, need] of w.level.goals) n += i === PLATE ? w.delivered : Math.min(need, have(w, i));
  return n;
}

function run(queue, opt = {}) {
  const w = newWorld(opt.level), log = [], curve = [], goalCurve = [], snaps = [], max = opt.maxTicks || Math.max(MAX_TICKS, w.level.medals ? w.level.medals[2].ticks * 1.2 : 0);
  let finish = null;
  while (w.tick < max) {
    if (opt.record) {
      if (w.tick % 100 === 0) snaps.push(clone(w));
      if (w.tick % 10 === 0) { curve.push(w.delivered); goalCurve.push(progress(w)); }
    }
    step(w, queue, log);
    if (w.qi >= queue.length && goalMet(w)) { finish = w.tick; break; }
    // Plates count as progress while something still needs them.
    const money = w.qi < queue.length || w.stock < (w.level.goal[PLATE] || 0);
    // A new order gets time to show what it does.
    if (w.tick - Math.max(w.lastGoal, w.lastBuilt, money ? w.lastPlate : 0) > STALL_TICKS) break;
  }
  curve.push(w.delivered); goalCurve.push(progress(w));
  return { finish, log, curve, goalCurve, snaps, end: w.tick, final: w };
}

// Layout after the first k orders, ignoring cost and time.
function layoutAt(queue, k, level) {
  const w = newWorld(level);
  for (let i = 0; i < k; i++) if (check(w, queue[i]).ok) apply(w, queue[i], i);
  return w;
}

// Cheapest belt from one thing to another. Never crosses anything: that takes a bridge. Null if there is none,
// or if the two are already linked.
function route(w, from, to, avoid) {
  const { occ, sides, pipes } = w.topo, oTo = occ[to], oFrom = occ[from];
  const free = c => c >= 0 && occ[c] === EMPTY && !(avoid && avoid[c]);
  const id = c => occ[c] === EMPTY || occ[c] === OBELT ? -1 - c : occ[c], idF = id(from), idT = id(to);
  if (idF === idT || oFrom === OHUB) return null;
  if (pipes.some(([a, b]) => (id(a) === idF && id(b) === idT) || (id(a) === idT && id(b) === idF))) return null;
  // may a link leave c on side d / arrive in n coming from side d?
  const leave = (c, d) => occ[c] !== OBELT || !(sides[c] >> d & 1);
  const arrive = (n, d) => id(n) === idT && (oTo !== OBELT || !(sides[n] >> ((d + 2) & 3) & 1));
  const machine = oFrom >= OM, src = {};
  const dist = new Float64Array(N * 4).fill(Infinity), prev = new Int32Array(N * 4).fill(-1), done = new Uint8Array(N * 4);
  const open = [];
  const relax = (s, d, p) => { if (d < dist[s]) { dist[s] = d; prev[s] = p; open.push(s); } };
  if (machine) {
    for (let c = 0; c < N; c++) if (occ[c] === oFrom) for (let d = 0; d < 4; d++) {
      const n = nb(c, d); if (n < 0) continue;
      if (oTo === OBELT && arrive(n, d)) return { t: 'belt', from: c, path: [], end: n };
      if (free(n)) { src[n * 4 + d] = c; relax(n * 4 + d, 1, -1); }
    }
  } else if (oFrom === OBELT || free(from)) for (let d = 0; d < 4; d++) relax(from * 4 + d, 0, -1);
  let best = null;
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (dist[open[i]] < dist[open[bi]]) bi = i;
    const s = open[bi]; open[bi] = open[open.length - 1]; open.pop();
    if (done[s]) continue; done[s] = 1;
    const c = s >> 2, dir = s & 3;
    if (oTo === EMPTY) { if (c === to) { best = { s, end: -1 }; break; } }
    else {
      const d = [dir, 0, 1, 2, 3].find(d => { const n = nb(c, d); return n >= 0 && leave(c, d) && arrive(n, d); });
      if (d != null) { best = { s, end: nb(c, d) }; break; }
    }
    for (let d = 0; d < 4; d++) {
      if (!leave(c, d)) continue;
      const n = nb(c, d);
      if (free(n)) relax(n * 4 + d, dist[s] + 1 + (d === dir ? 0 : 0.3), s);
    }
  }
  if (!best) return null;
  const path = []; let first = best.s;
  for (let s = best.s; s >= 0; s = prev[s]) { path.push(s >> 2); first = s; }
  return { t: 'belt', from: machine ? src[first] : -1, path: path.reverse(), end: best.end };
}

root.Sim = { W, H, N, TPS, START, ...L, have, goalMet, counts, accepts, HUB, DEFS, EMPTY, OHUB, OBELT, OM, prepare, newWorld, clone, step, run, check, apply, layoutAt, route, oreUnder, quad, nb, side, isJump, isLine, pipesOf, MAX_BRIDGE, SPLIT_COST };
if (typeof module !== 'undefined') module.exports = root.Sim;
})(typeof window !== 'undefined' ? window : globalThis);
