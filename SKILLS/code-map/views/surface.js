/* Library: public names stand on the waterline, as tall as the code they pull in. Below, that code by depth, resting on other packages. */
(() => {
  const LEG = 315, shine = '#dcb0ff';
  const KINDS = { function: ['function', HUES[0]], component: ['screen', HUES[4]], hook: ['hook', HUES[3]], class: ['class', HUES[5]], type: ['type', HUES[6]], value: ['value', '#dcd6a2'] };
  // Only for a name whose declaration was not found: the spelling is the last clue.
  function guess(name, f) {
    if (/^use[A-Z]/.test(name)) return ['hook', HUES[3]];
    if (/^[A-Z][A-Z0-9_]+$/.test(name)) return ['data', '#dcd6a2'];
    if (/^[A-Z]/.test(name)) {
      if (/\.[jt]sx$|\.vue$|\.svelte$/.test(f.path)) return ['screen', HUES[4]];
      if (/\.[cm]?ts$/.test(f.path)) return ['type', HUES[6]];
    }
    return ['code', HUES[0]];
  }
  const names = D.names.map(([name, doors, file, line, nature], i) => ({ i, name, doors, file, line, nature, h: 0, lit: 0, show: 0, near: 0 }));
  const pulls = files.map(() => []), rests = files.map(() => []);
  for (const [a, b] of D.pulls) pulls[a].push(b);
  for (const [a, g] of D.rests) rests[a].push(g);
  const ground = D.outside.map((name, i) => ({ i, name, files: [], x: 0, w: 0 }));
  /* Everything one name needs at run time, and how far down it is. */
  function sink(start) {
    const dist = new Map([[start, 0]]), from = new Map(), queue = [start];
    for (const f of queue) for (const n of pulls[f]) if (!dist.has(n)) { dist.set(n, dist.get(f) + 1); from.set(n, f); queue.push(n); }
    const slabs = new Map();
    for (const f of queue) for (const g of rests[f]) if (!slabs.has(g)) slabs.set(g, f);
    return { dist, from, slabs, order: queue, lines: queue.reduce((n, f) => n + files[f].lines, 0) };
  }
  const known = new Map();
  for (const n of names) { if (!known.has(n.file)) known.set(n.file, sink(n.file)); [n.icon, n.color] = KINDS[n.nature] || guess(n.name, files[n.file]);
    // A type is gone after compiling: it points at its file and pulls in nothing.
    n.pull = n.nature === 'type' ? { dist: new Map([[n.file, 0]]), from: new Map(), slabs: new Map(), order: [n.file], lines: 0 } : known.get(n.file); }
  const depth = files.map(() => -1);
  for (const n of names) for (const [f, d] of n.pull.dist) depth[f] = depth[f] < 0 ? d : Math.min(depth[f], d);
  for (const f of files) if (depth[f.i] >= 0) for (const g of rests[f.i]) ground[g].files.push(f.i);
  const base = ground.filter((g) => g.files.length).sort((a, b) => b.files.length - a.files.length);
  const deepest = Math.max(1, ...depth), heavy = Math.max(1, ...names.map((n) => n.pull.lines)), longest = Math.max(1, ...files.map((f) => f.lines));
  // Names of one door stay together, the busiest door first; inside it, names of one file touch.
  const doors = D.doors.map((name, i) => ({ i, name, list: names.filter((n) => n.doors[0] === i) })).filter((d) => d.list.length).sort((a, b) => b.list.length - a.list.length || a.i - b.i);
  for (const d of doors) d.list.sort((a, b) => files[a.file].area - files[b.file].area || a.file - b.file || a.line - b.line);
  const row = doors.flatMap((d) => d.list), shore = files.filter((f) => depth[f.i] < 0);
  const levels = Array.from({ length: deepest + 1 }, () => []);
  for (const f of files) { if (depth[f.i] >= 0) levels[depth[f.i]].push(f); f.lit = f.near = 0; }
  row.forEach((n, i) => { n.pos = i; });
  const peaks = [...row].sort((a, b) => b.pull.lines - a.pull.lines || a.name.length - b.name.length);
  let water, foot, step, pitch, net, sea, rock, waves, marks, size, hits, at = 0, since, timer, opened;

  const seen = new Map();
  const tour = [...names].sort((a, b) => Math.min(b.pull.order.length, 24) - Math.min(a.pull.order.length, 24) || a.i - b.i).map((n) => { const k = n.file, t = seen.get(k) || 0; seen.set(k, t + 1); return [t, n]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  function arrange() {
    const [y0, y1] = band(), left = 40, right = W - 40, key = W + ':' + H + ':' + fit;
    if (key === size) return;
    size = key;
    water = Math.round(mix(y0, y1, 0.405)); foot = y1 - (base.length ? 32 : 0);
    pitch = Math.max(1, foot - water - 40) / levels.length;
    const gap = Math.min(16, 160 / doors.length);
    step = (right - left - gap * (doors.length - 1)) / row.length;
    let x = left;
    marks = [];
    for (const d of doors) { const a = x; for (const n of d.list) { n.tx = x + step / 2; x += step; } marks.push([d, a, x]); x += gap; }
    sea = ramp(0, water, 0, foot, '#5b2f86', '#2f1f42', '#211a2b', '#1a171f', '#141316');
    rock = ramp(0, foot, 0, foot + 28, '#38343e', '#262329');
    waves = [0, 1, 2].map((j) => {
      let path = '';
      for (let x = 0; x <= W + 4; x += 4) {
        const y = water + j * 3 + 1.5 * Math.sin(x / 19 + j) + 1.4 * Math.sin(x / 8 - j) + 1.8 * Math.cos(x / 51);
        path += (x ? 'L' : 'M') + x + ',' + y;
      }
      return new Path2D(path);
    });
    const w = column(), inks = new Map();
    // Keep each rank in barycentre order. Reserve a share of its width for every file.
    const pull = files.map(() => [0, 0]);
    for (const n of names) {
      n.high = 6 + Math.sqrt(n.pull.lines / heavy) * Math.max(8, water - y0 - 57);
      if (!inks.has(n.color)) inks.set(n.color, ramp(0, y0, 0, water, blend(n.color, INK, 0.38), n.color, blend(n.color, '#2a1740', 0.32)));
      n.face = inks.get(n.color);
      font(14, 540); n.span = Math.min(178, c.measureText(n.name).width + 39);
      let reflection = '';
      for (let j = 1; j <= 8 && j * 3 < n.high; j++) {
        const x = n.tx - w / 2 + j * Math.sin(n.tx / 12 + j), y = water + j * 3 + Math.sin(n.tx / 21);
        reflection += 'M' + x + ',' + y + 'h' + w * (1.3 - j / 8) + 'v' + (2.4 - j * 0.22) + 'H' + x + 'Z';
      }
      n.reflection = new Path2D(reflection || 'M0 0');
      for (const i of n.pull.order) { const k = 1 / (1 + n.pull.dist.get(i)); pull[i][0] += n.tx * k; pull[i][1] += k; }
    }
    for (const f of files) f.center = pull[f.i][0] / (pull[f.i][1] || 1);
    levels.forEach((list, d) => {
      let total = 0;
      for (const f of list) { f.r = Math.min(pitch * 0.31, 4 + Math.sqrt(f.lines / longest) * 22); total += 2 * f.r + 5; }
      const width = right - left, scale = Math.min(1, width / total), room = Math.max(0, width - total);
      let used = 0;
      for (const f of list.sort((a, b) => a.center - b.center)) {
        const cell = (2 * f.r + 5) * scale;
        f.tx = left + used + cell / 2 + room * mix((f.center - left) / width, (used + cell / 2) / total, 0.36);
        f.ty = water + 38 + (d + 0.4) * pitch; f.r *= scale; used += cell;
      }
    });
    net = new Path2D(D.pulls.filter(([a]) => depth[a] >= 0).map(([a, b]) => {
      const p = link(files[a], files[b]);
      return 'M' + p.slice(0, 2) + 'C' + p.slice(2);
    }).join('') || 'M0 0');
    const gapX = Math.min(5, (right - left) / (base.length || 1) / 4);
    const total = base.reduce((n, g) => n + Math.sqrt(g.files.length), 0), slab = (right - left - gapX * (base.length - 1)) / (total || 1);
    x = left;
    for (const g of base) { g.w = Math.sqrt(g.files.length) * slab; g.x = x + g.w / 2; g.y = foot; g.lit ??= 0; x += g.w + gapX; }
    shore.forEach((f, i) => { f.tx = mix(left, right, (i + 0.5) / shore.length); f.ty = y1 + 13; f.r = 1; });
  }
  const column = () => Math.min(56, step * (step > 7 ? 0.76 : 0.82));
  function link(a, b) {
    const x = a.tx, y = a.ty, u = b.tx, v = b.ty;
    if (y !== v) return drop(x, y, u, v);
    const h = y - Math.min(pitch * 0.6, Math.abs(x - u) * 0.3);
    return [x, y, x, h, u, h, u, v];
  }
  function heading() {
    const n = tour[at], p = n.pull, out = [...p.slabs.keys()].map((g) => D.outside[g]), door = D.doors[n.doors[0]].replace(/^\.\/?/, '');
    title(n.name, `From ${(D.package + (door ? '/' + door : '')).replace(/&/g, '&amp;').replace(/</g, '&lt;')}, ${n.nature === 'type' ? `a type in <b style="color:${TONE.follow}">${files[n.file].name}</b>, adds no code` : `pulls in <b style="color:${TONE.follow}">${plural(p.order.length, 'file')}</b>, ${plural(p.lines, 'line')}`}${out.length ? ` and <b style="color:${INK}">${out.slice(0, 3).join(', ')}${out.length > 3 ? ` and ${out.length - 3} more` : ''}</b>` : ''}`, files[n.file].path + ':' + n.line);
  }
  function hold(n) { S.playing = S.touring = false; S.mode = 'follow'; picture.follow(tour.indexOf(n) - at); sync(); }
  const routes = new Map();

  const picture = {
    find: 'Find a public name or a file',
    label: `${D.name}: ${plural(names.length, 'public name')} and the files each one pulls in. Use the search field or the arrow keys.`,
    items: () => names.map((n) => ({ text: n.name, icon: n.icon, more: D.doors[n.doors[0]], key: (n.name + ' ' + D.doors[n.doors[0]]).toLowerCase(), go: () => hold(n) })),
    alive: () => false,
    broken(found) {
      const n = names.filter((e) => found.dist[e.file] >= 0).length;
      return n ? ` and <b style="color:${TONE.break}">${plural(n, 'public name')}</b>` : '';
    },
    follow(by) {
      if (by || since === undefined || S.mode !== 'follow') since = performance.now();
      at = (at + by + tour.length) % tour.length;
      heading();
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      opened ??= t;
      const follow = S.mode === 'follow', br = S.mode === 'break', n = tour[at], p = n.pull;
      if (!follow) since = undefined;
      const age = calm.matches ? Infinity : t - opened, ms = calm.matches ? Infinity : t - Math.max(since, opened + 300);
      const end = (p.dist.get(p.order[p.order.length - 1]) + (p.slabs.size ? 2 : 1)) * LEG;
      clearTimeout(timer);
      if (follow && S.touring && !calm.matches && !S.hover) {
        if (ms > end + 2550) { picture.follow(1); return picture.draw(t, dt); }
        timer = setTimeout(() => wake(), end + 2551 - ms);
      }
      if (follow && ms < Math.max(end, 860)) moving = true;
      const h = S.hover, over = h?.name, file = h?.file;
      for (const a of row) {
        const enter = age > (a.tx / W) * 240;
        if (!enter) moving = true;
        ease(a, 'h', enter && alive(files[a.file]) ? a.high : 0, dt, 10);
        ease(a, 'lit', follow && n === a ? 1 : 0, dt);
        const near = a === over || (file != null && a.pull.dist.has(file));
        ease(a, 'near', near && (!br || S.dist[a.file] >= 0 || a === over) ? 1 : 0, dt, 14);
      }
      for (const f of files) {
        const enter = age > 200 + Math.min(6, depth[f.i]) * 95;
        if (!enter) moving = true;
        f.x = f.tx; f.y = f.ty;
        ease(f, 's', enter && alive(f) ? f.r : 0, dt, 9);
        const hot = follow ? ms >= (p.dist.get(f.i) + 1) * LEG : br && S.dist[f.i] >= 0 && (calm.matches || t - S.waveAt >= S.dist[f.i] * STEP);
        spring(f, 'lit', hot ? 1 : 0, dt);
        const near = over?.pull.dist.has(f.i) || (file != null && (f.uses.includes(file) || f.usedBy.includes(file)));
        ease(f, 'near', f.i === file || (near && (!br || S.dist[f.i] >= 0)) ? 1 : 0, dt, 14);
      }
      hits = [];
      liquid(age);
      links(t, dt, follow ? n : null, ms);
      dots(t, n);
      bars(t, dt, n);
      bedrock(dt, follow ? p : null, ms);
    },
    pick(x, y) {
      const hit = hits?.find((b) => x > b.x && x < b.x + b.w && y > b.y && y < b.y + 20);
      if (y < water + 5) {
        const n = hit?.n || row.find((a) => Math.abs(a.tx - x) < Math.min(32, step / 2) && a.h > 0.2 && y >= water - a.h - 4);
        return n ? { key: 'n' + n.i, name: n, x: n.tx, y: water - n.h, text: n.name, color: n.color, icon: n.icon,
          more: n.nature === 'type' ? 'Type, adds no code' : `${plural(n.pull.order.length, 'file')}, ${plural(n.pull.lines, 'line')}`, go: () => hold(n) } : null;
      }
      let best = hit?.f, near = best ? -Infinity : 7 / S.cam.k;
      for (const f of files) { if (f.s < 0.3) continue; const d = Math.hypot(x - f.x, y - f.y) - f.s; if (d < near) { near = d; best = f; } }
      return best ? { ...about(best), key: 'f' + best.i, x: best.x, y: best.y } : null;
    },
  };

  // Violet at the surface, then less reflected light at every depth.
  function liquid(age) {
    const br = S.mode === 'break';
    c.fillStyle = br ? '#171617' : sea; c.fillRect(0, water, W, foot - water);
    if (br) return;
    c.globalAlpha = 0.21;
    shadeDots(0, water, W, (foot - water) * 0.45, '#c07df0', 0.32, 0, 1.5);
    c.strokeStyle = '#d9b6f5'; c.lineWidth = 0.75;
    if (S.mode === 'follow' || S.when >= last) { c.globalAlpha = 0.065 * out((age - 300) / 720); c.stroke(net); }
    else {
      c.globalAlpha = 0.1; c.beginPath();
      for (const [a, b] of D.pulls) if (depth[a] >= 0 && alive(files[a]) && alive(files[b])) trace(link(files[a], files[b]));
      c.stroke();
    }
    c.globalAlpha = 1;
  }

  // Keep shared legs when switching stops; let only the abandoned branches recede.
  function links(t, dt, n, ms) {
    const br = S.mode === 'break';
    for (const e of routes.values()) e.on = false;
    function leg(key, a, b, part, w) {
      if (!(part > 0)) return;
      let e = routes.get(key);
      if (!e) routes.set(key, e = { k: 0, a: 0 });
      e.on = true; e.k = Math.max(e.k, clamp(part)); e.w = w;
      e.p = a.ty === undefined ? drop(a.tx, water, b.x, b.y) : b.ty === undefined ? drop(a.x, a.y, b.x, b.y) : link(a, b);
    }
    if (n) {
      const p = n.pull;
      leg(n, n, files[n.file], ms / LEG, 2.8);
      for (const [i, j] of p.from) leg(j + '/' + i, files[j], files[i], ms / LEG - p.dist.get(i), 1.6);
      for (const [g, i] of p.slabs) leg(i + 'g' + g, files[i], ground[g], ms / LEG - p.dist.get(i) - 1, 1.6);
    } else if (br) for (const f of files) {
      const j = S.from[f.i];
      if (j >= 0 && depth[j] >= 0 && depth[f.i] >= 0) leg(j + '/' + f.i, files[j], f, heat(j, t), 1.65);
    }
    for (const [key, e] of routes) {
      ease(e, 'a', e.on ? 1 : 0, dt, 17);
      if ((!e.a && !e.on) || (!e.on && !n)) { routes.delete(key); continue; }
      c.globalAlpha = e.a * (e.w > 2 ? 1 : 0.72);
      run(e.p, inOut(e.k), br ? TONE.break : TONE.follow, e.w);
      if (e.on && e.k < 1) moving = true;
    }
    c.globalAlpha = 1;
  }

  function disc(x, y, r, color) {
    c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
  }
  function dots(t, n) {
    const br = S.mode === 'break', active = br ? S.file : S.mode === 'follow' ? n.file : -1;
    const free = placer(), list = [];
    for (const f of files) {
      if (f.s < 0.1) continue;
      const { i, x, y, near } = f, d = depth[i], main = i === active;
      const lit = clamp(f.lit), r = f.s * (1 + 0.07 * near + 0.9 * Math.max(0, f.lit - 1));
      let ink = paint(f, t, 0.5);
      if (!br) ink = blend(blend(ink, '#1c1526', (1 - fresh(f)) * (0.12 + 0.24 * d / deepest)), TONE.follow, lit);
      ink = blend(ink, INK, near * 0.52);
      if (d < 0) { c.fillStyle = main ? INK : ink; c.fillRect(x - 1, y - 3, 2, 6 * r); continue; }
      if (main && !br) light(x, y, 22 + r * 1.8, TONE.follow, lit * 0.36);
      if (r > 3) disc(x, y + 1, r + 1.5, '#110e15');
      disc(x, y, r, ink);
      if (r > 4) {
        c.beginPath(); c.arc(x, y, r - 1, -2.7, -1.14); c.lineWidth = 1; c.strokeStyle = blend(ink, INK, br && !lit ? 0.08 : 0.48); c.stroke();
      }
      if (r * S.cam.k > 9 && (!br || lit) && (lit || near || r * S.cam.k > 14)) glyph(f.icon, x, y, r * 1.42, '#18131e', true);
      if ((lit || main || near > 0.3 || fresh(f) > 0.25) && (!br || S.dist[i] >= 0)) list.push(f);
    }
    list.sort((a, b) => (b.i === active) - (a.i === active) || b.near - a.near || b.lines - a.lines);
    for (const f of list.slice(0, 24)) {
      const main = f.i === active, y = f.y + pitch * 0.33 + 13;
      if (pitch < 48 || y > foot - 3) continue;
      font(main ? 15 : 13, main ? 690 : 530);
      const text = cut(f.name, 192), w = c.measureText(text).width + 12, x = clamp(f.x - w / 2, 24, W - w - 24);
      if (!free(x, y - 15, x + w, y + 5)) continue;
      hits.push({ x, y: y - 15, w, f });
      c.globalAlpha = clamp(Math.max(f.lit, f.near, Math.min(1, fresh(f) * 3)));
      write(text, x + w / 2, y, main ? INK : br ? '#ff93a8' : '#dcd6e3', 'center', 4);
    }
    c.globalAlpha = 1;
  }
  function bars(t, dt, chosen) {
    const br = S.mode === 'break', follow = S.mode === 'follow', zoom = S.cam.k;
    const w = column(), edge = Math.min(3, w / 5);
    for (const n of row) {
      const { tx: x, h, lit, near } = n, f = files[n.file];
      n.ink = br ? blend(LOW, TONE.break, heat(n.file, t)) : blend(tint(f, t, follow ? n.color : blend(n.color, LOW, 0.38)), TONE.follow, lit);
      if (h < 0.2) continue;
      const ink = blend(n.ink, INK, 0.45 * near), y = water - h, a = x - w / 2;
      c.fillStyle = blend(ink, '#15111b', 0.44); c.fillRect(a, y, w, h);
      c.fillStyle = ink === n.color ? n.face : ink; c.fillRect(a, y, w - edge, h);
      c.fillStyle = blend(ink, INK, br && !heat(n.file, t) ? 0.05 : 0.52); c.fillRect(a, y, w, Math.min(1.6, h));
      if (w * zoom > 21 && h > w && (!br || heat(n.file, t))) glyph(n.icon, x - edge / 3, y + w * 0.56, w * 0.8, BG, true);
      if (lit) { c.fillStyle = blend(ink, INK, lit); c.fillRect(a, y, 1.5, h); }
      if (!br) {
        c.globalAlpha = 0.4 * h / n.high;
        c.fillStyle = ink; c.fill(n.reflection);
        c.globalAlpha = 1;
        if (lit || near) light(x, water, 64, ink, 0.47 * Math.max(lit, near));
      }
    }
    c.strokeStyle = br ? '#5d4a70' : shine;
    waves.forEach((p, j) => { c.globalAlpha = [0.86, 0.35, 0.18][j]; c.lineWidth = [1.7, 1.2, 1][j]; c.stroke(p); });
    const age = calm.matches || !follow ? 1 : clamp((t - since) / 860);
    if (age < 1) {
      const x = chosen.tx, r = 90 * out(age);
      c.globalAlpha = 1 - age; c.strokeStyle = INK; c.lineWidth = 1.4;
      c.beginPath(); c.moveTo(x - r, water);
      c.bezierCurveTo(x - r, water + 11, x + r, water + 11, x + r, water); c.stroke();
    }
    c.globalAlpha = 1;
    const free = placer();
    for (const [d, a, b] of marks) {
      font(13, 580);
      const text = d.name === '.' ? D.package : d.name.replace('./', ''), w = c.measureText(text).width + 16;
      const x = clamp((a + b) / 2, 30 + w / 2, W - 30 - w / 2);
      if (free(x - w / 2, 0, x + w / 2, 1)) write(text, x, water + 28, br ? DIM : '#cdb2e6', 'center', 3);
    }
    // Label one representative per cluster at a time, including the current stop.
    const k = Math.min(zoom, 6);
    const order = follow ? [chosen, ...peaks.filter((a) => a !== chosen)] : br ? [...peaks].sort((a, b) => heat(b.file, t) - heat(a.file, t)) : peaks;
    for (const n of order) {
      const main = follow && chosen === n, space = (main ? Math.min(n.span * 1.2, 208) : n.span) / k, x = clamp(n.tx, 22 + space / 2, W - 22 - space / 2);
      const ok = n.h > 1 && free(x - space / 2, 2, x + space / 2, 3);
      ease(n, 'show', ok ? 1 : 0, dt, 16);
      if (!ok || n.show < 0.01) continue;
      let h = n.h;
      for (let i = n.pos; i >= 0 && row[i].tx > x - (space + w) / 2; i--) h = Math.max(h, row[i].h);
      for (let i = n.pos + 1; i < row.length && row[i].tx < x + (space + w) / 2; i++) h = Math.max(h, row[i].h);
      const y = water - h - 20 / k, color = br && !heat(n.file, t) ? DIM : n.ink;
      c.globalAlpha = clamp(n.show * n.h / n.high);
      font((main ? 16 : 14) / k, main ? 680 : 540);
      const text = cut(n.name, space - 27 / k), width = c.measureText(text).width + 21 / k, left = x - width / 2;
      c.strokeStyle = blend('#111111', color, main ? 1 : 0.6); c.lineWidth = 1.2 / k;
      c.beginPath(); c.moveTo(clamp(n.tx, left + 7 / k, left + width - 7 / k), y + 8 / k); c.lineTo(n.tx, y + 15 / k); c.lineTo(n.tx, water - n.h); c.stroke();
      glyph(n.icon, left + 8 / k, y, 17 / k, color);
      write(text, left + 21 / k, y + 5 / k, main ? INK : blend(color, INK, br ? 0.15 : 0.5));
      hits.push({ x: left, y: y - 10 / k, w: width, n });
    }
    c.globalAlpha = 1;
  }

  function bedrock(dt, p, ms) {
    for (const g of base) {
      const i = p?.slabs.get(g.i), x = g.x - g.w / 2;
      ease(g, 'lit', i !== undefined && ms >= (p.dist.get(i) + 2) * LEG ? 1 : 0, dt);
      const ink = blend('#2f2c33', '#6b3f99', g.lit);
      c.fillStyle = g.lit ? ink : rock; c.fillRect(x, foot, g.w, 28);
      if (g.lit) { c.globalAlpha = g.lit; c.fillStyle = dither('#4c2a70', 0.25, 1.5); c.fillRect(x, foot + 22, g.w, 6); c.globalAlpha = 1; }
      c.fillStyle = blend('#46424b', TONE.follow, g.lit); c.fillRect(x, foot, g.w, 3);
      const color = blend(S.mode === 'break' ? DIM : MID, INK, g.lit), icon = g.w >= 100;
      if (icon) glyph('package', x + 14, foot + 16, 16, color);
      font(13, 600); write(cut(g.name, g.w - (icon ? 32 : 10)), x + (icon ? 26 : 5), foot + 20, color);
    }
  }

  start(picture);
})();
