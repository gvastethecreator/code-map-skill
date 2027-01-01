/* Any project with history: pairs of files that keep changing together although neither imports the other. Each pair is a string, time runs down it, every shared commit is a bead. */
(() => {
  const TAU = Math.PI * 2, PLUCK = 2220;
  const touched = new Map(D.ends.map((i, n) => [i, D.touches[n].map((k) => D.times[k])]));
  const strings = D.strings.map(([a, b, count, share], i) => {
    const other = new Set(touched.get(b)), one = new Set(touched.get(a)), beads = touched.get(a).filter((s) => other.has(s));
    return { i, a, b, count, share, beads, left: touched.get(a).filter((s) => !other.has(s)), right: touched.get(b).filter((s) => !one.has(s)), from: Math.min(touched.get(a)[0], touched.get(b)[0]), x: 0, show: 0, ring: 0, struck: -Infinity, focus: 0, near: 0, kin: 0, power: share * Math.sqrt(count) };
  }).filter((s) => s.beads.length);
  const row = [...strings].sort((a,b) => a.from - b.from || a.i - b.i);
  const rest = files.filter((f) => !touched.has(f.i));
  const firstTouch = D.times[0], span = last - firstTouch || 1;
  // A shared commit occupies the same height on every string. Give busy dates more room.
  const events = [...new Set([firstTouch, last, ...strings.flatMap((s) => s.beads)])].sort((a,b) => a-b);
  function fraction(stamp) {
    let a = 0, b = events.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (events[m] <= stamp) a = m; else b = m; }
    const i = a + clamp((stamp - events[a]) / (events[b] - events[a] || 1));
    return 0.25 * clamp((stamp - firstTouch) / span) + 0.75 * i / (events.length - 1 || 1);
  }
  const pos = new Map(D.times.map((t) => [t, fraction(t)]));
  let top, low, gap, space, at = 0, since, timer, startTime, hovered, rail, marks;
  let height;
  const down = (stamp) => top + height * pos.get(stamp);
  const now = () => strings[at];
  const has = (s, i) => s.a === i || s.b === i;
  const same = (s, q) => has(s,q.a) || has(s,q.b);
  const dark = '#161317', warm = TONE.follow;
  const peak = Math.max(...strings.map((s) => s.power)), base = Math.min(...strings.map((s) => s.power));
  const pearl = new Path2D('M-1 0 Q-1 -1 0 -1 Q1 -1 1 0 Q1 1 0 1 Q-1 1 -1 0Z');
  const alloy = (ink) => ramp(-1,-0.7,1,0.7,blend(dark,ink,0.34),ink,blend(ink,'#ffffff',0.74),ink,blend(dark,ink,0.3));
  const chosen = alloy(warm), recent = alloy(TONE.grow), bolt = alloy('#dcdce0');
  for (const s of strings) {
    // The index ranks pairs by share times the square root of the number of non-bulk edits.
    s.strength = (s.power - base) / (peak - base || 1);
    const v = (s.share - 50) / 50;
    s.color = v < 0.5 ? blend('#8f62c4','#e57fc0',v*2) : blend('#e57fc0','#ffe0ef',v*2-1);
    s.metal = alloy(s.color);
    s.notes = s.beads.map((stamp) => ({ stamp, at: 260 + pos.get(stamp) * PLUCK }));
    s.amp = 0; s.mutes = [s.left.map((t) => pos.get(t)), s.right.map((t) => pos.get(t))];
  }
  const end = (s) => files[s.a].name === files[s.b].name;
  // Two files of one name are told apart by their folder.
  const call = (s, i) => { const parts = files[i].path.split('/'); return end(s) && parts.length > 1 ? parts.slice(-2).join('/') : files[i].name; };

  function choose(s, play) {
    if (play || since == null) since = performance.now();
    at = strings.indexOf(s);
    title(`${call(s,s.a)} and ${call(s,s.b)}`, `<b style="color:${warm}">${plural(s.notes.length,'shared commit')}</b>. Neither imports the other`, `${files[s.a].path} and ${files[s.b].path}`);
  }
  function hold(s) { S.mode = 'follow'; S.playing = S.touring = false; choose(s,true); sync(); }
  function layout() {
    const [y0,y1] = band();
    space = clamp((y1-y0)*0.22, 84, 137);
    top = y0 + space; low = y1 - space;
    rail ??= ramp(0,9,0,32,'#181519','#3f2a4a','#201a24','#110f13');
    shore(rest,y1+12);
    for (const s of row) if (s.depth !== low-top) {
      s.depth = low-top;
      const d = s.mutes.map((list,i) => list.map((v) => 'M'+(i?3:-7)+' '+(s.depth*v).toFixed(2)+'h4v1h-4Z').join('')).join('');
      if (d) s.track = new Path2D(d);
    }
    if (marks) return;
    marks = [];
    for (let i=0; i<=40; i++) {
      let a=firstTouch, b=last;
      for(let j=0;j<40;j++) { const m=(a+b)/2; if(fraction(m)<i/40) a=m; else b=m; }
      const stamp = i===40 ? last : Math.round(b), d = new Date(stamp*1000);
      const text = d.toLocaleDateString('en',{month:'short',day:'numeric'});
      const hour = d.toLocaleTimeString('en',{hour:'2-digit',minute:'2-digit',hour12:false});
      marks.push({text,hour, part:i/40});
    }
  }
  function years() {
    font(14,540);
    const step = [1,2,4,8].find((n) => n*height/40 >= 50) || 8;
    const visible = marks.filter((m,i) => !(i%step) && m.part*height <= low-top+0.1);
    for (const m of visible) {
      const y = Math.round(top+m.part*height);
      c.fillStyle='#201f21'; c.fillRect(104,y,W-144,1);
      c.fillStyle='#56505c'; c.fillRect(90,y,9,1);
      write(m.text,81,y+4,MID,'right');
      if (visible.some((q) => q!==m && q.text===m.text)) write(m.hour,81,y+20,DIM,'right');
    }
    glyph('down',62,top-28,17,MID);
  }
  function dot(x,y,r,ink) { c.fillStyle=ink; c.beginPath(); c.arc(x,y,r,0,TAU); c.fill(); }
  function peg(s, bottom, t, br) {
    const f = files[bottom ? s.b : s.a], y = bottom ? s.end+20 : s.y-20, x=s.x;
    if (!alive(f)) { dot(x,y,4,LOW); dot(x,y,2,BG); return; }
    const lit = !br && (s.focus>0.32 || s.kin>0.32 && has(now(),f.i));
    const r = Math.min(10.6,gap*0.39) + 3*s.focus + s.near;
    const color = br ? tint(f,t) : lit ? warm : s.color;
    if (lit) light(x,y,34,color,s.focus*0.5+s.kin*0.34);
    dot(x,y+1,r+2,'#0a090b');
    dot(x,y+2,r,blend(dark,color,0.45));
    c.save(); c.translate(x,y); c.scale(r,r);
    dot(0,0,1,br ? color : lit ? chosen : fresh(f)>0.3 ? recent : s.metal);
    c.restore();
    c.fillStyle=color;
    const neck=y+(bottom?-1:1)*(r+3);
    c.fillRect(x-3.5,neck,7,1.5); c.fillRect(x-3.5,neck+(bottom?-2.5:2.5),7,1.5);
    const icon = Math.min(r * 1.55, 18);
    if (icon>=11) glyph(f.icon,x,y,icon,BG);
    else dot(x,y,r*0.38,dark);
    const ink = br ? S.file===f.i ? INK : blend(DIM,'#ff93a8',heat(f.i,t)) : s.focus>0.35 || s.near>0.2 ? INK : lit ? warm : '#b5b5b5';
    c.save(); c.translate(x+4.5,y+(bottom?1:-1)*(r+6)); c.rotate(-Math.PI/2);
    font(s.focus>0.3 ? 15 : 13,lit ? 660 : 530);
    const name=call(s,f.i), room=space-31, align=bottom?'right':'left';
    if (s.focus>0.6 && c.measureText(name).width>room) {
      const half=name.length/2;
      const n=[...name.matchAll(/(?<=[a-z])(?=[A-Z])|(?<=[-_/])/g)].map((m)=>m.index)
        .sort((a,b)=>Math.abs(a-half)-Math.abs(b-half))[0] || Math.ceil(half);
      write(cut(name.slice(0,n),room),0,-8,ink,align,3);
      write(cut(name.slice(n),room),0,8,ink,align,3);
    } else write(cut(name,room),0,0,ink,align,3);
    c.restore();
  }
  function string(s,t,ms,limit,br,grow) {
    const on = s === now() && !br && !grow;
    const hit = br ? Math.max(heat(s.a,t), heat(s.b,t)) : 0;
    const x = s.x, y = s.y-20, end = s.end+20;
    const power = br || grow ? 0 : Math.max(s.focus,0.46*s.kin);
    const ring = s.amp, age=t+s.i*41;
    const swing = ring * Math.min(16,gap*0.47) * Math.sin(age/43);
    const harmonic = ring * Math.min(4,gap*0.12) * Math.sin(age/24);
    const wave = (h) => {
      if(ring < 0.007) return 0;
      const p = Math.PI*clamp((h-y)/(end-y));
      return swing*Math.sin(p) + harmonic*Math.sin(2*p);
    };
    const tone = br ? blend('#303032',TONE.break,hit) : grow ? blend('#645f68',s.color,0.45) : blend(s.color,warm,power);
    const metal = br ? tone : power>0.68 ? chosen : s.metal;
    const w = 1.3 + 2.6*s.strength + power*1.2, alpha = s.show;
    const radius = Math.min(gap*0.2,5.9)+power*1.8;
    s.wave = wave;
    if (alpha < 0.01 || s.from>limit) return;
    if (power>0.01) {
      c.globalAlpha = power*0.22;
      shadeDots(x-gap*0.38, y, gap*0.76, end-y, warm,0.46,0.02,1);
    }
    const line = (factor,offset,width,ink) => {
      c.beginPath();c.moveTo(x+offset,y);
      if (ring>0.007) for (let h=y+8;h<end;h+=8) c.lineTo(x+offset+wave(h)*factor,h);
      c.lineTo(x+offset,end); c.lineWidth=width; c.strokeStyle=ink; c.stroke();
    };
    if(ring>0.03) {
      c.globalAlpha=alpha*ring*0.5;
      line(-0.78,0,w,dither(tone,0.52,1));
      line(0.38,0,w, tone);
    }
    c.globalAlpha=alpha*(br ? 1 : 0.58+0.36*power);
    line(1,0,w,tone);
    if (!br) line(1,-w*0.24,0.72,blend(tone,INK,0.52));
    c.globalAlpha=alpha;
    // A notch on either side belongs to just that file.
    c.fillStyle=br ? LOW : blend('#443f48',tone,0.24 + power*0.46);
    if (s.track && !grow && ring<0.007) {
      c.save(); c.translate(x,top); c.fill(s.track); c.restore();
    } else for(let i=0;i<2;i++) for(const frac of s.mutes[i]) {
      const h=top+frac*height;
      if (h>s.end) break;
      c.fillRect(x+wave(h)+(i?3:-7),h,4,1);
    }
    for(const q of s.notes) q.y=down(q.stamp);
    for(let i=0;i<s.notes.length;i++) {
      const q=s.notes[i], h=q.y;
      if (q.stamp>limit) break;
      const X=x+wave(h), lag=on ? ms-q.at : -1;
      const pop = grow ? Math.exp((q.stamp-limit)/(span*0.016)) : lag>=0 && lag<700 ? Math.exp(-lag/185) : 0;
      const r=radius+pop*2, dh=Math.min(h-(s.notes[i-1]?.y ?? y),(s.notes[i+1]?.y ?? end)-h);
      const high=Math.min(r,Math.max(0.64,dh*0.45));
      if (pop>0.2) light(X,h,21,grow ? TONE.grow : warm,pop*0.78);
      c.save(); c.translate(X,h); c.scale(r,high);
      c.fillStyle=grow && pop>0.24 ? recent : pop>0.48 ? bolt : metal; c.fill(pearl); c.restore();
      if (high>3 && !br) dot(X-r*0.33,h-high*0.4,1.05,'#fbf3ff');
    }
    if (on && ms>=260 && ms<260+PLUCK) {
      const h=mix(top,low,(ms-260)/PLUCK);
      if(h>=s.y) {light(x+wave(h),h,35,warm,0.9);dot(x+wave(h),h,3.5,INK);}
    }
    peg(s,false,t,br);peg(s,true,t,br);
    c.globalAlpha=1;
  }

  const picture = {
    find: 'Find a file',
    label: `${D.name}: ${plural(strings.length, 'pair')} of files that change together with no import between them. Use the search field or the arrow keys.`,
    items: () => strings.map((s) => ({ text: `${call(s, s.a)} and ${call(s, s.b)}`, icon: 'pair', more: plural(s.notes.length, 'commit'), key: (files[s.a].path + ' ' + files[s.b].path).toLowerCase(), weight: s.count, go: () => hold(s) })),
    alive: () => false,
    broken(found) { const n = strings.filter((s) => (s.a === S.file && found.dist[s.b] < 0) || (s.b === S.file && found.dist[s.a] < 0)).length; return n ? `, and <b style="color:${INK}">${n} more</b> usually ${n === 1 ? 'changes' : 'change'} with it` : ''; },
    follow(by) { choose(strings[(at+by+strings.length)%strings.length],by); },
    layout() { if(W) layout(); },
    draw(t,dt) {
      startTime ??= t;
      const br=S.mode==='break', grow=S.mode==='grow', follow=S.mode==='follow';
      if (!follow) since=null;
      let ms=follow && !calm.matches ? t-since : Infinity;
      clearTimeout(timer);
      if (S.touring && follow && !calm.matches && !S.hover && strings.length>1) {
        if(ms>5670) {picture.follow(1);ms=0;}
        else timer=setTimeout(()=>wake(),5671-ms);
      }
      const focus = follow ? now() : null, hover = S.hover?.pair;
      if(ms<PLUCK+260) moving=true;
      const limit=grow ? S.when : last, progress=grow ? fraction(limit) : 1;
      height=(low-top)/Math.max(0.08,progress);
      const stop=top+height*progress;
      let count=0,extra=0;
      const note=focus && !calm.matches && focus.notes.findLast((b) => b.at<=ms);
      for(const s of row) {
        const on=s===focus, kin=focus && !on && same(s,focus);
        if (hover && hover!==hovered && same(s,hover)) {
          s.struck=t+(s===hover?0:74);s.ring=s===hover?1:0.44;
        } else if (note && (on || kin) && since+note.at>s.struck) {
          s.struck=since+note.at+(kin?75:0);s.ring=on?1:0.44;
        }
        const age=t-s.struck;
        const ring=follow && !calm.matches && age>=0 ? Math.exp(-age/364)*s.ring : 0;
        ease(s,'amp',ring,dt,27);
        if (follow && !calm.matches && (age<0 || ring>0.007)) moving=true;
        const ready=calm.matches || t-startTime>=s.i/strings.length*390;
        if(!ready) moving=true;
        ease(s,'show',ready && s.from<=limit ? 1:0,dt,11);
        ease(s,'focus',on?1:0,dt,10);
        ease(s,'kin',kin?1:0,dt);
        spring(s,'near',s===hover?1:0,dt);
        extra+=s.focus*50;
        count+=grow?s.show:1;
      }
      hovered=hover;
      gap=Math.min(104,(W-160-extra)/Math.max(count,1));
      let x=104+(W-148-count*gap-extra)/2;
      years();
      c.save(); c.translate(x,stop);
      c.fillStyle=br ? '#191819' : rail;
      c.fillRect(0,9,gap*count+extra,23); c.restore();
      for(const s of row) {
        const pitch=gap*(grow?s.show:1)+s.focus*50;
        s.x=x+pitch/2; x+=pitch; s.end=stop; s.y=down(s.from);
        string(s,t,ms,limit,br,grow);
      }
      for(const f of rest) {f.x=f.tx;f.y=f.ty;ease(f,'s',alive(f)?1:0,dt);}
      ticks(rest,t);
    },
    pick(x,y) {
      let best, d=Infinity;
      for(const s of row) {
        if (s.show<0.3 || s.y>s.end || y<s.y-space || y>s.end+space) continue;
        const dx=Math.abs(x-s.x-(s.wave?.(y)||0));
        if(dx<d && dx<gap/2+10*s.focus) {best=s;d=dx;}
      }
      const s=best;
      if (s) {
        const file=y<s.y-8 ? s.a : y>s.end+8 ? s.b : -1;
        if(file>=0) return alive(files[file]) ? {...about(files[file]),pair:s,key:'f'+s.i+'-'+file,x,y} : null;
        const bead=s.notes.reduce((b,q)=>Math.abs(q.y-y)<Math.abs(b.y-y)?q:b);
        const on=bead.y<=s.end && Math.abs(bead.y-y)<6;
        const more=s.count+' outside bulk edits · '+s.share+'% of the quieter file’s commits';
        return {key:'s'+s.i+(on?':'+bead.stamp:''),pair:s,x,y:on?bead.y:y,icon:on?'commit':'pair',color:s.color,
          text:on?'Both changed '+date(bead.stamp):call(s,s.a)+' and '+call(s,s.b),more:on?plural(s.notes.length,'shared commit'):more,go:()=>hold(s)};
      }
      const f=rest.find((f)=>f.s && Math.abs(f.x-x)<4 && Math.abs(f.y-y)<8);
      return f ? {...about(f),key:'f'+f.i,x,y} : null;
    },
  };
  start(picture);
})();
