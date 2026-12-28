// Quick games: a random map and goal made from a number, so the same number is always the same game.
(function (root) {
'use strict';
const S = root.Sim || require('./sim.js');
const { W, H, HUB, DEFS, ORE, PLATE, COAL, COPPER, CPLATE, CIRCUIT, STEEL } = S;
const MAX_SEED = 999999;
// Roughly how much work one item is, in plates. A game's total is split over its products, so games run to a similar length.
const EFFORT = { [PLATE]: 1, [CPLATE]: 1, [CIRCUIT]: 5, [STEEL]: 2.5 };

function random(seed) { // mulberry32
  return () => { let t = seed = seed + 0x6D2B79F5 | 0; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function quickGame(seed) {
  const rnd = random(seed), int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), patches = [];
  let placed = [];
  // Empty tiles between two rectangles, along x plus along y.
  const gap = (a, b) => Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w) + Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h);
  const hub = { x: HUB.x, y: HUB.y, w: HUB.s, h: HUB.s };
  // near, far: distance to the hub.
  const patch = (type, [w0, w1], [h0, h1], near, far) => {
    const w = int(w0, w1), h = int(h0, h1);
    for (let i = 0; i < 500; i++) {
      const r = { x: int(1, W - 1 - w), y: int(1, H - 1 - h), w, h }, d = gap(r, hub);
      if (d < near || d > far || placed.some(p => gap(p, r) < 2)) continue;
      const cut = w > 2 && h > 2 && w + h > 6 ? .6 : 0; // rounded corners, unless that could leave no full spot for a miner
      const rows = [...Array(h).keys()].map(y => [...Array(w).keys()].map(x => (x === 0 || x === w - 1) && (y === 0 || y === h - 1) && rnd() < cut ? '.' : '#').join(''));
      placed.push(r); patches.push([r.x, r.y, rows, type]); return true;
    }
    return false;
  };

  const items = [PLATE, CPLATE, CIRCUIT, STEEL], kinds = [];
  for (let n = int(1, 3); n; n--) kinds.push(items.splice(int(0, items.length - 1), 1)[0]);
  const total = int(10, 20) * 100, share = kinds.map(() => 1 + rnd() * 2), sum = share.reduce((a, b) => a + b), goal = {};
  kinds.forEach((k, i) => { goal[k] = Math.max(50, Math.round(total * share[i] / sum / EFFORT[k] / 50) * 50); });

  // Iron and coal close enough to start with, then richer ground further out.
  const copper = goal[CPLATE] || goal[CIRCUIT], moreCoal = goal[STEEL] || rnd() < .7; // the first coal patch may hold just one machine
  const layout = () => patch(ORE, [2, 5], [2, 4], 3, 8) && patch(COAL, [3, 4], [2, 3], 3, 8)
    && (!copper || (patch(COPPER, [2, 4], [2, 3], 4, 13) && patch(COPPER, [2, 5], [2, 4], 6, 99)))
    && patch(ORE, [4, 7], [3, 6], 7, 99) && (!moreCoal || patch(COAL, [3, 5], [3, 4], 7, 99));
  while (!layout()) { placed = []; patches.length = 0; } // something did not fit: start over

  return S.prepare({ id: 'quick-' + seed, seed, quick: true, name: 'Quick game', goal, patches, tools: Object.keys(DEFS),
    hint: 'A random map and goal, with every building available. Reach the goal to get it done.' });
}
// The number in what someone typed or in a level id, or null.
const parseSeed = s => { const m = /^\s*(?:quick-|#)?(\d{1,6})\s*$/.exec(s), n = m ? +m[1] : 0; return n >= 1 && n <= MAX_SEED ? n : null; };
const randomSeed = () => 1 + Math.floor(Math.random() * MAX_SEED);

root.Quick = { quickGame, parseSeed, randomSeed };
if (typeof module !== 'undefined') module.exports = root.Quick;
})(typeof window !== 'undefined' ? window : globalThis);
