/* ===================================================================
 * 节奏练习器核心：拍号、节奏型、每格开关、循环（响 X 停 Y）、调度
 * 与界面无关，可在 Node 中测试。
 *
 * 模型：一小节 = 若干“拍”（beats），每拍分成 sub 格（1/2/3/4/6）。
 *   pattern[beat][slot] ∈ {0,1}：该格是否发声。
 *   swing ∈ [50,75]：sub=2 时反拍位置（%）；sub=4 时第 2、4 个十六分的位置。
 *   每个事件分类：'accent'（每小节第一个正拍）、'down'（其他正拍）、'sub'（细分格）。
 * =================================================================== */
const SRRhythm = (function () {
  'use strict';

  /* 拍号：beats 拍，每拍单位 unit（四分=4、八分=8、附点四分="4."）；groups 用于复拍子/不规则拍子 */
  const METERS = {
    '2/4': { beats: 2, unit: '4', label: '2/4' },
    '3/4': { beats: 3, unit: '4', label: '3/4' },
    '4/4': { beats: 4, unit: '4', label: '4/4' },
    '5/4': { beats: 5, unit: '4', label: '5/4' },
    '6/4': { beats: 6, unit: '4', label: '6/4' },
    '7/4': { beats: 7, unit: '4', label: '7/4' },
    '2/2': { beats: 2, unit: '2', label: '2/2（¢）' },
    '3/2': { beats: 3, unit: '2', label: '3/2' },
    '6/8': { beats: 2, unit: '4.', label: '6/8（2 拍，每拍 3 个八分）' },
    '9/8': { beats: 3, unit: '4.', label: '9/8' },
    '12/8': { beats: 4, unit: '4.', label: '12/8' },
    '3/8': { beats: 1, unit: '4.', label: '3/8（1 拍）' },
    '5/8': { beats: 2, unit: 'irr', groups: [3, 2], label: '5/8（3+2）' },
    '5/8b': { beats: 2, unit: 'irr', groups: [2, 3], label: '5/8（2+3）' },
    '7/8': { beats: 3, unit: 'irr', groups: [2, 2, 3], label: '7/8（2+2+3）' },
    '7/8b': { beats: 3, unit: 'irr', groups: [3, 2, 2], label: '7/8（3+2+2）' },
    '7/8c': { beats: 3, unit: 'irr', groups: [2, 3, 2], label: '7/8（2+3+2）' },
  };
  const METER_ORDER = ['2/4', '3/4', '4/4', '5/4', '6/4', '7/4', '2/2', '3/2', '6/8', '9/8', '12/8', '3/8', '5/8', '5/8b', '7/8', '7/8b', '7/8c'];

  /* BPM 的含义（每拍是什么音符） */
  function beatName(meterId) {
    const m = METERS[meterId];
    if (m.unit === '4') return '♩';
    if (m.unit === '2') return '𝅗𝅥';
    if (m.unit === '4.') return '♩.';
    return '♪';
  }
  /* 每拍时长（秒）。不规则拍子按八分音符计 BPM，每拍长度=组内八分个数 */
  function beatDurations(meterId, bpm) {
    const m = METERS[meterId];
    const q = 60 / bpm;
    if (m.unit === 'irr') return m.groups.map((g) => g * q);
    return Array(m.beats).fill(q);
  }
  /* 每拍默认细分数（不规则拍子 = 组内八分个数） */
  function naturalSub(meterId) {
    const m = METERS[meterId];
    if (m.unit === 'irr') return null; // 每拍不同
    if (m.unit === '4.') return 3;
    return 2;
  }
  function subsOf(meterId, sub) {
    const m = METERS[meterId];
    if (m.unit === 'irr') return m.groups.slice();
    return Array(m.beats).fill(sub);
  }

  /* ---------- 节奏型 ----------
   * kind:'grid'：按 sub 均分每拍，fill 决定哪些格响（'all' / 指定数组 / 函数）
   * kind:'bar'：整小节按十六分（或八分）网格给出 hits，仅适用于指定拍号 */
  const G = (s) => s.replace(/\s/g, '').split('').map((c) => (c === 'x' || c === 'X' ? 1 : 0));
  const STYLES = [
    // 基础
    { id: 'quarter', cat: '基础', name: '四分音符', desc: '每拍一下', sub: 1, fill: [1] },
    { id: 'eighth', cat: '基础', name: '八分音符', desc: '1 & 2 &', sub: 2, fill: [1, 1] },
    { id: 'triplet', cat: '基础', name: '八分三连音', desc: '1 trip let', sub: 3, fill: [1, 1, 1] },
    { id: 'sixteenth', cat: '基础', name: '十六分音符', desc: '1 e & a', sub: 4, fill: [1, 1, 1, 1] },
    { id: 'sextuplet', cat: '基础', name: '十六分三连音（六连音）', desc: '每拍 6 下', sub: 6, fill: [1, 1, 1, 1, 1, 1] },
    { id: 'compound', cat: '基础', name: '复拍子八分', desc: '6/8、12/8 每拍 3 个八分', sub: 3, fill: [1, 1, 1], meters: ['6/8', '9/8', '12/8', '3/8'] },
    // 摇摆
    { id: 'swing8', cat: '摇摆', name: 'Swing 八分', desc: '长-短，比例可调（默认约 2:1）', sub: 2, fill: [1, 1], swing: 67 },
    { id: 'shuffle', cat: '摇摆', name: 'Shuffle', desc: '三连音的第 1、3 个（严格 2:1）', sub: 3, fill: [1, 0, 1] },
    { id: 'swing16', cat: '摇摆', name: 'Swing 十六分', desc: '十六分的 e、a 延后（嘻哈、新灵魂乐常用）', sub: 4, fill: [1, 1, 1, 1], swing: 60 },
    { id: 'halftimeShuffle', cat: '摇摆', name: 'Half-time Shuffle', desc: '三连音 1、3 + 2、4 拍重击', sub: 3, fill: [1, 0, 1], meters: ['4/4'] },
    // 只响部分（内化训练）
    { id: 'backbeat', cat: '内化训练', name: '只响 2、4 拍', desc: '爵士 / 流行的反拍律动', sub: 1, fill: (b) => (b % 2 === 1 ? [1] : [0]) },
    { id: 'beat1', cat: '内化训练', name: '只响每小节第 1 拍', desc: '其余全靠自己', sub: 1, fill: (b) => (b === 0 ? [1] : [0]) },
    { id: 'offbeat', cat: '内化训练', name: '只响反拍（&）', desc: '雷鬼 / ska 反拍', sub: 2, fill: [0, 1] },
    { id: 'swingOff', cat: '内化训练', name: '只响 Swing 反拍', desc: '长-短里的“短”', sub: 2, fill: [0, 1], swing: 67 },
    { id: 'eOnly', cat: '内化训练', name: '只响 “e”', desc: '每拍第 2 个十六分', sub: 4, fill: [0, 1, 0, 0] },
    { id: 'aOnly', cat: '内化训练', name: '只响 “a”', desc: '每拍第 4 个十六分', sub: 4, fill: [0, 0, 0, 1] },
    { id: 'tripMid', cat: '内化训练', name: '只响三连音中间', desc: '“trip”', sub: 3, fill: [0, 1, 0] },
    // 切分
    { id: 'syncEighth', cat: '切分', name: '八分切分', desc: '1 & · & （拍内“短长短”）', sub: 2, kind: 'bar', meters: ['4/4'], grid: 8, hits: G('x.xx.xx.') },
    { id: 'charleston', cat: '切分', name: 'Charleston', desc: '1 + 2 的“&”', sub: 2, kind: 'bar', meters: ['4/4'], grid: 8, hits: G('x..x....') },
    { id: 'tresillo', cat: '切分', name: 'Tresillo（3+3+2）', desc: '1、2&、4（八分 3+3+2）', sub: 2, kind: 'bar', meters: ['4/4'], grid: 8, hits: G('x..x..x.') },
    { id: 'clave32', cat: '切分', name: 'Son clave 3-2', desc: '两小节：1、2&、4 | 2、3', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, bars: 2, hits: G('x.....x.....x.......x...x.......') },
    { id: 'clave23', cat: '切分', name: 'Son clave 2-3', desc: '两小节：2、3 | 1、2&、4', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, bars: 2, hits: G('....x...x.......x.....x.....x...') },
    { id: 'rumba32', cat: '切分', name: 'Rumba clave 3-2', desc: '1、2&、4& | 2、3（第三下比 son clave 晚半拍）', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, bars: 2, hits: G('x.....x.......x.....x...x.......') },
    { id: 'bossa', cat: '切分', name: 'Bossa nova', desc: '1、2&、4 | 2、3&（两小节）', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, bars: 2, hits: G('x.....x.....x.......x.....x.....') },
    { id: 'funk1', cat: '切分', name: '放克十六分 1', desc: '1、1a、2&、3e、4', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, hits: G('x..x..x...x...x.') },
    { id: 'funk2', cat: '切分', name: '放克十六分 2', desc: '“e”和“a”上的切分', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, hits: G('x.xx.x.x.xx.x.x.') },
    { id: 'reggaeton', cat: '切分', name: 'Dembow / Reggaeton', desc: '每拍正拍 + 1a、2&、3a、4&', sub: 4, kind: 'bar', meters: ['4/4'], grid: 16, hits: G('x..xx.x.x..xx.x.') },
    { id: 'afroBell', cat: '切分', name: '非洲 12/8 铃声型', desc: '标准 bell pattern', sub: 3, kind: 'bar', meters: ['12/8'], grid: 12, hits: G('x.x.xx.x.x.x') },
    { id: 'sambaPartido', cat: '切分', name: 'Partido alto', desc: '桑巴 / 巴西', sub: 4, kind: 'bar', meters: ['4/4', '2/4'], grid: 16, bars: 1, hits: G('.x.x..x..x.x..x.') },
    // 自定义
    { id: 'custom', cat: '自定义', name: '自定义', desc: '每拍每格自己设定', sub: 2, custom: true },
  ];
  const STYLE = {}; STYLES.forEach((s) => { STYLE[s.id] = s; });

  /* 由节奏型生成某拍号下的 pattern（可能多小节） */
  function styleSupports(style, meterId) {
    if (!style.meters) return true;
    return style.meters.includes(meterId);
  }
  function buildPattern(styleId, meterId, sub) {
    const st = STYLE[styleId] || STYLE.eighth;
    const m = METERS[meterId];
    if (st.kind === 'bar') {
      const bars = st.bars || 1;
      const out = [];
      const per = st.grid / m.beats; // 每拍格数
      for (let b = 0; b < bars; b++) {
        const bar = [];
        for (let k = 0; k < m.beats; k++) {
          const row = [];
          for (let j = 0; j < per; j++) row.push(st.hits[b * st.grid + k * per + j] || 0);
          bar.push(row);
        }
        out.push(bar);
      }
      return { bars: out, sub: per };
    }
    const subs = subsOf(meterId, sub || st.sub);
    const bar = subs.map((n, b) => {
      let f = typeof st.fill === 'function' ? st.fill(b) : st.fill;
      if (!f || st.custom) f = Array(n).fill(1);
      if (f.length !== n) { // 不规则拍子或手动改了细分：按比例放置
        const row = Array(n).fill(0);
        f.forEach((v, i) => { if (v) row[Math.min(n - 1, Math.round((i * n) / f.length))] = 1; });
        return row;
      }
      return f.slice();
    });
    if (styleId === 'halftimeShuffle') bar.forEach((r, i) => { if (i === 1 || i === 3) r[0] = 1; });
    return { bars: [bar], sub: sub || st.sub };
  }

  /* ---------- 循环：响 X 小节、停 Y 小节 ---------- */
  function cycleInfo(cfg, barIndex, progress) {
    if (!cfg.cycle) return { play: true, gain: 1, label: '播放中', cycleNo: 1, inPhase: barIndex + 1 };
    const X = cfg.playBars, Y = cfg.restBars, L = X + Y;
    const k = barIndex % L, cycleNo = Math.floor(barIndex / L) + 1;
    const play = k < X;
    let gain = play ? 1 : 0, label = play ? '播放中' : '静音中';
    if (play) {
      if (X === 1 && cfg.fadeOut && cfg.fadeIn) { gain = Math.max(0.06, 1 - Math.abs(progress - 0.5) * 1.88); label = '渐强 / 渐弱'; }
      else if (cfg.fadeOut && k === X - 1) { gain *= Math.max(0.06, 1 - progress); label = '渐弱'; }
      else if (cfg.fadeIn && k === 0) { gain *= 0.12 + 0.88 * progress; label = '渐强'; }
    }
    return { play, gain, label, cycleNo, inPhase: play ? k + 1 : k - X + 1 };
  }

  /* ---------- 一小节的事件（相对时间） ----------
   * 返回 [{t, beat, slot, kind, on}]，on=pattern 是否要求发声 */
  function barEvents(cfg, barIndex) {
    const durs = beatDurations(cfg.meter, cfg.bpm);
    const pat = cfg.pattern;
    const bar = pat[barIndex % pat.length];
    const evs = [];
    let t = 0;
    for (let b = 0; b < durs.length; b++) {
      const row = bar[b] || [1];
      const n = row.length;
      for (let j = 0; j < n; j++) {
        let frac = j / n;
        if (cfg.swing && cfg.swing !== 50) {
          const s = cfg.swing / 100;
          if (n === 2 && j === 1) frac = s;
          if (n === 4) { const half = Math.floor(j / 2), odd = j % 2; frac = half * 0.5 + (odd ? s * 0.5 : 0); }
        }
        const kind = j === 0 ? (b === 0 ? 'accent' : 'down') : 'sub';
        evs.push({ t: t + frac * durs[b], beat: b, slot: j, n, kind, on: !!row[j] });
      }
      t += durs[b];
    }
    return { evs, len: t };
  }

  return { METERS, METER_ORDER, STYLES, STYLE, beatName, beatDurations, naturalSub, subsOf, buildPattern, styleSupports, cycleInfo, barEvents };
})();
if (typeof module !== 'undefined') module.exports = SRRhythm;
