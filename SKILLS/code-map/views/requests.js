/* Each route joins the files that call it to the work its handler does. */
(() => {
  const [SERVER, , CLIENT, STORE, SCREEN, WORK, SHARED] = HUES;
  const columns = [
    [0.134, -1, 'Screens', 'screen', SCREEN], [0.248, -1, 'State', 'layers', SCREEN], [0.36, -1, 'Client', 'message', CLIENT],
    [0.46, 0, 'Shared', 'pair', SHARED], [0.565, 1, 'Handlers', 'server', SERVER], [0.695, 1, 'Services', 'main', WORK],
  ].map(([x, side, name, icon, color], role) => ({ role, x, side, name, icon, color, list: [], labels: [] }));
  const X = 0.46, DB = 0.841, ROW = 46;
  const top_ = () => VW <= 900 ? 165 / fit : 185;
  const foot = () => H - (VW <= 900 ? 145 / fit : 99);
  const action = (v) => v === 'DELETE' ? 'remove' : v === 'GET' ? 'read' : v === 'ALL' ? 'route' : 'write';
  const READ = '#d4dfaa', REMOVE = '#ff7f92';
  const ink = (icon) => icon === 'read' ? READ : icon === 'remove' ? REMOVE : TONE.follow;
  const names = D.areas.map((s) => s.split('/').filter((p) => p !== 'src').pop() || s);
  const tables = D.tables.map((name, i) => ({ i, name, kind: 't', icon: 'table', color: STORE }));
  const groups = new Map();
  const routes = D.requests.map(([verb, path, file, line, ways, services, tables], i) => {
    const parts = path.split('/').filter(Boolean), name = '/' + parts.slice(0, parts[0] === 'api' ? 2 : 1).join('/');
    if (!groups.has(name)) groups.set(name, []);
    const r = { i, verb, path, name, file, line, ways, services, tables, kind: 'r', icon: action(verb), touched: new Set([file]) };
    for (const way of ways) for (const [id] of way) r.touched.add(id);
    for (const [id] of services) r.touched.add(id);
    groups.get(name).push(r);
    return r;
  });
  const families = [...groups.values()];
  [...families].sort((a, b) => b.length - a.length).forEach((list, i) => {
    for (const r of list) r.color = HUES[i] || SAND;
  });
  // Two routes in the same handler file don't necessarily call the same services.
  const breaks = (r, dist, root) => { let best = Infinity; for (const i of r.touched) if ((i !== r.file || i === root) && dist[i] >= 0) best = Math.min(best, dist[i]); return best; };

  // A file sits near the requests that use it, so threads cross as little as the code allows.
  const pull = files.map(() => [0, 0]);
  for (const r of routes) for (const f of r.touched) { pull[f][0] += r.i; pull[f][1]++; }
  const areaPull = D.areas.map(() => [0, 0]);
  files.forEach((f, i) => { if (pull[i][1]) { areaPull[f.area][0] += pull[i][0] / pull[i][1]; areaPull[f.area][1]++; } });
  const middle = routes.length / 2;
  const areaAt = areaPull.map(([sum, n]) => (n ? sum / n : middle));
  const rest = [];
  const longest = Math.max(1, ...files.map((f) => f.lines));
  for (const f of files) {
    f.kind = 'f'; f.col = columns[D.roles[f.i]];
    f.color = f.col ? f.col.color : SAND;
    f.length = 4 + Math.sqrt(f.lines / longest) * 48;
    (f.col ? f.col.list : rest).push(f);
  }
  const mark = (a) => a.col && (a.icon === 'server' || a.col.role === 2) ? a.col.icon : a.icon;
  const centre = (f) => pull[f.i][1] ? pull[f.i][0] / pull[f.i][1] : areaAt[f.area];
  for (const col of columns) col.list.sort((a, b) => areaAt[a.area] - areaAt[b.area] || a.area - b.area || centre(a) - centre(b) || a.i - b.i);

  let now, since = 0, timer, at = 0, sharedY, lastCount, pointed;
  const open = new Map(), all = [...files, ...routes, ...tables];
  for (const a of all) {
    Object.assign(a, { hot: 0, focus: 0, lift: 0, links: [], w: 0, h: 0, th: 1, delay: 0 });
    a.rest = blend('#2d2d2d', a.color, a.kind === 'r' ? 0.76 : 0.56);
  }
  const score = (r) => (r.ways[0] ? Math.min(3, r.ways[0].length) * 2 : 0) + Math.min(5, r.services.length) + (r.tables.length ? 4 + r.tables.some((t) => t[1]) * 2 : 0) - Math.max(0, r.services.length - 7) - r.services.filter((s) => s[4]).length + (r.verb !== 'GET') * 4 - r.path.split('/').length;
  // The tour starts with complete stories and changes subject each time.
  const ranked = [...routes].sort((a, b) => score(b) - score(a));
  const seen = new Map();
  const tour = ranked.map((r) => { const n = seen.get(r.name) || 0; seen.set(r.name, n + 1); return [n, r]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  const LEG = 420, links = new Map();
  // One stroke per real edge, even when many requests share a service or call it more than once.
  function story(r) {
    const nodes = new Map(), legs = new Map(), handler = files[r.file];
    let clock = 220;
    function link(a, b, t, icon, guess = false) {
      if (a === b) return;
      const key = a.kind + a.i + ':' + b.kind + b.i;
      if (!links.has(key)) links.set(key, { a, b, routes: [], k: 0, light: 0 });
      const l = links.get(key);
      if (!legs.has(l)) { legs.set(l, { t, icon, guess }); l.routes.push(r); }
    }
    const way = r.ways[0] || [];
    way.forEach(([id, name, line], i) => {
      const a = files[id], b = i + 1 < way.length ? files[way[i + 1][0]] : r;
      nodes.set(a, { t: clock, name, line });
      if (a !== b) { link(a, b, clock, 'request'); clock += LEG; }
    });
    nodes.set(r, { t: clock, icon: r.icon });
    link(r, handler, clock, r.icon); clock += LEG;
    nodes.set(handler, { t: clock, line: r.line });
    const reached = [];
    r.services.forEach(([id, name, line, parent, guess], i) => {
      const from = parent < 0 ? handler : files[r.services[parent][0]], b = files[id];
      const t = parent < 0 ? clock : reached[parent];
      link(from, b, t, 'code', guess);
      reached[i] = t + (from === b ? 0 : LEG);
      if (!nodes.has(b)) nodes.set(b, { t: reached[i], name, line });
    });
    for (const [id, writes, from] of r.tables) {
      const t = from < 0 ? clock : reached[from], q = tables[id], icon = writes ? 'write' : 'read';
      const source = from < 0 ? handler : files[r.services[from][0]];
      if (from >= 0) {
        const [, name, line] = r.services[from];
        Object.assign(nodes.get(source), { name, line });
      }
      link(source, q, t, icon);
      nodes.set(q, { t: t + LEG, icon });
    }
    for (const i of r.touched) files[i].links.push(r);
    for (const [id] of r.tables) tables[id].links.push(r);
    r.links.push(r);
    return { nodes, legs, end: Math.max(...[...nodes.values()].map((n) => n.t)) };
  }
  for (const r of routes) Object.assign(r, story(r));
  let launch, mesh, sheen, width, ribbon;
  function choose(r) {
    if (r !== now) { now = r; since = performance.now(); at = tour.indexOf(r); }
    const writes = r.tables.filter((t) => t[1]).length, reads = r.tables.length - writes;
    const words = [plural(r.touched.size, 'file')];
    if (!r.ways.length) words.unshift('No caller found here');
    if (reads) words.push('reads ' + plural(reads, 'table'));
    if (writes) words.push('<b style="color:' + TONE.follow + '">writes ' + plural(writes, 'table') + '</b>');
    title(r.verb + ' ' + r.path, words.join(', '));
  }
  function go(r) { S.mode = 'follow'; S.touring = S.playing = false; choose(r); sync(); }
  function opened() {
    open.clear();
    if (S.mode === 'follow' && now) for (const [a, n] of now.nodes) open.set(a, n);
    if (S.mode === 'break' && S.file >= 0) {
      const root = files[S.file], room = columns.map(() => 6);
      open.set(root, { root: true });
      const near = [...root.usedBy].sort((a, b) => files[b].usedBy.length - files[a].usedBy.length);
      for (const i of near) if (files[i].col && room[D.roles[i]]-- > 0 && i !== S.file) open.set(files[i], {});
    }
    for (const [a, n] of open) { a.detail = n; a.offset = 0; }
  }
  function offsets() {
    if (S.mode === 'follow' && now) for (const { a, b } of now.legs.keys()) {
      for (const [f, other] of [[a, b], [b, a]]) if (f.col && (other.tx - f.tx) * (f.col.side || 1) > 0)
        f.offset = other.ty > f.ty ? -21 : 21;
      if (a.col?.role === 5 && b.kind === 't') for (const f of open.keys()) {
        if (f.col === a.col && !f.offset && (a.ty - f.ty) * (b.ty - f.ty) < 0)
          f.offset = a.ty > f.ty ? -18 : 18;
      }
    }
    for (const col of columns) {
      let above;
      for (const f of col.list) if (open.has(f)) {
        if (above && f.ty + f.offset - above.ty - above.offset < 32) {
          if (f.ty - above.ty >= 32) f.offset = above.offset;
          else above.offset = f.offset = 0;
        }
        above = f;
      }
    }
  }

  function rows(col, top, bottom) {
    const shown = col.list.filter(alive), room = bottom - top;
    const wide = shown.filter((f) => open.has(f)).length;
    const gaps = shown.filter((f, i) => i && f.area !== shown[i - 1].area).length;
    const gap = Math.min(8, room * 0.1 / (gaps || 1));
    const row = Math.min(ROW, room * 0.78 / (wide || 1));
    const unit = clamp((room - wide * row - gaps * gap) / (shown.length - wide || 1), 0.08, 17);
    const used = wide * row + gaps * gap + (shown.length - wide) * unit;
    let y = top + (room - used) / 2, group;
    col.labels = [];
    shown.forEach((f, i) => {
      if (!i || f.area !== group.first.area) {
        if (i) y += gap;
        group = { first: f, width: 0 };
        col.labels.push(group);
      }
      if (open.has(f)) group.busy = true;
      group.last = f; group.width = Math.max(group.width, f.length);
      const h = open.has(f) ? row : unit;
      f.tx = W * col.x; f.ty = y + h / 2; f.th = open.has(f) ? 5 : Math.max(0.5, unit * 0.72);
      y += h;
    });
  }

  function advance(a, t, dt, elapsed, broken, grow, over) {
    if (!a.placed || !a.on && !a.w && !a.h) return;
    const file = a.kind === 'f', n = open.get(a);
    const born = a.on && (calm.matches || t - launch >= a.delay);
    if (a.x !== a.tx) ease(a, 'x', a.tx, dt);
    if (a.y !== a.ty) ease(a, 'y', a.ty, dt);
    const h = born ? a.th : 0, w = born ? file ? a.length : a.kind === 'r' ? 16 : 1 : 0;
    if (a.h !== h) ease(a, 'h', h, dt, 10);
    if (a.w !== w) ease(a, 'w', w, dt);
    if (n || a.focus) ease(a, 'focus', n ? 1 : 0, dt, 12);
    a.reach = !broken ? 0 : file ? heat(a.i, t) : a.dist < Infinity ? calm.matches ? 1 : clamp((t - S.waveAt - a.dist * STEP) / 260) : 0;
    if (a.near || a.hot) ease(a, 'hot', a.near && (!broken || a.reach) ? 1 : 0, dt, 14);
    if (n || a.lift || over === a) {
      const arrived = n && (broken ? a.reach > 0 : elapsed >= n.t);
      spring(a, 'lift', (arrived ? 1 : 0) + (over === a && (!broken || a.reach) ? 0.55 : 0), dt);
    }
    if (broken) a.tone = file ? tint(a, t) : a.reach ? blend(LOW, TONE.break, a.reach) : LOW;
    else if (grow && a.kind !== 't') a.tone = blend(a.color, TONE.grow, fresh(file ? a : files[a.file]));
    else a.tone = a.color;
  }

  const picture = {
    find: 'Find a route or a file',
    label: D.name + ': ' + routes.length + ' requests between screens, server and tables. Use the search field or the arrow keys to follow one.',
    items: () => routes.map((r) => ({ text: r.verb + ' ' + r.path, icon: r.icon, key: (r.verb + ' ' + r.path).toLowerCase(), go: () => go(r) })),
    alive: () => !calm.matches && S.mode === 'follow' && now && performance.now() - since < now.end + 480,
    broken(found) {
      const hit = routes.filter((r) => (r.dist = breaks(r, found.dist, S.file)) < Infinity).length;
      return hit ? ' and <b style="color:' + TONE.break + '">' + plural(hit, 'request') + '</b>' : '';
    },
    follow(step) { choose(tour[(at + step + tour.length) % tour.length]); },
    layout() {
      if (!W) return;
      opened(); mesh = null;
      if (width !== W) {
        width = W;
        ribbon = ramp(W * columns[0].x, 0, W * DB, 0, SCREEN, CLIENT, TONE.follow, SERVER, WORK, STORE);
      }
      if (launch === undefined) launch = performance.now();
      const top = top_(), bottom = foot() - 33, tall = bottom - top;
      const wide = [...open.keys()].filter((a) => a.col === columns[3]).length;
      sharedY = bottom - Math.min(tall * 0.62, Math.max(tall * 0.30, wide * ROW + 44));
      for (const col of columns) rows(col, col.role === 3 ? sharedY : top, bottom);
      const spine = (columns[3].list.length ? sharedY - 45 : bottom) - top;
      const extra = open.has(now) ? 42 : 0, gap = Math.min(6, spine * 0.14 / families.length);
      const unit = Math.min(15, (spine - gap * (families.length - 1) - extra) / routes.length);
      let y = top + (spine - unit * routes.length - gap * (families.length - 1) - extra) / 2;
      for (const family of families) {
        for (const r of family) {
          const h = unit + (open.has(r) ? extra : 0);
          r.tx = W * X; r.ty = y + h / 2; r.th = Math.max(0.56, unit * 0.76); y += h;
        }
        y += gap;
      }
      const count = tables.filter((q) => open.has(q)).length;
      const row = Math.min(34, tall * 0.7 / (count || 1), Math.max(23, (tall - 12.4 * (tables.length - count)) / (count || 1)));
      const step = Math.min(29, (tall - row * count) / (tables.length - count || 1)), more = row - step;
      y = top + (tall - step * tables.length - count * more) / 2;
      for (const q of tables) {
        const h = step + (open.has(q) ? more : 0);
        q.tx = W * DB; q.ty = y + h / 2; q.th = h; y += h;
      }
      rest.forEach((f, i) => { f.tx = mix(W * 0.09, W * 0.97, (i + 0.5) / rest.length); f.ty = foot(); });
      offsets();
      for (const f of files) f.on = alive(f);
      for (const r of routes) r.on = files[r.file].on;
      for (const q of tables) q.on = q.links.some((r) => r.on);
      for (const a of all) if (!a.placed && a.tx != null) {
        a.x = a.tx; a.y = a.ty; a.placed = true; a.delay = 245 * a.x / W + 160 * (a.y - top) / tall;
      }
    },
    draw(t, dt) {
      const follow = S.mode === 'follow', broken = S.mode === 'break';
      if (S.mode === 'grow') {
        const n = files.reduce((n, f) => n + alive(f), 0);
        if (n !== lastCount) { lastCount = n; picture.layout(); }
      }
      const elapsed = calm.matches ? Infinity : t - since;
      const auto = follow && !calm.matches && S.touring && !S.hover && routes.length > 1;
      if (!auto || timer && timer.route !== now) { clearTimeout(timer?.id); timer = null; }
      if (auto && !timer) {
        timer = { route: now, id: setTimeout(() => {
          timer = null;
          if (S.mode === 'follow' && S.touring && !calm.matches && !S.hover) { picture.follow(1); picture.layout(); wake(); }
        }, Math.max(600, now.end + 2800 - elapsed)) };
      }
      const over = S.hover?.item;
      if (over !== pointed) {
        for (const a of all) a.near = false;
        pointed = over;
        if (over) {
          over.near = true;
          for (const r of over.links) {
            for (const a of r.nodes.keys()) a.near = true;
            r.near = true;
          }
        }
      }
      const grow = S.mode === 'grow';
      for (const a of all) advance(a, t, dt, elapsed, broken, grow, over);
      threads(dt, elapsed);
      if (broken) breakLines(t);
      objects();
      for (const l of links.values()) if (l.packet) {
        const [x, y, size, icon, color] = l.packet;
        light(x, y, size * 4.8, color, 0.72);
        stamp(x, y, size, icon, color);
      }
      labels();
    },
    pick(x, y) {
      let best, near = 10 / S.cam.k;
      for (const a of all) {
        if (!a.on || a.w < 0.05) continue;
        const dx = x - a.x, dy = Math.abs(y - a.y);
        if (a.kind === 't') {
          if (dx < -14 || x > W - 12 || dy > Math.max(7, a.h / 2, a.focus * 13)) continue;
        } else if (a.kind === 'r') {
          if (Math.abs(dx) > 21) continue;
        } else if (a.col) {
          const side = a.col.side, d = side < 0 ? -dx : dx;
          if (d < (side ? -13 : -a.w / 2 - 10) || d > Math.max(a.w + 10, a.focus * room(a))) continue;
        } else if (Math.abs(dx) > 7 || dy > 12) continue;
        if (a.col && a.focus > 0.7 && Math.abs(dx) > 15 && Math.abs(y - a.y - a.offset) < 14) { best = a; break; }
        const d = a.kind === 'f' && !a.col ? Math.hypot(dx, dy * 0.45) : dy;
        if (d <= near || a.focus > 0.7 && d < 13) { near = d; best = a; }
      }
      if (!best) return null;
      const a = best, hit = { key: a.kind + a.i, item: a, x: a.x, y: a.y, icon: mark(a), color: a.tone };
      if (a.kind === 'r') return { ...hit, text: a.verb + ' ' + a.path, more: files[a.file].path + ':' + a.line, go: () => go(a) };
      if (a.kind === 't') {
        const options = a.links.filter((r) => alive(files[r.file])), next = options[(options.indexOf(now) + 1) % options.length];
        return next ? { ...hit, text: a.name, more: plural(options.length, 'request'), go: () => go(next) } : null;
      }
      return { ...about(a), ...hit };
    },
  };

  function path(a, b) {
    const p = curve(a.x, a.y, b.x, b.y);
    // Keep a same-column call on the side opposite its name.
    if (a.x === b.x && a.col?.side < 0) p[2] = p[4] = 2 * a.x - p[2];
    if (b.kind === 't' && a.col?.role === 5) {
      // Clear the service names before turning up or down the table column.
      p[2] = mix(a.x, b.x, 1.25); p[4] = mix(a.x, b.x, 0.8);
    }
    return p;
  }

  function threads(dt, elapsed) {
    const broken = S.mode === 'break', grow = S.mode === 'grow';
    // Once the rows land, the whole background is one cached path per ink.
    if (!mesh && !broken && !grow && all.every((a) => a.x === a.tx && a.y === a.ty && a.w >= 1)) {
      const colors = new Map();
      for (const l of links.values()) {
        const { a, b } = l, ink = a.kind === 'r' ? a.color : b.color;
        l.p = path(a, b);
        colors.set(ink, (colors.get(ink) || '') + 'M' + l.p[0] + ' ' + l.p[1] + 'C' + l.p.slice(2).join(' '));
      }
      mesh = [...colors].map(([ink, d]) => [ink, new Path2D(d)]);
    }
    c.lineWidth = 0.9; c.globalAlpha = 0.155;
    if (mesh) for (const [ink, p] of mesh) { c.strokeStyle = ink; c.stroke(p); }
    if (!mesh || pointed || routes.some((r) => r.hot)) for (const l of links.values()) {
      const { a, b } = l;
      if (!a.w || !b.w) continue;
      let hot = 0, reach = 0, shown = !grow;
      if (grow || broken || pointed || a.hot || b.hot) for (const r of l.routes) {
        if (grow && !r.on) continue;
        shown = true;
        if (r.hot > hot) hot = r.hot;
        if (r.reach > reach) reach = r.reach;
      }
      if (!shown || mesh && !hot) continue;
      if (!mesh) l.p = path(a, b);
      c.strokeStyle = broken ? TONE.break : a.kind === 'r' ? a.tone : b.tone;
      c.globalAlpha = (broken ? 0.015 + reach * 0.27 : (mesh ? 0 : grow ? 0.23 : 0.115) + hot * 0.57) * Math.min(1, a.w, b.w);
      c.lineWidth = 0.9 + hot * 0.65;
      c.beginPath(); trace(l.p); c.stroke();
    }
    c.globalAlpha = 1;
    for (const l of links.values()) {
      l.packet = null;
      const leg = S.mode === 'follow' && now.legs.get(l);
      if (!leg && !l.light) continue;
      ease(l, 'light', leg ? 1 : 0, dt, 13);
      if (!l.p || !l.light) continue;
      if (leg) {
        l.guess = leg.guess;
        l.k = clamp((elapsed - leg.t) / LEG);
        l.tone = ink(leg.icon);
        l.packetColor = leg.icon === 'request' ? l.a.color : leg.icon === 'code' ? l.b.color : l.tone;
      }
      const p = l.p, k = l.k * l.k * (3 - 2 * l.k);
      c.globalAlpha = l.light * 0.72; c.lineWidth = 5.5; c.strokeStyle = BG;
      c.beginPath(); trace(p); c.stroke();
      c.globalAlpha = l.light * 0.38; c.lineWidth = 1.1; c.strokeStyle = INK; c.stroke();
      if (l.guess) c.setLineDash([4, 4]);
      if (k > 0 && k < 1) {
        // Split the cubic at the packet so all three strokes end at the same point.
        const [x, y] = along(p, k), u = mix(p[0], p[2], k), v = mix(p[1], p[3], k);
        c.beginPath(); c.moveTo(p[0], p[1]);
        c.bezierCurveTo(u, v, mix(u, mix(p[2], p[4], k), k), mix(v, mix(p[3], p[5], k), k), x, y);
        if (leg) l.packet = [x, y, Math.min(1, 5 * Math.min(l.k, 1 - l.k)) * 11, leg.icon, l.packetColor];
      }
      if (k > 0) {
        // The centre carries the action. The trail picks up the colour of each layer it crosses.
        c.globalAlpha = l.light * 0.22; c.strokeStyle = ribbon; c.lineWidth = 11; c.stroke();
        c.globalAlpha = l.light * 0.52; c.lineWidth = 8;
        c.strokeStyle = dither(l.packetColor, l.tone === READ ? 0.13 : 0.25, 1.5); c.stroke();
        c.globalAlpha = l.light; c.lineWidth = l.tone === READ ? 1.65 : 2.6; c.strokeStyle = l.tone; c.stroke();
      }
      if (l.guess) c.setLineDash([]);
      if (k > 0.63 && Math.hypot(p[6] - p[0], p[7] - p[1]) > 88) {
        const [x, y] = along(p, 0.5), [u, v] = along(p, 0.52);
        c.globalAlpha *= out((k - 0.63) / 0.37);
        c.save(); c.translate(x, y); c.rotate(Math.atan2(v - y, u - x));
        c.beginPath(); c.moveTo(-3, -4); c.lineTo(3, 0); c.lineTo(-3, 4);
        c.strokeStyle = l.tone; c.lineWidth = 2.35; c.stroke(); c.restore();
      }
    }
    c.globalAlpha = 1;
  }
  function breakLines(t) {
    c.lineWidth = 1; c.strokeStyle = TONE.break;
    for (const f of files) {
      if (S.dist[f.i] <= 0 || D.roles[f.i] === 7) continue;
      const h = heat(f.i, t), from = files[S.from[f.i]];
      if (!h) continue;
      c.globalAlpha = S.dist[f.i] === 1 ? 0.55 * h : 0.10 * h;
      c.beginPath(); trace(path(from, f)); c.stroke();
    }
    c.globalAlpha = 1;
  }

  function stamp(x, y, r, icon, color) {
    if (r < 0.5) return;
    const face = (dy, size, ink) => {
      c.fillStyle = ink; c.beginPath(); c.arc(x, y + dy, size, 0, 7); c.fill();
    };
    face(1, r + 2.8, BG);
    face(1.7, r, blend(LOW, color, 0.48));
    face(-0.6, r, blend(color, INK, 0.55));
    face(0, r - 0.5, color);
    if (S.mode === 'follow') {
      sheen ||= ramp(-5, -12, 5, 12, '#ffffff99', '#ffffff0a', '#1c0b2936');
      c.save(); c.translate(x, y);
      c.fillStyle = sheen; c.beginPath(); c.arc(0, 0, r - 0.5, 0, 7); c.fill(); c.restore();
    }
    if (r * 1.33 * S.cam.k * fit >= 11) glyph(icon, x, y, r * 1.33, BG);
  }

  function objects() {
    const broken = S.mode === 'break', grow = S.mode === 'grow';
    for (const a of all) {
      if (a.h < 0.05 || a.focus >= 1) continue;
      const route = a.kind === 'r', table = a.kind === 't', side = a.col?.side;
      const h = a.h + 2 * a.hot, w = a.w * (1 + 0.24 * a.hot), x = a.x + (side < 0 ? -w : side ? 0 : -w / 2);
      const tone = broken ? a.tone : a.hot ? blend(a.rest, INK, 0.77 * a.hot) : grow ? a.tone : a.rest;
      c.globalAlpha = 1 - a.focus;
      c.fillStyle = tone;
      if (table) {
        const size = Math.min(15, a.h * 0.92) + a.hot * 2;
        if (size * fit * S.cam.k >= 11) glyph('table', a.x, a.y, size, tone, true);
        else c.fillRect(a.x - 3, a.y - 2, 6, 4);
      } else if (!a.col && !route) c.fillRect(a.x - 1, a.y - w / 4, 2, w / 2);
      else {
        c.fillRect(x, a.y - h / 2, w, h);
        if (h >= 4) {
          c.fillStyle = blend(tone, '#111111', 0.42); c.fillRect(x, a.y + h / 2 - 1.2, w, 1.2);
          c.fillStyle = blend(tone, INK, broken ? 0 : 0.2); c.fillRect(x, a.y - h / 2, w, 0.75);
        }
        if (h * S.cam.k * fit >= 14 && w >= h * 0.8 && !broken)
          glyph(mark(a), x + (side < 0 ? w - h * 0.44 : h * 0.44), a.y, h * 0.8, BG);
      }
    }
    c.globalAlpha = 1;
    for (const a of all) if (a.focus > 0.02 && a.detail) {
      const route = a.kind === 'r', table = a.kind === 't', n = a.detail;
      const color = route || table ? ink(n.icon) : a.tone;
      const r = route ? 16 : table ? Math.min(12, a.th * 0.44) : 12;
      stamp(a.x, a.y, r * a.focus * (0.82 + a.lift * 0.18), n.icon || mark(a), blend(LOW, color, 0.44 + 0.56 * a.lift));
    }
  }

  const room = (f) => W * (f.col.side < 0 ? f.col.x - (columns[f.col.role - 1]?.x || 0) : (columns[f.col.role + 1]?.x || DB) - f.col.x) - (f.col.role ? 14 : 24);
  function fitName(s, width, size, weight) {
    font(size, weight);
    const length = c.measureText(s).width;
    if (length > width && size > 12) font(Math.max(12, size * width / length - 0.1), weight);
  }
  function labels() {
    const place = placer(), broken = S.mode === 'break';
    function heading(name, icon, x, y, color) {
      font(15, 620, 'semi-condensed');
      const left = x - (c.measureText(name).width + 26) / 2;
      glyph(icon, left + 9, y, 20, broken ? DIM : color);
      write(name, left + 25, y + 5, broken ? DIM : blend(color, INK, 0.45), 'left', 4);
    }
    const y = top_() - 27;
    for (const col of columns) if (col.list.length) {
      heading(col.name, col.icon, col.x * W, col.role === 3 ? sharedY - 21 : y, col.color);
    }
    heading('Routes', 'route', W * X, y, SAND);
    if (tables.length) heading('Tables', 'data', W * DB + 27, y, STORE);
    if (rest.length) heading('Tools', 'tool', W * 0.048, foot(), DIM);
    for (const large of [true, false]) for (const a of tables) if (a.w > 0.01 && large === (a.focus > 0.5)) {
      const height = large ? 15.5 : Math.min(14, a.th * 0.84), half = large ? 9 : 6.1;
      if (!place(a.x, a.y - half, W, a.y + half)) continue;
      c.globalAlpha = Math.min(1, a.w);
      fitName(a.name, W - a.x - 36, Math.max(12, height), large ? 660 : 480);
      const color = large ? blend(MID, ink(a.detail.icon), a.lift) : broken ? DIM : blend('#a6a6a6', INK, a.hot);
      write(cut(a.name, W - a.x - 36), a.x + 18, a.y + Math.max(12, height) * 0.34, color, 'left', 4);
    }
    c.globalAlpha = 1;
    for (const f of files) if (f.col && f.focus > 0.08 && f.detail) {
      const n = f.detail, side = f.col.side < 0 ? -1 : 1, x = f.x + 20 * side, space = room(f) - 20;
      const left = side < 0 ? x - space : x, align = side < 0 ? 'right' : 'left';
      let y = f.y + f.offset;
      if (!place(left, y - 15, left + space, y + 15)) {
        y = f.y;
        if (!place(left, y - 15, left + space, y + 15)) continue;
      }
      const main = n.name && n.name !== '<module>' ? n.name.split('.').pop() : f.name;
      const sub = n.line ? (main === f.name ? 'Line ' + n.line : f.name + ':' + n.line) : names[f.area];
      c.globalAlpha = clamp((f.focus - 0.35) / 0.65);
      fitName(main, space, 15, 640); write(cut(main, space), x, y - 2, blend(MID, broken && !n.root ? '#ff93a8' : INK, f.lift), align, 5);
      font(12, 490); write(cut(sub, space), x, y + 12, MID, align, 5);
    }
    c.globalAlpha = 1;
    font(12.5, 550);
    for (const list of families) {
      const first = list[0], last = list[list.length - 1], y = (first.y + last.y) / 2, x = first.x + 24;
      if (last.y - first.y < 14 || !list.some((r) => r.w > 1) || open.has(now) && list.includes(now)) continue;
      if (!place(x, y - 8, x + 80, y + 8)) continue;
      const color = broken ? list.some((r) => r.reach) ? '#c46a80' : DIM : first.color;
      write(cut(first.name.replace(/^\/api\//, ''), W * (columns[4].x - X) - 40), x, y + 4, color, 'left', 5);
    }
    font(12, 480);
    for (const col of columns) for (const { first: a, last: b, width, busy } of col.labels) {
      if (busy || b.y - a.y < 17 || !a.w && !b.w || col.role === 3 && names[a.area] === 'shared') continue;
      const side = col.side < 0 ? -1 : 1, y = (a.y + b.y) / 2, gap = width + 9, space = room(a) - gap;
      const x = a.x + gap * side, left = side < 0 ? x - space : x;
      if (!place(left, y - 9, left + space, y + 9)) continue;
      write(cut(names[a.area], space), x, y + 4, broken ? '#4d4d4d' : '#838383', side < 0 ? 'right' : 'left', 4);
    }
  }

  start(picture);
})();
