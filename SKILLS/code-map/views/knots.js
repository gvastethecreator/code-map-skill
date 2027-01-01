/* An import runs from a file to its dependency. After cutting, the dependency loads first. */
(() => {
  const TAU = Math.PI * 2, HOP = 460, home = new Map();
  const knots = D.knots.map(({ files: list, cuts, links, left }, i) => {
    const group = list.sort((a, b) => a[1] - b[1] || a[0] - b[0]).map(([j, level], n) => {
      const f = files[j];
      home.set(j, i);
      return Object.assign(f, { level, n, dye: HUES[n % HUES.length], linesOut: [], u: 0, degree: 0 });
    });
    const edges = links.map(([a, b]) => {
      files[a].degree++; files[b].degree++;
      return { a: files[a], b: files[b], snip: Infinity };
    });
    let start = 670;
    for (const [j, [a, b, line, way]] of cuts.entries()) {
      const l = edges.find((e) => e.a.i === a && e.b.i === b);
      const duration = j < 3 ? way.length * HOP : 240;
      l.snip = start + duration; l.line = line;
      if (j < 3) way.forEach((f, n) => {
        const link = edges.find((e) => e.a.i === f && e.b.i === way[(n + 1) % way.length]);
        if (link) (link.steps ??= []).push(start + n * HOP);
      });
      l.a.linesOut.push(l);
      start += j < 3 ? duration + 488 : 38;
    }
    const lead = group.reduce((a, b) => b.degree > a.degree ? b : a);
    return { group, i, edges, left, lead, cuts, open: start + (cuts.length > 3 ? 500 : 0), deep: group.at(-1).level,
      tied: Math.min(...edges.map((l) => Math.max(l.a.born, l.b.born))), rise: 0 };
  });
  const rest = files.filter((f) => !home.has(f.i)), many = knots.length > 1;
  // Start with a cycle a single cut can explain.
  let at = knots.findLast((k) => k.group.length === 3 && k.cuts.length === 1)?.i ?? 0;
  let since, timer, cx, cy, rx, ry, low, each, born, labels, active, blade;
  const now = () => knots[at];
  function select(i, replay) {
    if (at !== i || replay || since == null) since = performance.now();
    at = i;
    const k = now(), n = k.cuts.length;
    title(k.lead.name, `<b style="color:${TONE.follow}">${plural(k.group.length, 'file')}</b> in a cycle. ${k.left ? `${k.left} stay tied after ${plural(n, 'cut')}` : `Cut <b style="color:${TONE.break}">${n} of ${plural(k.edges.length, 'import')}</b> to load them in order`}`, k.lead.path);
  }
  function hold(k) { S.mode = 'follow'; S.playing = S.touring = false; select(k.i, true); sync(); }

  function layout() {
    const [top, bottom] = band();
    low = bottom - 29; cx = W / 2;
    cy = (top + bottom - (many ? 95 : 34)) / 2;
    ry = Math.max(50, cy - top - 44); rx = Math.min(W * 0.33, ry * 2.7);
    each = Math.min(82, (W - 80) / knots.length);
    shore(rest, bottom + 12);
    for (const k of knots) {
      k.x = cx + (k.i - (knots.length - 1) / 2) * each;
      k.r = Math.min(each * 0.39, 10 + Math.sqrt(k.group.length) * 2.8);
      const n = k.group.length, most = Math.max(...k.group.map((f) => f.lines), 1), lanes = [];
      for (const f of k.group) (lanes[f.level] ??= []).push(f);
      for (const f of k.group) {
        const a = n === 2 ? Math.PI * (1 - f.n) : -Math.PI / 2 + TAU * (f.n - (n === 3 ? 1 : 0.5)) / n;
        f.dx = Math.cos(a); f.dy = Math.sin(a);
        f.r = clamp(ry * 1.55 / n, 10, n <= 4 ? 32 : 23) * (0.74 + 0.26 * Math.sqrt(f.lines / most));
        const lane = lanes[f.level], offset = lane.indexOf(f) - (lane.length - 1) / 2;
        f.lx = (f.level / (k.deep || 1) - 0.5) * W * (n <= 3 ? 0.6 : 0.82);
        f.ly = offset * Math.min(104, (2 * ry - 22) / Math.max(1, lane.length - 1));
      }
    }
  }
  function position(k, ms, t, dt) {
    const n = k.group.length, focus = k === now();
    ease(k, 'rise', focus ? 1 : 0, dt, 8);
    const s = k.rise;
    for (const f of k.group) {
      const ready = calm.matches || t - born >= 270 * f.n / n;
      if (!ready) moving = true;
      spring(f, 'u', ms >= k.open + f.level * 230 / (k.deep || 1) ? 1 : 0, dt, 106, 14);
      ease(f, 's', alive(f) && ready ? 1 : 0, dt, 11);
      const hit = S.hover;
      ease(f, 'a', hit && (hit.file === f.i || hit.edge?.a === f || hit.edge?.b === f) ? 1 : 0, dt, 15);
      f.x = mix(k.x, cx + mix(f.dx * (n === 2 ? rx * 0.77 : rx), f.lx, f.u), s);
      f.y = mix(low, cy + mix((f.dy + (n === 3 ? 0.10 : 0)) * ry, f.ly, f.u) + 42 * Math.sin(Math.PI * f.u), s);
      f.size = (f.r + f.a * 4) * f.s * s;
    }
  }

  // For two files the return crosses the outward strand. Three lobes share tangents at the file ends.
  function path(k, l) {
    const { a, b } = l, n = k.group.length, u = (a.u + b.u) / 2, s = k.rise;
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, bend = Math.min(92, d * 0.23) * s;
    const long = a.level - b.level > 1;
    const lift = long ? -Math.min(ry * 0.82, d * 0.28) : Math.min(27, d * 0.06);
    const p = [a.x, a.y];
    for (const [f, g] of [[a, b], [b, a]]) {
      let x, y;
      if (n === 2) {
        x = f.x; y = f.y + (f === a ? -1 : 1) * ry * 2.85 * s;
      } else if (n === 3) {
        const dir = -Math.sign(f.dx * g.dy - f.dy * g.dx);
        const outside = l.snip === Infinity && k.edges.some((e) => e.a === b && e.b === a);
        x = f.x + (outside ? (g.dx - f.dx) * 0.31 + (f.dx + g.dx) * 0.32 : -dir * f.dy * 1.17) * rx * s;
        y = f.y + (outside ? (g.dy - f.dy) * 0.31 + (f.dy + g.dy) * 0.82 : dir * f.dx * 1.17) * ry * s;
      } else {
        x = mix(f.x, mix(k.x, cx, s), 0.66) - (b.y - a.y) / d * bend;
        y = mix(f.y, mix(low, cy, s), 0.66) + (b.x - a.x) / d * bend;
      }
      p.push(mix(x, mix(f.x, g.x, 0.4), u), mix(y, f.y + lift, u));
    }
    return p.concat(b.x, b.y);
  }
  function stroke(color, width) { c.strokeStyle = color; c.lineWidth = width; c.stroke(); }
  function disk(x, y, r, ink) { c.fillStyle = ink; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill(); }

  const ply = new Path2D('M-0.76,-0.26 Q-0.68,-0.59 -0.29,-0.49 C0.25,-0.37 0.29,0.12 0.74,0.33 Q0.61,0.59 0.17,0.46 C-0.29,0.35 -0.42,-0.17 -0.76,-0.26Z');
  const fibre = new Path2D('M-0.6,-0.32 C-0.15,-0.28 -0.04,0.29 0.36,0.36 M-0.5,-0.4 C-0.12,-0.37 0.08,0.23 0.49,0.31');
  const dyes = new Map();
  function silk(color) {
    if (!dyes.has(color)) dyes.set(color, ramp(0, -0.51, 0, 0.51, blend('#111111', color, 0.54), color, blend(color, '#ffffff', 0.5), color, blend('#211319', color, 0.43)));
    return dyes.get(color);
  }
  // Space the twists by distance, so tight bends keep the same braid as long spans.
  function cord(p, w, ink, rich, lo = 0, hi = 1) {
    const first = along(p, lo), pts = [first];
    let a = first, len = 0;
    c.beginPath(); c.moveTo(...a);
    if (!rich && !lo && hi === 1) trace(p);
    else for (let i = 1; i <= 42; i++) {
      const b = along(p, mix(lo, hi, i / 42));
      len += Math.hypot(b[0] - a[0], b[1] - a[1]);
      b.push(len); pts.push(b); c.lineTo(b[0], b[1]); a = b;
    }
    stroke('#0d0c0e', w + Math.min(8, w * 0.6));
    stroke(blend('#1a1520', ink, 0.65), w * 0.91);
    if (!rich || w < 3) {
      stroke(ink, w * 0.67);
      if (w > 3) { c.setLineDash([w * 0.34, w * 0.48]); stroke(dither(blend(ink, INK, 0.32), 0.67, 1), w * 0.39); c.setLineDash([]); }
      return;
    }
    const paint = silk(ink), step = w * 0.57;
    for (let z = step / 2, i = 1; z < len; z += step) {
      while (pts[i][2] < z) i++;
      const q = pts[i - 1], b = pts[i], u = (z - (q[2] || 0)) / (b[2] - (q[2] || 0));
      c.save(); c.translate(mix(q[0], b[0], u), mix(q[1], b[1], u));
      c.rotate(Math.atan2(b[1] - q[1], b[0] - q[0])); c.scale(w, w);
      c.fillStyle = paint; c.fill(ply);
      c.strokeStyle = blend(ink, '#2a1c30', 0.32); c.lineWidth = 0.026; c.stroke(fibre); c.restore();
    }
  }
  function strand(l, k, t, ms, br) {
    const { a, b } = l, show = Math.min(a.s, b.s) * k.rise;
    if (show < 0.02) return;
    const p = l.p = path(k, l), cut = l.gone = l.snip < Infinity && ms >= l.snip;
    const hit = S.hover?.edge === l || a.a > 0.2 || b.a > 0.2;
    const pulse = l.steps?.find((z) => ms >= z && ms < z + HOP);
    const bright = hit || pulse != null || l === active;
    const rich = !br && (k.edges.length <= 10 || bright);
    const ink = br && a.i === S.file ? '#7c2f48' : tint(a, t, a.dye);
    const w = l.w = clamp(56 / Math.sqrt(k.edges.length), 4, 30) * show * (1 - 0.28 * a.u) * (1 + 0.2 * a.a);
    c.globalAlpha = show * (bright || k.edges.length <= 10 || br ? 1 : 0.68);
    if (!cut && k === now()) {
      const pad = w/2+8;
      l.x0 = Math.min(p[0],p[2],p[4],p[6])-pad; l.x1 = Math.max(p[0],p[2],p[4],p[6])+pad;
      l.y0 = Math.min(p[1],p[3],p[5],p[7])-pad; l.y1 = Math.max(p[1],p[3],p[5],p[7])+pad;
    }
    if (cut) {
      const u = clamp((ms - l.snip) / 490), gap = 0.48 * out(u);
      c.globalAlpha *= 1 - u;
      if (u < 1) {
        cord(p, w, ink, rich, 0, 0.5 - gap);
        cord(p, w, ink, rich, 0.5 + gap, 1);
      }
    } else {
      cord(p, w, ink, rich);
      if (w > 7 && !br) {
        const [x, y] = along(p, 0.79), [r, s] = along(p, 0.8);
        glyph('right', x, y, Math.max(13, w * 0.82), BG, false, Math.atan2(s - y, r - x));
      }
      if (pulse != null || br && S.from[a.i] === b.i && heat(b.i, t) < 1) {
        const u = br ? heat(b.i, t) : (ms - pulse) / HOP, q = br ? [p[6],p[7],p[4],p[5],p[2],p[3],p[0],p[1]] : p;
        const color = br ? TONE.break : TONE.follow;
        if (u > 0) { run(q, u, color, 3.6); light(...along(q, u), 36, color, 0.9); }
      }
    }
    c.globalAlpha = 1;
  }

  // Blades close across the active strand. The cut ends snap back to their own files.
  function snip(l, ms) {
    const p = l.p, [x, y] = along(p, 0.5), [bx, by] = along(p, 0.51);
    const t = ms - l.snip, arrive = out((t + 600) / 360), fade = clamp(t / 480);
    const angle = Math.atan2(by - y, bx - x), r = angle - Math.PI * Math.round(angle / Math.PI);
    blade = { x, y, l };
    c.globalAlpha = arrive * (1 - fade);
    c.save(); c.translate(x, y); c.rotate(r);
    light(0, 0, 68, TONE.break, 0.33 + 0.67 * (1 - clamp(Math.abs(t) / 120)));
    c.translate(0, -18 - 32 * (1 - arrive) - fade * 28);
    for (const side of [-1, 1]) {
      c.save(); c.rotate(side * (0.64 - inOut((t + 125) / 165) * 0.45 + fade * 0.23));
      c.beginPath(); c.moveTo(0, -22); c.lineTo(0, 27); c.lineTo(side * 4, 46);
      stroke('#141216', 13); stroke(INK, 7);
      disk(0, -29, 14, BG); disk(0, -29, 11, TONE.break); disk(0, -29, 6, BG);
      c.restore();
    }
    disk(0, 0, 6, BG); disk(0, 0, 3, TONE.follow);
    c.restore();
    if (t > 0) for (let n = 0; n < 10; n++) {
      const r = 18 + out(fade) * (35 + n % 3 * 10);
      disk(x + Math.cos(n * 2.4) * r, y + Math.sin(n * 2.4) * r + 40 * fade * fade, 2.5 * (1 - fade), n % 2 ? INK : TONE.break);
    }
    c.globalAlpha = 1;
  }

  function nodes(k, t, ms, br) {
    const free = placer(), flat = k.group.every((f) => f.u > 0.64);
    const busy = k.group.length > 7, size = busy ? 15 : 21;
    for (const f of k.group) {
      const r = f.size, x = f.x, y = f.y, ink = br ? tint(f, t) : tint(f, t, f.dye);
      if (r < 0.5) continue;
      free(x-r-3, y-r-3, x+r+3, y+r+3);
      if (!br && (f === active?.a || f.a)) light(x, y, 3 * r, ink, 0.5);
      disk(x, y, r+4, BG); disk(x, y+2, r, blend('#111111', ink, 0.64));
      c.save(); c.translate(x, y); c.scale(r * 1.93, r * 1.93);
      disk(0, 0, 0.5, br ? ink : silk(ink)); c.restore();
      if (!br && r > 13) {
        c.save(); c.beginPath(); c.arc(x, y, r * 0.95, 0, TAU); c.clip();
        c.globalAlpha = 0.43; shadeDots(x-r, y, r*2, r, '#2c1a33', 0.03, 0.28, 1);
        c.restore();
      }
      if (r > 8) glyph(f.icon, x, y, r * 1.37, BG);
    }
    if (blade) free(blade.x-50, blade.y-65, blade.x+50, blade.y+36);
    const order = [...k.group].sort((a,b) => (b.a - a.a) || b.degree - a.degree);
    for (const f of order) {
      if (f.size < 3) continue;
      const r = f.size + 13, side = f.dx > 0, hot = br ? f.i === S.file : f === k.lead || f.a;
      const marks = f.linesOut.filter((l) => ms > l.snip - 640);
      const sub = marks.length ? 'L' + [...new Set(marks.map((l) => l.line))].sort((a,b) => a-b).join(', ') : '';
      const max = flat ? W * 0.8 / Math.max(2,k.deep) - 12 : W * (k.group.length === 2 ? 0.21 : 0.15);
      font(size, hot ? 690 : 550);
      const name = cut((flat && !k.left ? (f.level+1) + '  ' : '') + f.name, max);
      const w = Math.max(c.measureText(name).width, Math.min(max, sub.length * 7 + 20));
      const base = f.y + size * 0.32, x = clamp(f.x - w / 2, 12, W - w - 12);
      const out = [f.x + (side ? r : -r-w), base], below = [x, base+r+size/2], above = [x, base-r-size/2-(sub ? 21 : 0)];
      const options = flat ? [below,above,out] : Math.abs(f.dx) < 0.25 ? [f.dy < 0 ? above : below,out] : [out,below,above];
      for (const [a,y] of options) {
        if (a < 5 || a+w > W-5 || y < band()[0] || y > low-44 || !free(a-3,y-size,a+w+3,y+(sub ? 26 : 6))) continue;
        c.globalAlpha = f.s * k.rise;
        labels.push({ a, y, w, f });
        write(name, a, y, br && !hot ? blend(DIM,'#ff8fa6',heat(f.i,t)) : hot ? INK : '#d2d2d2', 'left', 5);
        if (sub) {
          font(14,620); glyph('cut',a+8,y+14,17,TONE.break);
          write(cut(sub,max-20), a+20,y+19,'#ff8fa6','left',4);
        }
        c.globalAlpha = 1; break;
      }
    }
  }
  const coils = new Map();
  function coil(n) {
    if (!coils.has(n)) {
      let d = '';
      for (let i = 0; i <= 54; i++) {
        const a = TAU * i / 54, u = n === 2 ? Math.sin(a) : 0.4*Math.sin(a)+0.65*Math.sin((n-1)*a);
        const v = n === 2 ? 0.55*Math.sin(2*a) : 0.4*Math.cos(a)-0.65*Math.cos((n-1)*a);
        d += (i ? 'L' : 'M') + u.toFixed(4) + ' ' + v.toFixed(4);
      }
      coils.set(n, new Path2D(d));
    }
    return coils.get(n);
  }
  function shelf(t, dt, br) {
    if (!many) return;
    for (const k of knots) {
      const on = k === now(), hot = S.hover?.k === k;
      k.pop ??= 0;
      spring(k, 'pop', hot ? 1 : on ? 0.6 : 0, dt);
      const x = k.x, y = low - k.pop * 6, r = k.r * (1 + k.pop * 0.2);
      const lit = br && k.group.some((f) => heat(f.i,t));
      const color = br ? lit ? TONE.break : LOW : on ? TONE[S.mode] : hot ? INK : k.tied > (S.mode === 'grow' ? S.when : Infinity) ? LOW : '#8f8a94';
      if (on || hot) light(x, y, r * 2, color, 0.34);
      c.save(); c.translate(x, y); c.scale(r,r);
      c.strokeStyle = color; c.lineWidth = (on || hot ? 3.4 : 2.1) / r;
      c.stroke(coil(Math.min(7, k.group.length))); c.restore();
    }
  }
  const picture = {
    find: 'Find a file',
    label: `${D.name}: ${plural(knots.length, 'group')} of files that import each other in a circle, and the imports that untie each one. Use the search field or the arrow keys.`,
    items: () => knots.map((k) => ({ text: k.lead.name, icon: 'circle', more: `knot of ${k.group.length}`, key: 'knot ' + k.lead.path.toLowerCase(), go: () => hold(k) })),
    alive: () => false,
    sync() {
      if (S.mode === 'break') {
        const score = (k) => k.group.filter((f) => S.dist[f.i] >= 0).length;
        at = home.get(S.file) ?? knots.reduce((a,b) => score(b) > score(a) ? b : a, now()).i;
      }
    },
    follow(by) { select((at + by + knots.length) % knots.length, by); },
    layout() { if (W) layout(); },
    draw(t, dt) {
      born ??= t;
      const follow = S.mode === 'follow', br = S.mode === 'break';
      if (!follow) since = null;
      if (S.mode === 'grow') {
        let latest = -Infinity;
        for (const k of knots) if (k.tied <= S.when && k.tied > latest) { latest = k.tied; at = k.i; }
      }
      let ms = follow ? calm.matches ? Infinity : t - since : -1;
      clearTimeout(timer);
      if (follow && ms < now().open + 280) moving = true;
      if (many && follow && S.touring && !S.hover && !calm.matches) {
        const wait = now().open + 4410 - ms;
        if (wait <= 0) { picture.follow(1); ms = 0; }
        else timer = setTimeout(() => wake(), wait);
      }
      const k = now(); k.ms = ms;
      labels = []; blade = null;
      active = k.edges.find((l) => ms > l.snip - 600 && ms < l.snip + 470);
      for (const old of knots) if (old !== k && old.rise) {
        position(old, old.ms, t, dt);
        for (const l of old.edges) strand(l, old, t, old.ms, br);
      }
      position(k, ms, t, dt);
      const front = S.hover?.edge || active;
      for (const l of k.edges) if (l !== front) strand(l,k,t,ms,br);
      if (front && k.edges.includes(front)) strand(front,k,t,ms,br);
      if (active?.p) snip(active, ms);
      nodes(k,t,ms,br);
      shelf(t,dt,br);
      for (const f of rest) { f.x = f.tx; f.y = f.ty; ease(f,'s',alive(f) ? 1 : 0,dt); }
      ticks(rest,t);
    },
    pick(x, y) {
      const k = now();
      const m = many && knots.find((q) => Math.hypot(x - q.x, y - low + q.pop * 6) < q.r + 6);
      if (m) return { key: 'k'+m.i, k: m, x, y, text: m.lead.path, icon:'circle', color:TONE.follow, more: `${plural(m.group.length,'file')}, ${plural(m.edges.length,'import')}`, go: () => hold(m) };
      const f = k.group.find((a) => a.size && Math.hypot(x-a.x,y-a.y) < a.size+6) ||
        labels?.find((e) => x >= e.a && x <= e.a+e.w && y > e.y-17 && y < e.y+17)?.f ||
        rest.find((a) => a.s && Math.abs(a.x-x)<4 && Math.abs(a.y-y)<9);
      if (f) {
        const hit = { ...about(f), key: 'f'+f.i, x, y, color: f.dye || hue(f) };
        if (S.mode === 'follow' && f.linesOut?.length) hit.more += ' · Cut at ' + f.linesOut.map((l) => 'L'+l.line).join(', ');
        return hit;
      }
      for (const l of k.edges) if (l.p && l.a.s && l.b.s && !l.gone && x >= l.x0 && x <= l.x1 && y >= l.y0 && y <= l.y1) {
        for (let i=1; i<50; i++) {
          const [a,b] = along(l.p, i/50);
          if (Math.hypot(x-a,y-b) < l.w/2 + 6) return { key:l.a.i+':'+l.b.i, edge:l, x,y, text:l.a.name+' imports '+l.b.name, more:l.line ? 'Cut at line '+l.line : '', icon:l.line ? 'cut' : 'right', color:l.a.dye, file:l.a.i };
        }
      }
      return null;
    },
  };
  start(picture);
})();
