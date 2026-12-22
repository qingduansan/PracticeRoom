/* ===================================================================
 * 乐谱渲染（VexFlow 4）：自动换行、缩放、双声部、连线、三连音、力度
 * =================================================================== */
const SRRender = (function () {
  'use strict';
  const VF = Vex.Flow;
  const FMT_OPTS = { softmaxFactor: 5 };
  const TICKS_PER_UNIT = 4096 / 12; // 四分音符 = 4096 ticks = 12 单位

  const REST_KEY = {
    treble: { single: 'b/4', upper: 'e/5', lower: 'e/4' },
    bass: { single: 'd/3', upper: 'g/3', lower: 'g/2' },
  };
  // 五线谱上下线对应的 dia 值（oct*7+step）
  const STAFF_DIA = { treble: { top: 38, bottom: 30 }, bass: { top: 26, bottom: 18 } };

  function vexKey(n) {
    return SRGen.LETTERS[n.step].toLowerCase() + ({ '-2': 'bb', '-1': 'b', '0': '', '1': '#', '2': '##' })[n.alt] + '/' + n.oct;
  }

  /* 创建一个小节内某声部的 VexFlow 对象 */
  function buildVoice(score, voice, m) {
    const clef = score.clef;
    const role = voice.role;
    const events = voice.events.filter((e) => e.m === m);
    const tickables = [], beams = [], tuplets = [], noteMap = [];
    const stemDir = voice.stem;
    const mk = (e, isRest) => {
      let n;
      if (e.kind === 'mrest') {
        n = new VF.StaveNote({ keys: [REST_KEY[clef][role] === 'b/4' ? 'b/4' : REST_KEY[clef][role]], duration: 'wr', clef, align_center: true });
        n.setIntrinsicTicks(e.len * TICKS_PER_UNIT);
      } else if (isRest) {
        n = new VF.StaveNote({ keys: [REST_KEY[clef][role]], duration: e.vex + 'r', dots: e.dots, clef });
      } else {
        const all = [e].concat(e.extra || []).sort((a, b) => a.dia - b.dia);
        const opts = { keys: all.map(vexKey), duration: e.vex, dots: e.dots, clef };
        if (stemDir) opts.stem_direction = stemDir; else opts.auto_stem = true;
        n = new VF.StaveNote(opts);
      }
      if (stemDir && isRest !== undefined) n.setStemDirection && n.setStemDirection(stemDir);
      if (e.dots) VF.Dot.buildAndAttach([n], { all: true });
      e._vf = n;
      noteMap.push({ ev: e, note: n });
      return n;
    };
    // 连杠：按拍组收集可连杠音符
    const beamable = [];
    events.forEach((e) => {
      if (e.kind === 'tuplet') {
        const ch = e.children.map((c) => mk(c, false));
        ch.forEach((n) => tickables.push(n));
        const beamIt = e.vex === '8' || e.vex === '16';
        if (beamIt) beams.push(new VF.Beam(ch, !stemDir));
        const opts = { num_notes: 3, notes_occupied: 2, bracketed: !beamIt, ratioed: false };
        if (stemDir === -1) opts.location = VF.Tuplet.LOCATION_BOTTOM;
        tuplets.push(new VF.Tuplet(ch, opts));
        beamable.push(null);
        return;
      }
      const n = mk(e, e.kind === 'rest' || e.kind === 'mrest');
      tickables.push(n);
      beamable.push(e.kind === 'note' && (e.vex === '8' || e.vex === '16') ? { e, n } : null);
    });
    // 依拍组分组连杠
    const groups = ((score.barMeters && score.barMeters[m]) || score.meter).beamGroups;
    let run = [], runGroup = -1;
    const flush = () => { if (run.length >= 2) beams.push(new VF.Beam(run, !stemDir)); run = []; };
    beamable.forEach((b) => {
      if (!b) { flush(); runGroup = -1; return; }
      const gi = groups.findIndex(([a, z]) => b.e.pos >= a && b.e.pos < z);
      const fits = gi >= 0 && b.e.pos + b.e.len <= groups[gi][1];
      if (!fits) { flush(); runGroup = -1; return; }
      if (gi !== runGroup) { flush(); runGroup = gi; }
      run.push(b.n);
    });
    flush();
    const bm = (score.barMeters && score.barMeters[m]) || score.meter;
    const v = new VF.Voice({ num_beats: bm.num, beat_value: bm.den }).setMode(VF.Voice.Mode.SOFT);
    v.addTickables(tickables);
    return { voice: v, beams, tuplets, noteMap };
  }

  function buildMeasure(score, m) {
    const parts = score.voices.map((v) => buildVoice(score, v, m));
    const voices = parts.map((p) => p.voice);
    VF.Accidental.applyAccidentals(voices, score.key.vex);
    return { parts, voices };
  }


  /* 排版一个小节。VexFlow 的两端对齐偶尔“过冲”（结果比给定宽度更宽），
   * 此时把所有 TickContext 的 x 按比例压回谱表内。 */
  function layoutMeasure(score, m, stave) {
    const res = buildMeasure(score, m);
    const f = new VF.Formatter(FMT_OPTS);
    f.joinVoices(res.voices);
    res.voices.forEach((v) => { v.setStave(stave); v.getTickables().forEach((n) => n.setStave(stave)); });
    f.formatToStave(res.voices, stave, { align_rests: false });
    const tcs = f.getTickContexts().array;
    const rightOf = () => {
      let r = 0;
      res.voices.forEach((v) => v.getTickables().forEach((n) => { r = Math.max(r, n.getAbsoluteX() + 22); }));
      return r;
    };
    let right = rightOf();
    const limit = stave.getNoteEndX() - 2;
    if (right > limit && tcs.length) {
      const x0 = tcs[0].getX();
      const xs = tcs.map((tc) => tc.getX());
      const lastX = xs[xs.length - 1];
      const span = lastX - x0;
      const over = right - limit;
      if (span > 0) {
        const k = Math.max(0.3, (span - over) / span);
        tcs.forEach((tc, i) => tc.setX(x0 + (xs[i] - x0) * k));
      }
      right = rightOf();
    }
    res.right = right;
    return res;
  }

  function noteAtTime(parts, g) {
    let best = null, bd = Infinity;
    parts.forEach((p) => p.noteMap.forEach(({ ev, note }) => { const d = Math.abs(ev.g - g); if (d < bd) { bd = d; best = note; } }));
    return best;
  }

  function measureExtent(score, m) {
    let mx = -Infinity, mn = Infinity, tupUp = false, tupDown = false;
    score.voices.forEach((v) => v.events.forEach((e) => {
      if (e.m !== m) return;
      const list = e.kind === 'tuplet' ? e.children : [e];
      if (e.kind === 'tuplet') { if (v.stem === -1) tupDown = true; else tupUp = true; }
      list.forEach((n) => { if (n.kind === 'note') { [n].concat(n.extra || []).forEach((q) => { mx = Math.max(mx, q.dia); mn = Math.min(mn, q.dia); }); } });
    }));
    return { mx, mn, tupUp, tupDown };
  }

  /* 主渲染函数 */
  function render(container, score, opt) {
    opt = Object.assign({ zoom: 1, ink: '#d0d0d0', perLine: 0, measureNumbers: true, staffGap: 1 }, opt || {});
    container.innerHTML = '';
    const pxW = Math.max(200, container.clientWidth - 2);
    const zoom = opt.zoom;
    let W = pxW / zoom;
    const marginL = 12, marginR = 14;
    let avail = W - marginL - marginR;
    const clef = score.clef;

    // 1. 测量每小节宽度
    const minW = [];
    for (let m = 0; m < score.nMeasures; m++) {
      const { voices } = buildMeasure(score, m);
      const fmt = new VF.Formatter(FMT_OPTS);
      fmt.joinVoices(voices);
      const w = fmt.preCalculateMinTotalWidth(voices);
      const nNotes = voices.reduce((a, v) => a + v.getTickables().length, 0);
      let mw = Math.max(w * 1.35 + 30, nNotes * 14 + 30);
      // 试排：VexFlow 对部分三连音组合估算偏小，实际排版后若溢出则加宽
      for (let k = 0; k < 6; k++) {
        const st = new VF.Stave(0, 0, mw);
        st.addClef(clef).addKeySignature(score.key.vex).addTimeSignature(score.meter.vexTime);
        const pre = st.getNoteStartX() - st.getX();
        st.setWidth(mw + pre);
        const t = layoutMeasure(score, m, st);
        if (t.right <= st.getNoteEndX() + 4) break;
        mw += (t.right - st.getNoteEndX()) + 12;
      }
      minW.push(mw);
    }
    const prefixW = (first) => {
      const st = new VF.Stave(0, 0, 500);
      st.addClef(clef).addKeySignature(score.key.vex);
      if (first) st.addTimeSignature(score.meter.vexTime);
      return st.getNoteStartX() - st.getX() + 6;
    };
    const pre1 = prefixW(true), preN = prefixW(false);
    // 单个小节就比可用宽度还宽时：加宽谱面（出现横向滚动），避免音符挤在一起
    const widest = Math.max(...minW) + pre1;
    if (widest > avail) { avail = widest; W = avail + marginL + marginR; }

    // 2. 换行
    const lines = [];
    let cur = [], curW = 0;
    for (let m = 0; m < score.nMeasures; m++) {
      const pre = lines.length === 0 ? pre1 : preN;
      const w = minW[m] + (cur.length === 0 ? pre : 0);
      const full = opt.perLine > 0 ? cur.length >= opt.perLine : curW + w > avail;
      if (cur.length && full) { lines.push(cur); cur = []; curW = 0; m--; continue; }
      cur.push(m); curW += w;
    }
    if (cur.length) lines.push(cur);

    // 3. 每行纵向范围
    const SP = 10;
    const dynExtra = score.dynamics.length ? 34 : 0;
    const lineInfo = lines.map((ms) => {
      let mx = -Infinity, mn = Infinity, tu = false, td = false;
      ms.forEach((m) => { const e = measureExtent(score, m); mx = Math.max(mx, e.mx); mn = Math.min(mn, e.mn); tu = tu || e.tupUp; td = td || e.tupDown; });
      const sd = STAFF_DIA[clef];
      // 内容所需空间（音符、加线、符干、三连音、和弦名、力度）是固定的；行距倍数只缩放额外的空白
      const stem = 34;
      const contentAbove = Math.max(stem, (mx - sd.top) * SP / 2 + stem) + (tu ? 16 : 0) + (opt.chordSymbols ? 22 : 0);
      const contentBelow = Math.max(stem, (sd.bottom - mn) * SP / 2 + stem) + (td ? 16 : 0) + dynExtra;
      return { contentAbove, contentBelow, above: contentAbove + 14, below: contentBelow + 8 };
    });
    const PAD = 28; // 两行之间的基准空白
    let y = 10;
    const staffYs = lineInfo.map((li, k) => {
      const sy = y + (k === 0 ? li.above : li.contentAbove);
      y = sy + 4 * SP + li.contentBelow + PAD * opt.staffGap;
      return sy;
    });
    const H = y + 10;

    // 4. 绘制
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    const outW = Math.ceil(W * zoom);
    renderer.resize(outW, H * zoom);
    const ctx = renderer.getContext();
    ctx.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    ctx.svg.style.width = outW + 'px';
    ctx.svg.style.height = (H * zoom) + 'px';
    ctx.setFillStyle(opt.ink); ctx.setStrokeStyle(opt.ink);
    ctx.setFont('Arial', 10);

    const noteIndex = []; // {g, voiceIdx, ev, el}
    const allVf = [];
    const lineOfMeasure = {};
    const lineGroups = [];
    lines.forEach((ms, li) => {
      lineGroups[li] = ctx.openGroup('srline', 'srline' + li);
      const pre = li === 0 ? pre1 : preN;
      const natural = ms.reduce((a, m) => a + minW[m], 0) + pre;
      const isLast = li === lines.length - 1;
      const justify = !isLast || natural > avail * 0.6 || opt.perLine > 0;
      const scale = justify ? Math.max(1, (avail - pre) / (natural - pre)) : 1;
      let x = marginL;
      ms.forEach((m, k) => {
        lineOfMeasure[m] = li;
        const w = minW[m] * scale + (k === 0 ? pre : 0);
        const stave = new VF.Stave(x, staffYs[li], w, { space_above_staff_ln: 0, space_below_staff_ln: 0, fill_style: opt.ink });
        if (k === 0) {
          stave.addClef(clef).addKeySignature(score.key.vex);
          if (li === 0) stave.addTimeSignature(((score.barMeters && score.barMeters[m]) || score.meter).vexTime);
        }
        // 拍号变化：在变化的小节开头显示新拍号
        if (score.barMeters && m > 0 && !(k === 0 && li === 0) && score.barMeters[m].vexTime !== score.barMeters[m - 1].vexTime) stave.addTimeSignature(score.barMeters[m].vexTime);
        if (score.barLines && score.barLines[m]) { const b = score.barLines[m]; if (b.repStart) stave.setBegBarType(VF.Barline.type.REPEAT_BEGIN); if (b.repEnd) stave.setEndBarType(VF.Barline.type.REPEAT_END); if (b.ending) stave.setVoltaType(VF.Volta.type.BEGIN_END, b.ending + '.', -10); }
        if (m === score.nMeasures - 1) stave.setEndBarType(score.barLines && score.barLines[m] && score.barLines[m].repEnd ? VF.Barline.type.REPEAT_END : VF.Barline.type.END);
        stave.setDefaultLedgerLineStyle({ strokeStyle: opt.ink, fillStyle: opt.ink, lineWidth: 1.4 });
        stave.setContext(ctx).draw();
        const { parts, voices } = layoutMeasure(score, m, stave);
        voices.forEach((v) => v.draw(ctx, stave));
        parts.forEach((p, vi) => {
          p.beams.forEach((b) => b.setContext(ctx).draw());
          p.tuplets.forEach((t) => t.setContext(ctx).draw());
          p.noteMap.forEach(({ ev, note }) => {
            ev._line = li;
            noteIndex.push({ g: ev.g, len: ev.len, vi, ev, note, line: li });
          });
        });
        // 和弦名：放在本行谱表上方、所有音符之上，x 对齐到和弦开始处的音符
        if (opt.chordSymbols && score.chordSyms) {
          const sd = STAFF_DIA[clef];
          const ext = lineInfo[li];
          const yTop = staffYs[li] - ext.contentAbove + 16;
          let prevName = null;
          const bs = score.barStart ? score.barStart[m] : m * score.meter.L, be = score.barStart ? score.barStart[m + 1] : (m + 1) * score.meter.L;
          if (m > 0) { const pc = score.chordSyms.filter((c) => c.g < bs); prevName = pc.length ? pc[pc.length - 1].name : null; }
          score.chordSyms.forEach((c) => {
            if (c.g < bs || c.g >= be) return;
            const at = noteAtTime(parts, c.g);
            const cx = at ? at.getAbsoluteX() - 2 : stave.getNoteStartX();
            const isRepeat = c.name === prevName && c.g !== bs;
            prevName = c.name;
            if (isRepeat) return;
            ctx.save(); ctx.setFont('Arial', 15, 'bold');
            const tw = ctx.measureText(c.name).width;
            ctx.fillText(c.name, Math.min(cx, W - marginR - tw - 2), yTop); ctx.restore();
          });
        }
        // 小节号
        if (opt.measureNumbers && k === 0 && li > 0) {
          ctx.save(); ctx.setFont('Arial', 11, 'italic'); ctx.fillText(String(m + 1), x + 2, staffYs[li] - 14); ctx.restore();
        }
        // 力度
        const dyn = score.dynamics.find((d) => d.m === m);
        if (dyn) {
          const first = parts[parts.length - 1].noteMap.find((x) => x.ev.kind === 'note') || parts[0].noteMap[0];
          if (first) {
            const dx = first.note.getAbsoluteX() - 2;
            const sd = STAFF_DIA[clef];
            let mn = Infinity;
            score.voices.forEach((v) => v.events.forEach((e) => { if (e.m === m) (e.kind === 'tuplet' ? e.children : [e]).forEach((n) => { if (n.kind === 'note') [n].concat(n.extra || []).forEach((q) => { mn = Math.min(mn, q.dia); }); }); }));
            const lowY = staffYs[li] + 4 * SP + Math.max(0, (sd.bottom - mn) * SP / 2);
            const dy = Math.max(staffYs[li] + 4 * SP + 34, lowY + (score.voices.length > 1 ? 44 : 22));
            drawDynamic(ctx, dyn.dyn, dx, Math.min(dy, staffYs[li] + 4 * SP + lineInfo[li].contentBelow - 4));
          }
        }
        x += w;
      });
      ctx.closeGroup();
    });

    // 连音线
    score.voices.forEach((v) => {
      const seq = [];
      v.events.forEach((e) => { if (e.kind === 'tuplet') seq.push(...e.children); else seq.push(e); });
      for (let i = 0; i + 1 < seq.length; i++) {
        const a = seq[i], b = seq[i + 1];
        if (!a.tieNext || !a._vf || !b._vf) continue;
        const dir = v.stem ? -v.stem : undefined;
        const mkTie = (f, l) => {
          const ka = [a].concat(a.extra || []).sort((x, y) => x.dia - y.dia), kb = [b].concat(b.extra || []).sort((x, y) => x.dia - y.dia);
          const fi = [], li = [];
          ka.forEach((q, i) => { const j = kb.findIndex((r) => r.dia === q.dia); if (j >= 0) { fi.push(i); li.push(j); } });
          if (!fi.length) { fi.push(0); li.push(0); }
          const t = new VF.StaveTie({ first_note: f, last_note: l, first_indices: f ? fi : li, last_indices: l ? li : fi });
          if (dir) t.setDirection(dir);
          const host = lineGroups[(f ? a : b)._line];
          t.setContext(ctx).draw();
          const tg = ctx.svg.lastElementChild;
          if (host && tg && tg !== host) host.appendChild(tg);
        };
        if (a._line === b._line) mkTie(a._vf, b._vf);
        else { mkTie(a._vf, null); mkTie(null, b._vf); }
      }
    });

    // 按实际绘制范围重新排行：相邻两行内容之间的空白 = 基准空白 × 行距倍数（最小 4px，内容绝不重叠）
    const ext = lineGroups.map((g) => { const b = g.getBBox(); return { top: b.y, bot: b.y + b.height }; });
    let shift = 0, prevBot = null;
    const shifts = ext.map((e, k) => {
      if (k === 0) { shift = 10 - e.top; }
      else { const want = prevBot + Math.max(4, PAD * opt.staffGap); shift = want - e.top; }
      prevBot = e.bot + shift;
      return shift;
    });
    lineGroups.forEach((g, k) => { if (Math.abs(shifts[k]) > 0.01) g.setAttribute('transform', `translate(0,${shifts[k].toFixed(2)})`); });
    const H2 = prevBot + 14;
    ctx.svg.setAttribute('viewBox', `0 0 ${W} ${H2}`);
    ctx.svg.style.height = (H2 * zoom) + 'px';
    const finalYs = staffYs.map((y0, k) => y0 + shifts[k]);

    // 收集 SVG 元素便于播放高亮
    noteIndex.forEach((n) => { n.el = n.note.getSVGElement ? n.note.getSVGElement() : null; });
    return { noteIndex, lines, staffYs: finalYs, zoom, W, H: H2 };
  }

  function drawDynamic(ctx, dyn, x, y) {
    const map = { p: 'dynamicPiano', m: 'dynamicMezzo', f: 'dynamicForte' };
    const point = 34;
    let cx = x;
    for (const ch of dyn) {
      const code = map[ch];
      VF.Glyph.renderGlyph(ctx, cx, y, point, code, { category: 'textNote' });
      cx += new VF.Glyph(code, point).getMetrics().width * 0.92;
    }
  }

  /* 设置界面里的小节奏图标 */
  function renderIcon(container, spec, ink) {
    container.innerHTML = '';
    const r = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    const W = 90, H = 80;
    r.resize(W, H);
    const ctx = r.getContext();
    ctx.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    ctx.svg.style.width = '100%'; ctx.svg.style.height = '100%';
    ctx.setFillStyle(ink); ctx.setStrokeStyle(ink);
    const stave = new VF.Stave(-6, 4, W + 12, { fill_style: 'rgba(0,0,0,0)', left_bar: false, right_bar: false });
    stave.setContext(ctx);
    stave.setBegBarType(VF.Barline.type.NONE); stave.setEndBarType(VF.Barline.type.NONE);
    let notes = [], beams = [], tuplets = [];
    if (spec.rest) {
      const n = new VF.StaveNote({ keys: [spec.vex === 'w' ? 'd/5' : 'b/4'], duration: spec.vex + 'r', dots: spec.dots });
      if (spec.dots) VF.Dot.buildAndAttach([n], { all: true });
      notes = [n];
    } else if (spec.tuplet) {
      notes = [0, 1, 2].map(() => new VF.StaveNote({ keys: ['a/4'], duration: spec.vex, stem_direction: 1 }));
      const bm = spec.vex === '8' || spec.vex === '16';
      if (bm) beams.push(new VF.Beam(notes));
      tuplets.push(new VF.Tuplet(notes, { num_notes: 3, notes_occupied: 2, bracketed: !bm, ratioed: false }));
    } else {
      const n = new VF.StaveNote({ keys: ['a/4'], duration: spec.vex, dots: spec.dots, stem_direction: 1 });
      if (spec.dots) VF.Dot.buildAndAttach([n], { all: true });
      notes = [n];
    }
    const v = new VF.Voice({ num_beats: 4, beat_value: 4 }).setMode(VF.Voice.Mode.SOFT).addTickables(notes);
    const fmt = new VF.Formatter().joinVoices([v]);
    const nw = notes.length === 1 ? 10 : 46;
    fmt.format([v], nw);
    // 居中
    const startX = notes.length === 1 ? W / 2 - 8 - (spec.dots ? 3 : 0) : W / 2 - 30;
    stave.options.left_bar = false;
    stave.setNoteStartX(startX);
    v.draw(ctx, stave);
    beams.forEach((b) => b.setContext(ctx).draw());
    tuplets.forEach((t) => t.setContext(ctx).draw());
  }

  /* 音域预览：两个全音符 */
  function renderRange(container, clef, loNote, hiNote, ink) {
    container.innerHTML = '';
    const r = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    const W = 170, H = 150;
    r.resize(W, H);
    const ctx = r.getContext();
    ctx.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    ctx.svg.style.width = '100%'; ctx.svg.style.height = '100%';
    ctx.setFillStyle(ink); ctx.setStrokeStyle(ink);
    const stave = new VF.Stave(4, 35, W - 10, { fill_style: ink });
    stave.addClef(clef);
    stave.setDefaultLedgerLineStyle({ strokeStyle: ink, fillStyle: ink, lineWidth: 1.4 });
    stave.setContext(ctx).draw();
    const mk = (n) => {
      const sn = new VF.StaveNote({ keys: [vexKey(n)], duration: 'w', clef });
      if (n.alt) sn.addModifier(new VF.Accidental(({ '-2': 'bb', '-1': 'b', '1': '#', '2': '##' })[n.alt]), 0);
      return sn;
    };
    const notes = [mk(loNote), mk(hiNote)];
    const v = new VF.Voice({ num_beats: 2, beat_value: 1 }).setMode(VF.Voice.Mode.SOFT).addTickables(notes);
    new VF.Formatter().joinVoices([v]).formatToStave([v], stave);
    v.draw(ctx, stave);
  }

  return { render, renderIcon, renderRange, vexKey, _layoutMeasure: layoutMeasure };
})();
