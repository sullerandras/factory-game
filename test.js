// node test.js : rule checks plus hand-written strategies used to judge balance.
const S = require('./sim.js'), assert = require('assert');
const { plan, start, coal, electric, mixed, at } = require('./plans.js');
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
  { // the order that completes the line gets time to work, even long after the start without a single circuit
    const ref = require('./reference/circuits.json'), level = S.LEVELS.find(l => l.id === 'circuits'), r = S.run((ref.queue || ref).slice(0, 40), { level });
    assert(r.log[39].tick > 900 && r.finish > r.log[39].tick, 'not given up on the tick it is built');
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
  S.step(w, []); assert.strictEqual(w.machines[0].st, 'ok', 'not blocked on the tick its first item leaves');
  go(); assert(w.wasted > 5); assert.strictEqual(w.machines[1].a, 0, 'a furnace ignores a belt that merely passes');
  assert.strictEqual(link(12, 9, 12, 8), 1 + 5, 'feeding from a passing belt is a split'); go(); assert.strictEqual(w.machines[1].a, 4, 'a drawn link feeds it');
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
  { // recipes, each machine fed by hand and touching nothing
    const make = (t, ticks, feed) => {
      const e = S.newWorld(S.LEVELS[4]); S.apply(e, { t, x: 17, y: 7 }, 0); for (let i = 0; i < 6; i++) S.apply(e, { t: 'solar', x: 2 * i, y: 0 }, 1);
      const m = e.machines[0]; let made = 0;
      for (let i = 0; i < ticks; i++) { feed(m); const was = m.out; S.step(e, []); if (m.out > was) made += m.out - was; m.out = 0; }
      return [made + (e.got[S.CIRCUIT] || 0) + (e.got[S.STEEL] || 0), m.item];
    };
    const fill = kind => m => { m.a = m.b = 4; m.kind = kind; };
    assert.deepStrictEqual(make('furnace', 100, fill(S.COPPER)), [10, S.CPLATE]);
    assert.deepStrictEqual(make('crusher', 100, fill(S.ORE)), [40, S.IDUST]);
    assert.deepStrictEqual(make('wire', 100, fill(S.CPLATE)), [20, S.WIRE]);
    assert.deepStrictEqual(make('asm', 100, fill(S.PLATE)), [10, S.CIRCUIT]);
    assert.deepStrictEqual(make('mill', 100, fill(S.PLATE)), [5, S.STEEL]);
    assert.deepStrictEqual(make('blast', 100, fill(S.IDUST)), [10, S.STEEL]);
    const once = (b, c, ticks = 100) => { let n = 0; return make('asm', ticks, m => { if (!n) { m.a = 4; m.b = b; m.c = c; m.kind = S.PLATE; n = 1; } })[0]; };
    assert.deepStrictEqual(make('asm', 100, m => { m.a = m.c = 4; m.kind = S.PLATE; }), [5, S.CIRCUIT], 'half speed from copper plates');
    assert.strictEqual(once(4, 0), 1, 'one circuit uses 3 of 4 wire');
    assert.strictEqual(once(0, 4), 2, 'two circuits use 4 copper plates');
    assert.strictEqual(once(2, 1), 0, 'the two recipes do not mix');
    assert.strictEqual(once(2, 4), 2, 'leftover wire does not block copper plates');
    assert.strictEqual(once(3, 2, 30), 2, 'wire first, then plates: 1 s + 2 s'); assert.strictEqual(once(3, 2, 29), 1);
    let k = 0; make('asm', 25, m => { if (!k) { m.a = 4; m.c = 2; m.kind = S.PLATE; } if (k === 10) m.b = 3; if (k === 20) assert.deepStrictEqual([m.b, m.c], [3, 0], 'a batch keeps the recipe it started with'); k++; });
  }
  // the times to beat are real: every reference plan builds completely and finishes at par
  for (const level of S.LEVELS) {
    const ref = require(`./reference/${level.id}.json`), r = S.run(ref.queue, { level });
    assert.strictEqual(r.finish, level.par, `${level.id}: par in levels.js is out of date`); assert(r.log.every(l => l.tick != null));
    assert(r.final.machines.every(m => level.tools.includes(m.t))); assert(S.goalMet(r.final));
    assert.deepStrictEqual([level.par, level.medals[1].ticks, level.medals[2].ticks, level.medals[2].ticks + 1, null].map(t => S.stars(level, t)), [3, 2, 1, 0, 0]);
    console.log(level.id.padEnd(9), 'best known', (r.finish / 10).toFixed(1) + 's |', level.medals.map(m => `${m.name} ${m.ticks / 10}s`).join(', '));
  }
  { // quick games: the number decides everything, and the ground has what the goal needs
    const { quickGame, parseSeed } = require('./quick.js'), full = l => (x, y) => { const u = S.oreUnder(l, x, y); return u.tiles === 4 ? u.item : 0; };
    for (let s = 1; s <= 2000; s++) {
      const l = quickGame(s), n = {}, at4 = full(l);
      for (const [x, y, rows, type] of l.patches) {
        assert(rows.some((r, j) => [...r].some((_, i) => i + 1 < r.length && j + 1 < rows.length && at4(x + i, y + j) === type)), `game ${s}: a patch without a full spot`);
        n[type] = (n[type] || 0) + 1;
      }
      assert(n[S.ORE] === 2 && n[S.COAL] >= (l.goal[S.STEEL] ? 2 : 1), `game ${s}`);
      assert.strictEqual(n[S.COPPER] || 0, l.goal[S.CPLATE] || l.goal[S.CIRCUIT] ? 2 : 0, `game ${s}`);
      assert(l.goals.length >= 1 && l.goals.length <= 3 && l.goals.every(([, k]) => k >= 50 && k % 50 === 0), `game ${s}`);
      for (let y = S.HUB.y; y < S.HUB.y + 3; y++) for (let x = S.HUB.x; x < S.HUB.x + 3; x++) assert(!l.ground[at(x, y)]);
    }
    assert.deepStrictEqual(quickGame(77), quickGame(77)); assert.notDeepStrictEqual(quickGame(77).patches, quickGame(78).patches);
    assert.deepStrictEqual(['42', ' #42 ', 'quick-42', '0', '', 'x', '1234567'].map(parseSeed), [42, 42, 42, null, null, null, null]);
    assert.strictEqual(S.run([], { level: quickGame(1) }).finish, null, 'runs without star times');
  }
  { // every script of the page is kept for offline play and copied to the site
    const read = f => require('fs').readFileSync(require('path').join(__dirname, f), 'utf8');
    const cached = read('sw.js').match(/FILES = \[(.*)\]/)[1], copied = read('.github/workflows/pages.yml').match(/cp (.*) _site/)[1].split(' ');
    const scripts = [...read('index.html').matchAll(/<script src="(.*?)"/g)].map(m => m[1]); assert(scripts.length);
    for (const f of scripts) { assert(cached.includes(`'${f}'`), f + ' missing in sw.js'); assert(copied.includes(f), f + ' missing in pages.yml'); }
    const icons = JSON.parse(read('manifest.webmanifest')).icons.map(i => i.src);
    for (const f of ['manifest.webmanifest', ...icons]) { assert(cached.includes(`'${f}'`), f + ' missing in sw.js'); assert(copied.includes(f), f + ' missing in pages.yml'); }
  }
  console.log('all checks passed');
}
