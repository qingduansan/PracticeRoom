// 给本机曲库（Wikifonia 等）打风格标签。依据从强到弱：
//  1) 与 iReal 曲库同名曲 → 用其风格（可信度：高）
//  2) 乐谱中的速度 / 风格文字（swing、rock、bossa、ballad、waltz、foxtrot、hymn…）（高）
//  3) 曲名 / 作者里的线索（赞美诗、圣诞、传统、拉丁语系歌词等）（中）
//  4) 音乐特征：拍号、和弦用语（七、九和弦比例）、切分、速度（低，标为“推测”）
// 用法：node tools/classify_style.js <曲库.json> <iReal 网页> <Wikifonia 文件夹>
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const I = require('../src/ireal.js');
const [libFile, irealFile, dir] = process.argv.slice(2);
const lib = JSON.parse(fs.readFileSync(libFile, 'utf8'));

const STYLES = ['爵士', '爵士抒情', '拉丁 / 巴西', '流行', '摇滚', '流行抒情', '乡村 / 民谣', '布鲁斯', '灵魂 / R&B', '圣诗 / 福音', '圣诞', '华尔兹', '影视 / 音乐剧', '传统 / 民歌', '古典', '儿歌', '其他'];

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)/g, '').replace(/^(the|a|an) /, '').replace(/[^a-z0-9]+/g, ' ').trim();
function fromIReal(style, list) {
  const s = (style || '').toLowerCase();
  if (/bossa|samba|latin|bolero|salsa|cha|mambo|rumba|tango|choro|baiao|afro|merengue|son\b/.test(s) || /brazil|latin/i.test(list)) return '拉丁 / 巴西';
  if (/waltz/.test(s)) return /jazz/i.test(list) ? '爵士' : '华尔兹';
  if (/funk|soul|r&b|rnb|disco|gospel|motown/.test(s)) return '灵魂 / R&B';
  if (/blues|shuffle/.test(s) && !/swing/.test(s)) return '布鲁斯';
  if (/country|bluegrass|folk|cowboy/.test(s) || /country/i.test(list)) return '乡村 / 民谣';
  if (/rock/.test(s) && !/ballad/.test(s)) return '摇滚';
  if (/ballad/.test(s)) return /jazz/i.test(list) ? '爵士抒情' : '流行抒情';
  if (/swing|bop|jazz|two-beat|dixie/.test(s)) return '爵士';
  if (/pop|even 8|8th/.test(s)) return '流行';
  return /jazz/i.test(list) ? '爵士' : /pop/i.test(list) ? '流行' : null;
}
const ir = {};
I.findPlaylists(fs.readFileSync(irealFile, 'utf8')).forEach((pl) => pl.songs.forEach((s) => { const k = norm(s.title); if (!ir[k]) ir[k] = fromIReal(s.style, pl.name); }));

/* 读取原 mxl 里的文字标注（words / rights / 歌词语言） */
function unzip(buf) {
  if (buf.readUInt32LE(0) !== 0x04034b50) return buf.toString('utf8');
  let e = -1; for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  const n = buf.readUInt16LE(e + 10); let off = buf.readUInt32LE(e + 16);
  for (let k = 0; k < n; k++) {
    const m = buf.readUInt16LE(off + 10), cs = buf.readUInt32LE(off + 20), nl = buf.readUInt16LE(off + 28), xl = buf.readUInt16LE(off + 30), cl = buf.readUInt16LE(off + 32), lho = buf.readUInt32LE(off + 42);
    const name = buf.toString('utf8', off + 46, off + 46 + nl); off += 46 + nl + xl + cl;
    if (name.startsWith('META') || !/xml$/i.test(name)) continue;
    const ln = buf.readUInt16LE(lho + 26), lx = buf.readUInt16LE(lho + 28);
    const d = buf.subarray(lho + 30 + ln + lx, lho + 30 + ln + lx + cs);
    return (m === 0 ? d : zlib.inflateRawSync(d)).toString('utf8');
  }
  return '';
}
const RULES = [
  [/\b(bossa|samba|bolero|salsa|cha[- ]cha|mambo|rumba|tango|cumbia|merengue|beguine|latin|guaracha|son montuno|habanera)\b/, '拉丁 / 巴西'],
  [/\b(gospel|hymn|hymnal|psalm|worship|praise|chorale)\b/, '圣诗 / 福音'],
  [/\b(swing|swingin|bebop|bop|dixieland|two[- ]beat|jazz|medium swing|up tempo)\b/, '爵士'],
  [/\b(rock|rockabilly|hard rock|rock'n'roll|rock and roll|heavy)\b/, '摇滚'],
  [/\b(country|bluegrass|cowboy|western|folk|celtic|irish|scottish)\b/, '乡村 / 民谣'],
  [/\b(blues|boogie|shuffle)\b/, '布鲁斯'],
  [/\b(funk|funky|soul|r&b|motown|disco)\b/, '灵魂 / R&B'],
  [/\b(waltz|valse|vals|walzer)\b/, '华尔兹'],
  [/\b(ballad|balada)\b/, '流行抒情'],
  [/\b(march|marcia|ragtime|rag|polka|foxtrot|fox trot|one[- ]step|charleston)\b/, '传统 / 民歌'],
];
const TITLE_RULES = [
  [/\b(christmas|noel|jingle|santa|silent night|holy night|adeste|navidad|weihnacht|winter wonderland|sleigh|reindeer|mistletoe|carol|away in a manger|joy to the world|o come|hark|deck the|we three kings|feliz navidad)\b/, '圣诞'],
  [/\b(jesus|lord|god|christ|holy|glory|hallelujah|alleluia|amazing grace|savior|saviour|praise|heaven|gospel|psalm|hosanna|amen|blessed|cross|calvary|spirit|zion|kingdom|redeem|worship|ave maria|mighty fortress)\b/, '圣诗 / 福音'],
  [/\b(theme from|from the (movie|film|musical|motion picture)|soundtrack|main title|love theme|overture|(tv|movie|film) theme|\btheme\b$)/, '影视 / 音乐剧'],
  [/\b(twinkle|nursery|lullaby|alphabet|abc song|itsy|bitsy|baa baa|old macdonald|happy birthday|row row|wheels on the bus|kinderlied)\b/, '儿歌'],
];
const CLASSICAL = /\b(bach|mozart|beethoven|chopin|schubert|brahms|handel|haendel|vivaldi|tchaikovsky|tschaikowsky|dvorak|grieg|satie|debussy|liszt|schumann|mendelssohn|haydn|verdi|puccini|bizet|offenbach|strauss|elgar|pachelbel|albinoni|faure|ravel|rachmaninoff|saint-saens|rossini|wagner|purcell|telemann|boccherini|delibes|massenet)\b/;
const TRAD = /\b(traditional|trad\.?|anonymous|anon\.?|folk ?song|folksong|unknown|volkslied|spiritual|negro spiritual)\b/;
const ROCK = /\b(beatles|lennon|mccartney|rolling stones|jagger|led zeppelin|jimmy page|robert plant|black sabbath|iommi|osbourne|deep purple|queen|freddie mercury|brian may|eagles|henley|glenn frey|don felder|pink floyd|roger waters|gilmour|ac\/dc|guns n|metallica|nirvana|cobain|u2|bono|oasis|gallagher|radiohead|springsteen|bob dylan|bowie|clapton|hendrix|santana|bon jovi|aerosmith|van halen|toto|journey|dire straits|knopfler|the police|green day|foo fighters|coldplay|muse|kinks|the who|townshend|the doors|jim morrison|scorpions|bryan adams|tom petty|creedence|fogerty|lynyrd|zz top|status quo|iron maiden|judas priest|def leppard|jethro tull|chuck berry|buddy holly|elvis|little richard|jerry lee)\b/;
const POPART = /\b(abba|benny andersson|ulvaeus|madonna|michael jackson|whitney|mariah|celine|adele|epworth|taylor swift|elton john|bernie taupin|billy joel|stevie wonder|lionel richie|george michael|phil collins|sting|a-ha|bee gees|gibb|carpenters|burt bacharach|hal david|carole king|james taylor|paul simon|garfunkel|beyonce|rihanna|bruno mars|ed sheeran|lady gaga|katy perry|britney|backstreet|westlife|spice girls|robbie williams|norah jones|enya|shakira|ricky martin|julio iglesias|maroon 5|coldplay|lady antebellum|barry manilow|neil diamond|neil sedaka|paul anka|richard marx|michael bolton|kenny g|sade|toni braxton|alicia keys|john legend|sam smith|justin bieber|one direction|take that|duran duran|depeche mode|pet shop boys|eurythmics|tears for fears|culture club|wham|roxette|ace of base|cranberries|alanis|sheryl crow|dido)\b/;
const LATIN = /\b(jobim|vinicius|moraes|gilberto|bonfa|menescal|boscoli|djavan|caetano|veloso|chico buarque|buarque|ary barroso|barroso|pixinguinha|zequinha|piazzolla|gardel|lecuona|consuelo|velazquez|manzanero|tito puente|perez prado|quintanilla|selena|gloria estefan|juan luis guerra|marcos valle|edu lobo|baden powell|toninho horta|ivan lins|milton nascimento|egberto)\b/;
const SHOW = /\b(rodgers|hammerstein|lloyd webber|sondheim|loewe|bernstein|schonberg|menken|john williams|morricone|hans zimmer|mancini|barry|legrand|rota|jarre|horner|shore|elfman)\b/;
const JAZZ_COMPOSERS = /\b(ellington|strayhorn|monk|parker|gillespie|coltrane|rollins|davis|mingus|silver|golson|shorter|hancock|corea|evans|jobim|brubeck|desmond|basie|waller|carmichael|gershwin|porter|kern|arlen|berlin|youmans|van heusen|styne|mercer|kosma|mandel|rodgers|hart|warren|dubin|mchugh|fields|young|washington|burke|johnson|donaldson|kahn|whiting|dietz|schwartz|duke|wilder|legrand|bacharach|sinatra)\b/;

/* 音乐特征推测 */
function features(s) {
  let chords = 0, ext = 0, triad = 0, notes = 0, sync = 0, short = 0;
  s.measures.forEach((m) => {
    m.c.forEach(([, n]) => { chords++; if (/(7|9|11|13|maj|m7b5|dim7|ø|alt|6)/.test(n.replace(/^[A-G][#b]?/, ''))) ext++; else triad++; });
    m.n.forEach((a) => { if (a.length < 3) return; notes++; if (a[0] % 12 !== 0 && a[1] >= 12) sync++; if (a[1] <= 3) short++; });
  });
  return { chords, extRatio: chords ? ext / chords : 0, syncRatio: notes ? sync / notes : 0, shortRatio: notes ? short / notes : 0 };
}
function guess(s, text) {
  const t = s.time.join('/'), f = features(s), comp = (s.composer || '').toLowerCase(), title = (s.title || '').toLowerCase();
  if (CLASSICAL.test(comp)) return ['古典', '作者'];
  if (SHOW.test(comp)) return ['影视 / 音乐剧', '作者'];
  if (TRAD.test(comp) || TRAD.test(text)) return ['传统 / 民歌', '作者'];
  if (ROCK.test(comp)) return ['摇滚', '作者'];
  if (POPART.test(comp)) return [f.extRatio > 0.45 ? '流行抒情' : '流行', '作者'];
  if (t === '3/4' || t === '6/4' || t === '9/8') return [f.extRatio > 0.45 ? '爵士' : '华尔兹', '推测'];
  if (t === '12/8' || t === '6/8') return [f.extRatio > 0.4 ? '布鲁斯' : '流行抒情', '推测'];
  if (f.extRatio > 0.5 || (JAZZ_COMPOSERS.test(comp) && f.extRatio > 0.3)) return ['爵士', '推测'];
  if (f.syncRatio > 0.18 && f.extRatio < 0.35) return ['流行', '推测'];
  if (t === '2/2' && f.extRatio > 0.3) return ['爵士', '推测'];
  return ['流行', '推测'];
}

const stat = {}, src = {};
for (const s of lib.songs) {
  let tag = null, how = null;
  const m = ir[norm(s.title)];
  if (m) { tag = m; how = 'iReal'; }
  let text = '';
  if (s.file && dir) { try { const x = unzip(fs.readFileSync(path.join(dir, s.file))); text = [...x.matchAll(/<words[^>]*>([^<]{2,60})<\/words>/g)].map((q) => q[1]).join(' ').toLowerCase(); } catch (e) { /* */ } }
  const tt = (s.title || '').toLowerCase();
  if (!tag) for (const [re, st] of TITLE_RULES) if (re.test(tt)) { tag = st; how = '曲名'; break; }
  if (!tag) { const cp = (s.composer || '').toLowerCase();
    if (LATIN.test(cp)) { tag = '拉丁 / 巴西'; how = '作者'; }
    else if (ROCK.test(cp)) { tag = '摇滚'; how = '作者'; }
    else if (POPART.test(cp)) { tag = features(s).extRatio > 0.45 ? '流行抒情' : '流行'; how = '作者'; } }
  if (!tag) for (const [re, st] of RULES) if (re.test(text)) { tag = st; how = '乐谱标注'; break; }
  if (!tag) { const g = guess(s, text); tag = g[0]; how = g[1]; }
  s.genre = tag; s.genreSrc = how;
  stat[tag] = (stat[tag] || 0) + 1; src[how] = (src[how] || 0) + 1;
}
fs.writeFileSync(libFile, JSON.stringify(lib));
console.log('by genre', JSON.stringify(Object.entries(stat).sort((a, b) => b[1] - a[1])));
console.log('by evidence', JSON.stringify(src));
