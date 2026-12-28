// Hand-written plans: balance checks for level 1, and starting points for solve.js on the others.
const S = require('./sim.js'), assert = require('assert');
const at = (x, y) => y * S.W + x;
function plan(f, level, q = []) {
  const put = (t, x, y) => { const it = { t, x, y }, r = S.check(S.layoutAt(q, q.length, level), it); assert(r.ok, `${t} ${x},${y}: ${r.why}`); q.push(it); };
  const belt = (x, y, x1, y1) => { const b = S.route(S.layoutAt(q, q.length, level), at(x, y), at(x1, y1)); assert(b, `no route ${x},${y}`); const r = S.check(S.layoutAt(q, q.length, level), b); assert(r.ok, `belt ${x},${y}: ${r.why}`); q.push(b); };
  f(put, belt); return q;
}
const start = (put, belt) => {
  put('miner', 8, 6); belt(9, 7, 10, 9); belt(10, 9, 17, 9);  // iron line to the hub
  put('miner', 11, 14); belt(11, 14, 11, 9);                   // coal joins it
  put('furnace', 12, 7); belt(12, 9, 12, 8); belt(13, 8, 13, 9); // in from the line, plates back onto it
  put('miner', 8, 4); belt(9, 5, 10, 7);
};
// All coal: more cheap miners and furnaces, fed from the big patch.
const coal = (put, belt) => {
  start(put, belt);
  belt(29, 17, 29, 10); belt(29, 10, 19, 10); belt(26, 5, 26, 10);
  put('miner', 27, 14); belt(28, 14, 29, 14); put('miner', 27, 4); belt(27, 5, 26, 5);
  put('furnace', 24, 8); belt(25, 10, 25, 9); belt(24, 9, 24, 10);
  put('miner', 27, 16); belt(28, 16, 29, 16); put('miner', 30, 14); belt(30, 14, 29, 14);
  put('furnace', 24, 11); belt(25, 10, 25, 11); belt(24, 11, 24, 10);
  put('miner', 30, 16); belt(30, 16, 29, 16);
  put('furnace', 22, 8); belt(23, 10, 23, 9); belt(22, 9, 22, 10);
  put('furnace', 22, 11); belt(23, 10, 23, 11); belt(22, 11, 22, 10);
};
// Electric: stay on the starting patch, power from a generator on the coal.
const electric = (put, belt) => {
  start(put, belt);
  put('furnace', 14, 7); belt(14, 9, 14, 8); belt(15, 8, 15, 9); put('gen', 13, 14);
  put('drill', 8, 6); put('arc', 14, 7); put('drill', 8, 4);
};
// Both: electric start patch, then the big patch.
const mixed = (put, belt) => {
  coal(put, belt);
  put('gen', 24, 6); belt(26, 7, 25, 7); put('drill', 27, 14); put('arc', 22, 8); put('drill', 27, 16);
};

// One mixed belt to the hub. Machines take what they need from it and put their product back.
const above = (put, belt, t, x) => { put(t, x, 7); belt(x, 9, x, 8); belt(x + 1, 8, x + 1, 9); };
const below = (put, belt, t, x) => { put(t, x, 10); belt(x, 9, x, 10); belt(x + 1, 10, x + 1, 9); };
const starters = {
  copper: (put, belt) => {
    put('miner', 9, 4); belt(9, 5, 10, 9); belt(10, 9, 17, 9); put('miner', 14, 14); belt(14, 14, 11, 13); belt(11, 13, 11, 9);
    above(put, belt, 'furnace', 12); put('miner', 11, 4); belt(11, 5, 10, 7);
    put('miner', 5, 14); belt(6, 14, 10, 9); below(put, belt, 'furnace', 12);
  },
  seams: (put, belt) => {
    put('miner', 9, 5); belt(9, 6, 10, 9); belt(10, 9, 17, 9); put('miner', 14, 14); belt(14, 14, 11, 13); belt(11, 13, 11, 9);
    above(put, belt, 'furnace', 12); put('miner', 25, 16); belt(25, 16, 19, 11);
    put('miner', 6, 15); belt(7, 15, 10, 9); below(put, belt, 'furnace', 12);
  },
  circuits: (put, belt) => {
    put('miner', 9, 5); belt(9, 6, 10, 9); belt(10, 9, 17, 9); put('miner', 14, 14); belt(14, 14, 11, 13); belt(11, 13, 11, 9);
    above(put, belt, 'furnace', 12); put('miner', 11, 5); belt(11, 6, 10, 8);
    put('miner', 5, 13); belt(6, 13, 10, 9); below(put, belt, 'furnace', 12);
    put('solar', 0, 0); put('solar', 2, 0); above(put, belt, 'asm', 14);
  },
  steel: (put, belt) => {
    put('miner', 8, 4); belt(8, 5, 8, 9); belt(8, 9, 17, 9); put('miner', 12, 14); belt(12, 14, 11, 13); belt(11, 13, 11, 9);
    above(put, belt, 'furnace', 12); put('miner', 10, 4); belt(10, 5, 10, 9);
    put('miner', 24, 4); belt(24, 5, 11, 9); below(put, belt, 'furnace', 12);
    put('solar', 0, 0); put('solar', 2, 0); above(put, belt, 'asm', 14); below(put, belt, 'mill', 14);
  },
};
// The same plans with a blast furnace in the steel mill's place, power for it, and its own iron from the far patch.
const blasted = (q, level) => plan((put, belt) => {
  belt(28, 13, 15, 12); belt(15, 12, 15, 11); put('miner', 28, 14); belt(28, 14, 28, 13);
  put('miner', 30, 14); belt(30, 14, 28, 13);
}, level, q.flatMap(o => o.t === 'mill' ? [...[6, 8, 10].map(x => ({ t: 'solar', x, y: 0 })), { ...o, t: 'blast' }] : [o]));
const seeds = level => { const s = basic(level); return level.tools.includes('blast') ? [...s, ...s.map(q => blasted(q, level))] : s; };
const basic = level => level.id === 'iron' ? [start, coal, electric, mixed].map(f => plan(f, level)) : [plan(starters[level.id], level), ...(level.tools.includes('wire') ? [plan((put, belt) => {
  // wire mill upstream of the assembler, which touches both it and the hub
  const later = (t, x, y) => { if (t !== 'asm') put(t, x, y); }, skip = (x, y, x1, y1) => { if (!(x >= 14 && y >= 8 && y <= 9 && y1 <= 9 && x1 <= 15)) belt(x, y, x1, y1); };
  starters[level.id](later, skip);
  put('wire', 14, 7); belt(14, 9, 14, 8); put('asm', 16, 7); belt(16, 9, 16, 8); put('solar', 4, 0);
}, level)] : [])];
module.exports = { plan, start, coal, electric, mixed, at, starters, seeds };
