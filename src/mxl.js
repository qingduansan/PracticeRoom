/* ===================================================================
 * MusicXML（.xml / 解压后的 .mxl）→ 演奏训练用的简化乐谱
 *  只取第一个声部（旋律）：音符、休止、连线、三连音、调号、拍号、和弦（harmony）
 *  输出 song = { title, composer, key:{fifths,mode}, time:[n,d], measures:[{ notes:[], chords:[] }] }
 *  时值单位：四分音符 = 12（与视奏模块一致，可表示十六分与三连音）
 *  纯字符串解析，可在 Node 与浏览器中运行。
 * =================================================================== */
const SRMxl = (function () {
  'use strict';
  const STEP = { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 };
  const SEMI = [0, 2, 4, 5, 7, 9, 11];

  const tag = (s, name) => { const m = new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>').exec(s); return m ? m[1] : null; };
  const tags = (s, name) => { const out = [], re = new RegExp('<' + name + '(?:\\s[^>]*)?(?:/>|>([\\s\\S]*?)</' + name + '>)', 'g'); let m; while ((m = re.exec(s))) out.push({ all: m[0], inner: m[1] || '' }); return out; };
  const num = (s, name) => { const v = tag(s, name); return v == null ? null : +v; };
  const attr = (s, name) => { const m = new RegExp(name + '="([^"]*)"').exec(s); return m ? m[1] : null; };
  const unesc = (x) => String(x || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).trim();

  /* harmony kind → 本程序的和弦性质后缀 */
  const KIND = {
    major: '', minor: 'm', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'm7',
    'diminished-seventh': 'dim7', 'augmented-seventh': '7#5', 'half-diminished': 'm7b5', 'major-minor': 'm(maj7)', 'major-sixth': '6',
    'minor-sixth': 'm6', 'dominant-ninth': '9', 'major-ninth': 'maj9', 'minor-ninth': 'm9', 'dominant-11th': '9sus4', 'major-11th': 'maj9',
    'minor-11th': 'm11', 'dominant-13th': '13', 'major-13th': 'maj9', 'minor-13th': 'm9', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4',
    power: '5', none: null, other: '', 'augmented-ninth': '7#5', 'Neapolitan': '', 'Italian': '7', 'French': '7', 'German': '7', 'Tristan': 'm7b5', pedal: '',
  };
  const ACC = { '-2': 'bb', '-1': 'b', '0': '', '1': '#', '2': '##' };
  function harmonyName(h) {
    const step = tag(h, 'root-step'); if (!step) return null;
    const alt = num(h, 'root-alter') || 0;
    const kindEl = /<kind([^>]*)>([^<]*)<\/kind>|<kind([^>]*)\/>/.exec(h);
    let kind = kindEl ? (kindEl[2] || '').trim() : 'major';
    const ktext = kindEl ? attr(kindEl[1] || kindEl[3] || '', 'text') : null;
    if (kind === 'none') return 'N.C.';
    let q = KIND[kind]; if (q === undefined) q = '';
    // degree（如 add9、b9、#11）：只识别常见的几种
    const degs = tags(h, 'degree').map((d) => ({ v: num(d.inner, 'degree-value'), a: num(d.inner, 'degree-alter') || 0, t: (tag(d.inner, 'degree-type') || '').trim() }));
    degs.forEach((d) => {
      if (q === '7' && d.v === 9 && d.a === -1) q = '7b9';
      else if (q === '7' && d.v === 9 && d.a === 1) q = '7#9';
      else if (q === '7' && d.v === 11 && d.a === 1) q = '7#11';
      else if (q === '7' && d.v === 13 && d.a === -1) q = '7b13';
      else if (q === '7' && d.v === 5 && d.a === 1) q = '7#5';
      else if (q === '' && d.v === 9 && d.t === 'add') q = 'add9';
      else if (q === '7' && d.v === 4) q = '7sus4';
    });
    if (ktext && /^(ø|ø7)$/.test(ktext)) q = 'm7b5';
    let name = step + (ACC[alt] || '') + q;
    const bstep = tag(h, 'bass-step');
    if (bstep) name += '/' + bstep + (ACC[num(h, 'bass-alter') || 0] || '');
    return name;
  }

  /* 解析一份 MusicXML 文本 */
  function parse(xml) {
    if (!/<score-partwise/.test(xml)) throw new Error('只支持 score-partwise 格式');
    const title = unesc(tag(xml, 'movement-title') || tag(tag(xml, 'work') || '', 'work-title') || '');
    const composerM = /<creator[^>]*type="composer"[^>]*>([^<]*)<\/creator>/.exec(xml);
    const composer = unesc(composerM ? composerM[1] : '');
    const partM = /<part\s[^>]*>([\s\S]*?)<\/part>/.exec(xml);
    if (!partM) throw new Error('没有声部');
    const part = partM[1];
    let divisions = 1, key = { fifths: 0, mode: 'major' }, time = [4, 4], keySet = false, timeSet = false;
    const measures = [];
    const mre = /<measure\b([^>]*)>([\s\S]*?)<\/measure>/g;
    let mm, warn = [];
    while ((mm = mre.exec(part))) {
      const body = mm[2];
      const M = { notes: [], chords: [], len: 0 };
      // 属性
      const at = tag(body, 'attributes');
      if (at) {
        const d = num(at, 'divisions'); if (d) divisions = d;
        const k = tag(at, 'key'); if (k) { const f = num(k, 'fifths'); if (f != null) { if (!keySet || !measures.length) key = { fifths: f, mode: (tag(k, 'mode') || 'major').trim() }; else M.keyChange = { fifths: f, mode: (tag(k, 'mode') || 'major').trim() }; keySet = true; } }
        const tm = tag(at, 'time'); if (tm) { const b = num(tm, 'beats'), bt = num(tm, 'beat-type'); if (b && bt) { if (!timeSet || !measures.length) time = [b, bt]; else M.timeChange = [b, bt]; timeSet = true; } }
      }
      // 反复与结尾
      tags(body, 'barline').forEach((bl) => {
        const rep = /<repeat[^>]*direction="(forward|backward)"/.exec(bl.all);
        if (rep) { if (rep[1] === 'forward') M.repStart = true; else M.repEnd = true; }
        const en = /<ending[^>]*number="([^"]*)"[^>]*type="(start|stop|discontinue)"/.exec(bl.all);
        if (en && en[2] === 'start') M.ending = +String(en[1]).split(/[,\s]/)[0] || 1;
      });
      // 按出现顺序遍历 note / harmony / backup / forward（只取第一个 voice）
      const ire = /<(note|harmony|backup|forward)\b[^>]*>([\s\S]*?)<\/\1>|<(note|harmony|backup|forward)\b[^>]*\/>/g;
      let it, pos = 0, firstVoice = null, chordPos = 0;
      while ((it = ire.exec(body))) {
        const kind = it[1] || it[3], s = it[0];
        if (kind === 'backup') { pos -= (num(s, 'duration') || 0); continue; }
        if (kind === 'forward') { pos += (num(s, 'duration') || 0); continue; }
        if (kind === 'harmony') {
          const n = harmonyName(s);
          const off = num(s, 'offset') || 0;
          if (n) M.chords.push({ pos: Math.max(0, pos + off), name: n });
          continue;
        }
        // note
        const voice = (tag(s, 'voice') || '1').trim();
        if (firstVoice == null) firstVoice = voice;
        const isChordTone = /<chord\s*\/>/.test(s);
        const dur = num(s, 'duration') || 0;
        if (/<grace/.test(s)) continue;
        if (voice !== firstVoice) { if (!isChordTone) pos += dur; continue; }
        if (isChordTone) continue; // 只要旋律最高 / 第一个音
        const note = { pos, dur };
        if (/<rest/.test(s)) note.rest = true;
        else {
          const p = tag(s, 'pitch');
          if (p) {
            const st = STEP[(tag(p, 'step') || 'C').trim()], oc = num(p, 'octave'), al = num(p, 'alter') || 0;
            note.step = st; note.oct = oc; note.alt = Math.round(al);
            note.midi = 12 * (oc + 1) + SEMI[st] + note.alt;
          } else note.rest = true;
        }
        if (/<tie[^>]*type="start"/.test(s)) note.tieStart = true;
        if (/<tie[^>]*type="stop"/.test(s)) note.tieStop = true;
        const tm2 = tag(s, 'time-modification');
        if (tm2) { note.tupA = num(tm2, 'actual-notes'); note.tupN = num(tm2, 'normal-notes'); }
        note.type = (tag(s, 'type') || '').trim();
        note.dots = (s.match(/<dot\s*\/>/g) || []).length;
        M.notes.push(note);
        pos += dur;
      }
      // 时值换算为 1/12 四分音符单位
      const U = 12 / divisions;
      M.notes.forEach((n) => { n.pos = Math.round(n.pos * U); n.dur = Math.round(n.dur * U); });
      M.chords.forEach((c) => { c.pos = Math.round(c.pos * U); });
      M.time = M.timeChange || (measures.length ? measures[measures.length - 1].time : time);
      M.len = Math.round(M.time[0] * 48 / M.time[1]);
      measures.push(M);
    }
    if (!measures.length) throw new Error('没有小节');
    // 首小节若是弱起（实际时值短于拍号），记下
    const used0 = measures[0].notes.reduce((a, n) => Math.max(a, n.pos + n.dur), 0);
    const pickup = used0 > 0 && used0 < measures[0].len ? used0 : 0;
    // 质量检查
    let incomplete = 0, chords = 0;
    measures.forEach((m, i) => {
      const used = m.notes.reduce((a, n) => a + n.dur, 0);
      if (used !== m.len && !(i === 0 && pickup) && !(i === measures.length - 1 && used < m.len)) incomplete++;
      chords += m.chords.length;
    });
    if (incomplete) warn.push(`${incomplete} 个小节时值不完整`);
    // 音域
    let lo = 999, hi = -1;
    measures.forEach((m) => m.notes.forEach((n) => { if (!n.rest) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); } }));
    return { title, composer, key, time, pickup, measures, chordCount: chords, range: lo <= hi ? [lo, hi] : null, warn, incomplete };
  }

  /* 难度估计（1–5）：最小时值、跳进、临时记号、切分 */
  function difficulty(song) {
    let minDur = 99, leaps = 0, acc = 0, notes = 0, sync = 0, prev = null;
    const kf = song.key.fifths;
    const keyAlt = (st) => { const sh = [3, 0, 4, 1, 5, 2, 6], fl = [6, 2, 5, 1, 4, 0, 3]; if (kf > 0 && sh.slice(0, kf).includes(st)) return 1; if (kf < 0 && fl.slice(0, -kf).includes(st)) return -1; return 0; };
    song.measures.forEach((m) => m.notes.forEach((n) => {
      if (n.rest) return;
      notes++; if (n.dur > 0) minDur = Math.min(minDur, n.dur);
      if (prev != null && Math.abs(n.midi - prev) > 7) leaps++;
      if (n.alt !== keyAlt(n.step)) acc++;
      if (n.pos % 12 !== 0 && n.dur >= 12) sync++;
      prev = n.midi;
    }));
    if (!notes) return 1;
    let d = 1;
    if (minDur <= 6) d++; if (minDur <= 3) d++;
    if (leaps / notes > 0.08) d++;
    if (acc / notes > 0.06 || sync / notes > 0.08) d++;
    if (Math.abs(kf) >= 4) d++;
    return Math.max(1, Math.min(5, d));
  }

  return { parse, difficulty, harmonyName };
})();
if (typeof module !== 'undefined') module.exports = SRMxl;
