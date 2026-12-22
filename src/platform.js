/* ===================================================================
 * 平台适配（最先加载）：
 *  - 安卓：拦截 <a download> 导出，交给原生保存到 下载/PracticeRoom/；返回键处理；
 *          首次启动导入随 APK 附带的用户数据（预设、练习记录、曲库）；
 *          电纸书：减少动画与阴影（墨水屏刷新慢）
 *  - Windows（WebView2）：无需处理
 * =================================================================== */
(function () {
  'use strict';
  const isAndroid = typeof window.PRAndroid !== 'undefined';
  const wv2 = !isAndroid && window.chrome && window.chrome.webview;

  /* ---------- 下载网页文本（绕过跨域限制，由原生层下载）：iReal 歌单导入用 ---------- */
  const pending = {}; let seq = 0;
  const done = (id, ok, text) => { const p = pending[id]; if (!p) return; delete pending[id]; clearTimeout(p.t); if (ok) p.res(text); else p.rej(new Error(text || '下载失败')); };
  window.__prFetchDone = done;
  if (wv2) wv2.addEventListener('message', (e) => {
    const m = typeof e.data === 'string' ? e.data : ''; if (!m.startsWith('fetch\n')) return;
    const a = m.indexOf('\n', 6), b = m.indexOf('\n', a + 1);
    done(m.slice(6, a), m.slice(a + 1, b) === '1', m.slice(b + 1));
  });
  function fetchText(url) {
    if (!isAndroid && !wv2) return fetch(url).then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }); // 普通浏览器：多半会被跨域拦下
    return new Promise((res, rej) => {
      const id = 'f' + (++seq);
      pending[id] = { res, rej, t: setTimeout(() => done(id, false, '超时（60 秒）'), 60000) };
      if (isAndroid) window.PRAndroid.fetchText(id, url); else wv2.postMessage('fetch\n' + id + '\n' + url);
    });
  }
  window.SRPlatform = { isAndroid, fetchText, canFetch: !!(isAndroid || wv2) };
  if (!isAndroid) return;
  document.documentElement.classList.add('android');

  /* ---------- 导出文件 ---------- */
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download && /^blob:|^data:/.test(this.href)) {
      const name = this.download;
      fetch(this.href).then((r) => r.arrayBuffer()).then((buf) => {
        const u = new Uint8Array(buf); let s = '';
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        window.PRAndroid.saveFile(name, btoa(s));
      });
      return;
    }
    return origClick.call(this);
  };

  /* ---------- 告诉原生是否在视奏练习页（翻页键 / 音量键换谱）：观察 body 的 class 变化 ---------- */
  const syncSight = () => {
    const b = document.body; if (!b) return;
    const on = (b.classList.contains('v-practice') || b.classList.contains('v-library') || b.classList.contains('v-perform') || b.classList.contains('v-performSong')) && !b.classList.contains('showSettings');
    if (on !== syncSight.last) { syncSight.last = on; try { window.PRAndroid.setSightPage(on); } catch (e) { /* 旧版原生 */ } }
  };
  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(syncSight).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    syncSight();
  });

  /* ---------- 返回键：关闭设置面板 / 返回上一级；在主页时返回 false 让原生退出 ---------- */
  window.__androidBack = function () {
    const b = document.body;
    if (b.classList.contains('showSettings')) { const c = document.getElementById('btnClose'); if (c) c.click(); return true; }
    if (b.classList.contains('bMixOpen')) { b.classList.remove('bMixOpen'); return true; }
    if (document.fullscreenElement) { document.exitFullscreen(); return true; }
    const map = { 'v-practice': 'btnHome', 'v-rhythm': 'rHome', 'v-band': 'bHome', 'v-library': 'libHome', 'v-hub': 'hubBack', 'v-stats': 'btnStatsBack', 'v-trans': 'txHome', 'v-pitch': 'peHome' };
    for (const cls in map) if (b.classList.contains(cls)) { const el = document.getElementById(map[cls]); if (el) { el.click(); return true; } }
    return false;
  };

  /* ---------- 首次启动：导入随 APK 附带的数据 ---------- */
  window.__srSeedReady = (async function () {
    // 已经装过旧版（pr.seeded=1）时：只补导入新增的演奏曲库，不覆盖已有的预设与练习记录
    // 已是 pr.seeded=2 时：只补导入跟唱录音（及其 srsolo:* 设置），不动其他数据
    const seeded = localStorage.getItem('pr.seeded');
    if (seeded === '3') return false;
    let soloN = 0;
    try { soloN = await importSolo(); } catch (e) { /* 没有附带录音 */ }
    if (soloN) localStorage.removeItem('srtrans.soloMerged'); // 新附带的跟唱录音进了旧库 srsolo：让录音练习重新并入
    if (seeded === '2') {
      try { const r = await fetch('userdata.json'); if (r.ok) { const u = await r.json(); if (u && u.ls) Object.entries(u.ls).forEach(([k, v]) => { if ((/^srsolo:/.test(k) || k === 'srgen.solo.last') && localStorage.getItem(k) == null) localStorage.setItem(k, v); }); } } catch (e) { /* */ }
      localStorage.setItem('pr.seeded', '3');
      if (soloN) location.reload();
      return !!soloN;
    }
    let d = null;
    if (!seeded) {
      try { const r = await fetch('userdata.json'); if (r.ok) d = await r.json(); } catch (e) { /* 没有附带数据 */ }
      if (d && d.ls) Object.entries(d.ls).forEach(([k, v]) => { if (localStorage.getItem(k) == null) localStorage.setItem(k, v); });
    }
    // 演奏曲库（本机导入的曲谱，如 Wikifonia）：另存一个文件，体积较大
    let perf = null;
    try { const r2 = await fetch('perform_books.json'); if (r2.ok) perf = await r2.json(); } catch (e) { /* 没有 */ }
    if (perf && perf.length) {
      await new Promise((res) => {
        const r = indexedDB.open('srperf', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(perf, 'books'); t.oncomplete = res; t.onerror = res; };
        r.onerror = res;
      });
    }
    if (d && d.lib) {
      await new Promise((res) => {
        const r = indexedDB.open('srlib', 1);
        r.onupgradeneeded = () => r.result.createObjectStore('kv');
        r.onsuccess = () => { const t = r.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(d.lib, 'lib'); t.oncomplete = res; t.onerror = res; };
        r.onerror = res;
      });
    }
    localStorage.setItem('pr.seeded', '3');
    // 其他模块在加载时已读取过（空的）存储：导入后重新加载一次页面
    if (d || perf || soloN) location.reload();
    return !!(d || perf || soloN);
  })();

  /* 跟唱录音：solo/index.json 列出文件与波形峰值，音频本体在 solo/<n>.bin；已存在的同 id 文件不覆盖 */
  async function importSolo() {
    const r = await fetch('solo/index.json'); if (!r.ok) return 0;
    const list = await r.json(); if (!list || !list.length) return 0;
    const db = await new Promise((res, rej) => { const q = indexedDB.open('srsolo', 1); q.onupgradeneeded = () => q.result.createObjectStore('files', { keyPath: 'id' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
    let n = 0;
    for (const it of list) {
      const has = await new Promise((res) => { const q = db.transaction('files').objectStore('files').getKey(it.id); q.onsuccess = () => res(q.result != null); q.onerror = () => res(false); });
      if (has) continue;
      const fr = await fetch(it.file); if (!fr.ok) continue;
      const blob = new Blob([await fr.arrayBuffer()], { type: it.type || 'audio/mp4' });
      let peaks = null;
      if (it.peaks) { const bin = atob(it.peaks.data), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); peaks = { rate: it.peaks.rate, duration: it.peaks.duration, data: u }; }
      const rec = { id: it.id, name: it.name, size: it.size, type: it.type, added: it.added || Date.now(), opened: it.opened, blob, peaks };
      await new Promise((res) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').put(rec); t.oncomplete = res; t.onerror = res; });
      n++;
    }
    return n;
  }
})();
