'use strict';
/* Shared by every picture: files as moving marks, three questions (follow, break, grow), search, camera, timeline.
   A picture supplies: layout(), draw(now, dt), pick(x, y), follow(step), items, and optional hooks. */
const D = JSON.parse(document.getElementById('data').textContent);
const $ = (s) => document.querySelector(s);
const cv = $('#view'), c = cv.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const INK = '#ebebeb', MID = '#a1a1a1', DIM = '#6d6d6d', LOW = '#323232', BG = '#111';
/* Every picture has a palette of its own: follow, break and grow, then the areas from the largest one down. */
const [FOLLOW, BREAK, GROW, ...HUES] = {
  loop: '#c8f24e #ff5277 #c49bff #d2bdf2 #ece05a #d877d8 #74b060 #dc5076 #f58bb0 #a67de6 #a5a13e #b5689f #ddd7a8',
  requests: '#ec8df2 #ff5470 #efe35a #a67de6 #74b060 #f58bb0 #b4da55 #ece05a #dc5076 #d2bdf2 #b5689f #a5a13e #ddd7a8',
  surface: '#f6e94f #ff5f7e #b9e85a #f58bb0 #d2bdf2 #74b060 #a8cc52 #b084ea #dc5076 #9882c4 #b5689f #ddd7a8 #a5a13e',
  skills: '#ff86bd #ff4f6b #efe35a #a67de6 #74b060 #ece05a #d877d8 #dc5076 #d2bdf2 #a5a13e #b5689f #ddd7a8 #9673c8',
  threads: '#c99aff #ff4f73 #efe35a #f27aa3 #ece05a #d877d8 #b4da55 #dc5076 #ddd7a8 #f6bcd0 #74b060 #b5689f #a5a13e',
  packages: '#ff8cb4 #ff4f6b #efe35a #a67de6 #ece05a #d2bdf2 #b4da55 #d877d8 #ddd7a8 #74b060 #a5a13e #b5689f #9673c8',
  night: '#f7ec7c #ff5a78 #b9e85a #a67de6 #f27aa3 #74b060 #d877d8 #d2bdf2 #dc5076 #a5a13e #b5689f #f6bcd0 #8fa08a',
  strata: '#ff82c0 #ff4f6b #efe35a #74b060 #a67de6 #ece05a #b4da55 #d877d8 #d2bdf2 #a5a13e #dc5076 #b5689f #ddd7a8',
  strings: '#c8f24e #ff5277 #efe35a #d877d8 #ece05a #a67de6 #f27aa3 #d2bdf2 #dc5076 #74b060 #b5689f #a5a13e #ddd7a8',
  knots: '#f2a6ff #ff4f6b #efe35a #b4da55 #f27aa3 #ece05a #a67de6 #dc5076 #74b060 #ddd7a8 #b5689f #a5a13e #9673c8',
}[D.kind].split(' ');
const TONE = { follow: FOLLOW, break: BREAK, grow: GROW };
const MODES = { follow: 'Follow', break: 'Break', grow: 'Grow' };
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const mix = (a, b, t) => a + (b - a) * t;
const plural = (n, word) => `${n.toLocaleString('en')} ${word}${n === 1 ? '' : 's'}`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const blendCache = new Map();
function blend(a, b, t) {
  t = Math.round(clamp(t) * 24) / 24;
  if (t === 0) return a;
  if (t === 1) return b;
  const key = a + b + t;
  if (!blendCache.has(key)) {
    const p = rgb(a), q = rgb(b);
    blendCache.set(key, '#' + p.map((v, i) => Math.round(mix(v, q[i], t)).toString(16).padStart(2, '0')).join(''));
  }
  return blendCache.get(key);
}

const files = D.files.map(([path, lines, area, born, tests], i) => ({
  i, path, name: path.slice(path.lastIndexOf('/') + 1), lines, area, born, tests,
  uses: [], usedBy: [], x: 0, y: 0, s: 0, a: 0, placed: false,
}));
for (const [a, b] of D.edges) { files[a].uses.push(b); files[b].usedBy.push(a); }
// The last folder names an `index.ts` or `mod.rs` better than its own file name.
for (const f of files) {
  const parts = f.path.split('/').filter((part) => part !== 'src');
  if (/^(index|mod|main|types)\.\w+$/.test(f.name) && parts.length > 1) f.name = parts.slice(-2).join('/');
}

/* Colour says which area of the project a file belongs to. The largest areas get the first colours of the palette, and past its end a faded one. */
const SAND = '#a5a3a7';
const areaSize = D.areas.map(() => 0);
for (const f of files) areaSize[f.area]++;
const areaOrder = D.areas.map((_, i) => i).sort((a, b) => areaSize[b] - areaSize[a] || a - b);
const areaHue = [];
areaOrder.forEach((a, i) => { const h = HUES[i % HUES.length]; areaHue[a] = i < HUES.length ? h : blend(h, SAND, 0.55); });
const hue = (f) => areaHue[f.area];
/* What a file is, as an icon, read from its name and folder. */
const KIND = [[/(^|[./_-])(test|tests|spec)([./_-]|$)|_test\./, 'test'], [/\.(css|scss|less|styl)$/, 'style'], [/\.(glsl|wgsl|frag|vert)$|shader/, 'light'], [/\.(md|mdx|txt)$/, 'doc'], [/config|\.(json|toml|ya?ml)$|(^|\/)\.?[a-z]+rc\./, 'config'], [/\.d\.ts$|(^|\/|-)(types?|schema|interfaces?)\.\w+$/, 'type'], [/(^|\/)use[A-Z-]|hooks?\//, 'hook'], [/i18n|locale|translat|messages\./, 'words'], [/audio|sound|sfx/, 'audio'], [/music|song/, 'music'], [/camera/, 'camera'], [/physics|collision/, 'physics'], [/input|keyboard|controls/, 'keys'], [/(^|\/)(store|db|database|repository|storage)|\.sql$/, 'data'], [/server|routes?|api|handler/, 'server'], [/(^|\/)(scripts?|tools?|bin|cli)\//, 'script'], [/image|texture|sprite|icon/, 'image'], [/\.(tsx|jsx|vue|svelte)$/, 'screen'], [/(^|\/)(main|index|mod|lib|app)\.\w+$/, 'entry'], [/\.rs$/, 'rust'], [/\.py$/, 'python'], [/\.ts$/, 'ts'], [/\.[cm]?js$/, 'js']];
for (const f of files) f.icon = (KIND.find(([rule]) => rule.test(f.path)) || [0, 'code'])[1];
/* An icon on the canvas, centred on x, y. `line` draws the outlined one. */
const shapes = new Map();
function glyph(name, x, y, size, color, line = false, turn = 0) {
  const key = name + line;
  if (!shapes.has(key)) shapes.set(key, new Path2D(ICON[name][line ? 1 : 0]));
  c.save(); c.translate(x, y); if (turn) c.rotate(turn); c.scale(size / 256, size / 256); c.translate(-128, -128);
  c.fillStyle = color; c.fill(shapes.get(key)); c.restore();
}
/* Surfaces and light. Tiles are made once and kept. */
const tiles = new Map();
function tile(key, size, paintTile) {
  if (!tiles.has(key)) { const e = document.createElement('canvas'); e.width = e.height = size; paintTile(e.getContext('2d'), e); tiles.set(key, e); }
  return tiles.get(key);
}
/* A colour as a fill of ordered dots: amount 0 is empty, 1 is solid. One dot is about `dot` units and always whole screen pixels, so a small window never blurs them into blocks. It opens up when the person zooms. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], screens = new Map();
let grid = 0;
function dither(color, amount, dot = 2) {
  const pixel = fit * Math.min(devicePixelRatio || 1, 2), level = Math.round(clamp(amount) * 16), size = Math.max(1, Math.round(dot * pixel)) / pixel, key = color + level + ':' + size;
  if (grid !== pixel) { screens.clear(); grid = pixel; }
  if (!screens.has(key)) {
    const e = tile('d' + color + level, 8, (g, box) => { box.meta = { kind: 'dither', color, level }; g.fillStyle = color; BAYER.forEach((n, i) => { if (n < level) g.fillRect(i % 4 * 2, (i >> 2) * 2, 2, 2); }); }), p = c.createPattern(e, 'repeat');
    p.setTransform(new DOMMatrix([size / 2, 0, 0, size / 2, 0, 0]));
    screens.set(key, p);
  }
  return screens.get(key);
}
/* Dots that thin out from the top (`from`) to the bottom (`to`) of a box, inside a path when there is one. */
function shadeDots(x, y, w, h, color, from, to, dot = 2, path = null) {
  c.save(); if (path) c.clip(path); c.imageSmoothingEnabled = false;
  const n = Math.min(16, Math.max(1, Math.round(h / (dot * 2)))), step = h / n;
  for (let i = 0; i < n; i++) { const a = mix(from, to, n > 1 ? i / (n - 1) : 0); if (a > 0.03) { c.fillStyle = dither(color, a, dot); c.fillRect(x, y + i * step, w, step + 0.5); } }
  c.restore();
}
/* A gradient along a line, for forms and depth: ramp(x0, y0, x1, y1, colour, colour, …). */
function ramp(x0, y0, x1, y1, ...stops) { const g = c.createLinearGradient(x0, y0, x1, y1); stops.forEach((s, i) => g.addColorStop(stops.length > 1 ? i / (stops.length - 1) : 0, s)); return g; }
/* Light that adds to what is under it and falls off with distance. */
function light(x, y, r, color, strength = 0.5) {
  if (strength < 0.01 || r < 1) return;
  const e = tile('l' + color, 128, (g, box) => { box.meta = { kind: 'light', color }; const q = g.createRadialGradient(64, 64, 0, 64, 64, 64); [[0, 'ff'], [0.25, '8a'], [0.55, '30'], [1, '00']].forEach(([t, a]) => q.addColorStop(t, color + a)); g.fillStyle = q; g.fillRect(0, 0, 128, 128); });
  const was = c.globalAlpha;
  c.globalCompositeOperation = 'lighter'; c.globalAlpha = was * clamp(strength); c.drawImage(e, x - r, y - r, r * 2, r * 2);
  c.globalCompositeOperation = 'source-over'; c.globalAlpha = was;
}
/* The same icon in the page. */
const svg = (name, line = false) => `<svg viewBox="0 0 256 256" aria-hidden="true"><path d="${ICON[name][line ? 1 : 0]}"/></svg>`;

const S = { area: -1, mode: 'follow', file: -1, dist: null, order: 0, waveAt: 0, when: Infinity, playing: false, touring: true, hover: null, cam: { x: 0, y: 0, k: 1 }, to: { x: 0, y: 0, k: 1 } };
const first = D.commits.length ? D.commits[0][0] : 0;
// The timeline is cut in slices, so its last one starts before the last commit.
const last = [...files.map((f) => f.born), ...(D.times || [])].reduce((a, b) => Math.max(a, b), D.commits.length ? D.commits[D.commits.length - 1][0] : 1);
let W = 0, H = 0, VW = 0, VH = 0, fit = 1, view = null, running = false, before = 0, moving = false, awakeUntil = 0;

/* Movement: every value eases toward its target from wherever it is, so any change can interrupt it. */
function ease(o, key, target, dt, speed = 9) {
  const d = target - o[key];
  if (calm.matches || Math.abs(d) < 0.002 * (1 + Math.abs(target) * 0.05)) { o[key] = target; return; }
  o[key] += d * (1 - Math.exp(-dt * speed));
  moving = true;
}
/* The same with weight: it passes the target a little and comes back. For things that land, open or are plucked. */
function spring(o, key, target, dt, stiff = 190, damp = 19) {
  const v = 'v_' + key;
  if (calm.matches) { o[key] = target; o[v] = 0; return; }
  o[v] = (o[v] || 0) + ((target - o[key]) * stiff - (o[v] || 0) * damp) * dt;
  o[key] += o[v] * dt;
  if (Math.abs(target - o[key]) < 0.002 * (1 + Math.abs(target) * 0.05) && Math.abs(o[v]) < 0.02) { o[key] = target; o[v] = 0; } else moving = true;
}
/* Shapes of a step between 0 and 1. */
const out = (t) => 1 - Math.pow(1 - clamp(t), 3);
const inOut = (t) => { t = clamp(t); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; };
const land = (t) => { t = clamp(t) - 1; return 1 + 2.7 * t * t * t + 1.7 * t * t; };
function wake(ms = 400) {
  awakeUntil = Math.max(awakeUntil, performance.now() + ms);
  if (!running && W) { running = true; before = performance.now(); requestAnimationFrame(tick); }
}
function tick(now) {
  const gap = now - before, dt = clamp(gap / 1000, 0, 0.05); // the first frame can carry a time before the click that asked for it
  // After a pause, out of sight or on a busy computer, whatever still waits for its turn has to start.
  if (gap > 300) awakeUntil = Math.max(awakeUntil, now + 1200);
  before = now;
  moving = false;
  if (S.playing) {
    const span = last - first || 1;
    S.when = Math.min(last, S.when + span * dt / 16);
    if (S.when >= last) S.playing = false;
    growText();
  }
  for (const k of ['x', 'y', 'k']) ease(S.cam, k, S.to[k], dt, 12);
  const ratio = Math.min(devicePixelRatio || 1, 2);
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  c.globalAlpha = 1;
  c.fillStyle = BG;
  c.fillRect(0, 0, VW, VH);
  c.setTransform(ratio * fit * S.cam.k, 0, 0, ratio * fit * S.cam.k, ratio * S.cam.x, ratio * S.cam.y);
  // One bad frame is reported and passed over; it must not freeze the picture.
  try { view.draw(now, dt); } catch (error) { if (!globalThis.reportError) throw error; reportError(error); }
  tip();
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  clear();
  if (view.over) view.over();
  timeline();
  const wave = !calm.matches && S.mode === 'break' && now - S.waveAt < 1400 + S.order * STEP;
  if (moving || S.playing || wave || view.alive() || (!calm.matches && now < awakeUntil)) requestAnimationFrame(tick);
  else running = false;
}

/* Text on the canvas. A dark outline keeps it readable over lines. */
function font(size, weight = 500, stretch = 'condensed') { c.font = `${weight} ${stretch} ${size}px Archivo, sans-serif`; }
function write(text, x, y, color, align = 'left', halo = 0) {
  c.textAlign = align;
  if (halo) { c.lineWidth = halo; c.lineJoin = 'round'; c.strokeStyle = BG; c.strokeText(text, x, y); }
  c.fillStyle = color;
  c.fillText(text, x, y);
}
function cut(text, width) {
  if (width <= 8) return '';
  if (c.measureText(text).width <= width) return text;
  let n = Math.max(1, Math.floor(text.length * width / c.measureText(text).width));
  while (n > 1 && c.measureText(text.slice(0, n) + '…').width > width) n--;
  return text.slice(0, n) + '…';
}
function curve(ax, ay, bx, by) {
  const d = (bx - ax) * 0.5;
  if (Math.abs(bx - ax) < 24) { // same column: a loop to the side
    const o = 26 + Math.min(70, Math.abs(by - ay) * 0.18);
    return [ax, ay, ax - o, ay, bx - o, by, bx, by];
  }
  return [ax, ay, ax + d, ay, bx - d, by, bx, by];
}
function trace(p) { c.moveTo(p[0], p[1]); c.bezierCurveTo(p[2], p[3], p[4], p[5], p[6], p[7]); }
function along(p, t) {
  const u = 1 - t, a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
  return [a * p[0] + b * p[2] + d * p[4] + e * p[6], a * p[1] + b * p[3] + d * p[5] + e * p[7]];
}
/* The part of a curve already travelled, and its bright head. */
function run(p, t, color, width) {
  if (t <= 0) return;
  c.strokeStyle = color; c.lineWidth = width; c.beginPath();
  if (t >= 1) trace(p);
  else for (let i = 0; i <= 18; i++) { const q = along(p, t * i / 18); i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]); }
  c.stroke();
  if (t < 1) { const q = along(p, t); c.fillStyle = INK; c.beginPath(); c.arc(q[0], q[1], width * 2.1, 0, 7); c.fill(); }
}

/* Room for the picture between the heading and the controls. */
const band = () => (VW <= 900 ? [170 / fit, H - 140 / fit] : [150, H - 104]);
/* A line that leaves and arrives vertically. */
function drop(ax, ay, bx, by) { const d = (by - ay) * 0.5; return [ax, ay, ax, ay + d, bx, by - d, bx, by]; }
/* What a file looks like in each question, before a picture adds its own light. */
function tint(f, t, rest = '#8d8d8d') {
  if (S.mode === 'break') return f.i === S.file ? INK : S.dist[f.i] > 0 ? burn(f.i, t) : LOW;
  return S.mode === 'grow' ? blend(rest, TONE.grow, fresh(f)) : rest;
}
/* The same, but at rest a file wears the colour of its area, and steps back while another area is held. */
function paint(f, t, strength = 0.86) {
  const rest = blend('#565558', hue(f), S.area >= 0 && S.area !== f.area ? 0.08 : strength);
  return tint(f, t, S.mode === 'grow' ? blend(rest, '#565558', 0.55) : rest);
}
/* Names that would cover each other: the first one stays. */
function placer() {
  const taken = [];
  return (x0, y0, x1, y1) => { if (taken.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])) return false; taken.push([x0, y0, x1, y1]); return true; };
}

/* Files a picture has no place for stand as ticks along its foot, so none is missing. */
function shore(list, y) { list.forEach((f, i) => { f.tx = mix(40, W - 40, (i + 0.5) / list.length); f.ty = y; f.r = 1; }); }
function ticks(list, t) { const w = Math.min(2, (W - 80) / list.length * 0.55); for (const f of list) { c.fillStyle = tint(f, t, '#444444'); c.fillRect(f.x - w / 2, f.y - 3, w, 6 * Math.min(1, f.s)); } }
/* Every file eases to where layout() put it. */
function settle(dt, speed = 6) {
  for (const f of files) {
    if (!f.placed) { f.x = f.tx; f.y = f.ty; f.s = 0; f.placed = true; }
    ease(f, 'x', f.tx, dt, speed); ease(f, 'y', f.ty, dt, speed); ease(f, 's', alive(f) ? f.r : 0, dt, 7);
  }
}
const date = (stamp, more = { day: 'numeric' }) => new Date(stamp * 1000).toLocaleDateString('en', { ...more, month: 'long', year: 'numeric' });

/* Break: distance of every dependent, and a wave that reaches each one in that order. */
const STEP = 260;
function spread(root) {
  const dist = new Int16Array(files.length).fill(-1), from = new Int32Array(files.length).fill(-1);
  dist[root] = 0;
  const queue = [root];
  for (let q = 0; q < queue.length; q++) for (const n of files[queue[q]].usedBy) if (dist[n] < 0) { dist[n] = dist[queue[q]] + 1; from[n] = queue[q]; queue.push(n); }
  return { dist, from, count: queue.length - 1, deep: dist[queue[queue.length - 1]] };
}
function heat(i, now) {
  if (S.mode !== 'break' || !S.dist || S.dist[i] < 0) return 0;
  return calm.matches ? 1 : clamp((now - S.waveAt - S.dist[i] * STEP) / 260);
}
/* Nearest dependents burn brightest. */
const burn = (i, now) => blend(LOW, blend(TONE.break, '#7c3048', clamp((S.dist[i] - 1) / 4)), heat(i, now));
const alive = (f) => S.mode !== 'grow' || f.born <= S.when;
const fresh = (f) => S.mode === 'grow' && f.born <= S.when ? Math.exp(-(S.when - f.born) / ((last - first) * 0.018 + 1)) : 0;

function pickFile(i) {
  S.mode = 'break';
  S.hover = null;
  S.file = i;
  S.playing = false;
  const found = spread(i);
  S.dist = found.dist; S.from = found.from; S.order = found.deep; S.waveAt = performance.now();
  const f = files[i];
  const extra = view.broken ? view.broken(found) : '';
  title(f.name, found.count ? `Can break <b style="color:${TONE.break}">${plural(found.count, 'file')}</b>${extra}` : view.alone || 'Nothing here imports it', f.path);
  sync();
}
function setMode(mode) {
  if (mode === 'break') {
    let best = S.file;
    if (best < 0) for (const f of files) if (best < 0 || f.usedBy.length > files[best].usedBy.length) best = f.i;
    pickFile(best);
    return;
  }
  const same = S.mode === mode;
  S.mode = mode;
  if (mode === 'grow') {
    if (same && S.playing) S.playing = false;
    else { if (!same || S.when >= last) S.when = first; S.playing = !calm.matches; if (calm.matches) S.when = last; }
    growText();
  } else {
    S.playing = false;
    if (same) S.touring = !S.touring;
    else S.touring = !calm.matches;
    view.follow(0);
  }
  sync();
}
let counted = '';
function growText() {
  const shown = files.reduce((n, f) => n + (f.born <= S.when), 0);
  const day = date(S.when, { day: last - first < 1e7 ? 'numeric' : undefined });
  if (counted === day + shown) return;
  counted = day + shown;
  title(day, `<b style="color:${TONE.grow}">${shown.toLocaleString('en')}</b> of ${plural(files.length, 'file')}`);
  $('#time').value = Math.round((S.when - first) / (last - first || 1) * 1000);
}
function sync() {
  if (S.mode !== 'grow') counted = '';
  document.body.style.setProperty('--tone', TONE[S.mode]);
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-pressed', b.dataset.mode === S.mode);
  if (view.sync) view.sync();
  view.layout();
  wake();
}

/* The heading always names what is on the canvas. Words that stay do not move. */
let spoken = 0;
function title(text, sub = '', full = '') {
  const box = $('#title'), old = [...box.children], words = text.split(/(?<=[\s/])/);
  let keep = 0;
  while (keep < old.length && keep < words.length && old[keep].textContent === words[keep]) keep++;
  old.slice(keep).forEach((e) => e.remove());
  words.slice(keep).forEach((word, i) => {
    const e = document.createElement('span');
    e.textContent = word;
    box.append(e);
    if (!calm.matches) e.animate([{ opacity: 0, transform: 'translateY(.18em)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: i * 22, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'backwards' });
  });
  box.title = full || text;
  $('#sub').innerHTML = sub;
  clearTimeout(spoken);
  if (!S.playing && !(S.mode === 'follow' && S.touring)) spoken = setTimeout(() => { $('#say').textContent = text + '. ' + $('#sub').textContent; }, 300);
}

/* Moved or zoomed, the picture must not run under the words around it. */
function clear() {
  const off = clamp((Math.abs(S.cam.k - 1) * VW + Math.abs(S.cam.x) + Math.abs(S.cam.y)) / 60);
  c.globalAlpha = 1;
  if (!off) return;
  c.globalAlpha = off;
  const head = $('header').getBoundingClientRect().bottom + 14, foot = $('#time').getBoundingClientRect().top - 12, side = view.side ? view.side() : 0;
  c.fillStyle = BG;
  c.fillRect(0, 0, VW, head);
  c.fillRect(0, foot, VW, VH - foot);
  if (side) c.fillRect(0, head, side, foot - head);
  c.globalAlpha = 1;
}

function timeline() {
  if (D.commits.length < 2) return;
  const box = $('#time').getBoundingClientRect(), top = box.top + 4, h = box.height - 8, peak = Math.max(...D.commits.map((e) => e[1]));
  const w = box.width / D.commits.length, on = S.mode === 'grow', at = (S.when - first) / (last - first || 1);
  D.commits.forEach(([, n], i) => {
    if (!n) return;
    const high = Math.max(2, Math.sqrt(n / peak) * h), past = i / D.commits.length <= at;
    c.fillStyle = on ? (past ? TONE.grow : '#393939') : '#393939';
    c.fillRect(box.left + i * w, top + h - high, Math.max(1, w - 1.4), high);
  });
  if (on) { c.fillStyle = INK; c.fillRect(box.left + clamp(at) * box.width - 1, top - 4, 2, h + 8); }
}

function tip() {
  const hit = S.hover;
  if (!hit || !hit.text) return;
  const k = fit * S.cam.k, size = 14 / k;
  font(size, 600);
  const one = c.measureText(hit.text).width;
  font(size * 0.9, 450);
  const two = hit.more ? c.measureText(hit.more).width : 0, pad = hit.icon ? 34 / k : 10 / k, w = Math.max(one, two) + pad + 10 / k, h = (hit.more ? 46 : 28) / k;
  let x = hit.x + 14 / k, y = hit.y - h - 8 / k;
  const right = (VW - S.cam.x) / k, top = -S.cam.y / k;
  if (x + w > right - 8 / k) x = hit.x - w - 14 / k;
  if (y < top + 8 / k) y = hit.y + 14 / k;
  c.globalAlpha = 1;
  c.fillStyle = '#252525';
  c.fillRect(x, y, w, h);
  if (hit.icon) glyph(hit.icon, x + 19 / k, y + h / 2, 18 / k, hit.color || MID);
  font(size, 600); write(hit.text, x + pad, y + 19 / k, INK);
  if (hit.more) { font(size * 0.9, 450); write(hit.more, x + pad, y + 36 / k, MID); }
}
const about = (f) => ({ file: f.i, icon: f.icon, color: hue(f), text: f.path, more: `${plural(f.lines, view.unit || 'line')}, used by ${f.usedBy.length}${f.tests ? `, ${plural(f.tests, 'test')}` : ''}` });

function resize() {
  // A page that holds this one can hide it or open it as a sliver: it waits, or keeps its last size, until there is room.
  if (innerWidth < 240 || innerHeight < 320) return;
  VW = innerWidth; VH = innerHeight;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  cv.width = VW * ratio; cv.height = VH * ratio;
  // Small windows show the same picture smaller; zoom reaches the detail.
  fit = Math.min(1, VW / 1180, VH / 640);
  W = VW / fit; H = VH / fit;
  view.layout();
  wake();
}

function start(picture) {
  view = picture;
  $('#repo').textContent = `${D.name}  ${D.built.slice(0, 10)}  ${D.head}`;
  const nav = $('nav');
  for (const [mode, text] of Object.entries(MODES)) {
    const b = document.createElement('button');
    b.innerHTML = svg(mode) + `<span>${text}</span>`; b.dataset.mode = mode; b.onclick = () => setMode(mode);
    nav.append(b);
  }
  if (view.areas) legend();
  $('#find').insertAdjacentHTML('afterbegin', svg('search', true));
  $('#q').placeholder = view.find;
  $('#q').setAttribute('aria-label', view.find);
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', view.label);

  const at = (e) => { const k = fit * S.cam.k; return [(e.clientX - S.cam.x) / k, (e.clientY - S.cam.y) / k]; };
  // The mouse or one finger moves the picture, two fingers stretch it. Inside another page one finger scrolls that page.
  const hands = new Map(), inside = self !== top;
  let held = null, travelled = 0;
  const grip = () => {
    const [a, b = a] = [...hands.values()];
    return { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, apart: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, cam: { ...S.cam } };
  };
  const lift = (e) => {
    hands.delete(e.pointerId);
    if (hands.size) held = grip();
    else if (travelled === Infinity && S.to.k < 1.02) { S.to = { x: 0, y: 0, k: 1 }; wake(); }
  };
  if (inside) {
    cv.style.touchAction = 'pan-x pan-y';
    cv.addEventListener('touchstart', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
  }
  cv.onpointerdown = (e) => {
    travelled = hands.size ? Infinity : 0; // Two fingers are never a click.
    hands.set(e.pointerId, [e.clientX, e.clientY]);
    held = grip();
    cv.setPointerCapture(e.pointerId);
  };
  cv.onpointermove = (e) => {
    if (hands.has(e.pointerId)) {
      hands.set(e.pointerId, [e.clientX, e.clientY]);
      const now = grip(), k = clamp(held.cam.k * now.apart / held.apart, 1, 14), r = k / held.cam.k;
      travelled = Math.max(travelled, Math.hypot(now.x - held.x, now.y - held.y));
      if (travelled > 5 && !(inside && e.pointerType === 'touch' && hands.size < 2)) {
        S.to = { k, x: now.x - (held.x - held.cam.x) * r, y: now.y - (held.y - held.cam.y) * r };
        Object.assign(S.cam, S.to); S.hover = null; wake();
      }
      return;
    }
    const hit = view.pick(...at(e));
    if ((hit && hit.key) !== (S.hover && S.hover.key)) { S.hover = hit; cv.style.cursor = hit ? 'pointer' : 'crosshair'; wake(); }
  };
  cv.onpointerup = (e) => {
    const click = travelled <= 5;
    lift(e);
    const hit = click && view.pick(...at(e));
    if (!hit) return;
    S.hover = null;
    if (hit.go) hit.go(); else if (hit.file >= 0) pickFile(hit.file);
  };
  cv.onpointercancel = lift;
  cv.onpointerleave = () => { S.hover = null; wake(); };
  cv.addEventListener('wheel', (e) => {
    if (inside && !e.ctrlKey) return; // The same for the wheel.
    e.preventDefault();
    const k = clamp(S.to.k * Math.exp(-e.deltaY * 0.0016), 1, 14), r = k / S.to.k;
    S.to = k === 1 ? { x: 0, y: 0, k } : { k, x: e.clientX - (e.clientX - S.to.x) * r, y: e.clientY - (e.clientY - S.to.y) * r };
    S.hover = null;
    wake();
  }, { passive: false });
  cv.ondblclick = () => { S.to = { x: 0, y: 0, k: 1 }; wake(); };

  $('#time').oninput = (e) => { S.mode = 'grow'; S.playing = false; S.when = mix(first, last, e.target.value / 1000); growText(); sync(); };
  search();
  addEventListener('keydown', (e) => {
    if (e.target.id === 'q' || e.target.id === 'time' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
    else if (e.key === 'Escape') { S.to = { x: 0, y: 0, k: 1 }; setMode('follow'); }
    else if (e.key === ' ' && e.target.tagName !== 'BUTTON') { e.preventDefault(); setMode(S.mode === 'break' ? 'follow' : S.mode); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      if (S.mode !== 'follow') { S.mode = 'follow'; S.playing = false; }
      S.touring = false;
      view.follow(e.key === 'ArrowRight' ? 1 : -1);
      sync();
    }
  });
  calm.addEventListener('change', () => { if (calm.matches) { S.playing = false; S.touring = false; } wake(); });
  if (calm.matches) S.touring = false;
  // Nothing is drawn before its font is ready and the window has room.
  const begin = () => {
    resize();
    if (!W) return;
    removeEventListener('resize', begin); addEventListener('resize', resize);
    view.follow(0); sync();
  };
  // Inside a longer page it opens when the reader gets to it.
  const sight = new IntersectionObserver((seen) => {
    if (!seen.some((e) => e.isIntersecting)) return;
    sight.disconnect(); addEventListener('resize', begin); begin();
  }, { threshold: 0.15 });
  document.fonts.load('600 condensed 14px Archivo').finally(() => sight.observe(cv));
}

/* The key to the colours. Point at an area to hold it, press to keep it. A picture that names its areas itself leaves it out. */
function legend() {
  const box = document.createElement('ul');
  let kept = -1;
  const hold = (a) => { S.area = a; for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(+b.dataset.area === kept)); view.layout(); wake(); };
  box.id = 'areas';
  for (const a of areaOrder.slice(0, Math.min(HUES.length, 8))) {
    const e = document.createElement('li'), b = document.createElement('button');
    b.dataset.area = a; b.textContent = D.areas[a]; b.style.setProperty('--hue', areaHue[a]); b.setAttribute('aria-pressed', 'false');
    b.onpointerenter = () => hold(a); b.onpointerleave = () => hold(kept);
    b.onclick = () => { kept = kept === a ? -1 : a; hold(kept); };
    e.append(b); box.append(e);
  }
  $('header').append(box);
}

function search() {
  const q = $('#q'), list = $('#hits');
  let found = [], active = 0;
  const paint = () => {
    q.setAttribute('aria-expanded', String(found.length > 0));
    list.replaceChildren(...found.map((item, i) => {
      const e = document.createElement('li'), b = document.createElement('b');
      if (item.icon) e.innerHTML = svg(item.icon);
      e.id = 'hit' + i; e.setAttribute('role', 'option'); e.setAttribute('aria-selected', String(i === active));
      b.textContent = item.text; e.append(b, item.more ? '  ' + item.more : '');
      e.onpointerdown = (event) => { event.preventDefault(); choose(i); };
      return e;
    }));
    if (found.length) q.setAttribute('aria-activedescendant', 'hit' + active); else q.removeAttribute('aria-activedescendant');
  };
  const choose = (i) => { const item = found[i]; if (!item) return; found = []; q.value = ''; paint(); q.blur(); S.to = { x: 0, y: 0, k: 1 }; item.go(); };
  const all = [...view.items(), ...files.map((f) => ({ text: f.name, icon: f.icon, more: f.path === f.name ? '' : f.path.slice(0, f.path.lastIndexOf('/')), key: f.path.toLowerCase(), weight: f.usedBy.length, go: () => pickFile(f.i) }))];
  q.oninput = () => {
    const words = q.value.toLowerCase().split(/\s+/).filter(Boolean);
    found = words.length ? all.filter((item) => words.every((w) => item.key.includes(w))).sort((a, b) => b.text.toLowerCase().startsWith(words[0]) - a.text.toLowerCase().startsWith(words[0]) || a.key.length - b.key.length || (b.weight || 0) - (a.weight || 0)).slice(0, 9) : [];
    active = 0; paint();
  };
  q.onkeydown = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + found.length) % (found.length || 1); paint(); }
    else if (e.key === 'Enter') choose(active);
    else if (e.key === 'Escape') { found = []; q.value = ''; paint(); q.blur(); }
  };
  q.onfocus = () => { S.hover = null; wake(); };
  q.onblur = () => { found = []; paint(); };
}
