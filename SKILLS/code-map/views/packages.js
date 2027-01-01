/* Packages in build order. Thicker ribbons carry more imports. */
(() => {
  const TAU = Math.PI * 2, GOLDEN = Math.PI * (3 - Math.sqrt(5));
  const packs = D.packages.map(([name, layer], i) => ({ i, name, layer, files: [], needs: [], feeds: [], k: 0, lit: 0, focus: 0, hover: 0, near: 0 }));
  files.forEach((f, i) => { if (D.owner[i] >= 0) packs[D.owner[i]].files.push(f); });
  const links = D.links.map(([a, b, n, hidden]) => ({ a: packs[a], b: packs[b], n, hidden, lit: 0, travel: 0 }));
  for (const l of links) { l.a.needs.push(l); l.b.feeds.push(l); }
  const longest = Math.max(1, ...files.map((f) => f.lines)), widest = Math.max(1, ...links.map((l) => l.n));
  const dot = (f) => 1.6 + Math.sqrt(f.lines / longest) * 15;
  const loose = files.filter((f, i) => D.owner[i] < 0);
  const sparse = packs.length < 12, labelSize = () => Math.max(sparse ? 18 : 14, 12 / fit);
  function role(p) {
    const name = p.name.toLowerCase();
    if (name.endsWith('(root)')) return 'package';
    if (/(^|[-/])(server|api|backend|worker|service)$/.test(name)) return 'server';
    if (/(^|[-/])(cli|tools?|scripts?|xtask|build|devtools|lint)$/.test(name)) return 'tool';
    if (/(^|[-/])(apps?|standalone|desktop|mobile|web)$/.test(name) || p.files.some((f) => /^apps?\//.test(f.path))) return 'app';
    if (/i18n|locales/.test(name)) return 'words';
    if (/audio|dsp|tape/.test(name)) return 'audio';
    if (/record|music/.test(name)) return 'music';
    if (/floppy|storage/.test(name)) return 'disk';
    if (/book|docs?\b/.test(name)) return 'doc';
    if (/game|cartridge/.test(name)) return 'game';
    if (/screen|(^|-)ui($|-)/.test(name)) return 'screen';
    if (/render|materials|shaders/.test(name)) return 'light';
    if (/^objects?-/.test(name)) return 'model';
    if (/types$/.test(name)) return 'type';
    return 'library';
  }

  // Pack files outwards, largest first.
  for (const p of packs) {
    p.files.sort((a, b) => b.lines - a.lines);
    let area = 0;
    p.files.forEach((f, i) => { f.r = dot(f); const r = f.r + 1; f.dx = Math.cos(i * GOLDEN) * Math.sqrt(area) * 1.12; f.dy = Math.sin(i * GOLDEN) * Math.sqrt(area) * 1.12; area += r * r; });
    for (let round = 0; round < 30; round++) for (let i = 0; i < p.files.length; i++) for (let j = i + 1; j < p.files.length; j++) {
      const a = p.files[i], b = p.files[j], dx = b.dx - a.dx, dy = b.dy - a.dy, need = a.r + b.r + 1.4;
      if (dx * dx + dy * dy < need * need) {
        const d = Math.sqrt(dx * dx + dy * dy) || 0.01, push = (need - d) / d / 2; a.dx -= dx * push; a.dy -= dy * push; b.dx += dx * push; b.dy += dy * push;
      }
    }
    p.r = Math.max(9, ...p.files.map((f) => Math.hypot(f.dx, f.dy) + f.r)) + 5;
  }
  const deepest = Math.max(...packs.map((p) => p.layer));
  const order = [...packs].sort((a, b) => a.layer - b.layer || b.feeds.length - a.feeds.length || a.i - b.i);
  const layers = Array.from({ length: deepest + 1 }, () => []);
  order.forEach((p, i) => {
    p.rank = i; p.icon = role(p);
    p.color = HUES[[0, 6, 3, 4, 5, 2, 7, 1, 8, 9][i % HUES.length]];
    layers[p.layer].push(p);
    p.files.forEach((f, j) => { f.delay = j / p.files.length; f.generic = /^(ts|js|rust|code|python)$/.test(f.icon); });
  });
  for (const layer of layers) layer.sort((a, b) => b.r - a.r);
  const cross = D.edges.filter(([a, b]) => D.owner[a] >= 0 && D.owner[b] >= 0 && D.owner[a] !== D.owner[b]);
  const span = (p) => p.r * scale;
  let scale = 1, held = null, step = 0, since = 0, size = '', born;

  function arrange() {
    const key = VW + ':' + VH;
    if (key === size) return;
    size = key;
    const [head, foot] = band(), left = 38, top = Math.max(head, 138 / fit);
    const tall = (VW <= 900 ? H - 140 / fit : foot) - top - 9, wide = W - left * 2;
    const gap = sparse ? 26 : 12, caption = sparse ? 39 : 32;
    font(labelSize(), 640);
    const per = Math.max(1, Math.floor((tall + gap) / (caption + gap + 4)));
    const slots = layers.reduce((n, a) => n + Math.ceil(a.length / per), 0);
    const pitch = (wide + gap) / slots, extra = sparse ? 30 : 24;
    for (const p of packs) p.full = c.measureText(p.name).width + extra;
    // Captions can fit between discs.
    function place(k) {
      const stack = [];
      for (const layer of layers) {
        const cols = [];
        for (const p of layer) {
          const h = p.r * k * 2 + caption;
          p.width = Math.min(p.full, pitch - gap + 150 * k);
          if (h > tall) return false;
          let col = cols.find((o) => o.h + gap + h <= tall);
          if (!col) cols.push(col = { h: -gap, list: [] });
          col.list.push(p); col.h += gap + h;
        }
        for (const col of cols) {
          const space = (tall - col.h) / (col.list.length + 0.35);
          let y = top + space * 0.675;
          for (const p of col.list.sort((a, b) => a.rank - b.rank)) {
            p.ty = y + p.r * k;
            p.ly = p.ty + p.r * k + (sparse ? 25 : 19);
            y += p.r * k * 2 + caption + gap + space;
          }
          stack.push(col.list);
        }
      }
      const dx = (r, dy) => Math.sqrt(Math.max(0, r * r - dy * dy));
      const space = (a, b) => {
        const d = dx((a.r + b.r) * k + gap + 8, a.ty - b.ty);
        const names = Math.abs(a.ly - b.ly) < caption * 0.8 ? (a.width + b.width) / 2 + gap : 0;
        const side = (p, q) => {
          const w = dx(p.r * k + 7, Math.max(0, Math.abs(p.ty - q.ly) - 13));
          return w ? w + q.width / 2 : 0;
        };
        return Math.max(d, a.layer !== b.layer ? Math.min(pitch, 32) : 0, names, side(a, b), side(b, a));
      };
      // Solve from both edges so the short rows share the spare width.
      for (const side of ['west', 'east']) {
        const placed = [];
        for (const col of stack) {
          for (const p of col) {
            const w = Math.max(k * p.r, p.width / 2);
            p[side] = w;
            for (const q of placed) p[side] = Math.max(p[side], q[side] + space(p, q));
            if (p[side] + w > wide) return false;
          }
          placed.push(...col);
        }
        stack.reverse();
      }
      for (const p of packs) p.tx = left + mix(p.west, wide - p.east, deepest ? mix(0.08, 0.92, p.layer / deepest) : 0.5);
      return true;
    }
    let lo = 0, hi = sparse ? Math.min(2.4, tall / 260) : 2;
    for (let i = 0; i < 12; i++) {
      const k = (lo + hi) / 2;
      if (place(k)) lo = k; else hi = k;
    }
    scale = lo; place(lo);
    for (const p of packs) {
      if (p.radius !== span(p)) {
        p.radius = span(p);
        p.dusk = shadowBands(p.radius * 0.96);
      }
      p.text = cut(p.name, p.width - extra + 0.1);
      p.width = c.measureText(p.text).width + extra;
    }
    for (const l of links) l.path = null;
    loose.forEach((f, i) => { f.tx = mix(left, W - left, (i + 0.5) / loose.length); f.ty = top + tall + 17; });
  }

  const names = (list) => (list.length > 3 ? list[0].name + ` and ${list.length - 1} more` : list.map((p) => p.name).join(', ').replace(/, ([^,]*)$/, ' and $1'));
  function heading() {
    const p = held || order[step], needs = p.needs.map((l) => l.b), feeds = p.feeds.map((l) => l.a);
    const words = [plural(p.files.length, 'file')];
    const action = needs.some((q) => q.layer >= p.layer) ? 'uses' : 'built after';
    words.push(needs.length ? `${action} <b style="color:${INK}">${names(needs)}</b>` : 'builds first');
    words.push(feeds.length ? `used by <b style="color:${TONE.follow}">${names(feeds)}</b>` : 'nothing here uses it');
    const loose_ = p.needs.filter((l) => l.hidden).map((l) => l.b);
    if (loose_.length) words.push(`undeclared import${loose_.length === 1 ? '' : 's'} from <b style="color:${TONE.break}">${names(loose_)}</b>`);
    title(p.name, words.join(', '));
  }
  function hold(p) {
    if (p.rank !== step || S.mode !== 'follow') since = performance.now();
    held = p; step = p.rank; S.mode = 'follow'; S.touring = S.playing = false; heading(); sync();
  }

  const picture = {
    find: 'Find a package or a file',
    label: `${D.name}: ${plural(packs.length, 'package')} from the first to build on the left to the last on the right. Use the search field or the arrow keys.`,
    items: () => packs.map((p) => ({ icon: p.icon, text: p.name, more: plural(p.files.length, 'file'), key: p.name.toLowerCase(), go: () => hold(p) })),
    alive: () => !calm.matches && S.mode === 'follow' && (S.touring && !S.hover && packs.length > 1 || performance.now() - since < 1340),
    broken(found) {
      for (const l of links) l.hit = -1;
      for (const [a, b] of cross) if (found.from[a] === b) {
        const l = packs[D.owner[a]].needs.find((link) => link.b.i === D.owner[b]);
        if (l && (l.hit < 0 || found.dist[a] < found.dist[l.hit])) l.hit = a;
      }
      const n = packs.filter((p) => p.files.some((f) => found.dist[f.i] >= 0)).length;
      return n > 1 ? ` in <b style="color:${TONE.break}">${plural(n, 'package')}</b>` : '';
    },
    follow(by) {
      if (by) step = (step + by + order.length) % order.length;
      if (by || born == null) since = performance.now();
      held = S.touring ? null : order[step];
      heading();
    },
    layout() { if (W) arrange(); },
    draw(t, dt) {
      const follow = S.mode === 'follow', breaking = S.mode === 'break';
      born ??= t;
      if (follow && S.touring && !calm.matches && !S.hover && packs.length > 1 && t - since > (step === order.length - 1 ? 3700 : 2420)) picture.follow(1);
      const chosen = order[step], over = S.hover?.pack, age = calm.matches ? Infinity : t - born;
      const elapsed = calm.matches ? Infinity : t - since;
      const arrives = chosen.needs.length ? 540 : 0, reds = [];
      for (const p of packs) {
        p.x ??= p.tx; p.y ??= p.ty;
        ease(p, 'x', p.tx, dt); ease(p, 'y', p.ty, dt);
        const delay = 700 * p.layer / Math.max(1, deepest) + 100 * p.rank / order.length;
        const around = (q) => q && (q === p || p.needs.some((l) => l.b === q) || p.feeds.some((l) => l.a === q));
        const active = follow && chosen === p;
        const lit = held ? (around(chosen) ? 1 : 0.12) : p.rank < step ? 1 : 0.35;
        ease(p, 'lit', follow ? lit : 0.4, dt, 6);
        ease(p, 'near', +!!around(over), dt, 10);
        spring(p, 'hover', +(over === p), dt);
        spring(p, 'focus', +(active && elapsed >= arrives), dt);
        ease(p, 'k', +(age >= delay && (p.files.some(alive) || !p.files.length)), dt, 10);
        p.hot = 0; p.fresh = 0;
        for (const f of p.files) {
          f.x = p.x + f.dx * scale; f.y = p.y + f.dy * scale;
          const shown = alive(f) && age >= delay + f.delay * 230;
          const r = shown ? f.r * scale : 0;
          if (f.s !== r) ease(f, 's', r, dt, 13);
          if (breaking) {
            const d = S.dist[f.i];
            f.red = d < 0 ? LOW : d ? (reds[d] ??= burn(f.i, t)) : INK;
            if (d >= 0) p.hot = Math.max(p.hot, d ? heat(f.i, t) : 1);
          }
          if (S.mode === 'grow') { f.recent = fresh(f); p.fresh = Math.max(p.fresh, f.recent); }
        }
        const base = blend('#353438', p.color, 0.39 + 0.5 * p.lit + p.near * 0.35);
        p.ink = breaking ? blend(LOW, TONE.break, p.hot) : follow ? blend(base, TONE.follow, p.focus) : blend(base, TONE.grow, p.fresh);
      }
      for (const f of loose) { f.x = f.tx; f.y = f.ty; ease(f, 's', alive(f) ? 1.7 : 0, dt); }
      ribbons(t, dt, chosen, over, elapsed);
      const detail = S.hover?.file != null || S.cam.k > 1.5;
      if (follow && held && !detail) threads(held);
      discs();
      if (follow && held && detail) threads(held);
      for (const p of packs) if (p.k > 0.01) dots(p, elapsed - arrives, chosen);
      for (const f of loose) if (f.s > 0.1) circle(f.x, f.y, f.s, tint(f, t, DIM));
      labels();
    },
    pick(x, y) {
      const p = packs.find((q) => q.k > 0.1 && (Math.hypot(x - q.x, y - q.y) < span(q) + 3 ||
        Math.abs(x - q.x) <= q.width / 2 && Math.abs(y - q.labelY) <= 12));
      let best, near = 5 / S.cam.k;
      for (const f of p ? p.files : loose) {
        if (f.s < 0.3 || !alive(f)) continue;
        const d = Math.hypot(x - f.x, y - f.y) - f.s;
        if (d < near) { near = d; best = f; }
      }
      if (best && (!p || S.mode !== 'follow' || held === p)) return { ...about(best), pack: p, color: p?.color || hue(best), key: 'f' + best.i, x: best.x, y: best.y };
      return p ? { key: 'p' + p.i, pack: p, x, y, icon: p.icon, color: p.color, text: p.name, more: plural(p.files.length, 'file'), go: () => hold(p) } : null;
    },
  };

  // From dependency to importer.
  function path(l) {
    const a = l.b, b = l.a, ra = span(a), rb = span(b);
    if (b.x > a.x + 20) {
      const angle = Math.atan2(b.y - a.y, b.x - a.x) * 0.72;
      const u = Math.cos(angle) * 0.93, v = Math.sin(angle) * 0.93;
      const p = curve(a.x + ra * u, a.y + ra * v, b.x - rb * u, b.y - rb * v);
      if (sparse && b.layer - a.layer > 1) {
        // Take the shallowest arc that clears the intervening discs and their names.
        let best = Infinity, arc;
        for (const [u, v = u] of [[0], [48], [-48], [90], [-90], [128], [-128], [164], [-164], [110, 240], [170, -50], [240, -20], [-20, 235]]) {
          p[3] = p[1] + u; p[5] = p[7] + v;
          let score = 0;
          for (let i = 1; i < 26; i++) {
            const [x, y] = along(p, i / 26);
            if (y < 132 / fit || y > H - 104) score += 4;
            for (const q of packs) if (q !== a && q !== b) {
              if (Math.hypot(q.x - x, q.y - y) < span(q) + 9) score += 2;
              if (Math.abs(q.x - x) < q.width / 2 + 8 && Math.abs(q.ly - y) < 18) score++;
            }
          }
          if (score < best) { best = score; arc = p.slice(); }
          if (!score) break;
        }
        return arc;
      }
      return p;
    }
    const side = a.x > W / 2 ? -1 : 1;
    const x = clamp(a.x + side * (Math.max(ra, rb) + 68), 12, W - 12);
    return [a.x + side * ra * 0.85, a.y, x, a.y, x, b.y, b.x + side * rb * 0.85, b.y];
  }

  function ribbons(t, dt, chosen, over, elapsed) {
    const follow = S.mode === 'follow', breaking = S.mode === 'break';
    for (const l of links) {
      const { a, b, n } = l, incoming = a === chosen;
      l.contact = 0;
      const near = over === a || over === b;
      const mine = follow && (incoming || b === chosen);
      const active = mine || follow && near;
      ease(l, 'lit', active ? (near || incoming || held ? 1 : 0.46) : 0, dt, 10);
      if (mine) l.ink = l.hidden ? TONE.break : TONE.follow;
      else if (near) l.ink = b.color;
      if (!l.lit) l.travel = 0;
      if (a.k < 0.02 || b.k < 0.02) continue;
      const width = 1 + Math.sqrt(n / widest) * 12 * Math.min(1, scale);
      const still = a.x === a.tx && a.y === a.ty && b.x === b.tx && b.y === b.ty;
      const line = still ? (l.path ||= path(l)) : path(l), hot = breaking && l.hit >= 0 ? heat(l.hit, t) : 0, alpha = a.k * b.k;
      c.lineWidth = width;
      c.globalAlpha = alpha * (breaking ? 0.04 + hot * 0.55 : 0.08 + 0.06 * Math.min(a.lit, b.lit));
      c.strokeStyle = breaking ? blend(LOW, TONE.break, hot) : b.ink;
      c.beginPath(); trace(line); c.stroke();
      if (!follow || l.lit < 0.01) continue;
      if (active) {
        const delay = incoming ? 0 : chosen.needs.length ? 680 : 320;
        const next = near && !calm.matches ? Math.min(1, l.travel + dt * 4) : clamp((elapsed - delay) / 590);
        l.travel = Math.max(l.travel, next);
      }
      c.globalAlpha = clamp(l.lit * alpha);
      run(line, l.travel, l.ink, Math.max(1.6, width * 0.55));
      const replay = incoming && elapsed < 590 && l.travel === 1;
      const u = replay ? elapsed / 590 : l.travel;
      if (u > 0 && u < 1) {
        const [x, y] = along(line, u);
        light(x, y, 23 + width * 2.6, l.ink, 0.66 * clamp(u * 7));
        if (replay) circle(x, y, 3, INK);
      }
      if (u > 0.94) {
        l.contact = c.globalAlpha * clamp((u - 0.94) / 0.06);
        l.port = line;
      }
    }
    c.globalAlpha = 1;
  }

  function circle(x, y, r, color) {
    c.fillStyle = color; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
  }

  // A common light from above left, with a grazing highlight on the lip.
  const faceRadius = (p) => p.radius * p.k + 2 * clamp(p.hover);
  const disc = new Path2D('M-1 0A1 1 0 1 0 1 0A1 1 0 1 0 -1 0Z');
  const lip = ramp(-0.6, -0.8, -0.42, -0.56, '#fdf0ff59', '#fdf0ff13', '#fdf0ff00');
  const globe = c.createRadialGradient(-0.36, -0.48, 0, -0.36, -0.48, 1.6);
  for (const [t, color] of [[0, '#fdf0ff37'], [0.39, '#f3d4ff0a'], [0.49, '#21131b00'],
    [0.65, '#180d1922'], [0.82, '#100a146b'], [1, '#0c08138c']]) globe.addColorStop(t, color);

  // Flattened semicircles in layout pixels keep the grain independent of disc size.
  function shadowBands(r) {
    const x = 0.8 * r, y = 0.6 * r;
    const band = (a, b) => new Path2D(`M${x} ${-y} A${r} ${r * b} -36.87 0 1 ${-x} ${y} A${r} ${r * a} -36.87 0 0 ${x} ${-y}Z`);
    return [band(0.28, 0.43), band(0.43, 0.62), band(0.62, 0.77)];
  }

  function surface(p, pulse) {
    const r = faceRadius(p);
    c.save(); c.translate(p.x, p.y);
    const strength = S.mode === 'grow' ? 0.46 : 1 - 0.4 * Math.max(p.hover, p.focus);
    if (p.k > 0.96 && r * fit * S.cam.k > 18) {
      c.imageSmoothingEnabled = false;
      c.globalAlpha = 0.30 * strength * clamp((p.k - 0.96) * 25);
      for (let i = 0; i < p.dusk.length; i++) {
        c.fillStyle = dither('#110c16', i === 1 ? 0.31 : 0.13, sparse ? 2 : 1);
        c.fill(p.dusk[i]);
      }
    }
    c.scale(r, r);
    c.globalAlpha = strength;
    c.fillStyle = globe; c.fill(disc);
    c.fillStyle = lip; c.fill(disc);
    c.restore();
    for (const l of p.needs) if (l.contact) {
      const strength = 0.38 * l.contact / Math.max(1, Math.sqrt(p.needs.length) * 0.5);
      light(l.port[6], l.port[7], Math.min(62, 12 + r * 0.48), l.ink, strength);
    }
    if (pulse) light(p.x, p.y, r * (0.5 + pulse * 1.6), TONE.follow, 0.38 * Math.sin(Math.PI * pulse));
  }

  function discs() {
    for (const p of packs) {
      if (p.k < 0.01) continue;
      const r = faceRadius(p), depth = Math.min(5, r * 0.08);
      if (S.mode === 'follow' && p.focus > 0) {
        light(p.x, p.y, 14 + r * 1.65, TONE.follow, 0.46 * p.focus + 0.36 * clamp(p.v_focus / 6));
      }
      circle(p.x, p.y + depth + 2, r, '#090908');
      circle(p.x, p.y + depth, r, blend('#151417', p.ink, 0.25));
      circle(p.x, p.y, r, blend('#151417', p.ink, 0.13));
    }
  }

  // Batch file links by direction.
  function threads(p) {
    const file = S.hover?.file;
    for (const incoming of [true, false]) {
      c.beginPath();
      for (const [a, b] of cross) {
        if (D.owner[incoming ? a : b] !== p.i || file != null && a !== file && b !== file) continue;
        const f = files[b], g = files[a];
        trace(curve(f.x, f.y, g.x, g.y));
      }
      c.lineWidth = file == null ? 0.75 : 1.4;
      c.globalAlpha = file == null ? Math.min(0.2, 4 / Math.sqrt(cross.length || 1)) : 0.9;
      c.strokeStyle = incoming ? INK : TONE.follow; c.stroke();
    }
    c.globalAlpha = 1;
  }

  // Keep file icons above the shadow, including while the build lights the disc.
  const stamps = [];
  function dots(p, build, chosen) {
    const follow = S.mode === 'follow', hit = S.hover?.file;
    const face = blend(p.ink, INK, 0.18 * p.hover), edge = blend(face, '#151417', 0.45);
    const growing = S.mode === 'grow', rest = growing ? blend(p.color, '#4d4b50', 0.62) : face;
    const batch = follow ? face : growing ? rest : LOW;
    const k = fit * S.cam.k;
    const sweep = follow && p === chosen && build > 0 && build < 500;
    c.beginPath();
    for (const f of p.files) {
      let r = f.s;
      if (r < 0.1) continue;
      if (S.cam.k > 1) {
        const x = f.x * k + S.cam.x, y = f.y * k + S.cam.y, pad = (r + 4) * k;
        if (x < -pad || x > VW + pad || y < -pad || y > VH + pad) continue;
      }
      if (sweep) r *= 1 + 0.1 * Math.sin(Math.PI * clamp((build - f.delay * 260) / 240));
      if (r < 6 && r * k < 9 && hit !== f.i && (follow || (growing ? f.recent < 1 / 48 : f.red === LOW))) {
        c.moveTo(f.x + r, f.y); c.arc(f.x, f.y, r, 0, TAU);
      } else {
        f.draw = r;
      }
    }
    c.fillStyle = batch; c.fill();
    for (const f of p.files) {
      if (!f.draw) continue;
      const high = f.i === hit || S.mode === 'break' && f.i === S.file;
      const r = f.draw + (high ? 1.8 : 0);
      const ink = high ? INK : follow ? face : growing ? blend(rest, TONE.grow, f.recent) : f.red;
      f.draw = 0;
      if (r >= 6) circle(f.x, f.y + Math.min(3, r * 0.1), r, follow ? edge : '#151417');
      circle(f.x, f.y, r, ink);
      const size = Math.min(32, r * 1.24);
      if (size * k >= 12 && (sparse || S.cam.k > 1.5 || high || !f.generic)) {
        f.stampSize = size;
        f.stampInk = blend(ink, '#151417', follow || growing ? 0.91 : 0.78);
        stamps.push(f);
      }
    }
    if (follow || growing) surface(p, sweep ? build / 500 : 0);
    for (const f of stamps) glyph(f.icon, f.x, f.y, f.stampSize, f.stampInk);
    stamps.length = 0;
  }

  function labels() {
    const size = labelSize(), icon = sparse ? 25 : 19;
    font(size, 640);
    for (const p of packs) {
      if (p.k < 0.02) continue;
      const color = S.mode === 'follow' ? blend(p.color, TONE.follow, p.focus) : p.ink;
      const w = p.width;
      p.labelY = p.y + span(p) + icon;
      const x = p.x - w / 2, y = p.labelY;
      c.globalAlpha = p.k;
      glyph(p.icon, x + icon / 2, y, icon * (1 + 0.1 * p.hover), color);
      const ink = S.mode === 'break' ? blend(DIM, '#ff93a8', p.hot) : blend(blend('#aeaeae', INK, p.lit * 0.6 + p.hover), color, p.focus);
      write(p.text, x + icon + 5, y + size * 0.34, ink, 'left', 5);
    }
    c.globalAlpha = 1;
  }

  start(picture);
})();
