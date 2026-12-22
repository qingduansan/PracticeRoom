/* ===================================================================
 * 即兴伴奏：界面
 * =================================================================== */
(function () {
  'use strict';
  const B = SRBand, A = SRBandAudio;
  const $ = (id) => document.getElementById(id);
  const LS = 'srgen.band.v1';
  const sh = () => window.__srShared;
  const h = (html) => { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const KEY_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

  function defaults() {
    return {
      name: '新和弦进行', chart: '| Dm7 | G7 | Cmaj7 | Cmaj7 |', style: 'swing', bpm: 140, swing: 64,
      transpose: 0, preferFlat: true, choruses: 0, countIn: 1, simplify: false, fills: true,
      keysInst: 'piano', bassInst: 'upright',
      mix: { keys: { vol: 0.8, mute: false, solo: false }, bass: { vol: 0.9, mute: false, solo: false }, drums: { vol: 0.75, mute: false, solo: false } },
      accelEvery: 0, accelBy: 4, accelMax: 300,
      keyChange: 'none', // none | up4 | down5 | upHalf | random
      dropAfter: 0, dropWhat: 'keys',
      chartZoom: 1,
    };
  }
  const merge = (s) => { const d = defaults(); const o = Object.assign(d, s || {}); o.mix = JSON.parse(JSON.stringify(Object.assign({}, d.mix, (s && s.mix) || {}))); ['keys', 'bass', 'drums'].forEach((k) => { o.mix[k] = Object.assign({}, d.mix[k], o.mix[k]); }); return o; };
  function builtins() {
    return B.LIBRARY.map((l) => {
      const st = B.STYLE[l.style];
      const isJazz = ['swing', 'waltz'].includes(l.style);
      return { id: 'b_' + l.id, name: l.name, settings: merge({ name: l.name, chart: l.chart, style: l.style, bpm: st.bpm, keysInst: l.style === 'funk' || l.style === 'ballad' ? 'epiano' : l.style === 'reggae' ? 'organ' : 'piano', bassInst: isJazz || l.style === 'bossa' ? 'upright' : 'ebass' }) };
    });
  }
  let store, S;
  function load() {
    try { store = JSON.parse(localStorage.getItem(LS)); } catch (e) { store = null; }
    if (!store || !Array.isArray(store.presets)) store = { presets: builtins(), current: 'b_ii-V-I' };
    if (!store.presets.find((p) => p.id === store.current)) store.current = store.presets[0].id;
    S = merge(store.working || store.presets.find((p) => p.id === store.current).settings);
  }
  const save = () => { try { store.working = S; localStorage.setItem(LS, JSON.stringify(store)); } catch (e) { sh().toast('保存失败：' + e.message); } };
  const cur = () => store.presets.find((p) => p.id === store.current) || (S && S.fromLibrary ? { id: '__library', name: S.name, settings: S } : null);

  /* ---------- 主页卡片 ---------- */
  function describe(s) {
    s = merge(s);
    const st = B.STYLE[s.style];
    const n = B.parseChart(s.chart, st.meter).bars.length;
    return `${st.name} · ♩=${s.bpm} · ${n} 小节${s.transpose ? ' · 移调 ' + (s.transpose > 0 ? '+' : '') + s.transpose : ''}`;
  }
  function renderHome() {
    const g = $('bandPresets'); if (!g) return;
    g.innerHTML = '';
    store.presets.forEach((pr) => {
      const c = h('<div class="pcard" tabindex="0"><div class="t"></div><div class="d"></div></div>');
      c.querySelector('.t').textContent = pr.name;
      c.querySelector('.d').textContent = describe(pr.settings);
      const go = () => { store.current = pr.id; S = merge(JSON.parse(JSON.stringify(pr.settings))); delete S.fromLibrary; save(); enter(); };
      c.onclick = go; c.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      g.appendChild(c);
    });
  }

  /* ---------- 练习页 ---------- */
  let active = false, parsed = null;
  function enter() {
    sh().showView('band');
    active = true;
    SRStats.start(cur() ? cur().name : '即兴伴奏', 'improv');
    build();
  }
  function leave() { if (!active) return; active = false; stopPlay(); SRStats.stop(); }

  /* 每小节拍数：曲库曲目带有原拍号（如 5/4、6/8），否则用风格默认 */
  function meter() {
    if (S.meterBeats) return S.meterBeats;
    return B.STYLE[S.style].meter;
  }
  function reparse() { parsed = B.parseChart(S.chart, meter()); return parsed; }
  function build() {
    reparse();
    $('bBpm').value = S.bpm;
    $('bStyleSel').innerHTML = B.STYLES.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    $('bStyleSel').value = S.style;
    $('bChartText').value = S.chart;
    $('bKey').textContent = keyLabel();
    $('bErr').textContent = parsed.errors.join('；');
    renderChart();
    renderMixer();
  }
  function keyLabel() {
    if (!parsed || !parsed.bars.length) return '—';
    const c = parsed.bars[0].segs[0].chord;
    if (!c || c.nc) return (S.transpose > 0 ? '+' : '') + S.transpose;
    const y = B.chartSymbol(c, S.transpose, S.preferFlat);
    return y.root + y.acc + (y.qual === '–' ? 'm' : '');
  }
  /* 和弦谱：每行 4 小节 */
  let liveT = 0; // 当前轮的移调（播放中可能随轮变化）
  function symHTML(c, tr) {
    if (!c) return '';
    if (c.nc) return '<span class="r">N.C.</span>';
    const y = B.chartSymbol(c, tr, S.preferFlat);
    const acc = y.acc ? `<span class="a">${esc(y.acc)}</span>` : '';
    return `<span class="r">${esc(y.root)}</span>${acc}${y.qual ? `<span class="q">${esc(y.qual)}</span>` : ''}${y.sup ? `<span class="s">${esc(y.sup)}</span>` : ''}${y.bass ? `<span class="bs">/${esc(y.bass)}</span>` : ''}`;
  }
  /* 和弦谱：每行 4 小节，段落标记写在行首左侧，重复小节用 % */
  function renderChart() {
    const g = $('bChart');
    g.innerHTML = '';
    g.style.fontSize = (S.chartZoom * 100) + '%';
    const tr = A.playing() ? liveT : S.transpose;
    const bars = parsed.bars;
    let row = null;
    bars.forEach((bar, i) => {
      if (i % 4 === 0 || (bar.label && i % 4 !== 0 && false)) { row = h('<div class="brow"></div>'); g.appendChild(row); }
      const cell = h(`<div class="bm${i === bars.length - 1 ? ' final' : ''}" data-bar="${i}"><div class="bchs"></div><span class="bmno">${i + 1}</span></div>`);
      if (bar.label) cell.appendChild(h(`<span class="bsecmk">${esc(bar.label)}</span>`));
      const cc = cell.querySelector('.bchs');
      const prevBar = i > 0 ? bars[i - 1] : null;
      const sameAsPrev = prevBar && bar.segs.length === 1 && prevBar.segs.length === 1 && bar.segs[0].chord && prevBar.segs[0].chord && bar.segs[0].chord.name === prevBar.segs[0].chord.name && !bar.label;
      if (sameAsPrev) {
        cc.appendChild(h('<span class="bc sim">%</span>'));
      } else {
        bar.segs.forEach((sg) => {
          const sp = h(`<span class="bc${sg.chord && sg.chord.nc ? ' nc' : ''}" style="flex:${sg.dur}">${symHTML(sg.chord, tr)}</span>`);
          sp.onclick = (ev) => { ev.stopPropagation(); previewChord(sg.chord, tr); };
          cc.appendChild(sp);
        });
      }
      row.appendChild(cell);
    });
    // 最后一行不足 4 小节时补空位，保持栅格
    if (row) for (let k = row.children.length; k < 4; k++) row.appendChild(h('<div style="border-left:2px solid transparent"></div>'));
    // 两个和弦挤在一小节且字号很大时，逐个缩小该小节的字号直到不重叠
    g.querySelectorAll('.bm').forEach((m) => {
      const cs = [...m.querySelectorAll('.bc')];
      if (cs.length < 2) return;
      for (let k = 0; k < 8; k++) {
        let bad = false;
        for (let i = 0; i + 1 < cs.length && !bad; i++) {
          const r = Math.max(...[...cs[i].children].map((x) => x.getBoundingClientRect().right));
          const l = Math.min(...[...cs[i + 1].children].map((x) => x.getBoundingClientRect().left));
          if (r > l - 2) bad = true;
        }
        const mr = m.getBoundingClientRect().right;
        const last = cs[cs.length - 1];
        if (Math.max(...[...last.children].map((x) => x.getBoundingClientRect().right)) > mr) bad = true;
        if (!bad) break;
        m.querySelector('.bchs').style.fontSize = (0.9 ** (k + 1)) + 'em';
      }
    });
    $('bTitle').textContent = (cur() && cur().name) || S.name || '和弦进行';
    $('bSub').textContent = `${S.composer ? S.composer + ' · ' : ''}${S.origStyle ? S.origStyle + ' → ' : ''}${B.STYLE[S.style].name}${S.meterBeats ? ' · ' + S.meterBeats + ' 拍' : ''} · ${bars.length} 小节${S.transpose ? ' · 移调 ' + (S.transpose > 0 ? '+' : '') + S.transpose : ''}${S.simplify ? ' · 简化编配' : ''}`;
  }
  function previewChord(c, tr) {
    if (!c || c.nc) return;
    const t = B.transposeChord(c, tr, S.preferFlat);
    const v = B.chooseVoicing(t, null, !S.simplify);
    const root = t.bass != null ? t.bass : t.root;
    A.previewChord(v, 36 + ((root + 12) % 12), S.keysInst, S.bassInst);
  }
  function renderMixer() {
    const m = $('bMixer');
    m.innerHTML = '';
    const names = { keys: '🎹 键盘', bass: '🎸 贝斯', drums: '🥁 鼓' };
    ['keys', 'bass', 'drums'].forEach((k) => {
      const x = S.mix[k];
      let sel = '';
      if (k === 'keys') sel = `<select data-k="keysInst">${A.instList().filter((i) => ['piano', 'epiano', 'organ'].includes(i.id)).map((i) => `<option value="${i.id}" ${S.keysInst === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`;
      if (k === 'bass') sel = `<select data-k="bassInst">${A.instList().filter((i) => ['upright', 'ebass'].includes(i.id)).map((i) => `<option value="${i.id}" ${S.bassInst === i.id ? 'selected' : ''}>${esc(i.name)}</option>`).join('')}</select>`;
      const r = h(`<div class="bmix"><b>${names[k]}</b>${sel}<input type="range" min="0" max="1.3" step="0.05" value="${x.vol}"><button class="btn ${x.mute ? 'on' : ''}" title="静音">M</button><button class="btn ${x.solo ? 'on' : ''}" title="独奏">S</button></div>`);
      const [bm, bs] = r.querySelectorAll('button');
      r.querySelector('input').oninput = (e) => { x.vol = +e.target.value; A.setMix(S.mix); };
      r.querySelector('input').onchange = save;
      bm.onclick = () => { x.mute = !x.mute; bm.classList.toggle('on', x.mute); A.setMix(S.mix); save(); };
      bs.onclick = () => { x.solo = !x.solo; bs.classList.toggle('on', x.solo); A.setMix(S.mix); save(); };
      const se = r.querySelector('select');
      if (se) se.onchange = () => { S[se.dataset.k] = se.value; save(); if (A.playing()) sh().toast('音色将在重新开始后生效'); };
      m.appendChild(r);
    });
  }

  /* ---------- 播放 ---------- */
  let playedChoruses = 0;
  function keyFor(i) {
    const base = S.transpose;
    if (S.keyChange === 'none' || i === 0) return base;
    if (S.keyChange === 'up4') return base + 5 * i;
    if (S.keyChange === 'down5') return base - 7 * i;
    if (S.keyChange === 'upHalf') return base + i;
    if (S.keyChange === 'random') { let x = Math.floor(Math.random() * 12) - 5; if (x === 0) x = 1; return base + x; }
    return base;
  }
  const wrap = (t) => { t = ((t % 12) + 12) % 12; return t > 6 ? t - 12 : t; };
  function getChorus(i) {
    if (S.choruses > 0 && i >= S.choruses) return null;
    if (!parsed.bars.length) return null;
    const tr = wrap(keyFor(i));
    const bars = parsed.bars.map((b) => ({ label: b.label, segs: b.segs.map((s) => ({ t: s.t, dur: s.dur, chord: s.chord && B.transposeChord(s.chord, tr, S.preferFlat) })) }));
    const firstChord = bars[0].segs[0].chord;
    const ar = B.arrange(bars, { style: S.style, swing: S.swing / 100, simplify: S.simplify, fills: S.fills, seed: (Date.now() + i * 7919) >>> 0, chorusIdx: i, loopFirst: firstChord, beatsPerBar: meter() });
    let bpm = S.bpm;
    if (S.accelEvery > 0) bpm = Math.min(S.accelMax, S.bpm + Math.floor(i / S.accelEvery) * S.accelBy);
    const dropped = {};
    if (S.dropAfter > 0 && i >= S.dropAfter) (S.dropWhat === 'all' ? ['keys', 'bass', 'drums'] : S.dropWhat.split('+')).forEach((k) => { dropped[k] = true; });
    lastArr.push({ i, events: ar.events, bpm, total: ar.totalBeats });
    if (lastArr.length > 50) lastArr.shift();
    return { events: ar.events, totalBeats: ar.totalBeats, bpm, beatsPerBar: meter(), transpose: tr, dropped };
  }
  let lastArr = [];
  async function startPlay() {
    if (A.playing()) return;
    reparse();
    if (parsed.errors.length) { sh().toast(parsed.errors[0]); }
    if (!parsed.bars.length) { sh().toast('请先输入和弦'); return; }
    $('bPlay').textContent = '…';
    lastArr = [];
    playedChoruses = 0;
    try {
      await A.start({ keysInst: S.keysInst, bassInst: S.bassInst, countIn: S.countIn, mix: S.mix }, getChorus, { onBeat, onEnd: stopPlay });
    } catch (e) { sh().toast('播放失败：' + e.message); $('bPlay').textContent = '▶'; return; }
    $('bPlay').textContent = '■'; $('bPlay').classList.add('on');
  }
  function stopPlay() {
    A.stop();
    $('bPlay').textContent = '▶'; $('bPlay').classList.remove('on');
    document.querySelectorAll('#bChart .bm.now').forEach((x) => x.classList.remove('now'));
    $('bStatus').textContent = ''; $('bBeat').textContent = '';
    liveT = S.transpose;
    if (active) renderChart();
  }
  let lastBar = -1, lastChorus = -2;
  function onBeat(b) {
    if (b.chorus < 0) { $('bStatus').textContent = `预备拍 ${b.count}`; return; }
    if (b.chorus !== lastChorus) {
      lastChorus = b.chorus; liveT = b.transpose; renderChart();
      const dr = Object.keys(b.dropped || {});
      $('bStatus').textContent = `第 ${b.chorus + 1} 轮${S.choruses ? '/' + S.choruses : ''} · ♩${b.bpm}${b.transpose !== S.transpose ? ' · 移调 ' + (b.transpose > 0 ? '+' : '') + b.transpose : ''}${dr.length ? ' · 已去掉 ' + dr.map((k) => ({ keys: '键盘', bass: '贝斯', drums: '鼓' })[k]).join('、') : ''}`;
    }
    if (b.bar !== lastBar || b.beat % meter() === 0) {
      lastBar = b.bar;
      document.querySelectorAll('#bChart .bm.now').forEach((x) => x.classList.remove('now'));
      const el = document.querySelector(`#bChart .bm[data-bar="${b.bar}"]`);
      if (el) {
        el.classList.add('now');
        const r = el.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 110 || r.top < 70) window.scrollTo({ top: window.scrollY + r.top - window.innerHeight * 0.35, behavior: 'smooth' });
      }
    }
    const beatEl = $('bBeat');
    beatEl.textContent = '●'.repeat((b.beat % meter()) + 1) + '○'.repeat(meter() - (b.beat % meter()) - 1);
  }

  /* ---------- 导出 MIDI ---------- */
  function exportMidi() {
    reparse();
    if (!parsed.bars.length) return;
    const n = Math.max(1, S.choruses || 4);
    const all = []; let off = 0;
    const save0 = lastArr; lastArr = [];
    let bpm0 = null;
    for (let i = 0; i < n; i++) {
      const c = getChorus(i); if (!c) break;
      if (bpm0 == null) bpm0 = c.bpm;
      c.events.forEach((e) => { all.push(Object.assign({}, e, { t: e.t + off })); });
      off += c.totalBeats;
    }
    lastArr = save0;
    const bytes = B.toMidi(all, bpm0 || S.bpm, meter());
    const blob = new Blob([bytes], { type: 'audio/midi' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (cur() ? cur().name : '伴奏').replace(/[\\/:*?"<>|]/g, '_') + '.mid'; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    sh().toast(`已导出 ${n} 轮 MIDI（键盘、贝斯、鼓 3 轨）`);
  }

  /* ---------- 设置面板 ---------- */
  const TABS = [['bchart', '📝 和弦进行'], ['bstyle', '🎷 风格与速度'], ['bpractice', '🔁 练习设置'], ['bsound', '🎹 音色与混音'], ['bpreset', '💾 预设']];
  let tab = 'bchart';
  function openSettings(t) {
    if (t) tab = t;
    sh().openPanel('即兴伴奏设置', TABS, tab, (id, page) => { tab = id; renderPage(id, page); }, () => { save(); if (active) build(); else renderHome(); }, presetActions);
  }
  const presetActions = {
    saveCurrent: () => { if (store.current === '__library') { presetActions.saveAs(); return; } cur().settings = JSON.parse(JSON.stringify(S)); cur().name = S.name || cur().name; save(); sh().toast(`已保存到「${cur().name}」`); },
    saveAs: () => {
      const n = prompt('预设名称：', S.name || '我的和弦进行'); if (!n || !n.trim()) return;
      S.name = n.trim();
      const p = { id: 'b_' + Date.now(), name: S.name, settings: JSON.parse(JSON.stringify(S)) };
      store.presets.push(p); store.current = p.id; save(); sh().toast(`已保存预设「${p.name}」`);
    },
    reset: () => { if (confirm('恢复默认设置？（不影响已保存的预设）')) { S = defaults(); save(); openSettings(); } },
  };
  function num(label, val, min, max, step, cb, hint) {
    const r = h(`<div class="row"><span style="min-width:150px">${label}</span><input type="number" min="${min}" max="${max}" step="${step}" value="${val}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`);
    r.querySelector('input').onchange = (e) => { let v = +e.target.value; if (isNaN(v)) return; v = Math.max(min, Math.min(max, v)); e.target.value = v; cb(v); save(); };
    return r;
  }
  function ck(label, val, cb) { const c = h(`<label class="ck"><input type="checkbox" ${val ? 'checked' : ''}>${label}</label>`); c.querySelector('input').onchange = (e) => { cb(e.target.checked); save(); }; return c; }
  function seg(items, val, cb) { const g = h('<div class="seg"></div>'); items.forEach(([v, l]) => { const d = h(`<div class="${String(v) === String(val) ? 'sel' : ''}">${l}</div>`); d.onclick = () => cb(v); g.appendChild(d); }); return g; }

  function renderPage(id, p) {
    p.innerHTML = '';
    if (id === 'bchart') {
      p.appendChild(h('<h3>📝 和弦进行</h3>'));
      const nm = h(`<div class="row"><span style="min-width:80px">名称</span><input type="text" style="width:340px" value="${esc(S.name)}"></div>`);
      nm.querySelector('input').onchange = (e) => { S.name = e.target.value; save(); };
      p.appendChild(nm);
      p.appendChild(h(`<p class="hint">用 <b>|</b> 分隔小节，一小节里多个和弦用空格分开（自动平分拍数，4/4 里 3 个和弦为 2+1+1）。<b>%</b> 表示沿用上一个和弦，<b>N.C.</b> 表示无和弦，<b>[A]</b> 等标记段落，<b>#</b> 后为注释。<br>
        支持：C Cm C7 Cmaj7 Cm7 Cm7b5（Cø） Cdim7 Caug C6 Cm6 C9 C13 C7b9 C7#9 C7#11 C7b13 C7alt C7sus4 Csus4 Csus2 Cadd9 C6/9 Cm(maj7) C5，以及斜线和弦 C/E。</p>`));
      const ta = h(`<textarea id="bEditor" spellcheck="false" style="width:100%;min-height:200px;font:15px/1.6 Consolas,monospace;background:var(--panel2);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:10px">${esc(S.chart)}</textarea>`);
      const err = h('<div class="err-msg"></div>');
      const prev = h('<div class="bpreview"></div>');
      const upd = () => {
        S.chart = ta.value;
        const r = B.parseChart(S.chart, meter());
        err.textContent = r.errors.join('；');
        prev.innerHTML = r.bars.map((b, i) => `<span class="bp">${b.label ? `<i>[${esc(b.label)}]</i> ` : ''}${b.segs.map((s) => esc(B.displayName(s.chord, S.transpose, S.preferFlat))).join(' ')}</span>`).join('') + `<div class="hint" style="width:100%">共 ${r.bars.length} 小节</div>`;
      };
      ta.oninput = () => { upd(); save(); };
      p.appendChild(ta); p.appendChild(err); p.appendChild(prev); upd();
      p.appendChild(h('<h4>快速插入</h4>'));
      const qr = h('<div class="row" style="flex-wrap:wrap;gap:6px"></div>');
      const rootSel = h(`<select>${['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((x) => `<option>${x}</option>`).join('')}</select>`);
      qr.appendChild(rootSel);
      ['maj7', 'm7', '7', 'm7b5', 'dim7', '6', 'm6', '9', '13', '7b9', '7alt', '7sus4', '', 'm'].forEach((q) => {
        const b = h(`<button class="btn">${q || '三和弦'}</button>`);
        b.onclick = () => { const sym = rootSel.value + q; const pos = ta.selectionStart; ta.value = ta.value.slice(0, pos) + sym + ' ' + ta.value.slice(ta.selectionEnd); ta.focus(); ta.selectionStart = ta.selectionEnd = pos + sym.length + 1; upd(); save(); previewChord(B.parseChord(sym), 0); };
        qr.appendChild(b);
      });
      const bar = h('<button class="btn">| 小节线</button>'); bar.onclick = () => { const pos = ta.selectionStart; ta.value = ta.value.slice(0, pos) + '| ' + ta.value.slice(pos); ta.focus(); upd(); save(); }; qr.appendChild(bar);
      p.appendChild(qr);
      p.appendChild(h('<h4>常用和弦进行</h4>'));
      const lib = h('<div class="gridsel c3"></div>');
      B.LIBRARY.forEach((l) => {
        const d = h(`<div><b>${esc(l.name)}</b><div class="hint" style="margin:3px 0 0">${esc(B.STYLE[l.style].name)}</div></div>`);
        d.onclick = () => { if (S.chart.trim() && !confirm('用这个进行替换当前和弦谱？')) return; S.chart = l.chart; S.style = l.style; S.bpm = B.STYLE[l.style].bpm; S.name = l.name; save(); renderPage(id, p); };
        lib.appendChild(d);
      });
      p.appendChild(lib);
    } else if (id === 'bstyle') {
      p.appendChild(h('<h3>🎷 风格与速度</h3>'));
      const g = h('<div class="gridsel c3"></div>');
      B.STYLES.forEach((s) => {
        const d = h(`<div class="${S.style === s.id ? 'sel' : ''}"><b>${esc(s.name)}</b><div class="hint" style="margin:3px 0 0">${esc(s.desc)}</div></div>`);
        d.onclick = () => { S.style = s.id; if (!S.bpmTouched) S.bpm = s.bpm; save(); renderPage(id, p); };
        g.appendChild(d);
      });
      p.appendChild(g);
      p.appendChild(num('速度（♩ BPM）', S.bpm, 30, 320, 1, (v) => { S.bpm = v; S.bpmTouched = true; }));
      if (['swing', 'shuffle', 'waltz', 'reggae'].includes(S.style)) {
        const r = h(`<div class="row"><span style="min-width:150px">Swing 比例</span><input type="range" min="50" max="72" value="${S.swing}" style="width:220px"><b>${S.swing}%</b><span class="hint">快速度建议 55–60%，中速 62–67%</span></div>`);
        r.querySelector('input').oninput = (e) => { S.swing = +e.target.value; r.querySelector('b').textContent = S.swing + '%'; };
        r.querySelector('input').onchange = save;
        p.appendChild(r);
      }
      p.appendChild(h('<h4>移调</h4>'));
      const tr = h('<div class="row"></div>');
      const mk = (t, l) => { const b = h(`<button class="btn">${l}</button>`); b.onclick = () => { S.transpose = Math.max(-11, Math.min(11, S.transpose + t)); save(); renderPage(id, p); }; return b; };
      tr.appendChild(mk(-1, '♭ 降半音')); tr.appendChild(h(`<b style="min-width:60px;text-align:center">${S.transpose === 0 ? '原调' : (S.transpose > 0 ? '+' : '') + S.transpose}</b>`)); tr.appendChild(mk(1, '♯ 升半音'));
      const z = h('<button class="btn">回到原调</button>'); z.onclick = () => { S.transpose = 0; save(); renderPage(id, p); }; tr.appendChild(z);
      p.appendChild(tr);
      p.appendChild(ck('和弦名优先用降号（B♭ 而不是 A♯）', S.preferFlat, (v) => { S.preferFlat = v; }));
      p.appendChild(h('<h4>编配</h4>'));
      p.appendChild(seg([[false, '进阶（无根音配置、延伸音、经过音）'], [true, '简化（基本和弦、根音五音）']], S.simplify, (v) => { S.simplify = v === true || v === 'true'; save(); renderPage(id, p); }));
      p.appendChild(ck('段落开头加镲、每 8 小节加过门', S.fills, (v) => { S.fills = v; }));
    } else if (id === 'bpractice') {
      p.appendChild(h('<h3>🔁 练习设置</h3>'));
      p.appendChild(num('循环轮数', S.choruses, 0, 99, 1, (v) => { S.choruses = v; }, '0 = 无限循环'));
      p.appendChild(num('预备拍（小节）', S.countIn, 0, 4, 1, (v) => { S.countIn = v; }));
      p.appendChild(h('<h4>逐轮加速</h4>'));
      p.appendChild(num('每隔几轮加速', S.accelEvery, 0, 16, 1, (v) => { S.accelEvery = v; }, '0 = 不加速'));
      p.appendChild(num('每次加多少 BPM', S.accelBy, 1, 40, 1, (v) => { S.accelBy = v; }));
      p.appendChild(num('最高 BPM', S.accelMax, 40, 400, 1, (v) => { S.accelMax = v; }));
      p.appendChild(h('<h4>逐轮换调</h4>'));
      p.appendChild(seg([['none', '不换'], ['up4', '每轮上行四度'], ['down5', '每轮下行五度'], ['upHalf', '每轮升半音'], ['random', '每轮随机调']], S.keyChange, (v) => { S.keyChange = v; save(); renderPage(id, p); }));
      p.appendChild(h('<h4>逐步去掉伴奏（内化和声）</h4>'));
      p.appendChild(num('从第几轮开始去掉', S.dropAfter, 0, 32, 1, (v) => { S.dropAfter = v; }, '0 = 不去掉；例如 3 表示前 3 轮完整，第 4 轮起去掉'));
      p.appendChild(seg([['keys', '键盘'], ['bass', '贝斯'], ['keys+bass', '键盘 + 贝斯（只留鼓）'], ['drums', '鼓'], ['all', '全部（只剩计时）']], S.dropWhat, (v) => { S.dropWhat = v; save(); renderPage(id, p); }));
      p.appendChild(h('<p class="hint">建议：先用完整伴奏熟悉和声 → 去掉键盘，靠贝斯听和声 → 只留鼓，自己在心里维持和弦进行。</p>'));
    } else if (id === 'bsound') {
      p.appendChild(h('<h3>🎹 音色与混音</h3>'));
      p.appendChild(h('<h4>键盘</h4>'));
      p.appendChild(seg(A.instList().filter((i) => ['piano', 'epiano', 'organ'].includes(i.id)).map((i) => [i.id, i.name]), S.keysInst, (v) => { S.keysInst = v; save(); renderPage(id, p); previewChord(B.parseChord('Cmaj7'), 0); }));
      p.appendChild(h('<h4>贝斯</h4>'));
      p.appendChild(seg(A.instList().filter((i) => ['upright', 'ebass'].includes(i.id)).map((i) => [i.id, i.name]), S.bassInst, (v) => { S.bassInst = v; save(); renderPage(id, p); previewChord(B.parseChord('C'), 0); }));
      p.appendChild(h('<p class="hint">练习页右侧有混音台：每件乐器的音量、静音（M）、独奏（S）。</p>'));
      p.appendChild(h('<p class="hint" style="margin-top:18px">音色来源：键盘与贝斯来自 FluidR3_GM SoundFont（Frank Wen 等制作，经 gleitz/midi-js-soundfonts 预渲染），授权 CC BY 3.0；鼓来自 Versilian Community Sample Library（VCSL），授权 CC0。</p>'));
    } else if (id === 'bpreset') {
      p.appendChild(h('<h3>💾 预设</h3>'));
      const list = h('<div class="plist"></div>');
      store.presets.forEach((pr) => {
        const it = h(`<div class="pitem ${pr.id === store.current ? 'cur' : ''}"><div class="nm"><div></div><div class="ds"></div></div><button class="btn">开始练习</button><button class="btn">重命名</button><button class="btn">复制</button><button class="btn">删除</button></div>`);
        it.querySelector('.nm > div').textContent = (pr.id === store.current ? '▶ ' : '') + pr.name;
        it.querySelector('.ds').textContent = describe(pr.settings);
        const [bL, bR, bD, bX] = it.querySelectorAll('button');
        bL.onclick = () => { store.current = pr.id; S = merge(JSON.parse(JSON.stringify(pr.settings))); save(); sh().closePanel(); enter(); };
        bR.onclick = () => { const n = prompt('新名称：', pr.name); if (n && n.trim()) { pr.name = n.trim(); pr.settings.name = pr.name; save(); renderPage(id, p); } };
        bD.onclick = () => { store.presets.push({ id: 'b_' + Date.now(), name: pr.name + ' 副本', settings: JSON.parse(JSON.stringify(pr.settings)) }); save(); renderPage(id, p); };
        bX.onclick = () => { if (store.presets.length <= 1) return; if (!confirm(`删除「${pr.name}」？`)) return; store.presets = store.presets.filter((x) => x !== pr); if (store.current === pr.id) store.current = store.presets[0].id; save(); renderPage(id, p); };
        list.appendChild(it);
      });
      p.appendChild(list);
      const r = h('<div class="row" style="margin-top:12px"><button class="btn">导出全部预设（.json）</button><button class="btn">导入…</button><input type="file" accept=".json" style="display:none"></div>');
      const [bE, bI] = r.querySelectorAll('button'), file = r.querySelector('input');
      bE.onclick = () => { const blob = new Blob([JSON.stringify({ app: 'srband', presets: store.presets }, null, 2)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'PracticeRoom_即兴预设.json'; a.click(); };
      bI.onclick = () => file.click();
      file.onchange = () => { const f = file.files[0]; if (!f) return; f.text().then((t) => { const d = JSON.parse(t); let n = 0; (d.presets || []).forEach((pr) => { if (pr.name && pr.settings) { store.presets.push({ id: 'b_' + Date.now() + '_' + n++, name: pr.name, settings: merge(pr.settings) }); } }); save(); renderPage(id, p); sh().toast(`已导入 ${n} 个`); }).catch((e) => sh().toast('导入失败：' + e.message)); };
      p.appendChild(r);
    }
  }

  /* ---------- 初始化 ---------- */
  function init() {
    load();
    renderHome();
    $('bPlay').onclick = () => (A.playing() ? stopPlay() : startPlay());
    $('bHome').onclick = () => sh().showView(S.fromLibrary ? 'library' : 'home');
    $('bSettings').onclick = () => openSettings('bchart');
    $('bMidi').onclick = exportMidi;
    $('bBpm').onchange = (e) => { S.bpm = Math.max(30, Math.min(320, Math.round(+e.target.value) || 120)); e.target.value = S.bpm; S.bpmTouched = true; save(); if (A.playing()) sh().toast('新速度从下一轮开始生效'); };
    $('bStyleSel').onchange = (e) => { S.style = e.target.value; if (S.meterBeats === B.STYLE[S.style].meter) delete S.meterBeats; save(); reparse(); renderChart(); if (A.playing()) sh().toast('新风格从下一轮开始生效'); };
    $('bTrDn').onclick = () => { S.transpose = Math.max(-11, S.transpose - 1); save(); $('bKey').textContent = keyLabel(); if (!A.playing()) { liveT = S.transpose; renderChart(); } else sh().toast('移调从下一轮开始生效'); };
    $('bStyleSel').title = '风格（从下一轮开始生效）';
    $('bTrUp').onclick = () => { S.transpose = Math.min(11, S.transpose + 1); save(); $('bKey').textContent = keyLabel(); if (!A.playing()) { liveT = S.transpose; renderChart(); } else sh().toast('移调从下一轮开始生效'); };
    $('bZoomIn').onclick = () => { S.chartZoom = Math.min(3, S.chartZoom * 1.15); save(); renderChart(); };
    $('bZoomOut').onclick = () => { S.chartZoom = Math.max(0.6, S.chartZoom / 1.15); save(); renderChart(); };
    $('bChartText').onchange = (e) => { S.chart = e.target.value; save(); reparse(); $('bErr').textContent = parsed.errors.join('；'); renderChart(); };
    $('bEditToggle').onclick = () => { document.body.classList.toggle('bEditing'); };
    $('bMixBtn').onclick = () => document.body.classList.toggle('bMixOpen');
    $('bMixClose').onclick = () => document.body.classList.remove('bMixOpen');
    $('bBpmDn').onclick = () => { $('bBpm').value = S.bpm - (S.bpm > 160 ? 5 : 2); $('bBpm').onchange({ target: $('bBpm') }); };
    $('bBpmUp').onclick = () => { $('bBpm').value = S.bpm + (S.bpm >= 160 ? 5 : 2); $('bBpm').onchange({ target: $('bBpm') }); };
    document.addEventListener('keydown', (e) => {
      if (!active || document.body.classList.contains('showSettings')) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      if (e.code === 'Space') { e.preventDefault(); A.playing() ? stopPlay() : startPlay(); }
      else if (e.key === 'Escape' && !document.fullscreenElement) sh().showView(S.fromLibrary ? 'library' : 'home');
      else if (e.key === 'ArrowUp') { e.preventDefault(); $('bTrUp').click(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); $('bTrDn').click(); }
      else if (e.key === '+' || e.key === '=') $('bZoomIn').click();
      else if (e.key === '-') $('bZoomOut').click();
    });
  }
  /* 从曲库打开一首曲子：不覆盖用户预设，作为临时“曲库曲目”使用；可另存为预设 */
  function openSong(song) {
    const keep = { mix: S.mix, keysInst: S.keysInst, bassInst: S.bassInst, simplify: S.simplify, swing: S.swing, countIn: S.countIn, chartZoom: S.chartZoom, preferFlat: S.preferFlat };
    S = merge(Object.assign({}, keep, { name: song.name, chart: song.chart, style: song.style, bpm: song.bpm, transpose: 0, choruses: 0, fromLibrary: true, composer: song.composer, origStyle: song.origStyle, origKey: song.key }));
    const [n, d] = song.meter || [4, 4];
    S.meterBeats = d === 8 ? (n === 6 ? 2 : n === 12 ? 4 : n === 9 ? 3 : n) : (d === 2 ? n : n);
    if (S.meterBeats === B.STYLE[S.style].meter) delete S.meterBeats;
    store.current = '__library';
    save();
    enter();
  }
  window.__srBand = { openSong, count: () => store.presets.length, init, renderHome, leave, enterFromPanel: () => enter(), openSettings, get S() { return S; }, startPlay, stopPlay, exportMidiBytes: () => { const c = getChorus(0); return B.toMidi(c.events, c.bpm, meter()); } };
})();
