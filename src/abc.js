/* ===================================================================
 * ABC 记谱 → 演奏训练曲谱格式（与 mxl.js 输出一致）
 *  支持：X T C S M L K P 头；音符、八度（, '）、临时记号（^ _ = 及其双写）、
 *        时值（2 /2 3/2 / //）、附点节奏（> <）、休止 z、连线 -、三连音 (3、
 *        和弦 "G7"、小节线 | || |: :| [1 [2 :: 、装饰音 {..} 与 ~ . 等（忽略）
 * =================================================================== */
const SRAbc = (function () {
  'use strict';
  const STEP = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const SEMI = [0, 2, 4, 5, 7, 9, 11];
  const KEY_FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7 };
  const MODE_SHIFT = { maj: 0, ion: 0, m: -3, min: -3, aeo: -3, dor: -2, mix: -1, lyd: 1, phr: -4, loc: -5 };
  function parseKey(k) {
    const m = /^\s*([A-G][#b]?)\s*([a-zA-Z]*)/.exec(k || 'C');
    if (!m) return { fifths: 0, mode: 'major' };
    const mo = (m[2] || '').toLowerCase().slice(0, 3);
    const sh = MODE_SHIFT[mo] != null ? MODE_SHIFT[mo] : (mo.startsWith('m') ? -3 : 0);
    let f = (KEY_FIFTHS[m[1]] != null ? KEY_FIFTHS[m[1]] : 0) + sh;
    if (f > 7) f -= 12; if (f < -7) f += 12;
    return { fifths: f, mode: sh === -3 ? 'minor' : 'major' };
  }
  function keyAlts(fifths) {
    const a = [0, 0, 0, 0, 0, 0, 0];
    const sh = [3, 0, 4, 1, 5, 2, 6], fl = [6, 2, 5, 1, 4, 0, 3];
    if (fifths > 0) sh.slice(0, fifths).forEach((s) => { a[s] = 1; });
    if (fifths < 0) fl.slice(0, -fifths).forEach((s) => { a[s] = -1; });
    return a;
  }
  /* 和弦符号：Nottingham 用 "Gm" "D7" "Cd"（减）"Ca"（增）"C/e" */
  function chordName(s) {
    s = s.trim();
    const m = /^([A-G][#b]?)(.*?)(?:\/([A-Ga-g][#b]?))?$/.exec(s);
    if (!m) return null;
    let q = m[2];
    if (q === 'd') q = 'dim'; else if (q === 'a') q = 'aug'; else if (q === 'd7') q = 'dim7'; else if (q === 'M7' || q === 'maj7') q = 'maj7';
    return m[1] + q + (m[3] ? '/' + m[3].toUpperCase() : '');
  }

  function parseTune(text) {
    const head = {}; const lines = text.split(/\r?\n/);
    let body = [];
    lines.forEach((ln) => {
      const h = /^([A-Za-z]):\s?(.*)$/.exec(ln);
      if (h && !body.length && h[1] !== 'P') head[h[1]] = /[MLK]/.test(h[1]) ? h[2].trim() : (head[h[1]] ? head[h[1]] + '; ' : '') + h[2].trim();
      else if (h && h[1] === 'K' && !head.K) head.K = h[2].trim();
      else if (h && (h[1] === 'P' || h[1] === 'W' || h[1] === 'w' || h[1] === 'N')) { /* 段落 / 歌词：忽略 */ }
      else if (h && /[MLK]/.test(h[1]) && body.length) body.push('[' + h[1] + ':' + h[2].trim() + ']');
      else if (!h && head.K) body.push(ln.replace(/%.*$/, ''));
    });
    const M = (head.M || '4/4').trim();
    const time = M === 'C' ? [4, 4] : M === 'C|' ? [2, 2] : M.split('/').map(Number);
    const Lm = /^(\d+)\/(\d+)/.exec(head.L || '');
    let L = Lm ? 48 * +Lm[1] / +Lm[2] : (time[0] / time[1] < 0.75 ? 3 : 6); // 单位：四分=12
    let curTime = time;
    const key = parseKey(head.K);
    const ka = keyAlts(key.fifths);
    const barLen = Math.round(time[0] * 48 / time[1]);
    let src = body.join(' ').replace(/\\\s/g, ' ');
    src = src.replace(/![^!]*!/g, '').replace(/\{[^}]*\}/g, '').replace(/\+[^+]*\+/g, '');
    const measures = [];
    let cur = { notes: [], chords: [], pos: 0 }, bar = {}, triplet = 0, tripRatio = 1, brokenNext = 1, lastNote = null;
    const push = () => { if (cur.notes.length || cur.chords.length) { Object.assign(cur, bar); cur.time = curTime; measures.push(cur); } cur = { notes: [], chords: [], pos: 0 }; bar = {}; };
    let i = 0;
    const len = () => {
      let num = 1, den = 1;
      const m = /^(\d*)(\/*)(\d*)/.exec(src.slice(i));
      if (m[0]) {
        i += m[0].length;
        if (m[1]) num = +m[1];
        if (m[2]) den = m[3] ? +m[3] : Math.pow(2, m[2].length);
      }
      return L * num / den;
    };
    let accBar = {};
    while (i < src.length) {
      const c = src[i];
      if (c === '"') { const j = src.indexOf('"', i + 1); const name = chordName(src.slice(i + 1, j)); if (name && /^[A-G]/.test(name)) cur.chords.push({ pos: cur.pos, name }); i = j + 1; continue; }
      if (c === '[' && /^\[[KLM]:/.test(src.slice(i))) {
        const j = src.indexOf(']', i); const f = src[i + 1], v = src.slice(i + 3, j).trim(); i = j + 1;
        if (f === 'M') { const t2 = v === 'C' ? [4, 4] : v === 'C|' ? [2, 2] : v.split('/').map(Number); if (t2[0] && t2[1]) { curTime = t2; bar.timeChange = t2; } }
        if (f === 'L') { const lm = /^(\d+)\/(\d+)/.exec(v); if (lm) L = 48 * +lm[1] / +lm[2]; }
        if (f === 'K') { const k2 = parseKey(v); ka.splice(0, 7, ...keyAlts(k2.fifths)); bar.keyChange = k2; }
        continue;
      }
      if (c === '[' && /^\[\d/.test(src.slice(i))) { bar.ending = +src[i + 1]; i += 2; continue; }
      // 同时发声的音 [G2B2]：取最高音作为旋律，时值取第一个音的
      if (c === '[' && /^\[(?:[=^_]*[A-Ga-g][,']*[\d/]*)+\]/.test(src.slice(i))) {
        const j = src.indexOf(']', i);
        const inner = src.slice(i + 1, j);
        const re = /([=^_]*)([A-Ga-g])([,']*)([\d/]*)/g;
        let mm, best = null, firstLen = null;
        while ((mm = re.exec(inner))) {
          const up = mm[2] >= 'a'; let oct = up ? 5 : 4; for (const q of mm[3]) oct += q === "'" ? 1 : -1;
          const st = STEP[mm[2].toUpperCase()];
          let alt = mm[1] ? (mm[1] === '=' ? 0 : mm[1][0] === '^' ? mm[1].length : -mm[1].length) : (accBar[st + ':' + oct] != null ? accBar[st + ':' + oct] : ka[st]);
          if (mm[1]) accBar[st + ':' + oct] = alt;
          const midi = 12 * (oct + 1) + SEMI[st] + alt;
          if (firstLen == null) firstLen = mm[4];
          if (!best || midi > best.midi) best = { st, oct, alt, midi };
        }
        i = j + 1;
        // 时值：写在括号后面的优先，否则用第一个音的
        const save = i; let dd = len(); if (i === save && firstLen) { const k = i; src = src.slice(0, k) + firstLen + src.slice(k); dd = len(); }
        let d = Math.round(dd * brokenNext); brokenNext = 1;
        if (triplet > 0) { d = Math.round(d * tripRatio); triplet--; }
        const note = { pos: cur.pos, dur: d, step: best.st, oct: best.oct, alt: best.alt, midi: best.midi };
        if (lastNote && lastNote.tieStart && lastNote.midi === note.midi) note.tieStop = true;
        cur.notes.push(note); cur.pos += d; lastNote = note;
        continue;
      }
      if (c === '|' || c === ':') {
        const m = /^(:*\|+\]?:*|:+\|*:*|\|\]|\[\|)/.exec(src.slice(i));
        const tok = m ? m[0] : c;
        i += tok.length;
        const startRep = /\|:|::$|^:{2,}/.test(tok) && tok.endsWith(':');
        const endRep = tok.startsWith(':');
        if (endRep) bar.repEnd = true;
        push(); accBar = {};
        if (startRep) bar.repStart = true;
        if (/^\d/.test(src.slice(i))) { bar.ending = +src[i]; i++; }
        continue;
      }
      if (c === '(' && /^\(\d/.test(src.slice(i))) { const n = +src[i + 1]; triplet = n; tripRatio = n === 3 ? 2 / 3 : n === 2 ? 3 / 2 : n === 4 ? 3 / 4 : 1; i += 2; continue; }
      if (c === '>' || c === '<') {
        if (lastNote) { const f = c === '>' ? 1.5 : 0.5; const d0 = lastNote.dur; lastNote.dur = Math.round(d0 * f); cur.pos += lastNote.dur - d0; brokenNext = c === '>' ? 0.5 : 1.5; }
        i++; continue;
      }
      if (c === '-' && lastNote) { lastNote.tieStart = true; i++; continue; }
      let m = /^(\^{1,2}|_{1,2}|=)?([A-Ga-gz])([,']*)/.exec(src.slice(i));
      if (m && (m[2] !== 'z' || !m[1])) {
        i += m[0].length;
        let d = len() * brokenNext; brokenNext = 1;
        if (triplet > 0) { d *= tripRatio; triplet--; }
        d = Math.round(d);
        const note = { pos: cur.pos, dur: d };
        if (m[2] === 'z') note.rest = true;
        else {
          const up = m[2] >= 'a';
          const st = STEP[m[2].toUpperCase()];
          let oct = up ? 5 : 4;
          for (const q of m[3]) oct += q === "'" ? 1 : -1;
          let alt;
          if (m[1]) { alt = m[1] === '=' ? 0 : m[1][0] === '^' ? m[1].length : -m[1].length; accBar[st + ':' + oct] = alt; }
          else alt = accBar[st + ':' + oct] != null ? accBar[st + ':' + oct] : ka[st];
          // ABC 的中央 C 是 “C”（C4）；小写 c 为 C5
          note.step = st; note.oct = oct; note.alt = alt;
          note.midi = 12 * (oct + 1) + SEMI[st] + alt;
          if (lastNote && lastNote.tieStart && lastNote.midi === note.midi) note.tieStop = true;
        }
        cur.notes.push(note); cur.pos += d; lastNote = note.rest ? null : note;
        continue;
      }
      i++;
    }
    push();
    // 弱起与时值
    measures.forEach((mm) => { mm.time = mm.time || time; mm.len = Math.round(mm.time[0] * 48 / mm.time[1]); });
    const used0 = measures.length ? measures[0].notes.reduce((a, n) => a + n.dur, 0) : 0;
    const pickup = used0 > 0 && measures.length && used0 < measures[0].len ? used0 : 0;
    // 弱起小节的音符位置：右对齐到小节末尾
    if (pickup) { const off = measures[0].len - used0; measures[0].notes.forEach((n) => { n.pos += off; }); measures[0].chords.forEach((c) => { c.pos += off; }); }
    let incomplete = 0, chords = 0, lo = 999, hi = -1;
    measures.forEach((mm, k) => {
      const u = mm.notes.reduce((a, n) => a + n.dur, 0);
      const nextStartsSection = k + 1 >= measures.length || measures[k + 1].repStart || measures[k + 1].ending || mm.repEnd;
      const completesPickup = pickup && u + pickup === mm.len && (mm.repEnd || nextStartsSection || mm.ending);
      // 段落末尾的“补足弱起”小节、以及段落开头新的弱起，都属于正常写法
      const nextPickup = k + 1 < measures.length && u < mm.len && (mm.repEnd || measures[k + 1].repStart);
      // 相邻两个短小节加起来正好一小节（段落结尾 + 下一段弱起，或反复前后）也是正常写法
      const sumU = (q) => (q && q.notes.reduce((a, n) => a + n.dur, 0)) || 0;
      const pairsPrev = k > 0 && u < mm.len && u + sumU(measures[k - 1]) === mm.len;
      const pairsNext = k + 1 < measures.length && u < mm.len && u + sumU(measures[k + 1]) === mm.len;
      if (u !== mm.len && !(k === 0 && pickup) && !(k === measures.length - 1 && u < mm.len) && !completesPickup && !nextPickup && !pairsPrev && !pairsNext && !(mm.ending && u <= mm.len)) incomplete++;
      chords += mm.chords.length;
      mm.notes.forEach((n) => { if (!n.rest) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); } });
    });
    return {
      title: (head.T || '').split(';')[0].trim(), composer: (head.C || head.S || '').split(';')[0].trim(), rhythm: (head.R || '').trim(),
      key, time, pickup, measures, chordCount: chords, range: lo <= hi ? [lo, hi] : null, incomplete,
    };
  }
  function parseBook(text) {
    return text.split(/\n(?=X:)/).filter((t) => /^X:/m.test(t)).map((t) => { try { return parseTune(t); } catch (e) { return null; } }).filter(Boolean);
  }
  return { parseTune, parseBook, parseKey };
})();
if (typeof module !== 'undefined') module.exports = SRAbc;
