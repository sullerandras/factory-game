'use strict';
const S = window.Sim, { W, H, TPS, DEFS } = S;
const $ = id => document.getElementById(id);
const COL = { belt: '#6d797c', miner: '#c98a4b', drill: '#e8a63c', furnace: '#b8574a', arc: '#d970a8', gen: '#7f8fd6', solar: '#4aa3c7', remove: '#ef7d6b' };
const ITEM = { [S.ORE]: '#5fb0d9', [S.PLATE]: '#f2f4f3', [S.COAL]: '#0b0d0e' };
const TOOLS = ['select', 'belt', 'miner', 'furnace', 'drill', 'arc', 'gen', 'solar', 'remove'];
const KEY = 'build-order-v1';
const fmt = t => { const s = t / TPS, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };

let queue = [], cursor = 0;         // new orders are inserted at `cursor`
let res, world, layout, ghosts;     // run result, state at playhead, layout at cursor, final layout
let head = 0, playing = false, speed = 4, tool = 'miner';
let best = null, bestRes = null, delta = null, values = [], token = 0;
let undo = [], redo = [], hover = null, drag = null, sel = -1;

// ---------- state ----------
const copy = q => JSON.parse(JSON.stringify(q));
function save() { try { localStorage.setItem(KEY, JSON.stringify({ queue, best })); } catch (e) { /* private mode */ } }
function edit(fn) {
  undo.push({ queue: copy(queue), cursor }); redo = [];
  fn(); refresh(true);
}
function swap(a, b) {
  if (!a.length) return;
  b.push({ queue: copy(queue), cursor });
  ({ queue, cursor } = a.pop()); sel = -1; refresh(true);
}
function refresh(compare) {
  const old = res && res.finish;
  cursor = Math.min(cursor, queue.length);
  res = S.run(queue, { record: true });
  delta = compare && old && res.finish ? res.finish - old : null;
  if (res.finish && (!best || res.finish < best.finish)) { best = { finish: res.finish, queue: copy(queue) }; bestRes = res; }
  layout = S.layoutAt(queue, cursor); ghosts = S.layoutAt(queue, queue.length);
  head = Math.min(head, res.end); world = null;
  values = []; save(); drawList(); hud(); valuate();
}
// How much each order is worth: rerun without it. Done in slices to keep the UI live.
function valuate() {
  const my = ++token, base = res.finish; let i = 0;
  if (!base) return;
  (function slice() {
    if (my !== token) return;
    const t0 = performance.now();
    while (i < queue.length && performance.now() - t0 < 12) {
      const r = S.run(queue.filter((_, j) => j !== i));
      values[i++] = r.finish ? r.finish - base : Infinity;
    }
    if (i < queue.length) setTimeout(slice, 0); else drawList();
  })();
}
function stateAt(t) {
  t = Math.min(Math.floor(t), res.end);
  if (!world || world.tick > t || t - world.tick > 100) world = S.clone(res.snaps[Math.min(res.snaps.length - 1, Math.floor(t / 100))]);
  while (world.tick < t) S.step(world, queue);
  return world;
}
function insert(it) {
  const r = S.check(layout, it);
  if (!r.ok) return flash(r.why);
  edit(() => { queue.splice(cursor, 0, it); cursor++; });
  const l = res.log[cursor - 1];
  if (l && l.tick != null) head = Math.min(l.tick + 1, res.end);
  else if (l && l.blocked) flash(l.blocked);
  else flash(whyNever(cursor - 1));
  sel = cursor - 1; drawList();
}
// Orders are built strictly in sequence, so only the first unbuilt one is short of plates.
function whyNever(i) {
  const w = res.final;
  if (i !== w.qi) return `Never built: order ${w.qi + 1} is still waiting for plates.`;
  return `Never built: costs ${S.check(w, queue[i]).cost} plates, but the run stops with only ${w.stock} in the hub.`;
}
let msg = '', msgT = 0;
function flash(s) { msg = s; msgT = performance.now(); info(); setTimeout(info, 3100); }

// ---------- panels ----------
function info() {
  const el = $('info');
  if (msg && performance.now() - msgT < 3000) { el.textContent = msg; el.className = 'bad'; return; }
  el.className = '';
  el.textContent = tool === 'select' ? 'Click a building to find its order. Drag a machine to move it. Right-click with any tool deletes an order.'
    : `${DEFS[tool].cost ? DEFS[tool].cost + ' plates' + (tool === 'belt' ? ' per tile, +4 to hop over another belt. ' : '. ') : ''}${DEFS[tool].desc}`;
}
function drawTools() {
  $('tools').innerHTML = '';
  TOOLS.forEach((t, i) => {
    const b = document.createElement('button');
    b.innerHTML = (t === 'select' ? 'Select' : DEFS[t].name) + (t !== 'select' && DEFS[t].cost ? `<i>${DEFS[t].cost}</i>` : '');
    b.title = 'Key ' + (i + 1); b.className = tool === t ? 'on' : '';
    b.onclick = () => setTool(t); $('tools').append(b);
  });
  info();
}
function setTool(t) { tool = t; drag = null; drawTools(); }
function setCursor(k, i) {
  cursor = k; sel = i; layout = S.layoutAt(queue, cursor);
  const l = res.log[i]; if (l && l.tick != null) head = Math.min(l.tick + 1, res.end);
  playing = false; drawList();
}
// Fade orders not built yet at the playhead, matching the ghosts on the map.
let rows = [], builtShown = -1;
const isBuilt = (i, tick) => !!res.log[i] && res.log[i].tick < tick;
function syncList(tick) {
  let n = 0; while (n < queue.length && (isBuilt(n, tick) || (res.log[n] && res.log[n].blocked))) n++;
  if (n === builtShown) return;
  const follow = builtShown >= 0 && (playing || seeking);
  builtShown = n;
  const later = queue.length - n;
  $('cut').disabled = !later;
  $('cut').textContent = later ? `Clear ${later} later order${later > 1 ? 's' : ''}` : 'No later orders to clear';
  rows.forEach((r, i) => r.classList.toggle('future', !isBuilt(i, tick)));
  if (follow && rows.length) rows[Math.max(0, n - 1)].scrollIntoView({ block: 'nearest' });
}
let dragRow = -1;
function drawList() {
  const el = $('list'), top = el.scrollTop; el.innerHTML = ''; rows = []; builtShown = -1;
  const mark = k => {
    if (k !== cursor) return;
    const d = document.createElement('div'); d.className = 'ins'; el.append(d);
    if (k < queue.length || !queue.length) {
      const l = document.createElement('div'); l.className = 'insl';
      l.textContent = queue.length ? 'New orders go here' : 'Place a miner on ore to begin, or load the example.'; el.append(l);
      if (queue.length) { const b = document.createElement('button'); b.textContent = 'Back to end'; b.onclick = () => { cursor = queue.length; layout = S.layoutAt(queue, cursor); drawList(); }; l.append(' ', b); }
    }
  };
  mark(0);
  queue.forEach((it, i) => {
    const l = res.log[i], v = values[i], r = document.createElement('div');
    r.className = 'row' + (!l || l.blocked ? ' err' : ''); r.draggable = true; r.tabIndex = 0;
    if (i === sel) r.style.background = '#3a454a';
    const val = v == null ? '' : v === Infinity ? '<span title="Without this you never reach the goal">vital</span>' : v >= 0 ? `<span class="good">${(v / TPS).toFixed(1)}s</span>` : `<span class="bad" title="You would be faster without this">${(v / TPS).toFixed(1)}s</span>`;
    r.innerHTML = `<span class="n">${i + 1}</span><span class="sw" style="background:${COL[it.t]}"></span><span class="name">${DEFS[it.t].name}${it.t === 'belt' ? ' ×' + it.path.length : ''}</span><span class="t">${!l ? 'never' : l.blocked ? 'blocked' : fmt(l.tick)}</span><span class="v">${val}</span><button title="Delete order">×</button>`;
    if (!l) r.title = whyNever(i); else if (l.blocked) r.title = l.blocked;
    r.onclick = () => setCursor(i + 1, i);
    r.onkeydown = e => {
      if (e.key === 'Enter') setCursor(i + 1, i);
      if (e.key === 'Delete' || e.key === 'Backspace') removeOrder(i);
    };
    r.querySelector('button').onclick = e => { e.stopPropagation(); removeOrder(i); };
    r.ondragstart = e => { dragRow = i; e.dataTransfer.setData('text/plain', i); };
    r.ondragover = e => { e.preventDefault(); r.classList.add('over'); };
    r.ondragleave = () => r.classList.remove('over');
    r.ondrop = e => { e.preventDefault(); e.stopPropagation(); reorder(dragRow, i); };
    el.append(r); rows.push(r); mark(i + 1);
  });
  el.scrollTop = top;
}
$('list').ondragover = e => e.preventDefault();
$('list').ondrop = () => reorder(dragRow, queue.length);
function reorder(a, b) {
  if (a < 0 || a === b) return;
  const atEnd = cursor === queue.length;
  edit(() => { const [x] = queue.splice(a, 1); const to = a < b ? b - 1 : b; queue.splice(to, 0, x); sel = to; if (!atEnd) cursor = to + 1; });
  dragRow = -1;
}
function removeOrder(i) { edit(() => { queue.splice(i, 1); if (i < cursor) cursor--; sel = -1; }); }
function hud() {
  $('goal').textContent = S.GOAL.toLocaleString() + ' plates in hub';
  $('finish').textContent = res.finish ? fmt(res.finish) : 'Not reached';
  $('delta').textContent = delta ? (delta > 0 ? '+' : '−') + Math.abs(delta / TPS).toFixed(1) + 's' : '';
  $('delta').className = delta < 0 ? 'good' : 'bad';
  $('best').textContent = best ? fmt(best.finish) : 'None yet';
}

// ---------- map ----------
const cv = $('map'), g = cv.getContext('2d'); let Z = 24;
function resize() {
  const r = $('wrap').getBoundingClientRect(), dpr = devicePixelRatio || 1;
  Z = Math.max(8, Math.floor(Math.min(r.width / W, r.height / H)));
  cv.width = W * Z * dpr; cv.height = H * Z * dpr; cv.style.width = W * Z + 'px'; cv.style.height = H * Z + 'px';
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const t = $('tl'); t.width = t.clientWidth * dpr; t.height = t.clientHeight * dpr; t.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
}
const cx = c => (c % W + .5) * Z, cy = c => ((c / W | 0) + .5) * Z;
function rr(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

function drawMachine(t, x, y, m) {
  const px = x * Z, py = y * Z, s = 2 * Z, k = Z / 24;
  g.fillStyle = COL[t]; rr(px + 1.5, py + 1.5, s - 3, s - 3, 4 * k); g.fill();
  g.fillStyle = '#0005'; rr(px + 6 * k, py + 6 * k, s - 12 * k, s - 12 * k, 3 * k); g.fill();
  g.save(); g.translate(px + Z, py + Z); g.scale(k, k);
  g.strokeStyle = g.fillStyle = '#fffd'; g.lineWidth = 2.5; g.lineCap = g.lineJoin = 'round'; g.beginPath();
  const spin = m && m.st === 'ok' ? m.busy / 9000 : 0;
  if (t === 'miner' || t === 'drill') {
    g.rotate(spin); const n = t === 'miner' ? 3 : 6;
    for (let i = 0; i < n; i++) { const a = i / n * Math.PI * 2; g.moveTo(0, 0); g.lineTo(Math.cos(a) * 10, Math.sin(a) * 10); } g.stroke();
  } else if (t === 'furnace') { g.moveTo(0, -10); g.quadraticCurveTo(11, 2, 5, 9); g.lineTo(-5, 9); g.quadraticCurveTo(-11, 2, 0, -10); g.fill(); }
  else if (t === 'arc') { g.moveTo(-10, -4); g.lineTo(-4, 5); g.lineTo(0, -5); g.lineTo(4, 5); g.lineTo(10, -4); g.stroke(); }
  else if (t === 'gen') { g.moveTo(3, -11); g.lineTo(-6, 2); g.lineTo(1, 2); g.lineTo(-3, 11); g.lineTo(7, -3); g.lineTo(0, -3); g.closePath(); g.fill(); }
  else if (t === 'solar') { for (let i = -1; i < 2; i++) { g.moveTo(-10, i * 7); g.lineTo(10, i * 7); g.moveTo(i * 7, -10); g.lineTo(i * 7, 10); } g.lineWidth = 1.5; g.stroke(); }
  g.restore();
  if (m && m.st !== 'ok' && m.st !== 'idle') {
    g.fillStyle = m.st === 'full' ? '#f0b84a' : '#ff5a45'; g.strokeStyle = '#15191b'; g.lineWidth = 2;
    g.beginPath(); g.arc(px + s - 5 * k, py + 5 * k, 5 * k, 0, 7); g.fill(); g.stroke();
  }
}
function drawBelt(c, to, base) {
  const x = c % W, y = c / W | 0;
  if (base) { g.fillStyle = '#3b4548'; g.fillRect(x * Z + 1, y * Z + 1, Z - 2, Z - 2); }
  if (to < 0) return;
  const dx = Math.sign(to % W - x), dy = Math.sign((to / W | 0) - y);
  g.strokeStyle = '#879497'; g.lineWidth = Math.max(1, Z * .08); g.beginPath();
  const a = cx(c) + dx * Z * .3, b = cy(c) + dy * Z * .3, q = Z * .2;
  g.moveTo(a - dx * q - dy * q, b - dy * q - dx * q); g.lineTo(a, b); g.lineTo(a - dx * q + dy * q, b - dy * q + dx * q); g.stroke();
}
// Drawn after all belts, or the belt being crossed would paint over it.
function drawBridge(c, to) {
  if (to < 0 || !S.isJump(c, to)) return;
  g.strokeStyle = '#f0b84aaa'; g.lineWidth = Z * .2; g.setLineDash([Z * .25, Z * .2]);
  g.beginPath(); g.moveTo(cx(c), cy(c)); g.lineTo(cx(to), cy(to)); g.stroke(); g.setLineDash([]);
}
function drawOrder(it, w) {
  if (it.t === 'belt') for (const f of [drawBelt, drawBridge]) it.path.forEach((c, i) => f(c, i + 1 < it.path.length ? it.path[i + 1] : it.end, true));
  else if (it.t === 'remove') { g.fillStyle = '#ef7d6b44'; g.strokeStyle = COL.remove; g.lineWidth = 2; g.fillRect(it.x * Z, it.y * Z, (it.x1 - it.x + 1) * Z, (it.y1 - it.y + 1) * Z); g.strokeRect(it.x * Z, it.y * Z, (it.x1 - it.x + 1) * Z, (it.y1 - it.y + 1) * Z); }
  else drawMachine(it.t, it.x, it.y);
}
function draw() {
  const w = stateAt(head), occ = w.topo.occ;
  g.fillStyle = '#23292b'; g.fillRect(0, 0, W * Z, H * Z);
  for (let c = 0; c < W * H; c++) {
    const x = c % W, y = c / W | 0;
    if ((x + y) & 1) { g.fillStyle = '#262d2f'; g.fillRect(x * Z, y * Z, Z, Z); }
    if (!S.ground[c]) continue;
    g.fillStyle = S.ground[c] === S.ORE ? '#2f5264' : '#0f1213'; g.fillRect(x * Z, y * Z, Z, Z);
    g.fillStyle = S.ground[c] === S.ORE ? '#5fb0d9' : '#4a5255';
    for (let i = 0; i < 3; i++) { const h = (c * 37 + i * 53) % 97; g.beginPath(); g.arc((x + .2 + (h % 10) * .065) * Z, (y + .2 + (h / 10 | 0) * .065) * Z, Z * .08, 0, 7); g.fill(); }
  }
  // queued but not built yet
  g.globalAlpha = .28;
  for (let c = 0; c < W * H; c++) if (ghosts.belt[c] && !occ[c]) drawBelt(c, ghosts.next[c], true);
  for (const m of ghosts.machines) if (!occ[m.y * W + m.x]) drawMachine(m.t, m.x, m.y);
  g.globalAlpha = 1;
  // hub
  const hb = S.HUB; g.fillStyle = '#4f8f6b'; rr(hb.x * Z + 1, hb.y * Z + 1, hb.s * Z - 2, hb.s * Z - 2, 6); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Z * .75}px system-ui`; g.fillText('HUB', (hb.x + 1.5) * Z, (hb.y + 1.5) * Z);
  // belts and items
  for (let c = 0; c < W * H; c++) if (w.belt[c]) { drawBelt(c, w.next[c], true); if (w.alt[c] >= 0) drawBelt(c, w.alt[c], false); }
  for (let c = 0; c < W * H; c++) {
    if (w.belt[c]) { drawBridge(c, w.next[c]); drawBridge(c, w.alt[c]); }
    else if (ghosts.belt[c] && !occ[c]) { g.globalAlpha = .6; drawBridge(c, ghosts.next[c]); g.globalAlpha = 1; }
  }
  const f = Math.min(1, (((w.tick - 1) & 1) + (head - Math.floor(head)) + (w.tick ? 0 : 1)) / 2);
  const item = (t, x, y) => { g.fillStyle = ITEM[t]; g.strokeStyle = t === S.COAL ? '#8b9699' : '#0007'; g.lineWidth = 1; g.beginPath(); if (t === S.PLATE) g.rect(x - Z * .19, y - Z * .13, Z * .38, Z * .26); else g.arc(x, y, Z * .17, 0, 7); g.fill(); g.stroke(); };
  for (let c = 0; c < W * H; c++) {
    if (!w.belt[c]) continue;
    const mid = (a, b) => b < 0 ? [cx(a), cy(a)] : [(cx(a) + cx(b)) / 2, (cy(a) + cy(b)) / 2];
    if (w.s1[c]) { const [x, y] = mid(c, w.next[c]), k = w.mv[c] & 2 ? f : 1; item(w.s1[c], cx(c) + (x - cx(c)) * k, cy(c) + (y - cy(c)) * k); }
    if (w.s0[c]) { let x = cx(c), y = cy(c); if (w.mv[c] & 1 && w.from[c] >= 0) { const [a, b] = mid(w.from[c], c); x = a + (x - a) * f; y = b + (y - b) * f; } item(w.s0[c], x, y); }
  }
  for (const m of w.machines) drawMachine(m.t, m.x, m.y, m);
  // selection
  if (sel >= 0 && queue[sel]) {
    const it = queue[sel]; g.strokeStyle = '#f0b84a'; g.lineWidth = 2;
    if (it.t === 'belt') for (const c of it.path) g.strokeRect((c % W) * Z + 1, (c / W | 0) * Z + 1, Z - 2, Z - 2);
    else if (it.t !== 'remove') g.strokeRect(it.x * Z, it.y * Z, 2 * Z, 2 * Z);
  }
  // placement preview
  const p = preview();
  if (p) {
    g.globalAlpha = .75; drawOrder(p.it); g.globalAlpha = 1;
    if (!p.ok && p.it.t !== 'belt' && p.it.t !== 'remove') { g.fillStyle = '#ff5a4577'; g.fillRect(p.it.x * Z, p.it.y * Z, 2 * Z, 2 * Z); }
  }
  tooltip(w, p); syncList(w.tick);
  $('stock').textContent = w.stock.toLocaleString();
  const i = Math.floor(w.tick / 10), a = res.curve[Math.max(0, i - 10)] || 0;
  $('rate').textContent = ((w.delivered - a) / Math.max(1, Math.min(10, w.tick / 10))).toFixed(1) + '/s';
  $('power').textContent = w.demand + ' / ' + w.supply; $('power').className = w.demand > w.supply ? 'bad' : '';
  $('clock').textContent = fmt(w.tick); $('play').textContent = playing ? 'Pause' : 'Play';
}
// Later orders' cells: routing steers around them.
function avoidMask() { return ghosts.topo.occ.map((o, c) => o !== S.EMPTY && layout.topo.occ[c] === S.EMPTY ? 1 : 0); }
let routeKey = '', routeVal = null;
function preview() {
  if (!hover) return null;
  if (drag && drag.kind === 'move') { const it = { ...queue[drag.i], x: hover.x - drag.dx, y: hover.y - drag.dy }; return { it, ok: true }; }
  if (tool === 'select') return null;
  if (tool === 'belt') {
    const from = drag ? drag.c : hover.c, key = from + ',' + hover.c + ',' + token + ',' + cursor;
    if (!drag && layout.topo.occ[hover.c] !== S.EMPTY) return null;
    if (key !== routeKey) { routeKey = key; routeVal = S.route(layout, from, hover.c, avoidMask()); }
    return routeVal && { it: routeVal, ...S.check(layout, routeVal) };
  }
  if (tool === 'remove') {
    const a = drag || hover, it = { t: 'remove', x: Math.min(a.x, hover.x), y: Math.min(a.y, hover.y), x1: Math.max(a.x, hover.x), y1: Math.max(a.y, hover.y) };
    return { it, ...S.check(layout, it) };
  }
  const it = { t: tool, x: Math.max(0, Math.min(W - 2, hover.x)), y: Math.max(0, Math.min(H - 2, hover.y)) };
  return { it, ...S.check(layout, it) };
}
const STATUS = { ok: 'Working', idle: 'Just built', ore: 'Waiting for ore', coal: 'Waiting for coal', full: 'Output blocked: no free belt space', nohub: 'Holding its plates: needs a belt that leads to the hub', power: 'Slowed: not enough power' };
function tooltip(w, p) {
  const el = $('tip'); if (!hover) { el.style.display = 'none'; return; }
  const o = w.topo.occ[hover.c]; let s = '';
  if (p && !(drag && drag.kind === 'move')) {
    if (p.it.t === 'belt' ? drag : p.it.t === 'remove' ? p.ok : o === S.EMPTY || p.upgrade) {
      s = p.ok ? (p.cost < 0 ? `Refund ${-p.cost}` : `${p.cost} plates`) : p.why;
      if (DEFS[p.it.t].group === 'mine' && p.ok) { const u = S.oreUnder(p.it.x, p.it.y); s += `<br>${u.tiles} of 4 tiles on ${u.item === S.ORE ? 'iron ore' : 'coal'}`; }
    }
  }
  if (!s && !drag && o >= S.OM) {
    const m = w.machines[o - S.OM], age = w.tick - m.born;
    s = `<b>${DEFS[m.t].name}</b><br>${STATUS[m.st]}`;
    if (m.t !== 'solar' && age > 0) s += `<br>Busy ${Math.round(m.busy / 10 / age)}% of the time so far`;
    if (m.t === 'miner' || m.t === 'drill') s += `<br>${m.tiles} of 4 tiles`;
  } else if (!s && !drag && o === S.OHUB) s = `<b>Hub</b><br>Only plates count. ${w.wasted} ore and coal wasted so far.`;
  el.style.display = s ? 'block' : 'none'; if (!s) return;
  if (el._s !== s) { el.innerHTML = s; el._s = s; }
  const r = cv.getBoundingClientRect(), q = $('wrap').getBoundingClientRect();
  let x = r.left - q.left + hover.px + 18, y = r.top - q.top + hover.py + 16;
  if (x + el.offsetWidth > q.width) x -= el.offsetWidth + 34; if (y + el.offsetHeight > q.height) y -= el.offsetHeight + 28;
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
function pos(e) {
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
  const x = Math.max(0, Math.min(W - 1, Math.floor(px / Z))), y = Math.max(0, Math.min(H - 1, Math.floor(py / Z)));
  return { x, y, px, py, c: y * W + x };
}
function orderAt(c) { // prefer what is visible now, then ghosts
  for (const w of [stateAt(head), ghosts]) {
    const o = w.topo.occ[c];
    if (o === S.OBELT) return w.src[c]; if (o >= S.OM) return w.machines[o - S.OM].qi;
  }
  return -1;
}
cv.onpointermove = e => { hover = pos(e); };
cv.onpointerleave = () => { if (!drag) hover = null; };
cv.oncontextmenu = e => e.preventDefault();
cv.onpointerdown = e => {
  hover = pos(e);
  if (e.button === 2) { drag = null; const i = orderAt(hover.c); if (i >= 0) removeOrder(i); return; }
  if (e.button) return;
  cv.setPointerCapture(e.pointerId);
  if (tool === 'select') {
    const i = orderAt(hover.c); if (i < 0) { sel = -1; drawList(); return; }
    sel = i; drawList(); const row = $('list').querySelectorAll('.row')[i]; if (row) row.scrollIntoView({ block: 'nearest' });
    if (queue[i].x != null && queue[i].t !== 'remove') drag = { kind: 'move', i, dx: hover.x - queue[i].x, dy: hover.y - queue[i].y, c: hover.c };
  } else if (tool === 'belt' || tool === 'remove') drag = { ...hover };
  else { const p = preview(); if (p) insert(p.it); }
};
cv.onpointerup = e => {
  if (!drag) return;
  hover = pos(e); const p = preview(), d = drag; drag = null;
  if (d.kind === 'move') {
    if (hover.c === d.c) return;
    const q = queue.slice(); q[d.i] = p.it;
    const c = S.check(S.layoutAt(q, d.i), p.it); if (!c.ok) return flash(c.why);
    edit(() => { queue[d.i] = p.it; }); return;
  }
  if (p) insert(p.it); else if (tool === 'belt') flash('No route there.');
};
cv.onpointercancel = () => { drag = null; };

// ---------- timeline ----------
const tl = $('tl');
const span = () => Math.max(res.end, bestRes ? bestRes.end : 0, 600);
function drawTimeline() {
  const c = tl.getContext('2d'), w = tl.clientWidth, h = tl.clientHeight, sp = span(), base = h - 16;
  c.clearRect(0, 0, w, h);
  const top = Math.max(res.curve[res.curve.length - 1], bestRes ? bestRes.curve[bestRes.curve.length - 1] : 0, 1);
  const line = cur => { c.beginPath(); cur.forEach((v, i) => c.lineTo(Math.min(i * 10, sp) / sp * w, base - v / top * (base - 12))); };
  line(res.curve); c.strokeStyle = '#f0b84a'; c.lineWidth = 2; c.stroke();
  c.lineTo(res.end / sp * w, base); c.lineTo(0, base); c.fillStyle = '#f0b84a22'; c.fill();
  if (bestRes && bestRes !== res) { line(bestRes.curve); c.setLineDash([4, 4]); c.strokeStyle = '#95a19f'; c.lineWidth = 1.5; c.stroke(); c.setLineDash([]); }
  res.log.forEach((l, i) => { if (l.tick == null) return; c.fillStyle = COL[queue[i].t]; c.fillRect(l.tick / sp * w - 1, base + 1, 3, i === sel ? 9 : 6); });
  c.fillStyle = '#95a19f'; c.font = '11px system-ui'; c.textAlign = 'left'; c.fillText('Plates delivered' + (bestRes && bestRes !== res ? ' (dashed: your best)' : ''), 4, 10);
  c.textAlign = 'center'; const stepS = [30, 60, 120, 300].find(s => sp / TPS / s <= 12) || 300;
  for (let s = stepS; s < sp / TPS - stepS * .3; s += stepS) c.fillText(fmt(s * TPS).slice(0, -2), s * TPS / sp * w, h - 1);
  const x = Math.min(head, res.end) / sp * w; c.fillStyle = '#fff'; c.fillRect(x - 1, 0, 2, base + 8);
}
const seek = e => { const r = tl.getBoundingClientRect(); head = Math.max(0, Math.min(res.end, (e.clientX - r.left) / r.width * span())); };
let seeking = false;
tl.onpointerdown = e => { tl.setPointerCapture(e.pointerId); playing = false; seeking = true; seek(e); };
tl.onpointerup = tl.onpointercancel = () => { seeking = false; };
tl.onpointermove = e => { if (e.buttons) seek(e); };

// ---------- controls ----------
const togglePlay = () => { playing = !playing; if (playing && head >= res.end) head = 0; };
$('play').onclick = togglePlay;
$('speed').onclick = () => { speed = { 1: 4, 4: 16, 16: 64, 64: 1 }[speed]; $('speed').textContent = speed + 'x'; };
$('undo').onclick = () => swap(undo, redo); $('redo').onclick = () => swap(redo, undo);
const load = q => edit(() => { queue = copy(q); cursor = queue.length; sel = -1; });
$('loadbest').onclick = () => best ? load(best.queue) : flash('Finish a run first.');
$('clear').onclick = () => { load([]); head = 0; };
// Pivot: keep what stands at the playhead, drop the rest, carry on from there.
$('cut').onclick = () => {
  const k = stateAt(head).qi; if (k >= queue.length) return;
  playing = false; edit(() => { queue.length = k; cursor = k; sel = -1; });
};
$('example').onclick = () => { load(EXAMPLE); head = 0; playing = true; };
window.onkeydown = e => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? swap(redo, undo) : swap(undo, redo); return; }
  if (mod || e.altKey) return;
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat) { if (document.activeElement) document.activeElement.blur(); togglePlay(); } }
  else if (e.key === 'Escape') setTool('select');
  else if (TOOLS[e.key - 1]) setTool(TOOLS[e.key - 1]);
};
window.onresize = resize;

const EXAMPLE = [{"t":"miner","x":8,"y":6},{"t":"belt","path":[190,226,262,298,334],"end":370},{"t":"belt","path":[334,335,336,337,338,339,340],"end":341},{"t":"miner","x":11,"y":14},{"t":"belt","path":[479,443,407,371],"end":335},{"t":"furnace","x":12,"y":7},{"t":"miner","x":8,"y":4},{"t":"belt","path":[641,605,569,533,497,461,425,389],"end":353},{"t":"belt","path":[389,388,387,386,385,384,383,382,381,380],"end":379},{"t":"belt","path":[206,242,278,314,350],"end":386},{"t":"miner","x":27,"y":14},{"t":"miner","x":27,"y":4},{"t":"furnace","x":24,"y":8},{"t":"miner","x":27,"y":16},{"t":"miner","x":30,"y":14},{"t":"furnace","x":24,"y":11},{"t":"miner","x":30,"y":16},{"t":"furnace","x":22,"y":8},{"t":"furnace","x":22,"y":11}];

let last = 0;
function frame(t) {
  const dt = Math.min(.1, (t - last) / 1000); last = t;
  if (playing) { head += dt * TPS * speed; if (head >= res.end) { head = res.end; playing = false; } }
  draw(); drawTimeline(); requestAnimationFrame(frame);
}
try { const d = JSON.parse(localStorage.getItem(KEY)); if (d) { queue = d.queue || []; best = d.best; } } catch (e) { /* start fresh */ }
if (best) { bestRes = S.run(best.queue, { record: true }); if (bestRes.finish) best.finish = bestRes.finish; else best = bestRes = null; }
cursor = queue.length; drawTools(); resize(); refresh(false); requestAnimationFrame(frame);
