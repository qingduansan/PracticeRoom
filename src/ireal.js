/* ===================================================================
 * iReal Pro 歌单导入（irealb:// 链接）：解码、解析为小节与和弦，展开反复
 * 只把链接当作数据处理；结果保存在用户本机，不随程序分发。
 * 格式参考：github.com/realpro/ireal-format、github.com/pianosnake/ireal-reader（MIT）
 * =================================================================== */
const SRIReal = (function () {
  'use strict';

  /* 解扰：每 50 个字符一段，前 5 与后 5、第 10–24 与对称位置互换（最后不足 52 的尾段不处理） */
  function unscramble(s) {
    let r = '';
    while (s.length > 51) {
      const p = s.slice(0, 50); s = s.slice(50);
      const a = p.split('');
      for (let i = 0; i < 5; i++) { a[49 - i] = p[i]; a[i] = p[49 - i]; }
      for (let i = 10; i < 24; i++) { a[49 - i] = p[i]; a[i] = p[49 - i]; }
      r += a.join('');
    }
    return r + s;
  }

  /* 从任意文本（网页源码 / 粘贴的链接）中找出所有歌单 */
  function findPlaylists(text) {
    const out = [], seen = new Set();
    const re = /irealb(?:ook)?:\/\/[^"'\s<>]+/g;
    let m;
    while ((m = re.exec(text))) {
      let link = m[0].replace(/&amp;/g, '&');
      if (seen.has(link)) continue;
      seen.add(link);
      let d;
      try { d = decodeURIComponent(link.replace(/^irealb(?:ook)?:\/\//, '')); } catch (e) { continue; }
      const parts = d.split('===');
      let name = 'iReal 歌单';
      if (parts.length > 1 && !parts[parts.length - 1].includes('=')) name = parts.pop().trim() || name;
      const songs = parts.map(parseSongRecord).filter(Boolean);
      if (songs.length) out.push({ name, songs });
    }
    return out;
  }

  /* 一首歌：Title=Composer=Style?=Style=Key=Transpose=Music=CompStyle=BPM=Repeats（不同版本字段略有差异） */
  function parseSongRecord(rec) {
    const f = rec.split('=');
    const mi = f.findIndex((x) => x.startsWith('1r34LbKcu7'));
    if (mi < 0) return null;
    const title = (f[0] || '').trim();
    const composer = fixComposer(f[1] || '');
    // 风格与调在“音乐”字段之前：取最后两个非空字段
    const before = f.slice(2, mi).filter((x) => x !== '');
    const key = before.length ? before[before.length - 1] : 'C';
    const style = before.length >= 2 ? before[before.length - 2] : (before[0] || '');
    const after = f.slice(mi + 1);
    const bpm = +after.find((x) => /^\d{2,3}$/.test(x) && +x >= 40 && +x <= 400) || 0;
    const music = unscramble(f[mi].slice('1r34LbKcu7'.length));
    return { title, composer, style, key, bpm, music };
  }
  function fixComposer(c) {
    c = c.trim();
    // iReal 存成“姓 名”，显示为“名 姓”
    const p = c.split(' ');
    if (p.length === 2 && !/[,&]/.test(c)) return p[1] + ' ' + p[0];
    return c;
  }

  /* ---------- 和弦写法转换：iReal → 本程序 ---------- */
  const QMAP = [
    ['^7', 'maj7'], ['^9', 'maj9'], ['^13', 'maj9'], ['^7#11', 'maj7'], ['^7#5', 'maj7'], ['^', 'maj7'],
    ['-^7', 'm(maj7)'], ['-^9', 'm(maj7)'], ['-7b5', 'm7b5'], ['-#5', 'm'], ['-69', 'm6'], ['-6', 'm6'], ['-7', 'm7'], ['-9', 'm9'], ['-11', 'm11'], ['-b6', 'm'], ['-', 'm'],
    ['h7', 'm7b5'], ['h9', 'm7b5'], ['h', 'm7b5'], ['o7', 'dim7'], ['o', 'dim'],
    ['69', '6/9'], ['6', '6'], ['2', 'add9'], ['add9', 'add9'],
    ['7b9sus', '7sus4'], ['7susadd3', '7sus4'], ['9sus', '9sus4'], ['13sus', '9sus4'], ['7sus', '7sus4'], ['sus', 'sus4'],
    ['7alt', '7alt'], ['7b9b13', '7b9'], ['7b9#11', '7b9'], ['7b9#9', '7alt'], ['7#9b13', '7alt'], ['7#9#5', '7alt'], ['7#9b5', '7alt'], ['7b9b5', '7b9'], ['7b9#5', '7alt'],
    ['7#9#11', '7#9'], ['7#9', '7#9'], ['7b9', '7b9'], ['7#11', '7#11'], ['7b13', '7b13'], ['7#5', '7#5'], ['7b5', '7#11'], ['9#11', '7#11'], ['9#5', '7#5'], ['9b5', '7#11'],
    ['13#11', '7#11'], ['13b9', '7b9'], ['13#9', '7#9'], ['13', '13'], ['11', '9sus4'], ['9', '9'], ['7', '7'], ['5', '5'], ['+', 'aug'], ['', ''],
  ];
  function convChord(tok) {
    const m = /^([A-G][b#]?)([^/]*)(?:\/([A-G][b#]?))?$/.exec(tok);
    if (!m) return null;
    let q = m[2];
    let out = null;
    for (const [a, b] of QMAP) if (q === a) { out = b; break; }
    if (out == null) {
      // 不认识的：从左往右取最长可识别前缀
      for (const [a, b] of QMAP) if (a && q.startsWith(a)) { out = b; break; }
      if (out == null) out = '';
    }
    return m[1] + out + (m[3] ? '/' + m[3] : '');
  }

  /* ---------- 解析音乐字符串为小节 ----------
   * 记号：| 小节线  [ ] 双线  { } 反复  Z 结束  *A 段落  T44 拍号  N1/N2 结尾  x 重复上一小节  r 重复前两小节
   *       n N.C.   p 斜线（沿用）  s/l 小字/大字  Kcl 重复上一小节（= x）  XyQ 空格  LZ 小节线  Y 换行  Q 尾声  S 段落记号
   *       (…) 替代和弦（忽略）  <…> 注释（忽略）  W 隐形和弦（沿用） */
  function parseMusic(music) {
    let s = music.replace(/XyQ/g, ' ').replace(/LZ/g, '|').replace(/Kcl/g, '| x ').replace(/<[^>]*>/g, ' ').replace(/\([^)]*\)/g, ' ');
    const bars = [];
    let cur = null, time = [4, 4], section = null, ending = 0, repStart = -1;
    const repeats = [];
    let lastChords = [];
    const newBar = () => { cur = { chords: [], section: null, ending: ending, time: time.slice(), repStart: false, repEnd: false, final: false, slash: 0 }; };
    const close = () => {
      if (!cur) return;
      if (cur.chords.length || cur.copy || cur.slash) {
        bars.push(cur);
      }
      cur = null;
    };
    newBar();
    let i = 0;
    const tokRe = /^([A-G][b#]?[^\s|\[\]{}Z,*TNxrnpslYQSUW()<>f]*?(?:\/[A-G][b#]?)?)(?=[\s|\[\]{}Z,*TNxrnpslYQSUW()<>]|$)/;
    while (i < s.length) {
      const c = s[i];
      const rest = s.slice(i);
      if (c === ' ' || c === ',' || c === 'Y' || c === 's' || c === 'l' || c === 'f' || c === 'U') { i++; continue; }
      if (c === '|') { close(); newBar(); i++; continue; }
      if (c === '[' || c === ']') { close(); newBar(); i++; continue; }
      if (c === '{') { close(); newBar(); cur.repStart = true; i++; continue; }
      if (c === '}') { if (cur && (cur.chords.length || cur.copy)) cur.repEnd = true; else if (bars.length) bars[bars.length - 1].repEnd = true; close(); newBar(); ending = 0; i++; continue; }
      if (c === 'Z') { if (cur && (cur.chords.length || cur.copy)) cur.final = true; else if (bars.length) bars[bars.length - 1].final = true; close(); newBar(); i++; continue; }
      if (c === '*' && /^\*[A-Za-z]/.test(rest)) { section = rest[1] === 'i' ? 'Intro' : rest[1] === 'v' ? 'Verse' : rest[1].toUpperCase(); cur.section = section; i += 2; continue; }
      if (c === 'T' && /^T\d\d/.test(rest)) {
        const a = +rest[1], b = +rest[2];
        time = rest.slice(1, 3) === '12' ? [12, 8] : [a, b];
        cur.time = time.slice(); i += 3; continue;
      }
      if (c === 'N' && /^N[0-9]/.test(rest)) { ending = +rest[1]; cur.ending = ending; i += 2; continue; }
      if (c === 'x') { cur.copy = 1; i++; continue; }
      if (c === 'r') { // 重复前两小节
        close();
        const a = bars.slice(-2).map((b) => Object.assign({}, b, { section: null, repStart: false, repEnd: false, final: false }));
        a.forEach((b) => bars.push(b));
        newBar(); i++; continue;
      }
      if (c === 'n') { cur.chords.push('N.C.'); lastChords = ['N.C.']; i++; continue; }
      if (c === 'p' || c === 'W') { cur.slash++; i++; continue; }
      if (c === 'Q' || c === 'S') { i++; continue; }
      const m = tokRe.exec(rest);
      if (m && m[1]) {
        const cv = convChord(m[1]);
        if (cv) { cur.chords.push(cv); }
        i += m[1].length; continue;
      }
      i++;
    }
    close();
    // 处理“重复上一小节”与斜线
    let prev = null;
    bars.forEach((b) => {
      if (b.copy && !b.chords.length && prev) b.chords = prev.chords.slice();
      if (!b.chords.length && prev) b.chords = [prev.chords[prev.chords.length - 1]];
      prev = b;
    });
    return { bars: bars.filter((b) => b.chords.length), time };
  }

  /* 展开反复与第一、第二结尾，得到实际演奏顺序 */
  function expand(bars) {
    const out = [];
    let i = 0, guard = 0;
    while (i < bars.length && guard++ < 2000) {
      const b = bars[i];
      if (b.repStart) {
        // 找到对应的反复结束
        let j = i, depth = 0;
        for (; j < bars.length; j++) { if (bars[j].repEnd) break; }
        const end = Math.min(j, bars.length - 1);
        // 第一结尾范围：end 之前的 ending===1 小节；第二结尾：end 之后紧跟的 ending===2 小节
        const body = bars.slice(i, end + 1);
        const firstEndStart = body.findIndex((x) => x.ending === 1);
        const pass1 = body;
        const pass2 = firstEndStart >= 0 ? body.slice(0, firstEndStart) : body;
        pass1.forEach((x) => out.push(x));
        pass2.forEach((x, k) => out.push(Object.assign({}, x, { section: k === 0 ? x.section : null })));
        i = end + 1;
        // 跳过第二结尾标记本身（它已经在后面，按顺序继续即可）
        void depth;
        continue;
      }
      out.push(b);
      i++;
    }
    return out;
  }

  /* iReal 风格名 → 伴奏风格 */
  function mapStyle(st) {
    const s = (st || '').toLowerCase();
    if (/waltz|3\/4/.test(s)) return 'waltz';
    if (/bossa|samba|brazil|choro|baião|baiao|partido|frevo/.test(s)) return 'bossa';
    if (/latin|salsa|mambo|cha|rumba|son|bolero|afro|cuban|merengue|tango/.test(s)) return 'latin';
    if (/funk|r&b|soul|gospel|hip|disco|16/.test(s)) return 'funk';
    if (/reggae|ska|calypso/.test(s)) return 'reggae';
    if (/shuffle|blues/.test(s)) return 'shuffle';
    if (/ballad|slow/.test(s)) return 'ballad';
    if (/rock|pop|country|folk|bluegrass|even 8|8th|ecm|march/.test(s)) return 'rock';
    return 'swing';
  }
  function defaultBpm(style, st) {
    const s = (st || '').toLowerCase();
    if (/up tempo|uptempo|fast/.test(s)) return 220;
    if (/medium up/.test(s)) return 180;
    if (/medium slow/.test(s)) return 100;
    if (/medium/.test(s)) return 140;
    if (/slow|ballad/.test(s)) return 66;
    return ({ swing: 140, bossa: 130, latin: 110, funk: 96, reggae: 76, shuffle: 110, ballad: 66, rock: 116, waltz: 150 })[style] || 120;
  }

  /* 一首歌 → 本程序的和弦谱文本（每小节一个 | … |，每行 4 小节） */
  function toChart(song) {
    const p = parseMusic(song.music);
    const played = expand(p.bars);
    const lines = [];
    let line = [];
    let lastSec = null;
    played.forEach((b, k) => {
      let cell = '';
      if (b.section && b.section !== lastSec) { cell += `[${b.section}] `; lastSec = b.section; }
      cell += b.chords.join(' ');
      line.push(cell);
      if (line.length === 4) { lines.push('| ' + line.join(' | ') + ' |'); line = []; }
      void k;
    });
    if (line.length) lines.push('| ' + line.join(' | ') + ' |');
    const style = p.time[0] === 3 ? 'waltz' : mapStyle(song.style);
    return { chart: lines.join('\n'), bars: played.length, style, bpm: song.bpm || defaultBpm(style, song.style), meter: p.time, rawBars: p.bars.length };
  }

  return { findPlaylists, parseSongRecord, parseMusic, expand, toChart, convChord, unscramble, mapStyle };
})();
if (typeof module !== 'undefined') module.exports = SRIReal;
