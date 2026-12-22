/* ===================================================================
 * Practice Room · 视奏模块 —— 乐谱生成核心（与界面无关，可在 Node 中测试）
 * 时值单位：四分音符 = 12 单位（可整除十六分音符与各类三连音）
 * =================================================================== */
const SRGen = (function () {
  'use strict';

  /* ---------- 随机数 ---------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  let rand = Math.random;
  const rint = (n) => Math.floor(rand() * n);
  const pick = (arr) => arr[rint(arr.length)];
  function wpick(items, wf) {
    let tot = 0;
    const ws = items.map((it) => { const w = Math.max(0, wf(it) || 0); tot += w; return w; });
    if (tot <= 0) return null;
    let r = rand() * tot;
    for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r < 0) return items[i]; }
    return items[items.length - 1];
  }

  /* ---------- 节奏与休止符定义 ---------- */
  const RHYTHMS = [
    { id: 'w', name: '全音符', len: 48, vex: 'w', dots: 0 },
    { id: 'h', name: '二分音符', len: 24, vex: 'h', dots: 0 },
    { id: 'hd', name: '附点二分音符', len: 36, vex: 'h', dots: 1 },
    { id: 'q', name: '四分音符', len: 12, vex: 'q', dots: 0 },
    { id: 'qd', name: '附点四分音符', len: 18, vex: 'q', dots: 1 },
    { id: '8', name: '八分音符', len: 6, vex: '8', dots: 0 },
    { id: '8d', name: '附点八分音符', len: 9, vex: '8', dots: 1 },
    { id: '16', name: '十六分音符', len: 3, vex: '16', dots: 0 },
    { id: 't2', name: '二分音符三连音', len: 48, tuplet: true, vex: 'h' },
    { id: 't4', name: '四分音符三连音', len: 24, tuplet: true, vex: 'q' },
    { id: 't8', name: '八分音符三连音', len: 12, tuplet: true, vex: '8' },
    { id: 't16', name: '十六分音符三连音', len: 6, tuplet: true, vex: '16' },
  ];
  const RESTS = [
    { id: 'w', name: '全休止符（含整小节休止）', len: 48, vex: 'w', dots: 0 },
    { id: 'h', name: '二分休止符', len: 24, vex: 'h', dots: 0 },
    { id: 'q', name: '四分休止符', len: 12, vex: 'q', dots: 0 },
    { id: 'qd', name: '附点四分休止符', len: 18, vex: 'q', dots: 1 },
    { id: '8', name: '八分休止符', len: 6, vex: '8', dots: 0 },
    { id: '8d', name: '附点八分休止符', len: 9, vex: '8', dots: 1 },
    { id: '16', name: '十六分休止符', len: 3, vex: '16', dots: 0 },
  ];
  const NOTE_BY_LEN = {};
  RHYTHMS.forEach((r) => { if (!r.tuplet) NOTE_BY_LEN[r.len] = r; });

  /* ---------- 乐器 ---------- */
  const INSTRUMENTS = {
    guitar: { name: '吉他（单声部）', clef: 'treble', limLo: 'E3', limHi: 'D7', defLo: 'C4', defHi: 'G5', voices: 1, sound: 'guitar' },
    guitar2: { name: '吉他（双声部）', clef: 'treble', limLo: 'E3', limHi: 'D7', defLo: 'E3', defHi: 'E5', voices: 2, sound: 'guitar' },
    bass4: { name: '四弦贝斯（最低 E 弦）', clef: 'bass', limLo: 'E2', limHi: 'G4', defLo: 'E2', defHi: 'C4', voices: 1, sound: 'bass' },
    bass5: { name: '五弦贝斯（最低 B 弦）', clef: 'bass', limLo: 'B1', limHi: 'G4', defLo: 'B1', defHi: 'C4', voices: 1, sound: 'bass' },
  };

  /* ---------- 音高工具 ---------- */
  const LETTERS = 'CDEFGAB';
  const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
  function parseNote(s) {
    const m = /^([A-Ga-g])(##|#|bb|b|)(-?\d)$/.exec(String(s).trim());
    if (!m) return null;
    const step = LETTERS.indexOf(m[1].toUpperCase());
    const alt = { '': 0, '#': 1, '##': 2, b: -1, bb: -2 }[m[2]];
    return { step, alt, oct: +m[3] };
  }
  const ACC_TXT = { '-2': 'bb', '-1': 'b', '0': '', '1': '#', '2': '##' };
  const ACC_UNI = { '-2': '𝄫', '-1': '♭', '0': '', '1': '♯', '2': '𝄪' };
  function fmtNote(n) { return LETTERS[n.step] + ACC_TXT[n.alt] + n.oct; }
  function fmtNoteUni(n) { return LETTERS[n.step] + ACC_UNI[n.alt] + n.oct; }
  const midiOf = (n) => 12 * (n.oct + 1) + STEP_SEMI[n.step] + n.alt;
  const diaOf = (n) => n.oct * 7 + n.step;

  /* ---------- 调号 ---------- */
  const MAJOR_KEYS = [
    ['C', 0], ['G', 1], ['D', 2], ['A', 3], ['E', 4], ['B', 5], ['F#', 6], ['C#', 7],
    ['F', -1], ['Bb', -2], ['Eb', -3], ['Ab', -4], ['Db', -5], ['Gb', -6], ['Cb', -7],
  ];
  const MINOR_KEYS = [
    ['A', 0], ['E', 1], ['B', 2], ['F#', 3], ['C#', 4], ['G#', 5], ['D#', 6], ['A#', 7],
    ['D', -1], ['G', -2], ['C', -3], ['F', -4], ['Bb', -5], ['Eb', -6], ['Ab', -7],
  ];
  const KEYS = {};
  function uniName(t) { return t.replace('#', '♯').replace('b', '♭'); }
  MAJOR_KEYS.forEach(([t, f]) => { KEYS[t] = { id: t, vex: t, tonic: t, mode: 'major', fifths: f, name: uniName(t) + ' 大调' }; });
  MINOR_KEYS.forEach(([t, f]) => { const id = t + 'm'; KEYS[id] = { id, vex: id, tonic: t, mode: 'minor', fifths: f, name: uniName(t) + ' 小调' }; });
  const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];
  const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
  function keyInfo(id) {
    const k = KEYS[id];
    const altMap = [0, 0, 0, 0, 0, 0, 0];
    if (k.fifths > 0) for (let i = 0; i < k.fifths; i++) altMap[SHARP_ORDER[i]] = 1;
    if (k.fifths < 0) for (let i = 0; i < -k.fifths; i++) altMap[FLAT_ORDER[i]] = -1;
    const tonicStep = LETTERS.indexOf(k.tonic[0]);
    const scaleAlt = altMap.slice();
    if (k.mode === 'minor') scaleAlt[(tonicStep + 6) % 7] += 1; // 和声小调：升高七级
    return Object.assign({}, k, { altMap, scaleAlt, tonicStep });
  }

  /* ---------- 拍号 ---------- */
  const TIME_SIGS = ['2/4', '3/4', '4/4', '5/4', '6/4', 'C|', '3/2', '4/2', '3/8', '5/8', '6/8', '7/8', '9/8', '12/8'];
  function makeMeter(id) {
    let num, den;
    if (id === 'C|') { num = 2; den = 2; } else { [num, den] = id.split('/').map(Number); }
    const unit = 48 / den;
    const L = num * unit;
    let groups, compound = false;
    if (den === 8) {
      if (num % 3 === 0) { groups = Array(num / 3).fill(18); compound = true; }
      else if (num === 5) groups = rand() < 0.5 ? [12, 18] : [18, 12];
      else if (num === 7) groups = pick([[12, 12, 18], [18, 12, 12], [12, 18, 12]]);
      else groups = Array(num / 2).fill(12);
    } else {
      groups = Array(num).fill(unit);
    }
    const starts = []; let acc = 0;
    groups.forEach((g) => { starts.push(acc); acc += g; });
    // 连杠分组：二分音符为拍时按四分音符分组
    const beamGroups = [];
    groups.forEach((g, i) => {
      if (g === 24) { beamGroups.push([starts[i], starts[i] + 12]); beamGroups.push([starts[i] + 12, starts[i] + 24]); }
      else beamGroups.push([starts[i], starts[i] + g]);
    });
    return {
      id, num, den, L, groups, starts, startSet: new Set(starts), compound, beamGroups,
      vexTime: id === 'C|' ? 'C|' : `${num}/${den}`,
      name: id === 'C|' ? '2/2（切分拍 ¢）' : id,
    };
  }

  /* ---------- 节奏位置合法性 / 复杂度（0 最简单 ~ 3 最复杂，-1 不合法） ---------- */
  function gridOf(len, gl) {
    if (len <= 3) return 3;
    if (len === 6) return 6;
    if (len === 9 || len === 12) return gl === 18 ? 6 : 12;
    if (len === 18) return 24;
    return len;
  }
  function placement(meter, pos, t) {
    const { starts, groups } = meter;
    let gi = 0;
    while (gi + 1 < starts.length && starts[gi + 1] <= pos) gi++;
    const gs = starts[gi], gl = groups[gi], ge = gs + gl;
    const r = pos - gs, len = t.len, end = pos + len;
    const onB = (x) => x === meter.L || meter.startSet.has(x);
    if (t.tuplet) {
      if (meter.den === 8 && t.id !== 't16') return -1;
      if (t.id === 't16') return (r % 6 === 0 && end <= ge) ? 0 : -1;
      if (t.id === 't8') return (end <= ge && r % 12 === 0) ? 0 : -1;
      if (r !== 0 || !onB(end)) return -1;
      return pos % len === 0 ? 0 : 1;
    }
    if (end <= ge) {
      if (len === gl) return 0;
      return r % gridOf(len, gl) === 0 ? 0 : 2;
    }
    if (r === 0) {
      if (onB(end)) {
        if (meter.den !== 8 && groups.length % 2 === 0 && len === 2 * gl && (pos / gl) % 2 === 1) return 1;
        return 0;
      }
      return meter.den === 8 ? 2 : 1;
    }
    return (r % (gl === 18 ? 6 : gl / 2) === 0) ? 2 : 3;
  }
  const DIFF_PW = { easy: [1, 0.7, 0, 0], medium: [1, 0.9, 0.35, 0], hard: [1, 1, 0.8, 0.35] };

  /* 在 [start,end) 区间内随机填充节奏（动态规划保证能填满） */
  function fillSpan(meter, tokens, start, end, pw, diff) {
    const legal = (pos, t) => {
      if (pos + t.len > end) return 0;
      if (t.mrest) return 0;
      const p = placement(meter, pos, t);
      if (p < 0) return 0;
      if (t.rest && p >= 2 && diff !== 'hard') return 0;
      return pw[p];
    };
    const can = new Array(end + 1).fill(false);
    can[end] = true;
    for (let pos = end - 3; pos >= start; pos -= 3) {
      can[pos] = tokens.some((t) => pos + t.len <= end && can[pos + t.len] && legal(pos, t) > 0);
    }
    if (!can[start]) return null;
    const out = [];
    let pos = start, prevRest = false;
    while (pos < end) {
      const opts = tokens.filter((t) => pos + t.len <= end && can[pos + t.len] && legal(pos, t) > 0);
      const t = wpick(opts, (t) => t.w * legal(pos, t) * (t.rest && prevRest ? 0.12 : 1));
      out.push({ tok: t, pos });
      prevRest = !!t.rest;
      pos += t.len;
    }
    return out;
  }

  function buildTokens(s, role) {
    const toks = [];
    let noteW = 0, restW = 0;
    RHYTHMS.forEach((r) => {
      let w = +s.rhythms[r.id] || 0;
      if (w <= 0) return;
      if (role === 'lower') w *= r.tuplet ? 0.35 : Math.pow(r.len / 12, 1.3);
      toks.push(Object.assign({ w }, r));
      noteW += w;
    });
    const rests = [];
    RESTS.forEach((r) => {
      const w = +s.rests[r.id] || 0;
      if (w <= 0) return;
      rests.push(Object.assign({ w, rest: true }, r));
      restW += w;
    });
    let rf = Math.min(0.9, Math.max(0, s.restFreq != null ? +s.restFreq : 0.2));
    if (role === 'lower') rf *= 0.6;
    if (rests.length && noteW > 0 && rf > 0) {
      const factor = (rf / (1 - rf)) * (noteW / restW);
      rests.forEach((r) => { r.w *= factor; toks.push(r); });
    }
    return toks;
  }
  const FILLERS = RHYTHMS.filter((r) => !r.tuplet).map((r) => Object.assign({ w: 0.0001, filler: true }, r));

  function genMeasureRhythm(meter, tokens, s, opt) {
    const diff = s.difficulty;
    const pw = DIFF_PW[diff] || DIFF_PW.easy;
    if (opt.allowMrest && rand() < 0.08) return { items: [{ tok: { mrest: true, rest: true, len: meter.L, id: 'mrest' }, pos: 0 }] };
    if (opt.isLast && rand() < 0.85) {
      const cands = tokens.filter((t) => !t.rest && !t.tuplet && t.len >= Math.min(12, meter.L) && t.len <= meter.L);
      const tried = new Set();
      for (let k = 0; k < cands.length; k++) {
        const t = wpick(cands.filter((c) => !tried.has(c)), (c) => c.w * c.len);
        if (!t) break;
        tried.add(t);
        const st = meter.L - t.len;
        if (st !== 0 && !meter.startSet.has(st)) continue;
        const p = placement(meter, st, t);
        if (p < 0 || pw[p] <= 0) continue;
        const pre = st === 0 ? [] : fillSpan(meter, tokens, 0, st, pw, diff);
        if (pre) return { items: pre.concat([{ tok: t, pos: st }]) };
      }
    }
    for (const p of [pw, [1, 1, 1, 1]]) {
      const r = fillSpan(meter, tokens, 0, meter.L, p, diff);
      if (r) return { items: r };
    }
    return { items: fillSpan(meter, tokens.concat(FILLERS), 0, meter.L, [1, 1, 1, 1], 'hard'), filler: true };
  }

  /* ---------- 和声进行 ---------- */
  const PROG = {
    0: [[3, 3], [4, 3], [5, 2], [1, 2], [2, 0.6]],
    1: [[4, 4], [6, 1]],
    2: [[5, 2], [3, 2]],
    3: [[4, 3], [0, 2], [1, 2]],
    4: [[0, 4], [5, 1.5]],
    5: [[1, 2], [3, 2], [4, 1]],
    6: [[0, 3]],
  };
  function genChords(n, mode) {
    const out = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      let opts = PROG[out[i - 1]].filter(([d]) => !(mode === 'minor' && d === 2));
      if (!opts.length) opts = [[0, 1]];
      out[i] = wpick(opts, (o) => o[1])[0];
    }
    if (n >= 2) out[n - 2] = 4;
    out[n - 1] = 0;
    if (n >= 3) out[0] = 0;
    return out;
  }

  /* ---------- 和弦种类 ---------- */
  const CHORD_TYPES = [
    { id: 'seventh', name: '七和弦', desc: 'V7、ii7、IVmaj7、viiø7 等调内七和弦' },
    { id: 'sus', name: '挂留和弦', desc: 'sus2、sus4（用二度或四度代替三度）' },
    { id: 'add', name: '加音和弦', desc: 'add9、6（加六）' },
    { id: 'secdom', name: '副属和弦', desc: 'V/V、V/ii、V/vi 等，会带临时记号' },
    { id: 'borrow', name: '借用和弦', desc: '大调：iv、♭VI、♭VII、♭III；小调：那不勒斯 ♭II、大 IV、结尾皮卡第三度' },
    { id: 'dim7', name: '减七和弦', desc: 'vii°7（代替属和弦）' },
    { id: 'power', name: '强力和弦', desc: '只有根音和五度（如 C5），吉他常用' },
  ];
  const QUAL = {
    '4,7': '', '3,7': 'm', '3,6': '°', '4,8': '+',
    '4,7,10': '7', '4,7,11': 'maj7', '3,7,10': 'm7', '3,6,10': 'ø7', '3,6,9': '°7', '3,7,11': 'm(maj7)', '4,8,11': '+maj7',
    '5,7': 'sus4', '2,7': 'sus2', '4,7,9': '6', '3,7,9': 'm6', '2,4,7': 'add9', '2,3,7': 'm(add9)', '7': '5',
  };

  /* ---------- 音程权重 ---------- */
  const INTV_W = {
    easy: [0, 0.6, 5, 2.2, 1.0, 0.7, 0.35, 0.12, 0.4],
    medium: [0, 0.6, 4, 2.5, 1.5, 1.2, 0.6, 0.25, 0.6],
    hard: [0, 0.5, 3, 2.5, 2, 1.8, 1.2, 0.6, 1],
  };

  function allowedIntervals(s) {
    const set = new Set();
    if (s.leapStyle === 'custom') (s.customLeaps || []).forEach((x) => set.add(+x));
    else {
      const mx = +s.maxLeap || 5;
      for (let i = 2; i <= mx; i++) set.add(i);
      if (s.allowUnison !== false) set.add(1);
    }
    return set;
  }

  /* ---------- 主生成函数 ---------- */
  function generate(s, seed) {
    seed = seed == null ? (Math.floor(Math.random() * 1e9) >>> 0) : seed;
    rand = mulberry32(seed);
    const warnings = [];
    const inst = INSTRUMENTS[s.instrument] || INSTRUMENTS.guitar;
    const diff = s.difficulty || 'easy';

    // 拍号、调号
    let tsPool = (s.timeSigs || []).includes('random') ? TIME_SIGS.slice() : (s.timeSigs || []).filter((t) => TIME_SIGS.includes(t));
    if (!tsPool.length) tsPool = ['4/4'];
    const meter = makeMeter(pick(tsPool));
    let kPool = [];
    (s.keySigs || []).forEach((k) => {
      if (k === 'rand') kPool.push(...Object.keys(KEYS));
      else if (k === 'randMaj') kPool.push(...MAJOR_KEYS.map((x) => x[0]));
      else if (k === 'randMin') kPool.push(...MINOR_KEYS.map((x) => x[0] + 'm'));
      else if (KEYS[k]) kPool.push(k);
    });
    if (!kPool.length) kPool = ['C'];
    const key = keyInfo(pick(kPool));

    const nMeasures = Math.max(1, Math.min(200, Math.round(+s.measures || 8)));
    const twoVoice = inst.voices === 2;

    // 音域
    const rg = (s.ranges && s.ranges[s.instrument]) || { lo: inst.defLo, hi: inst.defHi };
    let lo = parseNote(rg.lo) || parseNote(inst.defLo), hi = parseNote(rg.hi) || parseNote(inst.defHi);
    if (midiOf(hi) < midiOf(lo)) { const t = lo; lo = hi; hi = t; }
    const loM = midiOf(lo), hiM = midiOf(hi);
    const pitchOfDia = (d) => {
      const step = ((d % 7) + 7) % 7, oct = Math.floor(d / 7);
      const p = { step, oct, alt: key.scaleAlt[step], dia: d };
      p.midi = midiOf(p);
      return p;
    };
    const pool = [];
    for (let d = diaOf(lo) - 1; d <= diaOf(hi) + 1; d++) {
      const p = pitchOfDia(d);
      if (p.midi >= loM && p.midi <= hiM) pool.push(d);
    }
    if (pool.length < 2) { warnings.push('音域太窄，已自动放宽'); for (let d = diaOf(lo) - 2; d <= diaOf(lo) + 5; d++) if (!pool.includes(d)) pool.push(d); pool.sort((a, b) => a - b); }
    const degOf = (d) => (((d % 7) - key.tonicStep) % 7 + 7) % 7;

    const intervals = allowedIntervals(s);
    if (!intervals.size) { intervals.add(2); intervals.add(3); warnings.push('未选择任何跳进音程，已使用二度和三度'); }
    const iw = INTV_W[diff] || INTV_W.easy;

    // 和弦（每小节 1 个；长小节且能平分时 2 个）
    const chordsPerMeasure = (meter.L >= 48 && meter.startSet.has(meter.L / 2)) ? 2 : 1;
    const chordSpan = meter.L / chordsPerMeasure;
    const chordDegs = genChords(nMeasures * chordsPerMeasure, key.mode);
    const pcOfDeg = (deg) => { const st = (key.tonicStep + deg) % 7; return STEP_SEMI[st] + key.scaleAlt[st]; };
    const norm6 = (x) => ((x % 12) + 18) % 12 - 6;
    // ints: [[k（根音上方第几级）, 半音数或 null（=调内）], ...]
    function mkChord(root, rootShift, ints, tag) {
      const rpc = pcOfDeg(root) + rootShift;
      const tones = ints.map(([k, sem]) => {
        const deg = (root + k) % 7;
        let shift = 0;
        if (k === 0) shift = rootShift;
        else if (sem != null) shift = norm6(rpc + sem - pcOfDeg(deg));
        return { deg, shift, k };
      });
      const semis = [...new Set(tones.map((t) => ((pcOfDeg(t.deg) + t.shift - rpc) % 12 + 12) % 12).filter((x) => x !== 0))].sort((a, b) => a - b);
      const st = (key.tonicStep + root) % 7;
      const q = QUAL[semis.join(',')];
      const name = LETTERS[st] + ACC_UNI[key.scaleAlt[st] + rootShift] + (q != null ? q : '');
      return { root, rootShift, tones, degs: tones.map((t) => t.deg), color: tones.filter((t) => [1, 3, 5, 6].includes(t.k)).map((t) => t.deg), name, tag };
    }
    const triad = (d) => mkChord(d, 0, [[0, null], [2, null], [4, null]], 'triad');
    const types = new Set(Array.isArray(s.chordTypes) ? s.chordTypes : []);
    const chords = chordDegs.map((d, i) => {
      const n = chordDegs.length, last = i === n - 1, cad = i === n - 2, nx = chordDegs[i + 1];
      const major = key.mode === 'major';
      let c = triad(d);
      if (types.has('borrow') && !last && !cad && i > 0) {
        if (major) {
          if (d === 3 && rand() < 0.4) c = mkChord(3, 0, [[0, null], [2, 3], [4, 7]], 'borrow');
          else if (d === 5 && rand() < 0.35) c = mkChord(5, -1, [[0, 0], [2, 4], [4, 7]], 'borrow');
          else if (d === 4 && rand() < 0.25) c = mkChord(6, -1, [[0, 0], [2, 4], [4, 7]], 'borrow');
          else if (d === 0 && rand() < 0.12) c = mkChord(2, -1, [[0, 0], [2, 4], [4, 7]], 'borrow');
        } else if ((d === 3 || d === 1) && nx === 4 && rand() < 0.45) c = mkChord(1, -1, [[0, 0], [2, 4], [4, 7]], 'borrow');
        else if (d === 3 && rand() < 0.25) c = mkChord(3, 0, [[0, null], [2, 4], [4, 7]], 'borrow');
      }
      if (last && !major && types.has('borrow') && rand() < 0.35) c = mkChord(0, 0, [[0, null], [2, 4], [4, 7]], 'borrow');
      if (types.has('dim7') && d === 4 && !last && rand() < (cad ? 0.2 : 0.35)) c = mkChord(6, 0, [[0, null], [2, 3], [4, 6], [6, 9]], 'dim7');
      if (types.has('secdom') && i > 0 && !last && !cad && [1, 2, 3, 4, 5].includes(nx) && !(!major && nx === 1) && rand() < 0.35) {
        const r = (nx + 4) % 7;
        const rs = norm6(pcOfDeg(nx) + 7 - pcOfDeg(r));
        c = mkChord(r, rs, rand() < 0.6 ? [[0, 0], [2, 4], [4, 7], [6, 10]] : [[0, 0], [2, 4], [4, 7]], 'secdom');
      }
      if (c.tag === 'triad') {
        const sevOk = major ? true : [1, 3, 4, 6].includes(d);
        if (types.has('seventh') && sevOk && !last && rand() < (d === 4 ? 0.55 : d === 1 ? 0.4 : 0.25)) c = mkChord(d, 0, [[0, null], [2, null], [4, null], [6, null]], 'seventh');
        else if (types.has('sus') && [0, 3, 4].includes(d) && !last && rand() < 0.3) c = rand() < 0.6 ? mkChord(d, 0, [[0, null], [3, 5], [4, 7]], 'sus') : mkChord(d, 0, [[0, null], [1, 2], [4, 7]], 'sus');
        else if (types.has('add') && [0, 3].includes(d) && rand() < 0.3) c = rand() < 0.5 ? mkChord(d, 0, [[0, null], [2, null], [4, 7], [5, 9]], 'add') : mkChord(d, 0, [[0, null], [1, 2], [2, null], [4, 7]], 'add');
      }
      if (types.has('power') && c.tag !== 'dim7' && (types.size === 1 || rand() < 0.3)) c = mkChord(c.root, c.rootShift, [[0, 0], [4, 7]], 'power');
      return c;
    });
    const chordAt = (g) => chords[Math.min(chords.length - 1, Math.floor(g / chordSpan))];
    const isChordTone = (d, g) => chordAt(g).degs.includes(degOf(d));
    const alterFor = (d, g) => { const t = chordAt(g).tones.find((x) => x.deg === degOf(d)); return t ? t.shift : 0; };

    // 节奏
    const tieFreq = (s.tieFreq != null && +s.tieFreq >= 0) ? +s.tieFreq : ({ easy: 0, medium: 0.08, hard: 0.18 }[diff] || 0);
    function genVoiceRhythm(role, blockMrest) {
      const tokens = buildTokens(s, role);
      if (!tokens.some((t) => !t.rest)) return null;
      const allowMrestTok = (+s.rests.w || 0) > 0;
      const measures = [];
      let usedFiller = false;
      for (let m = 0; m < nMeasures; m++) {
        let res;
        const prevSame = m >= 1 && measures[m - 1] && measures[m - 1].length && !measures[m - 1][0].tok.mrest;
        if (m >= 1 && m < nMeasures - 1 && prevSame && rand() < 0.22) {
          const src = rand() < 0.6 || m < 2 ? measures[m - 1] : measures[m - 2];
          if (src && src.length && !src[0].tok.mrest) res = { items: src.map((x) => ({ tok: x.tok, pos: x.pos })) };
        }
        if (!res) {
          res = genMeasureRhythm(meter, tokens, s, {
            isLast: m === nMeasures - 1,
            allowMrest: allowMrestTok && m > 0 && m < nMeasures - 1 && !(blockMrest && blockMrest[m]),
          });
        }
        if (res.filler) usedFiller = true;
        measures.push(res.items);
      }
      // 转换为事件
      const ev = [];
      measures.forEach((items, m) => {
        items.forEach(({ tok, pos }) => {
          const g = m * meter.L + pos;
          if (tok.mrest) { ev.push({ kind: 'mrest', m, pos, len: meter.L, g }); return; }
          if (tok.rest) { ev.push({ kind: 'rest', m, pos, len: tok.len, vex: tok.vex, dots: tok.dots, g }); return; }
          if (tok.tuplet) {
            const each = tok.len / 3;
            const children = [0, 1, 2].map((i) => ({ kind: 'note', m, pos: pos + i * each, len: each, vex: tok.vex, dots: 0, g: g + i * each, inTuplet: true }));
            ev.push({ kind: 'tuplet', m, pos, len: tok.len, vex: tok.vex, g, children, tupletId: tok.id });
            return;
          }
          ev.push({ kind: 'note', m, pos, len: tok.len, vex: tok.vex, dots: tok.dots, g, filler: !!tok.filler });
        });
      });
      // 首尾不用休止符
      const toNote = (e) => { const nt = NOTE_BY_LEN[e.len]; if (nt) { e.kind = 'note'; e.vex = nt.vex; e.dots = nt.dots; } };
      if (ev.length && ev[0].kind === 'rest' && diff !== 'hard') toNote(ev[0]);
      if (ev.length && ev[ev.length - 1].kind === 'rest') toNote(ev[ev.length - 1]);
      // 连音线
      if (tieFreq > 0) {
        for (let i = 0; i + 1 < ev.length; i++) {
          const a = ev[i], b = ev[i + 1];
          if (a.kind !== 'note' || b.kind !== 'note') continue;
          const atBar = b.pos === 0;
          const atBeat = meter.startSet.has(b.pos) && !atBar;
          let p = 0;
          if (atBeat) p = tieFreq;
          else if (atBar) p = diff === 'hard' ? tieFreq : tieFreq * 0.5;
          else if (diff === 'hard') p = tieFreq * 0.25;
          if (i + 2 === ev.length) p *= 0.5;
          if (rand() < p) { a.tieNext = true; b.tiedFromPrev = true; }
        }
      }
      return { events: ev, usedFiller };
    }

    const voices = [];
    if (!twoVoice) {
      const r = genVoiceRhythm('single');
      if (!r) return { error: '请至少选择一种音符节奏' };
      if (r.usedFiller) warnings.push('所选节奏无法填满部分小节，已临时补入其他时值');
      voices.push({ role: 'single', stem: 0, events: r.events });
    } else {
      const up = genVoiceRhythm('upper');
      if (!up) return { error: '请至少选择一种音符节奏' };
      const upMrest = {};
      up.events.forEach((e) => { if (e.kind === 'mrest') upMrest[e.m] = true; });
      const low = genVoiceRhythm('lower', upMrest);
      if (up.usedFiller || low.usedFiller) warnings.push('所选节奏无法填满部分小节，已临时补入其他时值');
      voices.push({ role: 'upper', stem: 1, events: up.events });
      voices.push({ role: 'lower', stem: -1, events: low.events });
    }

    // 音高
    const flatNotes = (events) => {
      const out = [];
      events.forEach((e) => { if (e.kind === 'note') out.push(e); else if (e.kind === 'tuplet') out.push(...e.children); });
      return out;
    };
    const isStrong = (e) => e.pos === 0 || (meter.startSet.has(e.pos) && !e.inTuplet) || (e.inTuplet && meter.startSet.has(e.pos));

    function assignPitches(notes, vpool, opts) {
      const span = vpool[vpool.length - 1] - vpool[0];
      const center = (vpool[0] + vpool[vpool.length - 1]) / 2;
      const half = Math.max(1, span / 2);
      const tonics = vpool.filter((d) => degOf(d) === 0);
      // 可达性：从某音出发恰好 r 步回到主音
      const moveCount = notes.filter((n) => !n.tiedFromPrev).length;
      let reach = null;
      if (s.endTonic !== false && tonics.length) {
        const K = Math.min(moveCount, 64);
        reach = [new Set(tonics)];
        for (let k = 1; k <= K; k++) {
          const st = new Set();
          vpool.forEach((d) => { for (const e of reach[k - 1]) if (intervals.has(Math.abs(d - e) + 1)) { st.add(d); break; } });
          reach.push(st);
        }
      }
      const reachSet = (r) => {
        if (!reach) return null;
        const K = reach.length - 1;
        if (r <= K) return reach[r];
        return reach[K - ((r - K) % 2)];
      };
      let prev = null, prevIntv = 0, repeat = 0, remaining = moveCount;
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.tiedFromPrev && prev != null) { n.dia = prev; continue; }
        remaining--;
        let cands = vpool.slice();
        if (prev == null) {
          if (s.startTonic && opts.applyStart && tonics.length) cands = tonics.slice();
        } else {
          cands = cands.filter((d) => intervals.has(Math.abs(d - prev) + 1));
        }
        if (opts.lowerAt) {
          const lowMax = opts.lowerAt(n.g, n.g + n.len);
          if (lowMax != null) {
            let c2 = cands.filter((d) => d >= lowMax + 2);
            if (!c2.length) c2 = cands.filter((d) => d > lowMax);
            if (!c2.length) { c2 = vpool.filter((d) => d >= lowMax + 2); if (!c2.length) c2 = vpool.filter((d) => d > lowMax); }
            if (c2.length) cands = c2;
          }
        }
        const rs = reachSet(remaining);
        if (rs && opts.applyEnd) {
          const c3 = cands.filter((d) => rs.has(d));
          if (c3.length) cands = c3;
          else if (remaining === 0) { const t = cands.filter((d) => degOf(d) === 0); if (t.length) cands = t; }
        }
        if (!cands.length) cands = prev == null ? vpool.slice() : vpool.filter((d) => Math.abs(d - prev) <= 4);
        if (!cands.length) cands = vpool.slice();
        const strong = isStrong(n);
        const chordStart = opts.role === 'lower' && n.g % chordSpan === 0;
        const d = wpick(cands, (d) => {
          let w = 1;
          if (prev != null) {
            const intv = Math.abs(d - prev) + 1;
            w *= iw[Math.min(8, intv)] || 0.1;
            const dir = Math.sign(d - prev);
            if (Math.abs(prevIntv) >= 3) w *= (dir === Math.sign(prevIntv)) ? 0.35 : (intv <= 3 ? 1.8 : 1);
            if (intv === 1) w *= repeat >= 1 ? 0.2 : 1;
            if (key.mode === 'minor' && diff !== 'hard') {
              const a = degOf(prev), b = degOf(d);
              if ((a === 5 && b === 6) || (a === 6 && b === 5)) w *= 0.12;
            }
            if (degOf(prev) === 6 && d === prev + 1) w *= 4;
          } else {
            w *= Math.exp(-Math.pow((d - center) / half, 2));
          }
          const ct = isChordTone(d, n.g);
          if (opts.role === 'lower') {
            if (chordStart) w *= degOf(d) === chordAt(n.g).root ? 6 : (ct ? 1.2 : 0.15);
            else if (strong) w *= ct ? 2 : 0.3;
          } else if (strong) w *= ct ? (diff === 'easy' ? 3 : 2.2) : 0.5;
          const dist = Math.abs(d - center) / half;
          if (dist > 0.65) w *= Math.max(0.15, 1 - (dist - 0.65) * 1.6);
          if (opts.lowerNow) {
            const lw = opts.lowerNow(n.g);
            if (lw != null) {
              const m7 = (d - lw) % 7;
              const cons = m7 === 2 || m7 === 4 || m7 === 5 || (m7 === 0 && d > lw);
              w *= strong ? (cons ? 3 : 0.25) : (cons ? 1.3 : 1);
            }
          }
          return w;
        });
        n.dia = d;
        if (prev != null) { prevIntv = d - prev; repeat = d === prev ? repeat + 1 : 0; }
        prev = d;
      }
      notes.forEach((n) => { Object.assign(n, pitchOfDia(n.dia)); });
    }

    if (!twoVoice) {
      assignPitches(flatNotes(voices[0].events), pool, { role: 'single', applyStart: true, applyEnd: true });
    } else {
      const S = pool[pool.length - 1] - pool[0];
      if (S < 9) warnings.push('双声部建议音域至少一个八度加三度');
      const lowPool = pool.filter((d) => d <= pool[0] + Math.max(4, Math.round(S * 0.6)));
      const upPool = pool.filter((d) => d >= pool[0] + Math.max(2, Math.round(S * 0.4)));
      const lowNotes = flatNotes(voices[1].events);
      assignPitches(lowNotes, lowPool, { role: 'lower', applyStart: true, applyEnd: true });
      const lowerAt = (a, b) => {
        let mx = null;
        lowNotes.forEach((n) => { if (n.g < b && n.g + n.len > a) mx = mx == null ? n.dia : Math.max(mx, n.dia); });
        return mx;
      };
      const lowerNow = (g) => { for (const n of lowNotes) if (n.g <= g && n.g + n.len > g) return n.dia; return null; };
      assignPitches(flatNotes(voices[0].events), upPool.length >= 3 ? upPool : pool, { role: 'upper', applyStart: true, applyEnd: true, lowerAt, lowerNow });
    }

    // 和弦变化音（副属、借用、减七等）：落在该和弦区间、且音级属于和弦的音，按和弦升降
    voices.forEach((v) => flatNotes(v.events).forEach((n) => {
      const sh = alterFor(n.dia, n.g);
      if (!sh) return;
      n.alt += sh; n.midi += sh; n.chordAlt = true;
    }));
    // 区间内非和弦音若与变化音同音级（如 V/V 期间旋律里的 F），也一并变化，避免与和弦冲突
    voices.forEach((v) => flatNotes(v.events).forEach((n) => {
      if (n.chordAlt) return;
      const c = chordAt(n.g);
      const t = c.tones.find((x) => x.shift && x.deg === degOf(n.dia));
      if (t) { n.alt += t.shift; n.midi += t.shift; n.chordAlt = true; }
    }));
    // 临时记号（半音经过 / 辅助音）
    if (s.accidentals) {
      const pBase = { easy: 0.08, medium: 0.15, hard: 0.25 }[diff] || 0.1;
      voices.forEach((v) => {
        const seq = [];
        v.events.forEach((e) => { if (e.kind === 'tuplet') seq.push(...e.children); else seq.push(e); });
        for (let i = 1; i + 1 < seq.length; i++) {
          const a = seq[i], b = seq[i + 1], pr = seq[i - 1];
          if (a.kind !== 'note' || b.kind !== 'note') continue;
          if (a.tieNext || a.tiedFromPrev || b.tiedFromPrev || a.chordAlt || b.chordAlt) continue;
          if (Math.abs(a.dia - b.dia) !== 1) continue;
          if (diff !== 'hard' && !(pr.kind === 'note' && Math.abs(pr.dia - a.dia) <= 1)) continue;
          let p = pBase * (isStrong(a) ? 0.4 : 1);
          if (rand() >= p) continue;
          const target = b.midi + (b.dia > a.dia ? -1 : 1);
          const na = a.alt + (target - a.midi);
          if (na === a.alt || Math.abs(na) > (diff === 'hard' ? 2 : 1)) continue;
          a.alt = na; a.midi = target; a.chromatic = true;
        }
      });
    }

    // 和弦（同一符干上叠加和弦音）
    const chordFreq = Math.max(0, Math.min(1, +s.chordFreq || 0));
    const chordMax = Math.max(2, Math.min(4, +s.chordSize || 3));
    if (chordFreq > 0) {
      const loDia = pool[0], hiDia = pool[pool.length - 1];
      const lowNotesAll = twoVoice ? flatNotes(voices[1].events) : [];
      const upNotesAll = twoVoice ? flatNotes(voices[0].events) : [];
      const otherAt = (list, a, b, fn) => { let r = null; list.forEach((n) => { if (n.g < b && n.g + n.len > a) [n].concat(n.extra || []).forEach((q) => { r = r == null ? q.dia : fn(r, q.dia); }); }); return r; };
      voices.slice().reverse().forEach((v) => {
        const seq = flatNotes(v.events);
        // 双声部：上声部向下叠、下声部向上叠；单声部向下叠
        const dir = v.role === 'lower' ? 1 : -1;
        for (let i = 0; i < seq.length; i++) {
          const n = seq[i];
          if (n.tiedFromPrev) continue;
          if (n.chromatic || n.inTuplet) continue;
          let p = chordFreq * (isStrong(n) ? 1.6 : 0.45) * (n.len >= 12 ? 1.2 : n.len <= 3 ? 0.3 : 0.8);
          if (rand() >= Math.min(0.95, p)) continue;
          // 候选和弦音：当前和弦里与该音不同、在同一八度内、方向正确的音
          const ch = chordAt(n.g);
          const ctDeg = ch.degs;
          if (!ctDeg.includes(degOf(n.dia))) continue; // 旋律音不是和弦音时不叠
          let bound;
          if (twoVoice) {
            bound = v.role === 'lower' ? otherAt(upNotesAll, n.g, n.g + n.len, Math.min) : otherAt(lowNotesAll, n.g, n.g + n.len, Math.max);
          }
          const cands = [];
          for (let k = 2; k <= 7; k++) {
            const d = n.dia + dir * k;
            if (d < loDia || d > hiDia) continue;
            if (!ctDeg.includes(degOf(d))) continue;
            if (bound != null && (dir > 0 ? d >= bound - 1 : d <= bound + 1)) continue;
            if (diff === 'easy' && k > 6) continue;
            cands.push(d);
          }
          if (!cands.length) continue;
          let want = 1;
          if (chordMax >= 3 && rand() < 0.45) want = 2;
          if (chordMax >= 4 && want === 2 && rand() < 0.4) want = 3;
          want = Math.min(want, cands.length);
          const chosen = [];
          // 优先三度/六度、避免重复同音级
          const pool2 = cands.slice();
          while (chosen.length < want && pool2.length) {
            const d = wpick(pool2, (d) => {
              const k = Math.abs(d - n.dia); const deg = degOf(d);
              let w = (k === 2 || k === 5) ? 3 : (k === 4 ? 2 : 1);
              if (ch.tag !== 'triad' && ch.color.includes(deg) && degOf(n.dia) !== deg && !chosen.some((x) => ch.color.includes(degOf(x)))) w *= 6; // 让七音/挂留音/加音出现
              if (chosen.some((x) => degOf(x) === deg) || deg === degOf(n.dia)) w *= 0.15;
              return w;
            });
            pool2.splice(pool2.indexOf(d), 1);
            chosen.push(d);
          }
          n.extra = chosen.sort((a, b) => a - b).map((d) => { const q = pitchOfDia(d); const sh = alterFor(d, n.g); q.alt += sh; q.midi += sh; return q; });
        }
        // 连线延续音沿用同一和弦；若延续段与另一声部冲突，则整组都不叠和弦
        for (let i = 0; i < seq.length; i++) {
          const n = seq[i];
          if (!n.extra || !n.tieNext) continue;
          let j = i, ok = true;
          const chain = [];
          while (seq[j].tieNext && seq[j + 1]) { j++; chain.push(seq[j]); }
          if (twoVoice) {
            chain.forEach((c) => {
              const b = v.role === 'lower' ? otherAt(upNotesAll, c.g, c.g + c.len, Math.min) : otherAt(lowNotesAll, c.g, c.g + c.len, Math.max);
              if (b == null) return;
              n.extra.forEach((x) => { if (dir > 0 ? x.dia >= b : x.dia <= b) ok = false; });
            });
          }
          // 延续段进入下一个和弦时，旧和弦音不再属于新和弦（属于挂留），此时不叠和弦
          if (chain.some((c) => chordAt(c.g) !== chordAt(n.g))) ok = false;
          if (ok) chain.forEach((c) => { c.extra = n.extra.map((x) => Object.assign({}, x)); });
          else delete n.extra;
          i = j;
        }
      });
    }

    // 力度记号
    const dynamics = [];
    if (s.dynamics) {
      const DYN = ['p', 'mp', 'mf', 'f'];
      let last = null;
      for (let m = 0; m < nMeasures; m++) {
        if (m === 0 || (m % 4 === 0 && rand() < 0.6)) {
          let d; do { d = pick(DYN); } while (d === last);
          dynamics.push({ m, dyn: d }); last = d;
        }
      }
    }

    const chordSyms = chords.map((c, i) => ({ g: i * chordSpan, name: c.name, tag: c.tag }));
    return { seed, chordSyms, chordSpan, settings: s, inst, instrumentId: s.instrument, key, meter, nMeasures, voices, chords, dynamics, warnings, clef: inst.clef };
  }

  return {
    generate, CHORD_TYPES, RHYTHMS, RESTS, INSTRUMENTS, KEYS, MAJOR_KEYS, MINOR_KEYS, TIME_SIGS,
    parseNote, fmtNote, fmtNoteUni, midiOf, diaOf, LETTERS, makeMeter, keyInfo,
  };
})();
if (typeof module !== 'undefined') module.exports = SRGen;
