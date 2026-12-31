/* Web app: the wire in the middle. Screens on the left, server and tables on the right, one thread per request. */
(() => {
  const HUES = ['#f2a93b', '#f0765a', '#e58ab8', '#b7a1ee', '#d6dd6b', '#e9d3a6', '#cf8a55', '#c9c6c0'];
  // Role from the analysis -> column: share of the width, side the bar grows to, heading.
  const COLUMNS = [
    { x: 0.145, side: -1, name: 'Screens' }, { x: 0.262, side: -1, name: 'State' }, { x: 0.362, side: -1, name: 'Client' },
    { x: 0.468, side: 0, name: 'Shared' }, { x: 0.58, side: 1, name: 'Handlers' }, { x: 0.705, side: 1, name: 'Services' },
  ];
  const ROW = 33;
  const top_ = () => (VW < 900 ? 170 / fit : 168);
  const routes = D.requests.map(([verb, path, file, line, ways, services, tables], i) => {
    const parts = path.split('/').filter(Boolean);
    return { i, verb, path, file, line, ways, services, tables, group: '/' + parts.slice(0, parts[0] === 'api' ? 2 : 1).join('/'), x: 0, y: 0, s: 0, a: 0, touched: new Set() };
  });
  for (const r of routes) {
    r.touched.add(r.file);
    for (const way of r.ways) for (const step of way) r.touched.add(step[0]);
    for (const s of r.services) r.touched.add(s[0]);
  }
  // Routes that share a handler file do not break together: only what a request itself runs counts.
  const breaks = (r, dist, root) => { let best = -1; for (const i of r.touched) if ((i !== r.file || i === root) && dist[i] >= 0) best = best < 0 ? dist[i] : Math.min(best, dist[i]); return best; };
  const groups = [...new Set(routes.map((r) => r.group))];
  const sizes = new Map(groups.map((g) => [g, routes.filter((r) => r.group === g).length]));
  const hue = new Map([...groups].sort((a, b) => sizes.get(b) - sizes.get(a)).map((g, i) => [g, i < 7 ? HUES[i] : HUES[7]]));
  const tables = D.tables.map((name, i) => ({ i, name, x: 0, y: 0, hot: 0 }));

  // A file sits near the requests that use it, so threads cross as little as the code allows.
  const pull = files.map(() => [0, 0]);
  for (const r of routes) for (const f of r.touched) { pull[f][0] += r.i; pull[f][1]++; }
  const areaPull = D.areas.map(() => [0, 0]);
  files.forEach((f, i) => { if (pull[i][1]) { areaPull[f.area][0] += pull[i][0] / pull[i][1]; areaPull[f.area][1]++; } });
  const middle = routes.length / 2;
  const areaAt = areaPull.map(([sum, n]) => (n ? sum / n : middle));
  const columns = COLUMNS.map((column, role) => {
    const list = files.filter((f) => D.roles[f.i] === role);
    list.sort((a, b) => areaAt[a.area] - areaAt[b.area] || a.area - b.area || (pull[a.i][1] ? pull[a.i][0] / pull[a.i][1] : areaAt[a.area]) - (pull[b.i][1] ? pull[b.i][0] / pull[b.i][1] : areaAt[b.area]) || a.i - b.i);
    return { ...column, role, list, labels: [] };
  });
  const rest = files.filter((f) => D.roles[f.i] === 7);
  const longest = Math.max(...files.map((f) => f.lines));
  const bar = (f) => 3 + Math.sqrt(f.lines / longest) * 58;
  const tableUse = tables.map(() => 0);
  for (const r of routes) for (const [t] of r.tables) tableUse[t]++;

  let now = null, since = 0, open = new Map(), openTables = new Map(), tour = [], at = 0;
  const score = (r) => (r.ways[0] ? Math.min(3, r.ways[0].length) * 2 : 0) + Math.min(5, r.services.length) + (r.tables.length ? 4 + r.tables.some((t) => t[1]) * 2 : 0) - Math.max(0, r.services.length - 7) - r.services.filter((s) => s[4]).length + (r.verb !== 'GET') * 4 - r.path.split('/').length;
  // The tour starts with complete stories and changes subject each time.
  const ranked = [...routes].sort((a, b) => score(b) - score(a));
  const seen = new Map();
  tour = ranked.map((r) => { const n = seen.get(r.group) || 0; seen.set(r.group, n + 1); return [n, r]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  /* The steps of one request, each with the moment the signal reaches it. */
  function story(r) {
    const legs = [], nodes = new Map();
    let clock = 0;
    const LEG = 380;
    const way = r.ways[0] || [];
    way.forEach((step, i) => { nodes.set('f' + step[0], { file: step[0], name: step[1], line: step[2], t: clock }); if (i < way.length - 1) { legs.push({ a: ['f', step[0]], b: ['f', way[i + 1][0]], t: clock }); clock += LEG; } });
    if (way.length) { legs.push({ a: ['f', way[way.length - 1][0]], b: ['r', r.i], t: clock }); clock += LEG; }
    const wire = clock;
    legs.push({ a: ['r', r.i], b: ['f', r.file], t: clock }); clock += LEG;
    if (!nodes.has('f' + r.file)) nodes.set('f' + r.file, { file: r.file, name: '', line: r.line, t: clock });
    const reached = r.services.map((s) => {
      let depth = 0, p = s[3];
      while (p >= 0 && depth < 8) { depth++; p = r.services[p][3]; }
      return clock + (depth + 1) * LEG;
    });
    r.services.forEach((s, i) => {
      const from = s[3] >= 0 ? r.services[s[3]][0] : r.file;
      if (from !== s[0]) legs.push({ a: ['f', from], b: ['f', s[0]], t: reached[i] - LEG, guess: s[4] });
      const old = nodes.get('f' + s[0]);
      if (!old) nodes.set('f' + s[0], { file: s[0], name: s[1], line: s[2], t: reached[i] });
      else if (!old.name) { old.name = s[1]; old.line = s[2]; }
    });
    r.tables.forEach(([t, writes, from]) => {
      const start = from >= 0 ? reached[from] : clock;
      legs.push({ a: ['f', from >= 0 ? r.services[from][0] : r.file], b: ['t', t], t: start, writes });
      nodes.set('t' + t, { table: t, writes, t: start + LEG });
    });
    return { legs, nodes, wire, end: Math.max(...legs.map((l) => l.t)) + LEG, LEG };
  }

  function choose(r) {
    now = { r, ...story(r) };
    since = performance.now();
    const words = [];
    const who = new Set(r.ways.map((w) => w[0][0])).size, writes = r.tables.filter((t) => t[1]).map((t) => D.tables[t[0]]), reads = r.tables.filter((t) => !t[1]).map((t) => D.tables[t[0]]);
    const few = (list) => list.slice(0, 2).join(', ') + (list.length > 2 ? ` and ${list.length - 2} more` : '');
    if (!who) words.push('No caller found here');
    words.push(plural(new Set([...r.touched]).size, 'file'));
    if (writes.length) words.push(`writes <b style="color:${TONE.follow}">${few(writes)}</b>`);
    if (reads.length) words.push(`reads ${few(reads)}`);
    title(`${r.verb} ${r.path}`, words.join(', '));
    picture.layout();
    wake();
  }

  const spot = ([kind, i]) => (kind === 'f' ? files[i] : kind === 'r' ? routes[i] : tables[i]);

  /* Which rows open up to be read. Everything else gives them room. */
  function opened() {
    open = new Map(); openTables = new Map();
    if (S.mode === 'follow' && now) for (const n of now.nodes.values()) n.table === undefined ? open.set(n.file, n) : openTables.set(n.table, n);
    if (S.mode === 'break' && S.file >= 0) {
      open.set(S.file, { file: S.file, name: files[S.file].name, root: true });
      const room = columns.map(() => 7);
      const near = files[S.file].usedBy.slice().sort((a, b) => files[b].usedBy.length - files[a].usedBy.length);
      for (const i of near) { const role = D.roles[i]; if (role < 6 && room[role]-- > 0 && !open.has(i)) open.set(i, { file: i, name: files[i].name }); }
    }
  }

  const picture = {
    find: 'Find a route or a file',
    label: `${D.name}: ${routes.length} requests between screens, server and tables. Use the search field or the arrow keys to follow one.`,
    items: () => routes.map((r) => ({ text: `${r.verb} ${r.path}`, key: `${r.verb} ${r.path}`.toLowerCase(), go: () => { S.mode = 'follow'; S.touring = false; choose(r); sync(); } })),
    alive: () => S.mode === 'follow' && now && (S.touring || performance.now() - since < now.end + 600),
    broken(found) {
      const hit = routes.filter((r) => breaks(r, found.dist, S.file) >= 0).length;
      return hit ? ` and <b style="color:${TONE.break}">${plural(hit, 'request')}</b>` : '';
    },
    follow(step) {
      if (!step && now) { choose(now.r); return; }
      at = (at + step + tour.length) % tour.length;
      choose(tour[at]);
    },
    layout() {
      if (!W) return;
      opened();
      const top = top_(), bottom = H - (VW < 900 ? 150 / fit : 132), tall = bottom - top;
      for (const column of columns) {
        const centre = column.role === 3, from = centre ? top + tall * 0.66 : top, room = bottom - from;
        const shown = column.list.filter(alive), wide = shown.filter((f) => open.has(f.i)).length;
        let gaps = 0;
        for (let i = 1; i < shown.length; i++) gaps += shown[i].area !== shown[i - 1].area;
        const gap = Math.min(7, room * 0.12 / (gaps || 1));
        const unit = clamp((room - wide * ROW - gaps * gap) / ((shown.length - wide) || 1), 0.35, 13);
        const used = wide * ROW + gaps * gap + (shown.length - wide) * unit;
        let y = from + Math.max(0, (room - used) / 2), begin = y;
        column.labels = [];
        column.unit = unit;
        shown.forEach((f, i) => {
          if (i && f.area !== shown[i - 1].area) { column.labels.push([shown[i - 1].area, begin, y]); y += gap; begin = y; }
          const h = open.has(f.i) ? ROW : unit;
          f.tx = W * column.x; f.ty = y + h / 2; f.th = open.has(f.i) ? 5 : Math.max(0.6, unit * 0.72);
          y += h;
        });
        if (shown.length) column.labels.push([shown[shown.length - 1].area, begin, y]);
      }
      const spine = [top, top + tall * 0.6], gapR = Math.min(5, tall * 0.1 / groups.length);
      const unitR = Math.min(12, (spine[1] - spine[0] - gapR * groups.length) / routes.length);
      let y = spine[0] + Math.max(0, (spine[1] - spine[0] - unitR * routes.length - gapR * groups.length) / 2), old = '';
      for (const g of groups) for (const r of routes) if (r.group === g) { if (old && old !== g) y += gapR; old = g; r.tx = W * 0.468; r.ty = y + unitR / 2; r.th = Math.max(0.8, unitR * 0.7); y += unitR; }
      const more = openTables.size * 20, unitT = Math.min(24, (tall - more) / (tables.length || 1));
      y = top + Math.max(0, (tall - unitT * tables.length - more) / 2);
      for (const t of tables) { const h = unitT + (openTables.has(t.i) ? 20 : 0); t.tx = W * 0.865; t.ty = y + unitT / 2; t.size = clamp(unitT * 0.74, 7, 14); y += h; }
      rest.forEach((f, i) => { f.tx = mix(W * 0.09, W * 0.95, (i + 0.5) / rest.length); f.ty = H - (VW < 900 ? 128 / fit : 98); f.th = 1; });
    },
    draw(t, dt) {
      if (S.mode === 'grow') picture.layout();
      const run_ = S.mode === 'follow' && now ? (calm.matches ? Infinity : t - since) : 0;
      if (S.mode === 'follow' && S.touring && now && t - since > now.end + 2600 && !S.hover) { picture.follow(1); }
      for (const f of files) {
        const on = alive(f);
        if (!f.placed) { f.x = f.tx; f.y = f.ty; f.placed = true; f.h = 0; f.w = 0; }
        ease(f, 'x', f.tx, dt, 7); ease(f, 'y', f.ty, dt, 7);
        ease(f, 'h', on ? f.th : 0, dt, 8); ease(f, 'w', on ? bar(f) : 0, dt, 7);
      }
      for (const r of routes) { if (!r.placed) { r.x = r.tx; r.y = r.ty; r.placed = true; r.w = 0; } ease(r, 'x', r.tx, dt); ease(r, 'y', r.ty, dt); ease(r, 'w', alive(files[r.file]) ? 15 : 0, dt); }
      for (const q of tables) { if (!q.placed) { q.x = q.tx; q.y = q.ty; q.placed = true; q.f = q.size; } ease(q, 'x', q.tx, dt); ease(q, 'y', q.ty, dt, 8); ease(q, 'f', q.size, dt); }

      const hit = S.mode === 'break' ? routes.map((r) => { const d = S.dist ? breaks(r, S.dist, S.file) : -1; return d < 0 ? 0 : calm.matches ? 1 : clamp((t - S.waveAt - d * STEP) / 260); }) : null;
      threads(t, hit);
      headings();
      bars(t);
      wire(t, hit);
      stored(t, run_);
      if (S.mode === 'follow' && now) signal(run_);
      if (S.mode === 'break' && S.file >= 0) breakLines(t);
      names(t, run_);
    },
    pick(x, y) {
      let best = null, near = 9 / S.cam.k;
      for (const q of tables) if (x > q.x - 8 && Math.abs(y - q.y) < q.f * 0.6) return { key: 't' + q.i };
      for (const r of routes) if (Math.abs(x - r.x) < 20) { const d = Math.abs(y - r.y); if (d < near) { near = d; best = { key: 'r' + r.i, x: r.x, y: r.y, text: `${r.verb} ${r.path}`, more: `${files[r.file].path}:${r.line}`, route: r, go: () => { S.mode = 'follow'; S.touring = false; at = tour.indexOf(r); choose(r); sync(); } }; } }
      if (best) return best;
      for (const f of files) {
        if (!alive(f)) continue;
        const role = D.roles[f.i], side = role === 7 ? 0 : COLUMNS[role].side;
        if (role === 7) { const d = Math.hypot(x - f.x, (y - f.y) * 0.4); if (d < near) { near = d; best = f; } continue; }
        const x0 = side < 0 ? f.x - f.w : side ? f.x : f.x - f.w / 2;
        if (x < x0 - 12 || x > x0 + f.w + 12) continue;
        const d = Math.abs(y - f.y);
        if (d < near) { near = d; best = f; }
      }
      return best ? { ...about(best), key: 'f' + best.i, x: best.x, y: best.y } : null;
    },
  };

  function threads(t, hit) {
    c.lineWidth = 0.8;
    const lit = S.hover && S.hover.route ? S.hover.route.group : null;
    for (const r of routes) {
      if (!alive(files[r.file])) continue;
      let alpha = S.mode === 'follow' ? 0.13 : S.mode === 'grow' ? 0.2 : 0.02 + hit[r.i] * 0.34;
      if (lit) alpha = r.group === lit ? 0.6 : 0.05;
      c.globalAlpha = alpha;
      c.strokeStyle = S.mode === 'break' ? blend(DIM, TONE.break, hit[r.i]) : hue.get(r.group);
      c.beginPath();
      const way = r.ways[0] || [];
      let p = r;
      for (let i = way.length - 1; i >= 0; i--) { const q = files[way[i][0]]; if (q !== p && alive(q)) { trace(curve(q.x, q.y, p.x - (p === r ? r.w : 0), p.y)); p = q; } }
      const h = files[r.file];
      trace(curve(r.x + r.w, r.y, h.x, h.y));
      for (const [table, , from] of r.tables) {
        const s = from >= 0 ? files[r.services[from][0]] : h;
        if (s !== h) trace(curve(h.x, h.y, s.x, s.y));
        trace(curve(s.x, s.y, tables[table].x - 8, tables[table].y));
      }
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  function headings() {
    font(13, 560, 'semi-condensed');
    for (const column of columns) if (column.list.length) {
      if (column.role === 3) { write('Shared', column.x * W, top_() + (H - (VW < 900 ? 150 / fit : 132) - top_()) * 0.66 - 12, MID, 'center', 5); continue; }
      write(column.name, column.x * W, top_() - 20, MID, column.side < 0 ? 'right' : 'left');
    }
    write('Routes', 0.468 * W, top_() - 20, MID, 'center');
    if (tables.length) write('Tables', 0.865 * W, top_() - 20, MID, 'left');
    if (rest.length) write('Tools', W * 0.09 - 12, H - (VW < 900 ? 128 / fit : 98) + 5, DIM, 'right');
    font(11.5, 480);
    for (const column of columns) {
      const reach = column.side < 0 ? 100 : 118;
      for (const [area, a, b] of column.labels) {
        if (b - a < 15) continue;
        const inside = column.list.some((f) => f.area === area && open.has(f.i));
        if (inside) continue;
        const text = cut(D.areas[area].split('/').filter((part) => part !== 'src').pop() || D.areas[area], reach - 24);
        const x = column.x * W + (column.side < 0 ? -70 : column.side ? 70 : 40);
        write(text, x, (a + b) / 2 + 4, DIM, column.side < 0 ? 'right' : 'left', 4);
      }
    }
  }

  function bars(t) {
    for (const f of files) {
      if (f.h <= 0.05) continue;
      const role = D.roles[f.i];
      let color = role === 7 ? '#4a4845' : '#8f8c86';
      if (S.mode === 'follow') color = open.has(f.i) ? INK : role === 7 ? LOW : '#5b5854';
      else if (S.mode === 'break') color = f.i === S.file ? INK : S.dist[f.i] > 0 ? burn(f.i, t) : LOW;
      else if (S.mode === 'grow') color = blend('#6f6c67', TONE.grow, fresh(f));
      c.fillStyle = color;
      if (role === 7) { c.fillRect(f.x - 1, f.y - f.w / 4, 2, f.w / 2); continue; }
      const side = COLUMNS[role].side, w = f.w;
      c.fillRect(side < 0 ? f.x - w : side ? f.x : f.x - w / 2, f.y - f.h / 2, w, f.h);
    }
  }

  function wire(t, hit) {
    for (const r of routes) {
      const chosen = S.mode === 'follow' && now && now.r === r;
      c.fillStyle = S.mode === 'break' ? blend(LOW, TONE.break, hit[r.i]) : hue.get(r.group);
      c.globalAlpha = S.mode === 'follow' ? (chosen ? 1 : 0.62) : 1;
      if (chosen) { c.fillStyle = INK; c.fillRect(r.x - 26, r.y - 2.5, 52, 5); } else c.fillRect(r.x - r.w, r.y - r.th / 2, r.w * 2, r.th);
    }
    c.globalAlpha = 1;
    font(12, 560);
    let from = null, y0 = 0, y1 = 0;
    const flush = () => { if (from && y1 - y0 > 13 && !(S.mode === 'follow' && now && now.r.group === from)) write(from.replace(/^\/api\//, ''), 0.468 * W + 22, (y0 + y1) / 2 + 4, S.mode === 'break' ? MID : hue.get(from), 'left', 5); };
    for (const r of [...routes].sort((a, b) => a.y - b.y)) { if (r.group !== from) { flush(); from = r.group; y0 = r.y; } y1 = r.y; }
    flush();
  }

  function stored(t, passed) {
    for (const q of tables) {
      const n = S.mode === 'follow' ? openTables.get(q.i) : null, on = n && passed >= n.t;
      ease(q, 'hot', on ? 1 : 0, 0.016, 10);
      let color = S.mode === 'follow' ? '#7d7a74' : S.mode === 'break' ? DIM : MID;
      if (n) color = blend(color, n.writes ? TONE.follow : INK, q.hot);
      c.fillStyle = color;
      c.fillRect(q.x - 6, q.y - 2.5, 5, 5);
      font(q.f + (n ? 2 : 0), n ? 640 : 480);
      write(cut(q.name, W - q.x - 26), q.x + 8, q.y + q.f * 0.34, color, 'left', 4);
      if (n) { font(12, 480); write(n.writes ? 'writes' : 'reads', q.x + 8, q.y + q.f * 0.34 + 13, MID, 'left', 4); }
    }
  }

  function signal(passed) {
    for (const leg of now.legs) {
      const a = spot(leg.a), b = spot(leg.b);
      const ax = leg.a[0] === 'r' ? a.x + 26 : a.x, bx = leg.b[0] === 'r' ? b.x - 26 : leg.b[0] === 't' ? b.x - 8 : b.x;
      const p = curve(ax, a.y, bx, b.y), k = clamp((passed - leg.t) / now.LEG);
      c.globalAlpha = 0.16; c.strokeStyle = INK; c.lineWidth = 1; c.beginPath(); trace(p); c.stroke();
      c.globalAlpha = 1;
      if (leg.guess) c.setLineDash([3, 4]);
      run(p, k * k * (3 - 2 * k), leg.writes === 0 ? INK : TONE.follow, 1.9);
      c.setLineDash([]);
    }
  }

  function breakLines(t) {
    c.lineWidth = 1; c.strokeStyle = TONE.break;
    for (const f of files) {
      if (S.dist[f.i] <= 0 || D.roles[f.i] === 7) continue;
      const h = heat(f.i, t), from = files[S.from[f.i]];
      if (!h) continue;
      c.globalAlpha = S.dist[f.i] === 1 ? 0.5 * h : 0.07 * h;
      c.beginPath(); trace(curve(from.x, from.y, f.x, f.y)); c.stroke();
    }
    c.globalAlpha = 1;
  }

  function names(t, passed) {
    for (const [i, n] of open) {
      const f = files[i], role = D.roles[i];
      if (role === 7 || !alive(f)) continue;
      const side = COLUMNS[role].side, tone = S.mode === 'break' ? (n.root ? INK : blend(MID, '#ff8f74', heat(i, t))) : passed >= n.t ? INK : MID;
      const next = side < 0 ? (role ? W * (COLUMNS[role].x - COLUMNS[role - 1].x) : W * COLUMNS[0].x - 14) : role === 5 ? W * 0.155 : role === 3 ? W * 0.1 : W * 0.118;
      const room = next - f.w - 16, x = side < 0 ? f.x - f.w - 8 : side ? f.x + f.w + 8 : f.x + f.w / 2 + 8, align = side < 0 ? 'right' : 'left';
      const main = n.name && n.name !== '<module>' ? n.name.split('.').pop() : f.name;
      const file = S.mode === 'break' ? D.areas[f.area].split('/').slice(-2).join('/') : f.name + ':' + n.line;
      c.globalAlpha = clamp(1.4 - Math.abs(f.y - f.ty) / 12); // names wait for their row, so they never cross
      font(14.5, 620); write(cut(S.mode === 'break' ? f.name : main, room), x, f.y - 1, tone, align, 5);
      font(12, 470); write(cut(file, room), x, f.y + 13, MID, align, 5);
    }
    c.globalAlpha = 1;
  }

  start(picture);
})();
