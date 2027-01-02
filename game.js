'use strict';
const S = window.Sim, Q = window.Quick, { W, H, TPS, DEFS } = S;
const $ = id => document.getElementById(id);
const COL = { belt: '#6d797c', bridge: '#d9c27a', miner: '#c98a4b', drill: '#e8a63c', furnace: '#b8574a', arc: '#d970a8', gen: '#7f8fd6', solar: '#4aa3c7', crusher: '#8f8a80', wire: '#c9a24f', asm: '#5a9e8c', mill: '#8895a0', blast: '#a5503c', remove: '#ef7d6b' };
const ITEM = { [S.ORE]: '#5fb0d9', [S.PLATE]: '#f2f4f3', [S.COAL]: '#0b0d0e', [S.COPPER]: '#e08a4c', [S.CPLATE]: '#f3a56b', [S.IDUST]: '#a9d6ec', [S.CDUST]: '#f0c09a', [S.WIRE]: '#ffcf5c', [S.CIRCUIT]: '#63d07c', [S.STEEL]: '#93a4c4' };
const FLAT = [S.PLATE, S.CPLATE, S.CIRCUIT, S.STEEL]; // drawn as rectangles, loose goods as dots
const GROUND = { [S.ORE]: ['#2f5264', '#5fb0d9'], [S.COAL]: ['#0f1213', '#4a5255'], [S.COPPER]: ['#5e3b25', '#e08a4c'] };
const KEYS = { select: '1', belt: '2', bridge: '3', miner: '4', furnace: '5', drill: '6', arc: '7', gen: '8', solar: '9', crusher: 'q', wire: 'w', asm: 'e', mill: 'r', blast: 't', remove: '0' };
const tools = () => Object.keys(KEYS).filter(t => t === 'select' || level.tools.includes(t));
const KEY = 'build-order-v3', OLD_KEY = 'build-order-v2';
const fmt = t => { const s = t / TPS, m = Math.floor(s / 60); return m + ':' + (s - m * 60).toFixed(1).padStart(4, '0'); };

let level = S.LEVELS[0], saved = {}; // saved: queue and best plan by level id
let queue = [], cursor = 0;         // new orders are inserted at `cursor`
let res, world, past, layout, ghosts;     // run result, state at playhead, layout at cursor, final layout
let head = 0, playing = false, speed = 4, tool = 'miner';
let best = null, bestRes = null, delta = null, values = [], token = 0;
let undo = [], redo = [], hover = null, drag = null, sel = -1;
const coarse = !!window.matchMedia && matchMedia('(pointer: coarse)').matches; // mainly used by touch
let touch = coarse, finger = null; // last pointer on the map was a finger; the finger acting on it now

// ---------- redrawing ----------
// Nothing is drawn while nothing changes, so an idle game costs no CPU or GPU. Playing keeps the frames coming; any
// input asks for one below, and so must whatever else changes the picture, such as a timer.
let due = false, last = 0; // last: time of the previous frame while playing, else 0
function wake() { if (!due) { due = true; requestAnimationFrame(frame); } }
function frame(t) {
  due = false;
  if (playing) { head += (last ? Math.min(.1, (t - last) / 1000) : 0) * TPS * speed; if (head >= res.end) { head = res.end; playing = false; } }
  last = playing ? t : 0;
  draw(); drawTimeline(); if (playing) wake();
}
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerover', 'pointerout', 'click', 'keydown', 'submit', 'dragover', 'dragleave', 'drop', 'dragend', 'contextrestored'])
  window.addEventListener(type, wake, { capture: true, passive: true }); // capture: also when a handler stops the event

// ---------- state ----------
const copy = q => JSON.parse(JSON.stringify(q));
function save() { saved[level.id] = { queue, best }; try { localStorage.setItem(KEY, JSON.stringify({ level: level.id, levels: saved })); } catch (e) { /* private mode */ } }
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
  res = S.run(queue, { level, record: true });
  delta = compare && old && res.finish ? res.finish - old : null;
  if (res.finish && (!best || res.finish < best.finish)) { best = { finish: res.finish, queue: copy(queue) }; bestRes = res; }
  drawLevels();
  layout = S.layoutAt(queue, cursor, level); ghosts = S.layoutAt(queue, queue.length, level);
  head = Math.min(head, res.end); world = past = null;
  values = []; save(); drawList(); hud(); valuate();
}
// What each order is worth. gain: finish if you stopped after it against stopping just before it, so later
// orders never matter and a road pays off at the piece that completes it. drop: how much later you would
// finish the whole plan without it. Done in slices to keep the UI live.
const LONG = 200 * 60 * TPS; // early plans are slow but still comparable
function valuate() {
  const my = ++token, base = res.finish; let i = 0, prev = null, earned = false;
  const out = [];
  (function slice() {
    if (my !== token) return;
    const t0 = performance.now();
    while (i < queue.length && performance.now() - t0 < 12) {
      const now = S.run(queue.slice(0, i + 1), { level, maxTicks: LONG }).finish, v = { gain: null, drop: null, note: '' };
      if (now && prev) v.gain = prev - now;
      else if (now) v.note = earned ? 'income back' : 'first income';
      else if (prev) v.note = 'stalls';
      if (base) { const r = S.run(queue.filter((_, j) => j !== i), { level }); v.drop = r.finish ? r.finish - base : Infinity; }
      prev = now; earned = earned || !!now; out[i++] = v;
    }
    if (i < queue.length) setTimeout(slice, 0); else { values = out; drawList(); }
  })();
}
// Red is only for costs that never pay off: the finished plan would be faster without the order.
function valueHtml(v) {
  if (!v) return '';
  const secs = t => (Math.abs(t) / TPS).toFixed(Math.abs(t) >= 1000 * TPS ? 0 : 1) + 's';
  const cls = v.note === 'stalls' || (v.gain < 0 && v.drop < 0) ? 'bad' : v.gain > 0 || v.note ? 'good' : 'cost';
  const text = v.note || (v.gain == null ? '–' : (v.gain > 0 ? '−' : v.gain < 0 ? '+' : '') + secs(v.gain));
  const now = v.note === 'stalls' ? 'If you stopped here you would never reach the goal.'
    : v.note ? 'From here on you would reach the goal.'
    : v.gain == null ? 'Too early to reach the goal.'
    : v.gain ? `Right after this order you are on track to finish ${secs(v.gain)} ${v.gain > 0 ? 'sooner' : 'later'} than before it.`
    : 'No effect on your finish at this point.';
  const del = v.drop == null ? '' : v.drop === Infinity ? ' Deleting it now: you never reach the goal.'
    : v.drop ? ` Deleting it now: you finish ${secs(v.drop)} ${v.drop > 0 ? 'later' : 'sooner'}.` : ' Deleting it now changes nothing.';
  return `<span class="${cls}" title="${now}${del}">${text}</span>`;
}
// Moves w to tick t, starting over from a snapshot when that is quicker or t is behind it.
function replay(w, t) {
  if (!w || w.tick > t || t - w.tick > 100) w = S.clone(res.snaps[Math.min(res.snaps.length - 1, Math.floor(t / 100))]);
  while (w.tick < t) S.step(w, queue);
  return w;
}
const stateAt = t => world = replay(world, Math.min(Math.floor(t), res.end));
// How busy a machine was over the last minute, or since it was built if that is more recent.
const BUSY_TICKS = 60 * TPS;
function busyText(w, m) {
  const age = w.tick - m.born; let busy = m.busy;
  if (age > BUSY_TICKS) { past = replay(past, w.tick - BUSY_TICKS); busy -= past.machines.find(o => o.qi === m.qi).busy; }
  const secs = Math.min(age, BUSY_TICKS) / TPS;
  return `Busy ${Math.round(busy / 10 / (secs * TPS))}% of the ${age < BUSY_TICKS ? `${secs.toFixed(1)}s since it was built` : 'last 60s'}`;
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
// ---------- levels ----------
const starsOf = l => { const b = (l === level ? { best } : saved[l.id] || {}).best; return b ? S.stars(l, b.finish) : 0; };
const isOpen = i => i === 0 || starsOf(S.LEVELS[i - 1]) > 0 || !!saved[S.LEVELS[i].id]; // never lock out saved work
function drawLevels() {
  $('levels').innerHTML = '';
  S.LEVELS.forEach((l, i) => {
    const b = document.createElement('button'), n = starsOf(l);
    b.innerHTML = `${i + 1}. ${l.name}<i>${'★'.repeat(n)}${'☆'.repeat(3 - n)}</i>`;
    b.className = l === level ? 'on' : ''; b.disabled = !isOpen(i);
    b.title = isOpen(i) ? l.hint : `Earn a star on ${S.LEVELS[i - 1].name} to open this level.`;
    b.onclick = () => { if (l !== level) { save(); openLevel(l); } }; $('levels').append(b);
  });
  const b = document.createElement('button'); b.textContent = 'Quick game'; b.className = level.quick ? 'on' : '';
  b.title = 'A random map and goal, with every building available.';
  b.onclick = () => { if (!level.quick) openQuick(Q.parseSeed(quickIds().pop() || '') || Q.randomSeed()); }; $('levels').append(b);
}
// Quick games are saved like levels, the last opened one at the end. Only the latest few are kept.
const KEEP = 20, quickIds = () => Object.keys(saved).filter(id => id.startsWith('quick-'));
function openQuick(seed) {
  save();
  const l = Q.quickGame(seed), d = saved[l.id] || {};
  delete saved[l.id]; saved[l.id] = d;
  for (const id of quickIds().slice(0, -KEEP)) delete saved[id];
  openLevel(l);
}
function openLevel(l) {
  level = l; const d = saved[l.id] || {};
  zoom = 1; showOrders(false);
  queue = copy(d.queue || []); best = d.best || null; bestRes = null;
  // Replay the best plan: the rules may have changed since it was saved.
  if (best) { bestRes = S.run(best.queue, { level, record: true }); if (bestRes.finish) best.finish = bestRes.finish; else best = bestRes = null; }
  undo = []; redo = []; cursor = queue.length; sel = -1; head = 0; playing = false; drag = null; tool = 'miner'; routeKey = '';
  $('example').style.display = level === S.LEVELS[0] ? '' : 'none';
  $('hint').textContent = level.hint;
  $('quick').style.display = $('status').style.display = level.quick ? '' : 'none'; $('stars').style.display = level.quick ? 'none' : '';
  $('seed').value = level.quick ? level.seed : '';
  drawTools(); refresh(false); resize(); // the toolbar may take more or fewer lines
  const on = $('levels').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest', inline: 'center' });
}
let msg = '', msgT = 0;
function flash(s) { msg = s; msgT = performance.now(); info(); setTimeout(info, 3100); }

// ---------- panels ----------
function info() {
  const el = $('info'); fingerText = ''; wake();
  if (msg && performance.now() - msgT < 3000) { el.textContent = msg; el.className = 'bad'; return; }
  el.className = '';
  el.textContent = tool === 'select' ? touch ? 'Tap a building to see it and find its order. Drag a machine to move it. Pinch to zoom, swipe the ground to pan.' : 'Click a building to find its order. Drag a machine to move it. Right-click with any tool deletes an order.'
    : `${DEFS[tool].cost ? DEFS[tool].cost + (tool === 'belt' ? ' plate' : ' plates') + (tool === 'bridge' ? ' per tile of length. ' : tool === 'belt' ? ` from one tile to the next, +${S.SPLIT_COST} to split an existing belt. ` : '. ') : ''}${DEFS[tool].desc}`;
}
function drawTools() {
  const left = $('tools').scrollLeft, top = $('tools').scrollTop; $('tools').innerHTML = '';
  tools().forEach(t => {
    const b = document.createElement('button');
    b.innerHTML = icon(t) + (t === 'select' ? 'Select' : DEFS[t].name) + (t !== 'select' && DEFS[t].cost ? `<i>${DEFS[t].cost}</i>` : '');
    b.title = 'Key ' + KEYS[t].toUpperCase(); b.className = tool === t ? 'on' : '';
    b.onclick = () => setTool(t); $('tools').append(b);
  });
  $('tools').scrollLeft = left; $('tools').scrollTop = top;
  info();
}
function setTool(t) { tool = t; drag = null; if (touch) hover = null; showOrders(false); drawTools(); }
// On a phone the build order is a panel over the map.
function showOrders(on) { $('orders').className = on ? 'on' : ''; document.body.classList.toggle('sheet', on); }
function setCursor(k, i) {
  cursor = k; sel = i; layout = S.layoutAt(queue, cursor, level);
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
  if (follow && rows.length && !grip) rows[Math.max(0, n - 1)].scrollIntoView({ block: 'nearest' });
}
let dragRow = -1, hot = -1; // hot: order whose row is under the pointer, highlighted on the map
function drawList() {
  wake(); // fades the rows
  $('orders').textContent = 'Orders ' + queue.length;
  if (grip) { grip.stale = true; return; } // redrawn when the row is let go
  const el = $('list'), top = el.scrollTop; el.innerHTML = ''; rows = []; builtShown = hot = -1;
  const mark = k => {
    if (k !== cursor) return;
    const d = document.createElement('div'); d.className = 'ins'; el.append(d);
    if (k < queue.length || !queue.length) {
      const l = document.createElement('div'); l.className = 'insl';
      l.textContent = queue.length ? 'New orders go here' : 'Place a miner on ore to begin' + (level === S.LEVELS[0] ? ', or load the example.' : '.'); el.append(l);
      if (queue.length) { const b = document.createElement('button'); b.textContent = 'Back to end'; b.onclick = () => { cursor = queue.length; layout = S.layoutAt(queue, cursor, level); drawList(); }; l.append(' ', b); }
    }
  };
  mark(0);
  queue.forEach((it, i) => {
    const l = res.log[i], r = document.createElement('div');
    r.className = 'row' + (!l || l.blocked ? ' err' : ''); r.draggable = !coarse; r.tabIndex = 0;
    if (i === sel) r.style.background = '#3a454a';
    const val = l && l.blocked ? '' : valueHtml(values[i]);
    r.innerHTML = `<span class="grip">⠿</span><span class="n">${i + 1}</span>${icon(it.t)}<span class="name">${DEFS[it.t].name}${l && l.len ? ' ×' + l.len : ''}</span><span class="t">${!l ? 'never' : l.blocked ? 'blocked' : fmt(l.tick)}</span><span class="v">${val}</span><button title="Delete order">×</button>`;
    if (!l) r.title = whyNever(i); else if (l.blocked) r.title = l.blocked;
    r.onclick = () => { setCursor(i + 1, i); if (coarse && r.title) flash(r.title); };
    r.onkeydown = e => {
      if (e.key === 'Enter') setCursor(i + 1, i);
      if (e.key === 'Delete' || e.key === 'Backspace') removeOrder(i);
    };
    r.querySelector('button').onclick = e => { e.stopPropagation(); removeOrder(i); };
    r.ondragstart = e => { dragRow = i; e.dataTransfer.setData('text/plain', i); };
    r.onmouseenter = () => { hot = i; };
    r.onmouseleave = () => { if (hot === i) hot = -1; };
    r.ondragover = e => { e.preventDefault(); hot = i; r.classList.add('over'); }; // no mouse events during a drag
    r.ondragleave = e => {
      if (r.contains(e.relatedTarget)) return; // only moved onto a child of the row
      r.classList.remove('over'); if (hot === i) hot = -1;
    };
    r.ondragend = () => { hot = -1; };
    r.ondrop = e => { e.preventDefault(); e.stopPropagation(); reorder(dragRow, i); };
    el.append(r); rows.push(r); mark(i + 1);
  });
  el.scrollTop = top;
}
// Dragging a row by its grip, for touch: the browser's own drag and drop barely works there.
let grip = null; // from, to: the row it goes in front of, y: finger
$('list').onpointerdown = e => {
  if (!e.target.closest || !e.target.closest('.grip')) return;
  e.preventDefault(); const from = rows.indexOf(e.target.closest('.row')); grip = { id: e.pointerId, from, to: from, y: e.clientY };
  rows[from].classList.add('held'); $('list').setPointerCapture(e.pointerId); gripFrame();
};
$('list').onpointermove = e => { if (grip && e.pointerId === grip.id) grip.y = e.clientY; };
function gripFrame() {
  if (!grip) return;
  const el = $('list'), b = el.getBoundingClientRect(), edge = 36;
  if (grip.y < b.top + edge) el.scrollTop -= 4; else if (grip.y > b.bottom - edge) el.scrollTop += 4;
  const k = rows.findIndex(r => { const q = r.getBoundingClientRect(); return grip.y < q.top + q.height / 2; });
  grip.to = k < 0 ? rows.length : k;
  rows.forEach((r, i) => { r.classList.toggle('over', i === grip.to); r.classList.toggle('overend', i === rows.length - 1 && grip.to === rows.length); });
  requestAnimationFrame(gripFrame);
}
const letGo = move => e => {
  if (!grip || e.pointerId !== grip.id) return;
  const { from, to, stale } = grip; grip = null;
  rows.forEach(r => r.classList.remove('over', 'overend', 'held'));
  if (move && to !== from && to !== from + 1) reorder(from, to); else if (stale) drawList();
};
$('list').onpointerup = letGo(true); $('list').onpointercancel = letGo(false);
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
  $('finish').textContent = res.finish ? fmt(res.finish) : 'Not reached';
  $('delta').textContent = delta ? (delta > 0 ? '+' : '−') + Math.abs(delta / TPS).toFixed(1) + 's' : '';
  $('delta').className = delta < 0 ? 'good' : 'bad';
  $('best').textContent = best ? fmt(best.finish) : 'None yet';
  if (level.quick) {
    $('done').textContent = best ? 'Done' : 'Not done'; $('done').className = best ? 'good' : '';
    $('next').style.display = 'none'; $('par').textContent = ''; return;
  }
  const got = best ? S.stars(level, best.finish) : 0, i = S.LEVELS.indexOf(level), next = S.LEVELS[i + 1];
  $('medals').innerHTML = level.medals.map((m, k) => `<span class="${got >= 3 - k ? 'won' : ''}" title="Finish within ${fmt(m.ticks)}">${'★'.repeat(3 - k)} ${fmt(m.ticks).slice(0, -2)}</span>`).join('');
  $('next').style.display = got && next ? '' : 'none';
  if (next) $('next').textContent = 'Next: ' + next.name;
  const beat = best && best.finish < level.par;
  $('par').textContent = beat ? `You beat our best known time, ${fmt(level.par)}` : got === 3 ? `Best known: ${fmt(level.par)}` : '';
}

// ---------- map ----------
const cv = $('map'); let g = cv.getContext('2d'), Z = 24; // g: what the drawing functions draw on
// The canvas is a window of cw by ch onto the map, which is Z pixels a tile. vx, vy: its corner on the map.
let zoom = 1, vx = 0, vy = 0, cw = 0, ch = 0, dpr = 1;
const MAX_TILE = 44, clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Zooms and puts map point mx, my (in tiles) at sx, sy on the screen, as far as the map's edges allow.
function setView(k, mx, my, sx, sy) {
  const q = $('wrap').getBoundingClientRect(), snap = v => Math.floor(v * dpr) / dpr;
  dpr = window.devicePixelRatio || 1;
  const fit = Math.max(4, snap(Math.min(q.width / W, q.height / H)));
  zoom = clamp(k, 1, Math.max(1, MAX_TILE / fit)); Z = snap(fit * zoom);
  cw = snap(Math.min(q.width, W * Z)); ch = snap(Math.min(q.height, H * Z));
  const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; cv.style.width = cw + 'px'; cv.style.height = ch + 'px'; }
  vx = snap(clamp(mx * Z - (sx - q.left - (q.width - cw) / 2), 0, W * Z - cw));
  vy = snap(clamp(my * Z - (sy - q.top - (q.height - ch) / 2), 0, H * Z - ch));
}
function resize() {
  const q = $('wrap').getBoundingClientRect(); // the middle stays in the middle
  setView(zoom, (vx + cw / 2) / Z, (vy + ch / 2) / Z, q.left + q.width / 2, q.top + q.height / 2);
  const t = $('tl'); t.width = t.clientWidth * dpr; t.height = t.clientHeight * dpr; t.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  wake(); // resizing a canvas clears it
}
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
const cx = c => (c % W + .5) * Z, cy = c => ((c / W | 0) + .5) * Z;
function rr(x, y, w, h, r) { g.beginPath(); g.roundRect(x, y, w, h, r); }

// Pictures, in units of 1/48 of a machine around its centre. n: work done so far, to animate with.
const poly = (col, ...p) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.closePath(); g.fill(); };
const line = (col, w, ...p) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); for (let i = 0; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]); g.stroke(); };
const disc = (col, x, y, r) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
const slab = (col, x, y, w, h) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
const bolt = (x, y, k) => poly('#ffe14d', ...[3, -11, -6, 2, 0, 2, -3, 11, 7, -3, 1, -3].map((v, i) => v * k + (i & 1 ? y : x)));
function flame(x, y, k) { // y: its foot
  for (const [col, q] of [['#ff7a2e', k], ['#ffd84d', k * .55]]) {
    g.fillStyle = col; g.beginPath(); g.moveTo(x, y - 16 * q); g.quadraticCurveTo(x + 11 * q, y - 5 * q, x + 5 * q, y); g.lineTo(x - 5 * q, y); g.quadraticCurveTo(x - 11 * q, y - 5 * q, x, y - 16 * q); g.fill();
  }
}
function cog(x, y, r, a) {
  g.save(); g.translate(x, y); g.rotate(a);
  for (let i = 0; i < 4; i++) { slab('#d5dadb', -r, -1.8, 2 * r, 3.6); g.rotate(Math.PI / 4); }
  disc('#d5dadb', 0, 0, r * .75); disc('#3a4245', 0, 0, r * .3); g.restore();
}
const PICTURE = {
  miner(n) { // pickaxe
    g.rotate(Math.sin(n * 2) * .25);
    line('#a8713d', 4, -11, 13, 6, -6);
    g.strokeStyle = '#e8eeee'; g.lineWidth = 4.5; g.beginPath(); g.moveTo(-7, -13); g.quadraticCurveTo(10, -13, 13, 8); g.stroke();
  },
  drill(n) { // motor with a drill bit
    slab('#ffd34d', -10, -17, 20, 11); slab('#3a4245', -6, -14, 12, 2); slab('#3a4245', -6, -11, 12, 2);
    poly('#e8eeee', -8, -5, 8, -5, 0, 17);
    for (let i = 0; i < 3; i++) { const y = -4 + (i * 6 + n * 6) % 18, r = 8 * (13 - y) / 18; line('#66757a', 2, -r, y, r, y + 3); }
  },
  furnace() { // brick oven with a fire in it
    slab('#d9826c', -15, -13, 30, 29); slab('#d9826c', 5, -18, 7, 6);
    for (const y of [-7, -1]) line('#8a3f33', 1.3, -15, y, 15, y);
    for (const [x, y] of [[-7, -13], [3, -13], [-11, -7], [11, -7]]) line('#8a3f33', 1.3, x, y, x, y + 6);
    g.fillStyle = '#1b1210'; g.beginPath(); g.arc(0, 6, 9, Math.PI, 0); g.lineTo(9, 16); g.lineTo(-9, 16); g.fill();
    flame(0, 16, 1);
  },
  arc(n) { // three electrodes sparking into a pot of molten metal
    for (const x of [-9, 0, 9]) slab('#dfe5e6', x - 2, -18, 4, 13);
    const j = Math.sin(n * 9) * 1.5;
    for (const x of [-9, 0, 9]) line('#8fe9ff', 2, x, -5, x + 2.5 + j, -2, x - 2.5 + j, 1, x, 5);
    poly('#7d898d', -16, 3, 16, 3, 11, 17, -11, 17); slab('#ff9a3d', -14, 3, 28, 4);
  },
  gen(n) { // power station: chimney, smoke, lightning
    for (let i = 0; i < 2; i++) disc('#c9d0d1', -9 + i * 6, -14 - i * 2 + Math.sin(n * 2 + i), 3 + i);
    slab('#e3e7e8', -13, -10, 7, 16); slab('#d0564a', -13, -8, 7, 3);
    slab('#aeb8bb', -16, 1, 32, 16); bolt(5, 5, .95);
  },
  solar() { // tilted panel on a stand
    line('#c9d0d1', 3, 0, 8, 0, 16); line('#c9d0d1', 3, -7, 16, 7, 16);
    poly('#e3e7e8', -12, -15, 12, -15, 18, 10, -18, 10); poly('#1f4f9e', -10.5, -13, 10.5, -13, 15.5, 8, -15.5, 8);
    line('#a9cdf5', 1.3, -3.5, -13, -5, 8); line('#a9cdf5', 1.3, 3.5, -13, 5, 8);
    for (const [y, r] of [[-6, 12], [1, 14]]) line('#a9cdf5', 1.3, -r, y, r, y);
  },
  crusher(n) { // a rock going between two toothed rollers
    poly('#5fb0d9', -6, -11, -2, -17, 5, -16, 7, -10, 1, -6);
    cog(-8.5, 3, 9, n * 2); cog(8.5, 3, 9, -n * 2 + Math.PI / 8);
    for (const [x, y] of [[-4, 15], [1, 17], [5, 14]]) disc('#a9d6ec', x, y, 1.8);
  },
  wire() { // spool
    slab('#ff9f4a', -10, -11, 20, 22);
    for (let y = -8; y < 11; y += 4) line('#a3541c', 1.4, -10, y + 1, 10, y - 1);
    slab('#e3e7e8', -14, -16, 28, 5); slab('#e3e7e8', -14, 11, 28, 5);
    line('#ff9f4a', 2, 10, 8, 16, 8, 16, 17);
  },
  asm(n) { // robot arm over a circuit board
    slab('#2f9e55', -3, 11, 20, 5); slab('#15191b', 4, 7, 7, 4);
    slab('#e3e7e8', -17, 12, 11, 4);
    const x = 7 + Math.sin(n * 2) * 2;
    line('#ffb03b', 4.5, -11, 11, -8, -9, x, -11); line('#e3e7e8', 2.5, x, -11, x, -3); line('#e3e7e8', 2, x - 4, 2, x - 4, -3, x + 4, -3, x + 4, 2);
    disc('#3a4245', -8, -9, 2.6); disc('#3a4245', x, -11, 2.2);
  },
  mill() { // steel beam, end on
    poly('#9fb0cc', -14, -9, -8, -15, 16, -15, 10, -9); poly('#6e7f9e', 10, -9, 16, -15, 16, -10, 10, -3);
    poly('#6e7f9e', 3, -3, 9, -3, 9, 5, 3, 9); poly('#9fb0cc', 3, 9, 9, 3, 16, 3, 10, 9); poly('#6e7f9e', 10, 9, 16, 3, 16, 9, 10, 15);
    slab('#e4ebf7', -14, -9, 24, 6); slab('#e4ebf7', -5, -3, 8, 12); slab('#e4ebf7', -14, 9, 24, 6);
  },
  blast() { // tall tapered tower, tapped at the foot
    line('#aeb8bb', 3, 4, -14, 14, -14, 14, 12);
    poly('#d5dadb', -5, -18, 5, -18, 10, 6, 7, 16, -7, 16, -10, 6);
    for (const [y, r] of [[-10, 6.5], [-3, 8]]) line('#7a8589', 1.8, -r, y, r, y);
    disc('#1b1210', 0, 9, 6); flame(0, 14, .65);
    line('#ff9a3d', 3, -6, 16, -17, 16);
  },
  belt() { slab('#56666b', -20, -10, 40, 20); for (const x of [-11, 1, 13]) line('#e3e7e8', 3.5, x - 4, -6, x + 2, 0, x - 4, 6); },
  bridge() { // an arch over a crossing belt
    slab('#56666b', -6, -4, 12, 24); line('#e3e7e8', 3, -4, 13, 0, 8, 4, 13);
    g.strokeStyle = COL.bridge; g.lineWidth = 7; g.beginPath(); g.moveTo(-19, 11); g.quadraticCurveTo(0, -26, 19, 11); g.stroke();
  },
  remove() { line(COL.remove, 7, -12, -12, 12, 12); line(COL.remove, 7, 12, -12, -12, 12); },
  select() { poly('#f2f4f3', -9, -17, 13, 4, 3, 5, 9, 16, 4, 18, -1, 7, -9, 13); },
};
function drawBody(t, n) {
  g.lineCap = g.lineJoin = 'round';
  if (DEFS[t] && !S.isLine({ t }) && t !== 'remove') { g.fillStyle = COL[t]; rr(-22.5, -22.5, 45, 45, 4); g.fill(); g.fillStyle = '#1a2023c8'; rr(-19.5, -19.5, 39, 39, 3); g.fill(); }
  PICTURE[t](n);
}
function drawMachine(t, x, y, m) {
  const px = x * Z, py = y * Z, s = 2 * Z, k = Z / 24;
  g.save(); g.translate(px + Z, py + Z); g.scale(k, k); drawBody(t, m ? m.busy / 9000 : 0); g.restore();
  if (m && m.st !== 'ok' && m.st !== 'idle') {
    g.fillStyle = m.st === 'full' ? '#f0b84a' : '#ff5a45'; g.strokeStyle = '#15191b'; g.lineWidth = 2;
    g.beginPath(); g.arc(px + s - 5 * k, py + 5 * k, 5 * k, 0, 7); g.fill(); g.stroke();
  }
}
// The same picture as on the map, for the toolbar and the order list.
const icons = {};
function icon(t) {
  if (!icons[t]) {
    const c = document.createElement('canvas'), map = g; c.width = c.height = 96;
    g = c.getContext('2d'); g.translate(48, 48); g.scale(2, 2); drawBody(t, 0); g = map;
    icons[t] = `<img class="ic" alt="" draggable="false" src="${c.toDataURL()}">`;
  }
  return icons[t];
}
// A belt tile is a pad plus one half segment per link: edge to centre for a source, centre to edge for a destination.
function drawPad(c) {
  g.fillStyle = '#2f383b'; g.fillRect((c % W) * Z + 1, (c / W | 0) * Z + 1, Z - 2, Z - 2);
  g.fillStyle = '#56666b'; g.fillRect(cx(c) - Z * .28, cy(c) - Z * .28, Z * .56, Z * .56);
}
function drawHalf(c, o, col) {
  const d = S.side(c, o);
  g.strokeStyle = col || '#56666b'; g.lineWidth = Z * .56; g.beginPath(); g.moveTo(cx(c), cy(c)); g.lineTo(cx(c) + DX[d] * Z * .5, cy(c) + DY[d] * Z * .5); g.stroke();
}
function chevron(x, y, d, col) {
  const q = Z * .15, dx = DX[d], dy = DY[d]; x += dx * q / 2; y += dy * q / 2;
  g.strokeStyle = col || '#c3cfd0'; g.lineWidth = Math.max(1.2, Z * .08); g.beginPath();
  g.moveTo(x - dx * q - dy * q, y - dy * q - dx * q); g.lineTo(x, y); g.lineTo(x - dx * q + dy * q, y - dy * q + dx * q); g.stroke();
}
// Where goods pass between a machine and a belt, the hub or another machine.
function drawPort(a, b) {
  const d = S.side(a, b), dx = DX[d], dy = DY[d], x = cx(a) + dx * Z * .5, y = cy(a) + dy * Z * .5, q = Z * .24;
  g.fillStyle = '#f0b84a'; g.strokeStyle = '#15191b'; g.lineWidth = 1.5; g.beginPath();
  g.moveTo(x + dx * q, y + dy * q); g.lineTo(x - dx * q - dy * q * 1.2, y - dy * q - dx * q * 1.2); g.lineTo(x - dx * q + dy * q * 1.2, y - dy * q + dx * q * 1.2); g.closePath(); g.fill(); g.stroke();
}
// Drawn after belts and machines, or whatever is being crossed would paint over it.
function drawBridge(a, b) {
  if (!S.isJump(a, b)) return;
  g.strokeStyle = '#f0b84aaa'; g.lineWidth = Z * .2; g.setLineDash([Z * .25, Z * .2]);
  g.beginPath(); g.moveTo(cx(a), cy(a)); g.lineTo(cx(b), cy(b)); g.stroke(); g.setLineDash([]);
  chevron((cx(a) + cx(b)) / 2, (cy(a) + cy(b)) / 2, S.side(a, b), '#fff');
}
// pads: belt cells to draw, pipes: links, isBelt: which ends of a link are belts
function drawBelts(pads, pipes, isBelt, col) {
  pads.forEach(drawPad);
  for (const [a, b] of pipes) { if (isBelt(a)) drawHalf(a, b, col); if (isBelt(b)) drawHalf(b, a, col); }
  for (const [a, b] of pipes) {
    const d = S.side(a, b), dx = DX[d] * Z * .27, dy = DY[d] * Z * .27;
    if (isBelt(a)) chevron(cx(a) + dx, cy(a) + dy, d);
    if (isBelt(b)) chevron(cx(b) - dx, cy(b) - dy, d);
  }
}
const drawPorts = (pipes, isBelt) => { for (const [a, b] of pipes) if (S.isJump(a, b)) drawBridge(a, b); else if (!isBelt(a) || !isBelt(b)) drawPort(a, b); };
// Links of an order; anything at its two ends that is not a machine or the hub is a belt.
function drawBeltOrder(it, w, col) {
  const pipes = S.pipesOf(it), isBelt = c => it.path.includes(c) || w.topo.occ[c] === S.OBELT;
  drawBelts(it.path.filter(c => w.topo.occ[c] === S.EMPTY), pipes, isBelt, col); drawPorts(pipes, isBelt);
}
function outline(c, w, col) {
  const o = w.topo.occ[c], m = o >= S.OM && w.machines[o - S.OM], [x, y, s] = m ? [m.x, m.y, 2] : o === S.OHUB ? [S.HUB.x, S.HUB.y, S.HUB.s] : [c % W, c / W | 0, 1];
  g.strokeStyle = col; g.lineWidth = 2.5; g.strokeRect(x * Z, y * Z, s * Z, s * Z);
}
// Box around everything an order places or, for a demolish order, clears.
function outlineOrder(it, col, fill) {
  const box = (x, y, w, h) => { if (fill) { g.fillStyle = fill; g.fillRect(x * Z, y * Z, w * Z, h * Z); } g.strokeRect(x * Z, y * Z, w * Z, h * Z); };
  g.strokeStyle = col; g.lineWidth = fill ? 3 : 2;
  if (S.isLine(it)) {
    for (const c of it.path) box(c % W, c / W | 0, 1, 1);
    if (!it.path.length) for (const [a, b] of S.pipesOf(it)) box(Math.min(a % W, b % W), Math.min(a / W | 0, b / W | 0), Math.abs(a % W - b % W) + 1, Math.abs((a / W | 0) - (b / W | 0)) + 1);
  } else if (it.t === 'remove') box(it.x, it.y, it.x1 - it.x + 1, it.y1 - it.y + 1);
  else box(it.x, it.y, 2, 2);
}
function drawOrder(it, ok) {
  if (S.isLine(it)) drawBeltOrder(it, layout, ok ? '#8a7440' : '#8a4038');
  else if (it.t === 'remove') { g.fillStyle = '#ef7d6b44'; g.strokeStyle = COL.remove; g.lineWidth = 2; g.fillRect(it.x * Z, it.y * Z, (it.x1 - it.x + 1) * Z, (it.y1 - it.y + 1) * Z); g.strokeRect(it.x * Z, it.y * Z, (it.x1 - it.x + 1) * Z, (it.y1 - it.y + 1) * Z); }
  else drawMachine(it.t, it.x, it.y);
}
let goalShown = '';
function draw() {
  const w = stateAt(head), occ = w.topo.occ;
  g.setTransform(dpr, 0, 0, dpr, -vx * dpr, -vy * dpr);
  g.fillStyle = '#23292b'; g.fillRect(0, 0, W * Z, H * Z);
  for (let c = 0; c < W * H; c++) {
    const x = c % W, y = c / W | 0;
    if ((x + y) & 1) { g.fillStyle = '#262d2f'; g.fillRect(x * Z, y * Z, Z, Z); }
    if (!level.ground[c]) continue;
    const [soil, rock] = GROUND[level.ground[c]]; g.fillStyle = soil; g.fillRect(x * Z, y * Z, Z, Z);
    g.fillStyle = rock;
    for (let i = 0; i < 3; i++) { const h = (c * 37 + i * 53) % 97; g.beginPath(); g.arc((x + .2 + (h % 10) * .065) * Z, (y + .2 + (h / 10 | 0) * .065) * Z, Z * .08, 0, 7); g.fill(); }
  }
  // queued but not built yet
  g.globalAlpha = .28;
  const cells = [...w.belt.keys()], isBelt = c => w.belt[c], ghostBelt = c => ghosts.belt[c];
  const built = new Set(w.topo.pipes.map(p => p.join())), later = ghosts.topo.pipes.filter(p => !built.has(p.join()));
  drawBelts(cells.filter(c => ghosts.belt[c] && !occ[c]), later.filter(p => !p.some(isBelt)), ghostBelt);
  for (const m of ghosts.machines) if (!occ[m.y * W + m.x]) drawMachine(m.t, m.x, m.y);
  g.globalAlpha = 1;
  // hub
  const hb = S.HUB; g.fillStyle = '#4f8f6b'; rr(hb.x * Z + 1, hb.y * Z + 1, hb.s * Z - 2, hb.s * Z - 2, 6); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `600 ${Z * .75}px system-ui`; g.fillText('HUB', (hb.x + 1.5) * Z, (hb.y + 1.5) * Z);
  // belts and items
  drawBelts(cells.filter(isBelt), w.topo.pipes, isBelt);
  g.globalAlpha = .4; drawBelts([], later.filter(p => p.some(isBelt)), ghostBelt); g.globalAlpha = 1;
  for (const c of cells) if (w.belt[c] && !w.topo.flow[c].length && !w.topo.taps[c].length) { // open end
    g.fillStyle = '#23292b'; g.strokeStyle = '#ef7d6b'; g.lineWidth = Math.max(1.5, Z * .08); g.beginPath(); g.arc(cx(c), cy(c), Z * .15, 0, 7); g.fill(); g.stroke();
  }
  const f = Math.min(1, (((w.tick - 1) & 1) + (head - Math.floor(head)) + (w.tick ? 0 : 1)) / 2);
  const item = (t, x, y) => { g.fillStyle = ITEM[t]; g.strokeStyle = t === S.COAL ? '#8b9699' : '#0007'; g.lineWidth = 1; g.beginPath(); if (FLAT.includes(t)) g.rect(x - Z * .19, y - Z * .13, Z * .38, Z * .26); else g.arc(x, y, Z * .17, 0, 7); g.fill(); g.stroke(); };
  for (let c = 0; c < W * H; c++) {
    if (!w.belt[c]) continue;
    const F = w.topo.flow[c], to = F.length ? F[w.rr[c] % F.length] : w.topo.taps[c].length ? w.out[c].find(n => occ[n] >= S.OM) : -1;
    const mid = (a, b) => b < 0 ? [cx(a), cy(a)] : [(cx(a) + cx(b)) / 2, (cy(a) + cy(b)) / 2];
    if (w.s1[c]) { const [x, y] = mid(c, F.length > 1 || to < 0 ? -1 : to), k = w.mv[c] & 2 ? f : 1; item(w.s1[c], cx(c) + (x - cx(c)) * k, cy(c) + (y - cy(c)) * k); }
    if (w.s0[c]) { let x = cx(c), y = cy(c); if (w.mv[c] & 1 && w.from[c] >= 0) { const [a, b] = mid(w.from[c], c); x = a + (x - a) * f; y = b + (y - b) * f; } item(w.s0[c], x, y); }
  }
  for (const m of w.machines) drawMachine(m.t, m.x, m.y, m);
  g.globalAlpha = .4; drawPorts(later, ghostBelt); g.globalAlpha = 1;
  drawPorts(w.topo.pipes, isBelt); for (const [a, b] of w.topo.touch) drawPort(a, b);
  // selection, and the row under the pointer in the order list
  if (sel >= 0 && queue[sel] && queue[sel].t !== 'remove') outlineOrder(queue[sel], '#f0b84a');
  if (hot >= 0 && queue[hot]) outlineOrder(queue[hot], '#fff', '#ffffff40');
  // placement preview
  const p = preview();
  if (p) {
    const machine = !S.isLine(p.it) && p.it.t !== 'remove';
    g.globalAlpha = finger && machine ? .5 : .75; drawOrder(p.it, p.ok); g.globalAlpha = 1;
    if (finger && machine) outlineOrder(p.it, p.ok ? '#7ccf8a' : '#ef7d6b');
    if (!p.ok && machine) { g.fillStyle = '#ff5a4577'; g.fillRect(p.it.x * Z, p.it.y * Z, 2 * Z, 2 * Z); }
  }
  if ((tool === 'belt' || tool === 'bridge') && hover) { // what the belt will connect
    if (drag) outline(drag.c, layout, '#7ccf8a');
    const at = tool === 'bridge' && p ? p.it.path[1] : hover.c;
    if (!drag || at !== drag.c) outline(at, layout, drag ? (p && p.ok ? '#f0b84a' : '#ef7d6b') : '#7ccf8a');
  }
  if (finger && hover && Z < 30 && (tool !== 'select' || drag)) loupe();
  $('del').style.display = touch && tool === 'select' && queue[sel] ? '' : 'none';
  if (queue[sel]) $('del').textContent = `Delete order ${sel + 1}: ${DEFS[queue[sel].t].name}`;
  tooltip(w, p); syncList(w.tick);
  $('stock').textContent = w.stock.toLocaleString();
  const goal = level.goals.map(([it, n]) => { const h = S.have(w, it); return `<span class="${h >= n ? 'good' : ''}">${h.toLocaleString()} / ${n.toLocaleString()} ${S.ITEMS[it].name}</span>`; }).join(', ');
  if (goal !== goalShown) $('goal').innerHTML = goalShown = goal;
  const i = Math.floor(w.tick / 10), a = res.curve[Math.max(0, i - 10)] || 0;
  $('rate').textContent = ((w.delivered - a) / Math.max(1, Math.min(10, w.tick / 10))).toFixed(1) + '/s';
  $('power').textContent = w.demand + ' / ' + w.supply; $('power').className = w.demand > w.supply ? 'bad' : '';
  $('clock').textContent = fmt(w.tick); $('play').textContent = playing ? 'Pause' : 'Play';
}
// What is under the finger, above it or beside it near the top. Shows some 7 tiles across, so there is ground to see around a building.
const lens = document.createElement('canvas'); // a copy, as the loupe can overlap what it shows
function loupe() {
  const R = Math.min(70, ch / 2 - 3), k = clamp(20 / Z, 1, 2.5), s = R / k, off = R + 46;
  const x = hover.px - vx, y = hover.py - vy, up = y - off >= R;
  const lx = clamp(up ? x : x + (x < cw / 2 ? off : -off), R + 2, cw - R - 2), ly = up ? y - off : clamp(y, R + 2, ch - R - 2);
  lens.width = lens.height = Math.ceil(2 * s * dpr); // also clears it
  lens.getContext('2d').drawImage(cv, Math.round((s - x) * dpr), Math.round((s - y) * dpr));
  g.save(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.beginPath(); g.arc(lx, ly, R, 0, 7); g.save(); g.clip(); g.fillStyle = '#15191b'; g.fillRect(lx - R, ly - R, 2 * R, 2 * R);
  g.drawImage(lens, lx - R, ly - R, 2 * R, 2 * R); g.restore();
  g.strokeStyle = '#e4e8e6'; g.lineWidth = 2; g.stroke(); g.restore();
}
// Later orders' cells: routing steers around them.
function avoidMask() { return ghosts.topo.occ.map((o, c) => o !== S.EMPTY && layout.topo.occ[c] === S.EMPTY ? 1 : 0); }
let routeKey = '', routeVal = null;
function preview() {
  if (!hover) return null;
  if (drag && drag.kind === 'move') { const it = { ...queue[drag.i], x: hover.x - drag.dx, y: hover.y - drag.dy }; return { it, ok: true }; }
  if (tool === 'select') return null;
  if (tool === 'belt') {
    if (!drag) return null;
    const key = drag.c + ',' + hover.c + ',' + token + ',' + cursor;
    if (key !== routeKey) { routeKey = key; routeVal = S.route(layout, drag.c, hover.c, avoidMask()); }
    return routeVal && { it: routeVal, ...S.check(layout, routeVal) };
  }
  if (tool === 'bridge') { // snaps to the nearest straight line and the longest span
    if (!drag || hover.c === drag.c) return null;
    const dx = hover.x - drag.x, dy = hover.y - drag.y, cap = v => Math.max(-S.MAX_BRIDGE, Math.min(S.MAX_BRIDGE, v));
    const end = Math.abs(dx) >= Math.abs(dy) ? drag.c + cap(dx) : drag.c + cap(dy) * W;
    const it = { t: 'bridge', from: -1, path: [drag.c, end], end: -1 };
    return { it, ...S.check(layout, it) };
  }
  if (tool === 'remove') {
    const a = drag || hover, it = { t: 'remove', x: Math.min(a.x, hover.x), y: Math.min(a.y, hover.y), x1: Math.max(a.x, hover.x), y1: Math.max(a.y, hover.y) };
    return { it, ...S.check(layout, it) };
  }
  // a mouse points at the top left tile, a finger at the middle
  const x = finger ? Math.round(hover.px / Z) - 1 : hover.x, y = finger ? Math.round(hover.py / Z) - 1 : hover.y;
  const it = { t: tool, x: clamp(x, 0, W - 2), y: clamp(y, 0, H - 2) };
  return { it, ...S.check(layout, it) };
}
const nameAt = (w, c) => { const o = w.topo.occ[c]; return o === S.EMPTY ? 'open ground' : o === S.OBELT ? 'belt' : o === S.OHUB ? 'hub' : DEFS[w.machines[o - S.OM].t].name.toLowerCase(); };
function noRoute(a, b) {
  const o = layout.topo.occ;
  if (a === b || (o[a] >= S.OM && o[a] === o[b])) return 'Drag from a source to a destination.';
  if (o[a] === S.OHUB) return 'Nothing comes out of the hub. Drag towards it.';
  return 'No clear route, or the two are already connected. To cross something, use a bridge.';
}
// Everything a belt is fed by and leads to, following its links both ways.
function beltEnds(w, c) {
  const walk = (i, j) => {
    const seen = new Set([c]), ends = new Map();
    for (const x of seen) for (const p of w.topo.pipes) if (p[i] === x) { if (w.belt[p[j]]) seen.add(p[j]); else ends.set(w.topo.occ[p[j]], nameAt(w, p[j])); }
    const n = {}; for (const v of ends.values()) n[v] = (n[v] || 0) + 1;
    return Object.keys(n).map(k => k + (n[k] > 1 ? ' ×' + n[k] : '')).join(', ');
  };
  return `<b>Belt</b><br>From: ${walk(1, 0) || 'nothing yet'}<br>To: ${walk(0, 1) || 'nothing yet, drag from it to connect'}`;
}
const STATUS = { ok: 'Working', idle: 'Just built', full: 'Output blocked: no free belt space', noout: 'Output not connected: drag a belt from it to a destination', power: 'Slowed: not enough power' };
function waitsFor(m) {
  const d = DEFS[m.t]; if (m.st === 'b') return d.c ? `${d.nb} ${S.ITEMS[d.b[0]].name} or ${d.nc} ${S.ITEMS[d.c[0]].name}` : d.b.map(i => S.ITEMS[i].name).join(' or ');
  return d.a.includes(S.ORE) && d.a.includes(S.COPPER) ? 'ore' : d.a.map(i => S.ITEMS[i].name).join(' or ');
}
// While a finger is down its hand would cover the tooltip, so the text goes to the line above the map.
let fingerText = '';
function fingerInfo(s) {
  if (!s || s === fingerText || tool === 'select') return;
  fingerText = s; $('info').className = ''; $('info').innerHTML = s.replace(/<br>/g, '. ');
}
function tooltip(w, p) {
  const el = $('tip'); if (!hover) { el.style.display = 'none'; if (finger && !finger.wait && !(drag && drag.kind === 'pan')) fingerInfo('Let go here to cancel.'); return; }
  const o = w.topo.occ[hover.c]; let s = '';
  if (p && !(drag && drag.kind === 'move')) {
    if (S.isLine(p.it) ? drag : p.it.t === 'remove' ? p.ok : finger || o === S.EMPTY || p.upgrade) {
      s = p.ok ? (p.cost < 0 ? `Refund ${-p.cost}` : `${p.cost} plate${p.cost === 1 ? '' : 's'}${p.split ? `, ${p.split} of it for splitting the belt` : ''}`) : p.why;
      if (DEFS[p.it.t].group === 'mine' && p.ok) { const u = S.oreUnder(level, p.it.x, p.it.y); s += `<br>${u.tiles} of 4 tiles on ${S.ITEMS[u.item].name}`; }
    }
  }
  if (tool === 'belt' && drag && hover.c !== drag.c) s = p ? `${nameAt(layout, drag.c)} → ${nameAt(layout, hover.c)}<br>${s}` : noRoute(drag.c, hover.c);
  if (!s && !drag && o === S.OBELT) s = beltEnds(w, hover.c);
  else if (!s && !drag && o >= S.OM) {
    const m = w.machines[o - S.OM];
    s = `<b>${DEFS[m.t].name}</b><br>${STATUS[m.st] || 'Waiting for ' + waitsFor(m)}`;
    if (m.t !== 'solar' && w.tick > m.born) s += `<br>${busyText(w, m)}`;
    if (m.t === 'miner' || m.t === 'drill') s += `<br>${m.tiles} of 4 tiles on ${S.ITEMS[m.item].name}`;
  } else if (!s && !drag && o === S.OHUB) s = `<b>Hub</b><br>Takes plates as money${level.goals.some(([i]) => i !== S.PLATE) ? ', plus what the goal asks for' : ''}. ${w.wasted} other items wasted so far.`;
  if (finger) { el.style.display = 'none'; fingerInfo(s); return; }
  el.style.display = s ? 'block' : 'none'; if (!s) return;
  if (el._s !== s) { el.innerHTML = s; el._s = s; }
  const r = cv.getBoundingClientRect(), q = $('wrap').getBoundingClientRect();
  const ox = r.left - q.left - vx, oy = r.top - q.top - vy, tw = el.offsetWidth, th = el.offsetHeight;
  let x = ox + hover.px + 18, y = oy + hover.py + 16;
  if (p && !S.isLine(p.it) && p.it.t !== 'remove') { // beside the machine being placed, never over it
    x = ox + (p.it.x + 2) * Z + 8; y = Math.max(0, Math.min(q.height - th, oy + p.it.y * Z));
    if (x + tw > q.width) x = ox + p.it.x * Z - 8 - tw;
  } else { if (x + tw > q.width) x -= tw + 34; if (y + th > q.height) y -= th + 28; }
  x = clamp(x, 0, Math.max(0, q.width - tw)); y = Math.max(0, y);
  el.style.left = x + 'px'; el.style.top = y + 'px';
}
function pos(e) {
  const r = cv.getBoundingClientRect(), px = e.clientX - r.left + vx, py = e.clientY - r.top + vy; // on the map, not the screen
  const x = Math.max(0, Math.min(W - 1, Math.floor(px / Z))), y = Math.max(0, Math.min(H - 1, Math.floor(py / Z)));
  return { x, y, px, py, c: y * W + x };
}
function orderAt(c) { // prefer what is visible now, then ghosts
  // near the edge of a belt tile, the order that made the link on that side
  const x = hover.px / Z - c % W - .5, y = hover.py / Z - (c / W | 0) - .5;
  if (Math.max(Math.abs(x), Math.abs(y)) > .25 && ghosts.belt[c]) {
    const d = Math.abs(x) > Math.abs(y) ? (x > 0 ? 0 : 2) : y > 0 ? 1 : 3;
    for (let i = queue.length - 1; i >= 0; i--) if (S.isLine(queue[i]) && S.pipesOf(queue[i]).some(([a, b]) => (a === c && S.side(a, b) === d) || (b === c && S.side(b, a) === d))) return i;
  }
  for (const w of [stateAt(head), ghosts]) {
    const o = w.topo.occ[c];
    if (o === S.OBELT) return w.src[c]; if (o >= S.OM) return w.machines[o - S.OM].qi;
  }
  return -1;
}
// Touch: one finger acts when it lets go, so there is a preview first. Two fingers zoom and pan, and never build.
// A finger that sets off at once pans instead. It has to rest first to build, except to drag from something with a
// belt, bridge or demolish.
const REST = 250, SWIPE = 10; // ms, pixels
const fingers = new Map(); let pinch = null; // pinch: finger distance and zoom at the start, and the map point held
const onMap = (x, y) => { const r = cv.getBoundingClientRect(); return [(x - r.left + vx) / Z, (y - r.top + vy) / Z]; };
const between = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }; };
const offMap = e => { const r = cv.getBoundingClientRect(), m = 16; return e.clientX < r.left - m || e.clientX > r.left + r.width + m || e.clientY < r.top - m || e.clientY > r.top + r.height + m; };
// The nearest tile within tol pixels that passes, or the one touched: a fingertip is larger than a tile.
function near(p, tol, ok) {
  let at = p.c, least = ok(p.c) ? -1 : tol;
  for (let c = 0; c < W * H; c++) {
    const x = c % W * Z, y = (c / W | 0) * Z, d = Math.hypot(p.px - clamp(p.px, x, x + Z), p.py - clamp(p.py, y, y + Z));
    if (d < least && ok(c)) { least = d; at = c; }
  }
  return at === p.c ? p : { x: at % W, y: at / W | 0, px: cx(at), py: cy(at), c: at };
}
// Both return whether the shared code below should go on with this touch.
function touchDown(e) {
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY }); cv.setPointerCapture(e.pointerId);
  if (fingers.size > 1) {
    if (fingers.size === 2) { const m = between(), [mx, my] = onMap(m.x, m.y); pinch = { d: m.d, zoom, mx, my }; }
    finger = drag = hover = null; info(); return false;
  }
  finger = { x: e.clientX, y: e.clientY, moved: false }; msg = '';
  if (tool === 'select') {
    const seen = [stateAt(head).topo.occ, ghosts.topo.occ];
    hover = near(hover, 16, c => seen.some(o => o[c] !== S.EMPTY));
    if (seen.every(o => o[hover.c] === S.EMPTY)) { const [mx, my] = onMap(e.clientX, e.clientY); drag = { kind: 'pan', mx, my }; hover = null; return false; }
  } else if (tool === 'belt') hover = near(hover, 8, c => layout.topo.occ[c] !== S.EMPTY);
  if (tool !== 'select' && (!dragged() || layout.topo.occ[hover.c] < S.OBELT)) {
    const f = finger; f.wait = hover; hover = null;
    setTimeout(() => { if (finger === f && f.wait) rested(); }, REST);
    return false;
  }
  return true;
}
const dragged = () => tool === 'belt' || tool === 'bridge' || tool === 'remove';
function rested() { hover = finger.wait; finger.wait = null; if (dragged()) drag = { ...hover }; wake(); }
function touchMove(e) {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch) { if (fingers.size > 1) { const m = between(); setView(pinch.zoom * m.d / pinch.d, pinch.mx, pinch.my, m.x, m.y); } return; }
  if (!finger) return;
  if (finger.wait) {
    if (Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < SWIPE) return;
    const [mx, my] = onMap(finger.x, finger.y); drag = { kind: 'pan', mx, my }; finger.wait = null;
  }
  if (!finger.moved && drag && Math.hypot(e.clientX - finger.x, e.clientY - finger.y) < 8) return; // a tap is never quite still
  finger.moved = true;
  if (drag && drag.kind === 'pan') setView(zoom, drag.mx, drag.my, e.clientX, e.clientY); else hover = offMap(e) ? null : pos(e);
}
function touchUp(e) {
  fingers.delete(e.pointerId);
  if (pinch) { if (!fingers.size) pinch = null; return false; }
  if (!finger) return false;
  if (finger.wait) rested(); // a quick tap
  const { moved } = finger, d = drag, stop = () => { finger = drag = null; info(); return false; };
  if (d && d.kind === 'pan') { if (!moved) { sel = -1; drawList(); } return stop(); }
  if (offMap(e)) { hover = null; return stop(); }
  if (tool === 'select' && !moved) return stop(); // keep the tooltip up
  if (!d) { hover = pos(e); const p = preview(); hover = null; stop(); if (p) insert(p.it); return false; }
  if (!moved && tool !== 'remove') { hover = null; stop(); flash('Keep your finger down and drag to where it should go.'); return false; }
  finger = null; info(); return true;
}
cv.onpointermove = e => { touch = e.pointerType === 'touch'; if (touch) touchMove(e); else hover = pos(e); };
cv.onpointerleave = () => { if (!drag && !touch) hover = null; };
cv.oncontextmenu = e => e.preventDefault();
cv.onpointerdown = e => {
  touch = e.pointerType === 'touch'; hover = pos(e);
  if (touch && !touchDown(e)) return;
  if (e.button === 2) { drag = null; const i = orderAt(hover.c); if (i >= 0) removeOrder(i); return; }
  if (e.button) return;
  cv.setPointerCapture(e.pointerId);
  if (tool === 'select') {
    const i = orderAt(hover.c); if (i < 0) { sel = -1; drawList(); return; }
    sel = i; drawList(); const row = $('list').querySelectorAll('.row')[i]; if (row) row.scrollIntoView({ block: 'nearest' });
    if (queue[i].x != null && queue[i].t !== 'remove') drag = { kind: 'move', i, dx: hover.x - queue[i].x, dy: hover.y - queue[i].y, c: hover.c };
  } else if (dragged()) drag = { ...hover };
  else { const p = preview(); if (p) insert(p.it); }
};
cv.onpointerup = e => {
  if (e.pointerType === 'touch' && !touchUp(e)) return;
  if (!drag) return;
  hover = pos(e); const p = preview(), d = drag, at = hover.c; drag = null; if (touch) hover = null;
  if (d.kind === 'move') {
    if (at === d.c) return;
    const q = queue.slice(); q[d.i] = p.it;
    const c = S.check(S.layoutAt(q, d.i, level), p.it); if (!c.ok) return flash(c.why);
    edit(() => { queue[d.i] = p.it; }); return;
  }
  if (p) insert(p.it); else if (tool === 'belt') flash(noRoute(d.c, at)); else if (tool === 'bridge') flash('Drag from where the bridge starts to where it lands.');
};
cv.onpointercancel = e => {
  drag = null; if (e.pointerType !== 'touch') return;
  fingers.delete(e.pointerId); finger = hover = null; if (!fingers.size) pinch = null; info();
};

// ---------- timeline ----------
const tl = $('tl');
const span = () => Math.max(res.end, bestRes ? bestRes.end : 0, 600);
function drawTimeline() {
  const c = tl.getContext('2d'), w = tl.clientWidth, h = tl.clientHeight, sp = span(), base = h - 16;
  c.clearRect(0, 0, w, h);
  const top = Math.max(res.goalCurve[res.goalCurve.length - 1], bestRes ? bestRes.goalCurve[bestRes.goalCurve.length - 1] : 0, 1);
  const line = cur => { c.beginPath(); cur.forEach((v, i) => c.lineTo(Math.min(i * 10, sp) / sp * w, base - v / top * (base - 12))); };
  line(res.goalCurve); c.strokeStyle = '#f0b84a'; c.lineWidth = 2; c.stroke();
  c.lineTo(res.end / sp * w, base); c.lineTo(0, base); c.fillStyle = '#f0b84a22'; c.fill();
  if (bestRes && bestRes !== res) { line(bestRes.goalCurve); c.setLineDash([4, 4]); c.strokeStyle = '#95a19f'; c.lineWidth = 1.5; c.stroke(); c.setLineDash([]); }
  res.log.forEach((l, i) => { if (l.tick == null) return; c.fillStyle = COL[queue[i].t]; c.fillRect(l.tick / sp * w - 1, base + 1, 3, i === sel ? 9 : 6); });
  c.fillStyle = '#95a19f'; c.font = '11px system-ui'; c.textAlign = 'left'; c.fillText('Delivered towards the goal' + (bestRes && bestRes !== res ? ' (dashed: your best)' : ''), 4, 10);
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
// Playing on from the end replays from the selected order, or else the last one built. Drag the timeline for the rest.
function replayFrom() {
  const built = i => res.log[i] && res.log[i].tick != null; let i = sel;
  if (!built(i)) for (i = queue.length - 1; i >= 0 && !built(i);) i--;
  return i >= 0 && res.log[i].tick + 1 < res.end ? res.log[i].tick + 1 : 0;
}
const togglePlay = () => { playing = !playing; if (playing && head >= res.end) head = replayFrom(); };
$('play').onclick = togglePlay;
$('orders').onclick = () => showOrders(!$('orders').className);
$('help').onclick = () => $('side').classList.toggle('help');
$('del').onclick = () => { if (queue[sel]) removeOrder(sel); hover = null; };
$('undo2').onclick = () => $('undo').onclick();
$('speed').onclick = () => { speed = { 1: 4, 4: 16, 16: 64, 64: 1 }[speed]; $('speed').textContent = speed + 'x'; };
$('undo').onclick = () => swap(undo, redo); $('redo').onclick = () => swap(redo, undo);
const load = q => edit(() => { queue = copy(q); cursor = queue.length; sel = -1; });
$('loadbest').onclick = () => best ? load(best.queue) : flash('Finish a run first.');
$('next').onclick = () => { save(); openLevel(S.LEVELS[S.LEVELS.indexOf(level) + 1]); };
$('newgame').onclick = () => openQuick(Q.randomSeed());
$('quick').onsubmit = e => {
  e.preventDefault(); const n = Q.parseSeed($('seed').value);
  if (!n) return flash('A game number is between 1 and 999999.');
  $('seed').blur(); if (n !== level.seed) openQuick(n); else $('seed').value = n;
};
$('clear').onclick = () => { load([]); head = 0; };
// Pivot: keep what stands at the playhead, drop the rest, carry on from there.
$('cut').onclick = () => {
  const k = stateAt(head).qi; if (k >= queue.length) return;
  playing = false; edit(() => { queue.length = k; cursor = k; sel = -1; });
};
$('example').onclick = () => { load(EXAMPLE); head = 0; playing = true; };
window.onkeydown = e => {
  if (e.target === $('seed')) return; // typing a game number
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? swap(redo, undo) : swap(undo, redo); return; }
  if (mod || e.altKey) return;
  if (e.key === ' ') { e.preventDefault(); if (!e.repeat) { if (document.activeElement) document.activeElement.blur(); togglePlay(); } }
  else if (e.key === 'Escape') setTool('select');
  else { const t = tools().find(t => KEYS[t] === e.key.toLowerCase()); if (t) setTool(t); }
};
window.onresize = resize;
if (window.ResizeObserver) { const o = new ResizeObserver(resize); o.observe($('wrap')); o.observe(tl); } // panels can grow without the window changing

const EXAMPLE = [{"t":"miner","x":8,"y":6},{"t":"belt","from":261,"path":[262,298,334],"end":-1},{"t":"belt","from":-1,"path":[334,335,336,337,338,339,340],"end":341},{"t":"miner","x":11,"y":14},{"t":"belt","from":515,"path":[479,443,407,371],"end":335},{"t":"furnace","x":12,"y":7},{"t":"belt","from":-1,"path":[336],"end":300},{"t":"belt","from":301,"path":[],"end":337},{"t":"miner","x":8,"y":4},{"t":"belt","from":189,"path":[190,226],"end":262},{"t":"belt","from":-1,"path":[641,605,569,533,497,461,425,389],"end":-1},{"t":"belt","from":-1,"path":[389,388,387,386,385,384,383,382,381,380],"end":379},{"t":"belt","from":-1,"path":[206,242,278,314,350],"end":386},{"t":"miner","x":27,"y":14},{"t":"belt","from":532,"path":[],"end":533},{"t":"miner","x":27,"y":4},{"t":"belt","from":207,"path":[],"end":206},{"t":"furnace","x":24,"y":8},{"t":"belt","from":-1,"path":[385],"end":349},{"t":"belt","from":348,"path":[],"end":384},{"t":"miner","x":27,"y":16},{"t":"belt","from":604,"path":[],"end":605},{"t":"miner","x":30,"y":14},{"t":"belt","from":534,"path":[],"end":533},{"t":"furnace","x":24,"y":11},{"t":"belt","from":-1,"path":[385],"end":421},{"t":"belt","from":420,"path":[],"end":384},{"t":"miner","x":30,"y":16},{"t":"belt","from":606,"path":[],"end":605},{"t":"furnace","x":22,"y":8},{"t":"belt","from":-1,"path":[383],"end":347},{"t":"belt","from":346,"path":[],"end":382},{"t":"furnace","x":22,"y":11},{"t":"belt","from":-1,"path":[383],"end":419},{"t":"belt","from":418,"path":[],"end":382}];

let first = level;
try {
  const d = JSON.parse(localStorage.getItem(KEY)), old = JSON.parse(localStorage.getItem(OLD_KEY));
  if (d) { saved = d.levels || {}; const n = /^quick-/.test(d.level) && Q.parseSeed(d.level); first = n ? Q.quickGame(n) : S.LEVELS.find(l => l.id === d.level) || first; }
  else if (old) saved.iron = old; // from before there were levels
} catch (e) { /* start fresh */ }
openLevel(first);
