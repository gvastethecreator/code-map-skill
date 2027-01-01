/* A frame turns clockwise. The files it depends on sit inside, the rest outside. */
(() => {
  const TAU = Math.PI * 2, START = -Math.PI / 2, GAP = 0.054;
  const colors = { keys: HUES[4], physics: HUES[0], camera: HUES[6], light: HUES[1], audio: HUES[3],
    image: HUES[5], screen: HUES[2], network: HUES[7], data: HUES[9], clock: HUES[8] };
  // A file can handle several systems. A named call is stronger evidence than its folder.
  function system(f, call = '') {
    if (/light(ing)?$|shadow|shader|bloom/i.test(call)) return 'light';
    if (/camera|^chase\.|^director\./i.test(call)) return 'camera';
    if (/^draw|\.draw|^ctx\.|render|\.paint$/i.test(call)) return 'image';
    if (/^input\.|touch|^keys|^cursor\./i.test(call)) return 'keys';
    if (/audio|music|sound|voice/i.test(call)) return 'audio';
    const path = f.path.toLowerCase();
    if (/light(ing)?[./]|shader|glsl|wgsl|shadow/.test(path)) return 'light';
    if (/camera\//.test(path)) return 'camera';
    if (/input\/|keyboard|controls|touchpad/.test(path)) return 'keys';
    if (/physics|collision|\/drive\/|[\/]contact\.|landing\.|impulse|vehicle\.|traction/.test(path)) return 'physics';
    if (/audio\/|music(track)?[./]|sound/.test(path)) return 'audio';
    if (/\/net\/|network/.test(path)) return 'network';
    if (/render\/|canvas|sprites|backplate|texture|mesh\./.test(path)) return 'image';
    if (/\/ui\/|\/hud[./]/.test(path)) return 'screen';
    if (/\/data\/|store\.|catalog\./.test(path)) return 'data';
    if (/watchdog|clock|meter\./.test(path)) return 'clock';
    return f.icon;
  }

  const total = D.screens.length, steps = [];
  for (const f of files) {
    f.symbol = system(f);
    f.ink = colors[f.symbol] || blend(SAND, hue(f), 0.55);
    f.distant = blend('#4e4e4e', f.ink, 0.23); f.near = blend('#5f5f5f', f.ink, 0.68);
    f.lit = f.hot = 0;
  }
  for (const [file, calls, screens, when, phase] of D.steps) {
    let s;
    for (const [name, line] of calls) {
      const icon = system(files[file], name);
      if (!s || s.icon !== icon) {
        s = { i: steps.length, file, calls: [], screens: new Set(screens), when, phase, icon, color: colors[icon] || SAND,
          angle: START, width: 0, on: 0, glow: 0, hot: 0, label: 0, lift: 0, more: [] };
        steps.push(s);
      }
      s.calls.push([name, line]);
    }
  }
  const kindOf = (s) => !total || s.screens.size === total ? 0 : s.screens.size <= Math.max(1, total / 3) ? 2 : 1;
  const longest = Math.max(1, ...files.map((f) => f.lines));
  let stages = [], R = 0, cxx = 0, cyy = 0, screen = 0, shown = [], inside = new Map(), outside = [], links = [], core = [];
  let hand = START, held = null, detail, launch, pause, beat = 0, elapsed = 0, edge = 0, rail, zoom;
  let sweep, lens, beam, rim, dial, network, resting, centers;
  const delta = (a) => Math.atan2(Math.sin(a), Math.cos(a));
  const buttons = [], moves = D.moves.map(([a, b]) => ({ a, b, active: 0 }));
  if (total) {
    // Start with the screen that runs the most files.
    let most = -1;
    D.screens.forEach((_, i) => { const n = new Set(steps.filter((s) => s.screens.has(i)).map((s) => s.file)).size; if (n > most) { most = n; screen = i; } });
  }
  const dot = (f) => 1.7 + Math.sqrt(f.lines / longest) * Math.min(21, R / 14);

  function arrange() {
    shown = [];
    // Within a phase, name a file at its first call for each system.
    const marks = new Map();
    for (const s of steps) {
      s.active = false;
      if (total && !s.screens.has(screen)) continue;
      const key = s.phase + ':' + s.file + ':' + s.icon, last = shown[shown.length - 1];
      const same = s.phase ? marks.get(key) : last && last.file === s.file && last.icon === s.icon && last;
      if (same) { same.more.push(s); continue; }
      s.active = true; s.more = [];
      marks.set(key, s); shown.push(s);
    }
    stages = [];
    const share = (TAU - GAP * 2) / (shown.length || 1);
    shown.forEach((s, i) => {
      s.inscribe = !i || shown[i - 1].icon !== s.icon || shown[i - 1].phase !== s.phase;
      s.depth = 18 + Math.sqrt(files[s.file].lines / longest) * 30;
      s.face = blend('#424242', s.color, [0.65, 0.84, 1][kindOf(s)]);
      s.textColor = blend('#a8a8a8', s.color, [0.25, 0.52, 0.85][kindOf(s)]);
      s.share = share; s.target = START + GAP + (i + 0.5) * share;
      s.span = 0.13 + Math.min(0.12, (s.more.length + s.calls.length - 1) * 0.035);
      const last = stages[stages.length - 1];
      if (last && last.phase === s.phase) last.list.push(s);
      else { s.span += 0.14; stages.push({ phase: s.phase, name: D.stages[s.phase], list: [s] }); }
    });
    stages = stages.filter((e) => e.name && e.list.length > 1);
    hand = START + ((hand - START) % TAU + TAU) % TAU;
    beat = Math.max(0, shown.findIndex((s) => hand <= s.target + share / 2));
    elapsed = shown.length ? clamp(0.5 + (hand - shown[beat].target) / share) * shown[beat].span : 0;
    zoom = 0;
    const onRing = new Map();
    for (const s of shown) if (!onRing.has(s.file)) onRing.set(s.file, s);
    inside = new Map(); links = [];
    let level = [...onRing.keys()];
    const depth = new Map(level.map((i) => [i, 0]));
    while (level.length) {
      const next = [];
      for (const i of level) for (const n of files[i].uses) {
        if (n === D.loop[0]) continue;
        if (!depth.has(n)) { depth.set(n, depth.get(i) + 1); inside.set(n, [0, 0]); next.push(n); }
        links.push([i, n]);
      }
      level = next;
    }
    const direction = (i) => { const s = onRing.get(i); if (s) return [Math.cos(s.target), Math.sin(s.target)]; const v = inside.get(i) || [0, 0], n = Math.hypot(v[0], v[1]) || 1; return [v[0] / n, v[1] / n]; };
    for (const [i, n] of links) if (inside.has(n) && depth.get(i) < depth.get(n)) { const d = direction(i), v = inside.get(n); v[0] += d[0]; v[1] += d[1]; }
    const lean = new Map([...inside.keys()].map((i) => [i, 0]));
    for (const [, n] of links) if (lean.has(n)) lean.set(n, lean.get(n) + 1);
    const top = Math.max(2, ...lean.values());
    const list = [...inside.keys()].map((i) => {
      const d = direction(i), far = R * 0.87 * (1 - Math.pow(Math.log(lean.get(i) + 0.6) / Math.log(top + 0.6), 0.85) * 0.97);
      return { f: files[i], x: d[0] * far, y: d[1] * far, r: dot(files[i]) + 1.1, lean: lean.get(i) };
    });
    settle(list);
    for (const { f, x, y } of list) { f.tx = x; f.ty = y; f.ts = dot(f); f.where = 'in'; }
    core = [...list].sort((a, b) => b.lean - a.lean).slice(0, 9).map((p) => p.f);
    outside = files.filter((f) => !inside.has(f.i) && !onRing.has(f.i) && f.i !== D.loop[0]).sort((a, b) => a.area - b.area || a.i - b.i);
    place(onRing);
    cache(share);
  }

  function settle(list) {
    const cell = 24;
    for (let round = 0; round < 46; round++) {
      const grid = new Map();
      for (const p of list) { const key = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell); if (!grid.has(key)) grid.set(key, []); grid.get(key).push(p); }
      for (const p of list) {
        const gx = Math.floor(p.x / cell), gy = Math.floor(p.y / cell);
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const q of grid.get(gx + a + ',' + (gy + b)) || []) {
          if (q === p) continue;
          let dx = p.x - q.x, dy = p.y - q.y, d = Math.hypot(dx, dy);
          const need = p.r + q.r;
          if (d >= need) continue;
          if (d < 0.01) { dx = Math.cos(p.f.i); dy = Math.sin(p.f.i); d = 1; }
          const push = (need - d) / d * 0.34;
          p.x += dx * push; p.y += dy * push; q.x -= dx * push; q.y -= dy * push;
        }
        const far = Math.hypot(p.x, p.y), edge = R - 68 - p.r;
        if (far > edge) { p.x *= edge / far; p.y *= edge / far; }
      }
    }
  }

  function place(onRing) {
    const loop = files[D.loop[0]];
    loop.tx = loop.ts = 0; loop.ty = -R; loop.where = 'loop';
    for (const [i, s] of onRing) {
      const f = files[i];
      f.tx = Math.cos(s.target) * (R - 12); f.ty = Math.sin(s.target) * (R - 12); f.ts = 0; f.where = 'ring';
    }
    const far = R + 14, size = Math.min(1.4, far * 2.1 / outside.length);
    outside.forEach((f, i) => {
      const a = START + (i + 0.5) / outside.length * TAU;
      f.tx = Math.cos(a) * far; f.ty = Math.sin(a) * far; f.ts = size; f.where = 'out';
    });
  }

  function heading() {
    if (S.mode !== 'follow') return;
    if (held) {
      const { name, line, when } = detail, f = files[held.file];
      const test = when ? ' if ' + when.replace(/&/g, '&amp;').replace(/</g, '&lt;') : '';
      title(name, f.name + ' · line ' + line + test, f.path + ':' + line);
      return;
    }
    const reach = new Set(shown.map((s) => s.file));
    const every = new Set(shown.filter((s) => !kindOf(s)).map((s) => s.file)).size;
    title(total ? D.screens[screen] : D.loop[1], plural(reach.size, 'file') + ' per frame' + (total ? ', ' + every + ' on every screen' : ''));
  }

  function hold(s, name, line, when) {
    held = s;
    if (s) {
      S.touring = false;
      detail = { name: name || s.calls[0][0], line: line ?? s.calls[0][1], when: when ?? s.when };
    }
    zoom = 0; heading(); wake();
  }
  function show(i) {
    S.playing = false;
    if (S.mode !== 'break') S.mode = 'follow';
    if (screen !== i) { screen = i; held = null; arrange(); }
    if (pause) { clearTimeout(pause); pause = null; }
    heading(); sync();
  }

  if (total) {
    const list = document.createElement('ul');
    list.id = 'screens';
    D.screens.forEach((name, i) => {
      const li = document.createElement('li'), b = document.createElement('button');
      b.textContent = name; b.onclick = () => show(i);
      li.append(b); list.append(li); buttons.push(b);
    });
    document.body.append(list);
  }

  const picture = {
    find: 'Find a call or a file',
    label: `${D.name}: one frame of the game loop. Calls run clockwise from the top. Use the screen list, the search field or the arrow keys.`,
    items() {
      const calls = new Map();
      for (const s of steps) for (const [name] of s.calls) {
        const key = s.file + ':' + name;
        if (calls.has(key)) continue;
        const f = files[s.file];
        calls.set(key, { text: name, icon: s.icon, more: f.name, key: (name + ' ' + f.path).toLowerCase(), go() {
          S.mode = 'follow'; S.playing = false;
          const match = (a) => a.file === s.file && a.calls.some((c) => c[0] === name);
          if (total && !steps.some((a) => match(a) && a.screens.has(screen))) { screen = [...s.screens][0]; arrange(); }
          const m = shown.find((a) => match(a) || a.more.some(match));
          const src = [m, ...m.more].find(match);
          hold(m, name, src.calls.find((c) => c[0] === name)[1], src.when); sync();
        } });
      }
      return [...D.screens.map((text, i) => ({ text, more: 'screen', icon: 'screen', key: text.toLowerCase(), go: () => show(i) })), ...calls.values()];
    },
    alive: () => !calm.matches && S.mode === 'follow' && S.touring && !held && !pause && !S.hover && shown.length > 0,
    broken(found) {
      if (!total) return '';
      const hit = D.screens.map((_, i) => steps.some((s) => s.screens.has(i) && found.dist[s.file] >= 0));
      buttons.forEach((b, i) => { b.dataset.hit = hit[i] ? '1' : ''; });
      const n = hit.filter(Boolean).length;
      return n ? ` on <b style="color:${TONE.break}">${n === total ? 'every screen' : plural(n, 'screen')}</b>` : '';
    },
    sync() { buttons.forEach((b, i) => { b.setAttribute('aria-pressed', String(i === screen)); if (S.mode !== 'break') b.dataset.hit = ''; }); },
    follow(step) {
      if (step && shown.length) { const i = held ? shown.indexOf(held) + step : step > 0 ? 0 : shown.length - 1; hold(shown[(i + shown.length) % shown.length]); return; }
      held = null; zoom = 0;
      if (R) heading();
    },
    layout() {
      if (!W) return;
      const narrow = VW <= 900;
      edge = 0;
      centers = buttons.map((b) => {
        const r = b.getBoundingClientRect(); edge = Math.max(edge, r.right);
        return (r.top + r.bottom) / 2;
      });
      rail = buttons.length ? (edge + (narrow ? 16 : 108)) / fit : 24;
      const top = narrow ? 136 / fit : 44;
      const bottom = H - (narrow ? 142 / fit : 114);
      const size = Math.min((bottom - top) / 2, (W - rail) * 0.315);
      cxx = (rail + W - 20) / 2; cyy = (top + bottom) / 2;
      $('header').style.maxWidth = narrow ? '' : Math.floor(Math.min(W * 0.32, cxx - size - 40) * fit) + 'px';
      if (Math.abs(size - R) > 0.5 || !shown.length) {
        R = size;
        sweep = [0.59, 0.48, 0.37, 0.26, 0.15].map((d) => new Path2D(wedge(START - 0.23, START, R, R * d)));
        beam = ramp(0, -R, 0, -R * 0.42, TONE.follow + '54', TONE.follow + '19', TONE.follow + '00');
        lens = c.createRadialGradient(0, 0, 0, 0, 0, R);
        for (const [d, color] of [[29, '#0b10085e'], [18, '#1d280916'], [9, '#ffffff09'], [1.5, '#f6ffd954'], [1, '#f6ffd9aa']])
          lens.addColorStop(clamp(1 - d / R), color);
        arrange(); heading();
      }
      if (launch === undefined) launch = performance.now();
      zoom = 0;
    },
    over: changes,
    side: () => buttons.length ? rail * fit : 0,
    draw(t, dt) {
      const follow = S.mode === 'follow', quiet = calm.matches;
      const age = quiet ? Infinity : t - launch;
      if (pause && (!follow || !S.touring || held || quiet)) { clearTimeout(pause); pause = null; }
      if (held && follow) {
        const d = delta(held.target - hand);
        if (quiet || Math.abs(d) < 0.0006) hand = held.target;
        else { hand += d * (1 - Math.exp(-13 * dt)); moving = true; }
        beat = shown.indexOf(held); elapsed = held.span / 2;
      } else if (age > 540 && picture.alive()) advance(dt);
      const over = S.hover?.step, due = follow && (held || (!quiet && !pause && shown[beat]));
      const k = Math.max(0.5, Math.min(3, Math.round(S.cam.k * fit * 4) / 4));
      if (zoom !== k) { zoom = k; slots(); }
      for (const m of moves) ease(m, 'active', follow && m.a === screen ? 1 : 0, dt);
      resting = follow;
      for (const s of steps) {
        const on = s.active && alive(files[s.file]);
        if (!on && !s.on) continue;
        const entered = age > 360 * (s.target - START) / TAU;
        if (s.active) {
          if (!s.on) s.angle = s.target;
          if (s.angle !== s.target) ease(s, 'angle', s.target, dt, 8);
          if (s.width !== s.share) ease(s, 'width', s.share, dt, 9);
        }
        ease(s, 'on', on && entered ? 1 : 0, dt, on ? 10 : 14);
        if (!on || s.on !== 1 || s.angle !== s.target || s.width !== s.share) resting = false;
        if (s.glow || s === due) ease(s, 'glow', s === due ? 1 : 0, dt, s === due ? 24 : 5);
        const hot = s === over || s.file === S.hover?.file || S.hover?.file != null && files[s.file].uses.includes(S.hover.file);
        if (s.hot || hot) ease(s, 'hot', hot ? 1 : 0, dt, 14);
        const lift = on && (s === due || s === over);
        if (s.lift || lift) spring(s, 'lift', lift ? 1 : 0, dt);
        if (s.active && s.slot) {
          if (s.x !== s.slot.x) ease(s, 'x', s.slot.x, dt, 10);
          if (s.y !== s.slot.y) ease(s, 'y', s.slot.y, dt, 10);
        }
        ease(s, 'label', s.active && s.slot ? 1 : 0, dt, 13);
      }
      for (const f of files) {
        if (!f.placed) { f.x = f.tx * 0.68; f.y = f.ty * 0.68; f.placed = true; }
        const size = alive(f) && (age >= 400 || age >= (f.where === 'out' ? 280 : Math.hypot(f.tx, f.ty) * 0.8)) ? f.ts : 0;
        if (f.x !== f.tx || f.y !== f.ty || f.s !== f.ts) resting = false;
        if (f.x !== f.tx) ease(f, 'x', f.tx, dt, 8);
        if (f.y !== f.ty) ease(f, 'y', f.ty, dt, 8);
        if (f.s !== size) ease(f, 's', size, dt, 9);
        const hot = S.hover?.file === f.i;
        if (hot || f.hot) ease(f, 'hot', hot ? 1 : 0, dt, 14);
        f.lit = 0;
      }
      c.save(); c.translate(cxx, cyy);
      if (follow && shown.length) {
        c.save(); c.rotate(hand - START);
        c.fillStyle = beam; c.fill(sweep[0]);
        c.globalAlpha = 0.11; c.fillStyle = dither(TONE.follow, 0.25, 1.5);
        for (const band of sweep) c.fill(band);
        c.restore();
      }
      wiring(t); dots(t); ring(t); parts(); pointer(t); labels(t);
      c.restore();
    },
    pick(x, y) {
      x -= cxx; y -= cyy;
      const far = Math.hypot(x, y), a = Math.atan2(y, x);
      let best, near = 9 / (S.cam.k * fit);
      if (Math.hypot(x, y + R) < 13) best = files[D.loop[0]];
      else if (far >= R - 43) {
        const s = shown.find((e) => e.on > 0.5 && (far < R + 9 && Math.abs(delta(e.angle - a)) <= e.width / 2 ||
          e.box && x >= e.box[0] && x <= e.box[2] && y >= e.box[1] && y <= e.box[3]));
        if (s) {
          const f = files[s.file], [name, line] = s === held ? [detail.name, detail.line] : s.calls[0];
          const hit = { key: 's' + s.i, step: s, x: x + cxx, y: y + cyy, icon: s.icon, color: tint(f, performance.now(), s.color) };
          return S.mode === 'follow' ? { ...hit, text: name, more: f.name + ' · line ' + line, go: () => { hold(s === held ? null : s); sync(); } } : { ...about(f), ...hit };
        }
      }
      if (!best) for (const f of files) {
        if (f.s < 0.25 || !alive(f)) continue;
        const d = Math.hypot(x - f.x, y - f.y) - f.s;
        if (d < near) { near = d; best = f; }
      }
      return best && alive(best) ? { ...about(best), icon: best.symbol, color: tint(best, performance.now(), best.ink), key: 'f' + best.i, x: cxx + best.x, y: cyy + best.y } : null;
    },
  };

  // Each beat dwells on its call, then crosses to the next. Give the seam a breath.
  function advance(dt) {
    const s = shown[beat];
    elapsed += dt;
    const u = clamp(elapsed / s.span);
    const half = s.share / 2;
    hand = mix(beat ? s.target - half : START, beat === shown.length - 1 ? START + TAU : s.target + half, mix(u, inOut(u), 0.52));
    if (u < 1) return;
    elapsed -= s.span;
    if (++beat < shown.length) return;
    beat = 0; elapsed = 0;
    pause = setTimeout(() => { hand = START; pause = null; wake(); }, 950);
  }

  function changes() {
    if (!total || !D.moves.length || VW <= 900) return;
    c.save();
    const y = centers, x = edge + 12;
    for (const pass of [0, 1]) for (const { a, b, active } of moves) {
      const mine = active > 0;
      if (Number(mine) !== pass) continue;
      const out = 12 + Math.abs(y[a] - y[b]) * 0.34;
      c.globalAlpha = 0.53 + 0.47 * active;
      c.strokeStyle = c.fillStyle = blend('#4c4c4c', TONE.follow, active);
      c.lineWidth = 1 + active;
      c.beginPath(); c.moveTo(x, y[a]); c.bezierCurveTo(x + out, y[a], x + out, y[b], x + 3, y[b]); c.stroke();
      if (mine) { c.globalAlpha = active; c.beginPath(); c.moveTo(x - 2, y[b]); c.lineTo(x + 6, y[b] - 4); c.lineTo(x + 6, y[b] + 4); c.fill(); }
    }
    c.restore();
    c.globalAlpha = 1;
  }

  const bend = (a, b) => { c.moveTo(a.x, a.y); c.quadraticCurveTo((a.x + b.x) * 0.32, (a.y + b.y) * 0.32, b.x, b.y); };

  function wiring(t) {
    c.lineWidth = 0.7;
    if (S.mode === 'break') {
      c.strokeStyle = TONE.break;
      for (const f of files) {
        if (S.dist[f.i] <= 0) continue;
        const h = heat(f.i, t);
        if (!h) continue;
        c.globalAlpha = h * (S.dist[f.i] === 1 ? 0.5 : 0.13);
        c.beginPath(); bend(files[S.from[f.i]], f); c.stroke();
      }
      c.globalAlpha = 1;
      return;
    }
    c.globalAlpha = S.mode === 'grow' ? 0.09 : 0.065;
    c.strokeStyle = '#b9b9b9';
    for (const batch of network) {
      if (resting) { c.stroke(batch.path); continue; }
      c.beginPath();
      for (const [a, b] of batch.edges) if (alive(a) && alive(b)) bend(a, b);
      c.stroke();
    }
    const over = S.hover?.file;
    if (over != null) {
      const f = files[over];
      c.lineWidth = 1.2; c.strokeStyle = f.ink; c.globalAlpha = 0.65 * f.hot; c.beginPath();
      for (const n of [...f.uses, ...f.usedBy]) if (alive(files[n])) { bend(f, files[n]); files[n].lit = f.hot; }
      c.stroke();
    }
    for (const s of shown) {
      const strength = Math.max(s.hot, s.glow) * s.on;
      if (strength < 0.03) continue;
      c.lineWidth = 1.5; c.strokeStyle = s.hot > s.glow ? s.color : TONE.follow; c.globalAlpha = strength * 0.75;
      const at = { x: Math.cos(s.angle) * (R - 14), y: Math.sin(s.angle) * (R - 14) };
      c.beginPath();
      for (const n of files[s.file].uses) if (inside.has(n)) { bend(at, files[n]); files[n].lit = Math.max(files[n].lit, strength); }
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  function disc(x, y, r, color) {
    c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  }
  function dots(t) {
    const broken = S.mode === 'break';
    if (resting) for (const [ink, p] of rim) { c.fillStyle = ink; c.fill(p); }
    for (const f of files) {
      if (f.s < 0.05 || resting && f.where === 'out' && !f.hot && !f.lit) continue;
      const out = f.where === 'out', hit = broken && f.i === S.file;
      const r = f.s + (hit ? 3 : f.hot * 3 + f.lit * 1.25);
      const color = tint(f, t, out ? f.distant : f.near);
      const face = broken ? color : blend(blend(color, TONE.follow, f.lit), INK, f.hot);
      if (r < 1.8) { c.fillStyle = face; c.fillRect(f.x - r, f.y - r, r * 2, r * 2); continue; }
      if (r > 5) disc(f.x, f.y + 1.3, r + 0.7, blend('#111111', face, 0.43));
      disc(f.x, f.y, r, face);
      if (r * 1.44 * fit * S.cam.k >= 11) glyph(f.symbol, f.x, f.y, r * 1.44, BG);
    }
    if (broken && !calm.matches && S.file >= 0) {
      const f = files[S.file], k = clamp((t - S.waveAt) / 800);
      if (k < 1) {
        c.globalAlpha = 1 - k; c.strokeStyle = TONE.break; c.lineWidth = 2;
        c.beginPath(); c.arc(f.x, f.y, f.s + out(k) * 55, 0, TAU); c.stroke(); c.globalAlpha = 1;
      }
    }
  }

  function wedge(a, b, r, d) {
    const x = Math.cos(a), y = Math.sin(a), u = Math.cos(b), v = Math.sin(b), q = r - d, w = +(b - a > Math.PI);
    return ['M',r*x,r*y,'A',r,r,0,w,1,r*u,r*v,'L',q*u,q*v,'A',q,q,0,w,0,q*x,q*y,'Z'].join(' ');
  }

  // Short batches keep crossings cheap. The settled dial and rim need only one fill per ink.
  function cache(share) {
    network = [];
    for (let i = 0; i < links.length; i += 24) {
      const edges = links.slice(i, i + 24).map(([a, b]) => [files[a], files[b]]);
      const d = edges.map(([a, b]) => ['M', a.tx, a.ty, 'Q', (a.tx + b.tx) * 0.32, (a.ty + b.ty) * 0.32, b.tx, b.ty].join(' '));
      network.push({ edges, path: new Path2D(d.join('')) });
    }
    const group = (map) => [...map].map(([ink, d]) => [ink, new Path2D(d)]);
    const dots = new Map(), faces = new Map(), half = Math.max(0.001, share / 2 - 0.86 / R);
    for (const { tx, ty, ts, distant } of outside) {
      const d = ['M', tx - ts, ty - ts, 'h', 2 * ts, 'v', 2 * ts, 'h', -2 * ts, 'Z'].join(' ');
      dots.set(distant, (dots.get(distant) || '') + d);
    }
    rim = group(dots);
    let shared = '', back = '';
    for (const s of shown) {
      const a = s.target - half, b = s.target + half;
      faces.set(s.face, (faces.get(s.face) || '') + wedge(a, b, R, s.depth));
      back += wedge(a, b, R - s.depth + 1, 3);
      if (!kindOf(s)) shared += wedge(a, b, R - s.depth + 5, 5);
    }
    dial = shown.length && { colors: group(faces), back: new Path2D(back), shared: shared && new Path2D(shared),
      glass: new Path2D([...faces.values()].join('')) };
  }

  function sector(r, depth, a, b, color) {
    c.fillStyle = color; c.beginPath();
    c.arc(0, 0, r, a, b); c.arc(0, 0, r - depth, b, a, true); c.fill();
  }
  function ring(t) {
    const broken = S.mode === 'break', grain = !broken && dither('#14180f', 0.25, 1);
    if (resting && dial) {
      c.fillStyle = '#2c3027'; c.fill(dial.back);
      for (const [ink, p] of dial.colors) { c.fillStyle = ink; c.fill(p); }
      c.fillStyle = lens; c.fill(dial.glass);
      if (dial.shared) { c.globalAlpha = 0.65; c.fillStyle = grain; c.fill(dial.shared); c.globalAlpha = 1; }
    }
    for (const s of resting ? shown : steps) {
      if (s.on < 0.02) continue;
      const lit = broken ? 0 : Math.max(s.hot, s.glow), lift = broken ? 0 : s.lift * 6;
      const depth = s.depth * s.on, half = Math.max(0.001, s.width / 2 - 0.86 / R);
      const u = Math.cos(s.angle), v = Math.sin(s.angle);
      if (!resting || lift || lit) {
        const a = s.angle - half, b = s.angle + half, face = tint(files[s.file], t, s.face);
        const color = broken ? face : blend(blend(face, TONE.follow, s.glow), INK, s.hot * 0.5);
        c.save(); c.globalAlpha = s.on;
        if (lift) c.translate(u * lift, v * lift);
        sector(R, depth + 2, a, b, broken ? blend('#111111', color, 0.5) : '#2c3027');
        sector(R, depth, a, b, color);
        if (!broken) {
          c.fillStyle = lens; c.fill();
          if (!kindOf(s) && depth > 6) { c.globalAlpha *= 0.65; sector(R - depth + 5, 5, a, b, grain); }
        } else if (S.dist[s.file] >= 0) sector(R, 1.3, a, b, blend(color, INK, 0.48));
        c.restore();
      }
      const radius = R + lift - depth / 2, size = Math.min(17, half * radius * 1.92, depth - 2);
      if (size * S.cam.k * fit >= 11 && (colors[s.icon] && s.inscribe || lit > 0.15 || S.cam.k > 1.6)) {
        c.globalAlpha = s.on; glyph(s.icon, u * radius, v * radius, size, BG); c.globalAlpha = 1;
      }
    }
  }

  function parts() {
    const free = [];
    for (const e of stages) {
      const a = e.list[0], b = e.list[e.list.length - 1], on = Math.min(a.on, b.on);
      if (on < 0.05 || b.angle < a.angle) continue;
      const from = a.angle - a.width / 2 + 0.006, to = b.angle + b.width / 2 - 0.006, middle = (from + to) / 2, lit = Math.max(...e.list.map((s) => s.glow)), r = R - 41;
      const color = S.mode === 'break' ? '#444444' : S.mode === 'follow' ? blend('#6d6d6d', INK, lit) : '#6d6d6d';
      c.globalAlpha = on; c.strokeStyle = color; c.lineWidth = 1.5;
      c.beginPath(); c.arc(0, 0, r, from, to); c.stroke();
      font(12.5, 620);
      const w = c.measureText(e.name).width;
      if (w + 6 > (to - from) * (r - 12) || free.some((m) => Math.abs(m - middle) < 0.02)) continue;
      free.push(middle);
      const under = Math.sin(middle) > 0;
      c.save(); c.rotate(middle + (under ? -Math.PI / 2 : Math.PI / 2));
      write(e.name, 0, under ? r - 6 : -r + 15, S.mode === 'break' ? DIM : S.mode === 'follow' ? blend(MID, INK, lit) : MID, 'center', 4);
      c.restore();
    }
    c.globalAlpha = 1;
  }

  function pointer(t) {
    const loop = files[D.loop[0]];
    if (alive(loop)) glyph('loop', 0, -R + 11, 20, tint(loop, t, INK));
    if (S.mode !== 'follow' || !shown.length) return;
    const r = R + 11;
    c.save(); c.rotate(hand - START);
    light(0, -r, 49, TONE.follow, 0.52);
    if (!calm.matches && !held) {
      for (let i = 0; i < 8; i++) {
        c.globalAlpha = (8 - i) / 9;
        sector(r, 2.6, START - (i + 1) * 0.034, START - i * 0.034, TONE.follow);
      }
    }
    c.globalAlpha = 1;
    c.fillStyle = TONE.follow; c.strokeStyle = BG; c.lineWidth = 4; c.beginPath();
    c.moveTo(-8, -r - 7); c.lineTo(9, -r); c.lineTo(-8, -r + 7); c.lineTo(-5, -r); c.lineTo(-8, -r - 7);
    c.stroke(); c.fill();
    c.restore();
  }

  // Zoom reveals the less distinctive calls.
  function slots() {
    for (const s of shown) s.slot = null;
    const height = 16 / zoom, r = R + 17;
    for (const side of [-1, 1]) {
      const list = shown.filter((s) => Math.cos(s.target) * side > 0);
      if (side < 0) list.reverse();
      const top = Math.max(-r, (side > 0 ? 83 : 30) / fit - cyy);
      const n = Math.min(list.length, Math.floor((r - top) / height));
      for (let j = 0; j < n; j++) {
        const chunk = list.slice(Math.floor(j * list.length / n), Math.floor((j + 1) * list.length / n));
        const rank = (s) => s === held ? 10 : S.mode === 'break' ? S.dist[s.file] < 0 ? 0 : 5 - S.dist[s.file] * 0.1 : kindOf(s) + (colors[s.icon] ? 0.2 : 0);
        const s = chunk.reduce((a, b) => rank(a) >= rank(b) ? a : b);
        const y = mix(top, r, (j + 0.5) / n);
        const x = side * ((r + 24) * Math.pow(1 - (y / (r + 26)) ** 2, 0.4) + 30);
        const room = side < 0 ? cxx + x - rail : W - 21 - cxx - x;
        if (!s.label || s.side !== side) { s.x = x; s.y = y; s.label = 0; }
        s.side = side; s.slot = { x, y, room };
      }
    }
  }

  function labels(t) {
    const broken = S.mode === 'break', free = placer();
    for (const s of shown) {
      s.box = null;
      if (s.on < 0.12 || !s.slot || s.label < 0.02) continue;
      const { x, y, side } = s;
      const leftEdge = VW > 900 && (cyy + y) * fit < 166 ? (Math.min(VW * 0.25, 330) + 58) / fit : rail;
      const room = Math.min(s.slot.room, side < 0 ? cxx + x - leftEdge : W - 21 - cxx - x);
      const f = files[s.file], lit = Math.max(s.hot, s.glow), selected = s === held && S.mode === 'follow';
      const size = 14 / zoom, slot = s.slot, weight = lit > 0.25 ? 680 : 530;
      const color = broken ? f.i === S.file ? INK : S.dist[f.i] >= 0 ? blend(DIM, '#ff86a0', heat(f.i, t)) : '#434343' :
        tint(f, t, blend(s.textColor, lit > s.hot ? TONE.follow : INK, lit));
      font(size, weight);
      if (slot.weight !== weight || slot.space !== room) {
        slot.weight = weight; slot.space = room;
        slot.text = cut(selected ? detail.name : s.calls[0][0], room);
        slot.w = c.measureText(slot.text).width + 3;
      }
      const { text, w } = slot;
      const left = side < 0 ? x - w : x;
      if (room < 16 || !free(left, y - size * 0.55, left + w, y + size * 0.55)) continue;
      s.box = [left, y - size * 0.55, left + w, y + size * 0.55];
      const u = Math.cos(s.angle), v = Math.sin(s.angle);
      c.globalAlpha = s.label * s.on * clamp(1 - Math.abs(s.target - s.angle) * 2);
      c.strokeStyle = blend('#111111', color, 0.39 + 0.61 * lit); c.lineWidth = 0.85 + lit;
      c.beginPath(); c.moveTo(u * (R + 3), v * (R + 3));
      c.lineTo(u * (R + 20), v * (R + 20));
      c.bezierCurveTo(u * (R + 40), v * (R + 40), x - side * 38, y, x - side * 7, y); c.stroke();
      write(text, x, y + size * 0.34, color, side < 0 ? 'right' : 'left', lit > 0.1 ? 3 : 0);
    }
    c.globalAlpha = 1;
    const named = broken ? [files[S.file]] : core;
    font(13, 600);
    for (const f of named) {
      if (!f || !alive(f) || f.s < 0.5 || f.where !== 'in') continue;
      const w = c.measureText(f.name).width, side = f.x > 0 ? -1 : 1;
      const x = f.x + side * (f.s + 5), left = side > 0 ? x : x - w;
      if (Math.hypot(Math.max(Math.abs(left), Math.abs(left + w)), f.y) > R - 64 ||
        !free(left - 3, f.y - 9, left + w + 3, f.y + 9)) continue;
      write(f.name, x, f.y + 4.5, blend(INK, TONE.follow, f.lit), side < 0 ? 'right' : 'left', 5);
    }
  }

  document.body.classList.add('ring');
  start(picture);
})();
