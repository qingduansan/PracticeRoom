/* ===================================================================
 * 演奏训练：曲库（内置 Nottingham + 本机导入的曲谱）、曲谱页（五线谱 + 伴奏 + 节拍器）
 * 本机曲库存于 IndexedDB 'srperf'，不进入程序包。
 * =================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sh = () => window.__srShared;
  const P = SRPlay, BA = SRBandAudio, B = SRBand;
  const LS = 'srgen.perform.v1';

  /* ---------- 设置 ---------- */
  const DEF = {
    inst: 'guitar', transpose: 0, octave: 'auto', bpm: 0, countIn: 1, loop: false, metronome: false, melody: false,
    accomp: true, style: 'auto', keysInst: 'piano', bassInst: 'upright', melodyInst: 'auto',
    mix: { keys: { vol: 0.6, mute: false, solo: false }, bass: { vol: 0.9, mute: false, solo: false }, drums: { vol: 0.65, mute: false, solo: false }, melody: { vol: 0.8, mute: false, solo: false }, click: { vol: 0.8, mute: false, solo: false } },
    zoom: 1.8, chordSymbols: true, favs: {}, recent: [], from: 0, to: 0,
  };
  let S;
  function loadS() { try { S = Object.assign(JSON.parse(JSON.stringify(DEF)), JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) { S = JSON.parse(JSON.stringify(DEF)); } ['keys', 'bass', 'drums', 'melody', 'click'].forEach((k) => { S.mix[k] = Object.assign({}, DEF.mix[k], S.mix[k] || {}); }); }
  const saveS = () => { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* */ } };

  /* ---------- 曲库 ---------- */
  function idb() { return new Promise((res, rej) => { const r = indexedDB.open('srperf', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async function kvGet(k) { const d = await idb(); return new Promise((res) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result); q.onerror = () => res(null); }); }
  async function kvSet(k, v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  let books = null; // [{ id, name, builtin, songs }]
  async function loadBooks() {
    if (books) return books;
    books = [];
    if (typeof SR_FOLK !== 'undefined') books.push({ id: 'folk', name: SR_FOLK.name, builtin: true, songs: SR_FOLK.songs });
    const user = (await kvGet('books')) || [];
    user.forEach((b) => books.push(b));
    return books;
  }
  async function addUserBook(b) { const user = (await kvGet('books')) || []; const i = user.findIndex((x) => x.id === b.id); if (i >= 0) user[i] = b; else user.push(b); await kvSet('books', user); books = null; await loadBooks(); }
  async function removeUserBook(id) { const user = ((await kvGet('books')) || []).filter((x) => x.id !== id); await kvSet('books', user); books = null; await loadBooks(); }
  window.__srPerfImport = async (name, songs) => { await addUserBook({ id: 'u_' + name.replace(/\W+/g, '_'), name, songs }); return songs.length; };

  /* ---------- 乐器与音域 ---------- */
  const INST = {
    guitar: { name: '吉他', clef: 'treble', lo: 52, hi: 88, sound: 'guitar' },
    bass4: { name: '四弦贝斯', clef: 'bass', lo: 40, hi: 67, sound: 'bass' },
    bass5: { name: '五弦贝斯', clef: 'bass', lo: 35, hi: 67, sound: 'bass' },
    concert: { name: '原调（高音谱号）', clef: 'treble', lo: 48, hi: 96, sound: 'guitar' },
  };
  /* 自动八度：让旋律尽量落进乐器记谱音域（吉他、贝斯谱都比实音高八度） */
  function autoOctave(song, inst) {
    if (!song.range) return 0;
    const I = INST[inst];
    let best = 0, bestOut = 1e9;
    for (const o of [-2, -1, 0, 1, 2]) {
      const lo = song.range[0] + 12 * o + S.transpose, hi = song.range[1] + 12 * o + S.transpose;
      const out = Math.max(0, I.lo - lo) + Math.max(0, hi - I.hi);
      if (out < bestOut || (out === bestOut && Math.abs(o) < Math.abs(best))) { bestOut = out; best = o; }
    }
    return best;
  }
  function fits(song, inst) { if (!song.range) return true; const o = autoOctave(song, inst); const I = INST[inst]; return song.range[0] + 12 * o >= I.lo - 2 && song.range[1] + 12 * o <= I.hi + 2; }

  /* ---------- 曲库浏览 ---------- */
  let view = 'books', curBook = null, query = '', filt = { genre: '', diff: 0, time: '', fit: false, chords: false }, sortBy = 'title';
  let pagerState = { page: 0, letter: '' }, pagerKey = '', pagerApi = null;
  async function openLibrary() { await loadBooks(); view = 'books'; sh().showView('perform'); renderLib(); }
  function renderLib() {
    const root = $('pfBody'); root.innerHTML = '';
    $('pfTitle').textContent = view === 'books' ? '🎹 演奏训练' : curBook.name;
    if (view === 'books') renderBooks(root); else renderSongs(root);
  }
  const songKey = (b, s) => b.id + '|' + s.title + '|' + (s.composer || '');
  function renderBooks(root) {
    root.appendChild(h(`<div class="row libtop"><input type="search" id="pfQ" placeholder="在全部曲谱中搜索：曲名 / 作者" value="${esc(query)}" style="flex:1;min-width:260px"></div>`));
    const g = h('<div class="libgrid"></div>');
    const nFav = Object.keys(S.favs).length;
    if (nFav) g.appendChild(card('⭐', '收藏', nFav + ' 首', () => openBook({ id: '__fav', name: '收藏' })));
    if (S.recent.length) g.appendChild(card('🕘', '最近练习', S.recent.length + ' 首', () => openBook({ id: '__recent', name: '最近练习' })));
    books.forEach((b) => g.appendChild(card(b.builtin ? '🎻' : '📒', b.name, b.songs.length + ' 首' + (b.builtin ? ' · 内置' : ' · 本机'), () => openBook(b), b.builtin ? null : b)));
    root.appendChild(g);
    root.appendChild(h(`<p class="hint" style="margin-top:14px">内置曲集来自 Nottingham Music Database（传统曲，整理版 GPL-3.0）。“本机”曲集只保存在这台电脑上，不会随程序分发。</p>`));
    const q = root.querySelector('#pfQ');
    q.oninput = () => { query = q.value; if (query.trim()) openBook({ id: '__all', name: '全部曲谱' }, true); };
  }
  function card(icon, name, sub, onClick, book) {
    const c = h(`<div class="libcard" tabindex="0"><div class="li">${icon}</div><div class="lt">${esc(name)}</div><div class="ls">${esc(sub)}</div>${book ? '<button class="libdel" title="从本机删除">✕</button>' : ''}</div>`);
    c.onclick = onClick; c.onkeydown = (e) => { if (e.key === 'Enter') onClick(); };
    const d = c.querySelector('.libdel');
    if (d) d.onclick = async (e) => { e.stopPropagation(); if (!confirm(`从本机删除曲集「${book.name}」？`)) return; await removeUserBook(book.id); renderLib(); };
    return c;
  }
  function openBook(b, keepQ) { if (!curBook || curBook.id !== b.id) { filt.genre = ''; } curBook = b; view = 'songs'; if (!keepQ) query = ''; renderLib(); const q = $('pfQ2'); if (q && keepQ) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }
  function bookSongs() {
    const all = () => books.flatMap((b) => b.songs.map((s) => ({ b, s })));
    if (curBook.id === '__all') return all();
    if (curBook.id === '__fav') return all().filter((x) => S.favs[songKey(x.b, x.s)]);
    if (curBook.id === '__recent') { const a = all(); return S.recent.map((k) => a.find((x) => songKey(x.b, x.s) === k)).filter(Boolean); }
    const b = books.find((x) => x.id === curBook.id); return b ? b.songs.map((s) => ({ b, s })) : [];
  }
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function renderSongs(root) {
    const all = bookSongs();
    const times = {}; all.forEach((x) => { const t = x.s.time.join('/'); times[t] = (times[t] || 0) + 1; });
    const top = h(`<div class="libtop2">
      <div class="row" style="margin:0"><button class="btn" id="pfBack">← 曲集</button><span style="flex:1"></span>
        <label class="ck" style="margin:0"><input type="checkbox" id="pfFit" ${filt.fit ? 'checked' : ''}>只看适合${esc(INST[S.inst].name)}音域的</label>
        <label class="ck" style="margin:0"><input type="checkbox" id="pfCh" ${filt.chords ? 'checked' : ''}>只看带和弦的</label>
        <select id="pfSort"><option value="title">按曲名</option><option value="composer">按作者</option><option value="difficulty">按难度</option></select></div>
      <input type="search" id="pfQ2" placeholder="搜索曲名 / 作者 / 曲集" value="${esc(query)}">
      <div class="libchips" id="pfGenre"></div><div class="libchips" id="pfDiff"></div><div class="libchips" id="pfTime"></div>
    </div>`);
    root.appendChild(top);
    const chips = (el, items, cur, cb) => items.forEach(([v, l, n]) => { const c = h(`<span class="chip ${String(cur) === String(v) ? 'sel' : ''}">${esc(l)}${n != null ? `<i>${n}</i>` : ''}</span>`); c.onclick = () => cb(v); el.appendChild(c); });
    const gcount = {}; all.forEach((x) => { const g = x.s.genre || '传统 / 民歌'; gcount[g] = (gcount[g] || 0) + 1; });
    if (Object.keys(gcount).length > 1) chips(top.querySelector('#pfGenre'), [['', '全部风格', all.length]].concat(Object.entries(gcount).sort((a, b) => b[1] - a[1]).map(([g, n]) => [g, g, n])), filt.genre || '', (v) => { filt.genre = v; renderLib(); });
    chips(top.querySelector('#pfDiff'), [[0, '全部难度'], [1, '★ 入门'], [2, '★★'], [3, '★★★'], [4, '★★★★'], [5, '★★★★★']], filt.diff, (v) => { filt.diff = +v; renderLib(); });
    chips(top.querySelector('#pfTime'), [['', '全部拍号', all.length]].concat(Object.entries(times).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([t, n]) => [t, t, n])), filt.time, (v) => { filt.time = v; renderLib(); });
    top.querySelector('#pfSort').value = sortBy;
    top.querySelector('#pfSort').onchange = (e) => { sortBy = e.target.value; renderLib(); };
    top.querySelector('#pfFit').onchange = (e) => { filt.fit = e.target.checked; renderLib(); };
    top.querySelector('#pfCh').onchange = (e) => { filt.chords = e.target.checked; renderLib(); };
    top.querySelector('#pfBack').onclick = () => { view = 'books'; query = ''; renderLib(); };
    const table = h('<div class="libtable"></div>'); root.appendChild(table);
    const q = top.querySelector('#pfQ2'); let qt;
    q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { query = q.value; rows(); }, 120); };
    function rows() {
      const qs = norm(query).split(/\s+/).filter(Boolean);
      let r = all.filter((x) => (!filt.genre || (x.s.genre || '传统 / 民歌') === filt.genre) && (!filt.diff || x.s.difficulty === filt.diff) && (!filt.time || x.s.time.join('/') === filt.time) && (!filt.chords || x.s.chordCount > 0) && (!filt.fit || fits(x.s, S.inst)) && qs.every((w) => norm(x.s.title + ' ' + x.s.composer + ' ' + (x.s.book || x.b.name)).includes(w)));
      if (curBook.id !== '__recent') r.sort((a, b) => (sortBy === 'difficulty' ? a.s.difficulty - b.s.difficulty : 0) || SRPager.sortKey(a.s[sortBy === 'difficulty' ? 'title' : sortBy]).localeCompare(SRPager.sortKey(b.s[sortBy === 'difficulty' ? 'title' : sortBy]), 'en'));
      const pk = curBook.id + '|' + JSON.stringify(filt) + '|' + query + '|' + sortBy;
      if (pagerKey !== pk) { pagerKey = pk; pagerState = { page: 0, letter: '' }; }
      pagerApi = SRPager.render(table, { items: r, keyOf: (x) => (sortBy === 'composer' ? x.s.composer : x.s.title), pageSize: 100, state: pagerState, showIndex: curBook.id !== '__recent' && sortBy !== 'difficulty',
        header: () => h('<div class="librow hd pf"><span></span><span>曲名</span><span>作者 / 曲集</span><span>风格 · 拍号 · 调</span><span>难度</span></div>'),
        renderItem: (x) => {
        const k = songKey(x.b, x.s);
        const row = h(`<div class="librow pf" tabindex="0"><span class="fav ${S.favs[k] ? 'on' : ''}">${S.favs[k] ? '★' : '☆'}</span><span class="t">${esc(x.s.title)}</span><span>${esc(x.s.composer || x.s.book || '')}</span><span>${x.s.genre ? `<b class="gtag">${esc(x.s.genre)}</b> ` : ''}${esc(x.s.time.join('/'))} · ${esc(P.keyLabel(x.s.key))}</span><span class="hint" style="margin:0">${'★'.repeat(x.s.difficulty)}${x.s.chordCount ? '' : ' · 无和弦'}</span></div>`);
        row.onclick = () => openSong(x.b, x.s);
        row.onkeydown = (e) => { if (e.key === 'Enter') openSong(x.b, x.s); };
        row.querySelector('.fav').onclick = (e) => { e.stopPropagation(); if (S.favs[k]) delete S.favs[k]; else S.favs[k] = 1; saveS(); rows(); };
        return row;
      } });
    }
    rows();
  }

  /* ---------- 曲谱页 ---------- */
  let cur = null, score = null, viewR = null;
  function openSong(b, s) {
    cur = { b, s };
    const k = songKey(b, s);
    S.recent = [k].concat(S.recent.filter((x) => x !== k)).slice(0, 40);
    S.from = 0; S.to = 0; saveS();
    sh().showView('performSong');
    SRStats.start(s.title, 'perform');
    buildSong();
  }
  /* 旋律示范音色：自动 = 吉他用尼龙弦吉他、贝斯用电贝斯、原调用钢琴 */
  function melodyInst() {
    if (S.melodyInst && S.melodyInst !== 'auto') return S.melodyInst;
    return S.inst === 'concert' ? 'piano' : /bass/.test(S.inst) ? 'ebass' : 'gtrNylon';
  }
  function octave() { return S.octave === 'auto' ? autoOctave(cur.s, S.inst) : +S.octave; }
  function defaultBpm(s) { const t = s.time.join('/'); const r = (s.rhythm || s.book || '').toLowerCase(); if (/jig/.test(r)) return 100; if (/reel|hornpipe/.test(r)) return 90; if (/waltz/.test(r) || t === '3/4') return 120; if (t === '6/8' || t === '12/8' || t === '9/8') return 80; return 100; }
  function bpm() { return S.bpm || defaultBpm(cur.s); }
  function buildSong() {
    const s = cur.s, I = INST[S.inst];
    score = P.toScore(s, { transpose: S.transpose, octave: octave(), clef: I.clef, sound: I.sound, from: S.from, to: S.to || 0 });
    $('pfSongTitle').textContent = s.title;
    $('pfSongSub').textContent = [s.composer || s.book || cur.b.name, s.time.join('/'), P.keyLabel(S.transpose ? { fifths: score.key.fifths, mode: score.key.mode } : s.key) + (S.transpose ? `（原调 ${P.keyLabel(s.key)}，移调 ${S.transpose > 0 ? '+' : ''}${S.transpose}）` : ''), `${s.measures.length} 小节`, '★'.repeat(s.difficulty), s.chordCount ? '' : '原谱无和弦：伴奏只有鼓'].filter(Boolean).join(' · ');
    $('pfBpm').value = bpm();
    $('pfInst').value = S.inst;
    $('pfZoomVal').textContent = Math.round(S.zoom * 100) + '%';
    ['pfMel', 'pfMetro', 'pfAcc', 'pfLoop'].forEach((id) => $(id).classList.toggle('on', !!S[{ pfMel: 'melody', pfMetro: 'metronome', pfAcc: 'accomp', pfLoop: 'loop' }[id]]));
    const warn = [];
    if (!fits(s, S.inst)) warn.push(`部分音超出${I.name}的常用音域`);
    if (score.overfull && score.overfull.length) warn.push(`原谱第 ${score.overfull.slice(0, 5).join('、')}${score.overfull.length > 5 ? ' 等' : ''} 小节时值多写了，已截掉多余部分`);
    $('pfWarn').textContent = warn.join('；');
    draw();
    renderMix();
  }
  function ink() { return getComputedStyle(document.body).getPropertyValue('--ink').trim() || '#d0d0d0'; }
  function draw() {
    if (!score) return;
    const gap = (() => { try { return JSON.parse(localStorage.getItem('srgen.v1')).working.settings.staffGap; } catch (e) { return 0.2; } })();
    try { viewR = SRRender.render($('pfScore'), score, { zoom: S.zoom, ink: ink(), staffGap: gap != null ? gap : 0.2, measureNumbers: true, chordSymbols: S.chordSymbols }); }
    catch (e) { $('pfWarn').textContent = '渲染出错：' + e.message; console.error(e); }
  }
  function renderMix() {
    const m = $('pfMixer'); m.innerHTML = '';
    const names = { melody: '🎵 旋律示范', keys: '🎹 键盘', bass: '🎸 贝斯', drums: '🥁 鼓', click: '⏱ 节拍器' };
    ['melody', 'keys', 'bass', 'drums', 'click'].forEach((k) => {
      const x = S.mix[k];
      const r = h(`<div class="bmix"><b>${names[k]}</b><input type="range" min="0" max="1.3" step="0.05" value="${x.vol}"><button class="btn ${x.mute ? 'on' : ''}" title="静音">M</button>${k === 'click' ? '' : `<button class="btn ${x.solo ? 'on' : ''}" title="独奏">S</button>`}</div>`);
      const bs = r.querySelectorAll('button');
      r.querySelector('input').oninput = (e) => { x.vol = +e.target.value; BA.updateTimelineMix(); };
      r.querySelector('input').onchange = saveS;
      bs[0].onclick = () => { x.mute = !x.mute; bs[0].classList.toggle('on', x.mute); BA.updateTimelineMix(); saveS(); };
      if (bs[1]) bs[1].onclick = () => { x.solo = !x.solo; bs[1].classList.toggle('on', x.solo); BA.updateTimelineMix(); saveS(); };
      m.appendChild(r);
    });
  }

  /* ---------- 播放：伴奏 + 旋律 + 节拍器 + 光标 ---------- */
  function styleFor(s) {
    if (S.style !== 'auto') return S.style;
    const t = s.time.join('/'), r = (s.rhythm || s.book || '').toLowerCase();
    if (t === '3/4' || t === '6/4' || /waltz/.test(r)) return 'waltz';
    if (t === '6/8' || t === '12/8' || t === '9/8' || /jig/.test(r)) return 'shuffle';
    if (/hornpipe/.test(r)) return 'shuffle';
    return cur.b.builtin ? 'rock' : 'ballad';
  }
  function buildTimeline() {
    const s = cur.s, sp = 60 / bpm(); // 秒 / 四分音符
    const U = sp / 12; // 秒 / 单位
    const order = P.playOrder(s).filter((i) => i >= S.from && i < (S.to || s.measures.length));
    const ev = [];
    let t = 0;
    const cnt = S.countIn | 0;
    const L0 = score.barMeters[0].L;
    // 预备拍
    const beatU = (bm) => (bm.den === 8 && bm.num % 3 === 0 ? 18 : 48 / bm.den);
    if (cnt) { const bu = beatU(score.barMeters[0]); for (let k = 0; k < cnt * L0; k += bu) ev.push({ t: k * U, inst: 'click', drum: k % L0 === 0 ? 'xstick' : 'hhPedal', vel: k % L0 === 0 ? 1 : 0.8 }); t = cnt * L0 * U; }
    const startT = t;
    // 每个演奏小节在乐谱中的位置（用于光标）
    const marks = [];
    // 伴奏：按演奏顺序生成和弦谱
    const flat = score.key.fifths < 0;
    const style = styleFor(s);
    if (S.accomp) {
      const ch = P.chartFor(s, order, S.transpose, flat);
      const ar = B.arrange(ch.bars, { style, swing: 0.62, simplify: false, fills: true, seed: 1 + s.title.length, chorusIdx: 0, beatsPerBar: ch.beatsPerBar });
      const bpbU = ch.beatLen * U; // 秒 / 伴奏拍
      ar.events.forEach((e) => { if (e.inst === 'drums' || e.inst === 'bass' || e.inst === 'keys') ev.push(Object.assign({}, e, { t: startT + e.t * bpbU, dur: e.dur * bpbU })); });
      // 原谱无和弦：去掉键盘与贝斯（它们会是空的），保留鼓
    }
    order.forEach((mi) => {
      const k = mi - S.from;
      const bm = score.barMeters[k];
      marks.push({ t, bar: k });
      const bu = beatU(bm);
      if (S.metronome) for (let x = 0; x < bm.L; x += bu) ev.push({ t: t + x * U, inst: 'click', drum: x === 0 ? 'xstick' : 'hhPedal', vel: x === 0 ? 0.95 : 0.7 });
      if (S.melody) {
        const g0 = score.barStart[k];
        const seq = score.voices[0].events.filter((e) => e.m === k && e.kind === 'note');
        seq.forEach((e) => { if (e.tiedFromPrev) return; let len = e.len; let j = score.voices[0].events.indexOf(e); while (score.voices[0].events[j] && score.voices[0].events[j].tieNext && score.voices[0].events[j + 1]) { j++; len += score.voices[0].events[j].len; } ev.push({ t: t + (e.g - g0) * U, dur: len * U * 0.95, inst: 'melody', midi: e.midi - (INST[S.inst].sound === 'guitar' || INST[S.inst].sound === 'bass' ? (S.inst === 'concert' ? 0 : 12) : 0), vel: 0.75 }); });
      }
      t += bm.L * U;
    });
    return { ev, total: t, marks, U, startT };
  }
  async function play() {
    if (BA.timelinePlaying()) { stop(); return; }
    const tl = buildTimeline();
    $('pfPlay').textContent = '…';
    const noteEls = viewR ? viewR.noteIndex : [];
    // 小节内音符的高亮表：按小节号 → 音符
    const byBar = {};
    noteEls.forEach((n) => { const k = n.ev.m; (byBar[k] = byBar[k] || []).push(n); });
    let lastBar = -1, hiEls = [];
    const once = async () => BA.playTimeline({
      keysInst: S.keysInst, bassInst: S.bassInst, melodyInst: melodyInst(), events: tl.ev, total: tl.total, mix: S.mix,
      onTick: (now) => {
        // 当前小节与音符
        let mk = null; for (const m of tl.marks) { if (m.t <= now) mk = m; else break; }
        if (!mk) { $('pfStat').textContent = now < tl.startT ? '预备拍…' : ''; return; }
        const inBar = (now - mk.t) / tl.U;
        const g = score.barStart[mk.bar] + inBar;
        const ns = byBar[mk.bar] || [];
        const on = ns.filter((n) => n.g <= g && g < n.g + n.len);
        if (mk.bar !== lastBar || on.some((x) => !hiEls.includes(x))) {
          hiEls.forEach((x) => x.el && x.el.classList.remove('playing'));
          on.forEach((x) => x.el && x.el.classList.add('playing'));
          hiEls = on;
          if (mk.bar !== lastBar && on[0] && on[0].el) {
            const r = on[0].el.getBoundingClientRect();
            if (r.bottom > window.innerHeight - 90 || r.top < 70) window.scrollTo({ top: window.scrollY + r.top - window.innerHeight * 0.3, behavior: 'smooth' });
          }
          lastBar = mk.bar;
          $('pfStat').textContent = `第 ${mk.bar + 1 + S.from} 小节`;
        }
      },
      onEnd: () => { hiEls.forEach((x) => x.el && x.el.classList.remove('playing')); hiEls = []; lastBar = -1; if (S.loop && cur) once(); else stop(); },
    });
    try { await once(); } catch (e) { sh().toast('播放失败：' + e.message); }
    $('pfPlay').textContent = '■'; $('pfPlay').classList.add('on');
  }
  function stop() {
    BA.stopTimeline();
    document.querySelectorAll('#pfScore .playing').forEach((x) => x.classList.remove('playing'));
    $('pfPlay').textContent = '▶'; $('pfPlay').classList.remove('on'); $('pfStat').textContent = '';
  }

  /* ---------- 导入（本机） ---------- */
  async function importFiles(files) {
    const songs = []; let bad = 0;
    for (const f of files) {
      try {
        let text;
        if (/\.mxl$/i.test(f.name)) text = await unzipMxl(await f.arrayBuffer());
        else text = await f.text();
        if (/\.abc$/i.test(f.name) || /^X:/m.test(text) && !/<score-partwise/.test(text)) SRAbc.parseBook(text).forEach((s) => { s.difficulty = SRMxl.difficulty(s); songs.push(compact(s)); });
        else { const s = SRMxl.parse(text); if (!s.title) s.title = f.name.replace(/\.[^.]+$/, ''); s.difficulty = SRMxl.difficulty(s); songs.push(compact(s)); }
      } catch (e) { bad++; }
    }
    return { songs, bad };
  }
  function compact(s) {
    s.measures = s.measures.map((m) => { const o = { n: m.notes.map((n) => n.rest ? [n.pos, n.dur] : [n.pos, n.dur, n.midi, n.step, n.oct, n.alt, (n.tieStart ? 1 : 0) | (n.tieStop ? 2 : 0), n.tupA || 0, n.tupN || 0]), c: m.chords.map((c) => [c.pos, c.name]) }; if (m.timeChange) o.t = m.timeChange; if (m.keyChange) o.k = m.keyChange; if (m.repStart) o.rs = 1; if (m.repEnd) o.re = 1; if (m.ending) o.e = m.ending; return o; });
    delete s.warn; return s;
  }
  async function unzipMxl(buf) {
    // 浏览器内解压 .mxl：DecompressionStream('deflate-raw')
    const u = new Uint8Array(buf), dv = new DataView(buf);
    let eocd = -1; for (let i = u.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    const n = dv.getUint16(eocd + 10, true); let off = dv.getUint32(eocd + 16, true);
    for (let k = 0; k < n; k++) {
      const method = dv.getUint16(off + 10, true), csize = dv.getUint32(off + 20, true), nlen = dv.getUint16(off + 28, true), xlen = dv.getUint16(off + 30, true), clen = dv.getUint16(off + 32, true), lho = dv.getUint32(off + 42, true);
      const name = new TextDecoder().decode(u.subarray(off + 46, off + 46 + nlen));
      off += 46 + nlen + xlen + clen;
      if (name.startsWith('META-INF') || !/\.(xml|musicxml)$/i.test(name)) continue;
      const lnl = dv.getUint16(lho + 26, true), lxl = dv.getUint16(lho + 28, true);
      const data = u.subarray(lho + 30 + lnl + lxl, lho + 30 + lnl + lxl + csize);
      if (method === 0) return new TextDecoder().decode(data);
      const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return await new Response(ds).text();
    }
    throw new Error('mxl 中没有乐谱');
  }

  /* ---------- 初始化 ---------- */
  function init() {
    loadS();
    $('pfLibHome').onclick = () => { if (view === 'songs') { view = 'books'; query = ''; renderLib(); } else sh().showView('home'); };
    $('pfSongBack').onclick = () => { stop(); SRStats.stop(); sh().showView('perform'); renderLib(); };
    $('pfImport').onclick = () => $('pfFile').click();
    $('pfFile').onchange = async () => {
      const fs = [...$('pfFile').files]; if (!fs.length) return;
      const name = prompt('给这批曲谱起个曲集名：', fs.length > 1 ? '我的曲谱' : fs[0].name.replace(/\.[^.]+$/, '')); if (!name) return;
      sh().toast('正在导入 ' + fs.length + ' 个文件…');
      const r = await importFiles(fs);
      if (!r.songs.length) { sh().toast('没有可导入的曲谱'); return; }
      await addUserBook({ id: 'u_' + Date.now(), name, songs: r.songs });
      sh().toast(`已导入 ${r.songs.length} 首${r.bad ? `（${r.bad} 个文件无法读取）` : ''}`); renderLib();
    };
    $('pfPlay').onclick = play;
    const tog = (id, key, rebuild) => { $(id).onclick = () => { S[key] = !S[key]; $(id).classList.toggle('on', S[key]); saveS(); if (rebuild) buildSong(); if (BA.timelinePlaying()) { stop(); play(); } }; };
    tog('pfMel', 'melody'); tog('pfMetro', 'metronome'); tog('pfAcc', 'accomp'); tog('pfLoop', 'loop');
    $('pfBpm').onchange = (e) => { S.bpm = Math.max(30, Math.min(320, Math.round(+e.target.value) || 100)); e.target.value = S.bpm; saveS(); if (BA.timelinePlaying()) { stop(); play(); } };
    $('pfBpmDn').onclick = () => { S.bpm = Math.max(30, bpm() - 5); $('pfBpm').value = S.bpm; saveS(); };
    $('pfBpmUp').onclick = () => { S.bpm = Math.min(320, bpm() + 5); $('pfBpm').value = S.bpm; saveS(); };
    $('pfInst').innerHTML = Object.entries(INST).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');
    $('pfInst').onchange = (e) => { S.inst = e.target.value; saveS(); stop(); buildSong(); };
    $('pfTrDn').onclick = () => { S.transpose = Math.max(-11, S.transpose - 1); saveS(); stop(); buildSong(); };
    $('pfTrUp').onclick = () => { S.transpose = Math.min(11, S.transpose + 1); saveS(); stop(); buildSong(); };
    $('pfOctDn').onclick = () => { S.octave = String(octave() - 1); saveS(); stop(); buildSong(); };
    $('pfOctUp').onclick = () => { S.octave = String(octave() + 1); saveS(); stop(); buildSong(); };
    $('pfOctAuto').onclick = () => { S.octave = 'auto'; saveS(); stop(); buildSong(); };
    $('pfZoomIn').onclick = () => { S.zoom = Math.min(6, S.zoom * 1.12); saveS(); buildSong(); };
    $('pfZoomOut').onclick = () => { S.zoom = Math.max(0.5, S.zoom / 1.12); saveS(); buildSong(); };
    $('pfMixBtn').onclick = () => document.body.classList.toggle('pfMixOpen');
    $('pfMixClose').onclick = () => document.body.classList.remove('pfMixOpen');
    $('pfChords').onclick = () => { S.chordSymbols = !S.chordSymbols; $('pfChords').classList.toggle('on', S.chordSymbols); saveS(); draw(); };
    $('pfChords').classList.toggle('on', S.chordSymbols);
    $('pfMelInst').innerHTML = [['auto', '示范音色：跟随乐器'], ['gtrNylon', '古典吉他'], ['gtrSteel', '民谣吉他'], ['gtrClean', '电吉他（清音）'], ['gtrJazz', '爵士电吉他'], ['ebass', '电贝斯'], ['upright', '低音提琴'], ['piano', '钢琴'], ['epiano', '电钢琴']].map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    $('pfMelInst').value = S.melodyInst || 'auto';
    $('pfMelInst').onchange = (e) => { S.melodyInst = e.target.value; saveS(); if (BA.timelinePlaying()) { stop(); play(); } };
    $('pfStyle').innerHTML = '<option value="auto">伴奏风格：自动</option>' + B.STYLES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
    $('pfStyle').value = S.style;
    $('pfStyle').onchange = (e) => { S.style = e.target.value; saveS(); if (BA.timelinePlaying()) { stop(); play(); } };
    let rT; window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (document.body.classList.contains('v-performSong')) draw(); }, 150); });
    document.addEventListener('keydown', (e) => {
      if (!document.body.classList.contains('v-performSong') || document.body.classList.contains('showSettings')) return;
      const tag = (e.target.tagName || '').toLowerCase(); if (tag === 'input' || tag === 'select') return;
      if (e.code === 'Space') { e.preventDefault(); play(); }
      else if (e.key === 'Escape' && !document.fullscreenElement) $('pfSongBack').click();
      else if (e.key === '+' || e.key === '=') $('pfZoomIn').click();
      else if (e.key === '-') $('pfZoomOut').click();
      else if (e.key === 'm' || e.key === 'M') $('pfMetro').click();
      else if (e.key === 'PageDown') { e.preventDefault(); window.scrollBy({ top: window.innerHeight * 0.85 }); }
      else if (e.key === 'PageUp') { e.preventDefault(); window.scrollBy({ top: -window.innerHeight * 0.85 }); }
    });
  }
  window.__srPerform = { pageKey: (d) => { if (!pagerApi || view !== 'songs') return false; pagerApi.go(pagerState.page + d); return true; }, redraw: () => draw(), init, openLibrary, renderLib, leave: () => { stop(); document.body.classList.remove('pfMixOpen'); }, count: async () => (await loadBooks()).reduce((a, b) => a + b.songs.length, 0), get S() { return S; }, play, stop, get score() { return score; }, openSong, loadBooks };
})();
