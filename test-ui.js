// node test-ui.js : drives game.js with pointer events against a stub DOM (no rendering check).
const vm = require('vm'), fs = require('fs'), assert = require('assert'), path = require('path');
const store = {}, els = {}; let frameFn = null, now = 0, asked = 0, listeners = {};
const ctx2d = new Proxy({}, { get: (o, k) => k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
const mk = id => ({ id, style: {}, children: [], classList: { on: {}, add() {}, remove() {}, contains() {}, toggle(k, v) { this.on[k] = v; } }, clientWidth: 900, clientHeight: 76, offsetWidth: 100, offsetHeight: 50, scrollTop: 0,
  getContext: () => ctx2d, toDataURL: () => 'data:', getBoundingClientRect: () => ({ left: 0, top: 0, width: 864, height: 528 }), append(...a) { this.children.push(...a); },
  querySelector() { return this._b || (this._b = mk('b')); }, querySelectorAll() { return this.children.filter(c => /^row/.test(c.className)); },
  setPointerCapture() {}, scrollIntoView() {}, blur() {}, set innerHTML(v) { this._h = v; this.children = []; }, get innerHTML() { return this._h; } });
const boot = () => {
  for (const k in els) delete els[k];
  const c = { console, Math, JSON, Object, setTimeout, performance, devicePixelRatio: 1, requestAnimationFrame: f => { frameFn = f; asked++; }, addEventListener: (k, f) => { listeners[k] = f; },
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    document: { getElementById: id => els[id] || (els[id] = mk(id)), createElement: () => mk('new'), body: mk('body'), activeElement: null } };
  c.window = c; vm.createContext(c);
  for (const f of ['levels.js', 'sim.js', 'quick.js', 'game.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), c, { filename: f });
  return c;
};
let c = boot();
const ev = s => vm.runInContext(s, c), frame = () => frameFn(now += 16), sleep = ms => new Promise(r => setTimeout(r, ms));
const e = (x, y, button) => ({ clientX: (x + .5) * 24, clientY: (y + .5) * 24, button: button || 0, pointerId: 1 });
const valued = async () => { for (let i = 0; i < 1000 && ev('values.length') !== ev('queue.length'); i++) await sleep(10); };
const drag = (x, y, a, b, btn) => { const m = els.map; m.onpointermove(e(x, y)); frame(); m.onpointerdown(e(x, y, btn)); m.onpointermove(e(a, b)); frame(); m.onpointerup(e(a, b, btn)); frame(); };
const click = (x, y, btn) => drag(x, y, x, y, btn), types = () => ev("queue.map(i => i.t).join(' ')");
(async () => {
  frame();
  click(8, 5); ev("setTool('belt')"); drag(9, 6, 17, 10);
  ev("setTool('miner')"); click(11, 14); ev("setTool('belt')"); drag(12, 14, 12, 7);
  assert.strictEqual(types(), 'miner belt miner belt');
  assert(ev('res.log.every(l => l.tick != null)'), ev('JSON.stringify(res.log)'));
  ev("setTool('furnace')"); click(14, 8 - 4); assert.strictEqual(ev('queue.length'), 5, ev('msg'));
  ev("setTool('select')"); drag(14, 4, 15, 4); assert.strictEqual(ev('queue[4].x'), 15, 'drag moves a machine');
  click(11, 15, 2); assert.strictEqual(types(), 'miner belt belt furnace', 'right-click deletes the order');
  els.undo.onclick(); assert.strictEqual(ev('queue.length'), 5); els.redo.onclick(); assert.strictEqual(ev('queue.length'), 4);
  els.example.onclick(); for (let i = 0; i < 200; i++) frame();
  assert(ev('res.finish') > 0 && ev('head') > 0 && ev('playing')); await valued();
  assert.strictEqual(ev('values.filter(v => v != null).length'), ev('queue.length'), 'every order is valued');
  console.log('example', ev('res.finish') / 10, 'values', ev('values.map(v => v.note || (v.gain == null ? "-" : v.gain / 10)).join(" ")'));
  { // gains ignore later orders and add up to the whole improvement
    const vals = 'JSON.stringify(values.map(v => [v.gain, v.note]))', all = JSON.parse(ev(vals)), saved = ev('JSON.stringify(queue)');
    const first = all.findIndex(v => v[1] === 'first income'); assert(first > 0 && all.slice(0, first).every(v => v[0] == null));
    assert.strictEqual(all.reduce((a, v) => a + v[0], 0), ev(`S.run(queue.slice(0, ${first + 1}), { level, maxTicks: LONG }).finish - res.finish`));
    assert(/class="cost"/.test(ev('valueHtml(values[18])')), 'half a road is a cost'); assert(/class="good"/.test(ev('valueHtml(values[19])')), 'completing it pays');
    assert(/>\+7\.0s</.test(ev('valueHtml(values[18])')) && />−829\.8s</.test(ev('valueHtml(values[19])')), 'signed like the change in finish time');
    assert(/class="bad"/.test(ev('valueHtml(values[32])')), 'a useless furnace is red');
    ev('queue = queue.slice(0, 20); refresh()'); await valued();
    assert.deepStrictEqual(JSON.parse(ev(vals)), all.slice(0, 20));
    ev(`queue = ${saved}; cursor = queue.length; refresh()`); ev('head = 200; playing = true'); frame();
  }
  { // play at the end goes back to the selected order, else the last one built, not to the start
    ev('playing = false; sel = 3; head = res.end'); els.play.onclick(); assert.strictEqual(ev('head'), ev('res.log[3].tick + 1'));
    ev('playing = false; sel = -1; head = res.end'); els.play.onclick(); assert.strictEqual(ev('head'), ev('res.log[queue.length - 1].tick + 1'));
    ev('playing = false; head = 500'); els.play.onclick(); assert.strictEqual(ev('head'), 500, 'elsewhere it just carries on');
  }
  { // frames are only asked for while playing or when something happened
    const asks = f => { const n = asked; f(); return asked - n; };
    ev('playing = false'); frame(); assert.strictEqual(asks(frame), 0, 'idle');
    assert.strictEqual(asks(() => { listeners.pointermove(); listeners.click(); }), 1, 'input asks for one frame'); assert.strictEqual(asks(frame), 0, 'and no more');
    for (const f of ['drawList()', 'info()', 'resize()']) { assert.strictEqual(asks(() => ev(f)), 1, f); frame(); }
    now += 60000; ev('head = 100; playing = true'); assert.strictEqual(asks(frame), 1, 'playing'); assert.strictEqual(ev('head'), 100, 'no jump after a pause');
    frame(); assert(ev('head') > 100); ev('head = res.end'); frame(); assert(!ev('playing')); assert.strictEqual(asks(frame), 0, 'stops at the end');
  }
  for (const t of [0, 1, 300, 600, 5000]) { // list fading matches what stands on the map
    ev(`head=${t}; playing=false`); frame();
    assert.strictEqual(ev("rows.filter(r => !r.classList.on.future).length"), ev('world.qi'), 'faded rows at ' + t);
  }
  { // pivot: clear everything after the playhead, then undo
    const n = ev('queue.length'), fin = ev('res.finish'), best = ev('best.finish');
    ev('head=400'); frame(); const k = ev('world.qi'), stock = ev('world.stock'); assert(k > 0 && k < n);
    els.cut.onclick(); frame();
    assert.strictEqual(ev('queue.length'), k); assert.strictEqual(ev('cursor'), k); assert(els.cut.disabled);
    assert.strictEqual(ev('world.tick'), 400); assert(ev('world.stock') >= stock); assert.strictEqual(ev('best.finish'), best);
    els.undo.onclick(); frame(); assert.strictEqual(ev('queue.length'), n); assert.strictEqual(ev('res.finish'), fin);
  }
  { // an unaffordable order says what it costs and what you have
    const saved = ev('JSON.stringify(queue)');
    ev("queue = []; for (let i = 0; i < 4; i++) queue.push({ t: 'furnace', x: 2 * i, y: 0 }); queue.push({ t: 'arc', x: 0, y: 18 }, { t: 'solar', x: 4, y: 18 }); refresh()"); frame();
    assert(/costs 50 plates.*only 10 /.test(ev('rows[4].title')), ev('rows[4].title')); assert(/order 5 /.test(ev('rows[5].title')));
    ev(`queue = ${saved}; refresh()`); frame();
  }
  { // belts: a machine links to a belt it touches, and right-clicking the half removes just that link
    const saved = ev('JSON.stringify(queue)');
    ev("queue = []; cursor = 0; refresh()"); frame();
    ev("setTool('miner')"); click(8, 5); ev("setTool('belt')"); drag(8, 7, 17, 9); assert.strictEqual(ev('queue[1].from'), -1);
    click(3, 3); assert.strictEqual(ev('queue.length'), 2, 'a click alone builds no belt');
    drag(8, 6, 9, 7); assert.strictEqual(ev('queue.length'), 3, ev('msg')); assert.strictEqual(ev('res.log[2].tick'), 0);
    drag(8, 6, 9, 7); assert.strictEqual(ev('queue.length'), 3, 'already connected');
    assert(/From: miner<br>To: hub/.test(ev(`stateAt(5), beltEnds(ghosts, ${7 * 36 + 9})`)));
    ev("setTool('bridge')"); drag(12, 5, 13, 16); assert.strictEqual(ev('queue[3].t + queue[3].path'), 'bridge' + [5 * 36 + 12, 10 * 36 + 12], 'snaps straight and to the longest span');
    c.onkeydown({ key: '0' }); assert.strictEqual(ev('tool'), 'remove');
    ev(`queue = ${saved}; cursor = queue.length; refresh()`); frame();
  }
  { // touch: builds on release after a preview, two fingers only zoom, and the grip reorders
    const saved = ev('JSON.stringify(queue)'), m = els.map, n = () => ev('queue.length');
    const t = (x, y, id) => ({ clientX: x * 24, clientY: y * 24, button: 0, pointerId: id || 1, pointerType: 'touch' }); // in tiles, at a corner
    const swipe = (x, y, a, b) => { m.onpointerdown(t(x, y)); frame(); m.onpointermove(t(a, b)); frame(); m.onpointerup(t(a, b)); frame(); };
    ev("queue = []; cursor = 0; refresh(); setTool('miner')"); frame();
    m.onpointerdown(t(3, 3)); assert(ev('!!finger.wait && !preview()')); ev('rested()'); m.onpointermove(t(9, 6)); frame(); assert.strictEqual(n(), 0, 'only a preview so far'); assert(/of 4 tiles/.test(els.info.innerHTML));
    m.onpointerup(t(9, 6)); frame(); assert.strictEqual(ev('queue[0].x + "," + queue[0].y'), '8,5', 'centred on the finger');
    m.onpointerdown(t(12, 15)); ev('rested()'); m.onpointermove(t(12, 40)); m.onpointerup(t(12, 40)); frame(); assert.strictEqual(n(), 1, 'let go off the map cancels');
    ev("setTool('belt')"); swipe(9.5, 7.2, 9.6, 7.2); assert.strictEqual(n(), 1, 'a tap builds no belt');
    swipe(9.5, 7.2, 17.5, 10.5); assert.strictEqual(n(), 2, ev('msg')); assert(ev('queue[1].from') >= 0 || ev('res.log[1].tick') != null);
    ev("setTool('miner')"); m.onpointerdown(t(10, 10, 1)); m.onpointerdown(t(12, 10, 2)); m.onpointermove(t(13, 10, 2)); frame();
    assert(ev('zoom') > 1.4, 'pinch zooms'); m.onpointerup(t(13, 10, 2)); m.onpointermove(t(5, 5, 1)); m.onpointerup(t(5, 5, 1)); frame(); assert.strictEqual(n(), 2, 'a pinch never builds');
    for (const k of ['miner', 'belt', 'remove']) { // a swipe that sets off at once pans, it never builds
      ev(`setTool('${k}'); setView(2, 18, 11, 432, 264)`); const vx = ev('vx'); swipe(15, 2, 12, 2); assert.strictEqual(n(), 2, k); assert.strictEqual(ev('vx'), vx + 72, k + ' pans'); assert.strictEqual(ev('drag || finger'), null);
    }
    ev("zoom = 1; resize(); setTool('miner')"); swipe(12, 15, 12, 15); assert.strictEqual(n(), 3, 'a quick tap builds'); els.undo.onclick();
    ev("setTool('select')"); swipe(9, 6, 9.1, 6); assert.strictEqual(ev('sel'), 0); assert.strictEqual(els.del.style.display, '');
    swipe(9, 6, 9, 5); assert.strictEqual(ev('queue[0].y'), 4, 'drag moves'); els.del.onclick(); assert.strictEqual(n(), 1, 'delete button');
    m.onpointerdown(t(9, 6)); m.onpointercancel(t(9, 6)); assert.strictEqual(ev('finger'), null); assert.strictEqual(ev('fingers.size'), 0);
    ev(`touch = false; hover = null; queue = ${saved}; cursor = queue.length; sel = -1; refresh()`); frame();
  }
  { // the row under the pointer is highlighted on the map, also while dragging
    const at = i => ev(`rows[${i}]`), noop = { preventDefault() {}, relatedTarget: null };
    at(2).contains = x => x === 'child';
    at(2).onmouseenter(); frame(); assert.strictEqual(ev('hot'), 2); at(2).onmouseleave(); assert.strictEqual(ev('hot'), -1);
    at(2).ondragover(noop); frame(); assert.strictEqual(ev('hot'), 2);
    at(2).ondragleave({ relatedTarget: 'child' }); assert.strictEqual(ev('hot'), 2, 'still on the row');
    at(2).ondragleave(noop); assert.strictEqual(ev('hot'), -1);
    for (let i = 0; i < ev('queue.length'); i++) { at(i).onmouseenter(); frame(); } ev('hot = -1');
  }
  const before = ev('res.finish'); ev('reorder(11, 9)'); assert.strictEqual(ev('delta'), ev('res.finish') - before);
  ev('setCursor(5, 4)'); ev("setTool('solar')"); click(2, 18); assert.strictEqual(ev('queue[5].t'), 'solar', 'inserts mid-queue'); assert.strictEqual(ev('cursor'), 6);
  ev("setTool('remove')"); els.map.onpointermove(e(2, 18)); frame();
  for (const t of [1500, 100, 3000]) { ev(`head=${t}`); frame(); assert.strictEqual(ev('world.tick'), t); }
  const n = ev('queue.length'); c = boot(); frame(); assert.strictEqual(ev('queue.length'), n, 'saved across reloads'); assert(ev('best.finish') > 0);
  { // levels: locked until passed, each keeps its own plan, and a save from before levels becomes level 1
    const n1 = ev('queue.length'), btn = i => els.levels.children[i];
    ev('best = { finish: level.medals[2].ticks + 1, queue: [] }; drawLevels(); hud()'); assert(btn(1).disabled, 'too slow to pass'); assert.strictEqual(els.next.style.display, 'none');
    ev('best = { finish: level.medals[2].ticks, queue: [] }; drawLevels(); hud()'); assert(!btn(1).disabled); assert(btn(2).disabled); assert.strictEqual(els.next.style.display, '');
    els.next.onclick(); frame(); assert.strictEqual(ev('level.id'), 'copper'); assert.strictEqual(ev('queue.length'), 0);
    ev("setTool('miner')"); click(9, 4); assert.strictEqual(ev('queue.length'), 1, ev('msg'));
    c.onkeydown({ key: 'q' }); assert.strictEqual(ev('tool'), 'miner', 'no crusher on this level');
    btn(0).onclick(); frame(); assert.strictEqual(ev('level.id + queue.length'), 'iron' + n1); btn(1).onclick(); assert.strictEqual(ev('queue.length'), 1);
    for (const l of ['seams', 'circuits', 'steel']) { // draw every machine and item with the reference plan
      const q = fs.readFileSync(path.join(__dirname, 'reference', l + '.json'), 'utf8');
      ev(`openLevel(S.LEVELS.find(l => l.id === '${l}')); queue = ${q}.queue; cursor = queue.length; refresh()`);
      assert(ev('res.finish') > 0, l); for (const t of [0, 1500, 4000]) { ev(`head = ${t}`); frame(); }
      for (let i = 0; i < ev('stateAt(4000).machines.length'); i++) { ev(`hover = { ...hover, x: world.machines[${i}].x, y: world.machines[${i}].y, c: world.machines[${i}].y * W + world.machines[${i}].x }; tool = 'select'`); frame(); assert(!/undefined/.test(els.tip.innerHTML), els.tip.innerHTML); }
    }
    { // the tooltip's busy share covers the last minute, checked against replaying from the start
      const m = 'stateAt(4000).machines.find(m => m.born < 3000 && m.busy > 0 && m.t !== "solar")', qi = ev(m + '.qi');
      const busyAt = t => ev(`(() => { const w = S.newWorld(level); while (w.tick < ${t}) S.step(w, queue); return w.machines.find(m => m.qi === ${qi}).busy; })()`);
      const text = () => ev(`busyText(world, world.machines.find(m => m.qi === ${qi}))`);
      const born = ev(m + '.born');
      for (const t of [4000, 4037, 3950]) { ev(`stateAt(${t})`); assert.strictEqual(text(), `Busy ${Math.round((busyAt(t) - busyAt(t - 600)) / 6000)}% of the last 60s`); }
      ev(`stateAt(${born + 50})`); assert.strictEqual(text(), `Busy ${Math.round(busyAt(born + 50) / 500)}% of the 5.0s since it was built`);
    }
    // quick games: open from the start, done or not done, and kept by number
    btn(5).onclick(); frame(); assert(ev('level.quick')); assert.strictEqual(els.done.textContent, 'Not done'); assert.strictEqual(els.stars.style.display, 'none');
    assert.strictEqual(ev('tools().length'), ev('Object.keys(KEYS).length'), 'every building is available');
    const open = v => { els.seed.value = v; els.quick.onsubmit({ preventDefault() {} }); frame(); };
    open('abc'); assert(/between 1/.test(ev('msg')));
    open('42'); assert.strictEqual(ev('level.id'), 'quick-42'); assert.strictEqual(ev('queue.length'), 0);
    ev("queue = [{ t: 'solar', x: 0, y: 0 }]; cursor = 1; refresh()"); assert.strictEqual(els.done.textContent, 'Not done');
    ev("best = { finish: 5000, queue: [] }; hud()"); assert.strictEqual(els.done.textContent, 'Done'); assert.strictEqual(els.next.style.display, 'none');
    ev('best = null; hud()'); const t0 = ev('tool'); c.onkeydown({ key: '9', target: els.seed }); assert.strictEqual(ev('tool'), t0, 'typing a number picks no tool');
    els.newgame.onclick(); frame(); assert(ev('level.quick')); open('#42'); assert.strictEqual(ev('queue.length'), 1, 'kept');
    btn(0).onclick(); frame(); assert.strictEqual(els.quick.style.display, 'none'); assert.strictEqual(els.stars.style.display, '');
    btn(5).onclick(); assert.strictEqual(ev('level.id'), 'quick-42', 'back to the last one');
    ev('token++'); c = boot(); frame(); assert.strictEqual(ev('level.id + queue.length'), 'quick-421', 'reopened after a reload');
    ev('for (let i = 100; i < 130; i++) openQuick(i)'); assert.strictEqual(ev('quickIds().length'), 20); assert.strictEqual(ev('quickIds().pop()'), 'quick-129'); assert(ev('!!saved.iron'), 'levels are never dropped');
    ev('token++'); for (const k in store) delete store[k]; store['build-order-v2'] = JSON.stringify({ queue: [{ t: 'miner', x: 8, y: 6 }], best: null });
    c = boot(); frame(); assert.strictEqual(ev('level.id + queue.length'), 'iron1', 'old save carried over');
  }
  console.log('ui checks passed'); process.exit(0);
})().catch(x => { console.error(x); process.exit(1); });
