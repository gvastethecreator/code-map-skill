/* Any project with history: its files as ground. What was touched last lies on top; what nobody touches sinks, layer by layer. */
(() => {
  const { abs, min, max, floor, ceil, round, exp, sin, cos, atan2 } = Math;
  const DAY = 86400, span = last - first;
  const ages = (span < 45 * DAY ? [1, 3, 7, 14, 30] : [1, 7, 31, 92, 183, 366, 731]).filter((d) => d === 1 || d * DAY < span);
  const limits = [...ages.map((d) => d * DAY), Infinity];
  const words = ['Under 24h', ...ages.map((d, i) => `${d}${ages[i + 1] ? '–' + ages[i + 1] : '+'} days`)];
  const strata = ['#b5bd88', '#7e9a56', '#5d7a4b', '#98a070', '#7a6a86', '#6a5674', '#574a66', '#443f52'];
  const beds = limits.map((_, i) => ({ color: strata[round(i * 7 / ages.length)], y: 0, h: 0 }));
  const mineral = Array.from({ length: 24 * ages.length + 1 }, (_, index) => {
    const i = index / 24, tone = blend(beds[floor(i)].color, beds[ceil(i)].color, i % 1);
    return { tone, grow: [], follow: [] };
  });
  const moves = D.touches.map((list, i) => (list.length ? list.map((k) => D.times[k]) : [files[i].born]));
  // One stop for each day of work.
  const byDay = new Map();
  moves.forEach((list, i) => { for (const s of list) { const key = new Date(s * 1000).toDateString(); if (!byDay.has(key)) byDay.set(key, { at: 0, files: new Set(), key }); const d = byDay.get(key); d.at = max(d.at, s); d.files.add(i); } });
  const days = [...byDay.values()].sort((a, b) => a.at - b.at);
  const bulk = files.map((f) => 6 + Math.sqrt(f.lines)), near = [...files].sort((a, b) => a.area - b.area || (a.path < b.path ? -1 : 1));
  let at = days.length - 1, since = 0, next, bottom, top, left, width, order, opened, timer;
  function after(list, when) {
    let a = 0, b = list.length;
    while (a < b) { const m = (a + b) >> 1; if (list[m] <= when) a = m + 1; else b = m; }
    return a;
  }
  const lastBefore = (i, when) => moves[i][after(moves[i], when) - 1] ?? files[i].born;
  // Different folds in the same cut. The deepest strata are the most compressed.
  let relief, cuts, sunlight, lastMode, lastWidth, lastHeight;
  function fold(x, y) {
    const u = x - left + 4, j = floor(u);
    return y + (0.52 + (bottom - y) / (bottom - top)) * mix(relief[j], relief[j + 1], u - j);
  }
  function arrange(when) {
    next = D.times[after(D.times, when)] ?? Infinity;
    const resize = lastWidth !== VW || lastHeight !== VH;
    if (resize) {
      lastWidth = VW; lastHeight = VH;
      left = 142 / fit; width = W - left - 40;
      top = band()[0] + 29; bottom = band()[1] - 10;
      sunlight = ramp(0, top - 25, 0, bottom, '#f4ffc049', '#8fb0500a', '#1411200a', '#0f0d176d');
      relief = Float64Array.from({ length: ceil(width) + 10 }, (_, j) => {
        const u = (j - 4) / width;
        return min(1, width / 1330) * (13 * sin(u * 8 + 1.4) - 7 * sin(u * 18) + 3 * cos(u * 39));
      });
      cuts = Array.from({ length: 65 }, (_, j) => {
        const x = left - 3 + (width + 6) * j / 64, low = fold(x, 0);
        return { x, y: low + sin(j * 13.8) * 1.5, scale: fold(x, 1) - low };
      });
    }
    let changed = resize || S.mode !== lastMode || !S.playing;
    lastMode = S.mode;
    for (const f of near) {
      if (f.born > when) { next = min(next, f.born); if (f.r) changed = true; continue; }
      const touched = lastBefore(f.i, when);
      if (f.art.stamp === epoch && touched !== f.touched) changed = true;
      f.touched = touched;
      let i = 0;
      while (when - f.touched >= limits[i]) i++;
      if (!f.r || f.layer !== i) changed = true;
      f.layer = i;
      next = min(next, f.touched + limits[f.layer]);
    }
    if (!changed) return;
    const lie = beds.map(() => []), sums = beds.map(() => 0);
    for (const f of near) if (f.born <= when) { lie[f.layer].push(f); sums[f.layer] += bulk[f.i]; }
    clearLayer();
    const room = max(1, bottom - top - sums.filter(Boolean).length * 10), total = sums.reduce((a, b) => a + b);
    const scale = Math.sqrt(room / (width * (total || 1) * 10));
    const rows = sums.map((s, i) => s && clamp(round(s * scale), 1, lie[i].length));
    const cap = clamp(0.8 + Math.sqrt(total / width) * 0.36, 1.25, 2.45);
    const weight = (i) => i ? 1.18 - 0.48 * i / ages.length : cap;
    const tall = min(120, room / rows.reduce((n, r, i) => n + r * weight(i), 0));
    let y = bottom;
    order = [];
    for (let i = ages.length; i >= 0; i--) {
      const b = beds[i], high = tall * weight(i);
      b.height = rows[i] ? rows[i] * high + 10 : 0;
      b.top = y -= b.height;
      if (opened == null) { b.y = y; b.h = b.height; }
      const courses = Array.from({ length: rows[i] }, () => ({ list: [], sum: 0 }));
      // Keep a file's relative depth as its neighbours enter and leave.
      for (const f of lie[i]) { const row = courses[floor(f.target.rank * rows[i])]; row.list.push(f); row.sum += bulk[f.i]; }
      courses.forEach(({ list, sum }, n) => {
        const k = min(width / sum, high * 0.4);
        let x = left + (width - sum * k) / 2;
        const cy = y + 6 + (n + 0.5) * high;
        for (const f of list) {
          const goal = f.target, w = bulk[f.i] * k, a = fold(x, cy), end = fold(x + w, cy);
          const bend = fold(x + w / 2, cy) - (a + end) / 2;
          goal.w = w; goal.h = max(high * 0.76, high - abs(bend)); goal.x = x + w / 2;
          goal.y = (a + end + bend) / 2; goal.a = atan2(end - a, w);
          goal.delay = 360 * (bottom - cy) / (bottom - top) + 160 * (x - left) / width;
          x += w;
        }
      });
    }
    const surface = [], day = days[at];
    for (const f of files) {
      f.r = +(f.born <= when);
      if (!f.r && f.s) { f.target.y = f.y + f.h * 0.25; f.target.x = f.x; }
      f.work = f.r && S.mode === 'follow' && day.files.has(f.i);
      if (f.work) f.target.lag = 280 * (1 - (day.at - f.touched) / DAY);
      (f.work ? surface : order).push(f);
    }
    order.push(...surface);
  }

  function heading() {
    const d = days[at], count = new Map();
    for (const i of d.files) count.set(files[i].area, (count.get(files[i].area) || 0) + 1);
    const [area, n] = [...count].sort((a, b) => b[1] - a[1])[0];
    title(date(d.at), `Work on <b style="color:${TONE.follow}">${plural(d.files.size, 'file')}</b>${count.size > 1 ? `, ${n === 1 ? 'one' : n} of them in` : ' in'} ${D.areas[area].replace(/&/g, '&amp;').replace(/</g, '&lt;')}`);
  }
  function hold(d) { at = days.indexOf(d); S.mode = 'follow'; S.touring = S.playing = false; since = performance.now(); heading(); sync(); }

  const tour = () => S.touring && !S.hover && !calm.matches && S.mode === 'follow';
  const picture = {
    find: 'Find a day or a file',
    label: `${D.name}: ${plural(files.length, 'file')} in layers, by how long ago each one was last touched. Use the search field or the arrow keys.`,
    items: () => days.map((d) => ({ text: date(d.at), icon: 'day', more: plural(d.files.size, 'file'), key: date(d.at).toLowerCase(), go: () => hold(d) })),
    alive() {
      if (calm.matches || S.mode !== 'follow') return false;
      if (performance.now() - since < 620) return true;
      if (tour() && !timer && days.length > 1) {
        timer = setTimeout(() => {
          timer = 0;
          if (!tour()) return;
          if (at === days.length - 1) at = max(-1, days.length - 15);
          picture.follow(1); wake();
        }, at === days.length - 1 ? 3200 : 1950);
      }
      return false;
    },
    broken: () => `. Last touched <b style="color:${INK}">${date(lastBefore(S.file, last))}</b>`,
    follow(by) { if (by) { at = (at + by + days.length) % days.length; since = performance.now(); } heading(); picture.layout(); },
    layout() { if (W) arrange(S.mode === 'grow' ? min(last, S.when) : S.mode === 'follow' ? days[at].at : last); },
    draw(t, dt) {
      opened ??= t;
      if (timer && (!tour() || t - since < 620)) { clearTimeout(timer); timer = 0; }
      const grow = S.mode === 'grow', broken = S.mode === 'break', k = S.cam.k * fit;
      if (grow && S.when >= next) picture.layout();
      ground(dt, broken);
      const over = files[S.hover?.file], focus = broken ? files[S.file] : over;
      const still = S.cam.k === S.to.k && S.cam.x === S.to.x && S.cam.y === S.to.y;
      const ratio = min(devicePixelRatio || 1, 2);
      if (!still || cam.k !== k || cam.x !== S.cam.x || cam.y !== S.cam.y || cam.ratio !== ratio) {
        if (cam.ratio !== ratio) sizeSheet(ratio);
        clearLayer(); cam.k = k; cam.x = S.cam.x; cam.y = S.cam.y; cam.ratio = ratio;
      }
      live.length = 0;
      for (const f of order) {
        if (!f.r && !f.s) continue;
        const goal = f.target, art = f.art;
        if (f.work && !calm.matches && t - since < goal.lag) { if (f.s > 0.03 && f !== over) { art.sprite = false; live.push(f); } continue; }
        if (!f.s) {
          if (!calm.matches && t - opened < goal.delay) continue;
          f.x = goal.x; f.y = goal.y + min(54, goal.h * 2); f.w = goal.w; f.h = goal.h; f.a = goal.a; f.depth = f.layer;
        }
        const close = over && abs(f.x - over.x) < (f.w + over.w) * 0.8 && abs(f.y - over.y) < f.h * 1.4;
        const lift = f === over ? 1 : close ? 0.24 : 0;
        if (art.stamp === epoch && !lift && !f.lift && !f.v_lift) continue;
        const hot = grow ? exp(-max(0, S.when - f.touched) / (span * 0.012 + 1)) : +f.work;
        if (f.x !== goal.x) ease(f, 'x', goal.x, dt, 8);
        if (f.w !== goal.w) ease(f, 'w', goal.w, dt);
        if (f.h !== goal.h) ease(f, 'h', goal.h, dt);
        if (f.a !== goal.a) ease(f, 'a', goal.a, dt);
        if (f.depth !== f.layer) ease(f, 'depth', f.layer, dt);
        if (f.y !== goal.y || f.v_y) spring(f, 'y', goal.y, dt, hot ? 176 : 126, 19);
        if (f.s !== f.r || f.v_s) spring(f, 's', f.r, dt);
        if (f.lift !== lift || f.v_lift) spring(f, 'lift', lift, dt);
        if (f.lit !== hot) ease(f, 'lit', hot, dt);
        if (f.s < 0.03 || f === over || f === focus) continue;
        const x = f.x * k + S.cam.x, y = f.y * k + S.cam.y;
        if (x < -f.w * k || x > VW + f.w * k || y < -f.h * k || y > VH + f.h * k) continue;
        const cold = !lift && !f.lift && !f.v_lift && f.depth === f.layer && f.lit < 1 / 48 && hot < 1 / 48;
        if (still && cold && f.s === 1 && !f.v_s && f.r && f.x === goal.x && f.y === goal.y && !f.v_y &&
            f.a === goal.a && f.w === goal.w && f.h === goal.h && (!broken || S.dist[f.i] < 0) && (f.w * k <= 108 || f.h * k <= 18)) {
          if (art.stamp !== epoch) {
            if (!cached) prepareLayer();
            stone(f, t, k, bed); art.stamp = epoch; cached = true;
          }
        } else {
          art.sprite = !broken && !lift && !f.lift && f.w * k * ratio < tileW && f.h * k * ratio < tileH &&
            (f.lit <= 0.5 || (f.w - 1.4) * f.s * k <= 75);
          if (art.sprite) engrave(f, k);
          live.push(f);
        }
      }
      c.save();
      if (cached) { c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(layer, 0, 0); }
      for (const f of live) {
        if (!f.art.sprite) { stone(f, t, k); continue; }
        const art = f.art, s = k * ratio, a = cos(f.a) * s, b = sin(f.a) * s;
        const u = max(1, f.w - 1.4) * f.s / 100, v = max(1, f.h - 1.5) * f.s / 100;
        c.setTransform(a * u, b * u, -b * v, a * v, f.x * s + cam.x * ratio, f.y * s + cam.y * ratio);
        if (!art.solid) { material(f, tone(f), false); fill(art.rock, art.face); }
        c.drawImage(sheet, art.u, art.v, tileW, tileH, -50, -50, 100, 100);
      }
      c.restore();
      if (broken) {
        for (const f of files) {
          const d = S.dist[f.i], p = (t - S.waveAt) / STEP - d + 1;
          if (d <= 0 || p <= 0 || p >= 2 || calm.matches) continue;
          const g = files[S.from[f.i]];
          c.globalAlpha = min(1, 2 - p) * 0.62;
          run(drop(g.x, g.y, f.x, f.y), p, TONE.break, 1.7 / k);
        }
        c.globalAlpha = 1;
      }
      if (focus || over) {
        c.save();
        if (focus && focus.s > 0.03) stone(focus, t, k);
        if (over && over !== focus && over.s > 0.03) stone(over, t, k);
        c.restore();
      }
    },
    pick(x, y) {
      for (let j = order.length - 1; j >= 0; j--) {
        const f = order[j];
        if (f.s < 0.5 || abs(x - f.x) > f.w * f.s / 2 || abs(y - f.y - f.a * (x - f.x)) > f.h * f.s / 2) continue;
        return { ...about(f), key: 'f' + f.i, x: f.x, y: f.y, more: `${plural(f.lines, 'line')}, last touched ${date(f.touched)}` };
      }
      return null;
    },
  };

  const path = (...points) => new Path2D('M' + points.join('L') + 'Z');
  // A screen-sized layer at native resolution. Only commit a stone when it lands.
  const layer = document.createElement('canvas'), bed = layer.getContext('2d'), live = [], cam = {};
  let epoch = 1, cached = false;
  function clearLayer() { epoch++; cached = false; }
  function prepareLayer() {
    if (layer.width !== cv.width || layer.height !== cv.height) { layer.width = cv.width; layer.height = cv.height; }
    else { bed.setTransform(1, 0, 0, 1, 0, 0); bed.clearRect(0, 0, cv.width, cv.height); }
  }
  // A one-pixel gutter keeps adjacent stones out of a filtered sample.
  const sheet = document.createElement('canvas'), print = sheet.getContext('2d');
  let tileW, tileH;
  function sizeSheet(ratio) {
    const w = ratio > 1 ? 112 : 80;
    if (tileW === w) return;
    tileW = w; tileH = w / 2;
    sheet.width = min(32, files.length) * (tileW + 2);
    sheet.height = ceil(files.length / 32) * (tileH + 2);
    for (const f of files) {
      f.art.u = (f.i % 32) * (tileW + 2) + 1; f.art.v = (f.i >> 5) * (tileH + 2) + 1;
      f.art.tile = -1;
    }
  }
  // While a stone changes colour, keep the relief and draw just the changing face under it.
  function engrave(f, k) {
    const art = f.art, w = (f.w - 1.4) * f.s * k, h = (f.h - 1.5) * f.s * k;
    const settled = f.lit < 1 / 48 && abs(f.depth - f.layer) < 1 / 48;
    const solid = settled ? beds[f.layer].color : f.work && f.lit > 47 / 48 ? TONE.follow : null;
    const stamp = round(clamp(f.depth, 0, ages.length)) * 4 + (w > 52 && h > 19 ? 2 : 0) + (f.layer > 1 && w > 24 ? 1 : 0);
    if (art.tile === stamp && art.solid === solid) return;
    art.tile = stamp; art.solid = solid;
    print.setTransform(1, 0, 0, 1, 0, 0);
    print.clearRect(art.u - 1, art.v - 1, tileW + 2, tileH + 2);
    print.setTransform(tileW / 100, 0, 0, tileH / 100, art.u + tileW / 2, art.v + tileH / 2);
    if (solid) material(f, solid, false);
    facets(print, f, w, h);
  }
  function fill(p, color, ctx = c) { ctx.fillStyle = color; if (p) ctx.fill(p); else ctx.fill(); }
  // The same stone keeps its broken edges and grain as it changes beds.
  for (const f of files) {
    let seed = f.i + 71;
    const chip = (n) => (seed = seed * 16807 % 2147483647) % n;
    const a = [-48, -20 + chip(34)], b = [-42 + chip(15), -45 + chip(12)], d = [chip(42) - 24, -49 + chip(12)];
    const e = [28 + chip(15), -47 + chip(19)], g = [49, chip(28) - 19], h = [45 - chip(13), 27 + chip(13)];
    const j = [12 - chip(33), 49 - chip(9)], l = [-46 + chip(14), 42 - chip(18)], p = [32 - chip(11), -26 + chip(16)];
    const q = [-39 + chip(12), 15 + chip(11)], r = [27 + chip(9), 18 + chip(10)];
    f.target = { rank: f.i * 0.61803398875 % 1, x: 0, y: 0, w: 0, h: 0, a: 0, delay: 0, lag: 0 };
    f.art = {
      u: 0, v: 0, tile: -1, stamp: 0, solid: null, sprite: false,
      angle: 0, cos: 1, sin: 0, color: '', over: 0, face: '',
      rock: path(a, b, d, e, g, h, j, l),
      ridge: path(a, b, d, e, p, [chip(32) - 21, -18 - chip(12)], [-32, -13]),
      side: path(e, g, h, j, r, p),
      base: path(a, l, j, h, r, [-11 + chip(15), 33], q),
      vein: path([-34, 13], [chip(14), 3], [26, 7], [-11, 11]),
      dust: round(24 * (0.4 - min(0.35, bulk[f.i] / 97 + 0.025 * Math.log2(moves[f.i].length)))),
    };
    const dots = [];
    for (let j = 0; j < 10; j++) {
      const x = chip(55) - 29, y = chip(31) - 12;
      dots.push('M' + x + ',' + y + 'l' + (1 + chip(3)) + ' -2 1 3 -2 1Z');
    }
    f.art.grit = new Path2D(dots.join(''));
    f.w = f.h = f.depth = f.lift = f.lit = f.v_y = f.v_s = f.v_lift = 0;
  }
  const glints = new Path2D('M-34 -17l9 -3 7 3 -13 4Z M-31 -8l4 -2 2 4 -4 1Z M18 20l6 -4 -2 5 -5 2Z');
  const paints = new Map();
  const crests = beds.map((_, i) => {
    const strength = 1 - 0.64 * i / ages.length;
    const rim = (a) => '#f6ffd9' + round(a * strength).toString(16).padStart(2, '0');
    return ramp(-35, -47, 22, -8, rim(164), rim(83), rim(12));
  });
  const facet = ramp(-18, -45, 16, 45, '#f6ffd020', '#f6ffd000', '#1a0b2a4c');
  const belly = ramp(-20, 12, -14, 48, '#2b121d40', '#140d16b0', '#0d0a0bdc');
  function material(f, color, hot) {
    const art = f.art;
    if (color === art.color && art.over === f.lift) return;
    art.color = color; art.over = f.lift;
    const dust = hot ? 0 : art.dust;
    let palette = paints.get(color);
    if (!palette) paints.set(color, palette = []);
    const face = palette[dust] ??= blend(color, '#120f1a', dust / 24);
    art.face = f.lift ? blend(face, INK, f.lift * 0.35) : face;
  }
  function facets(ctx, f, width, height) {
    const art = f.art, broken = S.mode === 'break';
    if (ctx !== print || art.solid) fill(art.rock, art.face, ctx);
    if (!broken) fill(art.rock, facet, ctx);
    fill(art.side, '#1c152864', ctx);
    fill(art.ridge, broken ? art.color === LOW ? '#f6ffd90b' : '#f6ffd940' : crests[round(clamp(f.depth, 0, ages.length))], ctx);
    fill(art.base, broken ? '#0c0a0f8f' : belly, ctx);
    if (f.layer > 1 && width > 24) fill(art.vein, '#1c15285e', ctx);
    if (!broken && width > 52 && height > 19) {
      fill(art.grit, '#1a14262a', ctx);
      fill(glints, '#f6ffd964', ctx);
    }
  }
  function tone(f) {
    const base = mineral[round(clamp(f.depth, 0, beds.length - 1) * 24)], level = round(f.lit * 24);
    return !level ? base.tone : (base[S.mode][level] ??= blend(base.tone, TONE[S.mode], level / 24));
  }
  function stone(f, t, k, ctx = c) {
    const art = f.art, hot = S.mode === 'break', w = max(1, f.w - 1.4) * f.s, h = max(1, f.h - 1.5) * f.s;
    const color = hot ? S.dist[f.i] < 0 ? LOW : tint(f, t) : tone(f);
    material(f, color, hot);
    if (art.angle !== f.a) { art.angle = f.a; art.cos = cos(f.a); art.sin = sin(f.a); }
    const s = cam.ratio * k, a = art.cos * s, b = art.sin * s, x = f.x * s + cam.x * cam.ratio, y = f.y * s + cam.y * cam.ratio;
    const u = w / 100, v = h / 100;
    if (art.stamp === epoch) {
      ctx.setTransform(a * u, b * u, -b * v, a * v, x, y);
      fill(art.rock, '#141216', ctx);
    }
    ctx.setTransform(a * u, b * u, -b * v, a * v, x, y - f.lift * 5 * s);
    const tall = h * k, limit = f.lift || hot && f.i === S.file ? 32 : f.lit > 0.5 && tall < 33 ? 75 : 108;
    const details = f.s > 0.94 && tall > 18 && w * k > limit && color !== LOW;
    facets(ctx, f, w * k, tall);
    if (details && ctx === c) {
      c.setTransform(a, b, -b, a, x, y - f.lift * 5 * s);
      const ink = hot ? f.i === S.file ? BG : INK : f.lit > 0.5 || !f.layer ? '#1c0d18' : '#e6e6e6';
      const icon = min(21 / k, h * 0.62);
      font(13 / k, 620);
      const len = c.measureText(f.name).width, label = len + icon * 1.3 < w * 0.65 && tall > 19;
      c.globalAlpha = clamp(1 - Math.hypot(f.target.x - f.x, f.target.y - f.y) / 12);
      glyph(f.icon, label ? -len / 2 - icon * 0.15 : 0, 0, icon, ink);
      if (label) write(f.name, icon * 0.6, 4.5 / k, ink, 'center', ink === '#e6e6e6' ? 2.6 / k : 0);
      c.globalAlpha = 1;
    }
  }
  function ground(dt, broken) {
    for (const b of beds) {
      ease(b, 'y', b.top, dt); ease(b, 'h', b.height, dt);
      if (b.h < 1) continue;
      const i = beds.indexOf(b), depth = i / ages.length, soil = broken ? '#1b1b1b' : blend('#110f14', b.color, 0.33 - depth * 0.1);
      c.strokeStyle = broken ? LOW : blend(b.color, '#f6ffd0', i ? 0.16 : 0.5);
      c.lineWidth = i ? 2.3 : 3.8;
      let earth;
      if (b.y === b.top && b.h === b.height) {
        if (b.start !== b.y || b.end !== b.y + b.h || b.cut !== cuts) {
          b.start = b.y; b.end = b.y + b.h; b.cut = cuts;
          const a = cuts.map((p) => [p.x, p.y + p.scale * b.y]);
          b.earth = path(...a, ...cuts.map((p) => [p.x, p.y + p.scale * b.end]).reverse());
          b.seam = new Path2D('M' + a.join('L'));
        }
        earth = b.earth; c.stroke(b.seam);
      } else {
        c.beginPath();
        c.moveTo(cuts[0].x, cuts[0].y + cuts[0].scale * b.y);
        for (let j = 1; j <= 64; j++) { const p = cuts[j]; c.lineTo(p.x, p.y + p.scale * b.y); }
        c.stroke();
        for (let j = 64; j >= 0; j--) { const p = cuts[j]; c.lineTo(p.x, p.y + p.scale * (b.y + b.h)); }
      }
      fill(earth, soil);
      if (!broken) {
        c.imageSmoothingEnabled = false;
        fill(earth, dither(b.color + '40', 0.1 + depth * 0.17, i % 2 ? 1 : 2));
        c.imageSmoothingEnabled = true;
        fill(earth, sunlight);
      }
      const y = fold(left, b.y + min(24 / fit, b.h / 2));
      if (b.h * fit < 14) continue;
      const color = broken ? DIM : blend(b.color, INK, 0.55);
      font(14 / fit, 560);
      glyph(!i ? 'day' : i === ages.length ? 'fossil' : 'layers', 43 / fit, y, 18 / fit, color);
      write(words[i], 59 / fit, y + 4.8 / fit, color);
    }
  }

  start(picture);
})();
