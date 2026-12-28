// node solve.js <level id> [seconds] [workers] : searches for a fast plan and keeps it in reference/<id>.json if it beats
// the one there. Simulated annealing over build orders, playing each candidate in the real simulation.
// The result is a strong plan, not a proven optimum. After a better one is found, copy its time to `par` in levels.js.
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs'), path = require('path'), S = require('./sim.js');
const { W, H, N, DEFS } = S, DIR = path.join(__dirname, 'reference');
const rnd = n => Math.floor(Math.random() * n), pick = a => a[rnd(a.length)];

function search(level, seed, ms, temp0, onBest) {
  const tools = level.tools, makers = tools.filter(t => DEFS[t].group === 'make'), mines = tools.filter(t => DEFS[t].group === 'mine');
  const chain = makers.filter(t => t !== 'furnace' && t !== 'arc');
  const spots = [];
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { const u = S.oreUnder(level, x, y); if (u.tiles >= 2) spots.push({ x, y, ...u }); }
  const max = 12000;
  // Finish time, or for plans that never finish, something worse that still rewards getting closer.
  // limit: give up there, the plan would be rejected anyway.
  function evaluate(q, limit = Infinity) {
    const r = S.run(q, { level, maxTicks: Math.min(max, limit) }), kept = q.filter((_, i) => r.log[i] && r.log[i].tick != null);
    if (r.finish) return { score: r.finish, finish: r.finish, q: kept };
    if (limit < max && r.end >= limit) return { score: Infinity, q };
    const w = r.final, need = level.goals;
    let p = 0; for (const [i, n] of need) p += Math.min(1, S.have(w, i) / n);
    const useful = new Set(w.machines.filter(m => m.busy > 5000).map(m => m.t + (DEFS[m.t].make ? m.item : ''))).size; // reached by goods
    return { score: max + 8000 * (1 - p / need.length) + 500 * (12 - useful) + Math.max(0, 1000 - w.delivered) + (q.length - kept.length) * 20, q };
  }

  // Adds orders at k. ctx.w is the layout there, ctx.avoid whatever later orders occupy.
  function add(q, k, fn) {
    const w = S.layoutAt(q, k, level), g = S.layoutAt(q, q.length, level).topo.occ, out = [];
    const avoid = g.map((o, c) => o !== S.EMPTY && w.topo.occ[c] === S.EMPTY ? 1 : 0);
    const put = it => { if (!it || !S.check(w, it).ok) return false; S.apply(w, it, 0); out.push(it); return true; };
    const free = (x, y) => x >= 0 && y >= 0 && x < W - 1 && y < H - 1 && S.quad(x, y).every(c => w.topo.occ[c] === S.EMPTY && !avoid[c]);
    const line = (a, b) => put(S.route(w, a, b, avoid));
    return fn({ w, put, free, line, belts: [...w.belt.keys()].filter(c => w.belt[c]) }) && out.length ? [...q.slice(0, k), ...out, ...q.slice(k)] : null;
  }
  const hubCell = () => (S.HUB.y + rnd(3)) * W + S.HUB.x + rnd(3);
  const cellOf = (x, y) => (y + rnd(2)) * W + x + rnd(2);
  const near = (belts, c, d) => { const l = belts.filter(b => Math.abs(b % W - c % W) + Math.abs((b / W | 0) - (c / W | 0)) <= d); return l.length ? pick(l) : belts.length ? pick(belts) : -1; };

  const addMine = c => {
    const s = pick(spots); if (!c.free(s.x, s.y) || (s.tiles < 4 && Math.random() < .6)) return false;
    if (!c.put({ t: Math.random() < .6 ? 'miner' : pick(mines), x: s.x, y: s.y })) return false;
    const from = cellOf(s.x, s.y), ms = c.w.machines.filter(m => S.accepts(m.t, s.item)), r = Math.random();
    if (r < .15 && ms.length) { const m = pick(ms); return c.line(from, cellOf(m.x, m.y)); }
    if (r < .3 || !c.belts.length) return c.line(from, hubCell());
    return c.line(from, r < .8 ? near(c.belts, from, 5) : pick(c.belts));
  };
  // Hang a machine off a belt and send its product on.
  const addMaker = c => {
    if (!c.belts.length) return false;
    const b = pick(c.belts), t = chain.length && Math.random() < .5 ? pick(chain) : pick(makers), x = b % W + rnd(6) - 3, y = (b / W | 0) + rnd(6) - 3;
    if (!c.free(x, y) || !c.put({ t, x, y }) || !c.line(b, cellOf(x, y))) return false;
    if (DEFS[t].power && Math.random() < .4) { const s = [rnd(W - 1), rnd(H - 1)]; if (c.free(...s)) c.put({ t: 'solar', x: s[0], y: s[1] }); }
    if (Math.random() < .15) c.line(near(c.belts, b, 6), cellOf(x, y));
    const r = Math.random();
    return c.line(cellOf(x, y), r < .2 ? hubCell() : r < .85 ? near(c.belts, b, 4) : pick(c.belts)) || r < .1;
  };
  const addPower = c => {
    const b = c.belts.length ? pick(c.belts) : hubCell(), gen = Math.random() < .5, d = gen ? 6 : 30, x = b % W + rnd(d) - d / 2, y = (b / W | 0) + rnd(d) - d / 2;
    return c.free(x, y) && c.put({ t: gen ? 'gen' : 'solar', x, y }) && (!gen || c.line(b, cellOf(x, y)));
  };
  const addLine = c => {
    const any = () => { const r = Math.random(); return r < .4 && c.w.machines.length ? (m => cellOf(m.x, m.y))(pick(c.w.machines)) : r < .9 && c.belts.length ? pick(c.belts) : hubCell(); };
    return c.line(any(), any());
  };
  const addBridge = c => {
    if (!c.belts.length) return false;
    const a = pick(c.belts), d = pick([1, -1, W, -W]), b = a + d * (2 + rnd(S.MAX_BRIDGE - 1));
    if (b < 0 || b >= N || !c.put({ t: 'bridge', from: -1, path: [a, b], end: -1 })) return false;
    return c.line(b, Math.random() < .5 ? hubCell() : near(c.belts, b, 5));
  };
  function mutate(q) {
    const n = q.length, r = Math.random(), k = Math.random() < .3 ? n : rnd(n + 1);
    if (n < 3 || r < .12) return add(q, k, addMine);
    if (r < .27) return add(q, k, addMaker);
    if (r < .33) return add(q, k, addPower);
    if (r < .38) return add(q, k, addLine);
    if (r < .40) return add(q, k, addBridge);
    if (r < .66) { // move a run of orders
      const l = 1 + rnd(4), i = rnd(n), o = q.slice(), x = o.splice(i, l); o.splice(Math.max(0, Math.min(o.length, Math.random() < .7 ? i + rnd(11) - 5 : rnd(o.length + 1))), 0, ...x); return o;
    }
    if (r < .80) { const o = q.slice(); o.splice(rnd(n), 1 + (Math.random() < .5 ? 0 : rnd(4))); return o; }
    if (r < .90) { // upgrade in place, later on
      const i = rnd(n), it = q[i], t = { miner: 'drill', furnace: 'arc' }[it.t]; if (!t) return null;
      const o = q.slice(); o.splice(i + 1 + rnd(n - i), 0, { ...it, t }); return o;
    }
    const i = rnd(n), it = q[i]; if (it.x == null || it.t === 'remove') return null; // swap the type, or nudge it
    const o = q.slice(), t = { miner: 'drill', drill: 'miner', furnace: 'arc', arc: 'furnace' }[it.t];
    o[i] = t && Math.random() < .6 ? { ...it, t } : { ...it, x: it.x + rnd(3) - 1, y: it.y + rnd(3) - 1 };
    return o;
  }

  let cur = evaluate(seed), best = cur, evals = 0; const t0 = Date.now();
  onBest(best);
  for (;;) {
    const p = (Date.now() - t0) / ms; if (p >= 1) break;
    const temp = temp0 * Math.pow(.01, p);
    let q = mutate(cur.q); if (q && Math.random() < .25) q = mutate(q) || q;
    if (!q || q.length > 140) continue;
    const e = evaluate(q, cur.finish ? Math.ceil(cur.score + 6 * temp) : Infinity); evals++;
    if (e.score <= cur.score || Math.random() < Math.exp((cur.score - e.score) / temp)) cur = e;
    if (e.score < best.score) { best = e; onBest(best); }
    if (cur.score > best.score * 1.12) cur = best;
  }
  return { best, evals };
}

if (!isMainThread) {
  const { id, seed, ms, temp } = workerData, level = S.LEVELS.find(l => l.id === id);
  const { best, evals } = search(level, seed, ms, temp, () => {});
  parentPort.postMessage({ best, evals });
} else if (require.main === module) (async () => {
  const [id, secs = 60, workers = Math.max(1, require('os').cpus().length - 2)] = process.argv.slice(2);
  const level = S.LEVELS.find(l => l.id === id); if (!level) { console.error('levels: ' + S.LEVELS.map(l => l.id).join(' ')); process.exit(1); }
  const FILE = path.join(DIR, id + '.json');
  const onFile = () => { // timed again, as the rules may have changed since
    const o = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null;
    if (o) o.finish = S.run(o.queue, { level }).finish || Infinity;
    return o;
  };
  let old = onFile();
  // Half the time from many starts, then two rounds that continue from the best few.
  const seeds = require('./plans.js').seeds(level);
  let pool = old && !process.env.FRESH ? [old.queue, ...seeds] : seeds; // FRESH=1 ignores the plan on file
  let top = null;
  for (const [share, temp] of [[.5, 400], [.3, 120], [.2, 40]]) {
    const out = await Promise.all([...Array(+workers).keys()].map(i => new Promise((ok, no) => {
      const w = new Worker(__filename, { workerData: { id, seed: pool[i % pool.length], ms: secs * share * 1000, temp } }); w.on('message', ok); w.on('error', no);
    })));
    out.sort((a, b) => a.best.score - b.best.score);
    console.log(id, out.map(o => (o.best.score / 10).toFixed(0)).join(' '), '| evals', out.reduce((a, o) => a + o.evals, 0));
    if (!top || out[0].best.score < top.score) top = out[0].best;
    pool = [top.q, ...out.slice(0, 2).map(o => o.best.q)];
  }
  const f = top.finish; old = onFile(); // another search may have finished meanwhile
  if (f && (!old || f < old.finish)) {
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ finish: f, queue: top.q }) + '\n');
    console.log(`${id}: new reference ${f / 10}s, was ${old ? old.finish / 10 + 's' : 'none'}`);
  } else console.log(`${id}: no improvement on ${old ? old.finish / 10 + 's' : 'nothing'}`);
})();
