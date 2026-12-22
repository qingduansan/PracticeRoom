// 批量读取 .mxl / .musicxml / .xml，生成本机曲库 JSON（不进入源码，不进入程序包）
// 用法：node tools/import_mxl.js <文件夹> <输出.json>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const M = require('../src/mxl.js');

/* 最小 zip 读取（只用 Node 自带 zlib）：读中央目录，取出第一个乐谱 xml */
function unzipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('不是 zip');
  const n = buf.readUInt16LE(eocd + 10); let off = buf.readUInt32LE(eocd + 16);
  const out = {};
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) break;
    const method = buf.readUInt16LE(off + 10), csize = buf.readUInt32LE(off + 20);
    const nlen = buf.readUInt16LE(off + 28), xlen = buf.readUInt16LE(off + 30), clen = buf.readUInt16LE(off + 32);
    const lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nlen);
    const lnl = buf.readUInt16LE(lho + 26), lxl = buf.readUInt16LE(lho + 28);
    const data = buf.subarray(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + csize);
    out[name] = () => (method === 0 ? data : zlib.inflateRawSync(data));
    off += 46 + nlen + xlen + clen;
  }
  return out;
}
function readScore(file) {
  const buf = fs.readFileSync(file);
  if (buf.readUInt32LE(0) !== 0x04034b50) return buf.toString('utf8');
  const z = unzipEntries(buf);
  let main = null;
  if (z['META-INF/container.xml']) { const c = z['META-INF/container.xml']().toString('utf8'); const m = /full-path="([^"]+)"/.exec(c); if (m) main = m[1]; }
  if (!main || !z[main]) main = Object.keys(z).find((k) => /\.(xml|musicxml)$/i.test(k) && !k.startsWith('META-INF'));
  if (!main) throw new Error('zip 里没有乐谱');
  return z[main]().toString('utf8');
}

const [dir, out] = process.argv.slice(2);
const files = fs.readdirSync(dir).filter((f) => /\.(mxl|musicxml|xml)(\.\d+)?$/i.test(f));
const songs = [], seen = new Map(), stat = { files: files.length, dup: 0, err: 0, ok: 0, noChords: 0, incomplete: 0, multiTime: 0 };
const errs = {};
for (const f of files) {
  let xml, s;
  try { xml = readScore(path.join(dir, f)); s = M.parse(xml); } catch (e) { stat.err++; errs[e.message] = (errs[e.message] || 0) + 1; continue; }
  // 文件名形如“作者 - 曲名.mxl”；乐谱内无曲名时用文件名
  const base = f.replace(/\.(mxl|musicxml|xml)(\.\d+)?$/i, '');
  const dash = base.lastIndexOf(' - ');
  if (!s.title) s.title = dash > 0 ? base.slice(dash + 3) : base;
  if (!s.composer && dash > 0) s.composer = base.slice(0, dash);
  // 去重：同一曲名 + 作者 + 小节数 + 首两小节音高
  const sig = (s.title + '|' + s.composer).toLowerCase() + '|' + s.measures.length + '|' + s.measures.slice(0, 2).map((m) => m.notes.map((n) => n.midi || 0).join(',')).join(';');
  if (seen.has(sig)) { stat.dup++; continue; }
  seen.set(sig, 1);
  if (!s.chordCount) stat.noChords++;
  if (s.incomplete) stat.incomplete++;
  if (s.measures.some((m) => m.timeChange)) stat.multiTime++;
  s.difficulty = M.difficulty(s);
  s.file = f;
  // 压缩体积：只保留需要的字段
  s.measures = s.measures.map((m) => {
    const o = { n: m.notes.map((n) => n.rest ? [n.pos, n.dur] : [n.pos, n.dur, n.midi, n.step, n.oct, n.alt, (n.tieStart ? 1 : 0) | (n.tieStop ? 2 : 0), n.tupA || 0, n.tupN || 0]), c: m.chords.map((c) => [c.pos, c.name]) };
    if (m.timeChange) o.t = m.timeChange;
    if (m.keyChange) o.k = m.keyChange;
    if (m.repStart) o.rs = 1; if (m.repEnd) o.re = 1; if (m.ending) o.e = m.ending;
    return o;
  });
  delete s.warn;
  songs.push(s);
  stat.ok++;
}
fs.writeFileSync(out, JSON.stringify({ source: path.basename(dir), imported: Date.now(), songs }));
console.log(JSON.stringify(stat), 'errors:', JSON.stringify(errs));
console.log('output', (fs.statSync(out).size / 1024 / 1024).toFixed(1) + 'MB');
