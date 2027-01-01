/* Any project with tests: its files as a city at night. A test lights what it can load; the towers left dark are the ones no test was found to load. */
(() => {
  const LEG = 245, BASE = '#19181a';
  const typed = new Set(D.typed), runs = files.map(() => []);
  D.edges.forEach(([a, b], i) => { if (!typed.has(i)) runs[a].push(b); });
  const short = (path) => path.slice(path.lastIndexOf('/') + 1);
  const tests = [...D.tests.map(([path, aims]) => ({ path, name: short(path), aims, own: false })), ...D.own.map((i) => ({ path: files[i].path, name: files[i].name, aims: [i], own: true }))];
  /* What one test file loads, nearest first. Tests written inside a file light that file only. */
  function shine(test) {
    const dist = new Map(test.aims.map((i) => [i, 0])), from = new Map(), order = [...test.aims];
    if (!test.own) for (const f of order) for (const n of runs[f]) if (!dist.has(n)) { dist.set(n, dist.get(f) + 1); from.set(n, f); order.push(n); }
    return { dist, from, order, deep: dist.get(order[order.length - 1]) };
  }
  const seen = files.map(() => 0), near = files.map(() => -1);
  for (const t of tests) { t.light = shine(t); for (const [i, d] of t.light.dist) { seen[i]++; near[i] = near[i] < 0 ? d : Math.min(near[i], d); } }
  const dark = files.filter((f) => near[f.i] < 0).sort((a, b) => b.lines - a.lines), lit = files.length - dark.length;
  const longest = Math.max(1, ...files.map((f) => f.lines)), farthest = Math.max(0, ...near);
  // The whole city first, then the tests that light the most, one per folder before a second from the same one.
  const turn = new Map(), stops = [null, ...[...tests].sort((a, b) => b.light.order.length - a.light.order.length || a.path.localeCompare(b.path)).map((t) => { const k = t.path.slice(0, t.path.lastIndexOf('/')), n = turn.get(k) || 0; turn.set(k, n + 1); return [n, t]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1])];
  const quarters = D.areas.map((name, i) => ({ name, list: files.filter((f) => f.area === i).sort((a, b) => b.lines - a.lines) })).filter((q) => q.list.length).sort((a, b) => b.list.length - a.list.length);
  for (const list of [tests, files]) {
    const used = new Set(), repeated = new Set();
    for (const f of list) { if (used.has(f.name)) repeated.add(f.name); used.add(f.name); }
    for (const f of list) f.sign = repeated.has(f.name) ? f.path.split('/').slice(-2).join('/') : f.name;
  }
  let half, slope, top, line, since, opened, timer, at = 0, size = '', mode;
  const shades = new Map(), glass = new Map(), visible = [];
  let mist, fringe, asphalt;
  const sky = { x: 0, y: 0, a: 0 };
  for (const f of files) Object.assign(f, { power: 0, flow: 0, hot: 0, h: 0, v_s: 0, v_hot: 0 });

  /* Quarters share the ground by how many files they hold. */
  function share(list, x, y, w, h) {
    if (list.length === 1) { Object.assign(list[0], { gx: x, gy: y, gw: w, gh: h }); return; }
    const total = list.reduce((n, q) => n + q.need, 0);
    let k = 1, sum = list[0].need;
    while (k < list.length - 1 && sum + list[k].need / 2 < total / 2) sum += list[k++].need;
    const part = sum / total;
    if (w > h) { share(list.slice(0, k), x, y, w * part, h); share(list.slice(k), x + w * part, y, w * (1 - part), h); } else { share(list.slice(0, k), x, y, w, h * part); share(list.slice(k), x, y + h * part, w, h * (1 - part)); }
  }
  const ground = (x, y) => [W / 2 + (x - y) * half, top + (x + y) * slope];
  function arrange() {
    const next = VW + ':' + VH;
    if (size === next) return;
    size = next; resolution = 0; circuit = undefined;
    for (const q of quarters) q.need = q.list.length + 2.6 * Math.sqrt(q.list.length) + 1.4;
    const side = Math.sqrt(quarters.reduce((n, q) => n + q.need, 0)), low = Math.max(band()[1], 210 / fit), high = (VW <= 900 ? 144 : 187) / fit;
    const tall = Math.min(153, (low - high) * Math.min(0.27, 3.9 / side + 0.09));
    half = Math.min((W - 84) / 2, (low - high) * 1.38) / side;
    share(quarters, 0, 0, side, side);
    for (const q of quarters) {
      const w = q.gw - 0.75, h = q.gh - 0.75, n = q.list.length;
      let cols = Math.max(1, Math.round(Math.sqrt(n * w / h))), lot = 0;
      for (let k = Math.max(1, cols - 2); k <= cols + 2; k++) { const fits = Math.min(w / k, h / Math.ceil(n / k)); if (fits > lot) { lot = fits; q.cols = k; } }
      cols = q.cols;
      // Tall towers stand at the back, where they hide nothing.
      const lots = Array.from({ length: cols * Math.ceil(n / cols) }, (_, i) => [i % cols, Math.floor(i / cols)]).slice(0, n).sort((a, b) => a[0] + a[1] - b[0] - b[1]);
      const dx = w / cols, dy = h / Math.ceil(n / cols);
      q.list.forEach((f, i) => { f.gx = q.gx + 0.375 + (lots[i][0] + 0.5) * dx; f.gy = q.gy + 0.375 + (lots[i][1] + 0.5) * dy; f.half = Math.min(1.3, dx, dy) * 0.41 * half; f.r = 8 + Math.sqrt(f.lines / longest) * tall; });
    }
    // Fit the skyline, including the tallest roof in each quarter.
    slope = Math.min(half * 0.54, ...files.map((f) => (low - high - f.r - f.half / 2) / (2 * side - f.gx - f.gy)));
    top = low - 2 * side * slope;
    const horizon = top + side * slope * 0.55;
    asphalt = shape(ground(0, 0), ground(side, 0), ground(side, side), ground(0, side));
    mist = ramp(0, high * 0.55, 0, 2 * horizon - high * 0.55, '#111111', '#221a2abc', '#3c2a5298', '#1b1820e8', '#111111');
    fringe = ramp(0, 0, W, 0, '#111111de', '#11111120', '#11111100', '#11111120', '#111111de');
    line = [...files].sort((a, b) => a.gx + a.gy - b.gx - b.gy);
    for (const f of files) { [f.x, f.y] = ground(f.gx, f.gy); f.delay = 470 * (f.gx + f.gy) / (2 * side); build(f); }
    for (const q of quarters) {
      const x = q.gx + 0.19, y = q.gy + 0.19, w = q.gw - 0.38, h = q.gh - 0.38;
      const a = ground(x, y), b = ground(x + w, y), d = ground(x, y + h), e = ground(x + w, y + h);
      q.road = shape(a, b, e, d);
      const tone = hue(q.list[0]);
      q.paving = ramp(0, a[1], 0, e[1], blend(BASE, tone, 0.16), blend(BASE, tone, 0.05), '#151317');
      const streets = [], rows = Math.ceil(q.list.length / q.cols);
      for (let i = 1; i < q.cols; i++) {
        const u = x + 0.185 + (w - 0.37) * i / q.cols;
        streets.push('M' + ground(u, y) + 'L' + ground(u, y + h));
      }
      for (let i = 1; i < rows; i++) {
        const v = y + 0.185 + (h - 0.37) * i / rows;
        streets.push('M' + ground(x, v) + 'L' + ground(x + w, v));
      }
      q.streets = streets.length && new Path2D(streets.join(''));
      q.lip = shape(d, e, b, [b[0], b[1] + 4], [e[0], e[1] + 4], [d[0], d[1] + 4]);
    }
  }

  function heading() {
    const t = stops[at];
    if (!t) { title(dark.length ? `${plural(dark.length, 'file')} in the dark` : 'No file in the dark', `${plural(tests.length, 'file')} with tests can load <b style="color:${TONE.follow}">${lit.toLocaleString('en')}</b> of ${plural(files.length, 'file')}`); return; }
    const n = t.light.order.length;
    title(t.sign, t.own ? 'Tests written inside the file they check' : `Loads <b style="color:${TONE.follow}">${plural(n, 'file')}</b>, ${t.aims.length === n ? 'all' : t.aims.length.toLocaleString('en')} by its own imports`, t.path);
  }
  function hold(t) { at = stops.indexOf(t); S.mode = 'follow'; S.touring = S.playing = false; since = performance.now(); heading(); sync(); }

  const picture = {
    areas: true,
    find: 'Find a test or a file',
    label: `${D.name}: a city of ${plural(files.length, 'file')}, lit by the tests that can load each one. ${plural(dark.length, 'file')} stay dark. Use the search field or the arrow keys.`,
    items: () => tests.map((t) => ({ text: t.sign, icon: 'test', more: 'test', key: t.path.toLowerCase(), weight: t.light.order.length, go: () => hold(t) })),
    alive() {
      if (calm.matches || S.mode !== 'follow') return false;
      const age = performance.now() - since;
      if (age < duration()) return true;
      if (S.touring && !S.hover && !timer) timer = setTimeout(() => { timer = 0; wake(); }, duration() + (at ? 2400 : 3900) - age);
      return false;
    },
    broken() { const n = tests.filter((t) => t.light.dist.has(S.file)).length; return n ? `, and <b style="color:${INK}">${plural(n, 'test file')}</b> can load it` : ', and no test was found to load it'; },
    follow(by) {
      if (by || mode !== 'follow') since = performance.now();
      at = (at + by + stops.length) % stops.length; heading();
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      opened ??= t;
      mode = S.mode;
      if (mode !== 'follow' || !S.touring || calm.matches || S.hover || t - since < duration()) {
        if (timer) { clearTimeout(timer); timer = 0; }
      } else if (t - since >= duration() + (at ? 2400 : 3900)) picture.follow(1);
      const test = mode === 'follow' && stops[at], passed = calm.matches ? Infinity : t - since, hover = files[S.hover?.file];
      const k = fit * S.cam.k, left = -S.cam.x / k, high = -S.cam.y / k;
      const ratio = Math.min(2, devicePixelRatio || 1);
      if (mode !== 'break') {
        c.save(); c.setTransform(ratio * fit, 0, 0, ratio * fit, 0, 0);
        c.imageSmoothingEnabled = false;
        c.fillStyle = dither('#6b4a86', 0.25, 1); c.fillRect(0, 0, W, H);
        c.fillStyle = mist; c.fillRect(0, 0, W, H);
        c.fillStyle = fringe; c.fillRect(0, 0, W, H);
        c.restore();
        fill(c, asphalt, '#0f0e11');
      }
      for (const q of quarters) {
        const tone = mode === 'break' || S.area >= 0 && q.list[0].area !== S.area ? LOW : hue(q.list[0]);
        fill(c, q.road, tone === LOW ? BASE : q.paving); fill(c, q.lip, blend(BASE, tone, 0.32));
        if (q.streets && half * k > 25) { c.lineWidth = half * 0.049; c.strokeStyle = '#161415'; c.stroke(q.streets); }
      }
      // Reflections fall on the pavement, never over an unlit neighbour.
      if (test !== circuit) {
        circuit = test;
        for (const f of line) {
          const a = f.art;
          a.d = test ? test.light.dist.get(f.i) : near[f.i];
          a.falloff = a.d > 0 ? 0.91 ** a.d : 1;
        }
      }
      visible.length = 0; spare = 48; pack(k, ratio * k);
      c.save(); c.scale(1, 0.46);
      for (const f of line) {
        const d = f.art.d, start = test ? 380 : 470 + f.delay;
        const active = mode === 'follow' && d >= 0 && passed >= start + d * LEG;
        const beside = hover && (hover === f || hover.uses.includes(f.i) || hover.usedBy.includes(f.i));
        const base = active && !test ? 1 : 0, flow = active && test ? 1 : 0;
        if (base !== f.power) ease(f, 'power', base, dt, test ? 14 : 7);
        if (flow !== f.flow) ease(f, 'flow', flow, dt, active ? 7 : 13);
        if (beside || f.hot || f.v_hot) spring(f, 'hot', hover === f ? 1 : beside ? 0.35 : 0, dt);
        const height = alive(f) && (calm.matches || t - opened >= f.delay) ? f.r : 0;
        if (height !== f.s || f.v_s) spring(f, 's', height, dt, 150, 19);
        f.h = f.hot ? f.s + f.hot * Math.min(f.s * 0.4, 9) : f.s;
        if (f.h < 0.3 || f.x + f.half < left || f.x - f.half > left + W / S.cam.k ||
            f.y + f.half < high || f.y - f.h - f.half > high + H / S.cam.k) continue;
        prepare(f, t, test, k, ratio * k); visible.push(f);
        if (mode === 'follow' && (S.area < 0 || f.area === S.area)) {
          const on = Math.max(f.power, f.flow), direct = test && d === 0;
          if (on > 0.05 && (f.half * k > 9 || direct || f.hot > 0.5))
            light(f.x, f.y / 0.46 + f.half * 0.6, f.half * (direct ? 3.6 : 2.35), '#f2e36a', on * (direct ? 0.64 : 0.22 + 0.13 * f.flow));
        }
      }
      skyline(k, ratio * k, ratio * S.cam.x, ratio * S.cam.y);
      c.restore();
      const free = placer();
      cables(test, passed, t, dt, free, hover);
      names(test, passed, t, k, free);
    },
    pick(x, y) {
      for (let j = line.length - 1; j >= 0; j--) {
        const f = line[j], edge = (f.half - Math.abs(x - f.x)) * 0.46;
        if (f.h < 0.5 || edge < 0 || y > f.y + edge || y < f.y - f.h - edge) continue;
        return { ...about(f), key: 'f' + f.i, x: f.x, y: f.y - f.h, more: `${plural(f.lines, 'line')}, ${seen[f.i] ? 'loaded by ' + plural(seen[f.i], 'test file') : 'no test found'}` };
      }
      return null;
    },
  };
  const duration = () => at ? 1150 + stops[at].light.deep * LEG : 1700 + farthest * LEG;
  const shape = (...p) => new Path2D('M' + p.join('L') + 'Z');
  function fill(ctx, path, color) { ctx.fillStyle = color; ctx.fill(path); }

  /* Fixed geometry in tower coordinates. Keep one pane per test where space permits. */
  function build(f) {
    const w = f.half, h = f.r, r = w * 0.46, lip = Math.min(3, w * 0.16);
    const face = (x) => shape([x, -h], [0, r - h], [0, r], [x, 0]);
    const height = 2 * Math.round(h / 2), width = Math.round(w);
    if (!shades.has(height)) shades.set(height, {
      shade: ramp(0, -height, 0, 4, '#ffffff36', '#170e1500', '#0806099c'),
      lamp: ramp(0, -height, 0, 4, '#fffde0', '#f6ea78', '#d8cf4c'),
    });
    if (!glass.has(width)) glass.set(width, ramp(-width, 0, width, 0, '#ffffff85', '#ffffff00', '#31182144'));
    const { shade, lamp } = shades.get(height);
    const a = f.art = {
      west: face(-w), east: face(w), shade, lamp, glint: glass.get(width),
      front: shape([-w, -h], [0, r - h], [w, -h], [w, 0], [0, r], [-w, 0]),
      shadow: shape([-w, 0], [0, -r], [w * 1.45, 0], [w * 0.45, r * 1.45], [0, r * 1.45]),
      roof: shape([-w, -h], [0, -h - r], [w, -h], [0, r - h]),
      edge: shape([-w, -h], [0, r - h], [w, -h], [w, lip - h], [0, r + lip - h], [-w, lip - h]),
      glass: [], lamps: [], cell: null, cached: false, walls: null,
      d: -1, falloff: 1, distance: -1, mode: '', test: false, areaOn: -1, bright: 0, age: 0, hover: 0,
      on: 0, power: 0, flood: false,
    };
    const cols = clamp(Math.floor(w / 5), 1, 5), rows = Math.max(1, Math.floor((h - lip) / clamp(w * 0.35, 4, 8)));
    const pitch = (h - lip - 1) / rows, step = w / cols, count = rows * cols * 2, want = Math.min(count, seen[f.i]);
    let unlit = '', powered = '';
    f.labelScale = 0;
    for (let i = 0; i < count; i++) {
      const j = i ^ (f.i & 1), side = j % 2 ? 1 : -1, row = Math.floor(j / (2 * cols));
      const x = (0.21 + (j >> 1) % cols) * step, b = x + step * 0.58;
      const y = r - h + lip + (row + 0.2) * pitch;
      const pane = `M${x * side},${y - x * 0.46}L${b * side},${y - b * 0.46}v${pitch * 0.53}L${x * side},${y - x * 0.46 + pitch * 0.53}Z`;
      unlit += pane;
      if (Math.ceil((i + 1) * want / count) > Math.ceil(i * want / count)) powered += pane;
      if ((i + 1) % (2 * cols) === 0) {
        a.glass.push(new Path2D(unlit));
        if (want) a.lamps.push(new Path2D(powered));
      }
    }
  }

  // Store small towers separately on one transparent layer. They can overlap, so even the
  // ones at rest must be composited in street order. Large roofs carry a live vector icon.
  const layer = document.createElement('canvas'), ink = layer.getContext('2d'), tones = D.areas.map(() => []);
  let resolution = 0, zoom = 0, spare = 0, circuit;
  function pack(k, s) {
    if (S.cam.k !== S.to.k || resolution === s && zoom === k) return;
    resolution = s; zoom = k;
    let u = 0, v = 0, row = 0;
    for (const f of [...line].sort((a, b) => b.r - a.r)) {
      const a = f.art, w = f.half, shade = w * k > 8 ? 1.45 : 1;
      a.cell = null;
      if (w * k >= 14) continue;
      const x = Math.floor((f.x - w) * s) - 1, y = Math.floor((f.y - f.r - w * 0.46) * s) - 1;
      const width = Math.ceil((f.x + w * shade) * s) + 1 - x;
      const height = Math.ceil((f.y + w * 0.46 * shade) * s) + 1 - y;
      if (u + width > 2048) { u = 0; v += row; row = 0; }
      if (v + height > 4096) continue; // Limit the layer to 32 MiB. Paint the rest directly.
      a.cell = { u, v, x, y, width, height, walls: null };
      u += width; row = Math.max(row, height);
    }
    layer.width = v ? 2048 : u; layer.height = v + row;
  }

  function colors(f, t, test, level, age) {
    const broken = mode === 'break', muted = S.area >= 0 && S.area !== f.area;
    const table = mode === 'follow' && !f.hot && tones[f.area], key = level + (test ? 49 : 0) + (muted ? 98 : 0);
    if (table && table[key]) return table[key];
    let color = paint(f, t, 1);
    if (test) color = blend('#4b4a4d', color, 0.25 + level / 48 * 0.75);
    color = blend(color, INK, f.hot * 0.65);
    const sun = broken ? 0.63 : mode === 'grow' ? 0.33 + age * 0.45 : 0.19 + level / 48 * 0.27;
    const walls = {
      left: blend(BASE, color, sun), right: blend('#100f11', color, sun * 0.57),
      trim: blend(BASE, color, 0.81), cap: blend(BASE, color, broken ? 1 : mode === 'grow' ? 0.7 + age : 0.31 + level / 48 * 0.69),
    };
    if (table) table[key] = walls;
    return walls;
  }

  function prepare(f, t, test, k, s) {
    const a = f.art, on = Math.max(f.power, f.flow), broken = mode === 'break', dist = broken ? S.dist[f.i] : -1;
    const age = broken ? heat(f.i, t) : mode === 'grow' ? Math.round(fresh(f) * 48) / 48 : 0;
    const power = mode === 'follow' ? on * a.falloff : 0, level = Math.round(power * 48);
    if (a.distance !== dist || a.mode !== mode || a.test !== !!test || a.areaOn !== S.area || a.bright !== level || a.age !== age || a.hover !== f.hot) {
      a.distance = dist; a.mode = mode; a.test = !!test; a.areaOn = S.area; a.bright = level; a.age = age; a.hover = f.hot;
      a.walls = colors(f, t, test, level, age);
    }
    a.on = on; a.power = power; a.flood = mode === 'follow' && f.flow > f.power;
    const cell = a.cell;
    a.cached = cell && resolution === s && zoom === k && !f.hot &&
      (mode === 'follow' ? !on || on === 1 : !age || broken && age === 1);
    if (!a.cached || cell.walls === a.walls && cell.power === power && cell.flood === a.flood) return;
    if (!spare) { a.cached = false; return; } // Hundreds can settle at once: store some per frame, paint the rest.
    spare--;
    ink.setTransform(1, 0, 0, 1, 0, 0);
    ink.clearRect(cell.u, cell.v, cell.width, cell.height);
    ink.setTransform(s, 0, 0, s, cell.u + f.x * s - cell.x, cell.v + f.y * s - cell.y);
    tower(f, k, ink);
    cell.walls = a.walls; cell.power = power; cell.flood = a.flood;
  }

  function skyline(k, s, dx, dy) {
    let flat = false;
    for (const f of visible) {
      const a = f.art, rise = f.h / f.r;
      if (a.cached) {
        if (!flat) { c.setTransform(1, 0, 0, 1, dx, dy); flat = true; }
        const p = a.cell, y = rise === 1 ? p.y : f.y * s * (1 - rise) + p.y * rise;
        c.drawImage(layer, p.u, p.v, p.width, p.height, p.x, y, p.width, p.height * rise);
      } else {
        flat = false;
        c.setTransform(s, 0, 0, s * rise, f.x * s + dx, f.y * s + dy);
        tower(f, k, c);
      }
    }
  }

  function tower(f, k, ctx) {
    const a = f.art, w = f.half, h = f.r, broken = mode === 'break', quiet = broken && a.distance < 0;
    const { on, power, walls } = a;
    if (w * k > 8) fill(ctx, a.shadow, broken ? '#0e0d0e' : '#0e0d0eab');
    fill(ctx, a.west, walls.left);
    fill(ctx, a.east, walls.right);
    if (!broken) fill(ctx, a.front, a.shade);
    if (!quiet && w * k > 6) fill(ctx, a.glass.at(-1), '#141315');
    if (mode === 'follow' && on > 0.01 && a.lamps.length) {
      ctx.globalAlpha = (0.42 * on + 0.58 * power) * (S.area < 0 || f.area === S.area ? 1 : 0.2);
      const panes = a.flood ? a.glass : a.lamps;
      const pane = panes[Math.ceil(panes.length * on) - 1];
      if (w * k > 10) { ctx.strokeStyle = '#f2e36a4a'; ctx.lineWidth = 2.1; ctx.stroke(pane); }
      fill(ctx, pane, a.lamp);
      ctx.globalAlpha = 1;
    }
    fill(ctx, a.edge, walls.trim); fill(ctx, a.roof, walls.cap);
    if (!broken && w * k > 8) fill(ctx, a.roof, a.glint);
    if (!quiet && w * k >= 14 && f.h > h * 0.8) {
      ctx.translate(0, -h); ctx.scale(1, 0.75);
      glyph(f.icon, 0, 0, w * 0.85, broken ? BASE : blend('#c9c9c9', BASE, on || fresh(f)));
    }
  }

  /* The flask feeds only direct imports. Keep the route under the pointer after the pulse has passed. */
  function cables(test, passed, t, dt, free, hover) {
    const broken = mode === 'break', route = new Set(), reach = test && test.light;
    const parent = (i) => broken ? S.from[i] : reach.from.get(i);
    const k = fit * S.cam.k;
    if (test) {
      let x = test.aims.reduce((sum, i) => sum + files[i].x, 0) / test.aims.length;
      const ceiling = (VW <= 900 ? 151 : 193) / fit;
      let high = H / 2;
      for (const f of line) if (Math.abs(x - f.x) < 50) high = Math.min(high, f.y - f.r - f.half / 2 - 84);
      if (high < ceiling) {
        const side = x < W / 2 ? -1 : 1;
        for (const f of line) if (f.y - f.r - f.half / 2 < ceiling + 40) x = side * Math.max(side * x, side * f.x + f.half + 38);
        high = ceiling;
      }
      if (!sky.a) { sky.x = x; sky.y = high - 42; }
      spring(sky, 'x', x, dt); spring(sky, 'y', high, dt);
    }
    ease(sky, 'a', test ? 1 : 0, dt, 13);
    if (sky.a > 0) {
      free(sky.x - 19, sky.y - 19, sky.x + 19, sky.y + (test ? 80 : 19));
      if (test) light(sky.x, sky.y + 3, 62, TONE.follow, sky.a * 0.36);
      c.globalAlpha = sky.a; glyph('test', sky.x, sky.y, 32, TONE.follow); c.globalAlpha = 1;
    }
    if (!test && !broken) return;
    if (hover) for (let i = hover.i; i >= 0; i = parent(i)) route.add(i);
    const many = (test ? reach.order.length : files.length) > 110;
    for (const f of line) {
      const d = broken ? S.dist[f.i] : f.art.d;
      if (!(d >= 0) || broken && !d) continue;
      const g = d && files[parent(f.i)], focus = route.has(f.i) || hover && g === hover;
      const step = broken ? (t - S.waveAt) / STEP - d + 1 : d ? (passed - 380) / LEG - d + 1 : passed / 380;
      const age = calm.matches ? Infinity : step;
      if (age <= 0 || age > 3 && many && d > 1 && !focus) continue;
      const x = g ? g.x : sky.x, y = g ? g.y - g.h : sky.y + 14;
      const a = f.x, b = f.y - f.h, sag = Math.min(65, 9 + Math.abs(a - x) * 0.1);
      const wire = g ? [x, y, mix(x, a, 0.28), y + sag, mix(x, a, 0.74), b + sag, a, b] : drop(x, y, a, b);
      const rest = !d ? 0.9 : many ? d === 1 ? 0.28 : 0 : 0.2;
      c.globalAlpha = focus ? 0.94 : mix(many && d > 1 ? 0.31 : 0.92, rest, clamp((age - 1) / 2));
      if (!broken && age < 1 && (focus || d < 2)) light(...along(wire, age), 17, TONE.follow, 0.49);
      run(wire, clamp(age), broken ? TONE.break : TONE.follow, (focus || !d ? 2.1 : 1.2) / Math.sqrt(k));
    }
    c.globalAlpha = 1;
  }

  function names(test, passed, t, k, free) {
    const broken = mode === 'break';
    if (mode === 'grow') return;
    const list = broken ? [S.file, ...files[S.file].usedBy] : test ? test.light.order : dark.map((f) => f.i);
    const scale = 1 / k, high = ((VW <= 900 ? 141 : 175) - S.cam.y) * scale;
    let shown = 0;
    for (const i of list.slice(0, 50)) {
      const f = files[i], main = broken && i === S.file, x = f.x, y = f.y - f.h - f.half * 0.46;
      const age = broken ? heat(i, t) : test ? f.flow : clamp((passed - 710 - f.delay) / 360);
      if (!age || S.area >= 0 && !broken && S.area !== f.area || S.hover?.file === i) continue;
      font((main ? 16 : 14) * scale, main ? 670 : 560);
      const w = (c.measureText(f.sign).width + 30 * scale) / 2, a = x - w, b = x + w;
      if (a * k + S.cam.x < 20 || b * k + S.cam.x > VW - 20) continue;
      if (f.labelScale !== k || f.labelWidth !== w) {
        f.labelScale = k; f.labelWidth = w;
        const roof = f.y - f.r - f.half * 0.46;
        f.space = [11, 38, 68, 98].filter((rise) => !line.some((g) => {
          if (g === f || g.x + g.half < a || g.x - g.half > b || g.y + g.half / 2 < roof - (rise + 16) * scale) return false;
          const stem = Math.abs(x - g.x) < g.half + 2 * scale;
          return g.y - g.r - g.half / 2 < roof - (stem ? 0 : rise - 5) * scale;
        }));
      }
      for (const rise of main ? [11] : f.space) {
        const py = y - rise * scale, y0 = py - 16 * scale, y1 = py + 5 * scale;
        if (y0 < high || y1 * k + S.cam.y > VH - 95) continue;
        if (!free(a, y0, b, y)) continue;
        const color = broken ? main ? INK : '#ff8fa6' : test ? '#f9f0a6' : INK;
        c.globalAlpha = age;
        if (rise > 11) { c.fillStyle = blend(color, BASE, 0.4); c.fillRect(x - 0.5 * scale, y1, scale, y - y1 - 2 * scale); }
        glyph(main ? 'break' : broken || test ? f.icon : 'dark', a + 8 * scale, py - 5 * scale, 15 * scale, broken || test ? color : hue(f));
        write(f.sign, a + 19 * scale, py, color, 'left', 4 * scale);
        c.globalAlpha = 1; shown++; break;
      }
      if (shown >= 7) break;
    }
  }

  start(picture);
})();
