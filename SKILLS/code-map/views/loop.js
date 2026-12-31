/* Game: one frame as one turn. Calls around the ring in the order they run; what they lean on inside, the most used at the centre. */
(() => {
  const TAU = Math.PI * 2, GAP = 0.05;
  const steps = D.steps.map(([file, calls, screens, when, phase], i) => ({ i, file, calls, screens: new Set(screens), when, phase, more: [], angle: -Math.PI / 2, on: 0, glow: 0, placed: false }));
  const total = D.screens.length;
  const kindOf = (s) => (!total || s.screens.size === total ? 0 : s.screens.size <= Math.max(1, total / 3) ? 2 : 1);
  const TILE = ['#66635e', '#c9c6c0', TONE.follow];
  const longest = Math.max(...files.map((f) => f.lines));
  let stages = [], R = 0, cxx = 0, cyy = 0, screen = 0, shown = [], inside = new Map(), outside = [], turn = 0, held = null, links = [], core = [];
  if (total) {
    // Open on the screen that runs the most code of its own: in a game, that is usually play.
    let most = -1;
    D.screens.forEach((_, i) => { const n = new Set(steps.filter((s) => s.screens.has(i)).map((s) => s.file)).size; if (n > most) { most = n; screen = i; } });
  }
  const dot = (f) => 1.4 + Math.sqrt(f.lines / longest) * 21;

  /* Everything one screen's frame runs, and where each file belongs in the picture. */
  function arrange() {
    shown = [];
    // One mark for each file in each part of the frame, where it is first called.
    const marks = new Map();
    for (const s of steps) {
      if (total && !s.screens.has(screen)) continue;
      const key = s.phase ? s.phase + ':' + s.file : 'f' + shown.length, last = shown[shown.length - 1];
      const same = s.phase ? marks.get(key) : last && last.file === s.file ? last : null;
      if (same) { same.more.push(s); continue; }
      s.more = [];
      marks.set(key, s);
      shown.push(s);
    }
    shown.forEach((s, i) => { s.target = -Math.PI / 2 + GAP + (i + 0.5) / shown.length * (TAU - GAP * 2); s.share = (TAU - GAP * 2) / shown.length; });
    stages = [];
    for (const s of shown) { const last = stages[stages.length - 1]; if (last && last.phase === s.phase) last.list.push(s); else stages.push({ phase: s.phase, name: (D.stages || [])[s.phase] || '', list: [s] }); }
    stages = stages.filter((e) => e.name && e.list.length > 1);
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
    for (const [i, n] of [...links].sort((a, b) => depth.get(a[0]) - depth.get(b[0]))) if (inside.has(n) && depth.get(i) < depth.get(n)) { const d = direction(i), v = inside.get(n); v[0] += d[0]; v[1] += d[1]; }
    const lean = new Map([...inside.keys()].map((i) => [i, 0]));
    for (const [, n] of links) if (lean.has(n)) lean.set(n, lean.get(n) + 1);
    const top = Math.max(2, ...lean.values());
    const list = [...inside.keys()].map((i) => {
      const d = direction(i), far = R * 0.87 * (1 - Math.pow(Math.log(lean.get(i) + 0.6) / Math.log(top + 0.6), 0.85) * 0.97);
      return { f: files[i], x: d[0] * far, y: d[1] * far, r: dot(files[i]) + 1.1, lean: lean.get(i) };
    });
    settle(list);
    for (const p of list) inside.set(p.f.i, [p.x, p.y]);
    core = [...list].sort((a, b) => b.lean - a.lean).slice(0, 9).map((p) => p.f);
    outside = files.filter((f) => !inside.has(f.i) && !onRing.has(f.i) && f.i !== D.loop[0]).sort((a, b) => a.area - b.area || a.i - b.i);
    place(onRing);
  }

  /* Push overlapping dots apart and keep them inside the ring. */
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
        const far = Math.hypot(p.x, p.y), edge = R - 62 - p.r;
        if (far > edge) { p.x *= edge / far; p.y *= edge / far; }
      }
    }
  }

  function place(onRing) {
    for (const f of files) {
      const p = inside.get(f.i), s = onRing.get(f.i);
      if (p) { f.tx = p[0]; f.ty = p[1]; f.ts = dot(f); f.where = 'in'; } else if (s) { f.tx = Math.cos(s.target) * (R - 7); f.ty = Math.sin(s.target) * (R - 7); f.ts = 0; f.where = 'ring'; } else if (f.i === D.loop[0]) { f.tx = 0; f.ty = -R; f.ts = 0; f.where = 'loop'; }
    }
    const far = Math.min(H * 0.5 - 46, W * 0.36);
    outside.forEach((f, i) => { const a = -Math.PI / 2 + (i + 0.5) / outside.length * TAU; f.tx = Math.cos(a) * far; f.ty = Math.sin(a) * far; f.ts = 1.3; f.where = 'out'; f.angle = a; });
  }

  function heading() {
    if (S.mode !== 'follow') return;
    if (held) {
      const [call, line] = held.calls[0];
      title(call, `${files[held.file].path}, called at line ${line}${held.when ? `, <span style="font-stretch:80%">if ${held.when.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</span>` : ''}`);
      return;
    }
    const reach = new Map(), n = [0, 0, 0];
    // A file counts once, by its most common use.
    for (const s of shown) reach.set(s.file, Math.min(kindOf(s), reach.has(s.file) ? reach.get(s.file) : 2));
    for (const k of reach.values()) n[k]++;
    const own = reach.size;
    title(total ? D.screens[screen] : D.loop[1], total
      ? `Each frame runs ${plural(own, 'file')}: <b style="color:#a19e98">${n[0]} on every screen</b>, <b style="color:${INK}">${n[1]} on some</b>, <b style="color:${TONE.follow}">${n[2]} on few or only this one</b>`
      : `Each frame runs ${plural(own, 'file')}`);
  }

  function show(i) {
    screen = i; held = null; turn = 0;
    arrange();
    if (S.mode !== 'break') { S.mode = 'follow'; }
    heading();
    sync();
  }

  let buttons = [], edge = 0;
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
    items: () => [...D.screens.map((name, i) => ({ text: name, more: 'screen', key: name.toLowerCase(), go: () => show(i) })), ...steps.filter((s, i) => steps.findIndex((e) => e.calls[0][0] === s.calls[0][0] && e.file === s.file) === i).map((s) => ({ text: s.calls[0][0], more: files[s.file].name + (total && s.screens.size < 4 ? ', ' + [...s.screens].map((i) => D.screens[i]).join(', ') : ''), key: (s.calls.map((e) => e[0]).join(' ') + ' ' + files[s.file].path).toLowerCase(), go: () => { S.mode = 'follow'; S.touring = false; if (total && !s.screens.has(screen)) { screen = [...s.screens][0]; arrange(); } hold(shown.find((e) => e === s || e.more.includes(s))); sync(); } }))],
    alive: () => S.mode === 'follow' && S.touring && !held,
    broken(found) {
      if (!total) return '';
      const hit = D.screens.map((_, i) => steps.some((s) => s.screens.has(i) && found.dist[s.file] >= 0));
      buttons.forEach((b, i) => { b.dataset.hit = hit[i] ? 1 : 0; });
      const n = hit.filter(Boolean).length;
      return n ? ` and runs on <b style="color:${TONE.break}">${n === total ? 'every screen' : plural(n, 'screen')}</b>` : '';
    },
    sync() { buttons.forEach((b, i) => { b.setAttribute('aria-pressed', String(i === screen)); if (S.mode !== 'break') b.dataset.hit = 0; }); },
    follow(step) {
      if (step && shown.length) { const i = held ? shown.indexOf(held) + step : step > 0 ? 0 : shown.length - 1; hold(shown[(i + shown.length) % shown.length]); return; }
      held = null;
      if (R) heading();
    },
    layout() {
      if (!W) return;
      const size = Math.min(H * 0.5 - 46, W * 0.36);
      if (Math.abs(size * 0.655 - R) > 0.5 || !shown.length) {
        R = size * 0.655;
        cxx = W * 0.59; cyy = H * 0.5 - 18;
        arrange();
        heading();
      }
      edge = Math.max(0, ...buttons.map((b) => b.getBoundingClientRect().right));
    },
    over: changes,
    side: () => (buttons.length ? edge + (VW < 900 ? 10 : 130) : 0),
    draw(t, dt) {
      if (S.mode === 'follow' && S.touring && !held && shown.length) turn = (turn + dt / Math.max(6, shown.length * 0.13)) % 1;
      const hand = held ? held.target : -Math.PI / 2 + GAP + turn * (TAU - GAP * 2);
      const active = new Set(shown);
      for (const s of steps) {
        const on = active.has(s) && alive(files[s.file]);
        if (!s.placed) { s.angle = on ? -Math.PI / 2 : 0; s.width = 0; s.placed = true; }
        if (active.has(s)) { if (s.on < 0.01) s.angle = s.target; ease(s, 'angle', s.target, dt, 6); ease(s, 'width', s.share, dt, 6); }
        ease(s, 'on', on ? 1 : 0, dt, on ? 6 : 14);
        const passing = S.mode === 'follow' && (held ? s === held : active.has(s) && S.touring && Math.abs(s.target - hand) < s.share * 0.55);
        if (passing) s.glow = 1; else ease(s, 'glow', 0, dt, 2.6);
      }
      for (const f of files) {
        if (!f.placed) { f.x = f.tx * 0.2; f.y = f.ty * 0.2; f.placed = true; f.s = 0; }
        ease(f, 'x', f.tx, dt, 5); ease(f, 'y', f.ty, dt, 5); ease(f, 's', alive(f) ? f.ts : 0, dt, 7);
      }
      c.save();
      c.translate(cxx, cyy);
      wiring(t);
      dots(t);
      ring(t);
      parts();
      if (S.mode === 'follow') pointer(hand);
      labels(t);
      c.restore();
    },
    pick(x, y) {
      x -= cxx; y -= cyy;
      const far = Math.hypot(x, y);
      if (far > R - 22 && far < R + 150) {
        let a = Math.atan2(y, x); if (a < -Math.PI / 2) a += TAU;
        const s = shown.find((e) => Math.abs(e.target - a) < e.share / 2 && e.on > 0.5);
        if (s) return S.mode === 'follow'
          ? { key: 's' + s.i, go: () => { S.touring = false; hold(s === held ? null : s); sync(); } }
          : { ...about(files[s.file]), key: 's' + s.i, x: cxx + Math.cos(s.angle) * R, y: cyy + Math.sin(s.angle) * R };
      }
      let best = null, near = 10 / S.cam.k;
      for (const f of files) {
        if (f.where === 'ring' || f.where === 'loop' || f.s < 0.5) continue;
        const d = Math.hypot(x - f.x, y - f.y) - f.s;
        if (d < near) { near = d; best = f; }
      }
      return best ? { ...about(best), key: 'f' + best.i, x: cxx + best.x, y: cyy + best.y } : null;
    },
  };

  function hold(s) {
    held = s || null;
    if (held) S.touring = false;
    heading();
    wake();
  }

  /* Which screen leads to which: arcs beside the list. */
  function changes() {
    if (!total || !D.moves.length || VW < 900) return;
    c.save();
    c.setTransform(1, 0, 0, 1, 0, 0);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    c.scale(ratio, ratio);
    const y = buttons.map((b) => { const r = b.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
    const x = edge + 12;
    for (const pass of [0, 1]) for (const [a, b] of D.moves) {
      const mine = a === screen && S.mode === 'follow';
      if (Number(mine) !== pass) continue;
      const out = 12 + Math.abs(y[a] - y[b]) * 0.34;
      c.globalAlpha = mine ? 1 : 0.55;
      c.strokeStyle = c.fillStyle = mine ? TONE.follow : '#3f3d3a';
      c.lineWidth = mine ? 1.6 : 1;
      c.beginPath(); c.moveTo(x, y[a]); c.bezierCurveTo(x + out, y[a], x + out, y[b], x + 3, y[b]); c.stroke();
      if (mine) { c.beginPath(); c.moveTo(x - 2, y[b]); c.lineTo(x + 6, y[b] - 4); c.lineTo(x + 6, y[b] + 4); c.fill(); }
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
    c.globalAlpha = S.mode === 'grow' ? 0.16 : 0.1;
    c.strokeStyle = '#cfcbc4';
    c.beginPath();
    for (const [a, b] of links) if (alive(files[a]) && alive(files[b])) bend(files[a], files[b]);
    c.stroke();
    c.lineWidth = 1.3; c.strokeStyle = TONE.follow;
    for (const s of shown) if (s.glow > 0.03) {
      c.globalAlpha = s.glow * 0.8;
      const at = { x: Math.cos(s.angle) * (R - 14), y: Math.sin(s.angle) * (R - 14) };
      c.beginPath();
      for (const n of files[s.file].uses) if (inside.has(n)) bend(at, files[n]);
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  function dots(t) {
    const lit = new Map();
    if (S.mode === 'follow') for (const s of shown) if (s.glow > 0.03) for (const n of files[s.file].uses) lit.set(n, Math.max(lit.get(n) || 0, s.glow));
    for (const f of files) {
      if (f.s < 0.05 || f.where === 'ring' || f.where === 'loop') continue;
      let color = f.where === 'out' ? '#4d4a47' : '#8f8c86';
      if (S.mode === 'break') color = f.i === S.file ? INK : S.dist[f.i] > 0 ? burn(f.i, t) : LOW;
      else if (S.mode === 'grow') color = blend(color, TONE.grow, fresh(f));
      else if (lit.has(f.i)) color = blend(color, TONE.follow, lit.get(f.i));
      c.fillStyle = color;
      c.beginPath(); c.arc(f.x, f.y, f.s + (f.i === S.file && S.mode === 'break' ? 2 : 0), 0, TAU); c.fill();
    }
    if (S.mode === 'break' && S.file >= 0) {
      const f = files[S.file], grow = clamp((t - S.waveAt) / 900);
      if (grow < 1 && !calm.matches && f.where !== 'ring') { c.globalAlpha = 1 - grow; c.strokeStyle = TONE.break; c.lineWidth = 2; c.beginPath(); c.arc(f.x, f.y, f.s + grow * 90, 0, TAU); c.stroke(); c.globalAlpha = 1; }
    }
  }

  function ring(t) {
    for (const s of steps) {
      if (s.on < 0.02) continue;
      const f = files[s.file], thick = (5 + Math.sqrt(f.lines / longest) * 34) * s.on, half = Math.max(0.002, s.width / 2 - 0.0035);
      let color = TILE[kindOf(s)];
      if (S.mode === 'break') color = f.i === S.file ? INK : S.dist[f.i] > 0 ? burn(f.i, t) : LOW;
      else if (S.mode === 'grow') color = blend('#7d7a74', TONE.grow, fresh(f));
      else color = blend(color, INK, s.glow * 0.8);
      c.globalAlpha = s.on;
      c.fillStyle = color;
      c.beginPath(); c.arc(0, 0, R, s.angle - half, s.angle + half); c.arc(0, 0, R - thick, s.angle + half, s.angle - half, true); c.fill();
    }
    c.globalAlpha = 1;
  }

  /* The parts of the frame, named along the inside of the ring. */
  function parts() {
    const free = [];
    for (const e of stages) {
      const a = e.list[0], b = e.list[e.list.length - 1], on = Math.min(a.on, b.on);
      if (on < 0.05) continue;
      const from = a.angle - a.width / 2 + 0.006, to = b.angle + b.width / 2 - 0.006, middle = (from + to) / 2, lit = Math.max(...e.list.map((s) => s.glow)), r = R - 45;
      const color = S.mode === 'break' ? '#45433f' : S.mode === 'follow' ? blend('#6f6c67', INK, lit) : '#6f6c67';
      c.globalAlpha = on; c.strokeStyle = color; c.lineWidth = 1.5;
      c.beginPath(); c.arc(0, 0, r, from, to); c.stroke();
      font(12.5, 620);
      const w = c.measureText(e.name).width;
      if (w + 6 > (to - from) * (r - 12) * 1.25 || free.some((m) => Math.abs(m - middle) < 0.02)) continue;
      free.push(middle);
      const under = Math.sin(middle) > 0;
      c.save(); c.rotate(middle + (under ? -Math.PI / 2 : Math.PI / 2));
      write(e.name, 0, under ? r - 6 : -r + 15, S.mode === 'break' ? DIM : S.mode === 'follow' ? blend(MID, INK, lit) : MID, 'center', 4);
      c.restore();
    }
    c.globalAlpha = 1;
  }

  function pointer(hand) {
    c.strokeStyle = INK; c.lineWidth = 1.6;
    c.globalAlpha = 0.9;
    c.beginPath(); c.moveTo(Math.cos(hand) * R * 0.9, Math.sin(hand) * R * 0.9); c.lineTo(Math.cos(hand) * (R + 9), Math.sin(hand) * (R + 9)); c.stroke();
    // The frame starts here.
    c.globalAlpha = 1; c.fillStyle = MID;
    c.beginPath(); c.moveTo(-5, -R - 12); c.lineTo(6, -R - 6); c.lineTo(-5, -R); c.fill();
  }

  function labels(t) {
    const size = clamp(TAU * (R + 14) / (shown.length || 1) * 0.86, 5.5, 14.5), room = Math.min(H * 0.5 - 46, W * 0.36) - R - 28;
    for (const s of steps) {
      if (s.on < 0.05) continue;
      const flip = Math.cos(s.angle) < 0, big = size * (1 + s.glow * (size < 11 ? 0.55 : 0.18));
      let color = [DIM, '#c9c6c0', TONE.follow][kindOf(s)];
      if (S.mode === 'break') color = s.file === S.file ? INK : S.dist[s.file] > 0 ? blend(DIM, '#ff7a58', heat(s.file, t)) : '#45433f';
      else if (S.mode === 'grow') color = blend(MID, TONE.grow, fresh(files[s.file]));
      else color = blend(color, INK, s.glow);
      c.save();
      c.globalAlpha = s.on;
      c.rotate(s.angle + (flip ? Math.PI : 0));
      font(big, s.glow > 0.3 ? 680 : 520);
      write(cut(s.calls[0][0], room * (1 + s.glow * 0.3)), (R + 14) * (flip ? -1 : 1), big * 0.34, color, flip ? 'right' : 'left', s.glow > 0.2 ? 5 : 0);
      c.restore();
    }
    c.globalAlpha = 1;
    // The files most of the frame leans on carry their names.
    const named = S.mode === 'break' ? [files[S.file]].filter((f) => f.where === 'in' || f.where === 'out') : core;
    const taken = [];
    for (const f of named) {
      if (!alive(f) || f.s < 0.5) continue;
      font(13, 600);
      const w = c.measureText(f.name).width, box = [f.x + f.s + 4, f.y - 8, f.x + f.s + 10 + w, f.y + 8];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      taken.push(box);
      write(f.name, box[0], f.y + 4.5, INK, 'left', 5);
    }
  }

  document.body.classList.add('ring');
  start(picture);
})();
