// 内置曲集：Nottingham Music Database（经 jukedeck 整理，GPL-3.0）→ src/folk_tunes.js
const fs = require('fs'), path = require('path');
const A = require('../src/abc.js'), M = require('../src/mxl.js');
const dir = process.argv[2];
const BOOK = { ashover: 'Ashover 曲集', hpps: '角笛舞曲 Hornpipes', jigs: '吉格 Jigs', morris: '莫里斯舞曲 Morris', playford: 'Playford 舞曲', 'reelsa-c': '里尔 Reels', 'reelsd-g': '里尔 Reels', 'reelsh-l': '里尔 Reels', 'reelsm-q': '里尔 Reels', 'reelsr-t': '里尔 Reels', 'reelsu-z': '里尔 Reels', slip: '滑步吉格 Slip Jigs', waltzes: '华尔兹 Waltzes', xmas: '圣诞歌 Christmas' };
const songs = [];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.abc')).sort()) {
  A.parseBook(fs.readFileSync(path.join(dir, f), 'utf8')).forEach((s) => {
    s.book = BOOK[f.replace('.abc', '')] || f;
    s.difficulty = M.difficulty(s);
    s.measures = s.measures.map((m) => {
      const o = { n: m.notes.map((n) => n.rest ? [n.pos, n.dur] : [n.pos, n.dur, n.midi, n.step, n.oct, n.alt, (n.tieStart ? 1 : 0) | (n.tieStop ? 2 : 0), 0, 0]), c: m.chords.map((c) => [c.pos, c.name]) };
      if (m.timeChange) o.t = m.timeChange; if (m.keyChange) o.k = m.keyChange;
      if (m.repStart) o.rs = 1; if (m.repEnd) o.re = 1; if (m.ending) o.e = m.ending;
      return o;
    });
    songs.push(s);
  });
}
const out = path.join(__dirname, '..', 'src', 'folk_tunes.js');
fs.writeFileSync(out, '/* 内置曲集：Nottingham Music Database（传统曲，公有领域），整理版来自 github.com/jukedeck/nottingham-dataset（GPL-3.0）。 */\nconst SR_FOLK = ' + JSON.stringify({ name: 'Nottingham 传统曲集', license: 'GPL-3.0', songs }) + ';\n');
console.log('folk', songs.length, (fs.statSync(out).size / 1024).toFixed(0) + 'KB');
