'use strict';
const S = window.Sim, { W, H, TPS, DEFS } = S;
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
let res, world, layout, ghosts;     // run result, state at playhead, layout at cursor, final layout
let head = 0, playing = false, speed = 4, tool = 'miner';
let best = null, bestRes = null, delta = null, values = [], token = 0;
let undo = [], redo = [], hover = null, drag = null, sel = -1;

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
  head = Math.min(head, res.end); world = null;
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
}
function openLevel(l) {
  level = l; const d = saved[l.id] || {};
  queue = copy(d.queue || []); best = d.best || null; bestRes = null;
  // Replay the best plan: the rules may have changed since it was saved.
  if (best) { bestRes = S.run(best.queue, { level, record: true }); if (bestRes.finish) best.finish = bestRes.finish; else best = bestRes = null; }
  undo = []; redo = []; cursor = queue.length; sel = -1; head = 0; playing = false; drag = null; tool = 'miner'; routeKey = '';
  $('example').style.display = level === S.LEVELS[0] ? '' : 'none';
  $('hint').textContent = level.hint;
  drawTools(); refresh(false); resize(); // the toolbar may take more or fewer lines
}
let msg = '', msgT = 0;
function flash(s) { msg = s; msgT = performance.now(); info(); setTimeout(info, 3100); }

// ---------- panels ----------
function info() {
  const el = $('info');
  if (msg && performance.now() - msgT < 3000) { el.textContent = msg; el.className = 'bad'; return; }
  el.className = '';
  el.textContent = tool === 'select' ? 'Click a building to find its order. Drag a machine to move it. Right-click with any tool deletes an order.'
    : `${DEFS[tool].cost ? DEFS[tool].cost + (tool === 'belt' ? ' plate' : ' plates') + (tool === 'bridge' ? ' per tile of length. ' : tool === 'belt' ? ` from one tile to the next, +${S.SPLIT_COST} to split an existing belt. ` : '. ') : ''}${DEFS[tool].desc}`;
}
function drawTools() {
  $('tools').innerHTML = '';
  tools().forEach(t => {
    const b = document.createElement('button');
    b.innerHTML = (t === 'select' ? 'Select' : DEFS[t].name) + (t !== 'select' && DEFS[t].cost ? `<i>${DEFS[t].cost}</i>` : '');
    b.title = 'Key ' + KEYS[t].toUpperCase(); b.className = tool === t ? 'on' : '';
    b.onclick = () => setTool(t); $('tools').append(b);
  });
  info();
}
function setTool(t) { tool = t; drag = null; drawTools(); }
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
  if (follow && rows.length) rows[Math.max(0, n - 1)].scrollIntoView({ block: 'nearest' });
}
let dragRow = -1, hot = -1; // hot: order whose row is under the pointer, highlighted on the map
function drawList() {
  const el = $('list'), top = el.scrollTop; el.innerHTML = ''; rows = []; builtShown = hot = -1;
  const mark = k => {
    if (k !== cursor) return;
    const d = document.createElement('div'); d.className = 'ins'; el.append(d);
    if (k < queue.length || !queue.length) {
      const l = document.createElement('div'); l.className = 'insl';
      l.textContent = queue.length ? 'New orders go here' : 'Place a miner on ore to begin, or load the example.'; el.append(l);
      if (queue.length) { const b = document.createElement('button'); b.textContent = 'Back to end'; b.onclick = () => { cursor = queue.length; layout = S.layoutAt(queue, cursor, level); drawList(); }; l.append(' ', b); }
    }
  };
  mark(0);
  queue.forEach((it, i) => {
    const l = res.log[i], r = document.createElement('div');
    r.className = 'row' + (!l || l.blocked ? ' err' : ''); r.draggable = true; r.tabIndex = 0;
    if (i === sel) r.style.background = '#3a454a';
    const val = l && l.blocked ? '' : valueHtml(values[i]);
    r.innerHTML = `<span class="n">${i + 1}</span><span class="sw" style="background:${COL[it.t]}"></span><span class="name">${DEFS[it.t].name}${l && l.len ? ' ×' + l.len : ''}</span><span class="t">${!l ? 'never' : l.blocked ? 'blocked' : fmt(l.tick)}</span><span class="v">${val}</span><button title="Delete order">×</button>`;
    if (!l) r.title = whyNever(i); else if (l.blocked) r.title = l.blocked;
    r.onclick = () => setCursor(i + 1, i);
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
  const got = best ? S.stars(level, best.finish) : 0, i = S.LEVELS.indexOf(level), next = S.LEVELS[i + 1];
  $('medals').innerHTML = level.medals.map((m, k) => `<span class="${got >= 3 - k ? 'won' : ''}" title="Finish within ${fmt(m.ticks)}">${'★'.repeat(3 - k)} ${fmt(m.ticks).slice(0, -2)}</span>`).join('');
  $('next').style.display = got && next ? '' : 'none';
  if (next) $('next').textContent = 'Next: ' + next.name;
  const beat = best && best.finish < level.par;
  $('par').textContent = beat ? `You beat our best known time, ${fmt(level.par)}` : got === 3 ? `Best known: ${fmt(level.par)}` : '';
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
const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1];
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
  else if (t === 'crusher') { g.moveTo(-10, -9); g.lineTo(-3, 0); g.lineTo(-10, 9); g.moveTo(10, -9); g.lineTo(3, 0); g.lineTo(10, 9); g.stroke(); }
  else if (t === 'wire') { for (const r of [3, 6.5, 10]) { g.moveTo(r, 0); g.arc(0, 0, r, 0, 7); } g.lineWidth = 1.8; g.stroke(); }
  else if (t === 'asm') { g.rect(-6, -6, 12, 12); for (const i of [-3, 3]) { g.moveTo(i, -6); g.lineTo(i, -11); g.moveTo(i, 6); g.lineTo(i, 11); g.moveTo(-6, i); g.lineTo(-11, i); g.moveTo(6, i); g.lineTo(11, i); } g.lineWidth = 2; g.stroke(); }
  else if (t === 'mill') { g.moveTo(-10, 0); g.lineTo(10, 0); g.moveTo(4, -7); g.arc(0, -7, 4, 0, 7); g.moveTo(4, 7); g.arc(0, 7, 4, 0, 7); g.lineWidth = 2; g.stroke(); }
  else if (t === 'blast') { g.moveTo(-5, -10); g.lineTo(5, -10); g.lineTo(9, 9); g.lineTo(-9, 9); g.closePath(); g.moveTo(-4, 4); g.lineTo(4, 4); g.stroke(); }
  g.restore();
  if (m && m.st !== 'ok' && m.st !== 'idle') {
    g.fillStyle = m.st === 'full' ? '#f0b84a' : '#ff5a45'; g.strokeStyle = '#15191b'; g.lineWidth = 2;
    g.beginPath(); g.arc(px + s - 5 * k, py + 5 * k, 5 * k, 0, 7); g.fill(); g.stroke();
  }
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
    g.globalAlpha = .75; drawOrder(p.it, p.ok); g.globalAlpha = 1;
    if (!p.ok && !S.isLine(p.it) && p.it.t !== 'remove') { g.fillStyle = '#ff5a4577'; g.fillRect(p.it.x * Z, p.it.y * Z, 2 * Z, 2 * Z); }
  }
  if ((tool === 'belt' || tool === 'bridge') && hover) { // what the belt will connect
    if (drag) outline(drag.c, layout, '#7ccf8a');
    const at = tool === 'bridge' && p ? p.it.path[1] : hover.c;
    if (!drag || at !== drag.c) outline(at, layout, drag ? (p && p.ok ? '#f0b84a' : '#ef7d6b') : '#7ccf8a');
  }
  tooltip(w, p); syncList(w.tick);
  $('stock').textContent = w.stock.toLocaleString();
  const goal = level.goals.map(([it, n]) => { const h = S.have(w, it); return `<span class="${h >= n ? 'good' : ''}">${h.toLocaleString()} / ${n.toLocaleString()} ${S.ITEMS[it].name}</span>`; }).join(', ');
  if (goal !== goalShown) $('goal').innerHTML = goalShown = goal;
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
  const it = { t: tool, x: Math.max(0, Math.min(W - 2, hover.x)), y: Math.max(0, Math.min(H - 2, hover.y)) };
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
  const d = DEFS[m.t]; if (m.st === 'b') return d.b.map(i => S.ITEMS[i].name).join(' or ');
  return d.a.includes(S.ORE) && d.a.includes(S.COPPER) ? 'ore' : d.a.map(i => S.ITEMS[i].name).join(' or ');
}
function tooltip(w, p) {
  const el = $('tip'); if (!hover) { el.style.display = 'none'; return; }
  const o = w.topo.occ[hover.c]; let s = '';
  if (p && !(drag && drag.kind === 'move')) {
    if (S.isLine(p.it) ? drag : p.it.t === 'remove' ? p.ok : o === S.EMPTY || p.upgrade) {
      s = p.ok ? (p.cost < 0 ? `Refund ${-p.cost}` : `${p.cost} plate${p.cost === 1 ? '' : 's'}${p.split ? `, ${p.split} of it for splitting the belt` : ''}`) : p.why;
      if (DEFS[p.it.t].group === 'mine' && p.ok) { const u = S.oreUnder(level, p.it.x, p.it.y); s += `<br>${u.tiles} of 4 tiles on ${S.ITEMS[u.item].name}`; }
    }
  }
  if (tool === 'belt' && drag && hover.c !== drag.c) s = p ? `${nameAt(layout, drag.c)} → ${nameAt(layout, hover.c)}<br>${s}` : noRoute(drag.c, hover.c);
  if (!s && !drag && o === S.OBELT) s = beltEnds(w, hover.c);
  else if (!s && !drag && o >= S.OM) {
    const m = w.machines[o - S.OM], age = w.tick - m.born;
    s = `<b>${DEFS[m.t].name}</b><br>${STATUS[m.st] || 'Waiting for ' + waitsFor(m)}`;
    if (m.t !== 'solar' && age > 0) s += `<br>Busy ${Math.round(m.busy / 10 / age)}% of the time so far`;
    if (m.t === 'miner' || m.t === 'drill') s += `<br>${m.tiles} of 4 tiles on ${S.ITEMS[m.item].name}`;
  } else if (!s && !drag && o === S.OHUB) s = `<b>Hub</b><br>Takes plates as money${level.goals.some(([i]) => i !== S.PLATE) ? ', plus what the goal asks for' : ''}. ${w.wasted} other items wasted so far.`;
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
  } else if (tool === 'belt' || tool === 'bridge' || tool === 'remove') drag = { ...hover };
  else { const p = preview(); if (p) insert(p.it); }
};
cv.onpointerup = e => {
  if (!drag) return;
  hover = pos(e); const p = preview(), d = drag; drag = null;
  if (d.kind === 'move') {
    if (hover.c === d.c) return;
    const q = queue.slice(); q[d.i] = p.it;
    const c = S.check(S.layoutAt(q, d.i, level), p.it); if (!c.ok) return flash(c.why);
    edit(() => { queue[d.i] = p.it; }); return;
  }
  if (p) insert(p.it); else if (tool === 'belt') flash(noRoute(d.c, hover.c)); else if (tool === 'bridge') flash('Drag from where the bridge starts to where it lands.');
};
cv.onpointercancel = () => { drag = null; };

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
const togglePlay = () => { playing = !playing; if (playing && head >= res.end) head = 0; };
$('play').onclick = togglePlay;
$('speed').onclick = () => { speed = { 1: 4, 4: 16, 16: 64, 64: 1 }[speed]; $('speed').textContent = speed + 'x'; };
$('undo').onclick = () => swap(undo, redo); $('redo').onclick = () => swap(redo, undo);
const load = q => edit(() => { queue = copy(q); cursor = queue.length; sel = -1; });
$('loadbest').onclick = () => best ? load(best.queue) : flash('Finish a run first.');
$('next').onclick = () => { save(); openLevel(S.LEVELS[S.LEVELS.indexOf(level) + 1]); };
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
  else { const t = tools().find(t => KEYS[t] === e.key.toLowerCase()); if (t) setTool(t); }
};
window.onresize = resize;

const EXAMPLE = [{"t":"miner","x":8,"y":6},{"t":"belt","from":261,"path":[262,298,334],"end":-1},{"t":"belt","from":-1,"path":[334,335,336,337,338,339,340],"end":341},{"t":"miner","x":11,"y":14},{"t":"belt","from":515,"path":[479,443,407,371],"end":335},{"t":"furnace","x":12,"y":7},{"t":"belt","from":-1,"path":[336],"end":300},{"t":"belt","from":301,"path":[],"end":337},{"t":"miner","x":8,"y":4},{"t":"belt","from":189,"path":[190,226],"end":262},{"t":"belt","from":-1,"path":[641,605,569,533,497,461,425,389],"end":-1},{"t":"belt","from":-1,"path":[389,388,387,386,385,384,383,382,381,380],"end":379},{"t":"belt","from":-1,"path":[206,242,278,314,350],"end":386},{"t":"miner","x":27,"y":14},{"t":"belt","from":532,"path":[],"end":533},{"t":"miner","x":27,"y":4},{"t":"belt","from":207,"path":[],"end":206},{"t":"furnace","x":24,"y":8},{"t":"belt","from":-1,"path":[385],"end":349},{"t":"belt","from":348,"path":[],"end":384},{"t":"miner","x":27,"y":16},{"t":"belt","from":604,"path":[],"end":605},{"t":"miner","x":30,"y":14},{"t":"belt","from":534,"path":[],"end":533},{"t":"furnace","x":24,"y":11},{"t":"belt","from":-1,"path":[385],"end":421},{"t":"belt","from":420,"path":[],"end":384},{"t":"miner","x":30,"y":16},{"t":"belt","from":606,"path":[],"end":605},{"t":"furnace","x":22,"y":8},{"t":"belt","from":-1,"path":[383],"end":347},{"t":"belt","from":346,"path":[],"end":382},{"t":"furnace","x":22,"y":11},{"t":"belt","from":-1,"path":[383],"end":419},{"t":"belt","from":418,"path":[],"end":382}];

let last = 0;
function frame(t) {
  const dt = Math.min(.1, (t - last) / 1000); last = t;
  if (playing) { head += dt * TPS * speed; if (head >= res.end) { head = res.end; playing = false; } }
  draw(); drawTimeline(); requestAnimationFrame(frame);
}
let first = level;
try {
  const d = JSON.parse(localStorage.getItem(KEY)), old = JSON.parse(localStorage.getItem(OLD_KEY));
  if (d) { saved = d.levels || {}; first = S.LEVELS.find(l => l.id === d.level) || first; }
  else if (old) saved.iron = old; // from before there were levels
} catch (e) { /* start fresh */ }
openLevel(first); requestAnimationFrame(frame);
