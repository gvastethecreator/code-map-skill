/* Skill pack: a hanging scale of reading. What is always in context stands above the line; the rest hangs as deep as it costs to read. */
(() => {
  const LEG = 410, metal = '#d9d7de', pins = '#b2da58', missing = '#f0e36a';
  const lines = new Map(D.lines.map(([a, b, line]) => [a + ':' + b, line]));
  const skills = D.skills.map(([name, file, always, body, read, run_, lost, manual], i) => {
    // Each file hangs from the one that first sends a reader to it.
    const mine = new Set([file, ...read]), parent = new Map(), queue = [file], kids = new Map([[file, []]]);
    for (const f of queue) for (const n of [...files[f].uses].sort((a, b) => (lines.get(f + ':' + a) || 0) - (lines.get(f + ':' + b) || 0))) if (mine.has(n) && n !== file && !parent.has(n)) { parent.set(n, f); kids.get(f).push(n); kids.set(n, []); queue.push(n); }
    return { i, name, file, always, body, read, run: run_, lost, manual, kids, order: queue.slice(1), all: read.reduce((n, f) => n + files[f].lines, 0), x: 0, w: 0 };
  });
  const cells = [], home = new Map(skills.map((s) => [s.file, s])), owner = [], extras = [];
  // A skill that sends the reader to another skill, once per pair.
  const pairs = [...new Map(skills.flatMap((s) => [s.file, ...s.read].flatMap((i) => files[i].uses.filter((n) => home.has(n) && home.get(n) !== s).map((n) => [s.i + ':' + n, [s, home.get(n), i]])))).values()];
  const dense = skills.length > 14, few = skills.length === 1;
  const most = Math.max(1, ...skills.map((s) => s.always));
  let line, floor, scale, span, gap, size, silver, marked, contact, tick, at = 0, held, since, timer, opening, labels;
  for (const s of skills) {
    files[s.file].name = s.name + '/SKILL.md';
    const widths = new Map(), placed = new Map();
    for (const i of [...s.order].reverse()) widths.set(i, s.kids.get(i).reduce((n, j) => n + widths.get(j), 0) || 1);
    s.color = hue(files[s.file]); s.nest = 0; s.lit = s.extra = s.near = 0;
    const hang = (i, from, left, part) => {
      const f = files[i], cost = from ? f.lines : s.body, start = from ? from.start + from.cost : 0;
      const cell = { s, f: i, from, left, part, start, cost, deep: from ? from.deep + 1 : 0, full: 0, near: 0 };
      s.nest = Math.max(s.nest, cell.deep);
      cell.caption = f.name.replace(/\.(md|json)$/, ''); cell.number = cost.toLocaleString('en');
      const kids = s.kids.get(i), leaves = kids.reduce((n, j) => n + widths.get(j), 0);
      if (!from) s.weight = Math.pow(leaves || 1, 0.74) + (dense ? 0.75 : 2.1);
      placed.set(i, cell); owner[i] = s; cells.push(cell);
      for (const j of kids) { const w = part * widths.get(j) / leaves; hang(j, cell, left, w); left += w; }
    };
    hang(s.file, null, 0, 1);
    let delay = 0;
    for (const i of s.order) {
      const e = placed.get(i);
      e.delay = delay = Math.max(delay + Math.min(90, 1350 / s.order.length), (e.from.delay || 0) + LEG);
    }
    s.end = delay + LEG;
    for (const list of [s.run, s.lost]) list.forEach((i, slot) => {
      if (placed.has(i)) return;
      owner[i] = s;
      extras.push(Object.assign(files[i], { lost: list === s.lost, slot, count: list.length }));
    });
  }
  const large = [...skills].sort((a, b) => b.weight - a.weight), lost = extras.some((f) => f.lost), runs = extras.some((f) => !f.lost);
  const total = skills.reduce((sum, s) => sum + s.weight, 0);
  const ends = cells.map((e) => e.start + e.cost).sort((a, b) => a - b);
  // Preserve every branch point. Mark the few clipped tips and keep the full cost on hover.
  const limit = Math.max(600, ends[Math.floor((ends.length - 1) * 0.94)] * 1.04, ...cells.map((e) => e.start + 250));
  const stops = few && cells.length > 1 ? cells.slice(1) : skills;
  // Begin where following the references goes through the most generations.
  if (!few) at = [...skills].sort((a, b) => b.nest - a.nest || b.end - a.end)[0].i;
  const now = () => held || stops[at];
  const chain = (cell) => { const list = []; for (let e = cell; e; e = e.from) list.unshift(e); return list; };
  function arrange() {
    const [top, bottom] = band(), key = [W, top, bottom].join(':');
    if (size === key) return;
    size = key;
    span = W - 176; gap = Math.min(20, span * (dense ? 0.2 : 0.085) / skills.length);
    line = top + 106; floor = bottom - (runs ? 39 : 0) - (lost ? 21 : 0);
    scale = Math.max(1, floor - line) / limit;
    tick = [250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000].find((n) => n * scale >= 62) || 100000;
    silver = ramp(0, line - 44, 0, line, '#f7f5fb', '#b9b5c2', '#efecf5', '#8f8b99');
    marked = ramp(0, line, 0, floor, '#ffc4e0', TONE.follow, '#b8508f');
    contact = ramp(0, floor + 12, 0, floor + 34, '#d3dc8c', pins, '#667735');
    const paper = new Map();
    for (const s of skills) {
      s.cap = 44 * s.always / most; s.tags = [];
      s.dye = ramp(0, line, 0, line + s.body * scale, blend(s.color, INK, 0.16), s.color, blend(s.color, '#2a2233', 0.21));
      if (!paper.has(s.color)) paper.set(s.color, ramp(0, line, 0, floor, blend(LOW, s.color, 0.72), blend(LOW, s.color, 0.36), blend(LOW, s.color, 0.18)));
      s.paper = paper.get(s.color);
    }
  }
  // The focus borrows width, never height. A vertical distance always measures the same number of tokens.
  function position(t, dt, focus) {
    opening ??= calm.matches ? -Infinity : t;
    const age = calm.matches ? Infinity : t - opening;
    let extra = 0, x = 40;
    for (const s of skills) {
      ease(s, 'extra', dense && s === focus ? Math.min(424, span * 0.29, 130 + 14 * s.read.length) : 0, dt, 9);
      ease(s, 'near', S.hover?.skill === s ? 1 : 0, dt, 15);
      spring(s, 'lit', S.mode === 'follow' && s === focus ? 1 : 0, dt);
      extra += s.extra;
    }
    const unit = (span - gap * (skills.length - 1) - extra) / total;
    for (const s of skills) {
      s.x = x; s.w = s.weight * unit + s.extra; x += s.w + gap;
      const f = files[s.file], ready = age > s.i / skills.length * 300;
      if (!ready) moving = true;
      ease(f, 's', ready && alive(f) ? 1 : 0, dt, 12);
    }
    for (const e of cells) {
      const { s, f, start, cost } = e;
      e.x = s.x + s.w * e.left; e.w = s.w * e.part; e.y = line + start * scale;
      const delay = 120 + s.i / skills.length * 300 + Math.min(e.deep, 6) * 118;
      if (age < delay + 510) moving = true;
      e.h = Math.min(floor - e.y, cost * scale * out((age - delay) / 510));
      if (e.deep && (S.mode === 'grow' || files[f].s < 1)) ease(files[f], 's', alive(files[f]) ? 1 : 0, dt);
      e.h *= files[f].s;
    }
  }
  function heading() {
    const e = now();
    if (e.s) {
      const f = files[e.f], up = e.from, where = up ? lines.get(up.f + ':' + e.f) : 0;
      title(f.name, `<b style="color:${TONE.follow}">${plural(e.cost, 'token')}</b>${up ? `, named by ${files[up.f].name.replace(/&/g, '&amp;').replace(/</g, '&lt;')} line ${where}` : ''}, <b style="color:${INK}">${plural(e.s.always + e.start + e.cost, 'token')}</b> read by then`, f.path);
      return;
    }
    const words = [`${plural(e.always, 'token')} always`, `<b style="color:${INK}">${e.body.toLocaleString('en')} when ${e.manual ? 'called' : 'used'}</b>`];
    if (e.read.length) words.push(`up to <b style="color:${TONE.follow}">${e.all.toLocaleString('en')} more</b> in ${plural(e.read.length, 'file')}`);
    if (e.run.length) words.push(`<b style="color:${pins}">${e.run.length} run only</b>`);
    if (e.lost.length) words.push(`<b style="color:${missing}">${plural(e.lost.length, 'unlinked file')}</b>`);
    title(e.name, words.join(', '), files[e.file].path);
  }
  function select(e) {
    if (e !== now() || since == null) since = performance.now();
    held = e; at = Math.max(0, stops.indexOf(e.s && !few ? e.s : e));
    heading();
  }
  function hold(e) { S.mode = 'follow'; S.playing = S.touring = false; select(e); sync(); }

  const picture = {
    unit: 'token', alone: 'No references to this file',
    find: 'Find a skill or a file',
    label: `${D.name}: ${plural(skills.length, 'skill')} and how much each one makes an agent read. Use the search field or the arrow keys.`,
    items: () => skills.map((s) => ({ text: s.name, icon: 'skill', more: 'skill', key: s.name.toLowerCase(), go: () => hold(s) })),
    alive: () => false,
    broken(found) {
      const n = skills.filter((s) => [s.file, ...s.read].some((f) => found.dist[f] >= 0)).length;
      return n && !few ? ` in <b style="color:${TONE.break}">${plural(n, 'skill')}</b>` : '';
    },
    follow(by) { select(by ? stops[(at + by + stops.length) % stops.length] : now()); },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      const e = now(), follow = S.mode === 'follow', br = S.mode === 'break';
      const focus = follow ? e.s || e : br ? owner[S.file] : null;
      const path = e.s ? chain(e) : null, end = path ? path.length * LEG : e.end;
      if (!follow) since = null;
      const ms = calm.matches ? Infinity : t - since;
      clearTimeout(timer);
      if (follow && S.touring && !calm.matches && !S.hover && stops.length > 1) {
        if (ms >= end + 3800) { picture.follow(1); return picture.draw(t, dt); }
        timer = setTimeout(() => wake(), end + 3801 - ms);
      }
      position(t, dt, focus);
      if (follow && ms < end) moving = true;
      ruler(br);
      links(t, dt, focus, ms);
      caps(t, focus);
      for (const q of cells) {
        const on = follow && q.s === focus && (!path || path[q.deep] === q);
        const delay = path ? q.deep * LEG : q.delay || 0;
        if (on || q.full) ease(q, 'full', on ? Math.max(q.full, out((ms - delay) / LEG)) : 0, dt, 19);
        const hit = S.hover?.cell;
        if (hit || q.near) ease(q, 'near', hit && (hit === q || hit.from === q || q.from === hit) ? 1 : 0, dt, 15);
        if (q.h > 0.08) paper(q, t, br);
      }
      foot(t, dt, br);
    },
    pick(x, y) {
      if (y < line) {
        const s = labels?.find((b) => x > b.x && x < b.x + b.w && Math.abs(y - b.y) < b.h)?.s ||
          skills.find((a) => x >= a.x && x < a.x + a.w && y >= line - Math.max(5, a.cap * files[a.file].s));
        return s && files[s.file].s ? { key: 's' + s.i, skill: s, x, y, text: s.name, more: plural(s.always, 'token') + ' always in context', color: metal, icon: 'read', go: () => hold(s) } : null;
      }
      if (y > floor) {
        let best, dist = 1;
        for (const f of extras) {
          const d = Math.max(Math.abs(x - f.x) / (f.w / 2), Math.abs(y - f.y) / (f.h / 2));
          if (f.s && d < dist) { dist = d; best = f; }
        }
        if (best) return { ...about(best), key: 'f' + best.i, x, y, skill: owner[best.i], icon: best.lost ? 'warn' : 'run',
          color: best.lost ? missing : pins, more: best.lost ? 'No references to this file' : 'Run without reading' };
        return null;
      }
      const q = cells.find((e) => e.h > 0 && x >= e.x && x < e.x + e.w && y >= e.y && y < e.y + e.h);
      return q ? { ...about(files[q.f]), key: q.s.i + ':' + q.f, x, y, skill: q.s, cell: q,
        more: plural(q.cost, 'token') + (q.deep ? ' on demand' : q.s.manual ? ' when called' : ' when used'),
        go: S.mode === 'follow' ? () => hold(q.deep ? q : q.s) : undefined } : null;
    },
  };

  function ruler(br) {
    const right = 40 + span, tone = br ? DIM : MID;
    font(14, 530);
    for (let n = tick; line + n * scale < floor - 12; n += tick) {
      const y = Math.round(line + n * scale);
      c.fillStyle = '#232323'; c.fillRect(40, y, span, 1);
      write(n.toLocaleString('en'), W - 40, y + 4, tone, 'right');
    }
    c.fillStyle = '#4b4752'; c.fillRect(40, line, span, 1);
    c.fillStyle = br ? LOW : '#57515f'; c.fillRect(right + 4, line - 44, 8, 1);
    write(most.toLocaleString('en'), W - 40, line - 40, tone, 'right');
    glyph('read', right + 23, line - 22, 17, br ? DIM : metal);
    write('Always', W - 40, line - 18, tone, 'right');
    glyph('reference', right + 23, line + 16, 16, tone);
    write('On demand', W - 40, line + 20, tone, 'right');
    write('tokens', W - 40, line + 37, DIM, 'right');
    if (runs) {
      glyph('run', right + 23, floor + 23, 17, br ? DIM : pins);
      write('Run only', W - 40, floor + 27, tone, 'right');
    }
    if (lost) {
      const y = floor + (runs ? 49 : 12);
      glyph('warn', right + 23, y, 15, br ? DIM : missing);
      write('Unlinked', W - 40, y + 4, tone, 'right');
    }
  }
  function tag(s, main) {
    font(main ? 16 : 14, main ? 680 : 570);
    const room = dense ? 188 : s.w - 18, width = (a) => c.measureText(a).width;
    let split = 0, best = width(s.name);
    if (!dense && best > room) for (const m of s.name.matchAll(/-/g)) {
      const i = m.index + 1, w = Math.max(width(s.name.slice(0, i)), width(s.name.slice(i)));
      if (w < best) { split = i; best = w; }
    }
    const name = cut(s.name.slice(0, split || undefined), room), lower = split ? cut(s.name.slice(split), room) : '';
    return { name, lower, w: Math.max(width(name), width(lower)) + 21 };
  }
  function caps(t, focus) {
    const br = S.mode === 'break', free = placer(), y = line - 61;
    labels = [];
    for (const s of skills) {
      const { x, w } = s, f = files[s.file], h = s.cap * f.s, lit = clamp(s.lit);
      if (h < 0.05) continue;
      c.fillStyle = br ? tint(f, t) : S.mode === 'grow' ? tint(f, t, '#85808c') : silver;
      c.fillRect(x, line - h, w, h);
      if (!br && w > 4) {
        c.fillStyle = blend('#ffffff', TONE.follow, lit); c.fillRect(x, line - h, w, Math.min(2, h));
        c.fillStyle = '#26222c'; c.fillRect(x, line - 2, w, 2);
        if (lit || s.near) light(x + w / 2, line - h, Math.min(w, 56), TONE.follow, (lit + s.near) * 0.38);
        if (w > 60 && (h > 20 || s === focus && h < 18)) {
          const cy = line - (h > 20 ? h / 2 : h + 14), ink = h > 20 ? '#1d1922' : metal;
          glyph('read', x + 16, cy - 1, 17, ink);
          font(15, 690); write(String(s.always), x + 30, cy + 4, ink);
        }
      }
    }
    const order = dense ? [focus, S.hover?.skill, ...large] : skills;
    for (const s of order) {
      if (!s || !files[s.file].s || (dense && s.w < 3 && s !== focus && s !== S.hover?.skill)) continue;
      const main = focus === s, color = br ? blend(DIM, '#ff8fa6', heat(s.file, t)) : main ? TONE.follow : s.color;
      const { name, lower, w } = s.tags[+main] ??= tag(s, main);
      const x = clamp(s.x + s.w / 2 - w / 2, 37, 43 + span - w);
      if (!name || !free(x - 6, y, x + w + 6, y + 18)) continue;
      font(main ? 16 : 14, main ? 680 : 570);
      labels.push({ s, x, y, w, h: lower ? 17 : 11 });
      c.globalAlpha = files[s.file].s;
      if (dense) {
        const a = s.x + s.w / 2, top = line - s.cap * files[s.file].s;
        c.fillStyle = blend('#151417', color, 0.55); c.fillRect(a - 0.6, y + 12, 1.2, top - y - 12);
      }
      const ink = br ? main ? INK : color : main ? INK : '#cdcdcd';
      glyph('skill', x + 8, y, 17, color);
      write(name, x + 21, y + (lower ? -3 : 5), ink);
      if (lower) write(lower, x + 21, y + 12, ink);
      c.globalAlpha = 1;
    }
  }

  function paper(e, t, br) {
    const { x, s, deep, number } = e, f = files[e.f], k = S.cam.k;
    const pad = Math.min(1.5, e.h * 0.08), y = e.y + pad, h = e.h - pad;
    const w = e.w - (deep ? Math.min(2, e.w * 0.12) : 0), read = S.mode === 'follow' ? e.full : 0;
    const on = br && S.dist[e.f] >= 0, close = Math.max(e.near, s.near * 0.32);
    const ink = br ? tint(f, t) : S.mode === 'grow' ? paint(f, t) : deep ? s.paper : s.dye;
    c.fillStyle = ink;
    c.globalAlpha = br ? 1 : deep ? 0.64 + close * 0.24 : 0.84 + 0.16 * Math.max(clamp(s.lit), close);
    c.fillRect(x, y, w, h); c.globalAlpha = 1;
    if (read) {
      c.fillStyle = marked; c.fillRect(x, y, w, h * read);
      if (read < 1 && w > 6) {
        light(x + w / 2, y + h * read, Math.min(39, w), TONE.follow, 0.46);
        c.fillStyle = INK; c.fillRect(x, y + h * read - 1, w, 1.5);
      }
    }
    if (w * k < 3 || h < 3) return;
    if (!br) {
      c.fillStyle = '#100d12'; c.globalAlpha = 0.26;
      c.fillRect(x + w - Math.min(w * 0.16, 3), y, Math.min(w * 0.16, 3), h);
      c.fillRect(x, y, w, Math.min(2, h)); c.globalAlpha = 1;
      if (close) { c.fillStyle = INK; c.globalAlpha = close * 0.32; c.fillRect(x, y, w, h); c.globalAlpha = 1; }
      const fade = Math.min(h * 0.43, 25);
      if (w > 38 && h > 20) {
        c.globalAlpha = 0.36;
        shadeDots(x, y + h - fade, w, fade, '#1d1318', 0.04, 0.48, 1);
        c.globalAlpha = 1;
      } else if (h > 8) {
        c.fillStyle = dither('#211b26', 0.24, 1); c.fillRect(x, y + h - fade, w, fade);
      }
    }
    if (w * k < 14 || h * k < 17) {
      if (e.start + e.cost > limit && y + h >= floor - 1 && h > 4) {
        c.strokeStyle = br ? ink : read ? BG : MID; c.lineWidth = 1; c.beginPath();
        c.moveTo(x, floor - 4); c.lineTo(x + w / 2, floor); c.lineTo(x + w, floor - 4); c.stroke();
      }
      return;
    }
    const z = Math.min(k, 3), width = w * z, height = h * z;
    const dark = !deep || read * height > 13 || S.mode === 'grow' && fresh(f) > 0.5;
    const text = br ? on ? e.f === S.file || heat(e.f, t) > 0.55 && S.dist[e.f] < 3 ? BG : INK : DIM : dark ? '#17131a' : INK;
    const clipped = e.start + e.cost > limit && height > 28;
    const label = clipped ? number : e.caption;
    font((width < 17 ? 12 : 13) / z, deep ? 540 : 680);
    if (width > 55 && height > 19) {
      const icon = width > 82, inset = icon ? 28 : 7;
      if (icon) glyph(deep ? f.icon : 'doc', x + 15 / z, y + 13 / z, 16 / z, text);
      write(cut(deep ? e.caption : number, w - (inset + 6) / z), x + inset / z, y + 17 / z, text);
      if (deep && height > 42) write(number, x + inset / z, y + 33 / z, text);
    } else if (width >= 14 && height > 40) {
      c.save(); c.translate(x + w / 2 - 4 / z, y + 6 / z); c.rotate(Math.PI / 2);
      write(cut(deep ? label : number, h - 16 / z), 0, 0, text); c.restore();
    }
    if (clipped && y + h >= floor - 1) glyph('down', x + w / 2, floor - 8 / z, 13 / z, text);
  }
  // Executables sit outside the token scale, one contact per file. Unnamed files have a split mark.
  function foot(t, dt, br) {
    for (const f of extras) {
      const s = owner[f.i], i = f.slot, n = f.count;
      const rows = f.lost ? 2 : 3, per = dense ? n <= 9 ? n : Math.ceil(n / rows) : Math.max(Math.floor(s.w / 10), Math.ceil(n / rows));
      const dx = Math.min(f.lost ? 14 : 23, s.w / per), dy = (f.lost ? 14 : 27) / Math.ceil(n / per);
      f.x = s.x + (i % per + 0.5) * dx;
      f.y = floor + (f.lost ? runs ? 42 : 5 : 10) + (Math.floor(i / per) + 0.5) * dy;
      f.w = dx; f.h = dy;
      const ready = calm.matches || t - opening > 480 + 300 * i / n;
      ease(f, 's', ready && alive(f) ? 1 : 0, dt, 13);
      if (S.hover || f.a) ease(f, 'a', S.hover?.file === f.i ? 1 : 0, dt, 15);
      if (!f.s) continue;
      const w = dx * 0.76, h = Math.min(24, dy * 0.82) * f.s, x = f.x - w / 2, y = f.y - h / 2 - f.a * 3;
      const hot = Math.max(f.a, s.near * 0.5);
      c.fillStyle = S.mode === 'follow' && !hot && !f.lost ? contact : tint(f, t, blend(f.lost ? missing : pins, INK, hot));
      if (f.lost) {
        if (w >= 10 && h >= 10) glyph('warn', f.x, f.y, 12, tint(f, t, missing), true);
        else { c.fillRect(x, y, w, h * 0.53); c.fillRect(x, y + h * 0.76, w, h * 0.24); }
      } else {
        c.fillRect(x, y, w, h);
        if (!br && w > 3 && h > 7) {
          c.fillStyle = '#25291b'; c.fillRect(x, y + h * 0.65, w, h * 0.18);
          if (w >= 14 && h >= 18) glyph('run', f.x, y + h * 0.34, 14, BG);
        }
      }
    }
  }
  function links(t, dt, focus, ms) {
    for (const pair of pairs) {
      const [s, other, i] = pair, br = S.mode === 'break';
      const on = S.mode === 'follow' && (s === focus || other === focus);
      const part = br ? S.from[i] === other.file ? heat(other.file, t) : 0 : on ? out((ms - LEG) / 650) : 0;
      pair.lit ??= 0;
      ease(pair, 'lit', part, dt, 14);
      if ((!pair.lit && dense) || !alive(files[s.file]) || !alive(files[i]) || !alive(files[other.file]) || br && !part) continue;
      const from = br ? other : s, to = br ? s : other;
      const a = from.x + from.w / 2, b = to.x + to.w / 2;
      const y = line - 80, up = y - Math.min(32, 12 + Math.abs(a - b) * 0.046);
      const p = [a, y, a, up, b, up, b, y];
      c.globalAlpha = dense ? (br ? 0.4 : 0.72) * pair.lit : 0.22 + pair.lit * 0.65;
      run(p, dense || on || br ? pair.lit : 1, br ? TONE.break : on ? TONE.follow : MID, br ? 1 : 1.4);
      c.globalAlpha = 1;
    }
  }

  start(picture);
})();
