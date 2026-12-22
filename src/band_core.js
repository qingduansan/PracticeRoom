/* ===================================================================
 * 即兴伴奏：和弦解析、和弦谱解析、声部配置、风格（鼓 / 贝斯 / 键盘）生成
 * 纯逻辑，可在 Node 中测试。时间单位：拍（beat，四分音符）。
 * 输出事件：{ inst:'keys'|'bass'|'drums', t(拍), dur(拍), midi | drum, vel(0..1) }
 * =================================================================== */
const SRBand = (function () {
  'use strict';

  /* ---------- 随机 ---------- */
  function rng(seed) {
    let a = seed >>> 0;
    return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }

  /* ---------- 音名 ---------- */
  const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const NAMES_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const NAMES_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  const mod = (x, n) => ((x % n) + n) % n;
  function parseRoot(s) {
    // 双升 / 双降（如 B𝄫 写成 Bbb）也认；注意 “Bb” 后面跟 “b” 的情况只在后面不是和弦性质时才算双降
    const m = /^([A-Ga-g])(##|bb|[#♯b♭]?)/.exec(s);
    if (!m) return null;
    let pc = PC[m[1].toUpperCase()];
    for (const ch of m[2]) { if (ch === '#' || ch === '♯') pc++; if (ch === 'b' || ch === '♭') pc--; }
    return { pc: mod(pc, 12), len: m[0].length, flat: m[2] === 'b' || m[2] === '♭', sharp: m[2] === '#' || m[2] === '♯' };
  }

  /* ---------- 和弦性质 ----------
   * tones：相对根音的半音（不含根音），ext：可加的延伸音（用于进阶配置）
   * third/seventh 用于选择 guide tone */
  const QUALITIES = [
    // [正则（匹配根音之后的部分）, 名称, 三度, 五度, 七度, 延伸音(进阶可加), 可替换的 9/13]
    [/^(maj7|M7|Δ7|Δ|ma7|j7)$/, 'maj7', 4, 7, 11, [14, 21]],
    [/^(maj9|M9|Δ9|ma9)$/, 'maj9', 4, 7, 11, [14, 21], [14]],
    [/^(6\/9|69)$/, '6/9', 4, 7, 9, [14], [14]],
    [/^(6|M6|maj6)$/, '6', 4, 7, 9, [14]],
    [/^(m6|-6|min6)$/, 'm6', 3, 7, 9, [14]],
    [/^(m7|-7|min7|mi7)$/, 'm7', 3, 7, 10, [14, 17]],
    [/^(m9|-9|min9)$/, 'm9', 3, 7, 10, [14, 17], [14]],
    [/^(m11|-11)$/, 'm11', 3, 7, 10, [14, 17], [17]],
    [/^(m\(maj7\)|mM7|m\(M7\)|-Δ7|mΔ7|-maj7)$/, 'mMaj7', 3, 7, 11, [14]],
    [/^(m7b5|m7♭5|ø|ø7|-7b5|h7)$/, 'm7b5', 3, 6, 10, [14, 17]],
    [/^(dim7|°7|o7)$/, 'dim7', 3, 6, 9, []],
    [/^(dim|°|o)$/, 'dim', 3, 6, null, []],
    [/^(aug|\+|\+5|#5)$/, 'aug', 4, 8, null, []],
    [/^(7#5|7\+|\+7|aug7|7♯5)$/, '7#5', 4, 8, 10, [14]],
    [/^(7b9|7♭9)$/, '7b9', 4, 7, 10, [13, 21], [13]],
    [/^(7#9|7♯9)$/, '7#9', 4, 7, 10, [15], [15]],
    [/^(7#11|7♯11)$/, '7#11', 4, 7, 10, [14, 18], [18]],
    [/^(7b13|7♭13)$/, '7b13', 4, 7, 10, [14, 20], [20]],
    [/^(7alt|alt)$/, '7alt', 4, null, 10, [13, 15, 20], [13, 20]],
    [/^(9)$/, '9', 4, 7, 10, [14, 21], [14]],
    [/^(13)$/, '13', 4, 7, 10, [14, 21], [21]],
    [/^(7sus4|7sus|sus7)$/, '7sus4', 5, 7, 10, [14]],
    [/^(9sus4|9sus)$/, '9sus4', 5, 7, 10, [14], [14]],
    [/^(sus4|sus)$/, 'sus4', 5, 7, null, [14]],
    [/^(sus2)$/, 'sus2', 2, 7, null, []],
    [/^(add9|add2)$/, 'add9', 4, 7, null, [14], [14]],
    [/^(m|-|min|mi)$/, 'm', 3, 7, null, [14]],
    [/^(7|dom7)$/, '7', 4, 7, 10, [14, 21]],
    [/^(5)$/, '5', null, 7, null, []],
    [/^(M|maj)?$/, '', 4, 7, null, [14]],
  ];
  function parseChord(sym) {
    sym = String(sym).trim().replace(/♯/g, '#').replace(/♭/g, 'b');
    if (!sym) return null;
    if (/^(N\.?C\.?|NC|x)$/i.test(sym)) return { nc: true, name: 'N.C.' };
    const r = parseRoot(sym);
    if (!r) return null;
    let rest = sym.slice(r.len);
    let bass = null;
    const sl = rest.lastIndexOf('/');
    if (sl >= 0 && /^[A-Ga-g](##|bb|[#b])?$/.test(rest.slice(sl + 1))) {
      const br = parseRoot(rest.slice(sl + 1));
      bass = br.pc; rest = rest.slice(0, sl);
    }
    for (const [re, q, third, fifth, sev, ext, req] of QUALITIES) {
      if (re.test(rest)) {
        return { root: r.pc, flat: r.flat, sharp: r.sharp, q, third, fifth, sev, ext: ext || [], req: req || [], bass, name: sym };
      }
    }
    return { error: `无法识别的和弦：${sym}` };
  }
  function chordTones(c) {
    const t = [0];
    if (c.third != null) t.push(c.third);
    if (c.fifth != null) t.push(c.fifth);
    if (c.sev != null) t.push(c.sev);
    return t;
  }

  /* ---------- 和弦谱解析 ----------
   * 语法：小节用 | 分隔；一小节内用空格分隔多个和弦（平均分配拍数）；
   *       “%” 或 “-” 表示沿用上一个和弦；“.” 不变（占位）；
   *       [A] [B] 段落标记；N.C. 无和弦；
   *       一行一个或多个小节都可以；“#” 开头是注释。 */
  function parseChart(text, beatsPerBar) {
    const bars = [], errors = [];
    let section = null, last = null;
    const lines = String(text).split(/\r?\n/);
    lines.forEach((ln, li) => {
      ln = ln.replace(/(^|\s)#.*$/, '').trim(); // 注释：行首或空格后的 #（C# 等和弦里的 # 不算）
      if (!ln) return;
      const parts = ln.split('|').map((x) => x.trim());
      parts.forEach((p, pi) => {
        if (!p) return;
        let m;
        while ((m = /^\[([^\]]+)\]\s*/.exec(p))) { section = m[1]; p = p.slice(m[0].length); }
        if (!p) return;
        const toks = p.split(/\s+/).filter(Boolean);
        const chords = [];
        toks.forEach((tk) => {
          if (tk === '%' || tk === '-' || tk === '/' || tk === '.') { chords.push(last); return; }
          const c = parseChord(tk);
          if (!c || c.error) { errors.push(`第 ${li + 1} 行：${c ? c.error : '无法识别 ' + tk}`); chords.push(last); return; }
          chords.push(c); last = c;
        });
        if (!chords.length) return;
        // 拍数分配：2 个和弦在 4/4 各 2 拍；3 个时 2+1+1；4 个各 1 拍
        const n = chords.length, B = beatsPerBar;
        let lens;
        if (n === 1) lens = [B];
        else if (B % n === 0) lens = Array(n).fill(B / n);
        else if (n === 3 && B === 4) lens = [2, 1, 1];
        else if (n > B) { lens = Array(n).fill(B / n); } // 和弦数多于拍数（如 2/4 里 3 个和弦）：均分
        else { lens = Array(n).fill(Math.floor(B / n)); lens[0] += B - lens.reduce((a, b) => a + b, 0); }
        const segs = []; let t = 0;
        chords.forEach((c, i) => { segs.push({ chord: c, t, dur: lens[i] }); t += lens[i]; });
        bars.push({ segs, section, label: section && (!bars.length || bars[bars.length - 1].section !== section) ? section : null });
      });
    });
    if (bars.length && !bars[0].segs[0].chord) errors.push('第一小节需要一个和弦');
    return { bars, errors };
  }
  function transposeChord(c, semi, preferFlat) {
    if (!c || c.nc) return c;
    const names = preferFlat ? NAMES_FLAT : NAMES_SHARP;
    const r = mod(c.root + semi, 12);
    const suffix = c.name.replace(/^[A-G][#b♯♭]?/, '').replace(/\/[A-G][#b♯♭]?$/, '');
    const n = Object.assign({}, c, { root: r, bass: c.bass == null ? null : mod(c.bass + semi, 12) });
    n.name = names[r] + suffix + (c.bass == null ? '' : '/' + names[n.bass]);
    return n;
  }
  function displayName(c, semi, preferFlat) {
    if (!c) return '';
    if (c.nc) return 'N.C.';
    return transposeChord(c, semi || 0, preferFlat).name.replace(/#/g, '♯').replace(/b(?=\d|\/|$|m|maj|7|5|9|1|\))/g, '♭').replace(/^([A-G])b/, '$1♭');
  }

  /* ---------- 和弦谱式的符号（根音 + 上标性质 + 斜线低音） ----------
   * 返回 { root, acc, qual, sup, bass }：qual 写在根音后（如 m、°、ø、Δ），sup 为上标延伸（如 7、9、♭9） */
  const QDISP = {
    '': ['', ''], m: ['–', ''], maj7: ['Δ', '7'], maj9: ['Δ', '9'], '6/9': ['', '6/9'], 6: ['', '6'], m6: ['–', '6'],
    m7: ['–', '7'], m9: ['–', '9'], m11: ['–', '11'], mMaj7: ['–', 'Δ7'], m7b5: ['ø', '7'], dim7: ['°', '7'], dim: ['°', ''],
    aug: ['+', ''], '7#5': ['', '7♯5'], '7b9': ['', '7♭9'], '7#9': ['', '7♯9'], '7#11': ['', '7♯11'], '7b13': ['', '7♭13'],
    '7alt': ['', '7alt'], 9: ['', '9'], 13: ['', '13'], '7sus4': ['', '7sus'], '9sus4': ['', '9sus'], sus4: ['', 'sus'],
    sus2: ['', 'sus2'], add9: ['', 'add9'], 7: ['', '7'], 5: ['', '5'],
  };
  function chartSymbol(c, semi, preferFlat) {
    if (!c) return null;
    if (c.nc) return { nc: true };
    const t = transposeChord(c, semi || 0, preferFlat);
    const names = preferFlat ? NAMES_FLAT : NAMES_SHARP;
    const n = names[t.root];
    const [qual, sup] = QDISP[t.q] || ['', t.q];
    return { root: n[0], acc: n.slice(1), qual, sup, bass: t.bass == null ? null : names[t.bass] };
  }

  /* ---------- 键盘声部配置（voice leading） ---------- */
  const KEY_LO = 50, KEY_HI = 74; // D3 – D5 左右，中音区
  function voicingCandidates(c, adv) {
    const r = c.root;
    const res = [];
    const add = (rel) => { res.push(rel.map((x) => x + r)); };
    if (c.nc) return [];
    const t3 = c.third, t7 = c.sev, t5 = c.fifth;
    if (adv && t7 != null && t3 != null) {
      // 无根音 A / B 型（3-5-7-9 / 7-9-3-5），把要求的延伸音放进去
      const nine = c.req.includes(13) ? 13 : c.req.includes(15) ? 15 : 14;
      const top = c.req.includes(21) ? 21 : c.req.includes(20) ? 20 : c.req.includes(18) ? 18 : (t5 != null ? t5 : 7);
      const five = c.q === '7alt' ? 20 : (c.req.includes(20) || c.req.includes(21) ? top : (t5 != null ? t5 : 7));
      if (c.q === '7sus4' || c.q === '9sus4') { add([5, 7, 10, 14]); add([10, 14, 17, 19]); add([0, 5, 10, 14]); }
      else if (c.q === 'dim7') { add([0, 3, 6, 9]); add([3, 6, 9, 12]); }
      else if (c.q === 'm7b5') { add([3, 6, 10, 12]); add([10, 12, 15, 18]); add([0, 3, 6, 10]); }
      else {
        // 有要求的变化音（♯11、♭13 等）时，用它代替五音
        const alt5 = c.req.find((x) => x === 18 || x === 20);
        const f5 = alt5 != null ? alt5 : five;
        add([t3, f5, t7, nine]);
        add([t7, nine, t3 + 12, f5 + 12]);
        if (c.q === '7sus4' || c.q === '9sus4') { add([5, 7, 10, 14]); add([10, 14, 17, 19]); } // sus：根上四度、五度、七度、九度
        else if (c.q.startsWith('m')) add([t3, t7, nine, 17]); // 小和弦四度叠置
      }
    } else {
      const tones = chordTones(c);
      // 原位与转位（三和弦或七和弦）
      for (let inv = 0; inv < tones.length; inv++) {
        const v = tones.slice(inv).concat(tones.slice(0, inv).map((x) => x + 12));
        add(v);
      }
      if (adv && c.ext.length && tones.length === 3) add([tones[1], tones[2], c.ext[0], 12]);
    }
    return res;
  }
  function placeVoicing(rel, prevCenter) {
    // 把相对音高移到中音区，选离上一个和弦最近的八度
    let best = null;
    for (let o = 3; o <= 6; o++) {
      const v = rel.map((x) => x + 12 * o);
      if (v[0] < KEY_LO - 2 || v[v.length - 1] > KEY_HI + 2) continue;
      const ctr = v.reduce((a, b) => a + b, 0) / v.length;
      const d = Math.abs(ctr - prevCenter);
      if (!best || d < best.d) best = { v, d };
    }
    if (!best) { const v = rel.map((x) => x + 60); return v; }
    return best.v;
  }
  function chooseVoicing(c, prev, adv) {
    const cands = voicingCandidates(c, adv);
    if (!cands.length) return [];
    const pc = prev && prev.length ? prev.reduce((a, b) => a + b, 0) / prev.length : 62;
    let best = null;
    cands.forEach((rel) => {
      const v = placeVoicing(rel, pc);
      let cost = 0;
      if (prev && prev.length) {
        // 声部移动量（按排序后配对）
        const a = prev.slice().sort((x, y) => x - y), b = v.slice().sort((x, y) => x - y);
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) cost += Math.abs(a[i] - b[i]);
      }
      cost += Math.abs(v.reduce((s, x) => s + x, 0) / v.length - 62) * 0.3; // 别漂太远
      if (!best || cost < best.cost) best = { v, cost };
    });
    return best.v;
  }

  /* ---------- 贝斯 ---------- */
  const BASS_LO = 28, BASS_HI = 50; // E1–D3
  function nearest(pc, ref, lo, hi) {
    let best = null;
    for (let m = lo; m <= hi; m++) if (mod(m, 12) === mod(pc, 12)) { if (best == null || Math.abs(m - ref) < Math.abs(best - ref)) best = m; }
    return best == null ? lo + mod(pc - lo, 12) : best;
  }
  function scaleFor(c) {
    // 近似的和弦音阶（用于 walking bass 经过音）
    const q = c.q;
    if (q === 'm7' || q === 'm9' || q === 'm11' || q === 'm6' || q === 'm') return [0, 2, 3, 5, 7, 9, 10];
    if (q === 'm7b5') return [0, 1, 3, 5, 6, 8, 10];
    if (q === 'dim7' || q === 'dim') return [0, 2, 3, 5, 6, 8, 9, 11];
    if (q === 'maj7' || q === 'maj9' || q === '6' || q === '6/9' || q === '' || q === 'add9') return [0, 2, 4, 7, 9, 11, 5];
    if (q === '7alt' || q === '7b9' || q === '7#9') return [0, 1, 3, 4, 6, 8, 10];
    if (q === 'mMaj7') return [0, 2, 3, 5, 7, 9, 11];
    return [0, 2, 4, 5, 7, 9, 10];
  }

  /* ---------- 风格 ---------- */
  // 鼓件：kick snare xstick hh hhOpen hhPedal ride rideBell crash tomHi tomLo
  const STYLES = [
    { id: 'swing', name: '爵士 Swing', feel: 'swing', meter: 4, bpm: 140, desc: 'walking bass · 无根音配置 comping · ride + 2、4 踩镲' },
    { id: 'bossa', name: 'Bossa Nova', feel: 'straight', meter: 4, bpm: 130, desc: '根-五贝斯 · 切分 comping · cross-stick clave' },
    { id: 'funk', name: '放克 Funk', feel: 'straight16', meter: 4, bpm: 96, desc: '十六分切分贝斯 · 短促和弦 · 十六分踩镲' },
    { id: 'ballad', name: '流行抒情 Ballad', feel: 'straight', meter: 4, bpm: 72, desc: '长音贝斯 · 分解和弦 · 轻鼓' },
    { id: 'shuffle', name: '布鲁斯 Shuffle', feel: 'shuffle', meter: 4, bpm: 110, desc: 'boogie 贝斯 · 三连音 shuffle 鼓 · 钢琴 shuffle' },
    { id: 'rock', name: '摇滚 / 流行', feel: 'straight', meter: 4, bpm: 116, desc: '八分根音 · 强力和弦式键盘 · 8 beat' },
    { id: 'waltz', name: '爵士华尔兹', feel: 'swing', meter: 3, bpm: 150, desc: '3/4 · 两拍型贝斯 · ride' },
    { id: 'latin', name: '拉丁 / Songo', feel: 'straight', meter: 4, bpm: 110, desc: 'tumbao 贝斯 · montuno 键盘 · 牛铃' },
    { id: 'reggae', name: '雷鬼 One Drop', feel: 'straight', meter: 4, bpm: 76, desc: '反拍 skank 键盘 · 第 3 拍底鼓' },
  ];
  const STYLE = {}; STYLES.forEach((s) => { STYLE[s.id] = s; });

  /* 把“直”的拍内位置换成 swing/shuffle 位置 */
  function feelT(t, feel, swing) {
    const b = Math.floor(t + 1e-9), f = t - b;
    if (feel === 'swing' || feel === 'shuffle') {
      const s = feel === 'shuffle' ? 2 / 3 : (swing || 0.64);
      if (Math.abs(f - 0.5) < 1e-6) return b + s;
    }
    return t;
  }

  /* 生成一整轮（chorus）的事件。opts: { style, swing, adv(进阶), seed, simplify, fills, startBar, totalBars, chorusIdx, lastChorus } */
  function arrange(bars, opts) {
    const st = STYLE[opts.style] || STYLE.swing;
    const B = opts.beatsPerBar || st.meter;
    const R = rng(opts.seed || 1);
    const adv = !opts.simplify;
    const ev = [];
    const sw = opts.swing || 0.64;
    const T = (x) => feelT(x, st.feel, sw);
    let prevVoice = null, prevBass = 40;
    // 平铺为和弦片段
    const segs = [];
    bars.forEach((bar, bi) => bar.segs.forEach((s) => segs.push({ chord: s.chord, t: bi * B + s.t, dur: s.dur, bar: bi, inBar: s.t })));
    const total = bars.length * B;
    const nextChordAt = (i) => { for (let k = i + 1; k < segs.length; k++) if (segs[k].chord && !segs[k].chord.nc) return segs[k].chord; return opts.loopFirst || null; };

    const K = (t, dur, notes, vel) => notes.forEach((m) => ev.push({ inst: 'keys', t, dur, midi: m, vel }));
    const Bs = (t, dur, midi, vel) => { if (dur > 0.02) ev.push({ inst: 'bass', t, dur, midi, vel }); };
    // 鼓型按 4 拍写；遇到其他拍数（5/4、6/4 等）时，只保留落在本小节内的鼓点，并按“小节内位置”复用前几拍
    let barO = 0;
    const D = (t, drum, vel) => {
      let rel = t - barO;
      if (rel >= B - 1e-6) return;
      ev.push({ inst: 'drums', t: barO + rel, dur: 0.25, drum, vel });
    };

    /* ---- 鼓 ---- */
    for (let bar = 0; bar < bars.length; bar++) {
      const o = bar * B;
      barO = o;
      const isFillBar = opts.fills !== false && (bar % 8 === 7 || bar === bars.length - 1) && st.id !== 'ballad';
      const firstBar = bar === 0 && opts.chorusIdx === 0;
      const sectionStart = bar === 0 || (bars[bar].label && bar > 0);
      switch (st.id) {
        case 'swing':
        case 'waltz': {
          const ride = st.id === 'waltz' ? [0, 1, 1.5, 2] : [0, 1, 1.5, 2, 3, 3.5];
          ride.forEach((x) => D(o + T(x), 'ride', x % 1 ? 0.45 : (x === 1 || x === 3 ? 0.75 : 0.6)));
          if (st.id === 'swing') { D(o + 1, 'hhPedal', 0.7); D(o + 3, 'hhPedal', 0.7); }
          else D(o + 1, 'hhPedal', 0.6);
          for (let b = 0; b < B; b++) D(o + b, 'kick', 0.18); // feathering
          // comping 军鼓
          if (R() < 0.35) D(o + T(Math.floor(R() * B) + 0.5), 'snare', 0.28 + R() * 0.15);
          if (isFillBar) { D(o + T(B - 1 + 0.5), 'snare', 0.55); D(o + B - 1, 'snare', 0.4); }
          break;
        }
        case 'bossa': {
          for (let x = 0; x < 4; x += 0.5) D(o + x, 'hh', x % 1 ? 0.3 : 0.45);
          [0, 1.5, 2, 3.5].forEach((x) => D(o + x, 'kick', x % 1 ? 0.45 : 0.6));
          const clave = bar % 2 === 0 ? [0, 1.5, 3] : [1, 2.5];
          clave.forEach((x) => D(o + x, 'xstick', 0.6));
          break;
        }
        case 'funk': {
          for (let x = 0; x < 4; x += 0.25) D(o + x, 'hh', [0.55, 0.25, 0.4, 0.25][Math.round(x * 4) % 4]);
          [0, 0.75, 2.5].forEach((x) => D(o + x, 'kick', 0.8));
          if (R() < 0.5) D(o + 3.25, 'kick', 0.5);
          D(o + 1, 'snare', 0.9); D(o + 3, 'snare', 0.9);
          [1.75, 2.25].forEach((x) => { if (R() < 0.5) D(o + x, 'snare', 0.2); });
          if (bar % 4 === 3) D(o + 3.5, 'hhOpen', 0.5);
          if (isFillBar) { [3, 3.25, 3.5, 3.75].forEach((x, i) => D(o + x, i < 2 ? 'tomHi' : 'tomLo', 0.7)); }
          break;
        }
        case 'ballad': {
          for (let x = 0; x < 4; x += 0.5) D(o + x, 'hh', x % 1 ? 0.22 : 0.35);
          D(o, 'kick', 0.6); D(o + 2.5, 'kick', 0.4);
          D(o + 1, 'xstick', 0.5); D(o + 3, 'xstick', 0.5);
          break;
        }
        case 'shuffle': {
          for (let b = 0; b < 4; b++) { D(o + b, 'hh', 0.55); D(o + b + 2 / 3, 'hh', 0.3); }
          D(o, 'kick', 0.75); D(o + 2, 'kick', 0.7); if (R() < 0.4) D(o + 2 + 2 / 3, 'kick', 0.4);
          D(o + 1, 'snare', 0.8); D(o + 3, 'snare', 0.8);
          if (isFillBar) [3, 3 + 1 / 3, 3 + 2 / 3].forEach((x) => D(o + x, 'snare', 0.6));
          break;
        }
        case 'rock': {
          for (let x = 0; x < 4; x += 0.5) D(o + x, 'hh', x % 1 ? 0.35 : 0.55);
          D(o, 'kick', 0.85); D(o + 2, 'kick', 0.8); D(o + 2.5, 'kick', 0.55);
          D(o + 1, 'snare', 0.9); D(o + 3, 'snare', 0.9);
          if (isFillBar) [2, 2.5, 3, 3.5].forEach((x, i) => D(o + x, ['snare', 'snare', 'tomHi', 'tomLo'][i], 0.8));
          break;
        }
        case 'latin': {
          [0, 1, 2, 3].forEach((x) => D(o + x, 'rideBell', x % 2 ? 0.5 : 0.65));
          [0.5, 1.5, 2.5, 3.5].forEach((x) => D(o + x, 'rideBell', 0.35));
          D(o + 1.5, 'kick', 0.6); D(o + 3, 'kick', 0.6);
          (bar % 2 === 0 ? [0, 1.5, 3] : [1, 2.5]).forEach((x) => D(o + x, 'xstick', 0.55));
          D(o + 1, 'tomLo', 0.35); D(o + 3.5, 'tomHi', 0.3);
          break;
        }
        case 'reggae': {
          for (let x = 0; x < 4; x += 0.5) D(o + T(x), 'hh', x % 1 ? 0.25 : 0.4);
          D(o + 2, 'kick', 0.85); D(o + 2, 'xstick', 0.7);
          break;
        }
      }
      if (B > 4) { // 5/4、6/4、7/4：后半段重复前 (B-4) 拍的鼓型
        const extra = ev.filter((e) => e.inst === 'drums' && e.t >= o && e.t < o + (B - 4) && e.drum !== 'crash');
        extra.forEach((e) => ev.push(Object.assign({}, e, { t: e.t + 4 })));
      }
      if (sectionStart && !firstBar && st.id !== 'ballad') D(o, 'crash', 0.6);
      if (firstBar && opts.chorusIdx === 0) D(o, 'crash', 0.5);
    }

    /* ---- 贝斯 & 键盘 ---- */
    segs.forEach((s, i) => {
      const c = s.chord;
      if (!c || c.nc) return;
      const nxt = nextChordAt(i);
      const root = c.bass != null ? c.bass : c.root;
      const t0 = s.t, d = s.dur;
      // 贝斯根音位置：靠近上一个音
      // 放克（八度跳）与 shuffle（boogie 上行到 6、♭7）需要上方空间：根音限制在 E1–D♯2
      const hiLim = st.id === 'funk' || st.id === 'shuffle' ? 39 : BASS_HI;
      const rMidi = nearest(root, Math.min(prevBass, hiLim), BASS_LO, hiLim);
      const fifth = rMidi + (c.fifth != null ? c.fifth : 7);
      const tonesB = chordTones(c).map((x) => rMidi + x);
      let voice = chooseVoicing(c, prevVoice, adv);
      prevVoice = voice;
      switch (st.id) {
        case 'swing':
        case 'waltz': {
          if (st.id === 'waltz') {
            for (let b = 0; b < d; b++) {
              const pos = (s.inBar + b) % 3;
              if (pos === 0) Bs(t0 + b, 1.9, b === 0 ? rMidi : fifth > BASS_HI ? fifth - 12 : fifth, 0.8);
            }
          } else {
            // walking bass：每拍一个音；第一拍根音；最后一拍半音 / 全音趋近下一个根音
            const target = nxt ? nearest(nxt.bass != null ? nxt.bass : nxt.root, rMidi, BASS_LO, BASS_HI) : rMidi;
            let cur = rMidi;
            const sc = scaleFor(c);
            for (let b = 0; b < d; b++) {
              let m;
              if (b === 0) m = rMidi;
              else if (b === d - 1) {
                const opts2 = [target - 1, target + 1, target + (R() < 0.5 ? 2 : -2), target + 7 > BASS_HI ? target - 5 : target + 7];
                m = adv ? opts2[Math.floor(R() * (R() < 0.6 ? 2 : 4))] : opts2[3];
              } else {
                const pool = adv ? tonesB.concat(sc.map((x) => rMidi + x)) : tonesB;
                const cand = pool.flatMap((x) => [x, x - 12, x + 12]).filter((x) => x >= BASS_LO && x <= BASS_HI && x !== cur && Math.abs(x - cur) <= 7);
                m = cand.length ? cand[Math.floor(R() * cand.length)] : fifth;
              }
              m = Math.max(BASS_LO, Math.min(BASS_HI, m));
              Bs(t0 + b, 0.95, m, b === 0 ? 0.85 : 0.72);
              cur = m;
            }
            if (adv && R() < 0.12 && d >= 2) Bs(t0 + T(d - 2 + 0.5), 0.3, Math.max(BASS_LO, Math.min(BASS_HI, cur + (R() < 0.5 ? 1 : -1))), 0.5); // 偶尔的切分装饰
          }
          // comping：Charleston / 反拍推进 / 长音
          const pat = st.id === 'waltz' ? [[0, 1.5], [1, 0.9]] : [[[0, 0.9], [1.5, 0.5]], [[0.5, 0.4], [2, 0.5]], [[1, 0.5], [2.5, 1.2]], [[0, 1.8]], [[1.5, 0.4], [3.5, 0.4]]][Math.floor(R() * 5)];
          const P = st.id === 'waltz' ? [pat] : pat;
          P.forEach(([x, len]) => { if (x < d) K(t0 + T(x), Math.min(len, d - x), voice, 0.5 + R() * 0.15); });
          break;
        }
        case 'bossa': {
          for (let b = 0; b < d; b += 2) {
            Bs(t0 + b, 1.4, rMidi, 0.8);
            if (b + 1.5 < d - 0.1) Bs(t0 + b + 1.5, 0.45, fifth > BASS_HI ? fifth - 12 : fifth, 0.7);
          }
          const pat = [[0, 0.4], [1.5, 0.4], [3, 0.4], [3.5, 0.4]].filter(([x]) => x < d);
          (d >= 4 ? pat : [[0, 0.4], [1.5, 0.4]].filter(([x]) => x < d)).forEach(([x, len]) => K(t0 + x, len, voice, 0.45));
          break;
        }
        case 'funk': {
          const pat = [[0, 0.4, 0], [0.75, 0.2, 12], [1.5, 0.2, 0], [2, 0.2, 0], [2.75, 0.2, 7], [3.5, 0.2, 10]];
          pat.forEach(([x, len, iv]) => { if (x < d) Bs(t0 + x, len, rMidi + (iv === 10 && c.sev == null ? 12 : iv), x === 0 ? 0.9 : 0.75); });
          const kp = [[0.5, 0.15], [1.25, 0.15], [2.5, 0.15], [3.25, 0.15]];
          kp.forEach(([x, len]) => { if (x < d && R() < 0.8) K(t0 + x, len, voice.slice(-3), 0.55); });
          break;
        }
        case 'ballad': {
          Bs(t0, d * 0.95, rMidi, 0.7);
          if (d >= 4 && R() < 0.5) Bs(t0 + 2.5, 1.4, fifth > BASS_HI ? fifth - 12 : fifth, 0.55);
          // 分解和弦（左手根音 + 右手分解）
          const arp = voice.slice().sort((a, b) => a - b);
          K(t0, d * 0.98, [rMidi + 12 < KEY_LO - 6 ? rMidi + 24 : rMidi + 12], 0.35);
          for (let x = 0, k = 0; x < d; x += 0.5, k++) K(t0 + x, 0.9, [arp[[0, 1, 2, 3, 2, 1][k % 6] % arp.length]], 0.32 + (x % 1 ? 0 : 0.06));
          break;
        }
        case 'shuffle': {
          // boogie：1 3 5 6 b7 6 5 3
          const boog = [0, 4, 7, 9, 10, 9, 7, 4].map((x) => (c.third === 3 && x === 4 ? 3 : x));
          for (let b = 0; b < d; b++) {
            Bs(t0 + b, 0.55, rMidi + boog[(2 * ((s.inBar + b) % 4)) % 8], 0.8);
            Bs(t0 + b + 2 / 3, 0.3, rMidi + boog[(2 * ((s.inBar + b) % 4) + 1) % 8], 0.6);
          }
          for (let b = 0; b < d; b++) { K(t0 + b + 2 / 3, 0.3, voice, 0.42); if ((s.inBar + b) % 2 === 1) K(t0 + b, 0.3, voice, 0.38); }
          break;
        }
        case 'rock': {
          for (let x = 0; x < d; x += 0.5) Bs(t0 + x, 0.45, x === d - 0.5 && nxt && adv ? rMidi + 7 > BASS_HI ? rMidi - 5 : rMidi + 7 : rMidi, x % 1 ? 0.65 : 0.8);
          for (let x = 0; x < d; x += 1) K(t0 + x, 0.9, voice, x % 2 ? 0.4 : 0.5);
          break;
        }
        case 'latin': {
          // tumbao：2& 和 4 拍
          for (let b = 0; b < d; b += 4) {
            if (b + 1.5 < d - 0.1) Bs(t0 + b + 1.5, Math.max(0.25, Math.min(1.4, d - b - 1.5)), fifth > BASS_HI ? fifth - 12 : fifth, 0.8);
            if (b + 3 < d - 0.1) Bs(t0 + b + 3, Math.max(0.25, Math.min(1.4, d - b - 3)), nxt && d - b <= 4 ? nearest(nxt.root, rMidi, BASS_LO, BASS_HI) : rMidi, 0.85);
          }
          if (d < 4) Bs(t0, d * 0.9, rMidi, 0.8);
          // montuno：八分切分分解
          const v = voice.slice().sort((a, b) => a - b);
          [[0, 0], [0.5, 2], [1.5, 1], [2, 2], [2.5, 0], [3.5, 2]].forEach(([x, k]) => { if (x < d) K(t0 + x, 0.4, k === 2 ? [v[v.length - 1], v[v.length - 1] - 12 >= KEY_LO ? v[v.length - 1] - 12 : v[0]] : [v[k % v.length]], 0.45); });
          break;
        }
        case 'reggae': {
          [0, 1.5, 2].forEach((x) => { if (x < d) Bs(t0 + x, x === 0 ? 1.2 : 0.4, x === 1.5 ? (fifth > BASS_HI ? fifth - 12 : fifth) : rMidi, 0.85); });
          for (let x = 0.5; x < d; x += 1) K(t0 + T(x), 0.2, voice, 0.5);
          break;
        }
      }
      prevBass = rMidi;
    });

    ev.forEach((e) => { e.vel = Math.max(0.05, Math.min(1, e.vel)); });
    ev.sort((a, b) => a.t - b.t);
    return { events: ev, totalBeats: total };
  }

  /* ---------- 内置和弦进行 ---------- */
  const LIBRARY = [
    { id: 'ii-V-I', name: 'ii–V–I（大调）', style: 'swing', chart: '| Dm7 | G7 | Cmaj7 | Cmaj7 |' },
    { id: 'ii-V-i', name: 'ii–V–i（小调）', style: 'swing', chart: '| Dm7b5 | G7b9 | Cm6 | Cm6 |' },
    { id: 'ii-V-all', name: 'ii–V–I 下行全音（多调）', style: 'swing', chart: '| Dm7 | G7 | Cmaj7 | % |\n| Cm7 | F7 | Bbmaj7 | % |\n| Bbm7 | Eb7 | Abmaj7 | % |\n| Abm7 | Db7 | Gbmaj7 | % |' },
    { id: 'blues', name: '12 小节布鲁斯（爵士）', style: 'swing', chart: '| F7 | Bb7 | F7 | Cm7 F7 |\n| Bb7 | Bdim7 | F7 | D7 |\n| Gm7 | C7 | F7 D7 | Gm7 C7 |' },
    { id: 'blues-basic', name: '12 小节布鲁斯（基础）', style: 'shuffle', chart: '| A7 | D7 | A7 | A7 |\n| D7 | D7 | A7 | A7 |\n| E7 | D7 | A7 | E7 |' },
    { id: 'minor-blues', name: '小调布鲁斯', style: 'swing', chart: '| Cm7 | Fm7 | Cm7 | Cm7 |\n| Fm7 | Fm7 | Cm7 | Cm7 |\n| Ab7 | G7alt | Cm7 | G7alt |' },
    { id: 'rhythm', name: 'Rhythm Changes（A 段）', style: 'swing', chart: '[A] | Bbmaj7 G7 | Cm7 F7 | Dm7 G7 | Cm7 F7 |\n| Fm7 Bb7 | Ebmaj7 Ebm6 | Dm7 G7 | Cm7 F7 |' },
    { id: 'I-vi-ii-V', name: 'I–vi–ii–V（Turnaround）', style: 'swing', chart: '| Cmaj7 Am7 | Dm7 G7 | Em7 A7 | Dm7 G7 |' },
    { id: 'autumn', name: '下行五度循环（大小调交替）', style: 'swing', chart: '[A] | Cm7 | F7 | Bbmaj7 | Ebmaj7 |\n| Am7b5 | D7b9 | Gm6 | Gm6 |' },
    { id: 'bossa', name: 'Bossa 进行', style: 'bossa', chart: '| Fmaj7 | % | G7 | % |\n| Gm7 | Gb7 | Fmaj7 | Gb7 |' },
    { id: 'modal', name: '调式 Dorian 长音（两和弦）', style: 'swing', chart: '[A] | Dm7 | % | % | % |\n| % | % | % | % |\n[B] | Ebm7 | % | % | % |\n| % | % | % | % |' },
    { id: 'pop', name: '流行 I–V–vi–IV', style: 'rock', chart: '| C | G | Am | F |' },
    { id: 'ballad', name: '抒情 I–vi–IV–V', style: 'ballad', chart: '| Cmaj7 | Am7 | Fmaj7 | G7sus4 G7 |' },
    { id: 'funk', name: '放克单和弦 vamp', style: 'funk', chart: '| E9 | % | % | % |\n| A9 | % | E9 | % |' },
    { id: 'latin', name: '拉丁 montuno', style: 'latin', chart: '| Cm | G7 | Cm | G7 |\n| Fm | Cm | G7 | Cm |' },
    { id: 'reggae', name: '雷鬼两和弦', style: 'reggae', chart: '| Am | D | Am | D |' },
    { id: 'waltz', name: '爵士华尔兹 ii–V', style: 'waltz', chart: '| Dm7 | G7 | Cmaj7 | A7 |\n| Dm7 | G7 | Em7 A7 | Dm7 G7 |' },
  ];

  /* ---------- MIDI 导出（type 1，4 轨） ---------- */
  function toMidi(events, bpm, beatsPerBar) {
    const PPQ = 480;
    const vlq = (n) => { const out = [n & 0x7f]; n >>= 7; while (n) { out.unshift((n & 0x7f) | 0x80); n >>= 7; } return out; };
    const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    const DRUM_NOTE = { kick: 36, snare: 38, xstick: 37, hh: 42, hhOpen: 46, hhPedal: 44, ride: 51, rideBell: 53, crash: 49, tomHi: 48, tomLo: 45 };
    function track(list, ch, program, name) {
      const msgs = [];
      const nm = Array.from(new TextEncoder().encode(name));
      msgs.push({ tick: 0, d: [0xff, 0x03, ...vlq(nm.length), ...nm] });
      if (program != null) msgs.push({ tick: 0, d: [0xc0 | ch, program] });
      list.forEach((e) => {
        const on = Math.round(e.t * PPQ), off = Math.round((e.t + Math.max(0.05, e.dur)) * PPQ);
        const note = e.inst === 'drums' ? DRUM_NOTE[e.drum] || 38 : e.midi;
        const vel = Math.max(1, Math.min(127, Math.round(e.vel * 127)));
        msgs.push({ tick: on, d: [0x90 | ch, note, vel] });
        msgs.push({ tick: off, d: [0x80 | ch, note, 0], off: 1 });
      });
      msgs.sort((a, b) => a.tick - b.tick || (b.off || 0) - (a.off || 0));
      const bytes = []; let last = 0;
      msgs.forEach((m) => { bytes.push(...vlq(m.tick - last), ...m.d); last = m.tick; });
      bytes.push(0, 0xff, 0x2f, 0);
      return [0x4d, 0x54, 0x72, 0x6b, ...u32(bytes.length), ...bytes];
    }
    const tempo = Math.round(60000000 / bpm);
    const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 4, (PPQ >> 8) & 255, PPQ & 255];
    const conductor = (() => {
      const b = [0, 0xff, 0x51, 3, (tempo >> 16) & 255, (tempo >> 8) & 255, tempo & 255, 0, 0xff, 0x58, 4, beatsPerBar, 2, 24, 8, 0, 0xff, 0x2f, 0];
      return [0x4d, 0x54, 0x72, 0x6b, ...u32(b.length), ...b];
    })();
    const by = (k) => events.filter((e) => e.inst === k);
    const bytes = head.concat(conductor, track(by('keys'), 0, 4, 'Keys'), track(by('bass'), 1, 32, 'Bass'), track(by('drums'), 9, null, 'Drums'));
    return new Uint8Array(bytes);
  }

  return { chartSymbol, parseChord, parseChart, transposeChord, displayName, chordTones, chooseVoicing, arrange, STYLES, STYLE, LIBRARY, toMidi, NAMES_FLAT, NAMES_SHARP, feelT };
})();
if (typeof module !== 'undefined') module.exports = SRBand;
