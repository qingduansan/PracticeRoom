/* ===================================================================
 * 训练统计：记录练习时长（窗口可见且在练习页时计时），绘制统计图
 * 数据：localStorage 'srgen.stats.v1' = { sessions: [{start, end, sec, preset, sets}] }
 * =================================================================== */
const SRStats = (function () {
  'use strict';
  const KEY = 'srgen.stats.v1';
  const IDLE_SEC = 300; // 5 分钟无任何操作则暂停计时
  let data;
  function load() {
    try { data = JSON.parse(localStorage.getItem(KEY)) || null; } catch (e) { data = null; }
    if (!data || !Array.isArray(data.sessions)) data = { sessions: [] };
  }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { /* ignore */ } }
  load();

  /* ---------- 计时 ---------- */
  let cur = null, lastTick = 0, lastAct = Date.now(), timerId = 0, onTickCb = null;
  const active = () => document.visibilityState === 'visible' && (Date.now() - lastAct) / 1000 < IDLE_SEC;
  function bump() { lastAct = Date.now(); }
  ['keydown', 'pointerdown', 'wheel', 'pointermove'].forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

  const CATS = [{ id: 'sight', name: '视奏' }, { id: 'rhythm', name: '节奏' }, { id: 'improv', name: '即兴' }, { id: 'perform', name: '演奏' }, { id: 'solo', name: '跟唱' }, { id: 'trans', name: '扒带' }, { id: 'pitch', name: '音高' }];
  const catOf = (s) => s.cat || 'sight';
  function start(presetName, cat) {
    if (cur) return;
    cur = { start: Date.now(), end: Date.now(), sec: 0, preset: presetName || '', sets: 1, cat: cat || 'sight' };
    data.sessions.push(cur);
    lastTick = Date.now(); bump();
    timerId = setInterval(tick, 1000);
    tick();
  }
  function tick() {
    if (!cur) return;
    const now = Date.now();
    const dt = (now - lastTick) / 1000;
    lastTick = now;
    const on = active();
    if (on && dt > 0 && dt < 5) { cur.sec += dt; cur.end = now; }
    if (Math.floor(cur.sec) % 10 === 0) save();
    if (onTickCb) onTickCb(cur.sec, on);
  }
  function stop() {
    if (!cur) return;
    tick();
    clearInterval(timerId);
    if (cur.sec < 10) data.sessions.splice(data.sessions.indexOf(cur), 1); // 少于 10 秒不记录
    else cur.sec = Math.round(cur.sec);
    cur = null; save();
  }
  function newSet() { if (cur) cur.sets++; }
  function setPreset(n) { if (cur) cur.preset = n; }
  function onTick(cb) { onTickCb = cb; }
  window.addEventListener('beforeunload', () => { if (cur) { cur.sec = Math.round(cur.sec); save(); } });
  window.addEventListener('pagehide', () => { if (cur) save(); });

  /* ---------- 汇总 ---------- */
  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  function byDay(cat) {
    const m = {};
    data.sessions.forEach((s) => { if (cat && catOf(s) !== cat) return; const k = dayKey(new Date(s.start)); m[k] = (m[k] || 0) + s.sec; });
    return m;
  }
  function fmtDur(sec, long) {
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600), mi = Math.floor((sec % 3600) / 60);
    if (long) return h ? `${h} 小时 ${mi} 分` : `${mi} 分钟`;
    if (h) return `${h}h ${pad(mi)}m`;
    if (mi) return `${mi}m`;
    return `${sec}s`;
  }
  function fmtClock(sec) {
    sec = Math.floor(sec);
    const h = Math.floor(sec / 3600), mi = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${pad(mi)}:${pad(s)}` : `${mi}:${pad(s)}`;
  }
  function streak(days) {
    let n = 0; const d = new Date();
    if (!days[dayKey(d)]) d.setDate(d.getDate() - 1); // 今天还没练不打断连续记录
    while (days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  function todaySec() { return byDay()[dayKey(new Date())] || 0; }
  function todayByCat() { const k = dayKey(new Date()), o = {}; CATS.forEach((c) => { o[c.id] = byDay(c.id)[k] || 0; }); return o; }

  /* ---------- 绘图工具 ---------- */
  const NS = 'http://www.w3.org/2000/svg';
  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function tipShow(ev, valueText, labelText) {
    const t = document.getElementById('tip');
    t.innerHTML = '';
    const b = document.createElement('b'); b.textContent = valueText; t.appendChild(b);
    t.appendChild(document.createElement('br'));
    const sp = document.createElement('span'); sp.textContent = labelText; sp.style.color = 'var(--muted)'; t.appendChild(sp);
    t.style.display = 'block';
    const x = Math.min(window.innerWidth - t.offsetWidth - 8, ev.clientX + 14);
    t.style.left = x + 'px'; t.style.top = (ev.clientY - t.offsetHeight - 10) + 'px';
  }
  const tipHide = () => { document.getElementById('tip').style.display = 'none'; };
  function niceMax(v) {
    if (v <= 0) return 1;
    const steps = [1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300, 480, 600];
    for (const s of steps) if (s * 4 >= v) return s * 4;
    return Math.ceil(v / 100) * 100;
  }
  /* 竖向柱状图（两类堆叠）：items [{label, sub, parts:[分钟, 分钟], today}] */
  function barChart(container, items, opt) {
    const W = 1000, H = 260, mL = 44, mR = 8, mT = 22, mB = 34;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': opt.aria || '' });
    items.forEach((it) => { it.value = it.parts.reduce((a, b) => a + b, 0); });
    const max = niceMax(Math.max(...items.map((i) => i.value), 0));
    const pw = W - mL - mR, ph = H - mT - mB;
    for (let k = 0; k <= 4; k++) {
      const y = mT + ph - (ph * k) / 4;
      el('line', { x1: mL, x2: W - mR, y1: y, y2: y, class: 'grid' }, svg);
      const t = el('text', { x: mL - 6, y: y + 4, 'text-anchor': 'end', class: 'axis' }, svg);
      t.textContent = fmtAxis((max * k) / 4);
    }
    const n = items.length, slot = pw / n;
    const bw = Math.max(2, Math.min(42, slot - 2));
    const every = Math.ceil(n / (opt.maxLabels || 16));
    let maxI = -1; items.forEach((it, i) => { if (it.value > 0 && (maxI < 0 || it.value > items[maxI].value)) maxI = i; });
    items.forEach((it, i) => {
      const x = mL + slot * i + (slot - bw) / 2;
      const h = (it.value / max) * ph;
      const y = mT + ph - h;
      // 自下而上堆叠：底部贴基线（直角），只有最顶段有 4px 圆角；段间 2px 背景色间隙
      let yb = mT + ph;
      const segs = it.parts.map((v, k) => ({ v, k })).filter((p) => p.v > 0);
      segs.forEach((p, j) => {
        const sh = (p.v / max) * ph;
        const top = yb - sh;
        const gap = j < segs.length - 1 ? 0 : 0;
        const y1 = j > 0 ? top : top, y2 = j > 0 ? yb - 2 : yb;
        if (y2 - y1 > 0.5) {
          const last = j === segs.length - 1;
          const r = last ? Math.min(4, bw / 2, y2 - y1) : 0;
          const d = r ? `M${x},${y2} V${y1 + r} Q${x},${y1} ${x + r},${y1} H${x + bw - r} Q${x + bw},${y1} ${x + bw},${y1 + r} V${y2} Z` : `M${x},${y2} V${y1} H${x + bw} V${y2} Z`;
          el('path', { d, class: 'bar s' + (p.k + 1) + (it.today ? ' today' : '') }, svg);
        }
        yb = top; void gap;
      });
      if (i % every === 0 || i === n - 1) {
        const t = el('text', { x: x + bw / 2, y: H - mB + 16, 'text-anchor': 'middle', class: 'axis' }, svg);
        t.textContent = it.label;
      }
      if (i === maxI && it.value > 0) {
        const t = el('text', { x: x + bw / 2, y: y - 6, 'text-anchor': 'middle', class: 'lbl' }, svg);
        t.textContent = fmtDur(it.value * 60);
      }
      const hit = el('rect', { x: mL + slot * i, y: mT, width: slot, height: ph, fill: 'transparent', tabindex: 0 }, svg);
      const show = (ev) => tipShow(ev, fmtDur(it.value * 60, true), (it.sub || it.label) + (it.value ? '  ·  ' + CATS.map((c, k) => `${c.name} ${fmtDur(it.parts[k] * 60, true)}`).join('，') : ''));
      hit.addEventListener('pointermove', show);
      hit.addEventListener('pointerleave', tipHide);
      hit.addEventListener('focus', () => { const r = hit.getBoundingClientRect(); show({ clientX: r.left + r.width / 2, clientY: r.top + 30 }); });
      hit.addEventListener('blur', tipHide);
    });
    el('line', { x1: mL, x2: W - mR, y1: mT + ph, y2: mT + ph, stroke: 'var(--muted)', 'stroke-width': 1 }, svg);
    container.appendChild(svg);
  }
  function fmtAxis(min) {
    if (min === 0) return '0';
    if (min >= 60) { const h = min / 60; return (Number.isInteger(h) ? h : h.toFixed(1)) + 'h'; }
    return Math.round(min) + 'm';
  }
  /* 年度热力图（按周列） */
  function heatmap(container, days) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const start = new Date(today); start.setDate(start.getDate() - 7 * 52 - today.getDay());
    const cell = 14, gap = 3, mL = 28, mT = 18;
    const weeks = 53;
    const W = mL + weeks * (cell + gap), H = mT + 7 * (cell + gap) + 4;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, class: 'heat', role: 'img', 'aria-label': '过去一年每日练习时长' });
    ['日', '一', '二', '三', '四', '五', '六'].forEach((d, i) => {
      if (i % 2 === 1) { const t = el('text', { x: 0, y: mT + i * (cell + gap) + 11, class: 'axis' }, svg); t.textContent = d; }
    });
    const level = (min) => (min <= 0 ? 0 : min < 15 ? 1 : min < 30 ? 2 : min < 60 ? 3 : 4);
    const fills = ['', 'var(--heat1)', 'var(--heat2)', 'var(--heat3)', 'var(--heat4)'];
    const d = new Date(start); let lastMonth = -1;
    for (let w = 0; w < weeks; w++) {
      for (let k = 0; k < 7; k++) {
        if (d > today) break;
        const key = dayKey(d), min = (days[key] || 0) / 60, lv = level(min);
        const x = mL + w * (cell + gap), y = mT + k * (cell + gap);
        const r = el('rect', { x, y, width: cell, height: cell, rx: 3, class: 'c' + lv, tabindex: -1 }, svg);
        if (lv) r.setAttribute('fill', fills[lv]);
        const label = `${d.getMonth() + 1}月${d.getDate()}日`;
        r.addEventListener('pointermove', (ev) => tipShow(ev, min ? fmtDur(min * 60, true) : '未练习', label));
        r.addEventListener('pointerleave', tipHide);
        if (k === 0 && d.getMonth() !== lastMonth) {
          lastMonth = d.getMonth();
          const t = el('text', { x, y: mT - 5, class: 'axis' }, svg); t.textContent = (d.getMonth() + 1) + '月';
        }
        d.setDate(d.getDate() + 1);
      }
    }
    container.appendChild(svg);
    const lg = document.createElement('div');
    lg.className = 'hint';
    lg.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px';
    lg.innerHTML = '少 ' + [0, 1, 2, 3, 4].map((l) => `<span style="display:inline-block;width:12px;height:12px;border-radius:3px;background:${l ? fills[l] : 'var(--panel2)'}"></span>`).join('') + ' 多 <span style="margin-left:10px">（&lt;15 分 / 15–30 / 30–60 / ≥60 分钟）</span>';
    container.appendChild(lg);
  }

  function legend() {
    const d = document.createElement('div');
    d.className = 'legend';
    CATS.forEach((c, k) => {
      const it = document.createElement('span');
      const sw = document.createElement('i'); sw.className = 'sw s' + (k + 1);
      it.appendChild(sw); it.appendChild(document.createTextNode(c.name));
      d.appendChild(it);
    });
    return d;
  }
  /* ---------- 统计页 ---------- */
  let range = 30;
  function renderPage(root) {
    root.innerHTML = '';
    const days = byDay();
    const total = data.sessions.reduce((a, s) => a + s.sec, 0);
    const now = new Date();
    const sumSince = (n) => { let t = 0; const d = new Date(); for (let i = 0; i < n; i++) { t += days[dayKey(d)] || 0; d.setDate(d.getDate() - 1); } return t; };
    const weekStart = new Date(now); weekStart.setDate(now.getDate() - ((now.getDay() + 6) % 7));
    let thisWeek = 0; for (let d = new Date(weekStart); d <= now; d.setDate(d.getDate() + 1)) thisWeek += days[dayKey(d)] || 0;
    const activeDays = Object.keys(days).length;
    const tiles = document.createElement('div'); tiles.className = 'tiles';
    const tile = (l, v, s) => { const t = document.createElement('div'); t.className = 'tile'; t.innerHTML = '<div class="l"></div><div class="v"></div><div class="s"></div>'; t.children[0].textContent = l; t.children[1].textContent = v; t.children[2].textContent = s || ''; tiles.appendChild(t); };
    const totalOf = (c) => data.sessions.filter((x) => catOf(x) === c).reduce((a, x) => a + x.sec, 0);
    tile('累计训练', (total / 3600).toFixed(1) + ' 小时', CATS.map((c) => `${c.name} ${(totalOf(c.id) / 3600).toFixed(1)} h`).join(' · '));
    tile('今天', fmtDur(days[dayKey(now)] || 0, true));
    tile('本周', fmtDur(thisWeek, true), '周一起算');
    tile('最近 30 天', fmtDur(sumSince(30), true), `日均 ${fmtDur(sumSince(30) / 30, true)}`);
    tile('连续打卡', streak(days) + ' 天', `共练习 ${activeDays} 天`);
    root.appendChild(tiles);

    if (!data.sessions.length) {
      const e = document.createElement('div'); e.className = 'card hint';
      e.textContent = '还没有练习记录。进入练习页后会自动计时（切换到其他窗口或 5 分钟无操作时自动暂停）。';
      root.appendChild(e);
    }

    // 每日柱状图
    const c1 = document.createElement('div'); c1.className = 'card';
    c1.innerHTML = '<div class="row" style="margin:0 0 8px"><h4 style="flex:1">每日训练时长</h4></div><div class="chart"></div>';
    const segWrap = document.createElement('div'); segWrap.className = 'seg';
    [[7, '7 天'], [30, '30 天'], [90, '90 天']].forEach(([n, l]) => {
      const d = document.createElement('div'); d.textContent = l; if (n === range) d.className = 'sel';
      d.onclick = () => { range = n; renderPage(root); };
      segWrap.appendChild(d);
    });
    c1.firstChild.appendChild(segWrap);
    const dayC = CATS.map((c) => byDay(c.id));
    const items = [];
    for (let i = range - 1; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const wd = '日一二三四五六'[d.getDay()];
      items.push({ label: range <= 7 ? `${d.getMonth() + 1}/${d.getDate()} 周${wd}` : `${d.getMonth() + 1}/${d.getDate()}`, sub: `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 周${wd}`, parts: dayC.map((m) => (m[dayKey(d)] || 0) / 60), today: i === 0 });
    }
    c1.appendChild(legend());
    barChart(c1.querySelector('.chart'), items, { aria: `最近 ${range} 天每日训练时长`, maxLabels: range <= 7 ? 7 : 15 });
    root.appendChild(c1);

    // 每周柱状图（12 周）
    const c2 = document.createElement('div'); c2.className = 'card';
    c2.innerHTML = '<h4>每周训练时长（最近 12 周）</h4><div class="chart" style="margin-top:8px"></div>';
    const wk = [];
    for (let i = 11; i >= 0; i--) {
      const s = new Date(weekStart); s.setDate(s.getDate() - 7 * i);
      const t = CATS.map(() => 0); const e = new Date(s);
      for (let k = 0; k < 7; k++) { dayC.forEach((m, c) => { t[c] += m[dayKey(e)] || 0; }); e.setDate(e.getDate() + 1); }
      const end = new Date(s); end.setDate(end.getDate() + 6);
      wk.push({ label: `${s.getMonth() + 1}/${s.getDate()}`, sub: `${s.getMonth() + 1}/${s.getDate()} – ${end.getMonth() + 1}/${end.getDate()} 这一周`, parts: t.map((x) => x / 60), today: i === 0 });
    }
    c2.appendChild(legend());
    barChart(c2.querySelector('.chart'), wk, { aria: '最近 12 周每周训练时长', maxLabels: 12 });
    root.appendChild(c2);

    // 热力图
    const c3 = document.createElement('div'); c3.className = 'card';
    c3.innerHTML = '<h4>过去一年</h4><div class="chart" style="margin-top:8px"></div>';
    heatmap(c3.querySelector('.chart'), days);
    root.appendChild(c3);

    // 记录表
    const c4 = document.createElement('div'); c4.className = 'card';
    c4.innerHTML = '<h4>练习记录</h4>';
    const det = document.createElement('details');
    det.innerHTML = '<summary>展开表格（最近 100 次）</summary>';
    const tb = document.createElement('table'); tb.className = 'st';
    tb.innerHTML = '<tr><th>日期</th><th>开始</th><th>类别</th><th>时长</th><th>预设</th><th>谱数</th><th></th></tr>';
    data.sessions.slice(-100).reverse().forEach((s) => {
      const d = new Date(s.start);
      const tr = document.createElement('tr');
      [dayKey(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`, (CATS.find((c) => c.id === catOf(s)) || CATS[0]).name, fmtDur(s.sec, true), s.preset || '', catOf(s) === 'sight' ? (s.sets || 1) : '—'].forEach((v) => { const td = document.createElement('td'); td.textContent = v; tr.appendChild(td); });
      const td = document.createElement('td');
      if (s !== cur) {
        const b = document.createElement('button'); b.className = 'btn'; b.textContent = '删除'; b.style.padding = '2px 8px';
        b.onclick = () => { if (confirm('删除这条练习记录？')) { data.sessions.splice(data.sessions.indexOf(s), 1); save(); renderPage(root); } };
        td.appendChild(b);
      }
      tr.appendChild(td);
      tb.appendChild(tr);
    });
    det.appendChild(tb); c4.appendChild(det);
    const r = document.createElement('div'); r.className = 'row'; r.style.marginTop = '12px';
    const bE = document.createElement('button'); bE.className = 'btn'; bE.textContent = '导出 CSV';
    bE.onclick = () => {
      const lines = ['日期,开始时间,类别,时长(分钟),预设,谱数'];
      data.sessions.forEach((s) => { const d = new Date(s.start); lines.push([dayKey(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`, (CATS.find((c) => c.id === catOf(s)) || CATS[0]).name, (s.sec / 60).toFixed(1), '"' + String(s.preset || '').replace(/"/g, '""') + '"', s.sets || 1].join(',')); });
      const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'PracticeRoom_练习记录.csv'; a.click();
    };
    r.appendChild(bE);
    c4.appendChild(r);
    root.appendChild(c4);
  }

  return { CATS, todayByCat, start, stop, newSet, setPreset, onTick, renderPage, todaySec, fmtDur, fmtClock, streak: () => streak(byDay()), get data() { return data; }, _save: save };
})();
