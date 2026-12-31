/* Monorepo: every package a disc of its own files, set in the order they build. A ribbon is as wide as the imports it carries. */
(() => {
  const TAU = Math.PI * 2, GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const packs = D.packages.map(([name, layer], i) => ({ i, name, layer, files: [], needs: [], feeds: [], x: 0, y: 0, k: 0, lit: 0, placed: false }));
  files.forEach((f, i) => { if (D.owner[i] >= 0) packs[D.owner[i]].files.push(f); });
  const links = D.links.map(([a, b, n, hidden]) => ({ a: packs[a], b: packs[b], n, hidden, lit: 0 }));
  for (const l of links) { l.a.needs.push(l); l.b.feeds.push(l); }
  const longest = Math.max(...files.map((f) => f.lines)), widest = Math.max(1, ...links.map((l) => l.n));
  const dot = (f) => 1.6 + Math.sqrt(f.lines / longest) * 15;
  const loose = files.filter((f, i) => D.owner[i] < 0);
  // Inside a disc: the largest files in the middle, each one as close to it as the others allow.
  for (const p of packs) {
    p.files.sort((a, b) => b.lines - a.lines);
    let area = 0;
    p.files.forEach((f, i) => { const r = dot(f) + 1; f.r = dot(f); f.dx = Math.cos(i * GOLDEN) * Math.sqrt(area) * 1.12; f.dy = Math.sin(i * GOLDEN) * Math.sqrt(area) * 1.12; area += r * r; });
    for (let round = 0; round < 30; round++) for (let i = 0; i < p.files.length; i++) for (let j = i + 1; j < p.files.length; j++) {
      const a = p.files[i], b = p.files[j], dx = b.dx - a.dx, dy = b.dy - a.dy, need = a.r + b.r + 1.4, d = Math.hypot(dx, dy) || 0.01;
      if (d < need) { const push = (need - d) / d / 2; a.dx -= dx * push; a.dy -= dy * push; b.dx += dx * push; b.dy += dy * push; }
    }
    p.r = Math.max(9, ...p.files.map((f) => Math.hypot(f.dx, f.dy) + f.r)) + 5;
  }
  const deepest = Math.max(...packs.map((p) => p.layer));
  const order = [...packs].sort((a, b) => a.layer - b.layer || b.feeds.length - a.feeds.length || a.i - b.i);
  const cross = D.edges.filter(([a, b]) => D.owner[a] >= 0 && D.owner[b] >= 0 && D.owner[a] !== D.owner[b]);
  let scale = 1, held = null, step = 0, since = 0, size = '';

  function arrange() {
    const [y0, y1] = band(), left = 46, right = W - 46, tall = y1 - y0 - 24;
    const key = W + ':' + H;
    if (key === size) return;
    size = key;
    const total = packs.reduce((n, p) => n + (p.r + 14) ** 2, 0) * Math.PI;
    scale = Math.min(2.4, Math.sqrt((right - left) * tall * 0.4 / total), tall * 0.44 / Math.max(...packs.map((p) => p.r)));
    const room = (p) => p.r * scale + 15;
    // Start each package level with what it uses, then let them push each other apart inside their column.
    const place = new Map(), anchor = (p) => left + room(p) + (right - left - 2 * room(p)) * (deepest ? p.layer / deepest : 0.5);
    order.forEach((p) => {
      const same = packs.filter((q) => q.layer === p.layer), below = p.needs.map((l) => place.get(l.b)).filter(Boolean);
      const middle = below.length ? below.reduce((n, q) => n + q.y, 0) / below.length : (y0 + y1) / 2;
      place.set(p, { x: anchor(p), y: middle + ((same.indexOf(p) % 2 ? 1 : -1) * Math.ceil(same.indexOf(p) / 2)) * 40 });
    });
    for (let round = 0; round < 420; round++) {
      const pull = 0.05 * (1 - round / 420);
      for (const p of packs) {
        const at = place.get(p);
        at.x += (anchor(p) - at.x) * pull;
        let y = 0, n = 0;
        for (const l of p.needs) { y += place.get(l.b).y; n++; }
        for (const l of p.feeds) { y += place.get(l.a).y; n++; }
        at.y += ((n ? y / n : (y0 + y1) / 2) - at.y) * pull * 0.5;
      }
      for (let i = 0; i < packs.length; i++) for (let j = i + 1; j < packs.length; j++) {
        const a = place.get(packs[i]), b = place.get(packs[j]), need = room(packs[i]) + room(packs[j]) + 6;
        const dx = b.x - a.x || 0.1, dy = b.y - a.y || (j % 2 ? 0.1 : -0.1), d = Math.hypot(dx, dy);
        if (d < need) { const push = (need - d) / d / 2; a.x -= dx * push * 0.7; b.x += dx * push * 0.7; a.y -= dy * push; b.y += dy * push; }
      }
      for (const p of packs) { const at = place.get(p), r = p.r * scale; at.x = clamp(at.x, left + r, right - r); at.y = clamp(at.y, y0 + r + 14, y1 - r - 14); }
    }
    for (const p of packs) { p.tx = place.get(p).x; p.ty = place.get(p).y; }
    loose.forEach((f, i) => { f.tx = mix(left, right, (i + 0.5) / loose.length); f.ty = y1 + 6; });
  }

  const names = (list) => (list.length > 3 ? list.slice(0, 2).map((p) => p.name).join(', ') + ` and ${list.length - 2} more` : list.map((p) => p.name).join(', ').replace(/, ([^,]*)$/, ' and $1'));
  function heading() {
    const p = held || order[step], needs = p.needs.map((l) => l.b), feeds = p.feeds.map((l) => l.a);
    const words = [plural(p.files.length, 'file')];
    words.push(needs.length ? `built after <b style="color:${INK}">${names(needs)}</b>` : 'builds first');
    words.push(feeds.length ? `used by <b style="color:${TONE.follow}">${names(feeds)}</b>` : 'nothing here uses it');
    const loose_ = p.needs.filter((l) => l.hidden).map((l) => l.b);
    if (loose_.length) words.push(`imports <b style="color:${TONE.break}">${names(loose_)}</b> without declaring ${loose_.length > 1 ? 'them' : 'it'}`);
    title(p.name, words.join(', '));
  }
  function hold(p) { held = p; step = order.indexOf(p); S.mode = 'follow'; S.touring = false; heading(); sync(); }

  const picture = {
    find: 'Find a package or a file',
    label: `${D.name}: ${plural(packs.length, 'package')} from the first to build on the left to the last on the right. Use the search field or the arrow keys.`,
    items: () => packs.map((p) => ({ text: p.name, more: 'package', key: p.name.toLowerCase(), go: () => hold(p) })),
    alive: () => S.mode === 'follow' && S.touring,
    broken(found) {
      const n = packs.filter((p) => p.files.some((f) => found.dist[f.i] >= 0)).length;
      return n > 1 ? ` in <b style="color:${TONE.break}">${plural(n, 'package')}</b>` : '';
    },
    follow(by) {
      if (by) { step = (step + by + order.length) % order.length; held = S.touring ? null : order[step]; } else held = null;
      if (S.touring) { if (!by) step = 0; since = performance.now(); } else held = order[step];
      heading();
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      if (S.mode === 'follow' && S.touring && !calm.matches && !S.hover && t - since > (step === order.length - 1 ? 4200 : 1500)) {
        if (step === order.length - 1) for (const p of packs) p.lit = 0;
        picture.follow(1);
      }
      const chosen = held || order[step];
      for (const p of packs) {
        if (!p.placed) { p.x = p.tx; p.y = p.ty; p.placed = true; }
        const around = chosen === p || chosen.needs.some((l) => l.b === p) || chosen.feeds.some((l) => l.a === p);
        const on = S.mode !== 'follow' ? 0.5 : held ? (around ? 1 : 0.12) : order.indexOf(p) <= step ? 1 : 0.12;
        ease(p, 'x', p.tx, dt, 6); ease(p, 'y', p.ty, dt, 6); ease(p, 'lit', on, dt, 5);
        ease(p, 'k', p.files.some(alive) || !p.files.length ? 1 : 0, dt, 6);
        for (const f of p.files) { f.x = p.x + f.dx * scale; f.y = p.y + f.dy * scale; if (!f.placed) { f.placed = true; f.s = 0; } ease(f, 's', alive(f) ? f.r * scale : 0, dt, 7); }
      }
      for (const f of loose) { f.x = f.tx; f.y = f.ty; f.s = alive(f) ? 1.2 : 0; }
      ribbons(t, chosen, dt);
      discs(t, chosen);
      if (S.mode === 'follow' && held) threads(held);
      dots(t, chosen);
      labels(t, chosen);
    },
    pick(x, y) {
      let best = null, near = 6 / S.cam.k;
      for (const f of files) { if (f.s < 0.3) continue; const d = Math.hypot(x - f.x, y - f.y) - f.s; if (d < near) { near = d; best = f; } }
      const p = packs.find((q) => Math.hypot(x - q.x, y - q.y) < q.r * scale + 6);
      if (S.mode === 'follow' && p && p !== held) return { key: 'p' + p.i, go: () => hold(p) };
      return best ? { ...about(best), key: 'f' + best.i, x: best.x, y: best.y } : p ? { key: 'p' + p.i, go: () => hold(p) } : null;
    },
  };

  /* From the side of the disc that is used to the side of the disc that uses it. */
  function path(l) {
    const a = l.b, b = l.a, ra = a.r * scale, rb = b.r * scale;
    if (b.x - a.x > 30) return curve(a.x + ra * 0.8, a.y, b.x - rb * 0.8, b.y);
    const dir = b.y > a.y ? 1 : -1, out = Math.max(ra, rb) + 40;
    return [a.x + ra * 0.5, a.y + dir * ra * 0.7, Math.min(W, a.x + out), a.y + dir * ra, Math.min(W, b.x + out), b.y - dir * rb, b.x + rb * 0.5, b.y - dir * rb * 0.7];
  }
  function ribbons(t, chosen, dt) {
    for (const l of links) {
      if (l.a.k < 0.5 || l.b.k < 0.5) { l.lit = 0; continue; }
      const mine = S.mode === 'follow' && (l.a === chosen || held && l.b === chosen);
      const reached = S.mode === 'break' ? Math.min(burst(l.a, t), burst(l.b, t)) : 0;
      ease(l, 'lit', mine ? 1 : 0, dt, 5);
      const width = 1 + Math.sqrt(l.n / widest) * 15 * Math.min(1, scale);
      c.lineWidth = width;
      c.globalAlpha = S.mode === 'break' ? 0.05 + reached * 0.35 : S.mode === 'follow' && !mine ? (held ? 0.06 : order.indexOf(l.a) <= step ? 0.22 : 0.06) : 0.22;
      c.strokeStyle = S.mode === 'break' ? blend(DIM, TONE.break, reached) : '#8f8c86';
      c.beginPath(); trace(path(l)); c.stroke();
      c.globalAlpha = 1;
      if (l.lit > 0.01 && S.mode === 'follow') run(path(l), l.lit, l.a === chosen ? (l.hidden ? TONE.break : '#cfcbc4') : TONE.follow, Math.max(1.6, width * 0.55));
    }
    c.globalAlpha = 1;
  }
  const burst = (p, t) => Math.max(0, ...p.files.map((f) => (f.i === S.file ? 1 : heat(f.i, t))));

  function discs(t, chosen) {
    for (const p of packs) {
      if (p.k < 0.02) continue;
      const hot = S.mode === 'break' ? burst(p, t) : 0;
      c.globalAlpha = 1;
      c.fillStyle = S.mode === 'break' ? blend('#191817', '#33201b', hot) : blend('#161514', '#262421', p.lit);
      c.beginPath(); c.arc(p.x, p.y, p.r * scale * p.k, 0, TAU); c.fill();
    }
  }
  /* Which file of one package leans on which file of another. */
  function threads(p) {
    c.lineWidth = 0.7;
    for (const [a, b] of cross) {
      const mine = D.owner[a] === p.i ? '#cfcbc4' : D.owner[b] === p.i ? TONE.follow : null;
      if (!mine) continue;
      c.globalAlpha = 0.28; c.strokeStyle = mine;
      const f = files[b], g = files[a];
      c.beginPath(); trace(curve(f.x, f.y, g.x, g.y)); c.stroke();
    }
    c.globalAlpha = 1;
  }
  function dots(t, chosen) {
    for (const f of files) {
      if (f.s < 0.1) continue;
      const p = packs[D.owner[f.i]];
      let color = tint(f, t, S.mode === 'follow' ? '#8f8c86' : '#7d7a74');
      if (S.mode === 'follow' && p) color = p === chosen ? TONE.follow : blend('#3a3836', '#a19e98', p.lit);
      c.fillStyle = color;
      c.beginPath(); c.arc(f.x, f.y, f.s + (S.mode === 'break' && f.i === S.file ? 2 : 0), 0, TAU); c.fill();
    }
  }
  function labels(t, chosen) {
    const free = placer(), [y0, y1] = band();
    for (const p of [chosen, ...[...packs].sort((a, b) => b.r - a.r)].filter((p, i, all) => all.indexOf(p) === i)) {
      if (p.k < 0.5) continue;
      const mine = S.mode === 'follow' && p === chosen, size_ = mine ? 16 : clamp(10.5 + p.r * scale * 0.05, 11.5, 15);
      font(size_, mine ? 680 : 580);
      const w = c.measureText(p.name).width, r = p.r * scale;
      const spots = [[p.x, p.y + r + size_ + 2], [p.x, p.y - r - 6], [p.x, p.y + size_ * 0.35]];
      const [x, y] = spots.find(([x, y]) => y < y1 + 4 && y > y0 && free(x - w / 2 - 3, y - size_, x + w / 2 + 3, y + 3)) || [];
      if (x === undefined) continue;
      write(p.name, clamp(x, w / 2 + 20, W - w / 2 - 20), y, S.mode === 'break' ? blend(DIM, '#ff8f74', burst(p, t)) : S.mode === 'follow' ? blend(DIM, mine ? INK : '#c9c6c0', p.lit) : MID, 'center', 5);
    }
  }

  start(picture);
})();
