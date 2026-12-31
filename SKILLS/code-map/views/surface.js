/* Library: public names stand on the waterline, as tall as the code they pull in. Below, that code by depth, resting on other packages. */
(() => {
  const TAU = Math.PI * 2, LEG = 240;
  const names = D.names.map(([name, doors, file, line], i) => ({ i, name, doors, file, line, x: 0, h: 0, lit: 0, placed: false }));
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
  for (const n of names) { if (!known.has(n.file)) known.set(n.file, sink(n.file)); n.pull = known.get(n.file); }
  const depth = files.map(() => -1);
  for (const pull of known.values()) for (const [f, d] of pull.dist) depth[f] = depth[f] < 0 ? d : Math.min(depth[f], d);
  for (const f of files) if (depth[f.i] >= 0) for (const g of rests[f.i]) ground[g].files.push(f.i);
  const base = ground.filter((g) => g.files.length).sort((a, b) => b.files.length - a.files.length);
  const deepest = Math.max(1, ...depth), heavy = Math.max(1, ...names.map((n) => n.pull.lines)), longest = Math.max(...files.map((f) => f.lines));
  // Names of one door stay together, the busiest door first; inside it, names of one file touch.
  const doors = D.doors.map((name, i) => ({ i, name, list: names.filter((n) => n.doors[0] === i) })).filter((d) => d.list.length).sort((a, b) => b.list.length - a.list.length || a.i - b.i);
  for (const d of doors) d.list.sort((a, b) => files[a.file].area - files[b.file].area || a.file - b.file || a.line - b.line);
  const row = doors.flatMap((d) => d.list), shore = files.filter((f) => depth[f.i] < 0);
  let tall = 0, water = 0, foot = 0, step = 1, held = null, at = 0, since = 0, marks = [], size = '';

  const seen = new Map();
  const tour = [...names].sort((a, b) => Math.min(b.pull.order.length, 24) - Math.min(a.pull.order.length, 24) || a.i - b.i).map((n) => { const k = n.file, t = seen.get(k) || 0; seen.set(k, t + 1); return [t, n]; }).sort((a, b) => a[0] - b[0]).map((e) => e[1]);

  function arrange() {
    const [y0, y1] = band(), left = 40, right = W - 40, key = W + ':' + H;
    if (key === size) return;
    size = key;
    tall = names.length * 13 < right - left ? 118 : 0;
    water = y0 + (y1 - y0) * (tall ? 0.42 : 0.35); foot = y1 - 34;
    const gap = Math.min(16, 160 / doors.length);
    step = (right - left - gap * (doors.length - 1)) / row.length;
    let x = left;
    marks = [];
    for (const d of doors) { const a = x; for (const n of d.list) { n.tx = x + step / 2; x += step; } marks.push([d, a, x]); x += gap; }
    // A file sits under the names that need it; its neighbours push it aside, not down.
    const pull = files.map(() => [0, 0]);
    for (const n of names) for (const f of n.pull.order) { const k = 1 / (1 + n.pull.dist.get(f)); pull[f][0] += n.tx * k; pull[f][1] += k; }
    const under = files.filter((f) => depth[f.i] >= 0);
    let k = clamp(Math.sqrt((right - left) * (foot - water) * 0.13 / under.reduce((n, f) => n + (2 + Math.sqrt(f.lines / longest) * 15) ** 2, 0)), 0.5, 1.7);
    const level = (d) => water + 44 + (foot - water - 76) * Math.pow(d / deepest, 0.8);
    // Files gather under the names that use them, so the size that fits is found by trying.
    for (let go = 0, tight = 1; go < 5 && tight > 0.04; go++, k *= 0.84) {
      tight = 0;
      for (const f of under) { f.r = (1.8 + Math.sqrt(f.lines / longest) * 15) * k; f.tx = pull[f.i][0] / (pull[f.i][1] || 1); f.home = level(depth[f.i]); f.ty = f.home; }
      const cell = 40;
      for (let round = 0; round < 90; round++) {
        const grid = new Map();
        for (const f of under) { const id = Math.floor(f.tx / cell) + ',' + Math.floor(f.ty / cell); if (!grid.has(id)) grid.set(id, []); grid.get(id).push(f); }
        for (const f of under) {
          const gx = Math.floor(f.tx / cell), gy = Math.floor(f.ty / cell);
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const g of grid.get(gx + a + ',' + (gy + b)) || []) {
            if (g.i <= f.i) continue;
            let dx = g.tx - f.tx, dy = g.ty - f.ty, d = Math.hypot(dx, dy);
            const need = f.r + g.r + 2.5;
            if (d >= need) continue;
            if (d < 0.01) { dx = f.i % 2 ? 1 : -1; dy = 0.1; d = 1; }
            if (round === 89 && need - d > 5) tight += 1 / under.length;
            const push = (need - d) / d * 0.46;
            f.tx -= dx * push; g.tx += dx * push; f.ty -= dy * push * 0.8; g.ty += dy * push * 0.8;
          }
          f.ty += (f.home - f.ty) * 0.04;
          f.tx = clamp(f.tx, left + f.r, right - f.r); f.ty = clamp(f.ty, water + 16 + f.r, foot - 14 - f.r);
        }
      }
    }
    const total = base.reduce((n, g) => n + Math.sqrt(g.files.length), 0), slab = (right - left - 6 * (base.length - 1)) / (total || 1);
    x = left;
    for (const g of base) { g.w = Math.sqrt(g.files.length) * slab; g.x = x; x += g.w + 6; }
    shore.forEach((f, i) => { f.tx = mix(left, right, (i + 0.5) / shore.length); f.ty = y1 + 13; f.r = 1; });
  }

  function heading() {
    const n = held || tour[at], p = n.pull, out = [...p.slabs.keys()].map((g) => D.outside[g]), door = D.doors[n.doors[0]].replace(/^\.\/?/, '');
    title(n.name, `From ${(D.package + (door ? '/' + door : '')).replace(/&/g, '&amp;').replace(/</g, '&lt;')}, pulls in <b style="color:${TONE.follow}">${plural(p.order.length, 'file')}</b>, ${plural(p.lines, 'line')}${out.length ? ` and <b style="color:${INK}">${out.slice(0, 3).join(', ')}${out.length > 3 ? ` and ${out.length - 3} more` : ''}</b>` : ''}`, files[n.file].path + ':' + n.line);
  }
  function hold(n) { held = n; at = tour.indexOf(n); S.mode = 'follow'; S.touring = false; since = performance.now(); heading(); sync(); }
  const reach = (n) => (S.dist ? S.dist[n.file] : -1);

  const picture = {
    find: 'Find a public name or a file',
    label: `${D.name}: ${plural(names.length, 'public name')} and the files each one pulls in. Use the search field or the arrow keys.`,
    items: () => names.map((n) => ({ text: n.name, more: D.doors[n.doors[0]], key: (n.name + ' ' + D.doors[n.doors[0]]).toLowerCase(), go: () => hold(n) })),
    alive: () => S.mode === 'follow' && (S.touring || performance.now() - since < 4000),
    broken(found) {
      const n = names.filter((e) => found.dist[e.file] >= 0).length;
      return n ? ` and <b style="color:${TONE.break}">${plural(n, 'public name')}</b>` : '';
    },
    follow(by) { if (by) at = (at + by + tour.length) % tour.length; held = S.touring ? null : tour[at]; since = performance.now(); heading(); },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      const chosen = held || tour[at], passed = S.mode !== 'follow' ? 0 : calm.matches ? Infinity : t - since, end = Math.max(...chosen.pull.dist.values()) * LEG + LEG * 2;
      if (S.mode === 'follow' && S.touring && !calm.matches && !S.hover && passed > end + 1900) picture.follow(1);
      for (const f of files) {
        if (!f.placed) { f.x = f.tx; f.y = f.ty; f.s = 0; f.placed = true; }
        ease(f, 'x', f.tx, dt, 6); ease(f, 'y', f.ty, dt, 6); ease(f, 's', alive(f) ? f.r : 0, dt, 7);
      }
      for (const n of names) {
        if (!n.placed) { n.x = n.tx; n.placed = true; }
        ease(n, 'x', n.tx, dt, 7);
        ease(n, 'h', alive(files[n.file]) ? 4 + Math.sqrt(n.pull.lines / heavy) * (water - band()[0] - 26 - tall) : 0, dt, 6);
        ease(n, 'lit', S.mode === 'follow' && n === chosen ? 1 : 0, dt, 9);
      }
      sea(t, chosen);
      if (S.mode === 'follow') sinking(chosen, passed);
      dots(t, chosen, passed);
      bars(t, chosen);
      bedrock(t, chosen, passed);
    },
    pick(x, y) {
      if (y < water + 6 && y > band()[0] - 10) {
        const n = row.reduce((best, e) => (Math.abs(e.x - x) < Math.abs((best || { x: -1e9 }).x - x) ? e : best), null);
        if (n && Math.abs(n.x - x) < Math.max(step, 5) && y > water - n.h - 14) return { key: 'n' + n.i, x: n.x, y: water - n.h, text: n.name, more: `${plural(n.pull.order.length, 'file')}, ${plural(n.pull.lines, 'line')}`, go: () => hold(n) };
        return null;
      }
      let best = null, near = 7 / S.cam.k;
      for (const f of files) { if (f.s < 0.3) continue; const d = Math.hypot(x - f.x, y - f.y) - f.s; if (d < near) { near = d; best = f; } }
      return best ? { ...about(best), key: 'f' + best.i, x: best.x, y: best.y } : null;
    },
  };

  function sea(t, chosen) {
    c.fillStyle = '#161514'; c.fillRect(0, water, W, foot - water);
    c.lineWidth = 0.7;
    if (S.mode === 'break') {
      c.strokeStyle = TONE.break;
      for (const f of files) {
        if (S.dist[f.i] <= 0 || depth[f.i] < 0) continue;
        const h = heat(f.i, t), g = files[S.from[f.i]];
        if (!h || depth[g.i] < 0) continue;
        c.globalAlpha = h * (S.dist[f.i] === 1 ? 0.6 : 0.25); c.beginPath(); trace(drop(g.x, g.y, f.x, f.y)); c.stroke();
      }
    } else {
      c.strokeStyle = '#cfcbc4'; c.globalAlpha = S.mode === 'grow' ? 0.12 : 0.06; c.beginPath();
      for (const [a, b] of D.pulls) if (depth[a] >= 0 && depth[b] >= 0 && alive(files[a]) && alive(files[b])) trace(drop(files[a].x, files[a].y, files[b].x, files[b].y));
      c.stroke();
    }
    c.globalAlpha = 1;
  }
  function sinking(n, passed) {
    const p = n.pull, f = files[n.file], first = clamp(passed / LEG);
    run(drop(n.x, water, f.x, f.y), first * first * (3 - 2 * first), TONE.follow, 2.4);
    for (const i of p.order) {
      const g = p.from.get(i);
      if (g === undefined) continue;
      const k = clamp((passed - p.dist.get(i) * LEG) / LEG);
      c.globalAlpha = p.order.length > 60 ? 0.45 : 0.8;
      run(drop(files[g].x, files[g].y, files[i].x, files[i].y), k * k * (3 - 2 * k), TONE.follow, 1.3);
    }
    for (const [g, i] of p.slabs) {
      const slab = ground[g], k = clamp((passed - (p.dist.get(i) + 1) * LEG) / LEG);
      c.globalAlpha = 0.8;
      run(drop(files[i].x, files[i].y, slab.x + slab.w / 2, foot), k, '#cfcbc4', 1.3);
    }
    c.globalAlpha = 1;
  }
  function dots(t, chosen, passed) {
    for (const f of files) {
      if (f.s < 0.05) continue;
      let color = tint(f, t, depth[f.i] < 0 ? '#45433f' : S.mode === 'follow' ? '#4f4c48' : '#8f8c86');
      const d = S.mode === 'follow' ? chosen.pull.dist.get(f.i) : undefined;
      if (d !== undefined && passed >= (d + 1) * LEG - 40) color = TONE.follow;
      c.fillStyle = color;
      if (depth[f.i] < 0) { c.fillRect(f.x - 1, f.y - 3, 2, 6 * Math.min(1, f.s)); continue; }
      c.beginPath(); c.arc(f.x, f.y, f.s + (S.mode === 'break' && f.i === S.file ? 2 : 0), 0, TAU); c.fill();
    }
    // Name what matters now: the files of this name from the top down, or the one that breaks.
    const free = placer(), list = S.mode === 'follow' ? chosen.pull.order.filter((i) => passed >= (chosen.pull.dist.get(i) + 1) * LEG).sort((a, b) => chosen.pull.dist.get(a) - chosen.pull.dist.get(b) || files[b].lines - files[a].lines).slice(0, 26)
      : S.mode === 'break' ? [S.file, ...files[S.file].usedBy.filter((i) => depth[i] >= 0).sort((a, b) => files[b].lines - files[a].lines).slice(0, 14)] : [];
    list.forEach((i, at_) => {
      const f = files[i], main = at_ === 0;
      if (depth[i] < 0) return;
      font(main ? 15 : 12, main ? 660 : 520);
      const w = c.measureText(f.name).width;
      // Files stand in rows, so a name goes below its file and never over the next one.
      const x = clamp(f.x, 40 + w / 2, W - 40 - w / 2), y = f.y + f.s + 14;
      if (free(x - w / 2 - 4, y - 10, x + w / 2 + 4, y + 4)) write(f.name, x, y, main ? INK : S.mode === 'break' ? '#ff8f74' : '#c9c6c0', 'center', 5);
    });
  }
  function bars(t, chosen) {
    const w = Math.max(0.8, step * (step > 4 ? 0.74 : 0.9)), wide = step > 13;
    for (const n of names) {
      if (n.h < 0.2) continue;
      const hot = S.mode === 'break' && reach(n) >= 0 ? (n.file === S.file ? 1 : heat(n.file, t)) : 0;
      c.fillStyle = S.mode === 'break' ? blend(LOW, TONE.break, hot) : S.mode === 'grow' ? blend('#8f8c86', TONE.grow, fresh(files[n.file])) : blend('#6f6c67', TONE.follow, n.lit);
      c.fillRect(n.x - w / 2, water - n.h, w, n.h);
      if (wide) { c.save(); c.translate(n.x + 4, water - n.h - 7); c.rotate(-Math.PI / 2); font(12.5, n.lit > 0.5 ? 680 : 500); write(cut(n.name, 116), 0, 0, S.mode === 'break' ? blend(DIM, '#ff8f74', hot) : blend(DIM, INK, n.lit), 'left', 0); c.restore(); }
    }
    c.fillStyle = '#6f6c67'; c.fillRect(0, water, W, 1.5);
    if (S.mode === 'follow' && !wide) {
      const h = water - chosen.h; c.fillStyle = TONE.follow; c.fillRect(chosen.x - 1.5, h, 3, chosen.h);
      font(16, 660); const flip = chosen.x > W - 220; write(chosen.name, chosen.x + (flip ? -7 : 7), h + 12, INK, flip ? 'right' : 'left', 6);
    }
    font(12, 520);
    const free = placer();
    for (const [d, a, b] of [...marks].sort((p, q) => q[2] - q[1] - p[2] + p[1])) {
      const text = d.name === '.' ? D.package : d.name.replace('./', ''), long = c.measureText(text).width, x = clamp((a + b) / 2, 40 + long / 2, W - 40 - long / 2);
      if (free(x - long / 2 - 7, 0, x + long / 2 + 7, 1)) write(text, x, water + 17, MID, 'center', 5);
    }
  }
  function bedrock(t, chosen, passed) {
    for (const g of base) {
      const from = S.mode === 'follow' ? chosen.pull.slabs.get(g.i) : undefined, on = from !== undefined && passed >= (chosen.pull.dist.get(from) + 2) * LEG - 40;
      c.fillStyle = on ? '#cfcbc4' : '#2b2927'; c.fillRect(g.x, foot, g.w, 30);
      font(13, 600); write(cut(g.name, g.w - 12), g.x + 8, foot + 20, on ? BG : MID);
    }
  }

  start(picture);
})();
