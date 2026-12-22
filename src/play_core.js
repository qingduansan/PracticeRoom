/* ===================================================================
 * 演奏训练：把曲谱（mxl.js / abc.js 输出的紧凑格式）转换为视奏渲染器使用的 score 结构，
 *          并生成伴奏（复用即兴伴奏引擎）与旋律播放事件。
 *  时值单位：四分音符 = 12
 * =================================================================== */
const SRPlay = (function () {
  'use strict';
  const G = SRGen;
  const KEY_BY_FIFTHS = { major: { 0: 'C', 1: 'G', 2: 'D', 3: 'A', 4: 'E', 5: 'B', 6: 'F#', 7: 'C#', '-1': 'F', '-2': 'Bb', '-3': 'Eb', '-4': 'Ab', '-5': 'Db', '-6': 'Gb', '-7': 'Cb' },
    minor: { 0: 'Am', 1: 'Em', 2: 'Bm', 3: 'F#m', 4: 'C#m', 5: 'G#m', 6: 'D#m', 7: 'A#m', '-1': 'Dm', '-2': 'Gm', '-3': 'Cm', '-4': 'Fm', '-5': 'Bbm', '-6': 'Ebm', '-7': 'Abm' } };

  /* 标准时值（单位 12=四分）与 VexFlow 写法 */
  const DUR = [[48, 'w', 0], [36, 'h', 1], [24, 'h', 0], [18, 'q', 1], [12, 'q', 0], [9, '8', 1], [6, '8', 0], [3, '16', 0]];
  /* 把一段时值拆成“落在拍点网格上”的标准音符序列 */
  function splitDur(pos, dur, meter) {
    const out = [];
    let p = pos, left = dur, guard = 0;
    while (left > 0 && guard++ < 40) {
      let pick = null;
      for (const [d, v, dots] of DUR) {
        if (d > left) continue;
        // 不跨越拍组边界（复拍子按 18、单拍子按 12/24 对齐），长音只在拍头开始
        const beatLen = meter.compound ? 18 : (meter.den === 2 ? 24 : 12);
        const inBeat = p % beatLen;
        if (d >= beatLen && inBeat !== 0) continue;
        if (d < beatLen && inBeat + d > beatLen) continue;
        if (d === 36 && !(meter.L >= 36 && p % 12 === 0)) continue;
        if (d === 48 && p % 48 !== 0) continue;
        pick = [d, v, dots]; break;
      }
      if (!pick) { // 不规则（如 1、2 单位）：用最接近的十六分
        pick = [Math.min(left, 3), '16', 0];
      }
      out.push({ pos: p, len: pick[0], vex: pick[1], dots: pick[2] });
      p += pick[0]; left -= pick[0];
    }
    return out;
  }

  /* 曲谱 → score。opts: { transpose(半音), octave(移八度，-1 / 0 / +1), clef, from, to（小节范围） } */
  function toScore(song, opts) {
    opts = opts || {};
    const tr = (opts.transpose || 0) + 12 * (opts.octave || 0);
    // 调号随移调变化（按五度圈）
    const kf0 = song.key.fifths, mode = song.key.mode === 'minor' ? 'minor' : 'major';
    let kf = kf0;
    if (opts.transpose) { kf = (kf0 + 7 * ((opts.transpose % 12) + 12)) % 12; if (kf > 6) kf -= 12; if (Math.abs(kf) > 6) kf = kf > 0 ? kf - 12 : kf + 12; }
    const keyId = KEY_BY_FIFTHS[mode][kf] || 'C';
    const key = G.keyInfo(keyId);
    const t = song.time;
    const tsId = (t[0] === 2 && t[1] === 2) ? 'C|' : t[0] + '/' + t[1];
    const meter = G.makeMeter(G.TIME_SIGS.includes(tsId) ? tsId : '4/4');
    meter.vexTime = t[0] + '/' + t[1];
    meter.num = t[0]; meter.den = t[1];
    meter.L = Math.round(t[0] * 48 / t[1]);
    const prefFlat = kf < 0;
    const spell = (midi) => {
      // 按调号拼写：优先用调内音名
      const pc = ((midi % 12) + 12) % 12, oct = Math.floor(midi / 12) - 1;
      const scale = [0, 1, 2, 3, 4, 5, 6].map((st) => ({ st, pc: ([0, 2, 4, 5, 7, 9, 11][st] + key.altMap[st] + 12) % 12, alt: key.altMap[st] }));
      const inKey = scale.find((x) => x.pc === pc);
      if (inKey) { let o = oct; const nat = [0, 2, 4, 5, 7, 9, 11][inKey.st]; if (nat + inKey.alt < 0) o++; if (nat + inKey.alt > 11) o--; return { step: inKey.st, alt: inKey.alt, oct: o }; }
      const SH = [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0]];
      const FL = [[0, 0], [1, -1], [1, 0], [2, -1], [2, 0], [3, 0], [4, -1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]];
      const [st, al] = (prefFlat ? FL : SH)[pc];
      return { step: st, alt: al, oct };
    };
    const from = Math.max(0, opts.from || 0), to = Math.min(song.measures.length, opts.to || song.measures.length);
    // 每小节拍号（曲中可能变化）
    const meterCache = {};
    const meterOf = (tt) => {
      const id = tt[0] + '/' + tt[1];
      if (meterCache[id]) return meterCache[id];
      const sid = (tt[0] === 2 && tt[1] === 2) ? 'C|' : id;
      const mt = G.makeMeter(G.TIME_SIGS.includes(sid) ? sid : (tt[1] === 8 && tt[0] % 3 === 0 ? '6/8' : '4/4'));
      mt.vexTime = id; mt.num = tt[0]; mt.den = tt[1]; mt.L = Math.round(tt[0] * 48 / tt[1]);
      // 非标准拍号：按拍分组连杠
      if (!G.TIME_SIGS.includes(sid)) { const beat = 48 / tt[1]; mt.beamGroups = []; for (let b = 0; b < mt.L; b += beat) mt.beamGroups.push([b, b + beat]); mt.compound = false; }
      meterCache[id] = mt; return mt;
    };
    const barMeters = [], barStart = [0], barLines = [];
    let curT = song.time;
    for (let mi = 0; mi < song.measures.length; mi++) { if (song.measures[mi].t) curT = song.measures[mi].t; if (mi >= from && mi < to) { const mt = meterOf(curT); barMeters.push(mt); barStart.push(barStart[barStart.length - 1] + mt.L); const mm = song.measures[mi]; barLines.push({ repStart: !!mm.rs, repEnd: !!mm.re, ending: mm.e || 0 }); } }
    const events = [];
    let prevNote = null;
    const chordSyms = [];
    const overfull = [];
    for (let mi = from; mi < to; mi++) {
      const m = song.measures[mi];
      const mIdx = mi - from;
      const bmt = barMeters[mIdx];
      const L = bmt.L, g0 = barStart[mIdx];
      // 和弦
      (m.c || []).forEach(([p, name]) => { chordSyms.push({ g: g0 + Math.min(p, L - 1), name: transposeName(name, opts.transpose || 0, prefFlat) }); });
      // 音符：按位置排序，补齐空隙为休止
      const ns = (m.n || []).map((a) => ({ pos: a[0], dur: a[1], midi: a[2], tie: a[6] || 0, rest: a.length < 3 })).filter((x) => x.dur > 0).sort((a, b) => a.pos - b.pos);
      let p = 0;
      const items = [];
      let over = false;
      ns.forEach((n) => {
        if (n.pos >= L) { over = true; return; } // 原谱小节写多了：超出部分不显示
        if (n.pos > p) items.push({ pos: p, dur: n.pos - p, rest: true });
        if (n.pos < p) { n.dur -= p - n.pos; n.pos = p; if (n.dur <= 0) return; }
        if (n.pos + n.dur > L) { n.dur = L - n.pos; over = true; }
        if (n.dur <= 0) return;
        items.push(n); p = n.pos + n.dur;
      });
      if (over) overfull.push(mi + 1);
      if (p < L) items.push({ pos: p, dur: L - p, rest: true, filler: true });
      items.forEach((it) => {
        const parts = splitDur(it.pos, it.dur, bmt);
        parts.forEach((pt, k) => {
          const ev = { kind: it.rest ? 'rest' : 'note', m: mIdx, pos: pt.pos, len: pt.len, vex: pt.vex, dots: pt.dots, g: g0 + pt.pos };
          if (it.filler) ev.filler = true;
          if (!it.rest) {
            const mid = it.midi + tr;
            const sp = spell(mid);
            ev.step = sp.step; ev.alt = sp.alt; ev.oct = sp.oct; ev.midi = mid; ev.dia = sp.oct * 7 + sp.step;
            if (k > 0) { ev.tiedFromPrev = true; prevNote.tieNext = true; }
            if (k === 0 && (it.tie & 2) && prevNote && prevNote.midi === mid) { ev.tiedFromPrev = true; prevNote.tieNext = true; }
            prevNote = ev;
          } else prevNote = null;
          events.push(ev);
        });
      });
    }
    // 全是休止的小节 → 整小节休止
    const nM = to - from;
    for (let mi = 0; mi < nM; mi++) {
      const evs = events.filter((e) => e.m === mi);
      if (evs.length && evs.every((e) => e.kind === 'rest')) {
        evs.forEach((e) => { e._drop = true; });
        events.push({ kind: 'mrest', m: mi, pos: 0, len: barMeters[mi].L, g: barStart[mi] });
      }
    }
    const evs = events.filter((e) => !e._drop).sort((a, b) => a.g - b.g);
    const clef = opts.clef || 'treble';
    return {
      seed: 0, settings: {}, inst: { name: opts.instName || '', sound: opts.sound || 'guitar' }, key, meter, nMeasures: nM,
      voices: [{ role: 'single', stem: 0, events: evs }], chords: [], dynamics: [], warnings: [], clef, chordSyms, barMeters, barStart, barLines, overfull,
    };
  }

  const NAMES_S = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'], NAMES_F = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  function transposeName(name, semi, flat) {
    if (!semi || name === 'N.C.') return name;
    const c = SRBand.parseChord(name); if (!c || c.error || c.nc) return name;
    return SRBand.transposeChord(c, semi, flat).name;
  }

  /* 展开反复：返回演奏顺序的小节索引 */
  function playOrder(song) {
    const ms = song.measures, out = [];
    let i = 0, start = 0, guard = 0;
    const done = new Set();
    while (i < ms.length && guard++ < 5000) {
      const m = ms[i];
      if (m.rs) start = i;
      out.push(i);
      if (m.re && !done.has(i)) {
        done.add(i);
        // 回到反复开始；第二遍跳过第一结尾
        const back = start; const pass2 = [];
        for (let k = back; k <= i; k++) {
          if (ms[k].e === 1) { // 跳过第一结尾直到第二结尾
            let j = k; while (j <= i && ms[j].e !== 2 && !(j > k && ms[j].e == null && ms[j - 1].re)) j++;
            k = j - 1; continue;
          }
          pass2.push(k);
        }
        out.push(...pass2);
        // 继续：若后面有第二结尾就从那里接上
        let j = i + 1; while (j < ms.length && ms[j].e === 1) j++;
        i = j; continue;
      }
      i++;
    }
    return out;
  }

  /* 伴奏：每个和弦段 → 和弦谱（复用 SRBand.arrange），按演奏顺序 */
  function chartFor(song, order, transpose, flat) {
    const t = song.time, L = Math.round(t[0] * 48 / t[1]);
    const beatUnit = 12 * 4 / t[1]; // 一拍几个单位
    const bpb = t[1] === 8 && t[0] % 3 === 0 ? t[0] / 3 : t[0];
    const beatLen = t[1] === 8 && t[0] % 3 === 0 ? 18 : beatUnit;
    let last = null;
    const bars = order.map((mi) => {
      const m = song.measures[mi];
      const cs = (m.c || []).slice().sort((a, b) => a[0] - b[0]);
      const segs = [];
      if (!cs.length || cs[0][0] > 0) segs.push({ t: 0, name: last });
      cs.forEach(([p, n]) => { segs.push({ t: Math.min(bpb - 0.01, p / beatLen), name: transposeName(n, transpose, flat) }); last = transposeName(n, transpose, flat); });
      const out = [];
      segs.forEach((s, k) => {
        const end = k + 1 < segs.length ? segs[k + 1].t : bpb;
        const ch = s.name ? SRBand.parseChord(s.name) : null;
        if (end - s.t > 0.01) out.push({ t: s.t, dur: end - s.t, chord: ch && !ch.error ? ch : null });
      });
      return { segs: out.length ? out : [{ t: 0, dur: bpb, chord: null }] };
    });
    return { bars, beatsPerBar: bpb, beatLen, L };
  }

  /* 难度、音域标签 */
  const NN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const noteName = (m) => NN[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
  function keyLabel(k) { const id = (KEY_BY_FIFTHS[k.mode === 'minor' ? 'minor' : 'major'][k.fifths] || 'C'); return id.replace('#', '♯').replace(/b(?=m?$)/, '♭').replace(/m$/, ' 小调').replace(/^([A-G][♯♭]?)$/, '$1 大调'); }

  return { toScore, playOrder, chartFor, splitDur, noteName, keyLabel, transposeName };
})();
if (typeof module !== 'undefined') module.exports = SRPlay;
