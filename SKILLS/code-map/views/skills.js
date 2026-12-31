/* Skill pack: a hanging scale of reading. What is always in context stands above the line; the rest hangs as deep as it costs to read. */
(() => {
  const LEG = 520;
  const lines = new Map(D.lines.map(([a, b, line]) => [a + ':' + b, line]));
  const code = (f) => !/\.(md|txt|json|ya?ml|csv|toml)$/i.test(f.path);
  const skills = D.skills.map(([name, file, always, body, read, run_, lost, manual], i) => {
    // Each file hangs from the one that first sends a reader to it.
    const mine = new Set([file, ...read]), parent = new Map(), queue = [file], kids = new Map([[file, []]]);
    for (const f of queue) for (const n of [...files[f].uses].sort((a, b) => (lines.get(f + ':' + a) || 0) - (lines.get(f + ':' + b) || 0))) if (mine.has(n) && n !== file && !parent.has(n)) { parent.set(n, f); kids.get(f).push(n); kids.set(n, []); queue.push(n); }
    return { i, name, file, always, body, read, run: run_, lost, manual, parent, kids, order: queue.slice(1), all: read.reduce((n, f) => n + files[f].lines, 0), x: 0, w: 0 };
  });
  const cells = [], home = new Map(skills.map((s) => [s.file, s])), hung = new Set();
  // A skill that sends the reader to another skill, once per pair.
  const pairs = [...new Map(skills.flatMap((s) => [s.file, ...s.read].flatMap((i) => files[i].uses.filter((n) => home.has(n) && home.get(n) !== s).map((n) => [s.i + ':' + n, [s, home.get(n)]])))).values()];
  for (const s of skills) files[s.file].name = s.name + '/SKILL.md';
  let line = 0, floor = 0, scale = 0.02, size = '', held = null, at = 0, since = 0, grid = [];
  const few = skills.length === 1;

  const wide = (s, f) => { const under = s.kids.get(f) || []; return Math.max(1, under.reduce((n, k) => n + wide(s, k), 0)); };
  function arrange() {
    const [y0, y1] = band(), left = 40, right = W - 126, key = W + ':' + H;
    if (key === size) return;
    size = key;
    const most = Math.max(...skills.map((s) => s.always));
    line = y0 + 74; floor = y1 - 42;
    // One scale for all of it. The few files longer than the picture run off its foot and say how long they are.
    const ends = [];
    for (const s of skills) { const dive = (f, y) => { const end = y + (f === s.file ? s.body : files[f].lines); ends.push(end); for (const k of s.kids.get(f)) dive(k, end); }; dive(s.file, 0); }
    ends.sort((a, b) => a - b);
    scale = (floor - line) / Math.max(600, ends[Math.floor((ends.length - 1) * 0.93)] * 1.04);
    const step = [250, 500, 1000, 2000, 5000, 10000, 20000, 50000].find((n) => n * scale > 74) || 100000;
    grid = []; for (let n = step; line + n * scale < floor; n += step) grid.push(n);
    const total = skills.reduce((n, s) => n + Math.pow(wide(s, s.file), 0.8) + 0.7, 0), gap = Math.min(26, (right - left) * 0.2 / skills.length), unit = (right - left - gap * (skills.length - 1)) / total;
    cells.length = 0; hung.clear();
    let x = left;
    for (const s of skills) {
      s.x = x; s.w = (Math.pow(wide(s, s.file), 0.8) + 0.7) * unit; s.capH = 6 + s.always / most * 46;
      const hang = (f, x0, w, y, deep, from) => {
        const cost = f === s.file ? s.body : files[f].lines, cell = { key: s.i + ':' + f, s, f, from, deep, tx: x0, tw: w, ty: y, th: Math.max(1.5, cost * scale), cost, x: x0, w, y, h: 0 };
        cells.push(cell); hung.add(f);
        const under = s.kids.get(f), sum = under.reduce((n, k) => n + wide(s, k), 0);
        let at_ = x0;
        for (const k of under) { const part = w * wide(s, k) / sum; hang(k, at_, part, y + cost * scale, deep + 1, cell); at_ += part; }
      };
      hang(s.file, x, s.w, line, 0, null);
      x += s.w + gap;
    }
    for (const f of files) { f.tx = 0; f.ty = 0; }
    for (const cell of [...cells].reverse()) { const f = files[cell.f]; f.tx = cell.tx + cell.tw / 2; f.ty = Math.min(floor - 6, cell.ty + cell.th / 2); }
    // At most four rows, however many files a narrow skill has.
    for (const s of skills) {
      const list = [...s.run, ...s.lost].filter((i) => !hung.has(i)), per = Math.max(1, Math.floor(s.w / 7), Math.ceil(list.length / 4)), pitch = Math.min(7, s.w / per);
      list.forEach((i, n) => { files[i].tx = s.x + (n % per + 0.5) * pitch; files[i].ty = floor + 13 + Math.floor(n / per) * 7; files[i].q = clamp(pitch - 2, 1, 5); });
    }
  }
  const chain = (cell) => { const list = []; for (let e = cell; e; e = e.from) list.unshift(e); return list; };
  const at_ = (cell) => skills[0].always * few + chain(cell).reduce((n, e) => n + e.cost, 0);

  /* One skill opens file by file. In a pack of one skill the tour walks its files instead. */
  const stops = () => (few ? cells.filter((e) => e.deep) : skills);
  const now = () => held || stops()[at % Math.max(1, stops().length)] || skills[0];
  const isCell = (e) => e.f !== undefined;
  function heading() {
    const e = now();
    if (isCell(e)) {
      const f = files[e.f], up = e.from, where = up ? lines.get(up.f + ':' + e.f) : 0;
      title(f.name, `<b style="color:${TONE.follow}">${plural(e.cost, 'token')}</b>${up ? `, named by ${files[up.f].name} line ${where}` : ''}, <b style="color:${INK}">${plural(e.s.always + chain(e).reduce((n, q) => n + q.cost, 0), 'token')}</b> read by then`, f.path);
      return;
    }
    const words = [`${plural(e.always, 'token')} always`, `<b style="color:${INK}">${e.body.toLocaleString('en')} when ${e.manual ? 'called' : 'used'}</b>`];
    if (e.read.length) words.push(`<b style="color:${TONE.follow}">${e.all.toLocaleString('en')} more</b> in ${plural(e.read.length, 'file')} it can open`);
    if (e.lost.length) words.push(`<b style="color:${TONE.break}">${plural(e.lost.length, 'file')} nothing names</b>`);
    title(e.name, words.join(', '), files[e.file].path);
  }
  function hold(e) { held = e; const n = stops().indexOf(e); if (n >= 0) at = n; S.mode = 'follow'; S.touring = false; since = performance.now(); heading(); sync(); }

  const picture = {
    unit: 'token', alone: 'Nothing here names it',
    find: 'Find a skill or a file',
    label: `${D.name}: ${plural(skills.length, 'skill')} and how much each one makes an agent read. Use the search field or the arrow keys.`,
    items: () => skills.map((s) => ({ text: s.name, more: 'skill', key: s.name.toLowerCase(), go: () => hold(s) })),
    alive: () => S.mode === 'follow' && (S.touring || performance.now() - since < 6000),
    broken(found) {
      const n = skills.filter((s) => [s.file, ...s.read].some((f) => found.dist[f] >= 0)).length;
      return n && !few ? ` in <b style="color:${TONE.break}">${plural(n, 'skill')}</b>` : '';
    },
    follow(by) { const n = Math.max(1, stops().length); if (by) at = (at + by + n) % n; held = S.touring || !by && !held ? null : by ? stops()[at] : held; since = performance.now(); heading(); },
    layout() { if (W) { arrange(); if (S.mode === 'follow') heading(); } },
    draw(t, dt) {
      const e = now(), passed = S.mode !== 'follow' ? 0 : calm.matches ? Infinity : t - since;
      const end = isCell(e) ? (e.deep + 1) * LEG : LEG * 2 + e.order.length * 90;
      if (S.mode === 'follow' && S.touring && !calm.matches && !S.hover && passed > end + 2100) picture.follow(1);
      for (const f of files) { if (!f.placed) f.placed = true; f.x = f.tx; f.y = f.ty; ease(f, 's', alive(f) ? 1 : 0, dt, 7); }
      for (const cell of cells) { ease(cell, 'x', cell.tx, dt, 7); ease(cell, 'w', cell.tw, dt, 7); ease(cell, 'y', cell.ty, dt, 7); ease(cell, 'h', alive(files[cell.f]) ? cell.th : 0, dt, 5); }
      ruler();
      columns(t, e, passed);
      foot(t, e);
      links(t, e);
    },
    pick(x, y) {
      if (y < line && y > line - 74) { const s = skills.find((q) => x >= q.x && x <= q.x + q.w); return s ? { key: 's' + s.i, x: s.x, y: line - s.capH, text: s.name, more: plural(s.always, 'token') + ' always in context', go: () => hold(s) } : null; }
      const cell = cells.find((q) => x >= q.x && x <= q.x + q.w && y >= q.y && y <= Math.min(floor, q.y + q.h));
      if (cell) return { ...about(files[cell.f]), key: 'c' + cell.key, x: cell.x + cell.w / 2, y, go: S.mode === 'follow' ? () => hold(cell.deep ? cell : cell.s) : undefined };
      if (y > floor + 4) for (const f of files) if (Math.abs(f.x - x) < 4 && Math.abs(f.y - y) < 4) return { ...about(f), key: 'f' + f.i, x: f.x, y: f.y };
      return null;
    },
  };

  function ruler() {
    font(12, 480);
    for (const n of grid) { const y = line + n * scale; c.fillStyle = '#1e1d1c'; c.fillRect(40, y, W - 166, 1); write(n.toLocaleString('en'), W - 40, y + 4, DIM, 'right'); }
    write('tokens', W - 40, line + 4, DIM, 'right');
    c.fillStyle = '#6f6c67'; c.fillRect(40, line, W - 166, 1.5);
  }
  function columns(t, e, passed) {
    const path = isCell(e) ? chain(e) : null, order = path ? null : new Map(e.order.map((f, i) => [f, i]));
    for (const s of skills) {
      const mine = S.mode === 'follow' && (path ? path[0].s === s : s === e), hot = S.mode === 'break' ? (s.file === S.file ? 1 : heat(s.file, t)) : 0, w = Math.max(1, s.w - (s.w > 6 ? 2 : 0.5)), shown = files[s.file].s;
      c.fillStyle = S.mode === 'break' ? blend(LOW, TONE.break, hot) : S.mode === 'grow' ? tint(files[s.file], t) : mine ? INK : '#6f6c67';
      c.fillRect(s.x, line - s.capH * shown, w, s.capH * shown);
      font(clamp(s.w * 0.12, 11.5, 17), mine ? 680 : 560);
      if (s.w > 46 && shown > 0.5) write(cut(s.name, s.w - 4), s.x, line - s.capH - 8, S.mode === 'break' ? blend(DIM, '#ff8f74', hot) : mine ? INK : MID, 'left', 5);
    }
    if (skills.some((s) => s.w <= 46) && !path && S.mode === 'follow') { font(16, 680); const flip = e.x > W - 300; write(e.name, flip ? e.x + e.w : e.x, line - e.capH - 8, INK, flip ? 'right' : 'left', 6); }
    for (const cell of cells) {
      if (cell.h < 0.2) continue;
      const f = files[cell.f], bottom = Math.min(floor, cell.y + cell.h), h = bottom - cell.y - 1.5, w = Math.max(0.8, cell.w - (cell.w > 5 ? 2 : 0.4));
      if (h <= 0) continue;
      const rest = cell.deep ? (cell.deep % 2 ? '#3f3d3a' : '#35332f') : '#5b5854';
      c.fillStyle = S.mode === 'follow' ? (cell.s === (path ? path[0].s : e) ? rest : '#262421') : tint(f, t, cell.deep ? '#5b5854' : '#7d7a74');
      c.fillRect(cell.x, cell.y + 1.5, w, h);
      // Reading fills a file from its first line down.
      let full = 0;
      if (S.mode === 'follow') {
        if (path) { const n = path.indexOf(cell); if (n >= 0) full = clamp((passed - n * LEG) / LEG); }
        else if (cell.s === e) full = cell.deep ? clamp((passed - LEG - (order.get(cell.f) || 0) * 90) / LEG) : clamp(passed / LEG);
      }
      if (full > 0) { c.globalAlpha = path || !cell.deep ? 1 : 0.85; c.fillStyle = cell.deep ? TONE.follow : '#cfcbc4'; c.fillRect(cell.x, cell.y + 1.5, w, h * full); c.globalAlpha = 1; }
      const ink = full > 0.6 || S.mode === 'break' && cell.f === S.file ? BG : S.mode === 'follow' ? '#a19e98' : S.mode === 'break' && S.dist[cell.f] >= 0 ? INK : '#c9c6c0', text = f.name.replace(/\.(md|json)$/, '');
      if (!cell.deep) { if (w > 40 && h > 18) { font(12.5, 580); write(cell.cost.toLocaleString('en'), cell.x + 7, cell.y + 17, ink); } }
      else if (w > 62 && h > 18) { font(12.5, 580); write(cut(text, w - 12), cell.x + 7, cell.y + 17, ink); if (h > 34) { font(11.5, 460); write(cell.cost.toLocaleString('en'), cell.x + 7, cell.y + 31, ink); } }
      else if (w > 12 && h > 46) { c.save(); c.translate(cell.x + w / 2 - 4, cell.y + 9); c.rotate(Math.PI / 2); font(12, 560); write(cut(text, h - 16), 0, 0, ink); c.restore(); }
      if (cell.y + cell.h > floor + 2 && w > 26) { font(11.5, 600); write(cell.cost > 9999 ? Math.round(cell.cost / 1000) + 'k' : cell.cost.toLocaleString('en'), cell.x + w / 2, floor - 7, ink, 'center'); }
    }
  }
  /* Code an agent runs without reading it, and files no skill names. */
  function foot(t, e) {
    font(12, 520);
    for (const s of skills) for (const [list, tone] of [[s.run, '#6f6c67'], [s.lost, TONE.break]]) for (const i of list) {
      const f = files[i];
      if (f.s < 0.05 || hung.has(i)) continue;
      const q = f.q * f.s;
      c.fillStyle = S.mode === 'follow' ? (tone === TONE.break ? tone : s === e || isCell(e) && e.s === s ? '#c9c6c0' : tone) : tint(f, t, tone);
      c.fillRect(f.x - q / 2, f.y - q / 2, q, q);
    }
    if (skills.some((s) => s.run.length)) write('run, not read', W - 40, floor + 18, DIM, 'right');
  }
  /* Skills that send the reader to another skill. */
  function links(t, e) {
    for (const [s, other] of pairs) {
      const mine = S.mode === 'follow' && !isCell(e) && (s === e || other === e), a = s.x + s.w / 2, b = other.x + other.w / 2, up = line - 66 - Math.min(20, Math.abs(a - b) * 0.05);
      c.globalAlpha = mine ? 0.9 : 0.14; c.strokeStyle = mine ? TONE.follow : '#8f8c86'; c.lineWidth = mine ? 1.6 : 0.8;
      c.beginPath(); c.moveTo(a, line - s.capH - 24); c.bezierCurveTo(a, up, b, up, b, line - other.capH - 24); c.stroke(); c.globalAlpha = 1;
    }
  }

  start(picture);
})();
