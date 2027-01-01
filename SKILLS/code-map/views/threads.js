/* Rust program: the main thread as a skyline of files, everything that runs beside it hanging below, messages falling and coming back. */
(() => {
  const LEG = 720, sparse = D.lanes.length < 10;
  const labelFont = (size, weight) => font(Math.max(size, 12 / fit), weight);
  const jobs = [
    [/save|persist|store|disk|drive|usb/i, 'disk'], [/sync|convert|refresh/i, 'loop'], [/scan|find|seek|search/i, 'search'],
    [/watch|poll|read/i, 'read'], [/connect|network|socket/i, 'network'], [/check|verify/i, 'shield'],
    [/audio|output|sound/i, 'audio'], [/analy|loud|wave|decode/i, 'ear'], [/music|player|song/i, 'music'],
    [/image|draw|render/i, 'image'], [/build|compile/i, 'build'], [/link|compare/i, 'pair'], [/request|send|mail/i, 'message'],
    [/batch|pool/i, 'layers'], [/catalog|library/i, 'library'], [/keeper|database/i, 'data'], [/import|export/i, 'export'],
  ];
  const lanes = D.lanes.map(([name, kind, file, line, by, runs], i) => {
    // One mark per file, in the order the thread reaches it.
    const marks = [], seen = new Map();
    for (const [f, fn, at] of [[file, '', line], ...runs]) { if (seen.has(f)) { if (!seen.get(f).fn) Object.assign(seen.get(f), { fn, line: at }); continue; } const m = { file: f, fn, line: at }; seen.set(f, m); marks.push(m); }
    return { i, name, kind, file, line, by, marks, seen, on: 0, hover: 0, open: 0 };
  });
  // Tasks one function starts are one row.
  for (const l of lanes) {
    const first = lanes.find((o) => o.kind === l.kind && o.file === l.file && o.by === l.by && o.name === l.name);
    if (first === l) continue;
    l.twin = first;
    for (const m of l.marks) if (!first.seen.has(m.file)) { first.seen.set(m.file, m); first.marks.push(m); }
  }
  const rows = lanes.filter((l) => !l.twin);
  rows.forEach((l, i) => {
    const match = (text) => jobs.find(([re]) => re.test(text));
    l.icon = (match(l.name) || match(files[l.file].path) || [0, l.kind === 2 ? 'clock' : 'thread'])[1];
    l.color = HUES[[0, 6, 3, 4, 5, 2, 7, 8, 9, 1][i % HUES.length]];
  });
  const row = (i) => lanes[i].twin || lanes[i];
  const talks = D.talks.map(([label, from, to, sent, got, callers, file, line], i) => ({ i, label, from, to, sent, got: got[0], callers, file, line }));
  // Only the program itself stands on the main thread; scripts and prototypes wait at the foot.
  const program = files.filter((f) => /\.rs$/.test(f.path)), rest = files.filter((f) => !/\.rs$/.test(f.path));
  const longest = Math.max(1, ...program.map((f) => f.lines));
  // Few threads leave room for a taller main thread.
  let SKY = 104;
  const high = (f) => 3 + Math.sqrt(f.lines / longest) * SKY;
  const skyline = [...program].sort((a, b) => a.area - b.area || a.i - b.i);
  const laneName = (i) => (i < 0 ? D.front : lanes[i].name);
  let ground, step, hang, labels, air, now, since, at = 0, ports = [], started;
  const trails = [];
  const connected = talks.filter((k) => k.from !== k.to && k.got && k.sent.length);

  /* The answer that leaves the function which took the question, or the thread that was started. */
  const replies = (lane, fn, line, label = '') => connected.filter((k) => k.from === lane)
    .map((k) => { const s = k.sent.find((e) => !fn || e[1] === fn && e[2] >= line - 2) || (!fn && k.sent[0]); return s && [k, s, fn ? s[2] - line : 0]; }).filter(Boolean).sort((a, b) => {
      const matches = ([k]) => k.label.split('::').pop().startsWith(label.split('::').pop().replace(/e$/, ''));
      return matches(b) - matches(a) || a[2] - b[2];
    })[0];
  const stories = [];
  for (const k of talks) {
    if (k.to < 0 || k.to === k.from || !k.got || !k.sent.length) continue;
    stories.push({ key: 'k' + k.i, title: k.label, ask: k, lane: k.to, reply: replies(k.to, k.got[1], k.got[2], k.label) });
  }
  for (const l of rows) if (l.kind || !stories.some((s) => row(s.lane) === l)) stories.push({ key: 'l' + l.i, title: l.name, lane: l.i, reply: replies(l.i, '', 0) });
  const weight = (s) => (s.ask ? 6 : 0) + (s.reply ? 4 : 0) + Math.min(6, lanes[s.lane].marks.length) - lanes[s.lane].kind * 2 + (s.ask && s.ask.callers.length ? 3 : 0);
  const turn = new Map();
  const tour = [...stories].sort((a, b) => weight(b) - weight(a)).map((s) => { const n = turn.get(s.lane) || 0; turn.set(s.lane, n + 1); return [n, s]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  const top = (file) => ({ x: files[file].x, y: ground });
  const mark = (lane, file) => { const l = row(lane), m = l.seen.get(file) || l.marks[0]; return { x: m.x, y: l.y }; };
  const spot = (lane, file) => (lane < 0 ? top(file) : mark(lane, file));

  /* Legs in time order. Each end is a place that can still move while the signal travels. */
  function tell(s) {
    const legs = [], notes = [], lane = row(s.lane);
    let clock = 0;
    const go = (a, b, name) => {
      const duration = name ? LEG : 490;
      legs.push({ a, b, t: clock, name, duration, fade: 1 });
      clock += duration;
    };
    if (s.ask) {
      const [file, fn, line] = s.ask.sent[0], caller = s.ask.callers[0];
      if (caller) { notes.push({ lane: -1, file: caller[0], fn: caller[1], line: caller[2], t: clock }); if (caller[0] !== file) go([-1, caller[0]], [-1, file]); }
      notes.push({ lane: s.ask.from, file, fn, line, t: clock });
      go([s.ask.from, file], [s.lane, s.ask.got[0]], s.ask.label);
      notes.push({ lane: s.lane, file: s.ask.got[0], fn: s.ask.got[1], line: s.ask.got[2], t: clock });
    } else {
      notes.push({ lane: -1, file: lane.file, fn: lane.by, line: lane.line, t: clock });
      go([-1, lane.file], [s.lane, lane.file]);
    }
    const start = clock;
    clock += 220 + lane.marks.length * 74;
    if (s.reply) {
      const [k, sent] = s.reply;
      notes.push({ lane: s.lane, file: sent[0], fn: sent[1], line: sent[2], t: clock });
      go([s.lane, sent[0]], [k.to, k.got[0]], k.label);
      notes.push({ lane: k.to, file: k.got[0], fn: k.got[1], line: k.got[2], t: clock });
    }
    return { legs, notes, start, end: clock };
  }

  function choose(s) {
    if (now?.active && !calm.matches) for (const leg of now.legs) if (leg.k) trails.push(leg);
    now = { s, ...tell(s) };
    since = performance.now() + (started == null ? 270 : 0);
    const lane = row(s.lane), n = lane.marks.length, back = s.reply ? `, answers with <b style="color:${INK}">${s.reply[0].label}</b>` : '';
    title(s.title, s.ask
      ? `From ${laneName(s.ask.from)} to the <b style="color:${TONE.follow}">${lane.name}</b> thread${back}`
      : `${lane.kind === 2 ? 'Background task' : 'Its own thread'}, <b style="color:${TONE.follow}">${plural(n, 'file')}</b>${back}`, files[lane.file].path + ':' + lane.line);
    wake();
  }

  const foot = () => VW <= 900 ? H - 134 / fit : band()[1] + 11;

  /* Keep spawns in file order. Stagger neighbours over as few rows as will fit. */
  function arrange() {
    const y0 = Math.max(band()[0], 135 / fit), y1 = foot() - 11, width = W - 80, lines = [];
    step = width / skyline.length;
    labels = [];
    skyline.forEach((f, i) => {
      f.tx = 40 + (i + 0.5) * step;
      if (!i || f.area !== skyline[i - 1].area) {
        const name = D.areas[f.area].split('/').filter((p) => p !== 'src').pop() || 'src';
        labels.push({ name, a: 40 + i * step, color: HUES[labels.length % HUES.length] });
      }
      const label = labels[labels.length - 1];
      label.b = 40 + (i + 1) * step;
      f.color = label.color;
      f.delay = i * 310 / skyline.length;
    });
    for (const kind of [0, 1, 2]) {
      const list = rows.filter((l) => l.kind === kind).sort((a, b) => files[a.file].tx - files[b.file].tx);
      if (!list.length) continue;
      labelFont(sparse ? 18 : kind ? 14 : 16, 620);
      for (const l of list) {
        l.min = Math.min(width - 16, Math.max(c.measureText(l.name).width + 34, l.marks.length * (sparse ? 27 : kind ? 13 : 24)));
      }
      list.sort((a, b) => b.min - a.min);
      let group = [];
      do {
        group = Array.from({ length: group.length + 1 }, () => ({ used: 0, list: [] }));
        for (const l of list) {
          const line = group.reduce((a, b) => a.used <= b.used ? a : b);
          line.list.push(l); line.used += l.min + 16;
        }
      } while (group.some((line) => line.used > width) && group.length < list.length);
      for (const line of group) line.list.sort((a, b) => files[a.file].tx - files[b.file].tx);
      lines.push(...group);
    }
    const h = y1 - y0;
    air = sparse ? h * 0.26 : clamp(h * 0.225, 100, 156);
    SKY = Math.max(46, Math.min(h * (sparse ? 0.43 : 0.235), h - air - 48 - 45 * lines.length));
    ground = y0 + 42 + SKY;
    const room = (y1 - ground - air) / (lines.length || 1);
    hang = Math.max(3, room - (sparse ? 47 : 29));
    lines.forEach(({ used, list }, r) => {
      const extra = (width - used) / list.length;
      let x = 40;
      list.forEach((l, i) => {
        const space = l.min + extra + 16;
        l.w = l.min + extra * 0.67;
        l.ty = ground + air + r * room;
        l.delay = 170 + r * 85 + 120 * i / list.length;
        l.gap = Math.min(sparse ? 73 : 38, l.w / l.marks.length);
        l.w = Math.max(l.min, l.gap * l.marks.length);
        l.tx = x + (space - l.w) / 2;
        x += space;
      });
    });
    rest.forEach((f, i) => { f.tx = mix(40, W - 40, (i + 0.5) / rest.length); f.th = 4; f.delay = 0; });
    for (const f of program) f.th = high(f);
  }

  const links = new Map();
  for (const k of connected) {
    const a = [k.from, k.sent[0][0]], b = [k.to, k.got[0]];
    links.set([a, b].join(), { a, b });
  }
  for (const l of rows) {
    const a = [-1, l.file], b = [l.i, l.file];
    if (!links.has([a, b].join())) links.set([a, b].join(), { a, b, spawn: true });
    l.story = tour.find((s) => row(s.lane) === l);
  }

  const picture = {
    find: 'Find a thread, message or file',
    label: `${D.name}: ${plural(lanes.length, 'place')} where work leaves the main thread, and ${plural(talks.length, 'kind')} of message. Use the search field or the arrow keys to follow one.`,
    items: () => stories.map((s) => ({ icon: s.ask ? 'message' : row(s.lane).icon, text: s.title, more: s.ask ? 'to ' + lanes[s.lane].name : lanes[s.lane].kind === 2 ? 'task' : 'thread', key: (s.title + ' ' + lanes[s.lane].name + ' ' + files[lanes[s.lane].file].path).toLowerCase(), go: () => pick(s) })),
    alive: () => !calm.matches && S.mode === 'follow' && !!now && (S.touring && tour.length > 1 && !S.hover || performance.now() - since < now.end + 450),
    broken(found) {
      const n = rows.filter((l) => l.marks.some((m) => found.dist[m.file] >= 0)).length;
      return n ? ` and <b style="color:${TONE.break}">${plural(n, 'thread or task').replace('tasks', 'task').replace(/^(?!1 )(\S+) thread or task/, '$1 threads and tasks')}</b>` : '';
    },
    follow(step) {
      if (!tour.length) return;
      if (step || !now) at = (at + step + tour.length) % tour.length;
      if (!step && now && now.active) return;
      choose(tour[at]);
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      const follow = S.mode === 'follow', breaking = S.mode === 'break';
      started ??= t;
      if (now && follow && S.touring && tour.length > 1 && !calm.matches && !S.hover && t - since > now.end + 2600) picture.follow(1);
      if (now) now.active = follow;
      const passed = calm.matches ? Infinity : t - since, age = calm.matches ? Infinity : t - started;
      const focus = follow && now ? row(now.s.lane) : null, hit = S.hover, target = hit?.mark ?? hit?.file;
      for (const f of files) {
        if (!f.placed) { f.x = f.tx; f.h = 0; f.placed = true; }
        ease(f, 'x', f.tx, dt); ease(f, 'h', alive(f) && age >= f.delay ? f.th : 0, dt, 10);
        ease(f, 'a', +(target === f.i || !!hit?.lane?.seen.has(f.i)), dt, 14);
      }
      for (const l of rows) {
        l.x ??= l.tx; l.y ??= l.ty;
        ease(l, 'x', l.tx, dt); ease(l, 'y', l.ty, dt);
        ease(l, 'open', +(alive(files[l.file]) && age >= l.delay), dt, 10);
        ease(l, 'hover', +(hit?.lane === l || l.seen.has(target)), dt, 15);
        spring(l, 'on', +(focus === l && passed >= now.start), dt);
        let hot = 0;
        l.marks.forEach((m, i) => {
          m.x = l.x + (i + 0.5) * l.gap; m.s ??= 0; m.on ??= 0;
          const f = files[m.file];
          if (breaking) hot = Math.max(hot, f.i === S.file ? 1 : heat(f.i, t));
          ease(m, 's', alive(f) ? clamp(l.open * 2 - i / l.marks.length) : 0, dt, 15);
          spring(m, 'on', +(focus === l && passed >= now.start + i * 74), dt);
        });
        l.ink = breaking ? blend(LOW, TONE.break, hot) : tint(files[l.file], t, S.mode === 'grow' ? blend(l.color, '#727272', 0.63) : blend(l.color, INK, l.hover * 0.36));
      }
      ports = [];
      sky(t);
      wires();
      for (let i = trails.length - 1; i >= 0; i--) {
        const leg = trails[i]; ease(leg, 'fade', 0, dt, 13);
        if (!leg.fade || !follow) trails.splice(i, 1); else travel(leg);
      }
      if (focus) for (const leg of now.legs) {
        leg.k = clamp((passed - leg.t) / leg.duration);
        leg.power = clamp(leg.k * 6) * (1 - clamp((passed - leg.t - leg.duration) / 370));
        travel(leg);
      }
      areas(); hangRows(t);
      if (focus) story(passed);
    },
    pick(x, y) {
      for (const p of ports) if (Math.abs(y - p.y) < 15 && x >= p.left && x <= p.right) return p;
      for (const l of rows) if (l.open > 0.1 && y >= l.y - 23 && y <= l.y + hang + 5 && x >= l.x - 3 && x <= l.x + l.w) {
        const m = l.marks[Math.floor((x - l.x) / l.gap)];
        const over = m && y >= l.y && y < l.y + m.h + 4 && alive(files[m.file]);
        if (!over && y > l.y + 3) continue;
        const f = files[over ? m.file : l.file];
        if (S.mode !== 'follow') return { ...about(f), color: l.ink, key: 'm' + l.i + ':' + f.i, x, y, lane: l };
        return { key: 'l' + l.i + ':' + (over ? f.i : ''), x, y, lane: l, mark: f.i, icon: over ? f.icon : l.icon, color: l.color,
          text: over ? f.path : l.name, more: over && m.fn ? m.fn + ', line ' + m.line : files[l.file].name + ':' + l.line, go: () => pick(l.story) };
      }
      const below = Math.abs(y - foot() - 2) < 7;
      if (below || y <= ground + 6 && y >= ground - SKY - 12) {
        let best, near = below ? Math.min(9, W / Math.max(1, rest.length) / 2) : Math.max(5 / S.cam.k, step * 0.43);
        for (const f of below ? rest : program) {
          const d = Math.abs(x - f.x);
          if (alive(f) && d < near && (below || y >= ground - f.h - 7)) { near = d; best = f; }
        }
        if (best) return { ...about(best), color: best.color || hue(best), key: 'f' + best.i, x: best.x, y: below ? foot() : ground - best.h };
      }
      return null;
    },
  };
  function pick(s) { S.mode = 'follow'; S.playing = S.touring = false; at = tour.indexOf(s); choose(s); sync(); }

  // One coat per orientation, stretched over the file while its height changes.
  const standing = ramp(0, 0, 0, 1, '#ffffff4a', '#ffffff0b', '#2014170a', '#1b101537', '#0e0a10a0');
  const hanging = ramp(0, 0, 0, 1, '#ffffff57', '#e9d9ff05', '#2513182a', '#150d135b', '#0c091192');

  function bar(f, x, y, w, h, down, color, waiting = 0) {
    if (h < 0.3) return;
    const top = down ? y : y - h;
    c.fillStyle = color; c.fillRect(x - w / 2, top, w, h);
    if (w * S.cam.k < 4 || h < 3) return;
    const bevel = Math.min(3, w * 0.09);
    if (S.mode !== 'break') {
      c.save();
      c.translate(x - w / 2, top); c.scale(w, h);
      c.fillStyle = down ? hanging : standing;
      c.fillRect(0, 0, 1, 1);
      c.restore();
      if (waiting > 0.02 && h >= 7) {
        const a = c.globalAlpha;
        c.globalAlpha = a * 0.58 * waiting;
        shadeDots(x - w / 2, top + h * 0.34, w - bevel, h * 0.66, '#120e11', 0.06, 0.48, sparse ? 2 : 1);
        c.globalAlpha = a;
      }
    }
    c.fillStyle = blend(color, '#151417', 0.42);
    c.fillRect(x + w / 2 - bevel, top, bevel, h);
    c.fillStyle = blend(color, INK, 0.3);
    c.fillRect(x - w / 2, top, w - bevel, Math.min(2, bevel));
    const size = Math.min(20, w * 0.72, h - 3);
    if (size * fit * S.cam.k >= 12 && (f.icon !== 'rust' || S.cam.k > 1.5 || f.a)) {
      glyph(f.icon, x, down ? y + size * 0.65 : top + size * 0.7, size, blend(color, '#151417', 0.83));
    }
  }

  function sky(t) {
    const base = foot(), w = step * 0.76;
    for (const f of rest) if (f.h > 0.1) {
      c.fillStyle = tint(f, t, blend('#4f4f4f', hue(f), f.a)); c.fillRect(f.x - 1, base, 2, f.h);
    }
    for (const f of program) {
      const ink = tint(f, t, blend(f.color, S.mode === 'grow' ? '#5c5c5c' : INK, S.mode === 'grow' ? 0.58 : f.a * 0.4));
      const color = S.mode === 'follow' ? blend('#343434', ink, 0.52 + 0.48 * f.a) : ink;
      bar(f, f.x, ground, w, f.h, false, color);
    }
    const y = ground - SKY - 25;
    glyph('main', 51, y, 23, MID); labelFont(16, 640); write(D.front, 69, y + 5, INK);
  }

  function areas() {
    labelFont(12.5, 520);
    const free = placer();
    for (const { name, a, b, color } of labels) {
      c.fillStyle = S.mode === 'follow' ? color : DIM; c.fillRect(a + 1, ground, Math.max(0.2, b - a - 2), 1.5);
      const half = c.measureText(name).width / 2, x = clamp((a + b) / 2, 32 + half, W - 32 - half);
      if (b - a >= half && free(x - half - 5, 0, x + half + 5, 1)) write(name, x, ground + 17, S.mode === 'follow' ? color : MID, 'center', 4);
    }
  }

  function wires() {
    for (const { a, b, spawn } of links.values()) {
      if (!alive(files[a[1]]) || !alive(files[b[1]])) continue;
      const l = row(a[0] < 0 ? b[0] : a[0]), p = spot(...a), q = spot(...b);
      c.globalAlpha = clamp(l.open * ((spawn ? sparse ? 0.45 : 0.16 : 0.29) + 0.52 * l.hover));
      c.strokeStyle = l.ink; c.lineWidth = 1 + l.hover * 0.6;
      if (spawn) c.setLineDash([2, 4]);
      c.beginPath(); trace(drop(p.x, p.y, q.x, q.y)); c.stroke();
      if (spawn) c.setLineDash([]);
    }
    c.globalAlpha = 1;
  }

  function hangRows(t) {
    for (const l of rows) {
      if (l.open < 0.01) continue;
      const wide = sparse || !l.kind, y = l.y, tone = S.mode === 'follow' ? blend(l.ink, TONE.follow, l.on) : l.ink;
      c.globalAlpha = clamp(l.open);
      const size = sparse ? 23 : wide ? 20 : 17;
      glyph(l.icon, l.x + 10, y - size * 0.64, size * (1 + l.hover * 0.1), l.ink);
      labelFont(sparse ? 18 : wide ? 16 : 14, 620);
      const text = S.mode === 'break' ? blend(DIM, INK, l.ink === LOW ? l.hover : 0.8) : blend(l.ink, INK, 0.53 + l.hover * 0.4 + l.on * 0.5);
      write(cut(l.name, l.w - 25), l.x + 24, y - (sparse ? 8 : 6), text, 'left', 5);
      c.fillStyle = tone; c.fillRect(l.x, y, l.w * l.open, wide ? 2.5 : 1.5);
      for (const m of l.marks) {
        const f = files[m.file], h = (0.22 + 0.78 * Math.sqrt(f.lines / longest)) * hang;
        m.h = m.s * h * (1 + 0.1 * f.a + 0.08 * m.on);
        const rest = blend('#323232', l.ink, 0.76 + f.a * 0.24);
        const color = S.mode === 'follow' ? blend(rest, TONE.follow, m.on) : tint(f, t, rest);
        const waiting = S.mode === 'follow' ? clamp(1 - Math.max(m.on, l.hover, f.a)) : 0;
        bar(f, m.x, y + 4, l.gap * 0.86, m.h, true, color, waiting);
        if (S.mode === 'follow' && m.on > 0) {
          const charge = 0.14 * m.on + 0.24 * clamp(m.v_on / 6);
          light(m.x, y + 6, Math.min(56, l.gap * 1.3), TONE.follow, charge);
        }
      }
    }
    c.globalAlpha = 1;
  }

  /* Separate outbound and inbound paths, even when the same file sends and receives. */
  function travel(leg) {
    const { a, b, k, fade } = leg;
    if (!k) return;
    const p = spot(...a), q = spot(...b), flat = a[0] < 0 && b[0] < 0, back = b[0] < 0 && !flat;
    const path = drop(p.x, p.y, q.x, q.y), ink = back ? INK : TONE.follow;
    if (flat) path[3] = path[5] = ground - SKY * 0.9;
    else if (leg.name) {
      const shift = back ? -36 : 36;
      path[2] += shift; path[4] += shift;
    }
    const u = k * k * (3 - 2 * k);
    c.globalAlpha = fade;
    const [x, y] = along(path, u);
    light(x, y, sparse ? 78 : 54, ink, 0.07 + 0.41 * leg.power);
    run(path, u, BG, 3.5); run(path, u, ink, 2);
    if (leg.name && k < 1) {
      c.globalAlpha = fade * clamp(Math.min(k, 1 - k) * 8);
      c.fillStyle = BG; c.fillRect(x - 11, y - 7, 22, 14);
      glyph('message', x, y, 25, ink);
    }
    if (k === 1) {
      c.fillStyle = ink; c.beginPath(); c.arc(q.x, q.y, 4.2, 0, 7); c.fill();
    }
    c.globalAlpha = 1;
    leg.path = path; leg.back = back;
  }

  /* The envelope leaves its address on the wire as the signal continues to the receiver. */
  function story(passed) {
    const y = ground - SKY - 25, free = placer();
    free(0, y - 20, 145, y + 20);
    const said = new Set();
    for (let i = now.notes.length - 1; i >= 0; i--) {
      const n = now.notes[i], key = n.lane + ':' + n.file;
      if (passed < n.t || said.has(key)) continue;
      said.add(key);
      const f = files[n.file], top = n.lane < 0, p = spot(n.lane, n.file);
      const loc = f.name + ':' + n.line;
      c.globalAlpha = out((passed - n.t) / 170);
      if (top) {
        c.fillStyle = INK; c.fillRect(f.x - 1.5, ground - f.h, 3, f.h + 4);
        labelFont(15, 640);
        const fw = c.measureText(n.fn).width;
        labelFont(12.5);
        const w = Math.max(fw, c.measureText(loc).width) + 14;
        const x = [f.x + 9, f.x - w, 148, W - w - 26].find((a) => a >= 25 && a + w < W - 24 && free(a, y - 20, a + w, y + 20));
        if (x == null) continue;
        c.strokeStyle = MID; c.lineWidth = 1; c.beginPath();
        c.moveTo(f.x, ground - f.h); c.lineTo(f.x, y + 18); c.lineTo(clamp(f.x, x, x + w - 10), y + 18); c.stroke();
        labelFont(15, 640); write(n.fn, x, y - 1, INK); labelFont(12.5); write(loc, x, y + Math.max(13, 12 / fit), MID);
      } else {
        labelFont(13, 560);
        const text = (n.fn ? n.fn + '   ' : '') + loc, w = c.measureText(text).width;
        const l = row(n.lane), x = clamp(p.x, 35, W - 35 - w);
        if ((l.kind === 0 || sparse) && free(x, p.y - 46, x + w, p.y - 26)) write(text, x, p.y - 31, INK, 'left', 5);
      }
    }
    for (const leg of now.legs) if (leg.name && leg.k > 0) {
      const { k, path, back, name } = leg, color = back ? INK : TONE.follow;
      // Keep the label in clear space, including replies from the lowest rows.
      const u = k * k * (3 - 2 * k);
      const dock = clamp((air - 18) * 0.5 / Math.max(1, Math.abs(path[1] - path[7])), 0.05, 0.46);
      const stop = back ? 1 - dock : dock;
      const [x, y] = along(path, Math.min(u, stop));
      const reveal = out((u - stop + dock * 0.41) / (dock * 0.41)) * clamp((ground + air - 40 - y) / 9);
      c.globalAlpha = reveal;
      labelFont(16, 670);
      const w = c.measureText(name).width + 41, right = back ? x > w + 20 : x + w > W - 20;
      const dir = right ? -1 : 1;
      light(x, y, 35, color, 0.18);
      c.fillStyle = BG; c.fillRect(x - 13, y - 9, 26, 18);
      glyph('message', x, y, 28, color);
      glyph(back ? 'up' : 'down', x + dir * 24, y, 17, color);
      write(name, x + dir * 35, y + 5, color, right ? 'right' : 'left', 6);
      if (reveal > 0.5) ports.push({ key: now.s.key + ':' + leg.t, lane: row(now.s.lane), x, y, left: right ? x - w : x - 15, right: right ? x + 15 : x + w,
        text: name, more: laneName(leg.a[0]) + ' → ' + laneName(leg.b[0]), color, icon: 'message', go: () => pick(now.s) });
    }
    c.globalAlpha = 1;
  }

  start(picture);
})();
