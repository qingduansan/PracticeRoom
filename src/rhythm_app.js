/* ===================================================================
 * 节奏练习器：界面（主页卡片、设置、练习页、麦克风波形与复盘）
 * 依赖：SRRhythm、SRRhythmAudio、SRStats，以及 app.js 暴露的 window.__srShared
 * =================================================================== */
(function () {
  'use strict';
  const R = SRRhythm, A = SRRhythmAudio;
  const $ = (id) => document.getElementById(id);
  const LS = 'srgen.rhythm.v1';
  const sh = () => window.__srShared;
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  /* ---------- 设置与预设 ---------- */
  function defaults() {
    return {
      meter: '4/4', style: 'eighth', sub: 2, swing: 50, bpm: 90,
      custom: null, // 自定义 pattern（bars）
      cycle: false, playBars: 4, restBars: 2, fadeIn: false, fadeOut: false,
      countIn: 1, accentOn: true, kitId: 'woodblock', vol: { accent: 1, down: 0.8, sub: 0.6 }, master: 1,
      showSilent: false, mic: false, latencyMs: 0, tolMs: 40,
    };
  }
  const merge = (s) => { const d = defaults(); const o = Object.assign(d, s || {}); o.vol = Object.assign(defaults().vol, (s && s.vol) || {}); return o; };
  function builtins() {
    const P = (id, name, o) => ({ id: 'r_' + id, name, settings: merge(o) });
    return [
      P('eighth', '八分音符 · 4/4', { style: 'eighth' }),
      P('sixteenth', '十六分音符 · 4/4', { style: 'sixteenth', bpm: 70 }),
      P('triplet', '八分三连音 · 4/4', { style: 'triplet', bpm: 80 }),
      P('swing', 'Swing 八分 · 4/4', { style: 'swing8', swing: 67, bpm: 120 }),
      P('shuffle', 'Shuffle · 4/4', { style: 'shuffle', bpm: 100 }),
      P('backbeat', '只响 2、4 拍 · 循环 4+2', { style: 'backbeat', bpm: 110, cycle: true, playBars: 4, restBars: 2 }),
      P('offbeat', '只响反拍 · 循环 4+4', { style: 'offbeat', bpm: 90, cycle: true, playBars: 4, restBars: 4 }),
      P('tresillo', 'Tresillo 3+3+2', { style: 'tresillo', bpm: 90 }),
      P('clave', 'Son clave 3-2', { style: 'clave32', bpm: 100 }),
      P('funk', '放克十六分切分', { style: 'funk2', bpm: 85 }),
      P('68', '6/8 复拍子 · 循环 2+2', { meter: '6/8', style: 'compound', bpm: 60, cycle: true, playBars: 2, restBars: 2 }),
      P('78', '7/8（2+2+3）', { meter: '7/8', style: 'eighth', bpm: 200 }),
    ];
  }
  let store;
  function load() {
    try { store = JSON.parse(localStorage.getItem(LS)); } catch (e) { store = null; }
    if (!store || !Array.isArray(store.presets)) store = { presets: builtins(), current: 'r_eighth' };
    store.presets.forEach((p) => { p.settings = merge(p.settings); });
    if (!store.presets.find((p) => p.id === store.current)) store.current = store.presets[0].id;
    S = merge(store.working || store.presets.find((p) => p.id === store.current).settings);
  }
  const save = () => { try { store.working = S; localStorage.setItem(LS, JSON.stringify(store)); } catch (e) { /* */ } };
  let S;
  const cur = () => store.presets.find((p) => p.id === store.current);

  /* 生成当前 pattern（多小节） */
  function currentPattern() {
    const st = R.STYLE[S.style];
    if (S.style === 'custom' && S.custom && S.custom.meter === S.meter) return S.custom.bars;
    if (!R.styleSupports(st, S.meter)) return R.buildPattern('eighth', S.meter, 2).bars;
    return R.buildPattern(S.style, S.meter, st.kind === 'bar' ? null : S.sub).bars;
  }
  function audioCfg() {
    const st = R.STYLE[S.style];
    const usesSwing = st.swing != null || S.style === 'custom';
    return {
      meter: S.meter, bpm: S.bpm, pattern: currentPattern(), swing: usesSwing ? S.swing : 50,
      cycle: S.cycle, playBars: S.playBars, restBars: S.restBars, fadeIn: S.fadeIn, fadeOut: S.fadeOut,
      countIn: S.countIn, vol: S.vol, master: S.master, kitId: S.kitId, accentOn: S.accentOn,
    };
  }

  /* ---------- 主页卡片 ---------- */
  function describe(s) {
    s = merge(s);
    const st = R.STYLE[s.style] || R.STYLE.eighth;
    let d = `${R.METERS[s.meter].label} · ${st.name} · ${R.beatName(s.meter)}=${s.bpm}`;
    if (s.cycle) d += ` · 响 ${s.playBars} 停 ${s.restBars}`;
    return d;
  }
  function renderHome() {
    const g = $('rhyPresets');
    if (!g) return;
    g.innerHTML = '';
    store.presets.forEach((pr) => {
      const c = h('<div class="pcard" tabindex="0"><div class="t"></div><div class="d"></div></div>');
      c.querySelector('.t').textContent = pr.name;
      c.querySelector('.d').textContent = describe(pr.settings);
      const go = () => { store.current = pr.id; S = merge(JSON.parse(JSON.stringify(pr.settings))); save(); enter(); };
      c.onclick = go; c.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      g.appendChild(c);
    });
  }

  /* ---------- 练习页 ---------- */
  let active = false;
  function enter() {
    sh().showView('rhythm');
    active = true;
    SRStats.start(cur() ? cur().name : '节奏练习', 'rhythm');
    buildPractice();
  }
  function leave() {
    if (!active) return;
    active = false;
    stopPlay();
    A.micStop(); recBuf = null; // 释放麦克风数据
    SRStats.stop();
  }

  function buildPractice() {
    $('rBpm').value = S.bpm;
    $('rBpmLbl').textContent = R.beatName(S.meter) + '=';
    renderGrid();
    renderInfo();
    $('rMic').classList.toggle('on', !!A.micState());
    resizeWave();
  }
  /* 节拍网格：每小节、每拍、每格；点击格子可开关（自动转为自定义） */
  function renderGrid() {
    const pat = currentPattern();
    const g = $('rGrid');
    g.innerHTML = '';
    pat.forEach((bar, bi) => {
      const barEl = h(`<div class="rbar"><div class="rbarno">${pat.length > 1 ? '第 ' + (bi + 1) + ' 小节' : ''}</div><div class="rbeats"></div></div>`);
      bar.forEach((row, b) => {
        const be = h(`<div class="rbeat"><div class="rbn">${b + 1}</div><div class="rslots"></div></div>`);
        row.forEach((on, j) => {
          const kind = j === 0 ? (b === 0 ? 'accent' : 'down') : 'sub';
          const sl = h(`<div class="rslot ${kind} ${on ? 'on' : ''}" data-bar="${bi}" data-beat="${b}" data-slot="${j}" title="${['正拍', '细分'][j ? 1 : 0]}（点击开关）"></div>`);
          sl.onclick = () => toggleSlot(bi, b, j);
          be.querySelector('.rslots').appendChild(sl);
        });
        barEl.querySelector('.rbeats').appendChild(be);
      });
      g.appendChild(barEl);
    });
  }
  function toggleSlot(bi, b, j) {
    const pat = JSON.parse(JSON.stringify(currentPattern()));
    pat[bi][b][j] = pat[bi][b][j] ? 0 : 1;
    S.custom = { meter: S.meter, bars: pat };
    S.style = 'custom';
    save(); renderGrid(); renderInfo();
    if (A.playing()) A.update(audioCfg());
  }
  function renderInfo() {
    const st = R.STYLE[S.style];
    let t = `${R.METERS[S.meter].label} · ${st.name}`;
    if (st.swing != null || S.style === 'custom') { if (S.swing !== 50) t += ` · swing ${S.swing}%`; }
    if (S.cycle) t += ` · 响 ${S.playBars} 小节 → 停 ${S.restBars} 小节`;
    $('rInfo').textContent = t;
  }
  function flash(ev) {
    const pat = currentPattern();
    const bi = ev.counting ? 0 : ((ev.bar % pat.length) + pat.length) % pat.length;
    document.querySelectorAll('#rGrid .rslot.hit').forEach((x) => x.classList.remove('hit'));
    document.querySelectorAll('#rGrid .rbar').forEach((x, i) => x.classList.toggle('silent', !ev.play && !ev.counting));
    const show = ev.audible || (!ev.play && S.showSilent && ev.on) || ev.counting;
    if (show) {
      const el = document.querySelector(`#rGrid .rslot[data-bar="${bi}"][data-beat="${ev.beat}"][data-slot="${ev.slot}"]`);
      if (el) el.classList.add('hit');
    }
    if (ev.slot === 0 && ev.beat === 0) {
      const st = $('rState');
      if (ev.counting) st.textContent = '预备拍…';
      else if (S.cycle) st.textContent = `第 ${ev.cycleNo} 轮 · ${ev.play ? '发声' : '静音'} ${ev.inPhase}/${ev.play ? S.playBars : S.restBars} 小节`;
      else st.textContent = `第 ${ev.bar + 1} 小节`;
      st.classList.toggle('silent', !ev.play && !ev.counting);
    }
  }

  /* ---------- 播放 ---------- */
  let recBuf = null; // 本次录制：{events:[], t0}
  async function startPlay() {
    if (A.playing()) return;
    const cfg = audioCfg();
    const ses = await A.start(cfg, { onEvent: flash });
    recBuf = { events: ses.events, start: ses.t0, cfg: JSON.parse(JSON.stringify(cfg)) };
    if (A.micState()) A.micClear();
    $('rPlay').textContent = '■ 停止'; $('rPlay').classList.add('on');
    $('rReview').disabled = true;
    startWaveLoop();
  }
  function stopPlay() {
    if (!A.playing()) return;
    A.stop();
    $('rPlay').textContent = '▶ 开始'; $('rPlay').classList.remove('on');
    $('rState').textContent = '已停止'; $('rState').classList.remove('silent');
    document.querySelectorAll('#rGrid .rslot.hit').forEach((x) => x.classList.remove('hit'));
    document.querySelectorAll('#rGrid .rbar.silent').forEach((x) => x.classList.remove('silent'));
    $('rReview').disabled = !(A.micState() && recBuf && recBuf.events.length);
    if (!$('rReview').disabled && A.micState().onsets.length) showReview();
  }

  /* ---------- 麦克风波形（实时） ---------- */
  let waveRaf = 0, viewSec = 6;
  function resizeWave() {
    const c = $('rWave');
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.max(300, r.width * dpr); c.height = Math.max(120, r.height * dpr);
  }
  function startWaveLoop() {
    cancelAnimationFrame(waveRaf);
    const loop = () => { drawWave(); if (A.playing() || A.micState()) waveRaf = requestAnimationFrame(loop); };
    waveRaf = requestAnimationFrame(loop);
  }
  function css(v) { return getComputedStyle(document.body).getPropertyValue(v).trim(); }
  function drawWave(fixedEnd) {
    const c = $('rWave'); if (!c) return;
    const g = c.getContext('2d');
    const W = c.width, H = c.height, dpr = window.devicePixelRatio || 1;
    g.clearRect(0, 0, W, H);
    const m = A.micState();
    const now = fixedEnd != null ? fixedEnd : A.now();
    const t1 = now, t0 = now - viewSec;
    const X = (t) => ((t - t0) / viewSec) * W;
    const lat = (S.latencyMs || 0) / 1000;
    // 节拍器事件线
    const evs = recBuf ? recBuf.events : [];
    const line = css('--muted') || '#888';
    for (const e of evs) {
      if (e.t < t0 - 0.05 || e.t > t1 + 0.05) continue;
      if (!e.on && !(e.slot === 0)) continue;
      const x = X(e.t);
      g.beginPath();
      g.setLineDash(e.audible ? [] : [4 * dpr, 4 * dpr]);
      g.lineWidth = (e.kind === 'accent' ? 2.5 : e.kind === 'down' ? 1.6 : 1) * dpr;
      g.strokeStyle = e.kind === 'accent' ? css('--rAccent') : e.kind === 'down' ? css('--rDown') : css('--rSub');
      g.globalAlpha = e.on ? (e.audible ? 0.95 : 0.6) : 0.18;
      g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
    }
    g.setLineDash([]); g.globalAlpha = 1;
    // 静音小节底色
    if (recBuf) {
      const bars = {};
      evs.forEach((e) => { if (!e.play && e.t > t0 - 5 && e.t < t1 + 5) { (bars[e.bar] = bars[e.bar] || [e.t, e.t]); bars[e.bar][1] = Math.max(bars[e.bar][1], e.t); bars[e.bar][0] = Math.min(bars[e.bar][0], e.t); } });
      const bl = R.barEvents(recBuf.cfg, 0).len;
      g.fillStyle = css('--rSilentBg') || 'rgba(255,255,255,.04)';
      Object.values(bars).forEach(([a]) => { g.fillRect(X(a), 0, X(a + bl) - X(a), H); });
    }
    if (!m) {
      g.fillStyle = line; g.font = `${13 * dpr}px sans-serif`;
      g.fillText('麦克风未开启 —— 点击上方 🎤 开启后可显示振幅并在停止后复盘', 12 * dpr, H / 2);
      return;
    }
    // 振幅包络
    const rate = A.ENV_RATE;
    const i0 = Math.max(0, Math.floor((t0 + lat - m.t0) * rate)), i1 = Math.min(m.len, Math.ceil((t1 + lat - m.t0) * rate));
    const ink = css('--wave') || '#6f8cff';
    g.fillStyle = ink;
    const mid = H / 2;
    const step = Math.max(1, Math.floor((i1 - i0) / W));
    const gain = S.waveGain || 3;
    for (let i = i0; i < i1; i += step) {
      let mx = 0; for (let k = i; k < Math.min(i1, i + step); k++) mx = Math.max(mx, m.env[k]);
      const t = m.t0 + i / rate - lat;
      const a = Math.min(1, mx * gain) * (H * 0.46);
      g.fillRect(X(t), mid - a, Math.max(1, (step / rate / viewSec) * W), a * 2);
    }
    // 起音
    g.fillStyle = css('--text');
    for (const o of m.onsets) { const t = o.t - lat; if (t < t0 || t > t1) continue; g.beginPath(); g.arc(X(t), 7 * dpr, 3.5 * dpr, 0, 7); g.fill(); }
    // 电平
    const lv = Math.min(1, m.level * gain);
    $('rLevel').style.width = (lv * 100).toFixed(0) + '%';
  }

  /* ---------- 复盘 ---------- */
  function analyze() {
    const m = A.micState();
    if (!m || !recBuf) return null;
    const lat = (S.latencyMs || 0) / 1000;
    const onsets = m.onsets.map((o) => o.t - lat);
    const targets = recBuf.events.filter((e) => e.on && !e.counting);
    const dur = R.barEvents(recBuf.cfg, 0);
    const minGap = Math.min(...dur.evs.map((e, i, a) => (i ? e.t - a[i - 1].t : Infinity)).filter((x) => x > 0), 60 / recBuf.cfg.bpm);
    const win = Math.min(0.12, minGap * 0.45);
    const used = new Set();
    const res = targets.map((e) => {
      let best = -1, bd = Infinity;
      for (let i = 0; i < onsets.length; i++) { if (used.has(i)) continue; const d = onsets[i] - e.t; if (Math.abs(d) < Math.abs(bd) && Math.abs(d) <= win) { bd = d; best = i; } }
      if (best >= 0) used.add(best);
      return { t: e.t, play: e.play, kind: e.kind, dev: best >= 0 ? bd * 1000 : null };
    });
    const extra = onsets.length - used.size;
    const sum = (arr) => {
      const hit = arr.filter((x) => x.dev != null).map((x) => x.dev);
      if (!hit.length) return { n: arr.length, hit: 0, mean: null, sd: null, inTol: 0 };
      const mean = hit.reduce((a, b) => a + b, 0) / hit.length;
      const sd = Math.sqrt(hit.reduce((a, b) => a + (b - mean) * (b - mean), 0) / hit.length);
      return { n: arr.length, hit: hit.length, mean, sd, inTol: hit.filter((d) => Math.abs(d) <= S.tolMs).length };
    };
    return { res, extra, all: sum(res), play: sum(res.filter((x) => x.play)), silent: sum(res.filter((x) => !x.play)), win };
  }
  function showReview() {
    const a = analyze();
    const box = $('rReviewBox');
    box.style.display = 'block';
    if (!a || !a.res.length) { box.innerHTML = '<div class="hint">没有可复盘的数据。</div>'; return; }
    const f = (x) => (x == null ? '—' : (x > 0 ? '+' : '') + x.toFixed(0) + ' ms');
    const row = (name, s) => `<tr><td>${name}</td><td>${s.hit}/${s.n}</td><td>${s.n ? Math.round(100 * s.inTol / s.n) : 0}%</td><td>${f(s.mean)}</td><td>${s.sd == null ? '—' : '±' + s.sd.toFixed(0) + ' ms'}</td></tr>`;
    const tend = (s) => (s.mean == null ? '' : Math.abs(s.mean) < 10 ? '基本准确' : s.mean < 0 ? `平均抢拍 ${(-s.mean).toFixed(0)} ms` : `平均拖拍 ${s.mean.toFixed(0)} ms`);
    let txt = '';
    if (a.play.mean != null && a.silent.mean != null) {
      const d = a.silent.mean - a.play.mean;
      txt = `静音小节相对有声小节${Math.abs(d) < 10 ? '没有明显偏移' : d < 0 ? `偏早 ${(-d).toFixed(0)} ms（节拍器一停就有抢拍倾向）` : `偏晚 ${d.toFixed(0)} ms（节拍器一停就有拖拍倾向）`}；稳定度 ${a.play.sd.toFixed(0)} → ${a.silent.sd.toFixed(0)} ms。`;
    }
    box.innerHTML = `<div class="row" style="margin:0 0 8px"><h4 style="margin:0;flex:1">本次复盘</h4><span class="hint">正数 = 晚于节拍器；容差 ±${S.tolMs} ms；匹配窗口 ±${(a.win * 1000).toFixed(0)} ms</span></div>
      <table class="st"><tr><th></th><th>命中</th><th>容差内</th><th>平均偏差</th><th>稳定度（标准差）</th></tr>
      ${row('全部', a.all)}${S.cycle ? row('有声小节', a.play) + row('静音小节', a.silent) : ''}</table>
      <p class="hint" style="margin-top:8px">${[tend(a.all), txt, a.extra ? `另有 ${a.extra} 次多余的起音（不在任何目标附近）` : ''].filter(Boolean).join('；')}</p>
      <div class="hint">在下方波形上拖动或滚轮可左右查看；数据只保存在内存中，离开练习页或关闭程序即删除。</div>`;
    // 复盘模式下的波形可拖动
    reviewEnd = A.now();
    drawWave(reviewEnd);
  }
  let reviewEnd = null;

  /* ---------- 设置页（嵌入共用设置面板） ---------- */
  function seg(items, val, cb) {
    const g = h('<div class="seg"></div>');
    items.forEach(([v, l]) => { const d = h(`<div class="${String(v) === String(val) ? 'sel' : ''}">${l}</div>`); d.onclick = () => cb(v); g.appendChild(d); });
    return g;
  }
  function num(label, val, min, max, step, cb, hint) {
    const r = h(`<div class="row"><span style="min-width:150px">${label}</span><input type="number" min="${min}" max="${max}" step="${step}" value="${val}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`);
    r.querySelector('input').onchange = (e) => { let v = +e.target.value; if (isNaN(v)) return; v = Math.max(min, Math.min(max, v)); e.target.value = v; cb(v); };
    return r;
  }
  function ck(label, val, cb) {
    const c = h(`<label class="ck"><input type="checkbox" ${val ? 'checked' : ''}>${label}</label>`);
    c.querySelector('input').onchange = (e) => cb(e.target.checked);
    return c;
  }
  const TABS = [['rstyle', '🥁 节奏型'], ['rmeter', '¾ 拍号与速度'], ['rcycle', '🔁 响 / 停循环'], ['rsound', '🔊 音色与音量'], ['rmic', '🎤 麦克风与复盘'], ['rpreset', '💾 预设']];
  let tab = 'rstyle';
  function openSettings(t) {
    if (t) tab = t;
    sh().openPanel('节奏练习设置', TABS, tab, (id, page) => { tab = id; renderPage(id, page); }, () => { save(); if (active) { buildPractice(); if (A.playing()) A.update(audioCfg()); } else renderHome(); }, presetActions);
  }
  const presetActions = {
    saveCurrent: () => { cur().settings = JSON.parse(JSON.stringify(S)); save(); sh().toast(`已保存到「${cur().name}」`); },
    saveAs: () => {
      const n = prompt('预设名称：', cur().name + ' 副本'); if (!n || !n.trim()) return;
      const p = { id: 'r_' + Date.now(), name: n.trim(), settings: JSON.parse(JSON.stringify(S)) };
      store.presets.push(p); store.current = p.id; save(); sh().toast(`已保存预设「${p.name}」`);
    },
    reset: () => { if (confirm('恢复默认设置？（不影响已保存的预设）')) { S = defaults(); save(); openSettings(); } },
  };
  function changed(rerender, page) { save(); if (rerender && page) renderPage(tab, page); if (active) { buildPractice(); if (A.playing()) A.update(audioCfg()); } }

  function renderPage(id, p) {
    p.innerHTML = '';
    if (id === 'rstyle') {
      p.appendChild(h('<h3>🥁 节奏型</h3>'));
      p.appendChild(h('<p class="hint">选择节拍器每拍怎么响。选好后也可以在练习页的节拍格上直接点击开关每一格（会自动转为“自定义”）。</p>'));
      const cats = [...new Set(R.STYLES.map((s) => s.cat))];
      cats.forEach((c) => {
        p.appendChild(h(`<h4>${c}</h4>`));
        const g = h('<div class="gridsel c3"></div>');
        R.STYLES.filter((s) => s.cat === c).forEach((s) => {
          const ok = R.styleSupports(s, S.meter);
          const d = h(`<div class="${S.style === s.id ? 'sel' : ''} ${ok ? '' : 'dis'}"><b>${s.name}</b><div class="hint" style="margin:3px 0 0">${s.desc}${ok ? '' : `（仅 ${s.meters.join('、')}）`}</div></div>`);
          d.onclick = () => {
            if (!ok) { S.meter = s.meters[0]; }
            S.style = s.id;
            if (s.kind !== 'bar' && !s.custom) S.sub = s.sub;
            if (s.swing != null) S.swing = s.swing; else if (!s.custom) S.swing = 50;
            if (s.custom && !(S.custom && S.custom.meter === S.meter)) S.custom = { meter: S.meter, bars: R.buildPattern('eighth', S.meter, S.sub).bars };
            changed(true, p);
          };
          g.appendChild(d);
        });
        p.appendChild(g);
      });
      const st = R.STYLE[S.style];
      if (st.kind !== 'bar' && R.METERS[S.meter].unit !== 'irr') {
        p.appendChild(h('<h4>每拍细分</h4>'));
        p.appendChild(seg([[1, '1（四分）'], [2, '2（八分）'], [3, '3（三连音）'], [4, '4（十六分）'], [6, '6（六连音）']], S.sub, (v) => {
          S.sub = +v;
          if (S.style === 'custom') S.custom = { meter: S.meter, bars: R.buildPattern('eighth', S.meter, S.sub).bars.map((b) => b.map((r) => r.map(() => 1))) };
          changed(true, p);
        }));
      }
      if (st.swing != null || S.style === 'custom') {
        p.appendChild(h('<h4>Swing 比例</h4>'));
        const r = h(`<div class="row"><input type="range" min="50" max="75" step="1" value="${S.swing}" style="width:280px"><b>${S.swing}%</b><span class="hint">50% = 均分；67% ≈ 2:1（三连音感）；75% = 3:1。对每拍 2 格或 4 格生效</span></div>`);
        r.querySelector('input').oninput = (e) => { S.swing = +e.target.value; r.querySelector('b').textContent = S.swing + '%'; };
        r.querySelector('input').onchange = () => changed(false);
        p.appendChild(r);
        p.appendChild(seg([[50, 'Straight 1:1'], [60, 'Light'], [67, 'Classic 2:1'], [75, 'Hard 3:1']], S.swing, (v) => { S.swing = +v; changed(true, p); }));
      }
    } else if (id === 'rmeter') {
      p.appendChild(h('<h3>¾ 拍号与速度</h3>'));
      const g = h('<div class="gridsel c3"></div>');
      R.METER_ORDER.forEach((m) => {
        const d = h(`<div class="${S.meter === m ? 'sel' : ''}">${R.METERS[m].label}</div>`);
        d.onclick = () => {
          S.meter = m;
          const st = R.STYLE[S.style];
          if (!R.styleSupports(st, m)) { S.style = R.METERS[m].unit === '4.' ? 'compound' : 'eighth'; S.sub = R.STYLE[S.style].sub; S.swing = 50; }
          if (R.METERS[m].unit === '4.' && S.sub === 2 && st.kind !== 'bar') S.sub = 3;
          if (S.style === 'custom') S.custom = { meter: m, bars: R.buildPattern('eighth', m, S.sub).bars };
          changed(true, p);
        };
        g.appendChild(d);
      });
      p.appendChild(g);
      p.appendChild(h(`<p class="hint">速度按“每拍”计：x/4 为四分音符，x/2 为二分音符，6/8、9/8、12/8 为附点四分音符；5/8、7/8 按八分音符计（每拍 2 或 3 个八分）。</p>`));
      p.appendChild(num('速度（BPM）', S.bpm, 20, 400, 1, (v) => { S.bpm = v; changed(false); }));
      p.appendChild(num('预备拍（小节）', S.countIn, 0, 4, 1, (v) => { S.countIn = v; changed(false); }));
      p.appendChild(ck('每小节第一拍用重音音色', S.accentOn, (v) => { S.accentOn = v; changed(false); }));
    } else if (id === 'rcycle') {
      p.appendChild(h('<h3>🔁 响 / 停循环</h3>'));
      p.appendChild(ck('启用：播放 X 小节 → 静音 Y 小节 → 重复', S.cycle, (v) => { S.cycle = v; changed(true, p); }));
      p.appendChild(seg([['4,1', '入门 4+1'], ['4,2', '进阶 4+2'], ['2,2', '挑战 2+2'], ['4,4', '4+4'], ['1,3', '高阶 1+3']], `${S.playBars},${S.restBars}`, (v) => { const [a, b] = v.split(',').map(Number); S.playBars = a; S.restBars = b; S.cycle = true; changed(true, p); }));
      p.appendChild(num('播放小节 X', S.playBars, 1, 64, 1, (v) => { S.playBars = v; changed(false); }));
      p.appendChild(num('静音小节 Y', S.restBars, 1, 64, 1, (v) => { S.restBars = v; changed(false); }));
      p.appendChild(ck('播放段最后一小节渐弱', S.fadeOut, (v) => { S.fadeOut = v; changed(false); }));
      p.appendChild(ck('播放段第一小节渐强', S.fadeIn, (v) => { S.fadeIn = v; changed(false); }));
      p.appendChild(ck('静音小节也在节拍格上显示拍点（默认关闭，避免依赖视觉）', S.showSilent, (v) => { S.showSilent = v; changed(false); }));
      p.appendChild(h('<p class="hint">推荐练习顺序：完整细分 → 只响正拍 → 只响 2、4 → 只响反拍 → 开启循环逐步减少外部提示。静音期间内部仍按原速计时，恢复时从下一小节起点继续。</p>'));
    } else if (id === 'rsound') {
      p.appendChild(h('<h3>🔊 音色与音量</h3>'));
      p.appendChild(h('<p class="hint">每套音色都有三种可区分的声音：<b>每小节第一拍</b>（最低、最饱满）、<b>普通正拍</b>、<b>细分 / 反拍</b>（最高、最轻）。点击即试听“1 · 正拍 · 细分”。</p>'));
      const kits = A.kitList();
      [['真实采样（VCSL，CC0 公有领域）', true], ['合成音色', false]].forEach(([title, sampled]) => {
        p.appendChild(h(`<h4>${title}</h4>`));
        const g = h('<div class="gridsel c3"></div>');
        kits.filter((k) => k.sampled === sampled).forEach((k) => {
          const d = h(`<div class="${S.kitId === k.id ? 'sel' : ''}">${esc(k.name)}</div>`);
          d.onclick = () => { S.kitId = k.id; A.preview(k.id, S.vol); changed(true, p); };
          g.appendChild(d);
        });
        p.appendChild(g);
      });
      const vol = (label, key) => {
        const r = h(`<div class="row"><span style="min-width:150px">${label}</span><input type="range" min="0" max="1.5" step="0.05" value="${S.vol[key]}" style="width:240px"><b>${Math.round(S.vol[key] * 100)}%</b></div>`);
        r.querySelector('input').oninput = (e) => { S.vol[key] = +e.target.value; r.querySelector('b').textContent = Math.round(S.vol[key] * 100) + '%'; };
        r.querySelector('input').onchange = () => changed(false);
        p.appendChild(r);
      };
      p.appendChild(h('<h4>音量</h4>'));
      vol('每小节第一拍', 'accent'); vol('普通正拍', 'down'); vol('细分 / 反拍', 'sub');
      const mr = h(`<div class="row"><span style="min-width:150px">总音量</span><input type="range" min="0" max="1.5" step="0.05" value="${S.master}" style="width:240px"><b>${Math.round(S.master * 100)}%</b></div>`);
      mr.querySelector('input').oninput = (e) => { S.master = +e.target.value; mr.querySelector('b').textContent = Math.round(S.master * 100) + '%'; };
      mr.querySelector('input').onchange = () => changed(false);
      p.appendChild(mr);
      const b = h('<button class="btn">▶ 试听当前音色</button>'); b.onclick = () => A.preview(S.kitId, S.vol); p.appendChild(b);
      p.appendChild(h('<p class="hint" style="margin-top:14px">采样来自 Versilian Community Sample Library（VCSL），CC0 1.0 公有领域授权，可自由使用。</p>'));
    } else if (id === 'rmic') {
      p.appendChild(h('<h3>🎤 麦克风与复盘</h3>'));
      p.appendChild(h('<p class="hint">开启后，练习页下方会实时显示麦克风振幅，并用竖线标出节拍器应响的位置（实线 = 发声，虚线 = 静音小节中本该响的位置，粗线 = 每小节第一拍）。停止后自动给出复盘：命中率、平均早晚、稳定度，循环模式下分开统计有声与静音小节。<br><b>建议戴耳机</b>，否则麦克风会录到节拍器本身。录音只保存在内存中，离开练习页或关闭程序即删除，不写入硬盘。</p>'));
      p.appendChild(num('延迟补偿（毫秒）', S.latencyMs, -300, 500, 1, (v) => { S.latencyMs = v; changed(false); }, '声卡输入 + 输出延迟。可用下方“自动校准”测出'));
      p.appendChild(num('容差（毫秒）', S.tolMs, 5, 150, 1, (v) => { S.tolMs = v; changed(false); }, '偏差在此范围内算“准”'));
      p.appendChild(num('波形放大', S.waveGain || 3, 0.5, 30, 0.5, (v) => { S.waveGain = v; changed(false); }));
      p.appendChild(num('显示时长（秒）', viewSec, 2, 30, 1, (v) => { viewSec = v; }));
      const cal = h('<div class="row"><button class="btn">🎯 自动校准延迟</button><span class="hint">不戴耳机、把麦克风靠近扬声器，点击后会播放 8 下 click 并测量延迟</span></div>');
      cal.querySelector('button').onclick = () => calibrate(cal.querySelector('.hint'), p);
      p.appendChild(cal);
    } else if (id === 'rpreset') {
      p.appendChild(h('<h3>💾 预设</h3>'));
      const list = h('<div class="plist"></div>');
      store.presets.forEach((pr) => {
        const it = h(`<div class="pitem ${pr.id === store.current ? 'cur' : ''}"><div class="nm"><div></div><div class="ds"></div></div><button class="btn">开始练习</button><button class="btn">重命名</button><button class="btn">复制</button><button class="btn">删除</button></div>`);
        it.querySelector('.nm > div').textContent = (pr.id === store.current ? '▶ ' : '') + pr.name;
        it.querySelector('.ds').textContent = describe(pr.settings);
        const [bL, bR, bD, bX] = it.querySelectorAll('button');
        bL.onclick = () => { store.current = pr.id; S = merge(JSON.parse(JSON.stringify(pr.settings))); save(); sh().closePanel(); enter(); };
        bR.onclick = () => { const n = prompt('新名称：', pr.name); if (n && n.trim()) { pr.name = n.trim(); save(); renderPage(id, p); } };
        bD.onclick = () => { store.presets.push({ id: 'r_' + Date.now(), name: pr.name + ' 副本', settings: JSON.parse(JSON.stringify(pr.settings)) }); save(); renderPage(id, p); };
        bX.onclick = () => { if (store.presets.length <= 1) return; if (!confirm(`删除「${pr.name}」？`)) return; store.presets = store.presets.filter((x) => x !== pr); if (store.current === pr.id) store.current = store.presets[0].id; save(); renderPage(id, p); };
        list.appendChild(it);
      });
      p.appendChild(list);
    }
  }

  async function calibrate(hintEl) {
    try {
      const m = await A.micStart();
      $('rMic') && $('rMic').classList.add('on');
      hintEl.textContent = '测量中…';
      A.micClear();
      const ctx = A.ensure();
      const kit = await A.loadKit(S.kitId);
      const t0 = ctx.currentTime + 0.3, times = [];
      for (let i = 0; i < 8; i++) {
        const t = t0 + i * 0.5; times.push(t);
        const s = ctx.createBufferSource(); s.buffer = kit.accent; const g = ctx.createGain(); g.gain.value = 1.2; s.connect(g); g.connect(ctx.destination); s.start(t);
      }
      await new Promise((r) => setTimeout(r, 4600));
      const ds = times.map((t) => { const o = m.onsets.filter((x) => x.t >= t - 0.05 && x.t < t + 0.4).sort((a, b) => a.t - b.t)[0]; return o ? (o.t - t) * 1000 : null; }).filter((x) => x != null);
      if (ds.length < 4) { hintEl.textContent = `只检测到 ${ds.length}/8 下，请调大音量、靠近麦克风后重试`; return; }
      ds.sort((a, b) => a - b);
      const med = ds[Math.floor(ds.length / 2)];
      S.latencyMs = Math.round(med); save();
      hintEl.textContent = `测得延迟约 ${S.latencyMs} ms（${ds.length}/8 下有效），已填入`;
      const inp = hintEl.closest('.page, #pages').querySelector('input[type=number]');
      if (inp) inp.value = S.latencyMs;
    } catch (e) { hintEl.textContent = '无法使用麦克风：' + e.message; }
  }

  /* ---------- 初始化 ---------- */
  function init() {
    load();
    renderHome();
    $('rPlay').onclick = () => (A.playing() ? stopPlay() : startPlay());
    $('rBpm').onchange = (e) => { S.bpm = Math.max(20, Math.min(400, Math.round(+e.target.value) || 90)); e.target.value = S.bpm; save(); if (A.playing()) A.update(audioCfg()); };
    $('rBpmDn').onclick = () => { $('rBpm').value = S.bpm - 1; $('rBpm').onchange({ target: $('rBpm') }); };
    $('rBpmUp').onclick = () => { $('rBpm').value = S.bpm + 1; $('rBpm').onchange({ target: $('rBpm') }); };
    let taps = [];
    $('rTap').onclick = () => {
      const n = performance.now(); if (taps.length && n - taps[taps.length - 1] > 2000) taps = []; taps.push(n); if (taps.length > 6) taps.shift();
      if (taps.length >= 2) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); $('rBpm').value = Math.round(60000 / d); $('rBpm').onchange({ target: $('rBpm') }); }
    };
    $('rSettings').onclick = () => openSettings();
    $('rHome').onclick = () => sh().showView('home');
    $('rMic').onclick = async () => {
      if (A.micState()) { A.micStop(); $('rMic').classList.remove('on'); $('rLevel').style.width = '0'; drawWave(); return; }
      try { await A.micStart(); $('rMic').classList.add('on'); startWaveLoop(); } catch (e) { sh().toast('无法打开麦克风：' + e.message); }
    };
    $('rReview').onclick = showReview;
    const wv = $('rWave');
    wv.addEventListener('wheel', (e) => { if (A.playing() || reviewEnd == null) return; e.preventDefault(); reviewEnd += (e.deltaY + e.deltaX) / 400 * viewSec * 0.3; drawWave(reviewEnd); }, { passive: false });
    let drag = null;
    wv.addEventListener('pointerdown', (e) => { if (A.playing() || reviewEnd == null) return; drag = { x: e.clientX, end: reviewEnd }; wv.setPointerCapture(e.pointerId); });
    wv.addEventListener('pointermove', (e) => { if (!drag) return; reviewEnd = drag.end - (e.clientX - drag.x) / wv.clientWidth * viewSec; drawWave(reviewEnd); });
    wv.addEventListener('pointerup', () => { drag = null; });
    window.addEventListener('resize', () => { if (active) { resizeWave(); drawWave(reviewEnd); } });
    document.addEventListener('keydown', (e) => {
      if (!active || document.body.classList.contains('showSettings')) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select') return;
      if (e.code === 'Space') { e.preventDefault(); A.playing() ? stopPlay() : startPlay(); }
      else if (e.key === 't' || e.key === 'T') $('rTap').click();
      else if (e.key === 'ArrowUp') { e.preventDefault(); $('rBpmUp').click(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); $('rBpmDn').click(); }
      else if (e.key === 'Escape' && !document.fullscreenElement) sh().showView('home');
    });
  }
  window.__srRhythm = { count: () => store.presets.length, init, renderHome, leave, enterFromPanel: () => enter(), openSettings, get S() { return S; }, analyze, startPlay, stopPlay, startWizard: () => { S = defaults(); save(); tab = 'rstyle'; openSettings('rstyle'); } };
})();
