/* Rust program: the main thread as a skyline of files, everything that runs beside it hanging below, messages falling and coming back. */
(() => {
  const LEG = 460;
  const lanes = D.lanes.map(([name, kind, file, line, by, runs], i) => {
    // One mark per file, in the order the thread reaches it.
    const marks = [], seen = new Map();
    for (const [f, fn, at] of [[file, '', line], ...runs]) { if (seen.has(f)) { if (!seen.get(f).fn) Object.assign(seen.get(f), { fn, line: at }); continue; } const m = { file: f, fn, line: at }; seen.set(f, m); marks.push(m); }
    return { i, name, kind, file, line, by, runs, marks, seen, x: 0, y: 0, w: 0, on: 0, placed: false };
  });
  // Tasks one function starts are one row.
  for (const l of lanes) {
    const first = lanes.find((o) => o.kind === l.kind && o.file === l.file && o.by === l.by && o.name === l.name);
    if (first === l) continue;
    l.twin = first;
    for (const m of l.marks) if (!first.seen.has(m.file)) { first.seen.set(m.file, m); first.marks.push(m); }
  }
  const rows = lanes.filter((l) => !l.twin);
  const talks = D.talks.map(([label, from, to, sent, got, callers, file, line], i) => ({ i, label, from, to, sent, got: got[0], callers, file, line }));
  // Only the program itself stands on the main thread; scripts and prototypes wait at the foot.
  const program = files.filter((f) => /\.rs$/.test(f.path)), rest = files.filter((f) => !/\.rs$/.test(f.path));
  const longest = Math.max(...program.map((f) => f.lines));
  // Few threads leave room for a taller main thread.
  let SKY = 104;
  const high = (f) => 3 + Math.sqrt(f.lines / longest) * SKY;
  const skyline = [...program].sort((a, b) => a.area - b.area || a.i - b.i);
  const laneName = (i) => (i < 0 ? D.front : lanes[i].name);
  let ground = 0, hang_ = 20, labels = [], now = null, since = 0, at = 0;

  /* The answer that leaves the function which took the question, or the thread that was started. */
  const replies = (lane, fn, line) => talks.filter((k) => k.from === lane && k.to !== lane && k.sent.length)
    .map((k) => { const s = k.sent.find((e) => !fn || e[1] === fn && e[2] >= line - 2) || (!fn && k.sent[0]); return s && [k, s, fn ? s[2] - line : 0]; }).filter(Boolean).sort((a, b) => a[2] - b[2])[0];
  const stories = [];
  for (const k of talks) {
    if (k.to < 0 || k.to === k.from || !k.got || !k.sent.length) continue;
    stories.push({ key: 'k' + k.i, title: k.label, ask: k, lane: k.to, reply: replies(k.to, k.got[1], k.got[2]) });
  }
  for (const l of rows) if (l.kind) stories.push({ key: 'l' + l.i, title: l.name, lane: l.i, reply: replies(l.i, '', 0) });
  const weight = (s) => (s.ask ? 6 : 0) + (s.reply ? 4 : 0) + Math.min(6, lanes[s.lane].marks.length) - lanes[s.lane].kind * 2 + (s.ask && s.ask.callers.length ? 3 : 0);
  const turn = new Map();
  const tour = [...stories].sort((a, b) => weight(b) - weight(a)).map((s) => { const n = turn.get(s.lane) || 0; turn.set(s.lane, n + 1); return [n, s]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  const top = (file) => ({ x: files[file].x, y: ground });
  const mark = (lane, file) => { const l = lanes[lane].twin || lanes[lane], m = l.seen.get(file) || l.marks[0]; return { x: m.x, y: l.y }; };
  const spot = (lane, file) => (lane < 0 ? top(file) : mark(lane, file));

  /* Legs in time order. Each end is a place that can still move while the signal travels. */
  function tell(s) {
    const legs = [], notes = [], lane = lanes[s.lane];
    let clock = 0;
    const go = (a, b, name) => { legs.push({ a, b, t: clock, name }); clock += LEG; };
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
    clock += 120 + lane.marks.length * 60;
    if (s.reply) {
      const [k, sent] = s.reply;
      notes.push({ lane: s.lane, file: sent[0], fn: sent[1], line: sent[2], t: clock });
      go([s.lane, sent[0]], [k.to, k.got[0]], k.label);
      notes.push({ lane: k.to, file: k.got[0], fn: k.got[1], line: k.got[2], t: clock });
    }
    // One line of text per place; the last thing that happens there names it.
    const said = new Map();
    for (const n of notes) said.set(n.lane + ':' + n.file, { ...n, t: said.has(n.lane + ':' + n.file) ? said.get(n.lane + ':' + n.file).t : n.t });
    return { legs, notes: [...said.values()], start, end: clock };
  }

  function choose(s) {
    now = { s, ...tell(s) };
    since = performance.now();
    const lane = lanes[s.lane], n = lane.marks.length, back = s.reply ? `, answers with <b style="color:${INK}">${s.reply[0].label}</b>` : '';
    title(s.title, s.ask
      ? `From ${laneName(s.ask.from)} to the <b style="color:${TONE.follow}">${lane.name}</b> thread${back}`
      : `${lane.kind === 2 ? 'Background task' : 'Its own thread'}, <b style="color:${TONE.follow}">${plural(n, 'file')}</b>${back}`, files[lane.file].path + ':' + lane.line);
    wake();
  }

  /* Threads that wait for work get a row each; short ones share rows under the file that starts them. */
  function arrange() {
    const [y0, y1] = band();
    SKY = clamp((y1 - y0) * (0.5 - rows.length * 0.014), Math.min(104, (y1 - y0) * 0.16), 270);
    ground = y0 + SKY + 34;
    const left = 40, right = W - 40, step = (right - left) / skyline.length;
    skyline.forEach((f, i) => { f.tx = left + (i + 0.5) * step; f.ty = ground; f.th = high(f); });
    labels = [];
    for (let i = 0, from = 0; i <= skyline.length; i++) if (i === skyline.length || skyline[i].area !== skyline[from].area) { labels.push([skyline[from].area, left + from * step, left + i * step]); from = i; }
    const long = rows.filter((l) => l.kind === 0), short = rows.filter((l) => l.kind === 1), pool = rows.filter((l) => l.kind === 2);
    font(lanes.length < 14 ? 15 : 12.5, 600);
    const thick = lanes.length < 14 ? 1.7 : 1;
    const size = (l, step_) => Math.max(c.measureText(l.name).width + 10, l.marks.length * step_ * thick + 6);
    // Each one goes to the free place nearest to the file that starts it.
    const pack = (list) => {
      const taken = [];
      for (const l of [...list].sort((a, b) => size(b, 14) - size(a, 14))) {
        const w = size(l, 14), want = clamp(files[l.file].tx - 6, left, right - w);
        let best = null;
        for (let r = 0; r <= taken.length; r++) {
          const busy = taken[r] || [];
          for (const x of [want, ...busy.flatMap(([p, q]) => [p - w - 24, q + 24])]) {
            if (x < left || x + w > right || busy.some(([p, q]) => x < q + 23 && x + w > p - 23)) continue;
            const cost = Math.abs(x - want) + r * 90 + (r === taken.length ? 60 : 0);
            if (!best || cost < best[0]) best = [cost, r, x];
          }
        }
        (taken[best[1]] ||= []).push([best[2], best[2] + w]);
        l.row = best[1]; l.tx = best[2]; l.tw = w;
      }
      return taken.length;
    };
    const a = pack(short), b = pack(pool), total = long.length * 1.15 + a + b, room = Math.min(150, (y1 - ground - 66) / (total || 1));
    hang_ = clamp(Math.min(room * 0.52, room - 17), 3, 70); // The next row's name needs its line.
    let y = ground + 62;
    long.sort((p, q) => files[p.file].tx - files[q.file].tx).forEach((l) => { l.tw = size(l, 26); l.tx = clamp(files[l.file].tx - 6, left, right - l.tw); l.ty = y; y += room * 1.15; });
    for (const l of short) l.ty = y + l.row * room;
    y += a * room;
    for (const l of pool) l.ty = y + l.row * room;
    for (const l of rows) l.gap = Math.min((l.kind ? 14 : 26) * thick, (l.tw - 6) / l.marks.length);
    rest.forEach((f, i) => { f.tx = mix(left, right, (i + 0.5) / rest.length); f.th = 3; });
  }

  const lit = (l, t) => (S.mode === 'break' ? Math.max(0, ...l.marks.map((m) => (m.file === S.file ? 1 : heat(m.file, t)))) : 0);

  const picture = {
    find: 'Find a message, a thread or a file',
    label: `${D.name}: ${plural(lanes.length, 'place')} where work leaves the main thread, and ${plural(talks.length, 'kind')} of message. Use the search field or the arrow keys to follow one.`,
    items: () => stories.map((s) => ({ text: s.title, more: s.ask ? 'to ' + lanes[s.lane].name : lanes[s.lane].kind === 2 ? 'task' : 'thread', key: (s.title + ' ' + lanes[s.lane].name + ' ' + files[lanes[s.lane].file].path).toLowerCase(), go: () => pick(s) })),
    alive: () => S.mode === 'follow' && now && (S.touring || performance.now() - since < now.end + 600),
    broken(found) {
      const n = rows.filter((l) => l.marks.some((m) => found.dist[m.file] >= 0)).length;
      return n ? ` and <b style="color:${TONE.break}">${plural(n, 'thread or task').replace('tasks', 'task').replace(/^(?!1 )(\S+) thread or task/, '$1 threads and tasks')}</b>` : '';
    },
    follow(step) {
      if (!tour.length) return;
      if (step || !now) at = (at + step + tour.length) % tour.length;
      choose(step || !now ? tour[at] : now.s);
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      if (S.mode === 'follow' && S.touring && !calm.matches && now && t - since > now.end + 2400 && !S.hover) picture.follow(1);
      const run_ = S.mode === 'follow' && now ? (calm.matches ? Infinity : Math.max(0, t - since)) : 0;
      for (const f of files) {
        if (!f.placed) { f.x = f.tx; f.h = 0; f.placed = true; }
        ease(f, 'x', f.tx, dt, 7); ease(f, 'h', alive(f) ? f.th : 0, dt, 7);
        f.y = /\.rs$/.test(f.path) ? ground - f.h / 2 : band()[1] + 13;
      }
      for (const l of rows) {
        if (!l.placed) { l.x = l.tx; l.y = l.ty; l.w = 0; l.placed = true; }
        ease(l, 'x', l.tx, dt, 7); ease(l, 'y', l.ty, dt, 7); ease(l, 'w', alive(files[l.file]) ? l.tw : 0, dt, 6);
        l.marks.forEach((m, i) => { m.x = l.x + 4 + i * l.gap; });
      }
      sky(t);
      wires(t);
      hang(t, run_);
      if (S.mode === 'follow' && now) story(run_);
    },
    pick(x, y) {
      for (const l of rows) if (y > l.y - 17 && y < l.y + hang_ + 5 && x > l.x - 4 && x < l.x + l.w + 4) {
        const m = y > l.y - 2 ? l.marks.find((e) => Math.abs(e.x + l.gap / 2 - 2 - x) < l.gap / 2) : null;
        if (m && S.mode !== 'follow') return { ...about(files[m.file]), key: 'm' + l.i + ':' + m.file, x: m.x, y: l.y };
        const s = stories.find((e) => (lanes[e.lane].twin || lanes[e.lane]) === l);
        return { key: 'l' + l.i + (m ? ':' + m.file : ''), x: m ? m.x : l.x, y: l.y, text: m ? files[m.file].path : '', more: m && m.fn ? m.fn + ', line ' + m.line : '', go: s ? () => pick(s) : undefined, file: l.file };
      }
      if (y > ground - SKY - 8 && y < ground + 8) {
        let best = null, near = 7 / S.cam.k;
        for (const f of program) { const d = Math.abs(x - f.x); if (alive(f) && d < near && y > ground - f.h - 10) { near = d; best = f; } }
        if (best) return { ...about(best), key: 'f' + best.i, x: best.x, y: ground - best.h };
      }
      return null;
    },
  };
  function pick(s) { S.mode = 'follow'; S.touring = false; at = Math.max(0, tour.indexOf(s)); choose(s); sync(); }

  function sky(t) {
    const w = Math.max(1, (W - 80) / program.length * 0.72);
    for (const f of rest) if (f.h > 0.1) { c.fillStyle = tint(f, t, '#45433f'); c.fillRect(f.x - 1, band()[1] + 12, 2, f.h); }
    for (const f of program) {
      if (f.h < 0.1) continue;
      c.fillStyle = tint(f, t, S.mode === 'follow' ? '#5b5854' : '#7d7a74');
      c.fillRect(f.x - w / 2, ground - f.h, w, f.h);
    }
    c.fillStyle = '#4d4a47'; c.fillRect(40, ground, W - 80, 1.5);
    font(13, 600, 'semi-condensed'); write(D.front, 40, ground - SKY - 14, MID);
    font(11.5, 480);
    const free = placer();
    for (const [area, a, b] of [...labels].sort((p, q) => q[2] - q[1] - p[2] + p[1])) {
      const parts = D.areas[area].split('/').filter((part) => part !== 'src'), text = parts.slice(-1)[0] || 'src', wide = c.measureText(text).width, x = (a + b) / 2;
      if (b - a > 12 && free(x - wide / 2 - 5, 0, x + wide / 2 + 5, 1)) write(text, x, ground + 15, DIM, 'center', 4);
    }
  }

  /* Every message there is, faint; and where each short thread leaves the main one. */
  function wires(t) {
    c.lineWidth = 0.9;
    for (const k of talks) {
      if (k.from === k.to || !k.got || !k.sent.length || !alive(files[k.file])) continue;
      const a = spot(k.from, k.sent[0][0]), b = spot(k.to, k.got[0]);
      const hot = S.mode === 'break' ? Math.min(Math.max(heat(k.sent[0][0], t), k.sent[0][0] === S.file), 1) : 0;
      c.globalAlpha = S.mode === 'break' ? 0.05 + hot * 0.5 : 0.3;
      c.strokeStyle = S.mode === 'break' ? blend(DIM, TONE.break, hot) : k.from < 0 ? TONE.follow : '#cfcbc4';
      const push = k.from < 0 ? -3 : 3;
      c.beginPath(); trace(drop(a.x + push, a.y, b.x + push, b.y)); c.stroke();
    }
    c.setLineDash([1.5, 4]);
    for (const l of rows) if (l.w > 2) {
      const hot = lit(l, t);
      c.globalAlpha = S.mode === 'break' ? 0.1 + hot * 0.4 : 0.3; c.strokeStyle = S.mode === 'break' ? blend(DIM, TONE.break, hot) : DIM;
      c.beginPath(); trace(drop(files[l.file].x, ground, l.marks[0].x, l.y)); c.stroke();
    }
    c.setLineDash([]);
    c.globalAlpha = 1;
  }

  function hang(t, passed) {
    const chosen = S.mode === 'follow' && now ? now.s.lane : -1;
    for (const l of rows) {
      if (l.w < 2) continue;
      const mine = l.i === chosen, hot = lit(l, t);
      let tone = mine ? TONE.follow : S.mode === 'break' ? blend(LOW, TONE.break, hot) : S.mode === 'follow' ? '#56534f' : '#7d7a74';
      c.fillStyle = tone;
      if (l.kind === 0) { c.globalAlpha = mine ? 0.5 : 0.35; c.fillRect(40, l.y, W - 80, 1); c.globalAlpha = 1; }
      c.fillRect(l.x, l.y - (l.kind === 0 ? 1 : 0.5), l.w, l.kind === 0 ? 3 : 1.5);
      l.marks.forEach((m, i) => {
        const f = files[m.file];
        if (!alive(f)) return;
        const reached = mine && passed > now.start + i * 60, h = 3 + Math.sqrt((f.lines || 1) / longest) * hang_;
        c.fillStyle = S.mode === 'follow' ? (reached ? TONE.follow : mine ? '#8a6a35' : l.kind === 0 ? '#6f6c67' : l.kind === 1 ? '#5b5854' : '#45433f') : tint(f, t, '#6f6c67');
        c.fillRect(m.x, l.y + 2, Math.max(1.5, l.gap - 3), h);
      });
      font(l.kind === 0 ? 17 : lanes.length < 14 ? 15 : 12.5, l.kind === 0 ? 660 : 540);
      write(l.name, l.x, l.y - 6, mine ? INK : S.mode === 'break' ? blend(DIM, '#ff8f74', hot) : l.kind === 0 ? '#c9c6c0' : l.kind === 1 ? MID : DIM, 'left', 4);
    }
  }

  function story(passed) {
    const [y0] = band(), said = [];
    for (const leg of now.legs) {
      const a = spot(...leg.a), b = spot(...leg.b), k = clamp((passed - leg.t) / LEG);
      const flat = leg.a[0] < 0 && leg.b[0] < 0, over = ground - 40 - Math.min(40, Math.abs(a.x - b.x) * 0.1);
      const p = flat ? [a.x, a.y, a.x, over, b.x, over, b.x, b.y] : drop(a.x, a.y, b.x, b.y);
      c.globalAlpha = 0.2; c.strokeStyle = INK; c.lineWidth = 1; c.beginPath(); trace(p); c.stroke(); c.globalAlpha = 1;
      run(p, k * k * (3 - 2 * k), leg.b[0] < 0 && leg.a[0] >= 0 ? INK : TONE.follow, 2);
      if (leg.name && k > 0) said.push([leg.name, ...along(p, 0.5), k, leg.b[0] < 0 && leg.a[0] >= 0 ? -1 : 1]);
    }
    for (const n of now.notes) if (n.lane < 0 && passed >= n.t) {
      const f = files[n.file], h = f.h + 6;
      c.fillStyle = INK; c.fillRect(f.x - 1.5, ground - f.h, 3, f.h + 3);
      const right = f.x > W - 260;
      font(14, 640); write(n.fn || f.name, f.x + (right ? -7 : 7), Math.max(y0 - 6, ground - h - 12), INK, right ? 'right' : 'left', 5);
      font(11.5, 470); write(f.name + ':' + n.line, f.x + (right ? -7 : 7), Math.max(y0 + 7, ground - h + 1), MID, right ? 'right' : 'left', 5);
    }
    for (const n of now.notes) if (n.lane >= 0 && passed >= n.t) {
      const p = mark(n.lane, n.file), right = p.x > W - 240;
      font(13, 620); write(`${n.fn} `, p.x + (right ? -4 : 2), p.y + hang_ + 14, INK, right ? 'right' : 'left', 5);
      const w = c.measureText(`${n.fn} `).width;
      font(11.5, 470); if (!right) write(files[n.file].name + ':' + n.line, p.x + 4 + w, p.y + hang_ + 14, MID, 'left', 5);
    }
    for (const [text, x, y, k, side] of said) { c.globalAlpha = k; font(15, 660); write(text, x + side * 10, y + 4 + side * 9, side > 0 ? TONE.follow : INK, side > 0 ? 'left' : 'right', 6); c.globalAlpha = 1; }
  }

  start(picture);
})();
