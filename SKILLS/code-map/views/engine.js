'use strict';
/* Shared by every picture: files as moving marks, three questions (follow, break, grow), search, camera, timeline.
   A picture supplies: layout(), draw(now, dt), pick(x, y), follow(step), items, and optional hooks. */
const D = JSON.parse(document.getElementById('data').textContent);
const $ = (s) => document.querySelector(s);
const cv = $('#view'), c = cv.getContext('2d');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const INK = '#e9e7e3', MID = '#a19e98', DIM = '#6d6a65', LOW = '#33312f', BG = '#111';
const TONE = { follow: '#ffb238', break: '#ff5a36', grow: '#e6df5c' };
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

const S = { mode: 'follow', file: -1, dist: null, order: 0, waveAt: 0, when: Infinity, playing: false, touring: true, hover: null, cam: { x: 0, y: 0, k: 1 }, to: { x: 0, y: 0, k: 1 } };
const first = D.commits.length ? D.commits[0][0] : 0;
const last = D.commits.length ? D.commits[D.commits.length - 1][0] : 1;
let W = 0, H = 0, VW = 0, VH = 0, fit = 1, view = null, running = false, before = 0, moving = false, awakeUntil = 0;

/* Movement: every value eases toward its target from wherever it is, so any change can interrupt it. */
function ease(o, key, target, dt, speed = 9) {
  const d = target - o[key];
  if (calm.matches || Math.abs(d) < 0.002 * (1 + Math.abs(target) * 0.05)) { o[key] = target; return; }
  o[key] += d * (1 - Math.exp(-dt * speed));
  moving = true;
}
function wake(ms = 400) {
  awakeUntil = Math.max(awakeUntil, performance.now() + ms);
  if (!running) { running = true; before = performance.now(); requestAnimationFrame(tick); }
}
function tick(now) {
  const dt = Math.min(0.05, (now - before) / 1000);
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
  view.draw(now, dt);
  tip();
  c.setTransform(ratio, 0, 0, ratio, 0, 0);
  clear();
  if (view.over) view.over();
  timeline();
  const wave = S.mode === 'break' && now - S.waveAt < 1400 + S.order * STEP;
  if (moving || S.playing || wave || view.alive() || now < awakeUntil) requestAnimationFrame(tick);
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
const band = () => (VW < 900 ? [170 / fit, H - 140 / fit] : [150, H - 104]);
/* A line that leaves and arrives vertically. */
function drop(ax, ay, bx, by) { const d = (by - ay) * 0.5; return [ax, ay, ax, ay + d, bx, by - d, bx, by]; }
/* What a file looks like in each question, before a picture adds its own light. */
function tint(f, t, rest = '#8f8c86') {
  if (S.mode === 'break') return f.i === S.file ? INK : S.dist[f.i] > 0 ? burn(f.i, t) : LOW;
  return S.mode === 'grow' ? blend(rest, TONE.grow, fresh(f)) : rest;
}
/* Names that would cover each other: the first one stays. */
function placer() {
  const taken = [];
  return (x0, y0, x1, y1) => { if (taken.some((b) => x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1])) return false; taken.push([x0, y0, x1, y1]); return true; };
}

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
const burn = (i, now) => blend(LOW, blend(TONE.break, '#8a3a28', clamp((S.dist[i] - 1) / 4)), heat(i, now));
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
  const date = new Date(S.when * 1000).toLocaleDateString('en', { day: last - first < 1e7 ? 'numeric' : undefined, month: 'long', year: 'numeric' });
  if (counted === date + shown) return;
  counted = date + shown;
  title(date, `<b style="color:${TONE.grow}">${shown.toLocaleString('en')}</b> of ${plural(files.length, 'file')}`);
  $('#time').value = Math.round((S.when - first) / (last - first || 1) * 1000);
}
function sync() {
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
    c.fillStyle = on ? (past ? TONE.grow : '#3a3833') : '#3a3836';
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
  const two = hit.more ? c.measureText(hit.more).width : 0, w = Math.max(one, two) + 20 / k, h = (hit.more ? 46 : 28) / k;
  let x = hit.x + 14 / k, y = hit.y - h - 8 / k;
  const right = (VW - S.cam.x) / k, top = -S.cam.y / k;
  if (x + w > right - 8 / k) x = hit.x - w - 14 / k;
  if (y < top + 8 / k) y = hit.y + 14 / k;
  c.globalAlpha = 1;
  c.fillStyle = '#262422';
  c.fillRect(x, y, w, h);
  font(size, 600); write(hit.text, x + 10 / k, y + 19 / k, INK);
  if (hit.more) { font(size * 0.9, 450); write(hit.more, x + 10 / k, y + 36 / k, MID); }
}
const about = (f) => ({ file: f.i, text: f.path, more: `${plural(f.lines, view.unit || 'line')}, used by ${f.usedBy.length}${f.tests ? `, ${plural(f.tests, 'test')}` : ''}` });

function resize() {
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
    b.textContent = text; b.dataset.mode = mode; b.onclick = () => setMode(mode);
    nav.append(b);
  }
  $('#q').placeholder = view.find;
  $('#q').setAttribute('aria-label', view.find);
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', view.label);

  const at = (e) => { const k = fit * S.cam.k; return [(e.clientX - S.cam.x) / k, (e.clientY - S.cam.y) / k]; };
  let drag = null, travelled = 0;
  cv.onpointerdown = (e) => { drag = [e.clientX, e.clientY, S.to.x, S.to.y]; travelled = 0; cv.setPointerCapture(e.pointerId); };
  cv.onpointermove = (e) => {
    if (drag) {
      travelled = Math.max(travelled, Math.hypot(e.clientX - drag[0], e.clientY - drag[1]));
      if (travelled > 5) { S.cam.x = S.to.x = drag[2] + e.clientX - drag[0]; S.cam.y = S.to.y = drag[3] + e.clientY - drag[1]; S.hover = null; wake(); }
      return;
    }
    const hit = view.pick(...at(e));
    if ((hit && hit.key) !== (S.hover && S.hover.key)) { S.hover = hit; cv.style.cursor = hit ? 'pointer' : 'crosshair'; wake(); }
  };
  cv.onpointerup = (e) => {
    const moved = travelled > 5;
    drag = null;
    if (moved) return;
    const hit = view.pick(...at(e));
    if (!hit) return;
    S.hover = null;
    if (hit.go) hit.go(); else if (hit.file >= 0) pickFile(hit.file);
  };
  cv.onpointercancel = () => { drag = null; };
  cv.onpointerleave = () => { S.hover = null; wake(); };
  cv.addEventListener('wheel', (e) => {
    if (self !== top && !e.ctrlKey) return; // Inside another page the wheel scrolls that page.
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
  addEventListener('resize', resize);
  calm.addEventListener('change', () => { if (calm.matches) { S.playing = false; S.touring = false; } wake(); });
  if (calm.matches) S.touring = false;
  document.fonts.load('600 condensed 14px Archivo').finally(() => { resize(); view.follow(0); sync(); });
}

function search() {
  const q = $('#q'), list = $('#hits');
  let found = [], active = 0;
  const paint = () => {
    q.setAttribute('aria-expanded', String(found.length > 0));
    list.replaceChildren(...found.map((item, i) => {
      const e = document.createElement('li'), b = document.createElement('b');
      e.id = 'hit' + i; e.setAttribute('role', 'option'); e.setAttribute('aria-selected', String(i === active));
      b.textContent = item.text; e.append(b, item.more ? '  ' + item.more : '');
      e.onpointerdown = (event) => { event.preventDefault(); choose(i); };
      return e;
    }));
    if (found.length) q.setAttribute('aria-activedescendant', 'hit' + active); else q.removeAttribute('aria-activedescendant');
  };
  const choose = (i) => { const item = found[i]; if (!item) return; found = []; q.value = ''; paint(); q.blur(); S.to = { x: 0, y: 0, k: 1 }; item.go(); };
  const all = [...view.items(), ...files.map((f) => ({ text: f.name, more: f.path === f.name ? '' : f.path.slice(0, f.path.lastIndexOf('/')), key: f.path.toLowerCase(), weight: f.usedBy.length, go: () => pickFile(f.i) }))];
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
