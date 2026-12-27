// node test.js : rule checks plus hand-written strategies used to judge balance.
const S = require('./sim.js'), assert = require('assert');
const at = (x, y) => y * S.W + x;
function plan(f) {
  const q = [];
  const put = (t, x, y) => { const it = { t, x, y }, r = S.check(S.layoutAt(q, q.length), it); assert(r.ok, `${t} ${x},${y}: ${r.why}`); q.push(it); };
  const belt = (x, y, x1, y1) => { const b = S.route(S.layoutAt(q, q.length), at(x, y), at(x1, y1)); assert(b, `no route ${x},${y}`); q.push(b); };
  f(put, belt); return q;
}
const start = (put, belt) => {
  put('miner', 8, 6); belt(10, 5, 10, 9); belt(10, 9, 17, 9);  // iron line to the hub
  put('miner', 11, 14); belt(11, 13, 11, 9);                    // coal joins it
  put('furnace', 12, 7); put('miner', 8, 4);
};
// All coal: more cheap miners and furnaces, fed from the big patch.
const coal = (put, belt) => {
  start(put, belt);
  belt(29, 17, 29, 10); belt(29, 10, 19, 10); belt(26, 5, 26, 10);
  put('miner', 27, 14); put('miner', 27, 4); put('furnace', 24, 8);
  put('miner', 27, 16); put('miner', 30, 14); put('furnace', 24, 11);
  put('miner', 30, 16); put('furnace', 22, 8); put('furnace', 22, 11);
};
// Electric: stay on the starting patch, power from a generator on the coal.
const electric = (put, belt) => {
  start(put, belt);
  put('furnace', 14, 7); put('gen', 13, 14);
  put('drill', 8, 6); put('arc', 14, 7); put('drill', 8, 4);
};
// Both: electric start patch, then the big patch.
const mixed = (put, belt) => {
  coal(put, belt);
  put('gen', 24, 6); put('drill', 27, 14); put('arc', 22, 8); put('drill', 27, 16);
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
  // belt jumps over an existing belt; branching from a belt makes a splitter
  let w = S.newWorld(), b = S.route(w, at(2, 0), at(2, 21)); S.apply(w, b, 0);
  const j = S.route(w, at(0, 10), at(5, 10)); assert.strictEqual(S.check(w, j).cost, 5 + 4);
  const s = S.route(w, at(2, 5), at(6, 5)); assert(S.check(w, s).ok); S.apply(w, s, 1);
  assert(w.alt[at(2, 5)] >= 0, 'splitter');
  assert(!S.check(w, { t: 'miner', x: 0, y: 0 }).ok); assert(!S.check(w, { t: 'solar', x: 17, y: 9 }).ok);
  const d = { t: 'remove', x: 0, y: 0, x1: 35, y1: 21 }; assert(S.check(w, d).cost < 0); S.apply(w, d, 2);
  assert(!w.belt.some(Boolean));
  // plates never go back onto the input belt, before or after an output belt exists
  for (const feed of ['ends at furnace', 'runs on to hub']) {
    w = S.newWorld(); let n = 0;
    const add = it => { assert(S.check(w, it).ok, S.check(w, it).why); S.apply(w, it, n++); };
    add({ t: 'solar', x: 0, y: 0 }); add({ t: 'solar', x: 2, y: 0 }); add({ t: 'solar', x: 4, y: 0 });
    add({ t: 'miner', x: 8, y: 5 }); add({ t: 'arc', x: 13, y: 5 });
    add(S.route(w, at(10, 5), feed === 'runs on to hub' ? at(10, 7) : at(13, 5)));
    if (feed === 'runs on to hub') add(S.route(w, at(10, 7), at(17, 9)));
    const input = [...w.belt.keys()].filter(c => w.belt[c]);
    const go = () => { for (let i = 0; i < 400; i++) { S.step(w, []); if (feed === 'ends at furnace') assert(!input.some(c => w.s0[c] === S.PLATE || w.s1[c] === S.PLATE), feed); } };
    go(); if (feed === 'ends at furnace') assert.strictEqual(w.machines[4].st, 'nohub');
    const before = w.delivered; add(S.route(w, at(14, 5), at(18, 9)));
    go(); assert(feed !== 'ends at furnace' || w.delivered > before + 5, 'recovers once an output belt exists');
  }
  // passing input belt plus a separate output belt: plates use the clean one
  w = S.newWorld(); S.apply(w, { t: 'miner', x: 8, y: 5 }, 0); S.apply(w, { t: 'arc', x: 13, y: 5 }, 1);
  S.apply(w, { t: 'belt', path: [10, 11, 12, 13, 14, 15, 16, 17].map(x => at(x, 4)).concat([5, 6, 7, 8].map(y => at(17, y))), end: at(17, 9) }, 2);
  S.apply(w, { t: 'miner', x: 8, y: 3 }, 3);
  S.apply(w, { t: 'belt', path: [at(14, 7), at(14, 8), at(14, 9), at(15, 9), at(16, 9)], end: at(17, 9) }, 4);
  assert.deepStrictEqual(w.topo.links[1].plateBelts, [at(14, 7)]);
  console.log('all checks passed');
}
