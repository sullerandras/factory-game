// node test.js : rule checks plus hand-written strategies used to judge balance.
const S = require('./sim.js'), assert = require('assert');
const at = (x, y) => y * S.W + x;
function plan(f) {
  const q = [];
  const put = (t, x, y) => { const it = { t, x, y }, r = S.check(S.layoutAt(q, q.length), it); assert(r.ok, `${t} ${x},${y}: ${r.why}`); q.push(it); };
  const belt = (x, y, x1, y1) => { const b = S.route(S.layoutAt(q, q.length), at(x, y), at(x1, y1)); assert(b, `no route ${x},${y}`); const r = S.check(S.layoutAt(q, q.length), b); assert(r.ok, `belt ${x},${y}: ${r.why}`); q.push(b); };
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
module.exports = { plan, start, coal, electric, mixed, at };
if (require.main === module) {
  for (const [name, f] of Object.entries({ start, coal, electric, mixed })) {
    const q = plan(f), t0 = process.hrtime.bigint(), r = S.run(q, { record: true }), ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(name.padEnd(9), r.finish ? (r.finish / 10).toFixed(1) + 's' : `unfinished, ${r.final.delivered} plates`, `| ${q.length} orders, sim ${ms.toFixed(0)}ms, wasted ${r.final.wasted}`);
    console.log('   built at', r.log.map(l => l.blocked || l.tick / 10).join(' '));
    assert(r.finish || name === 'start', name + ' should finish');
    assert.strictEqual(S.run(q).finish, r.finish, 'deterministic');
    // resuming from a snapshot (what scrubbing does) must match the full run
    const w = S.clone(r.snaps[Math.min(10, r.snaps.length - 1)]);
    while (w.tick < r.end) S.step(w, q);
    assert.strictEqual(w.stock, r.final.stock); assert.strictEqual(w.delivered, r.final.delivered);
  }
  // belts never cross; a bridge does, priced by length; branching from a belt costs extra
  let w = S.newWorld(), b = S.route(w, at(2, 0), at(2, 21)); S.apply(w, b, 0);
  assert.strictEqual(S.route(w, at(0, 10), at(5, 10)), null, 'no silent hop');
  const bridge = (x, y, x1, y1) => ({ t: 'bridge', from: -1, path: [at(x, y), at(x1, y1)], end: -1 });
  assert.strictEqual(S.check(w, bridge(1, 10, 3, 10)).cost, 10); assert.strictEqual(S.check(w, bridge(1, 10, 6, 10)).cost, 25);
  for (const bad of [bridge(1, 10, 7, 10), bridge(3, 10, 4, 10), bridge(1, 10, 3, 11), bridge(15, 10, 18, 10)]) assert(!S.check(w, bad).ok);
  { // items cross, and the belt below is untouched
    const e = S.newWorld(); let k = 0; const put = it => { const r = S.check(e, it); assert(r.ok, r.why); S.apply(e, it, k++); };
    put({ t: 'belt', from: -1, path: [at(12, 0), at(12, 1), at(12, 2), at(12, 3), at(12, 4), at(12, 5), at(12, 6), at(12, 7), at(12, 8), at(12, 9), at(12, 10), at(12, 11)], end: -1 });
    put({ t: 'miner', x: 8, y: 5 }); put(S.route(e, at(9, 6), at(11, 9))); put(bridge(11, 9, 13, 9)); put(S.route(e, at(13, 9), at(17, 9)));
    for (let i = 0; i < 600; i++) S.step(e, []);
    assert(e.wasted > 5); assert(![...Array(12).keys()].some(y => e.s0[at(12, y)] || e.s1[at(12, y)]));
    assert.strictEqual(S.check(e, { t: 'remove', x: 11, y: 9, x1: 13, y1: 9 }).cost, -6, 'half of: bridge 10, a half belt at each end, the crossed tile');
  }
  { // priced by drawn length: two halves make one, whatever they connect
    const e = S.newWorld(), cost = (from, path, end) => S.check(e, { t: 'belt', from, path, end }).cost;
    S.apply(e, { t: 'miner', x: 8, y: 5 }, 0); S.apply(e, { t: 'furnace', x: 11, y: 5 }, 1);
    assert.strictEqual(cost(-1, [at(2, 2), at(3, 2)], -1), 1, 'neighbouring tiles');
    assert.strictEqual(cost(at(9, 5), [at(10, 5)], at(11, 5)), 1, 'machine to machine across one tile');
    assert.strictEqual(cost(-1, [at(2, 2), at(3, 2), at(4, 2)], -1), 2);
    const two = S.newWorld(); S.apply(two, { t: 'belt', from: -1, path: [at(2, 2), at(3, 2), at(4, 2), at(5, 2), at(6, 2)], end: -1 }, 0);
    assert.strictEqual(S.check(two, { t: 'remove', x: 2, y: 2, x1: 6, y1: 2 }).cost, -2, 'refunds half of the 4 it cost');
  }
  const s = S.route(w, at(2, 5), at(6, 5)); assert(S.check(w, s).ok); assert.strictEqual(S.check(w, s).cost, 4 + 5, 'length plus split'); S.apply(w, s, 1);
  assert.strictEqual(w.topo.flow[at(2, 5)].length, 2, 'splitter');
  assert(!S.check(w, { t: 'miner', x: 0, y: 0 }).ok); assert(!S.check(w, { t: 'solar', x: 17, y: 9 }).ok);
  const d = { t: 'remove', x: 0, y: 0, x1: 35, y1: 21 }; assert(S.check(w, d).cost < 0); S.apply(w, d, 2);
  assert(!w.belt.some(Boolean));
  // nothing connects by standing next to a belt: only the drawn links carry items
  let n = 0; w = S.newWorld();
  const add = it => { const r = S.check(w, it); assert(r.ok, r.why); S.apply(w, it, n++); return r.cost; };
  const link = (x, y, x1, y1) => { const r = S.route(w, at(x, y), at(x1, y1)); assert(r, `route ${x},${y}`); return add(r); };
  const go = () => { for (let i = 0; i < 600; i++) S.step(w, []); };
  add({ t: 'miner', x: 8, y: 5 }); add({ t: 'furnace', x: 12, y: 7 }); add({ t: 'solar', x: 0, y: 0 });
  add({ t: 'belt', from: -1, path: [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17].map(x => at(x, 9)).slice(0, 10), end: at(17, 9) });
  add({ t: 'belt', from: -1, path: [at(8, 7), at(8, 8)], end: at(8, 9) });
  go(); assert(!w.belt.some((b, c) => w.s0[c] || w.s1[c]), 'a miner ignores a belt it merely touches');
  assert.strictEqual(w.machines[0].st, 'noout');
  assert.strictEqual(link(8, 6, 8, 7), 1, 'a single half rounds up');
  go(); assert(w.wasted > 5); assert.strictEqual(w.machines[1].ore, 0, 'a furnace ignores a belt that merely passes');
  assert.strictEqual(link(12, 9, 12, 8), 1 + 5, 'feeding from a passing belt is a split'); go(); assert.strictEqual(w.machines[1].ore, 4, 'a drawn link feeds it');
  assert.strictEqual(S.route(w, at(12, 9), at(12, 8)), null, 'no duplicate links');
  assert(!S.check(w, { t: 'belt', from: at(12, 8), path: [], end: at(12, 9) }).ok, 'one link per side');
  assert(!S.check(w, { t: 'belt', from: at(1, 1), path: [at(2, 1)], end: -1 }).ok, 'solar has no output');
  assert(!S.check(w, { t: 'belt', from: -1, path: [at(3, 1), at(2, 1)], end: at(1, 1) }).ok, 'solar has no input');
  { // two belts sharing a tile join the same way in either order
    const one = { t: 'belt', from: -1, path: [at(2, 2), at(3, 2), at(4, 2)], end: -1 }, two = { t: 'belt', from: -1, path: [at(4, 2), at(5, 2)], end: -1 };
    const pipes = q => JSON.stringify(S.layoutAt(q, 2).topo.pipes);
    assert.strictEqual(pipes([one, two]), pipes([two, one])); assert.strictEqual(JSON.parse(pipes([one, two])).length, 3);
  }
  // a link outlives an upgrade, and demolishing its machine removes it
  add({ t: 'drill', x: 8, y: 5 }); assert.strictEqual(w.topo.links.find((l, i) => w.machines[i].t === 'drill').belts.length, 1);
  add({ t: 'remove', x: 8, y: 5, x1: 9, y1: 6 }); assert.strictEqual(w.feed[at(8, 7)].length, 0);
  // a belt that ends in the open holds its items until it is extended
  w = S.newWorld(); add({ t: 'miner', x: 8, y: 5 }); link(9, 5, 13, 5); go();
  assert.strictEqual(w.wasted, 0); link(13, 5, 17, 9); go(); assert(w.wasted > 5);
  if (process.argv[2]) console.log(JSON.stringify(plan(coal)));
  console.log('all checks passed');
}
