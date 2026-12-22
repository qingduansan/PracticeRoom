/* ===================================================================
 * 界面逻辑：设置、预设、缩放、主题、播放控制
 * =================================================================== */
(function () {
  'use strict';
  const G = SRGen;
  const $ = (id) => document.getElementById(id);
  const LS_KEY = 'srgen.v1';

  /* ---------- 默认设置 ---------- */
  function defaults() {
    const ranges = {};
    Object.entries(G.INSTRUMENTS).forEach(([k, v]) => { ranges[k] = { lo: v.defLo, hi: v.defHi }; });
    return {
      instrument: 'guitar',
      rhythms: { h: 1, q: 1, 8: 1 },
      rests: { q: 1 },
      advanced: false,
      restFreq: 0.15,
      tieFreq: -1,
      difficulty: 'easy',
      ranges,
      leapStyle: 'max',
      maxLeap: 5,
      customLeaps: [1, 2, 3, 4, 5],
      allowUnison: true,
      accidentals: false,
      startTonic: false,
      endTonic: true,
      timeMulti: false,
      timeSigs: ['4/4'],
      keyMulti: false,
      keyFilter: 'all',
      keySigs: ['C'],
      measures: 8,
      chordFreq: 0,
      chordSize: 3,
      chordTypes: [],
      chordSymbols: false,
      dynamics: false,
      bpm: 72,
      countIn: 1,
      metronome: false,
      playMelody: true,
      loop: false,
      perLine: 0,
      measureNumbers: true,
      staffGap: 0.2,
    };
  }
  function merge(base, s) {
    const out = Object.assign({}, base, s || {});
    out.ranges = Object.assign({}, base.ranges, (s && s.ranges) || {});
    return out;
  }

  /* ---------- 存储 ---------- */
  let store;
  function loadStore() {
    try { store = JSON.parse(localStorage.getItem(LS_KEY)) || null; } catch (e) { store = null; }
    if (!store || !store.presets) {
      store = { presets: builtinPresets(), current: 'p_default', zoom: 1.8, theme: 'dark', working: null };
    }
    // 版本迁移：老用户补上新增的内置“和弦”预设（不改动用户自己的预设）
    if (!store.migChord) {
      store.migChord = 1;
      if (!store.presets.find((p) => p.id === 'p_chord')) {
        const np = builtinPresets().find((p) => p.id === 'p_chord');
        if (np) store.presets.push(np);
      }
      saveStore();
    }
    // 行距统一改为 0.2（所有已存预设、当前工作设置）
    // 默认显示尺寸改为 200%（一次性）
    if (!store.migZoom18) { store.migZoom18 = 1; store.migZoom2 = 1; store.zoom = 1.8; saveStore(); }
    if (!store.migGap02) {
      store.migGap02 = 1;
      store.presets.forEach((p) => { p.settings = Object.assign({}, p.settings, { staffGap: 0.2 }); });
      if (store.working && store.working.settings) store.working.settings.staffGap = 0.2;
      saveStore();
    }
    if (!store.migPos) {
      store.migPos = 1;
      positionPresets(defaults()).forEach((np) => { if (!store.presets.find((p) => p.id === np.id)) store.presets.push(np); });
      saveStore();
    }
    if (!store.migJazz) {
      store.migJazz = 1;
      if (!store.presets.find((p) => p.id === 'p_jazz')) { const np = builtinPresets().find((p) => p.id === 'p_jazz'); if (np) store.presets.push(np); }
      saveStore();
    }
    if (!store.presets.find((p) => p.id === store.current)) store.current = store.presets[0].id;
  }
  function saveStore() { try { localStorage.setItem(LS_KEY, JSON.stringify(store)); } catch (e) { toast('保存失败：' + e.message); } }
  /* 吉他把位练习：C 大调 4/4 8 小节，音域 = 6 弦把位最低音 ~ 1 弦把位最高音（记谱音高） */
  const POSITIONS = [
    ['open', '开放把位', '0–3 品', 'E3', 'G5'],
    ['p2', '第二把位', '2–5 品', 'G3', 'A5'],
    ['p5', '第五把位', '5–8 品', 'A3', 'C6'],
    ['p7', '第七把位', '7–10 品', 'B3', 'D6'],
    ['p10', '第十把位', '10–13 品', 'D4', 'F6'],
    ['p12', '第十二把位', '12–15 品', 'E4', 'G6'],
  ];
  function positionPresets(d) {
    const base = {
      instrument: 'guitar', timeSigs: ['4/4'], timeMulti: false, keySigs: ['C'], keyMulti: false, keyFilter: 'all', measures: 8,
      accidentals: false, chordFreq: 0, chordTypes: [], chordSymbols: false, dynamics: false,
      leapStyle: 'max', maxLeap: 5, allowUnison: true, startTonic: false, endTonic: true,
    };
    const out = [];
    POSITIONS.forEach(([id, nm, fr, lo, hi]) => {
      const ranges = Object.assign({}, d.ranges, { guitar: { lo, hi } });
      out.push({ id: 'p_pos_' + id, name: `指板音 · ${nm}（${fr}）· 八分音符`, settings: merge(d, Object.assign({}, base, {
        ranges, rhythms: { 8: 1 }, rests: {}, restFreq: 0, tieFreq: 0, difficulty: 'easy', advanced: false,
      })) });
    });
    POSITIONS.forEach(([id, nm, fr, lo, hi]) => {
      const ranges = Object.assign({}, d.ranges, { guitar: { lo, hi } });
      out.push({ id: 'p_posr_' + id, name: `指板音 · ${nm}（${fr}）· 节奏`, settings: merge(d, Object.assign({}, base, {
        ranges, rhythms: { h: 1, q: 1.5, 8: 1.5 }, rests: { h: 0.5, q: 1, 8: 1 }, restFreq: 0.15, tieFreq: 0.18, difficulty: 'medium', advanced: true,
      })) });
    });
    return out;
  }
  function builtinPresets() {
    const d = defaults();
    return [
      { id: 'p_default', name: '入门：吉他 C 大调 4/4', settings: d },
      { id: 'p_g2', name: '吉他双声部 · 中等', settings: merge(d, { instrument: 'guitar2', rhythms: { w: 1, h: 1, hd: 1, q: 1, 8: 1, t8: 0.5 }, rests: { h: 1, q: 1 }, difficulty: 'medium', timeSigs: ['3/4', '4/4', '3/2'], timeMulti: true, keySigs: ['C', 'G', 'F', 'Am', 'Dm', 'Em'], keyMulti: true, maxLeap: 6, dynamics: true, measures: 8, chordFreq: 0.25, chordSize: 3 }) },
      { id: 'p_jazz', name: '和弦进阶 · 七和弦 / 副属 / 借用', settings: merge(d, { instrument: 'guitar', ranges: Object.assign({}, d.ranges, { guitar: { lo: 'E3', hi: 'A5' } }), rhythms: { h: 1, q: 1.2, qd: 0.5, 8: 0.8 }, rests: { q: 1 }, difficulty: 'medium', chordFreq: 0.45, chordSize: 4, chordTypes: ['seventh', 'secdom', 'borrow', 'dim7'], chordSymbols: true, keySigs: ['C', 'G', 'F', 'D', 'Am', 'Dm', 'Em'], keyMulti: true, timeSigs: ['4/4', '3/4'], timeMulti: true, measures: 8 }) },
      { id: 'p_chord', name: '吉他和弦 · 单声部', settings: merge(d, { instrument: 'guitar', ranges: Object.assign({}, d.ranges, { guitar: { lo: 'E3', hi: 'A5' } }), rhythms: { h: 1, q: 1.2, qd: 0.5, 8: 0.8 }, rests: { q: 1 }, chordFreq: 0.45, chordSize: 3, keySigs: ['C', 'G', 'D', 'Am', 'Em'], keyMulti: true, timeSigs: ['3/4', '4/4'], timeMulti: true, measures: 8 }) },
      { id: 'p_bass', name: '贝斯 · 八分音符 · 升降号调', settings: merge(d, { instrument: 'bass4', rhythms: { q: 1, qd: 0.6, 8: 1.5 }, rests: { q: 1, 8: 1 }, difficulty: 'medium', keySigs: ['randMaj'], keyMulti: false, measures: 16 }) },
      ...positionPresets(d),
      { id: 'p_hard', name: '高难：复合拍号 + 临时记号', settings: merge(d, { rhythms: { h: 1, q: 1, qd: 1, 8: 1.5, '8d': 0.6, 16: 1, t8: 0.6, t16: 0.4 }, rests: { q: 1, 8: 1, 16: 0.6 }, difficulty: 'hard', timeSigs: ['random'], keySigs: ['rand'], accidentals: true, maxLeap: 8, measures: 16, dynamics: true }) },
    ];
  }
  const curPreset = () => store.presets.find((p) => p.id === store.current);
  let S; // 当前（工作）设置
  function setWorking(s) { S = merge(defaults(), s); store.working = { presetId: store.current, settings: S }; saveStore(); }
  const isDirty = () => JSON.stringify(merge(defaults(), curPreset().settings)) !== JSON.stringify(S);

  /* ---------- 提示 ---------- */
  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.style.display = 'block'; clearTimeout(toastT); toastT = setTimeout(() => { t.style.display = 'none'; }, 2200); }

  /* ---------- 主题 ---------- */
  const THEMES = ['dark', 'light', 'sepia'];
  const THEME_ICON = { dark: '🌙', light: '☀', sepia: '📜' };
  function applyTheme() {
    document.body.classList.remove('light', 'sepia');
    if (store.theme !== 'dark') document.body.classList.add(store.theme);
    ['btnTheme', 'btnTheme0', 'btnTheme2', 'btnTheme3', 'btnTheme4'].forEach((id) => { const b = $(id); if (b) b.textContent = THEME_ICON[store.theme]; });
  }
  const ink = () => getComputedStyle(document.body).getPropertyValue('--ink').trim() || '#d0d0d0';

  /* ---------- 乐谱 ---------- */
  let score = null, view = null;
  /* 换谱历史：翻页键“上一页”可回到刚才的谱子（最多保留 30 组） */
  const hist = []; let histPos = -1;
  function generate() {
    SRAudio.stop();
    // 在历史中间时，“下一页”先沿历史前进
    if (histPos >= 0 && histPos < hist.length - 1) { histPos++; score = hist[histPos]; draw(); return; }
    const sc = G.generate(S);
    if (sc.error) { $('warn').textContent = sc.error; $('score').innerHTML = ''; score = null; return; }
    score = sc;
    hist.push(sc); if (hist.length > 30) hist.shift(); histPos = hist.length - 1;
    SRStats.newSet();
    draw();
  }
  function previousSet() {
    if (histPos <= 0) { toast('已经是第一组了'); return; }
    SRAudio.stop();
    histPos--; score = hist[histPos]; draw();
  }
  function newFresh() { histPos = hist.length - 1; generate(); }
  /* 电纸书翻页键 / 音量键（安卓原生转发）：下一页 = 换一组，上一页 = 上一组 */
  window.__srPageKey = function (dir) {
    if (document.body.classList.contains('showSettings')) return false;
    if (view0 === 'library' && window.__srLibrary) return window.__srLibrary.pageKey(dir);
    if (view0 === 'perform' && window.__srPerform) return window.__srPerform.pageKey(dir);
    if (view0 === 'performSong') { window.scrollBy({ top: dir * window.innerHeight * 0.85 }); return true; }
    if (view0 !== 'practice') return false;
    if (dir > 0) generate(); else previousSet();
    return true;
  };
  function draw() {
    if (!score) return;
    const z = store.zoom;
    $('zoomVal').textContent = Math.round(z * 100) + '%';
    const k = score.key, m = score.meter;
    $('warn').textContent = score.warnings.join('；');
    try {
      view = SRRender.render($('score'), score, { zoom: z, ink: ink(), perLine: +S.perLine || 0, measureNumbers: S.measureNumbers, staffGap: S.staffGap != null ? +S.staffGap : 0.2, chordSymbols: !!S.chordSymbols });
    } catch (e) {
      console.error(e);
      $('warn').textContent = '渲染出错：' + e.message + '（已自动重新生成）';
      if (!draw._retry) { draw._retry = 1; generate(); draw._retry = 0; }
    }
    updateBpmLabel();
  }
  function setZoom(z) {
    store.zoom = Math.max(0.4, Math.min(6, Math.round(z * 100) / 100));
    saveStore();
    draw();
  }

  /* ---------- 播放 ---------- */
  function updateBpmLabel() { if (score) $('bpmLbl').textContent = SRAudio.beatLabel(score.meter) + '='; }
  function togglePlay(metroOnly) {
    if (SRAudio.isPlaying()) { SRAudio.stop(); return; }
    if (!score || !view) return;
    const melody = !metroOnly && S.playMelody;
    const btn = metroOnly ? $('btnMetro') : $('btnPlay');
    btn.classList.add('on');
    if (!metroOnly) btn.textContent = '■ 停止';
    const ci = $('countIn');
    SRAudio.play(score, view, {
      bpm: Math.max(20, Math.min(300, +S.bpm || 72)),
      melody, metronome: metroOnly || S.metronome, countIn: +S.countIn || 0, loop: S.loop,
      kind: score.inst.sound === 'bass' ? (store.bassTone || 'ebass') : (store.gtrTone || 'gtrNylon'),
      onTime: (t, countBar) => {
        if (countBar > 0) { ci.style.display = 'block'; ci.textContent = countBar; } else ci.style.display = 'none';
      },
      onHighlight: (h) => {
        if (!h.el) return;
        const r = h.el.getBoundingClientRect();
        if (r.bottom > window.innerHeight - 30 || r.top < 60) {
          window.scrollTo({ top: window.scrollY + r.top - window.innerHeight * 0.35, behavior: 'smooth' });
        }
      },
      onEnd: () => { ci.style.display = 'none'; $('btnPlay').classList.remove('on'); $('btnPlay').textContent = '▶ 播放'; $('btnMetro').classList.remove('on'); },
    });
  }

  /* ---------- 设置面板 ---------- */
  const TABS = [
    { id: 'inst', name: '🎸 乐器' },
    { id: 'rhy', name: '♩ 节奏与休止' },
    { id: 'pitch', name: '🎵 音高' },
    { id: 'time', name: '¾ 拍号' },
    { id: 'key', name: '♯ 调号' },
    { id: 'other', name: '⚙ 其他' },
    { id: 'preset', name: '💾 预设' },
  ];
  let activeTab = 'inst';
  function buildTabs() {
    $('tabs').innerHTML = TABS.map((t) => `<div data-t="${t.id}" class="${t.id === activeTab ? 'active' : ''}">${t.name}${errors()[t.id] ? '<span class="err">●</span>' : ''}</div>`).join('');
    $('tabs').querySelectorAll('div').forEach((d) => d.onclick = () => { activeTab = d.dataset.t; buildTabs(); showPage(); });
  }
  function errors() {
    const e = {};
    if (!Object.values(S.rhythms).some((w) => +w > 0)) e.rhy = '至少需要选择一种节奏';
    if (S.leapStyle === 'custom' && !(S.customLeaps || []).length) e.pitch = '请至少选择一个允许的音程';
    if (!S.timeSigs.length) e.time = '请至少选择一个拍号';
    if (!S.keySigs.length) e.key = '请至少选择一个调号';
    return e;
  }
  function changed(rebuild) {
    setWorking(S);
    buildTabs();
    if (rebuild !== false) showPage();
    refreshPresetSel();
    syncQuick();
  }
  function showPage() {
    const p = $('pages');
    p.innerHTML = '';
    const page = document.createElement('div');
    page.className = 'page active';
    p.appendChild(page);
    ({ inst: pageInst, rhy: pageRhy, pitch: pagePitch, time: pageTime, key: pageKey, other: pageOther, preset: pagePreset })[activeTab](page);
  }
  function h(html) { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function gridSel(items, isSel, onClick, cls) {
    const g = h(`<div class="gridsel ${cls || ''}"></div>`);
    items.forEach(([id, label]) => {
      const d = h(`<div class="${isSel(id) ? 'sel' : ''}">${label}</div>`);
      d.onclick = () => onClick(id);
      g.appendChild(d);
    });
    return g;
  }
  function seg(items, val, onClick) {
    const g = h('<div class="seg"></div>');
    items.forEach(([id, label]) => { const d = h(`<div class="${String(val) === String(id) ? 'sel' : ''}">${label}</div>`); d.onclick = () => onClick(id); g.appendChild(d); });
    return g;
  }
  function multiToggle(on, cb) {
    const r = h('<div class="row"><b style="font-size:14px">多选</b></div>');
    r.appendChild(seg([[1, '开'], [0, '关']], on ? 1 : 0, (v) => cb(!!+v)));
    return r;
  }

  function pageInst(p) {
    p.appendChild(h('<h3>🎸 乐器</h3>'));
    p.appendChild(gridSel(Object.entries(G.INSTRUMENTS).map(([k, v]) => [k, v.name]), (id) => id === S.instrument, (id) => { S.instrument = id; changed(); }));
    p.appendChild(h('<h4>和弦（同一符干上叠加多个音）</h4>'));
    const CF = [[0, '关闭'], [0.12, '少'], [0.25, '中'], [0.45, '多'], [0.7, '很多']];
    const cfv = CF.reduce((a, b) => (Math.abs(b[0] - S.chordFreq) < Math.abs(a[0] - S.chordFreq) ? b : a))[0];
    p.appendChild(seg(CF, cfv, (v) => { S.chordFreq = +v; changed(); }));
    if (S.chordFreq > 0) {
      const r = h('<div class="row"><span>每个和弦最多</span></div>');
      r.appendChild(seg([[2, '2 个音'], [3, '3 个音'], [4, '4 个音']], S.chordSize, (v) => { S.chordSize = +v; changed(); }));
      p.appendChild(r);
    }
    p.appendChild(h('<h4>和弦种类 <span class="hint" style="font-weight:400">（不勾选 = 只用调内三和弦；勾选后也会影响旋律和下声部的音）</span></h4>'));
    const tw = h('<div class="leaps" style="flex-direction:column;align-items:flex-start"></div>');
    G.CHORD_TYPES.forEach((t) => {
      const on = (S.chordTypes || []).includes(t.id);
      const l = h(`<label style="min-width:520px"><input type="checkbox" ${on ? 'checked' : ''}><b style="min-width:72px">${t.name}</b><span class="hint" style="margin:0">${t.desc}</span></label>`);
      l.querySelector('input').onchange = (ev) => {
        const set = new Set(S.chordTypes || []);
        if (ev.target.checked) set.add(t.id); else set.delete(t.id);
        S.chordTypes = G.CHORD_TYPES.map((x) => x.id).filter((x) => set.has(x));
        changed(false);
      };
      tw.appendChild(l);
    });
    p.appendChild(tw);
    const sy = h(`<label class="ck"><input type="checkbox" ${S.chordSymbols ? 'checked' : ''}>在谱上方显示和弦名（如 G7、Dm、Fmaj7）</label>`);
    sy.querySelector('input').onchange = (ev) => { S.chordSymbols = ev.target.checked; changed(false); };
    p.appendChild(sy);
    p.appendChild(h('<p class="hint">和弦音取自当前和声（主、下属、属等和弦）里的音，会落在你设定的音域内。单声部时在旋律下方叠音；双声部时上声部向下叠、下声部向上叠，两个声部不会交叉。强拍和长音更容易出现和弦，三连音里不会出现。</p>'));
    p.appendChild(h('<p class="hint">吉他与贝斯均按惯例记谱：吉他用高音谱号、贝斯用低音谱号，实际音高比记谱低一个八度（播放时已处理）。<br>“双声部”为上下两个独立声部（上声部符干朝上、下声部符干朝下），类似古典吉他谱。</p>'));
  }

  function pageRhy(p) {
    const e = errors();
    const head = h(`<div class="row"><h3 style="margin:0">♩ 节奏与休止符</h3><span class="spacer" style="flex:1"></span><b style="font-size:14px">高级模式（权重）</b><label class="switch"><input type="checkbox" ${S.advanced ? 'checked' : ''}><span></span></label></div>`);
    head.querySelector('input').onchange = (ev) => { S.advanced = ev.target.checked; changed(); };
    p.appendChild(head);
    p.appendChild(h(`<h4>节奏 ${e.rhy ? `<span class="err-msg" style="font-weight:400;margin-left:10px">${e.rhy}</span>` : ''}</h4>`));
    if (S.advanced) p.appendChild(h('<p class="hint">高级模式：权重越高，该节奏出现越频繁（0 = 不使用）。</p>'));
    const mkIcons = (list, obj, isRest) => {
      const wrap = h(`<div class="icons ${S.advanced ? 'adv' : ''}"></div>`);
      list.forEach((r) => {
        const w = +obj[r.id] || 0;
        const d = h(`<div class="ic ${w > 0 ? 'sel' : ''}" title="${r.name}"><div class="art"></div><div class="nm">${r.name}</div><div class="w"><input type="range" min="0" max="5" step="0.1" value="${w}"><span>权重 ${w.toFixed(1)}</span></div></div>`);
        try { SRRender.renderIcon(d.querySelector('.art'), Object.assign({ rest: isRest }, r), ink()); } catch (er) { d.querySelector('.art').textContent = r.name; }
        d.onclick = (ev) => {
          if (ev.target.closest('.w')) return;
          if (+obj[r.id] > 0) delete obj[r.id]; else obj[r.id] = 1;
          changed();
        };
        const inp = d.querySelector('input');
        inp.oninput = () => { const v = +inp.value; d.querySelector('span').textContent = '权重 ' + v.toFixed(1); };
        inp.onchange = () => { const v = +inp.value; if (v > 0) obj[r.id] = v; else delete obj[r.id]; changed(); };
        wrap.appendChild(d);
      });
      return wrap;
    };
    p.appendChild(mkIcons(G.RHYTHMS, S.rhythms, false));
    p.appendChild(h('<h4>休止符</h4>'));
    p.appendChild(mkIcons(G.RESTS, S.rests, true));
    const rf = h(`<div class="row"><span>休止符出现频率</span><input type="range" min="0" max="0.6" step="0.01" value="${S.restFreq}" style="width:220px"><span>${Math.round(S.restFreq * 100)}%</span></div>`);
    rf.querySelector('input').oninput = (ev) => { S.restFreq = +ev.target.value; rf.lastChild.textContent = Math.round(S.restFreq * 100) + '%'; };
    rf.querySelector('input').onchange = () => changed(false);
    p.appendChild(rf);
    p.appendChild(h('<h4>节奏难度</h4>'));
    p.appendChild(seg([['easy', '简单'], ['medium', '中等'], ['hard', '困难']], S.difficulty, (v) => { S.difficulty = v; changed(); }));
    p.appendChild(h('<p class="hint">简单：音符基本落在拍点上，几乎无切分与连线。中等：加入拍内切分、跨拍连线。困难：大量切分、跨小节连线、休止符出现在弱位置，跳进也更多。</p>'));
    const tf = S.tieFreq < 0 ? -1 : S.tieFreq;
    const tie = h(`<div class="row"><span>连音线频率</span><select><option value="-1">跟随难度</option><option value="0">无</option><option value="0.08">少</option><option value="0.18">中</option><option value="0.35">多</option></select></div>`);
    const sel = tie.querySelector('select'); sel.value = String(tf);
    if (sel.value === '') sel.value = '-1';
    sel.onchange = () => { S.tieFreq = +sel.value; changed(false); };
    p.appendChild(tie);
  }

  function pagePitch(p) {
    const inst = G.INSTRUMENTS[S.instrument];
    const rg = S.ranges[S.instrument] || { lo: inst.defLo, hi: inst.defHi };
    p.appendChild(h(`<h3>🎵 音高 <span class="hint" style="font-weight:400">（${inst.name}，记谱音高）</span></h3>`));
    const lo = G.parseNote(rg.lo), hi = G.parseNote(rg.hi);
    const limLo = G.midiOf(G.parseNote(inst.limLo)) - 2, limHi = G.midiOf(G.parseNote(inst.limHi)) + 2;
    const box = h('<div class="range"></div>');
    const mkCol = (which, n) => {
      const col = h(`<div class="rcol"><span class="lbl">${which === 'lo' ? '最低音' : '最高音'}</span></div>`);
      const row = h('<div style="display:flex;gap:8px;align-items:center"></div>');
      const accs = h('<div class="accs"></div>');
      [[1, '♯'], [0, '♮'], [-1, '♭']].forEach(([a, sym]) => {
        const d = h(`<div class="${n.alt === a ? 'sel' : ''}">${sym}</div>`);
        d.onclick = () => { const nn = Object.assign({}, n, { alt: a }); setR(which, nn); };
        accs.appendChild(d);
      });
      const ud = h('<div class="updown"><div>︿</div><div>﹀</div></div>');
      const step = (dir) => {
        let d = G.diaOf(n) + dir; const nn = { step: ((d % 7) + 7) % 7, oct: Math.floor(d / 7), alt: 0 };
        setR(which, nn);
      };
      ud.children[0].onclick = () => step(1);
      ud.children[1].onclick = () => step(-1);
      if (which === 'lo') { row.appendChild(accs); row.appendChild(ud); } else { row.appendChild(ud); row.appendChild(accs); }
      col.appendChild(row);
      col.appendChild(h(`<span class="notename">${G.fmtNoteUni(n)}</span>`));
      return col;
    };
    const setR = (which, nn) => {
      const m = G.midiOf(nn);
      if (m < limLo || m > limHi) { toast('超出该乐器的音域'); return; }
      const other = G.parseNote(which === 'lo' ? rg.hi : rg.lo);
      if (which === 'lo' ? m > G.midiOf(other) : m < G.midiOf(other)) { toast('最低音不能高于最高音'); return; }
      S.ranges[S.instrument] = Object.assign({}, rg, { [which]: G.fmtNote(nn) });
      changed();
    };
    box.appendChild(mkCol('lo', lo));
    const prev = h('<div id="rangePrev"></div>');
    box.appendChild(prev);
    box.appendChild(mkCol('hi', hi));
    p.appendChild(box);
    try { SRRender.renderRange(prev, inst.clef, lo, hi, ink()); } catch (e) { prev.textContent = e.message; }
    const resetR = h('<div class="row"><button class="btn">恢复该乐器默认音域</button><span class="hint">可调范围：' + inst.limLo + ' – ' + inst.limHi + '</span></div>');
    resetR.querySelector('button').onclick = () => { S.ranges[S.instrument] = { lo: inst.defLo, hi: inst.defHi }; changed(); };
    p.appendChild(resetR);

    p.appendChild(h('<h4>跳进方式</h4>'));
    p.appendChild(seg([['max', '最大跳进'], ['custom', '自定义音程']], S.leapStyle, (v) => { S.leapStyle = v; changed(); }));
    const NAMES = { 1: '同度', 2: '二度', 3: '三度', 4: '四度', 5: '五度', 6: '六度', 7: '七度', 8: '八度' };
    if (S.leapStyle === 'max') {
      p.appendChild(h('<p class="hint">选择旋律中相邻两音允许的最大音程：</p>'));
      p.appendChild(seg([2, 3, 4, 5, 6, 7, 8].map((i) => [i, NAMES[i]]), S.maxLeap, (v) => { S.maxLeap = +v; changed(); }));
      const ck = h(`<label class="ck"><input type="checkbox" ${S.allowUnison ? 'checked' : ''}>允许同音重复</label>`);
      ck.querySelector('input').onchange = (ev) => { S.allowUnison = ev.target.checked; changed(false); };
      p.appendChild(ck);
    } else {
      p.appendChild(h('<p class="hint">勾选允许出现的音程（只会使用勾选的音程）：</p>'));
      const lw = h('<div class="leaps"></div>');
      [1, 2, 3, 4, 5, 6, 7, 8].forEach((i) => {
        const on = (S.customLeaps || []).includes(i);
        const l = h(`<label><input type="checkbox" ${on ? 'checked' : ''}>${NAMES[i]}</label>`);
        l.querySelector('input').onchange = (ev) => {
          const set = new Set(S.customLeaps || []);
          if (ev.target.checked) set.add(i); else set.delete(i);
          S.customLeaps = [...set].sort((a, b) => a - b);
          changed();
        };
        lw.appendChild(l);
      });
      p.appendChild(lw);
      if (errors().pitch) p.appendChild(h(`<p class="err-msg">${errors().pitch}</p>`));
    }
    p.appendChild(h('<h4>其他</h4>'));
    [['accidentals', '临时记号（半音经过音、辅助音）'], ['startTonic', '必须从主音开始'], ['endTonic', '结束在主音上']].forEach(([k, label]) => {
      const ck = h(`<label class="ck"><input type="checkbox" ${S[k] ? 'checked' : ''}>${label}</label>`);
      ck.querySelector('input').onchange = (ev) => { S[k] = ev.target.checked; changed(false); };
      p.appendChild(ck);
    });
    p.appendChild(h('<p class="hint">小调一律使用和声小调（升高第七级，以临时记号标出）。</p>'));
  }

  function pageTime(p) {
    p.appendChild(h('<h3>¾ 拍号</h3>'));
    p.appendChild(multiToggle(S.timeMulti, (v) => { S.timeMulti = v; if (!v && S.timeSigs.length > 1) S.timeSigs = [S.timeSigs[0]]; changed(); }));
    const items = [['random', '随机拍号']].concat(G.TIME_SIGS.map((t) => [t, t === 'C|' ? '¢ 切分拍（2/2）' : t]));
    p.appendChild(gridSel(items, (id) => S.timeSigs.includes(id), (id) => {
      if (S.timeMulti) {
        const i = S.timeSigs.indexOf(id);
        if (i >= 0) S.timeSigs.splice(i, 1); else S.timeSigs.push(id);
      } else S.timeSigs = [id];
      changed();
    }));
    p.appendChild(h('<p class="hint">多选时，每次生成会从所选拍号中随机挑一个。5/8、7/8 的拍组（2+3、3+2、2+2+3 等）随机决定；复拍子（6/8、9/8、12/8）按附点四分音符分拍。<br>在 x/8 拍号中，四分及更长的三连音不会出现。</p>'));
    if (errors().time) p.appendChild(h(`<p class="err-msg">${errors().time}</p>`));
  }

  function pageKey(p) {
    p.appendChild(h('<h3>♯ 调号</h3>'));
    p.appendChild(multiToggle(S.keyMulti, (v) => { S.keyMulti = v; if (!v && S.keySigs.length > 1) S.keySigs = [S.keySigs[0]]; changed(); }));
    p.appendChild(seg([['all', '全部'], ['major', '大调'], ['minor', '小调']], S.keyFilter, (v) => { S.keyFilter = v; changed(); }));
    p.appendChild(h('<div style="height:10px"></div>'));
    let items = [];
    if (S.keyFilter !== 'minor') items.push(['randMaj', '随机大调']);
    if (S.keyFilter !== 'major') items.push(['randMin', '随机小调']);
    if (S.keyFilter === 'all') items.unshift(['rand', '随机调号（大调或小调）']);
    const order = (list, mode) => list.slice().sort((a, b) => Math.abs(a[1]) - Math.abs(b[1]) || b[1] - a[1]).map(([t]) => (mode === 'minor' ? t + 'm' : t));
    const fifthsTxt = (k) => { const f = G.KEYS[k].fifths; return f === 0 ? '' : ` <span style="opacity:.55;font-size:12px">${Math.abs(f)}${f > 0 ? '♯' : '♭'}</span>`; };
    if (S.keyFilter !== 'minor') order(G.MAJOR_KEYS, 'major').forEach((k) => items.push([k, G.KEYS[k].name + fifthsTxt(k)]));
    if (S.keyFilter !== 'major') order(G.MINOR_KEYS, 'minor').forEach((k) => items.push([k, G.KEYS[k].name + fifthsTxt(k)]));
    p.appendChild(gridSel(items, (id) => S.keySigs.includes(id), (id) => {
      if (S.keyMulti) {
        const i = S.keySigs.indexOf(id);
        if (i >= 0) S.keySigs.splice(i, 1); else S.keySigs.push(id);
      } else S.keySigs = [id];
      changed();
    }, 'c3'));
    if (errors().key) p.appendChild(h(`<p class="err-msg">${errors().key}</p>`));
  }

  function pageOther(p) {
    p.appendChild(h('<h3>⚙ 其他</h3>'));
    const num = (label, key, min, max, step, hint) => {
      const r = h(`<div class="row"><span style="min-width:150px">${label}</span><input type="number" min="${min}" max="${max}" step="${step || 1}" value="${S[key]}">${hint ? `<span class="hint">${hint}</span>` : ''}</div>`);
      r.querySelector('input').onchange = (ev) => { let v = +ev.target.value; if (isNaN(v)) return; v = Math.max(min, Math.min(max, v)); S[key] = v; ev.target.value = v; changed(false); };
      p.appendChild(r);
    };
    const ck = (label, key) => {
      const c = h(`<label class="ck"><input type="checkbox" ${S[key] ? 'checked' : ''}>${label}</label>`);
      c.querySelector('input').onchange = (ev) => { S[key] = ev.target.checked; changed(false); };
      p.appendChild(c);
    };
    p.appendChild(h('<h4>谱面</h4>'));
    num('小节数', 'measures', 1, 200, 1);
    num('每行小节数', 'perLine', 0, 12, 1, '0 = 按宽度自动换行');
    num('行距倍数', 'staffGap', 0.1, 3, 0.1);
    ck('显示小节号', 'measureNumbers');
    ck('力度记号（p / mp / mf / f）', 'dynamics');
    p.appendChild(h('<h4>声音</h4>'));
    const toneRow = (label, key, list, def) => {
      const r = h(`<div class="row"><span style="min-width:150px">${label}</span><select>${list.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select><button class="btn">试听</button></div>`);
      const sel = r.querySelector('select'); sel.value = store[key] || def;
      sel.onchange = () => { store[key] = sel.value; saveStore(); };
      r.querySelector('button').onclick = () => { const kd = sel.value; [0, 4, 7, 12].forEach((iv, i) => setTimeout(() => SRAudio.previewNote((key === 'bassTone' ? 40 : 52) + iv, kd), i * 260)); };
      p.appendChild(r);
    };
    toneRow('吉他音色', 'gtrTone', [['gtrNylon', '古典吉他（尼龙弦）'], ['gtrSteel', '民谣吉他（钢弦）'], ['gtrClean', '电吉他（清音）'], ['gtrJazz', '爵士电吉他'], ['guitarSynth', '合成拨弦（旧）']], 'gtrNylon');
    toneRow('贝斯音色', 'bassTone', [['ebass', '电贝斯（指弹）'], ['upright', '低音提琴'], ['bassSynth', '合成拨弦（旧）']], 'ebass');
    num('速度（BPM）', 'bpm', 20, 300, 1, '以每拍为单位：x/4 为四分音符，x/2 与 ¢ 为二分音符，复拍子为附点四分音符，5/8 与 7/8 为八分音符');
    num('预备拍（小节数）', 'countIn', 0, 4, 1);
    ck('播放旋律时同时打节拍器', 'metronome');
    ck('“播放”按钮发出旋律声音（关闭则只有光标与节拍器，适合跟着光标自己弹）', 'playMelody');
    ck('循环播放', 'loop');
  }

  function pagePreset(p) {
    p.appendChild(h('<h3>💾 预设</h3>'));
    p.appendChild(h('<p class="hint">点击“载入”直接切换到该预设。当前预设被修改后，可以“保存到当前预设”覆盖，或“存为新预设”。</p>'));
    const list = h('<div class="plist"></div>');
    store.presets.forEach((pr) => {
      const s = merge(defaults(), pr.settings);
      const desc = `${G.INSTRUMENTS[s.instrument].name} · ${s.timeSigs.map((t) => (t === 'random' ? '随机拍号' : t)).join('/')} · ${s.keySigs.map((k) => (G.KEYS[k] ? G.KEYS[k].name : ({ rand: '随机调', randMaj: '随机大调', randMin: '随机小调' })[k])).join('、')} · ${s.measures} 小节 · ${({ easy: '简单', medium: '中等', hard: '困难' })[s.difficulty]}`;
      const it = h(`<div class="pitem ${pr.id === store.current ? 'cur' : ''}"><div class="nm"><div></div><div class="ds"></div></div><button class="btn">开始练习</button><button class="btn">重命名</button><button class="btn">复制</button><button class="btn">删除</button></div>`);
      it.querySelector('.nm > div').textContent = (pr.id === store.current ? '▶ ' : '') + pr.name;
      it.querySelector('.ds').textContent = desc;
      const [bLoad, bRen, bDup, bDel] = it.querySelectorAll('button');
      bLoad.onclick = () => { loadPreset(pr.id); closeSettings(true); };
      bRen.onclick = () => { const n = prompt('新的预设名称：', pr.name); if (n && n.trim()) { pr.name = n.trim(); saveStore(); refreshPresetSel(); showPage(); } };
      bDup.onclick = () => { const np = { id: 'p_' + Date.now(), name: pr.name + ' 副本', settings: JSON.parse(JSON.stringify(pr.settings)) }; store.presets.push(np); saveStore(); refreshPresetSel(); showPage(); };
      bDel.onclick = () => {
        if (store.presets.length <= 1) { toast('至少保留一个预设'); return; }
        if (!confirm(`删除预设「${pr.name}」？`)) return;
        store.presets = store.presets.filter((x) => x.id !== pr.id);
        if (store.current === pr.id) loadPreset(store.presets[0].id);
        saveStore(); refreshPresetSel(); showPage();
      };
      list.appendChild(it);
    });
    p.appendChild(list);
    p.appendChild(h('<h4>备份</h4>'));
    const r = h('<div class="row"><button class="btn">导出全部预设（.json）</button><button class="btn">导入预设文件…</button><input type="file" accept=".json,application/json" style="display:none"></div>');
    const [bExp, bImp] = r.querySelectorAll('button');
    const file = r.querySelector('input');
    bExp.onclick = () => {
      const blob = new Blob([JSON.stringify({ app: 'srgen', version: 1, presets: store.presets }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'PracticeRoom_视奏预设.json'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    };
    bImp.onclick = () => file.click();
    file.onchange = () => {
      const f = file.files[0]; if (!f) return;
      f.text().then((t) => {
        const d = JSON.parse(t);
        const arr = Array.isArray(d) ? d : d.presets;
        if (!Array.isArray(arr)) throw new Error('文件格式不正确');
        let n = 0;
        arr.forEach((pr) => { if (pr && pr.name && pr.settings) { store.presets.push({ id: 'p_' + Date.now() + '_' + (n++), name: pr.name, settings: pr.settings }); } });
        saveStore(); refreshPresetSel(); showPage(); toast(`已导入 ${n} 个预设`);
      }).catch((e) => toast('导入失败：' + e.message));
    };
    p.appendChild(r);
  }

  /* ---------- 预设操作 ---------- */
  function refreshPresetSel() {
    if (view0 === 'home') renderHome();
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
  function loadPreset(id) {
    hist.length = 0; histPos = -1;
    store.current = id;
    setWorking(JSON.parse(JSON.stringify(curPreset().settings)));
    syncQuick(); buildTabs();
    if (view0 === 'practice') generate();
  }
  function saveAs() {
    const name = prompt('预设名称：', wizard ? '我的练习' : curPreset().name + (isDirty() ? ' (新)' : ' 副本'));
    if (!name || !name.trim()) return false;
    const np = { id: 'p_' + Date.now(), name: name.trim(), settings: JSON.parse(JSON.stringify(S)) };
    store.presets.push(np); store.current = np.id;
    setWorking(S); buildTabs();
    if (activeTab === 'preset' && document.body.classList.contains('showSettings')) showPage();
    toast(`已保存预设「${np.name}」`);
    return true;
  }
  function saveCurrent() {
    curPreset().settings = JSON.parse(JSON.stringify(S));
    saveStore();
    toast(`已保存到「${curPreset().name}」`);
  }

  function syncQuick() { $('qBpm').value = S.bpm; }

  /* ---------- 视图切换 ---------- */
  let view0 = 'home';
  function show(v) {
    if (view0 === 'practice' && v !== 'practice') { SRAudio.stop(); SRStats.stop(); }
    if (view0 === 'rhythm' && v !== 'rhythm' && window.__srRhythm) window.__srRhythm.leave();
    if (view0 === 'band' && v !== 'band' && window.__srBand) window.__srBand.leave();
    if (view0 === 'performSong' && v !== 'performSong' && window.__srPerform) window.__srPerform.leave();
    if (view0 === 'trans' && v !== 'trans' && window.__srTrans) window.__srTrans.leave();
    if (view0 === 'pitch' && v !== 'pitch' && window.__srPitch) window.__srPitch.leave();
    view0 = v;
    document.body.classList.remove('v-home', 'v-hub', 'v-practice', 'v-stats', 'v-rhythm', 'v-band', 'v-library', 'v-perform', 'v-performSong', 'v-trans', 'v-pitch');
    document.body.classList.add('v-' + v);
    window.scrollTo(0, 0);
    if (v === 'home') renderModes();
    if (v === 'hub') renderHub();
    if (v === 'stats') SRStats.renderPage($('statsBody'));
    if (v === 'practice') {
      hubMode = 'sight';
      SRStats.start(curPreset() ? curPreset().name + (isDirty() ? '（已修改）' : '') : '');
      hist.length = 0; histPos = -1; generate();
    }
  }
  function describe(s) {
    s = merge(defaults(), s);
    const ks = s.keySigs.map((k) => (G.KEYS[k] ? G.KEYS[k].name : ({ rand: '随机调', randMaj: '随机大调', randMin: '随机小调' })[k])).join('、');
    const ts = s.timeSigs.map((t) => (t === 'random' ? '随机拍号' : t === 'C|' ? '¢' : t)).join(' / ');
    return `${G.INSTRUMENTS[s.instrument].name} · ${ts} · ${ks} · ${s.measures} 小节 · ${({ easy: '简单', medium: '中等', hard: '困难' })[s.difficulty]}`;
  }
  /* 主页：三张模式卡片；点进去是该模式的预设页（hub） */
  const MODES = { sight: '🎼 视奏训练', rhythm: '🥁 节奏训练', improv: '🎷 即兴训练' };
  let hubMode = 'sight';
  function renderModes() {
    const t = SRStats.todaySec(), st = SRStats.streak();
    $('todayLine').textContent = `今天已练习 ${SRStats.fmtDur(t, true)}` + (st ? ` · 连续 ${st} 天` : '');
    const by = SRStats.todayByCat ? SRStats.todayByCat() : {};
    const n = { sight: store.presets.length, rhythm: window.__srRhythm ? window.__srRhythm.count() : 0, improv: window.__srBand ? window.__srBand.count() : 0 };
    [['sight', 'msSight'], ['rhythm', 'msRhythm'], ['improv', 'msImprov']].forEach(([k, id]) => {
      $(id).textContent = `${n[k]} 个预设 · 今天 ${SRStats.fmtDur(by[k] || 0, true)}`;
    });
    if (window.__srTrans) window.__srTrans.count().then((c) => { $('msTrans').textContent = `${c} 首录音 · 今天 ${SRStats.fmtDur((by.trans || 0) + (by.solo || 0), true)}`; }).catch(() => {});
    if (window.__srPitch) window.__srPitch.count().then((c) => { $('msPitch').textContent = `${c} 首录音 · 今天 ${SRStats.fmtDur(by.pitch || 0, true)}`; }).catch(() => {});
    if (window.__srPerform) window.__srPerform.count().then((c) => { $('msPerform').textContent = `${c} 首曲谱 · 今天 ${SRStats.fmtDur(by.perform || 0, true)}`; });
  }
  function openHub(mode) { hubMode = mode; store.hubMode = mode; saveStore(); show('hub'); }
  function renderHub() {
    document.body.dataset.hub = hubMode;
    $('hubTitle').textContent = MODES[hubMode];
    $('hubLine').textContent = { sight: '点击预设直接开始；也可以一步步设置新的练习。', rhythm: '点击预设直接开始；练习页里可随时调整节奏型、循环和音色。', improv: '点击和弦进行直接开始伴奏；也可以输入你自己的进行。' }[hubMode];
    if (hubMode === 'sight') renderHome();
    if (hubMode === 'rhythm' && window.__srRhythm) window.__srRhythm.renderHome();
    if (hubMode === 'improv' && window.__srBand) window.__srBand.renderHome();
    if (hubMode === 'improv' && window.__srLibrary) window.__srLibrary.load().then((l) => { const n = l.playlists.reduce((a, p) => a + p.songs.length, 0); $('libEntrySub').textContent = n ? `${l.playlists.length} 个歌单 · ${n} 首（已导入）` : '导入 iReal Pro 歌单，按风格 / 歌单浏览上千首标准曲的和弦进行'; });
  }
  function renderHome() {
    const g = $('homePresets'); g.innerHTML = '';
    store.presets.forEach((pr) => {
      const c = h('<div class="pcard" tabindex="0"><div class="t"></div><div class="d"></div></div>');
      c.querySelector('.t').textContent = pr.name;
      c.querySelector('.d').textContent = describe(pr.settings);
      const go = () => { loadPreset(pr.id); show('practice'); };
      c.onclick = go;
      c.onkeydown = (e) => { if (e.key === 'Enter') go(); };
      g.appendChild(c);
    });
  }

  /* ---------- 共用设置面板（供节奏模块使用） ---------- */
  let foreign = null; // { tabs, tab, render, onClose, actions }
  function openPanel(title, tabs, tab, render, onClose, actions) {
    foreign = { tabs, tab, render, onClose, actions, owner: tabs[0][0].charAt(0) === 'b' ? 'band' : 'rhythm' };
    document.body.classList.remove('wizard');
    document.body.classList.add('showSettings', 'foreign');
    $('setHead').querySelector('h2').textContent = title;
    renderForeign();
  }
  function renderForeign() {
    const f = foreign;
    $('tabs').innerHTML = f.tabs.map(([id, n]) => `<div data-t="${id}" class="${id === f.tab ? 'active' : ''}">${n}</div>`).join('');
    $('tabs').querySelectorAll('div').forEach((d) => { d.onclick = () => { f.tab = d.dataset.t; renderForeign(); }; });
    $('pages').innerHTML = '';
    const page = document.createElement('div'); page.className = 'page active'; $('pages').appendChild(page);
    f.render(f.tab, page);
  }
  function closePanel(go) {
    if (!foreign) return;
    const f = foreign; foreign = null;
    document.body.classList.remove('showSettings', 'foreign');
    $('setHead').querySelector('h2').textContent = '设置';
    f.onClose(go);
  }
  window.__srShared = {
    showView: (v) => { if (v === 'main') { show('home'); return; } if (v === 'rhythm') hubMode = 'rhythm'; if (v === 'band' || v === 'library') hubMode = 'improv'; show(v === 'home' ? 'hub' : v); }, openPanel, closePanel: () => closePanel(false), toast,
  };

  /* ---------- 设置面板 / 向导 ---------- */
  let wizard = false;
  const WIZ = ['inst', 'rhy', 'pitch', 'time', 'key', 'other'];
  function openSettings() {
    wizard = false;
    document.body.classList.remove('wizard');
    document.body.classList.add('showSettings'); buildTabs(); showPage();
  }
  function startWizard() {
    wizard = true;
    store.current = store.presets[0].id;
    S = defaults(); setWorking(S);
    activeTab = WIZ[0];
    document.body.classList.add('showSettings', 'wizard');
    wizStep();
  }
  function wizStep() {
    const i = WIZ.indexOf(activeTab);
    $('setHead').querySelector('h2').textContent = `新练习 · 第 ${i + 1} / ${WIZ.length} 步`;
    $('btnWizPrev').disabled = i === 0;
    $('btnWizNext').style.display = i === WIZ.length - 1 ? 'none' : '';
    $('btnClose2').style.display = i === WIZ.length - 1 ? '' : 'none';
    buildTabs(); showPage();
    $('tabs').querySelectorAll('div').forEach((d) => {
      const k = WIZ.indexOf(d.dataset.t);
      if (k >= 0 && k < i) d.classList.add('done');
      if (k < 0) d.style.display = 'none';
    });
  }
  function wizMove(d) {
    const i = WIZ.indexOf(activeTab);
    if (d > 0 && errors()[activeTab]) { toast(errors()[activeTab]); return; }
    activeTab = WIZ[Math.max(0, Math.min(WIZ.length - 1, i + d))];
    wizStep();
    $('pages').scrollTop = 0;
  }
  function closeSettings(goPractice) {
    const e = errors();
    if (goPractice && Object.keys(e).length) { toast(Object.values(e)[0]); return; }
    if (wizard && goPractice && confirm('要把这次的设置存为预设吗？（下次可在主页直接点开）')) saveAs();
    document.body.classList.remove('showSettings', 'wizard');
    $('setHead').querySelector('h2').textContent = '设置';
    $('btnWizNext').style.display = ''; $('btnClose2').style.display = '';
    wizard = false;
    if (goPractice) { if (view0 === 'practice') { hist.length = 0; histPos = -1; generate(); } else show('practice'); }
    else if (view0 === 'hub') renderHub();
  }

  /* ---------- 初始化 ---------- */
  function init() {
    loadStore();
    const w = store.working;
    if (w && w.presetId === store.current && w.settings) S = merge(defaults(), w.settings);
    else S = merge(defaults(), curPreset().settings);
    applyTheme();
    syncQuick();

    $('btnSaveAs2').onclick = () => (foreign ? foreign.actions.saveAs() : saveAs());
    $('btnSavePreset').onclick = () => (foreign ? foreign.actions.saveCurrent() : saveCurrent());
    $('btnReset').onclick = () => { if (foreign) { foreign.actions.reset(); return; } if (confirm('将所有设置恢复为默认值？（不影响已保存的预设）')) { S = defaults(); changed(); } };
    $('btnNew').onclick = generate;
    $('btnClose').onclick = () => (foreign ? closePanel(false) : closeSettings(false));
    $('btnClose2').onclick = () => { if (foreign) { const owner = foreign.owner; const goRhythm = view0 !== 'rhythm' && owner === 'rhythm'; const goBand = view0 !== 'band' && owner === 'band'; closePanel(true); if (goRhythm && window.__srRhythm) window.__srRhythm.enterFromPanel(); if (goBand && window.__srBand) window.__srBand.enterFromPanel(); } else closeSettings(true); };
    $('overlay').onclick = () => (foreign ? closePanel(false) : closeSettings(false));
    $('btnRhyWizard').onclick = () => window.__srRhythm.startWizard();
    $('btnRhyManage').onclick = () => window.__srRhythm.openSettings('rpreset');
    $('btnBandNew').onclick = () => window.__srBand.openSettings('bchart');
    $('btnBandManage').onclick = () => window.__srBand.openSettings('bpreset');
    $('btnLibrary').onclick = () => window.__srLibrary.open();
    $('btnLibrary').onkeydown = (e) => { if (e.key === 'Enter') window.__srLibrary.open(); };
    $('libHome').onclick = () => { hubMode = 'improv'; show('hub'); };
    $('btnWizPrev').onclick = () => wizMove(-1);
    $('btnWizNext').onclick = () => wizMove(1);
    $('btnWizard').onclick = startWizard;
    $('btnHomeSettings').onclick = () => { activeTab = 'preset'; openSettings(); };
    $('btnHomeStats').onclick = () => show('stats');
    $('btnStatsBack').onclick = () => show('home');
    $('hubBack').onclick = () => show('home');
    const openMode = (m) => (m === 'perform' ? window.__srPerform.openLibrary() : m === 'solo' || m === 'trans' ? window.__srTrans.open() : m === 'pitch' ? window.__srPitch.open() : openHub(m));
    document.querySelectorAll('.modecard').forEach((c) => { c.onclick = () => openMode(c.dataset.mode); c.onkeydown = (e) => { if (e.key === 'Enter') openMode(c.dataset.mode); }; });
    $('btnHome').onclick = () => show('hub');
    $('qBpm').onchange = (e) => { const v = Math.max(20, Math.min(300, Math.round(+e.target.value) || 72)); S.bpm = v; changed(false); };
    $('btnPlay').onclick = () => togglePlay(false);
    $('btnMetro').onclick = () => togglePlay(true);
    $('zoomIn').onclick = () => setZoom(store.zoom * 1.15);
    $('zoomOut').onclick = () => setZoom(store.zoom / 1.15);
    $('zoomFit').onclick = () => setZoom(1.8);
    const cycleTheme = () => {
      store.theme = THEMES[(THEMES.indexOf(store.theme) + 1) % THEMES.length];
      saveStore(); applyTheme();
      if (view0 === 'practice') draw();
      if (view0 === 'stats') SRStats.renderPage($('statsBody'));
      if (view0 === 'performSong' && window.__srPerform) window.__srPerform.redraw();
    };
    $('btnTheme').onclick = cycleTheme;
    $('btnTheme0').onclick = cycleTheme;
    $('btnTheme2').onclick = cycleTheme;
    $('btnTheme3').onclick = cycleTheme;
    $('btnTheme4').onclick = cycleTheme;
    $('btnFull4').onclick = () => $('btnFull').click();
    $('btnFull3').onclick = () => $('btnFull').click();
    $('btnFull2').onclick = () => $('btnFull').click();
    $('btnFull').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); };
    SRStats.onTick((sec, on) => { ['timer', 'timer2', 'timer3', 'timer4', 'timer6', 'timer7'].forEach((id) => { const t = $(id); t.textContent = '⏱ ' + SRStats.fmtClock(sec); t.classList.toggle('paused', !on); }); });

    window.addEventListener('wheel', (e) => {
      if (!e.ctrlKey || view0 !== 'practice') return;
      e.preventDefault();
      setZoom(store.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
    }, { passive: false });
    let rT;
    window.addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (view0 === 'practice') draw(); }, 150); });
    document.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const inSet = document.body.classList.contains('showSettings');
      if (e.key === 'Escape' && inSet) { if (foreign) closePanel(false); else closeSettings(false); return; }
      if (inSet || view0 !== 'practice') return;
      if (e.ctrlKey && (e.key === '=' || e.key === '+')) { e.preventDefault(); setZoom(store.zoom * 1.15); return; }
      if (e.ctrlKey && e.key === '-') { e.preventDefault(); setZoom(store.zoom / 1.15); return; }
      if (e.ctrlKey && e.key === '0') { e.preventDefault(); setZoom(1.8); return; }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') { if (!document.fullscreenElement) show('hub'); }
      else if (k === ' ' || k === 'n' || e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); generate(); }
      else if (e.key === 'PageUp' || e.key === 'ArrowLeft' || k === 'b') { e.preventDefault(); previousSet(); }
      else if (k === 'p') togglePlay(false);
      else if (k === 'm') togglePlay(true);
      else if (k === '+' || k === '=') setZoom(store.zoom * 1.15);
      else if (k === '-' || k === '_') setZoom(store.zoom / 1.15);
      else if (k === '0') setZoom(1.8);
      else if (k === 'f') $('btnFull').click();
    });
    if (window.__srRhythm) window.__srRhythm.init();
    if (window.__srBand) window.__srBand.init();
    if (window.__srPerform) window.__srPerform.init();
    if (window.__srTrans) window.__srTrans.init();
    if (window.__srPitch) window.__srPitch.init();
    hubMode = store.hubMode || 'sight';
    show('home');
  }
  init();
  window.__sr = { generate, get score() { return score; }, setZoom, get S() { return S; }, openSettings, draw, show, startWizard };
})();
