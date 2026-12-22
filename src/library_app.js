/* ===================================================================
 * iReal 曲库：导入（用户自己下载的歌单）、按歌单 / 风格浏览、搜索、点击即伴奏
 * 数据存于本机 IndexedDB（WebView2 用户数据目录内），不随程序分发。
 * =================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sh = () => window.__srShared;

  /* ---------- 存储（IndexedDB，曲库较大，不放 localStorage） ---------- */
  const DB = 'srlib', ST = 'kv';
  function db() {
    return new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(ST);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function kvGet(k) { const d = await db(); return new Promise((res, rej) => { const q = d.transaction(ST).objectStore(ST).get(k); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); }
  async function kvSet(k, v) { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(ST, 'readwrite'); t.objectStore(ST).put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }

  /* lib = { playlists: [{ id, name, songs:[{title, composer, style, key, bpm, music}] }], favs: {key:true}, imported } */
  let lib = null;
  async function load() { lib = (await kvGet('lib')) || { playlists: [], favs: {}, recent: [] }; lib.favs = lib.favs || {}; lib.recent = lib.recent || []; return lib; }
  const saveLib = () => kvSet('lib', lib);

  async function importText(text, srcName) { return importPlaylists(SRIReal.findPlaylists(text), srcName); }
  async function importPlaylists(pls, srcName) {
    if (!pls.length) throw new Error('没有找到 iReal Pro 歌单链接（irealb://…）');
    let added = 0, songs = 0;
    pls.forEach((pl) => {
      const ex = lib.playlists.find((x) => x.name === pl.name);
      if (ex) { ex.songs = pl.songs; } else { lib.playlists.push({ id: 'pl_' + Date.now() + '_' + added, name: pl.name, songs: pl.songs }); added++; }
      songs += pl.songs.length;
    });
    lib.imported = Date.now(); lib.source = srcName || '';
    await saveLib();
    return { lists: pls.length, songs, added };
  }

  /* ---------- 视图状态 ---------- */
  let view = 'lists', curList = null, query = '', styleF = 'all', sortBy = 'title';
  let pagerState = { page: 0, letter: '' }, pagerKey = '', pagerApi = null;
  const BAND_STYLE_NAMES = () => Object.fromEntries(SRBand.STYLES.map((s) => [s.id, s.name]));
  const songKey = (pl, s) => pl.id + '|' + s.title + '|' + s.composer;

  function render() {
    const root = $('libBody');
    if (!root) return;
    root.innerHTML = '';
    if (!lib || !lib.playlists.length) { renderEmpty(root); return; }
    if (view === 'lists') renderLists(root); else renderSongs(root);
  }
  function renderEmpty(root) {
    root.appendChild(h(`<div class="card libempty">
      <h3 style="margin-top:0">导入 iReal Pro 歌单</h3>
      <p class="hint">歌单由你的设备直接从 iReal Pro 官网或论坛下载，导入后只保存在本机。</p>
      <div class="libweb">
        <div class="row" style="margin:0"><button class="btn primary" id="libWebOfficial">🌐 从 iReal Pro 官网导入</button><span class="hint" style="margin:0">Jazz、Brazilian、Latin、Blues、Pop、Country 等主歌单</span></div>
        <div class="row" style="margin:10px 0 0"><input type="url" id="libWebUrl" placeholder="或粘贴论坛帖子 / 网页地址（https://forums.irealpro.com/…）" style="flex:1;min-width:240px"><button class="btn" id="libWebGo">读取</button></div>
        <div id="libWebList"></div>
      </div>
      <details class="hint" style="margin-top:14px"><summary>其他导入方式（离线 / 手动）</summary>
      <ol class="hint" style="line-height:1.9">
        <li>打开 <b>irealpro.com/main-playlists</b>，按 <b>Ctrl + S</b> 保存网页（“网页，仅 HTML”）；</li>
        <li>或者在歌单链接上右键“复制链接”（以 irealb:// 开头）；</li>
        <li>论坛 forums.irealpro.com 上的歌单也可以用同样的方法。</li>
      </ol>
      <div class="row"><button class="btn primary" id="libPick">📂 选择文件（.html / .txt）</button><button class="btn" id="libPaste">📋 粘贴链接</button></div>
      <div class="libdrop" id="libDrop">也可以把文件拖到这里</div>
      </details>
    </div>`));
    bindImport(root);
  }
  function bindImport(root) {
    const inp = h('<input type="file" accept=".html,.htm,.txt" multiple style="display:none">');
    root.appendChild(inp);
    const doFiles = async (files) => {
      let total = { lists: 0, songs: 0 };
      for (const f of files) {
        try { const r = await importText(await f.text(), f.name); total.lists += r.lists; total.songs += r.songs; } catch (e) { sh().toast(f.name + '：' + e.message); }
      }
      if (total.songs) { sh().toast(`已导入 ${total.lists} 个歌单、${total.songs} 首`); view = 'lists'; render(); }
    };
    const pick = root.querySelector('#libPick'); if (pick) pick.onclick = () => inp.click();
    inp.onchange = () => doFiles([...inp.files]);
    const paste = root.querySelector('#libPaste');
    if (paste) paste.onclick = async () => {
      let t = '';
      try { t = await navigator.clipboard.readText(); } catch (e) { /* */ }
      if (!/irealb/.test(t)) t = prompt('把 irealb:// 开头的歌单链接粘贴到这里：', '') || '';
      if (!t) return;
      try { const r = await importText(t, '粘贴'); sh().toast(`已导入 ${r.lists} 个歌单、${r.songs} 首`); view = 'lists'; render(); } catch (e) { sh().toast(e.message); }
    };
    bindWeb(root);
    const drop = root.querySelector('#libDrop');
    if (drop) {
      drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
      drop.ondragleave = () => drop.classList.remove('over');
      drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); doFiles([...e.dataTransfer.files]); };
    }
  }

  /* ---------- 从网页导入：原生层下载网页 → 找出歌单 → 勾选导入 ---------- */
  const OFFICIAL = 'https://www.irealpro.com/main-playlists/';
  function bindWeb(root) {
    const box = root.querySelector('#libWebList'), urlIn = root.querySelector('#libWebUrl');
    if (!box) return;
    const P = window.SRPlatform || {};
    if (!P.canFetch) box.innerHTML = '<p class="hint">当前是普通浏览器，网页导入多半会被浏览器的跨域限制拦下；Windows 版和安卓版可以正常使用。</p>';
    async function read(url, btn) {
      url = (url || '').trim();
      if (!/^https?:\/\//i.test(url)) { sh().toast('请输入以 http:// 或 https:// 开头的网址'); return; }
      const label = btn.textContent; btn.disabled = true; btn.textContent = '读取中…';
      box.innerHTML = '<p class="hint">正在下载网页…（歌单较大，可能需要十几秒）</p>';
      try {
        const text = await P.fetchText(url);
        const pls = groupSingles(SRIReal.findPlaylists(text), url);
        if (!pls.length) { box.innerHTML = '<p class="hint">这个网页里没有找到 iReal Pro 歌单链接（irealb://…）。论坛帖子需要登录才能看到的链接无法读取。</p>'; return; }
        showPicks(text, pls, url);
      } catch (e) {
        box.innerHTML = `<p class="hint">读取失败：${esc(String(e.message).replace(/[。.\s]+$/, ''))}。请检查网络；如果官网打不开，可以用下方「其他导入方式」。</p>`;
      } finally { btn.disabled = false; btn.textContent = label; }
    }
    /* 论坛帖子里常见单曲链接（没有歌单名）：合并成一个「<页面名> 单曲」歌单，避免几十个「iReal 歌单 · 1 首」 */
    function groupSingles(pls, url) {
      const singles = pls.filter((p) => p.name === 'iReal 歌单'), rest = pls.filter((p) => p.name !== 'iReal 歌单');
      if (!singles.length) return rest;
      const seen = new Set(), songs = [];
      singles.forEach((p) => p.songs.forEach((x) => { const k = x.title + '|' + x.composer; if (!seen.has(k)) { seen.add(k); songs.push(x); } }));
      let page = ''; try { page = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || '').replace(/\.\d+$/, '').replace(/[-_]+/g, ' ').trim(); } catch (e) { /* */ }
      if (singles.length === 1 && songs.length === 1) return rest.concat([{ name: songs[0].title, songs }]);
      return rest.concat([{ name: (page ? page.replace(/\b\w/g, (c) => c.toUpperCase()) + ' · ' : '') + '单曲', songs }]);
    }
    function showPicks(text, pls, url) {
      const have = new Set((lib.playlists || []).map((p) => p.name));
      box.innerHTML = '';
      const list = h('<div class="libpicks"></div>');
      pls.forEach((pl, i) => list.appendChild(h(`<label class="libpick"><input type="checkbox" data-i="${i}" ${have.has(pl.name) ? '' : 'checked'}> ${LIST_ICON(pl.name)} <b>${esc(pl.name)}</b> <span class="hint" style="margin:0">${pl.songs.length} 首${have.has(pl.name) ? ' · 已导入（再次导入会更新）' : ''}</span></label>`)));
      box.appendChild(list);
      const bar = h('<div class="row" style="margin:10px 0 0"><button class="btn primary" id="libWebImport">导入所选</button><button class="btn" id="libWebAll">全选</button></div>');
      box.appendChild(bar);
      bar.querySelector('#libWebAll').onclick = () => list.querySelectorAll('input').forEach((c) => { c.checked = true; });
      bar.querySelector('#libWebImport').onclick = async () => {
        const names = [...list.querySelectorAll('input:checked')].map((c) => pls[+c.dataset.i].name);
        if (!names.length) { sh().toast('请至少勾选一个歌单'); return; }
        try {
          const r = await importPlaylists(pls.filter((p) => names.includes(p.name)), new URL(url).hostname);
          sh().toast(`已导入 ${r.lists} 个歌单、${r.songs} 首`); view = 'lists'; render();
        } catch (e) { sh().toast(e.message); }
      };
    }
    const off = root.querySelector('#libWebOfficial'); off.onclick = () => read(OFFICIAL, off);
    const go = root.querySelector('#libWebGo'); go.onclick = () => read(urlIn.value, go);
    urlIn.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); read(urlIn.value, go); } e.stopPropagation(); };
  }

  const LIST_ICON = (n) => (/jazz/i.test(n) ? '🎷' : /brazil/i.test(n) ? '🇧🇷' : /latin/i.test(n) ? '💃' : /blues/i.test(n) ? '🎸' : /pop/i.test(n) ? '🎤' : /country/i.test(n) ? '🤠' : '📒');
  function renderLists(root) {
    const top = h(`<div class="row libtop"><input type="search" id="libQ" placeholder="在全部曲目中搜索：曲名 / 作曲者 / 风格" value="${esc(query)}" style="flex:1;min-width:260px"><button class="btn" id="libMore">＋ 导入更多歌单</button></div>`);
    root.appendChild(top);
    const grid = h('<div class="libgrid"></div>');
    const favN = Object.keys(lib.favs).length;
    if (favN) grid.appendChild(listCard('⭐', '收藏', favN + ' 首', () => openList({ id: '__fav', name: '收藏' })));
    if (lib.recent.length) grid.appendChild(listCard('🕘', '最近练习', lib.recent.length + ' 首', () => openList({ id: '__recent', name: '最近练习' })));
    lib.playlists.forEach((pl) => grid.appendChild(listCard(LIST_ICON(pl.name), pl.name, pl.songs.length + ' 首', () => openList(pl), pl)));
    root.appendChild(grid);
    root.appendChild(h(`<p class="hint" style="margin-top:14px">曲库只保存在本机${lib.source ? `（来源：${esc(lib.source)}）` : ''}。和弦谱来自 iReal Pro 歌单，原始版权与整理归原作者及 iReal Pro 所有，仅供个人练习。</p>`));
    const q = root.querySelector('#libQ');
    q.oninput = () => { query = q.value; if (query.trim()) { openList({ id: '__all', name: '全部曲目' }, true); } };
    root.querySelector('#libMore').onclick = () => { const tmp = document.createElement('div'); renderEmpty(tmp); const box = tmp.firstElementChild; box.classList.add('libimport'); root.insertBefore(box, root.children[1]); bindImport(box); };
  }
  function listCard(icon, name, sub, onClick, pl) {
    const c = h(`<div class="libcard" tabindex="0"><div class="li">${icon}</div><div class="lt">${esc(name)}</div><div class="ls">${esc(sub)}</div>${pl ? '<button class="libdel" title="删除这个歌单">✕</button>' : ''}</div>`);
    c.onclick = onClick; c.onkeydown = (e) => { if (e.key === 'Enter') onClick(); };
    const del = c.querySelector('.libdel');
    if (del) del.onclick = async (e) => { e.stopPropagation(); if (!confirm(`从本机曲库删除歌单「${pl.name}」？`)) return; lib.playlists = lib.playlists.filter((x) => x !== pl); await saveLib(); render(); };
    return c;
  }
  function openList(pl, keepQuery) { curList = pl; view = 'songs'; if (!keepQuery) query = ''; styleF = 'all'; render(); const q = $('libQ2'); if (q && keepQuery) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }

  function listSongs() {
    if (curList.id === '__fav') return lib.playlists.flatMap((pl) => pl.songs.filter((s) => lib.favs[songKey(pl, s)]).map((s) => ({ pl, s })));
    if (curList.id === '__recent') return lib.recent.map((r) => { const pl = lib.playlists.find((x) => x.id === r.pl); const s = pl && pl.songs.find((x) => x.title === r.title && x.composer === r.composer); return pl && s ? { pl, s } : null; }).filter(Boolean);
    if (curList.id === '__all') return lib.playlists.flatMap((pl) => pl.songs.map((s) => ({ pl, s })));
    const pl = lib.playlists.find((x) => x.id === curList.id);
    return pl ? pl.songs.map((s) => ({ pl, s })) : [];
  }
  const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  function renderSongs(root) {
    const all = listSongs();
    const SN = BAND_STYLE_NAMES();
    const withStyle = all.map((x) => ({ ...x, bs: x.s.style && SRIReal.mapStyle(x.s.style) }));
    const counts = {}; withStyle.forEach((x) => { counts[x.bs] = (counts[x.bs] || 0) + 1; });
    const top = h(`<div class="libtop2">
      <div class="row" style="margin:0"><button class="btn" id="libBack">← 歌单</button><h3 style="margin:0;flex:1">${esc(curList.name)}</h3>
        <select id="libSort"><option value="title">按曲名</option><option value="composer">按作曲者</option><option value="style">按风格</option><option value="key">按调</option></select></div>
      <input type="search" id="libQ2" placeholder="搜索曲名 / 作曲者 / 风格 / 调" value="${esc(query)}">
      <div class="libchips" id="libChips"></div>
    </div>`);
    root.appendChild(top);
    const chips = top.querySelector('#libChips');
    const chip = (id, label, n) => { const c = h(`<span class="chip ${styleF === id ? 'sel' : ''}">${esc(label)}<i>${n}</i></span>`); c.onclick = () => { styleF = id; render(); }; chips.appendChild(c); };
    chip('all', '全部风格', all.length);
    SRBand.STYLES.forEach((s) => { if (counts[s.id]) chip(s.id, s.name, counts[s.id]); });
    top.querySelector('#libSort').value = sortBy;
    top.querySelector('#libSort').onchange = (e) => { sortBy = e.target.value; render(); };
    top.querySelector('#libBack').onclick = () => { view = 'lists'; query = ''; render(); };
    const q = top.querySelector('#libQ2');
    let qt;
    q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => { query = q.value; renderRows(); }, 120); };
    const table = h('<div class="libtable"></div>');
    root.appendChild(table);
    function renderRows() {
      const qs = norm(query).split(/\s+/).filter(Boolean);
      let rows = withStyle.filter((x) => (styleF === 'all' || x.bs === styleF) && qs.every((w) => norm(x.s.title + ' ' + x.s.composer + ' ' + x.s.style + ' ' + x.s.key).includes(w)));
      if (curList.id !== '__recent') rows.sort((a, b) => ((sortBy === 'title' || sortBy === 'composer') ? SRPager.sortKey(a.s[sortBy]).localeCompare(SRPager.sortKey(b.s[sortBy]), 'en') : String(a.s[sortBy] || '').localeCompare(String(b.s[sortBy] || ''), 'en', { sensitivity: 'base' })) || SRPager.sortKey(a.s.title).localeCompare(SRPager.sortKey(b.s.title), 'en'));
      const pk = curList.id + '|' + styleF + '|' + query + '|' + sortBy;
      if (pagerKey !== pk) { pagerKey = pk; pagerState = { page: 0, letter: '' }; }
      const sortField = sortBy === 'composer' ? 'composer' : 'title';
      pagerApi = SRPager.render(table, { items: rows, keyOf: (x) => x.s[sortField], pageSize: 100, state: pagerState, showIndex: curList.id !== '__recent' && (sortBy === 'title' || sortBy === 'composer'),
        header: () => h(`<div class="librow hd"><span></span><span>曲名</span><span>作曲者</span><span>原风格 → 伴奏</span><span>调</span></div>`),
        renderItem: (x) => {
        const k = songKey(x.pl, x.s);
        const r = h(`<div class="librow" tabindex="0"><span class="fav ${lib.favs[k] ? 'on' : ''}" title="收藏">${lib.favs[k] ? '★' : '☆'}</span><span class="t">${esc(x.s.title)}</span><span>${esc(x.s.composer)}</span><span class="hint" style="margin:0">${esc(x.s.style)} → ${esc(SN[x.bs] || '')}</span><span>${esc(keyName(x.s.key))}</span></div>`);
        r.onclick = () => play(x.pl, x.s);
        r.onkeydown = (e) => { if (e.key === 'Enter') play(x.pl, x.s); };
        r.querySelector('.fav').onclick = async (e) => { e.stopPropagation(); if (lib.favs[k]) delete lib.favs[k]; else lib.favs[k] = true; await saveLib(); renderRows(); };
        return r;
      } });
    }
    renderRows();
  }
  function keyName(k) { return String(k || '').replace(/b/g, '♭').replace(/#/g, '♯').replace(/-$/, 'm'); }

  async function play(pl, s) {
    const c = SRIReal.toChart(s);
    lib.recent = [{ pl: pl.id, title: s.title, composer: s.composer }].concat(lib.recent.filter((r) => !(r.title === s.title && r.composer === s.composer))).slice(0, 40);
    saveLib();
    window.__srBand.openSong({ name: s.title, composer: s.composer, chart: c.chart, style: c.style, bpm: c.bpm, origStyle: s.style, key: s.key, meter: c.meter });
  }

  async function open() {
    if (!lib) await load();
    view = 'lists'; query = '';
    sh().showView('library');
    render();
  }
  window.__srLibrary = { pageKey: (d) => { if (!pagerApi || view !== 'songs') return false; pagerApi.go(pagerState.page + d); return true; }, open, render, load, importText, get lib() { return lib; } };
})();
