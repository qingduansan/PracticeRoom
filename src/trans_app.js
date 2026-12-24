/* ===================================================================
 * 录音练习（跟唱 / 扒带，原「跟唱循环」与「扒带辅助」合并）：导入录音 → A/B 循环、变速不变调、
 * 乐句分段、跟唱模式（听一遍 → 静音一遍）、移调 / 音分微调；扒带用法额外提供频段过滤（突出贝斯、
 * 消除中置等）、时间点和弦 / 文字标注、A–B 区间音高分析（色度 + 和弦猜测 + 音准偏差）、参考音。
 * 音频存在 IndexedDB 'srtrans'，设置存在 localStorage 'srtrans:<文件名>:<大小>'。
 * 旧「跟唱循环」的库 'srsolo' / 'srsolo:*' 在首次启动时并入（见 migrateSolo，旧库本身不删除）。
 * =================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sh = () => window.__srShared;
  const LAST = 'srgen.trans.last';
  const USE = 'srgen.trans.use'; // 'solo' = 跟唱用法（精简界面），'trans' = 扒带用法（全部面板）
  let use = localStorage.getItem(USE) === 'solo' ? 'solo' : 'trans';

  /* ---------- IndexedDB：音频文件库 ---------- */
  function idb() { return new Promise((res, rej) => { const r = indexedDB.open('srtrans', 1); r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
  async function dbAll() { const d = await idb(); return new Promise((res) => { const q = d.transaction('files').objectStore('files').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); }); }
  async function dbGet(id) { const d = await idb(); return new Promise((res) => { const q = d.transaction('files').objectStore('files').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); }
  async function dbPut(v) { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').put(v); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
  async function dbDel(id) { const d = await idb(); return new Promise((res) => { const t = d.transaction('files', 'readwrite'); t.objectStore('files').delete(id); t.oncomplete = res; t.onerror = res; }); }

  /* ---------- 状态 ---------- */
  const au = new Audio(); au.preload = 'auto';
  let ov, zm;
  let active = false, cur = null, peaks = null, fileKey = '', objUrl = null;
  const fresh = () => ({ a: 0, b: 8, loop: true, viewStart: 0, viewLen: 30, rate: 1, lead: 0, gap: 0, vol: 1, markers: [], joinNext: 0, echo: false, semi: 0, cents: 0, eq: 'full', notes: [] });
  let S = fresh();
  let loopCount = 0, waiting = null, statusTimer = null, raf = 0, dragging = null;
  let full = false; // 全曲播放：从头放到尾，暂时不管 A/B 循环（A/B 与分段保持不变）

  const storeKey = () => 'srtrans:' + fileKey;
  function save() { try { localStorage.setItem(storeKey(), JSON.stringify(S)); } catch (e) { /* */ } }
  function load() { try { const s = JSON.parse(localStorage.getItem(storeKey())); if (s) Object.assign(S, s); } catch (e) { /* */ } }

  /* ---------- 工具 ---------- */
  const dur = () => (isFinite(au.duration) && au.duration) || (peaks && peaks.duration) || 0;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  function fmt(t) {
    if (!isFinite(t)) return '-';
    const m = Math.floor(t / 60), s = t - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
  }
  function status(msg) {
    $('txStatus').textContent = msg;
    clearTimeout(statusTimer);
    statusTimer = setTimeout(() => { $('txStatus').textContent = ''; }, 2500);
  }
  const loopStart = () => Math.max(0, S.a - S.lead);
  function setAB(a, b) {
    if (b < a) [a, b] = [b, a];
    S.a = clamp(a, 0, dur()); S.b = clamp(b, 0, dur());
    if (S.b - S.a < 0.05) S.b = Math.min(dur(), S.a + 0.05);
    full = false; loopCount = 0; ensureVisible(S.a, S.b); save(); ui();
  }
  function ensureVisible(a, b) {
    if (b - a > S.viewLen * 0.9) S.viewLen = Math.min(dur(), Math.ceil((b - a) * 1.25));
    if (a < S.viewStart || b > S.viewStart + S.viewLen) S.viewStart = clamp(a - (S.viewLen - (b - a)) / 2, 0, Math.max(0, dur() - S.viewLen));
  }

  /* ---------- 扒带：音频处理链（频段过滤 → 移调）----------
   * 音频元素 → MediaElementSource → 过滤 → 移调（延迟线双抽头，±12 半音 + 音分微调）→ 输出
   * 变速仍由 <audio> 的 preservesPitch 完成，移调与变速互不影响 */
  let G = null;
  const EQS = [['full', '全频'], ['bass', '突出贝斯'], ['nobass', '去低频'], ['mid', '突出中频（吉他/人声）'], ['center', '消除中置（人声/独奏常在中间）'], ['left', '只听左声道'], ['right', '只听右声道']];
  function graph() {
    if (G) return G;
    if (typeof SRBandAudio === 'undefined') return null;
    const ctx = SRBandAudio.getCtx();
    const src = ctx.createMediaElementSource(au);
    const out = ctx.createGain(); out.connect(ctx.destination);
    const biq = (type, f, q) => { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 0.707; return b; };
    G = { ctx, src, out, nodes: [] };
    // 移调器：AudioWorklet（独立音频线程，稳定）；不支持时退回 ScriptProcessor
    G.shift = null; G.ready = makeShifter(ctx).then((n) => { G.shift = n; routeAudio(); });
    // 过滤器（每种模式一条链：[入口, 出口]）
    const chain = (...ns) => { for (let i = 0; i < ns.length - 1; i++) ns[i].connect(ns[i + 1]); return [ns[0], ns[ns.length - 1]]; };
    const gain = (v) => { const g = ctx.createGain(); g.gain.value = v; return g; };
    G.eq = {
      bass: chain(biq('lowpass', 260), biq('lowpass', 260), gain(2.2)),
      nobass: chain(biq('highpass', 200), biq('highpass', 200)),
      mid: chain(biq('highpass', 180), biq('lowpass', 3200), gain(1.4)),
    };
    const sideOf = (fn) => {
      const up = gain(1); up.channelCount = 2; up.channelCountMode = 'explicit'; up.channelInterpretation = 'speakers'; // 单声道文件先复制成左右两路
      const sp2 = ctx.createChannelSplitter(2), sum = gain(1); up.connect(sp2); fn(sp2, sum); return [up, sum];
    };
    G.eq.center = sideOf((s, sum) => { const l = gain(1), r = gain(-1); s.connect(l, 0); s.connect(r, 1); l.connect(sum); r.connect(sum); });
    G.eq.left = sideOf((s, sum) => s.connect(sum, 0));
    G.eq.right = sideOf((s, sum) => s.connect(sum, 1));
    return G;
  }
  /* 移调核心（延迟线双读头 + 交叉淡化）：每个读头的延迟以 (1-ratio)/样本 漂移，
   * 淡入新读头时在 ±10ms 内搜索与当前读头波形最相关的位置（相位对齐），避免拍频和音高偏差。
   * 同一份源码用于 AudioWorklet、ScriptProcessor 退回方案和离线测试 */
  const SHIFT_CORE = `
  class Shifter {
    constructor(sr) { this.sr = sr; this.N = 32768; this.r = [new Float32Array(this.N), new Float32Array(this.N)]; this.w = 0;
      this.W = Math.round(sr * 0.08); this.S = Math.round(sr * 0.01); this.L = Math.round(sr * 0.012); this.setRatio(1); }
    setRatio(q) {
      if (q === this.ratio) return;
      this.ratio = q; this.dir = q > 1 ? -1 : 1;
      this.d0 = this.dir < 0 ? this.W + this.S + 4 : this.S + 4; // 读头起始延迟（再加 ±S 的对齐量）
      this.taps = [{ d: this.d0, p: 0 }, { d: this.d0 + this.dir * this.W / 2, p: 0.5 }];
    }
    rd(c, d) { const N = this.N, pos = this.w - d, i0 = Math.floor(pos), fr = pos - i0, r = this.r[c]; const a = r[(i0 % N + N) % N], b = r[((i0 + 1) % N + N) % N]; return a + fr * (b - a); }
    align(dNom, dRef) {
      const N = this.N, r0 = this.r[0], r1 = this.r[1], L = this.L, S = this.S, w = this.w;
      const at = (d, m) => { const k = (((w - Math.round(d) - m) % N) + N) % N; return r0[k] + r1[k]; };
      let refE = 0; const ref = new Float32Array(L); for (let m = 0; m < L; m++) { ref[m] = at(dRef, m); refE += ref[m] * ref[m]; }
      if (refE < 1e-7) return dNom;
      let best = -2, bk = 0;
      for (let k = -S; k <= S; k += 2) { let c = 0, e = 0; for (let m = 0; m < L; m++) { const v = at(dNom + k, m); c += v * ref[m]; e += v * v; } const sc = c / Math.sqrt(e * refE + 1e-12); if (sc > best) { best = sc; bk = k; } }
      return dNom + bk;
    }
    process(inL, inR, outL, outR, n) {
      const N = this.N, W = this.W, dp = Math.abs(1 - this.ratio) / W, dd = 1 - this.ratio, T = this.taps;
      for (let i = 0; i < n; i++) {
        this.r[0][this.w] = inL[i]; this.r[1][this.w] = inR[i];
        let l = 0, rr = 0;
        for (let t = 0; t < 2; t++) {
          const tp = T[t], g = Math.sin(Math.PI * tp.p) ** 2;
          if (g > 1e-6) { l += g * this.rd(0, tp.d); rr += g * this.rd(1, tp.d); }
        }
        outL[i] = l; outR[i] = rr;
        this.w = (this.w + 1) % N;
        for (let t = 0; t < 2; t++) {
          const tp = T[t]; tp.d += dd; tp.p += dp;
          if (tp.p >= 1) { tp.p -= 1; tp.d = this.align(this.d0, T[1 - t].d); }
        }
      }
    }
  }`;
  const SHIFT_SRC = SHIFT_CORE + `
  class PRShift extends AudioWorkletProcessor {
    constructor() { super(); this.s = new Shifter(sampleRate); this.port.onmessage = (e) => this.s.setRatio(e.data); }
    process(inputs, outputs) {
      const inp = inputs[0], out = outputs[0]; if (!out || !out.length) return true;
      const n = out[0].length, z = this.z || (this.z = new Float32Array(n));
      const L = inp && inp.length ? inp[0] : z, R = inp && inp.length > 1 ? inp[1] : L;
      this.s.process(L, R, out[0], out[1] || new Float32Array(n), n);
      return true;
    }
  }
  registerProcessor('pr-shift', PRShift);`;
  async function makeShifter(ctx) {
    if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const url = URL.createObjectURL(new Blob([SHIFT_SRC], { type: 'application/javascript' }));
        await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
        const n = new AudioWorkletNode(ctx, 'pr-shift', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
        n.setRatio = (r) => n.port.postMessage(r);
        return n;
      } catch (e) { console.warn('AudioWorklet 不可用，改用 ScriptProcessor', e); }
    }
    const sh = new (new Function(SHIFT_CORE + '; return Shifter;')())(ctx.sampleRate);
    const sp = ctx.createScriptProcessor(2048, 2, 2);
    sp.setRatio = (r) => sh.setRatio(r);
    sp.onaudioprocess = (e) => { const ib = e.inputBuffer, ob = e.outputBuffer; sh.process(ib.getChannelData(0), ib.getChannelData(ib.numberOfChannels > 1 ? 1 : 0), ob.getChannelData(0), ob.getChannelData(1), ib.length); };
    return sp;
  }
  function routeAudio() {
    const g = graph(); if (!g) return;
    try { g.src.disconnect(); } catch (e) { /* */ }
    Object.values(g.eq).forEach(([, o]) => { try { o.disconnect(); } catch (e) { /* */ } });
    if (g.shift) { try { g.shift.disconnect(); } catch (e) { /* */ } g.shift.setRatio(Math.pow(2, (S.semi * 100 + S.cents) / 1200)); }
    const shifting = !!g.shift && (S.semi !== 0 || S.cents !== 0);
    const dest = shifting ? g.shift : g.out;
    if (shifting) g.shift.connect(g.out);
    const e = g.eq[use === 'solo' ? 'full' : S.eq]; // 跟唱用法隐藏了频段选择，不让看不见的过滤生效
    if (e) { g.src.connect(e[0]); e[1].connect(dest); } else g.src.connect(dest);
  }

  /* ---------- 扒带：A–B 区间音高分析（色度谱 + 和弦猜测 + 录音音准偏差）---------- */
  const PC = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  let decoded = null; // { id, buf }
  async function getBuffer() {
    if (decoded && decoded.id === cur.id) return decoded.buf;
    const buf = await SRBandAudio.getCtx().decodeAudioData(await cur.blob.arrayBuffer());
    decoded = { id: cur.id, buf };
    return buf;
  }
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  }
  const TYPES = [['', [0, 4, 7]], ['m', [0, 3, 7]], ['7', [0, 4, 7, 10]], ['maj7', [0, 4, 7, 11]], ['m7', [0, 3, 7, 10]], ['m7b5', [0, 3, 6, 10]], ['dim7', [0, 3, 6, 9]], ['sus4', [0, 5, 7]], ['6', [0, 4, 7, 9]], ['m6', [0, 3, 7, 9]]];
  /* 纯函数：对单声道样本的 [i0,i1) 区间计算色度（总/低频）与平均音分偏差 */
  function analyzeSamples(x, sr, i0, i1) {
    const N = 16384, hop = 8192, win = new Float32Array(N);
    for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    const chroma = new Float64Array(12), low = new Float64Array(12);
    let devSum = 0, devW = 0, frames = 0;
    const re = new Float64Array(N), im = new Float64Array(N), mag = new Float64Array(N / 2);
    for (let s = i0; s + N <= Math.max(i1, i0 + N) && s + N <= x.length; s += hop) {
      for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im); frames++;
      for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
      for (let k = 2; k < N / 2 - 1; k++) {
        const m = mag[k]; if (m <= mag[k - 1] || m < mag[k + 1]) continue;
        const al = mag[k - 1], ar = mag[k + 1], d = 0.5 * (al - ar) / (al - 2 * m + ar || 1e-9);
        const f = (k + d) * sr / N;
        if (f < 38 || f > 2100) continue;
        const midi = 69 + 12 * Math.log2(f / 440), r = Math.round(midi), pc = ((r % 12) + 12) % 12, wgt = Math.sqrt(m);
        chroma[pc] += wgt;
        if (f < 260) low[pc] += wgt;
        if (f > 90) { devSum += (midi - r) * 100 * m; devW += m; }
      }
    }
    const norm = (a) => { const mx = Math.max(...a) || 1; return Array.from(a, (v) => v / mx); };
    return { chroma: norm(chroma), low: norm(low), cents: devW ? devSum / devW : 0, frames };
  }
  function guessChords(ch, low) {
    const nrm = Math.hypot(...ch) || 1, bassPc = low.indexOf(Math.max(...low)), out = [];
    for (let r = 0; r < 12; r++) for (const [nm, iv] of TYPES) {
      let dot = 0; iv.forEach((i) => { dot += ch[(r + i) % 12]; });
      let sc = dot / (nrm * Math.sqrt(iv.length));
      if (r === bassPc) sc += 0.06;
      if (iv.length === 4) sc -= 0.015; // 同等匹配时优先三和弦
      out.push({ r, nm, sc });
    }
    out.sort((a, b) => b.sc - a.sc);
    return out.slice(0, 4);
  }
  async function analyzeAB() {
    if (!cur) return;
    const box = $('txAna');
    box.innerHTML = '<span class="solbl">正在解码与分析…</span>';
    try {
      const buf = await getBuffer(), sr = buf.sampleRate;
      const a = S.a, b = Math.min(S.b, S.a + 60);
      const i0 = Math.floor(a * sr), i1 = Math.floor(b * sr), n = Math.max(i1 - i0, 16384);
      const x = new Float32Array(Math.min(n, buf.length - i0));
      for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < x.length; i++) x[i] += d[i0 + i] / buf.numberOfChannels; }
      const res = analyzeSamples(x, sr, 0, x.length);
      renderAna(res, b - a);
    } catch (e) { box.innerHTML = '<span class="solbl">无法分析：' + esc(e.message) + '</span>'; }
  }
  let lastAna = null;
  function renderAna(res, len) {
    lastAna = res;
    const sh2 = S.semi; // 结果按当前移调后的音名显示
    const rot = (arr) => arr.map((_, i) => arr[((i - sh2) % 12 + 12) % 12]);
    const ch = rot(res.chroma), low = rot(res.low);
    const cands = guessChords(ch, low), bassPc = low.indexOf(Math.max(...low));
    const top = ch.map((v, i) => [v, i]).sort((p, q) => q[0] - p[0]).filter(([v]) => v > 0.45).map(([, i]) => PC[i]);
    const box = $('txAna');
    // 柱状图：一个系列，不需要图例；只给最强音直接标值
    const W = 12 * 34, H = 120, bw = 24, base = H - 18, mx = Math.max(...ch);
    let svg = `<svg class="txChroma" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="A–B 区间各音级能量">`;
    [0.5, 1].forEach((g) => { const y = base - g * (base - 14); svg += `<line x1="0" x2="${W}" y1="${y}" y2="${y}" class="grid"/>`; });
    ch.forEach((v, i) => {
      const x = i * 34 + 5, hh = Math.max(1, v * (base - 14)), y = base - hh, r = Math.min(4, hh / 2);
      svg += `<g class="bar" data-pc="${i}" tabindex="0"><rect class="hit" x="${i * 34}" y="0" width="34" height="${H}"/>` +
        `<path d="M${x},${base} V${y + r} Q${x},${y} ${x + r},${y} H${x + bw - r} Q${x + bw},${y} ${x + bw},${y + r} V${base} Z" class="${i === bassPc ? 'mk low' : 'mk'}"/>` +
        `<text x="${x + bw / 2}" y="${H - 4}" class="lbl">${PC[i]}</text>` +
        (v === mx ? `<text x="${x + bw / 2}" y="${y - 3}" class="val">100%</text>` : '') +
        `<title>${PC[i]}：${Math.round(v * 100)}%${i === bassPc ? '（低频最强）' : ''} · 点击试听</title></g>`;
    });
    svg += `<line x1="0" x2="${W}" y1="${base}" y2="${base}" class="axis"/></svg>`;
    const dev = Math.round(res.cents);
    box.innerHTML = `<div class="txAnaGrid"><div>${svg}<div class="solbl">柱高 = 区间内该音级的相对能量（${len.toFixed(1)}s，${res.frames} 帧）；<span class="txLowKey"></span> = 低频（&lt;260Hz）最强音。点柱子试听。</div></div>` +
      `<div class="txAnaTxt"><div><span class="solbl">主要音</span> <b>${top.join(' ') || '-'}</b></div>` +
      `<div><span class="solbl">低音</span> <b>${PC[bassPc]}</b></div>` +
      `<div><span class="solbl">和弦猜测（点击标注到 A 点）</span></div><div class="txCands">${cands.map((c, i) => `<button class="btn${i ? '' : ' primary'}" data-ch="1">${PC[c.r] + c.nm}${bassPc !== c.r && TYPES.find((t) => t[0] === c.nm)[1].some((iv) => (c.r + iv) % 12 === bassPc) ? '/' + PC[bassPc] : ''}</button>`).join('')}</div>` +
      `<div><span class="solbl">录音音准偏差</span> <b>${dev > 0 ? '+' : ''}${dev} 音分</b> ${Math.abs(dev) >= 8 ? `<button class="btn" id="txFixTune">校正为 A=440</button>` : '<span class="solbl">（基本标准）</span>'}</div>` +
      `<div class="solbl" style="margin-top:4px">${sh2 ? '音名已按当前移调 ' + (sh2 > 0 ? '+' : '') + sh2 + ' 半音换算。' : ''}自动分析只作参考：泛音、混响和多件乐器会干扰结果，最后要用耳朵确认。</div></div></div>`;
    box.querySelectorAll('.bar').forEach((g) => { const f = () => refTone(+g.dataset.pc); g.onclick = f; g.onkeydown = (e) => { if (e.key === 'Enter') f(); }; });
    box.querySelectorAll('[data-ch]').forEach((bt) => { bt.onclick = () => addNote(bt.textContent, S.a); });
    const fx = $('txFixTune'); if (fx) fx.onclick = () => { S.cents = Math.max(-50, Math.min(50, -dev)); save(); routeAudio(); ui(); status('音分微调 = ' + S.cents + '（之后的分析仍按原录音计算）'); };
  }
  function refTone(pc) {
    const oct = +$('txRefOct').value, kind = $('txRefInst').value;
    SRAudio.previewNote(12 * (oct + 1) + pc, kind);
  }

  /* ---------- 扒带：时间点标注（和弦 / 文字）---------- */
  let pendingT = null;
  function addNote(text, t) {
    text = String(text || '').trim(); if (!text) return;
    t = +(t != null ? t : au.currentTime).toFixed(3);
    const ex = S.notes.find((n) => Math.abs(n.t - t) < 0.05);
    if (ex) ex.text = text; else S.notes.push({ t, text });
    S.notes.sort((p, q) => p.t - q.t); save(); ui();
    status('标注 ' + text + ' @ ' + fmt(t));
  }
  const noteAt = (t) => { let r = null; for (const n of S.notes) { if (n.t <= t + 0.02) r = n; else break; } return r; };
  function exportNotes() {
    if (!S.notes.length) { status('还没有标注'); return; }
    const txt = '# ' + cur.name + '\r\n' + S.notes.map((n) => fmt(n.t) + '\t' + n.text).join('\r\n') + '\r\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + txt], { type: 'text/plain' }));
    a.download = cur.name.replace(/\.[^.]+$/, '') + '_标注.txt';
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  function renderNotes() {
    const box = $('txNotes'); box.innerHTML = '';
    if (!S.notes.length) { box.innerHTML = '<span class="hint" style="margin:0">播放时听到换和弦，按 <kbd>K</kbd>（记下当前时间）再输入和弦名回车；也可以在「音高分析」里点和弦猜测。</span>'; return; }
    const now = noteAt(au.currentTime);
    S.notes.forEach((n) => {
      const sp = document.createElement('span'); sp.className = 'txnote' + (n === now ? ' cur' : '');
      sp.innerHTML = `<button class="btn" title="跳到这里">${esc(n.text)} <small>${fmt(n.t).slice(0, -1)}</small></button><button class="btn icon" title="删除">✕</button>`;
      const [go, del] = sp.querySelectorAll('button');
      go.onclick = () => { cancelWait(); au.currentTime = n.t; ensureVisible(n.t, n.t + 0.5); draw(); };
      del.onclick = () => { S.notes.splice(S.notes.indexOf(n), 1); save(); ui(); };
      box.appendChild(sp);
    });
  }

  /* ---------- 波形绘制 ---------- */
  let C = {};
  function readColors() {
    const cs = getComputedStyle($('trans'));
    ['--txCanvas', '--txWave', '--txWaveSel', '--txSel', '--txLead', '--txAcc', '--txMk', '--txGrid', '--txGrid2', '--txGridTxt', '--txHead', '--txView', '--txNote', '--txNoteBg', '--txNoteTxt'].forEach((k) => { C[k.slice(4)] = cs.getPropertyValue(k).trim(); });
  }
  function fit(c) {
    const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const w = Math.round(r.width * dpr), hh = Math.round(r.height * dpr);
    if (w && hh && (c.width !== w || c.height !== hh)) { c.width = w; c.height = hh; }
    return dpr;
  }
  function peakMax(t0, t1) {
    if (!peaks) return 0;
    let i0 = Math.floor(t0 * peaks.rate), i1 = Math.max(i0 + 1, Math.ceil(t1 * peaks.rate));
    i0 = clamp(i0, 0, peaks.data.length); i1 = clamp(i1, 0, peaks.data.length);
    let m = 0; for (let i = i0; i < i1; i++) if (peaks.data[i] > m) m = peaks.data[i];
    return m / 255;
  }
  function drawWave(c, t0, t1, opts) {
    const dpr = fit(c), g = c.getContext('2d'), W = c.width, H = c.height;
    if (!W || !H) return;
    const x = (t) => (t - t0) / (t1 - t0) * W;
    g.fillStyle = C.Canvas; g.fillRect(0, 0, W, H);
    g.fillStyle = C.Sel; g.fillRect(x(S.a), 0, x(S.b) - x(S.a), H);
    if (S.lead > 0) { g.fillStyle = C.Lead; g.fillRect(x(loopStart()), 0, x(S.a) - x(loopStart()), H); }
    if (opts.grid) {
      const span = t1 - t0, step = span > 40 ? 5 : span > 12 ? 1 : 0.5;
      g.font = (10 * dpr) + 'px Consolas'; g.textBaseline = 'top';
      for (let t = Math.ceil(t0 / step) * step; t < t1; t += step) {
        const xx = Math.round(x(t)) + 0.5, whole = Math.abs(t - Math.round(t)) < 1e-6;
        g.strokeStyle = whole ? C.Grid : C.Grid2; g.lineWidth = 1; g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, H); g.stroke();
        if (whole) { g.fillStyle = C.GridTxt; g.fillText(fmt(t).replace(/\.00$/, ''), xx + 3, 3); }
      }
    }
    const mid = H / 2, per = (t1 - t0) / W;
    for (let px = 0; px < W; px++) {
      const ta = t0 + px * per, v = peakMax(ta, ta + per);
      g.fillStyle = ta >= S.a && ta < S.b ? C.WaveSel : C.Wave;
      const hh = Math.max(1, v * (H * 0.46));
      g.fillRect(px, mid - hh, 1, hh * 2);
    }
    g.strokeStyle = C.Mk; g.lineWidth = Math.max(1, dpr);
    S.markers.forEach((m, i) => {
      if (m < t0 || m > t1) return;
      const xx = Math.round(x(m)) + 0.5;
      g.beginPath(); g.moveTo(xx, 0); g.lineTo(xx, H); g.stroke();
      if (opts.grid) { g.fillStyle = C.Mk; g.font = (11 * dpr) + 'px Consolas'; g.fillText(String(i + 1), xx + 3, H - 14 * dpr); }
    });
    if (opts.grid && S.notes.length) {
      g.font = 'bold ' + (13 * dpr) + 'px Consolas'; g.textBaseline = 'top';
      S.notes.forEach((n) => {
        if (n.t < t0 - 5 || n.t > t1) return;
        const xx = Math.round(x(n.t)) + 0.5, tw = g.measureText(n.text).width + 8 * dpr, y = 30 * dpr;
        g.strokeStyle = C.Note; g.setLineDash([3 * dpr, 3 * dpr]); g.beginPath(); g.moveTo(xx, y); g.lineTo(xx, H); g.stroke(); g.setLineDash([]);
        g.fillStyle = C.NoteBg; g.fillRect(xx, y, tw, 18 * dpr);
        g.fillStyle = C.NoteTxt; g.fillText(n.text, xx + 4 * dpr, y + 3 * dpr);
      });
    } else if (S.notes.length) {
      g.fillStyle = C.Note;
      S.notes.forEach((n) => { if (n.t >= t0 && n.t <= t1) g.fillRect(Math.round(x(n.t)), 0, Math.max(1, dpr), H * 0.3); });
    }
    g.fillStyle = C.Acc;
    [S.a, S.b].forEach((t) => { g.fillRect(x(t) - dpr, 0, 2 * dpr, H); });
    if (opts.grid) { g.font = 'bold ' + (12 * dpr) + 'px Consolas'; g.fillText('A', x(S.a) + 4, 16 * dpr); g.fillText('B', x(S.b) - 12 * dpr, 16 * dpr); }
    if (opts.view) {
      g.strokeStyle = C.View; g.lineWidth = dpr;
      g.strokeRect(x(S.viewStart), 1, x(S.viewStart + S.viewLen) - x(S.viewStart), H - 2);
    }
    g.fillStyle = C.Head; g.fillRect(x(au.currentTime) - dpr / 2, 0, dpr, H);
  }
  function draw() {
    if (!active || !cur) return;
    const D = dur(); if (!D) return;
    S.viewLen = clamp(S.viewLen, Math.min(2, D), D); S.viewStart = clamp(S.viewStart, 0, Math.max(0, D - S.viewLen));
    drawWave(ov, 0, D, { view: true });
    drawWave(zm, S.viewStart, S.viewStart + S.viewLen, { grid: true });
  }

  /* ---------- 界面同步 ---------- */
  function segments() {
    const m = [...S.markers].sort((p, q) => p - q), out = [];
    for (let i = 0; i < m.length - 1; i++) out.push([m[i], m[i + 1]]);
    return out;
  }
  const curSegIndex = () => segments().findIndex(([a]) => Math.abs(a - S.a) < 0.01);
  function ui() {
    if (!cur) return;
    $('txA').textContent = fmt(S.a); $('txB').textContent = fmt(S.b);
    $('txLen').textContent = (S.b - S.a).toFixed(2) + 's';
    $('txCnt').textContent = loopCount;
    $('txLoop').classList.toggle('on', S.loop);
    $('txFull').classList.toggle('on', full); $('txFull').textContent = full ? '⏹ 退出全曲' : '🎵 全曲播放';
    $('txEcho').classList.toggle('on', !!S.echo);
    $('txGap').disabled = !!S.echo;
    $('txRate').value = S.rate; $('txRateV').textContent = Math.round(S.rate * 100) + '%';
    $('txLead').value = S.lead; $('txGap').value = S.gap; $('txVol').value = S.vol;
    au.playbackRate = S.rate; au.volume = S.vol;
    au.preservesPitch = au.mozPreservesPitch = au.webkitPreservesPitch = true;
    $('txSemi').value = S.semi; $('txSemiV').textContent = (S.semi > 0 ? '+' : '') + S.semi;
    $('txCents').value = S.cents; $('txEq').value = S.eq;
    renderNotes();
    const segs = segments(), box = $('txSegs'), ci = curSegIndex();
    box.innerHTML = '';
    if (!segs.length) box.innerHTML = '<span class="hint" style="margin:0">还没有分段。先播放一遍，每个乐句 / 段落开头按一下 M（最后一句结束处也按一下）。</span>';
    segs.forEach(([a, b], i) => {
      const bt = document.createElement('button');
      bt.className = 'btn' + (i === ci ? ' cur' : '');
      bt.textContent = (i + 1) + ' · ' + fmt(a).slice(0, -1) + ' (' + (b - a).toFixed(1) + 's)';
      bt.onclick = () => gotoSeg(i, 0);
      box.appendChild(bt);
    });
    draw();
  }
  function gotoSeg(i, join) {
    const segs = segments(); if (!segs.length) return;
    i = clamp(i, 0, segs.length - 1); join = clamp(join, 0, segs.length - 1 - i);
    S.joinNext = join;
    setAB(segs[i][0], segs[i + join][1]);
    restart(true);
    status('片段 ' + (i + 1) + (join ? '–' + (i + 1 + join) : ''));
  }

  /* ---------- 播放 / 循环 ---------- */
  function cancelWait() { if (waiting) { clearTimeout(waiting); waiting = null; } }
  function restart(keepPlaying) {
    cancelWait();
    const wasPlaying = keepPlaying ?? !au.paused;
    au.currentTime = full ? 0 : loopStart();
    if (wasPlaying) au.play().catch(() => {});
    uiPlay();
  }
  /* 全曲播放：从 0:00 正常播放到结尾；再按一次回到 A/B 循环 */
  function playFull(on) {
    if (!cur) return;
    cancelWait();
    full = on ?? !full;
    if (full) { routeAudio(); au.currentTime = 0; S.viewStart = 0; au.play().catch(() => {}); status('全曲播放：从头放到尾（A/B 循环暂停，区间保留）'); }
    else { au.currentTime = loopStart(); status('回到 A/B 循环'); }
    ui(); uiPlay();
  }
  function togglePlay() {
    if (!cur) return;
    if (waiting) { cancelWait(); au.pause(); uiPlay(); return; }
    if (au.paused) {
      routeAudio();
      if (full) { if (au.currentTime >= dur() - 0.05) au.currentTime = 0; }
      else if (S.loop && (au.currentTime >= S.b || au.currentTime < loopStart() - 0.01)) au.currentTime = loopStart();
      au.play().catch(() => {});
    } else au.pause();
  }
  function uiPlay() { $('txPlay').textContent = (!au.paused || waiting) ? '⏸ 暂停' : '▶ 播放'; }
  function onLoopEnd() {
    loopCount++; $('txCnt').textContent = loopCount;
    const g = S.echo ? (S.b - loopStart()) / S.rate : S.gap;
    au.currentTime = loopStart();
    if (g > 0.01) {
      au.pause();
      status(S.echo ? '🎤 轮到你了…' : '间隔 ' + g.toFixed(1) + 's');
      waiting = setTimeout(() => { waiting = null; au.currentTime = loopStart(); au.play().catch(() => {}); }, g * 1000);
      uiPlay();
    }
  }
  function tick() {
    raf = 0;
    if (!active) return;
    if (cur) {
      if (!au.paused && S.loop && !full && au.currentTime >= S.b) onLoopEnd();
      $('txNow').textContent = fmt(au.currentTime);
      const nn = noteAt(au.currentTime), nt = nn ? nn.text : '';
      if (nt !== tick.lastNote || nn !== tick.lastN) { tick.lastNote = nt; tick.lastN = nn; $('txCurNote').textContent = nt || '—'; renderNotes(); }
      if (!au.paused && !dragging) {
        const t = au.currentTime;
        if (t > S.viewStart + S.viewLen || t < S.viewStart) S.viewStart = clamp(t - S.viewLen * 0.1, 0, Math.max(0, dur() - S.viewLen));
      }
      draw();
    }
    raf = requestAnimationFrame(tick);
  }
  // 窗口在后台时 requestAnimationFrame 停止，用定时器兜底循环
  setInterval(() => { if (active && cur && document.hidden && !au.paused && S.loop && !full && au.currentTime >= S.b) onLoopEnd(); }, 20);
  au.addEventListener('play', () => uiPlay()); au.addEventListener('pause', () => uiPlay());
  au.addEventListener('loadedmetadata', () => ui());
  au.addEventListener('ended', () => {
    if (full) { full = false; au.currentTime = loopStart(); if (active) { ui(); uiPlay(); status('全曲播放完毕'); } return; }
    if (S.loop) { onLoopEnd(); if (!waiting) au.play().catch(() => {}); }
  });

  function nudge(which, d) {
    if (which === 'a') S.a = clamp(S.a + d, 0, S.b - 0.05); else S.b = clamp(S.b + d, S.a + 0.05, dur());
    loopCount = 0; save(); ui();
  }
  function addMarker() {
    const t = +au.currentTime.toFixed(3);
    if (S.markers.some((m) => Math.abs(m - t) < 0.15)) return;
    S.markers.push(t); S.markers.sort((p, q) => p - q); save(); ui();
    status('标记 #' + (S.markers.indexOf(t) + 1) + ' @ ' + fmt(t));
  }
  function joinNext() {
    const segs = segments(); if (!segs.length) return;
    const i = segs.findIndex(([a]) => Math.abs(a - S.a) < 0.01);
    if (i < 0) { status('当前区间不是某个分段，先点选一个分段'); return; }
    gotoSeg(i, (S.joinNext || 0) + 1);
  }
  const setRate = (r) => { S.rate = clamp(+(+r).toFixed(2), 0.4, 1.2); save(); ui(); };

  /* ---------- 曲目库 ---------- */
  async function computePeaks(blob) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try {
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const ch = buf.getChannelData(0), rate = 100, per = Math.max(1, Math.floor(buf.sampleRate / rate)), n = Math.floor(ch.length / per);
      const raw = new Float32Array(n); let mx = 0;
      for (let i = 0; i < n; i++) { let m = 0; for (let j = i * per, e = j + per; j < e; j++) { const v = Math.abs(ch[j]); if (v > m) m = v; } raw[i] = m; if (m > mx) mx = m; }
      const data = new Uint8Array(n);
      for (let i = 0; i < n; i++) data[i] = Math.round(raw[i] / (mx || 1) * 255);
      return { rate, duration: buf.duration, data };
    } finally { ctx.close(); }
  }
  async function importFiles(files) {
    let last = null;
    for (const f of files) {
      sh().toast('正在分析波形：' + f.name + '…');
      let pk = null;
      try { pk = await computePeaks(f); } catch (e) { console.warn(e); }
      const rec = { id: f.name + ':' + f.size, name: f.name, size: f.size, type: f.type, added: Date.now(), blob: f, peaks: pk };
      try { await dbPut(rec); last = rec; } catch (e) { sh().toast('保存失败：' + e.message); }
    }
    if (last) { sh().toast('已导入 ' + files.length + ' 个文件'); openRec(last); }
  }
  async function renderLib() {
    const list = (await dbAll()).sort((p, q) => (q.opened || q.added) - (p.opened || p.added));
    const box = $('txLibList');
    if (!list.length) {
      box.innerHTML = '<div class="hint">还没有导入音频。点击右上角「＋ 导入音频」，或把音频 / 视频文件拖到这里。导入一次后会保存在本机，下次直接点开。</div>';
      return;
    }
    box.innerHTML = '';
    list.forEach((r) => {
      const row = document.createElement('div'); row.className = 'pitem' + (cur && cur.id === r.id ? ' cur' : ''); row.tabIndex = 0;
      let st = null; try { st = JSON.parse(localStorage.getItem('srtrans:' + r.id)); } catch (e) { /* */ }
      const d = r.peaks ? fmt(r.peaks.duration).slice(0, -3) : '?';
      row.innerHTML = `<div class="nm">🎵 ${esc(r.name)}<div class="ds">${d} · ${(r.size / 1048576).toFixed(1)} MB${st && st.markers && st.markers.length ? ' · ' + st.markers.length + ' 个标记' : ''}</div></div><button class="btn icon" title="从曲目中删除">✕</button>`;
      row.onclick = () => openRec(r);
      row.onkeydown = (e) => { if (e.key === 'Enter') openRec(r); };
      row.querySelector('button').onclick = async (e) => {
        e.stopPropagation();
        if (!confirm('从曲目中删除「' + r.name + '」？（A/B 与标记仍保留，重新导入同一文件可恢复）')) return;
        if (cur && cur.id === r.id) closeCur();
        await dbDel(r.id); renderLib();
      };
      box.appendChild(row);
    });
  }
  function showLib(on) {
    document.body.classList.toggle('txLibMode', on);
    if (on) renderLib(); else requestAnimationFrame(() => ui());
  }
  function closeCur() {
    au.pause(); cancelWait(); au.removeAttribute('src'); au.load();
    if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
    cur = null; peaks = null; SRStats.stop();
    $('txFname').textContent = '';
    try { localStorage.removeItem(LAST); } catch (e) { /* */ }
  }
  async function openRec(r) {
    if (cur) closeCur();
    cur = r; peaks = r.peaks || null;
    if (!peaks && r.blob) { try { peaks = await computePeaks(r.blob); r.peaks = peaks; } catch (e) { /* 无法解码时仍可播放，只是没有波形 */ } }
    r.opened = Date.now(); dbPut(r).catch(() => {});
    try { localStorage.setItem(LAST, r.id); } catch (e) { /* */ }
    fileKey = r.id; S = fresh(); lastAna = null; $('txAna').innerHTML = '<span class="solbl">框选 A–B 后点「分析 A–B」：显示区间内各音的能量、和弦猜测和录音音准偏差。</span>';
    if (/autumn leaves\.m4a$/i.test(r.name)) Object.assign(S, { a: 260, b: 268, viewStart: 255 }); // 小号 solo 约从 4:20 开始
    load(); loopCount = 0; if (!Array.isArray(S.notes)) S.notes = []; if (!Array.isArray(S.markers)) S.markers = [];
    if (G) routeAudio();
    $('txFname').textContent = r.name;
    objUrl = URL.createObjectURL(r.blob);
    au.src = objUrl;
    au.currentTime = loopStart();
    SRStats.start(r.name, use);
    showLib(false);
  }

  /* ---------- 进入 / 离开 ---------- */
  /* ---------- 跟唱 / 扒带 用法切换：只影响显示哪些面板和统计分类，曲目与 A/B、分段共用 ---------- */
  function setUse(u, quiet) {
    use = u === 'solo' ? 'solo' : 'trans';
    try { localStorage.setItem(USE, use); } catch (e) { /* */ }
    document.body.classList.toggle('txUseSolo', use === 'solo');
    $('txUseSolo').classList.toggle('on', use === 'solo');
    $('txUseTrans').classList.toggle('on', use === 'trans');
    if (active && cur) { SRStats.stop(); SRStats.start(cur.name, use); }
    if (G) routeAudio();
    if (!quiet) { status(use === 'solo' ? '跟唱用法：精简界面' : '扒带用法：显示频段过滤、标注、音高分析'); requestAnimationFrame(() => draw()); }
  }

  /* ---------- 迁移：旧「跟唱循环」曲库 srsolo → srtrans（只复制，不删除旧库） ---------- */
  let migrated = null;
  function migrateSolo() {
    if (migrated) return migrated;
    migrated = (async () => {
      if (localStorage.getItem('srtrans.soloMerged') === '1') return 0;
      let n = 0;
      try {
        const old = await new Promise((res, rej) => { const q = indexedDB.open('srsolo', 1); q.onupgradeneeded = () => q.result.createObjectStore('files', { keyPath: 'id' }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
        const list = await new Promise((res) => { const q = old.transaction('files').objectStore('files').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
        old.close();
        for (const r of list) {
          if (!(await dbGet(r.id))) { await dbPut(r); n++; }
          let so = null, tx = null;
          try { so = JSON.parse(localStorage.getItem('srsolo:' + r.id)); } catch (e) { /* */ }
          try { tx = JSON.parse(localStorage.getItem('srtrans:' + r.id)); } catch (e) { /* */ }
          if (!so) continue;
          if (!tx) tx = so;
          else { // 两边都有：保留扒带的设置，并入跟唱的分段标记与跟唱模式开关
            const mk = [...(tx.markers || [])];
            (so.markers || []).forEach((m) => { if (!mk.some((v) => Math.abs(v - m) < 0.15)) mk.push(m); });
            tx.markers = mk.sort((p, q) => p - q);
            if (so.echo) tx.echo = true;
          }
          localStorage.setItem('srtrans:' + r.id, JSON.stringify(tx));
        }
        const soLast = localStorage.getItem('srgen.solo.last');
        if (soLast && !localStorage.getItem(LAST)) localStorage.setItem(LAST, soLast);
        localStorage.setItem('srtrans.soloMerged', '1');
      } catch (e) { console.warn('跟唱曲库迁移失败', e); migrated = null; }
      return n;
    })();
    return migrated;
  }

  async function open() {
    sh().showView('trans');
    active = true; readColors(); setUse(use, true);
    if (!raf) raf = requestAnimationFrame(tick);
    await migrateSolo();
    if (cur) { SRStats.start(cur.name, use); showLib(false); return; }
    const last = localStorage.getItem(LAST);
    const r = last ? await dbGet(last) : null;
    if (r) openRec(r); else showLib(true);
  }
  function leave() {
    active = false; dragging = null;
    au.pause(); cancelWait(); uiPlay();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    SRStats.stop();
  }

  /* ---------- 初始化 ---------- */
  function init() {
    ov = $('txOv'); zm = $('txZm');
    $('txHome').onclick = () => sh().showView('main');
    $('txLibBtn').onclick = () => showLib(true);
    $('txLibBack').onclick = () => { if (cur) showLib(false); };
    $('txOpen').onclick = () => $('txFile').click();
    $('txFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importFiles(fs); };
    $('trans').addEventListener('dragover', (e) => e.preventDefault());
    $('trans').addEventListener('drop', (e) => { e.preventDefault(); const fs = [...e.dataTransfer.files].filter((f) => /^(audio|video)\//.test(f.type) || /\.(m4a|mp3|wav|flac|ogg|aac|mp4|webm)$/i.test(f.name)); if (fs.length) importFiles(fs); });
    $('btnTheme6').onclick = () => { $('btnTheme').click(); readColors(); draw(); };
    $('btnFull6').onclick = () => $('btnFull').click();

    // 缩放视窗 / 播放控制
    document.querySelectorAll('#trans [data-zoom]').forEach((b) => { b.onclick = () => { const c = (S.a + S.b) / 2; S.viewLen = +b.dataset.zoom; S.viewStart = clamp(c - S.viewLen / 2, 0, Math.max(0, dur() - S.viewLen)); save(); draw(); }; });
    document.querySelectorAll('#trans [data-nudge]').forEach((b) => { b.onclick = () => { const [w, d] = b.dataset.nudge.split(','); nudge(w, +d); }; });
    document.querySelectorAll('#trans [data-rate]').forEach((b) => { b.onclick = () => setRate(b.dataset.rate); });
    $('txPlay').onclick = togglePlay;
    $('txToA').onclick = () => restart();
    $('txFull').onclick = () => playFull();
    $('txLoop').onclick = () => { S.loop = !S.loop; save(); ui(); };
    $('txRate').oninput = (e) => setRate(e.target.value);
    $('txLead').onchange = (e) => { S.lead = clamp(+e.target.value || 0, 0, 10); save(); ui(); };
    $('txGap').onchange = (e) => { S.gap = clamp(+e.target.value || 0, 0, 30); save(); ui(); };
    $('txVol').oninput = (e) => { S.vol = +e.target.value; save(); ui(); };
    $('txDelMk').onclick = () => { S.markers.pop(); save(); ui(); };
    $('txClrMk').onclick = () => { if (S.markers.length && confirm('清空全部 ' + S.markers.length + ' 个标记？')) { S.markers = []; save(); ui(); } };
    $('txJoin').onclick = joinNext;
    $('txEcho').onclick = () => { S.echo = !S.echo; save(); ui(); status(S.echo ? '跟唱模式：播放一遍后静音同样时长，留给你唱 / 弹' : '跟唱模式关闭'); };
    $('txUseSolo').onclick = () => setUse('solo');
    $('txUseTrans').onclick = () => setUse('trans');
    setUse(use, true);

    // 扒带辅助
    $('txEq').innerHTML = EQS.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    $('txEq').onchange = (e) => { S.eq = e.target.value; save(); routeAudio(); ui(); };
    const setSemi = (v) => { S.semi = clamp(Math.round(+v || 0), -12, 12); save(); routeAudio(); ui(); if (lastAna) renderAna(lastAna, S.b - S.a); };
    $('txSemi').oninput = (e) => setSemi(e.target.value);
    document.querySelectorAll('#trans [data-semi]').forEach((b) => { b.onclick = () => setSemi(b.dataset.semi === '0' ? 0 : S.semi + +b.dataset.semi); });
    $('txCents').onchange = (e) => { S.cents = clamp(Math.round(+e.target.value || 0), -50, 50); save(); routeAudio(); ui(); };
    $('txAnaBtn').onclick = analyzeAB;
    $('txRefInst').innerHTML = [['gtrNylon', '古典吉他'], ['gtrClean', '电吉他'], ['gtrJazz', '爵士电吉他'], ['ebass', '电贝斯'], ['piano', '钢琴']].map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    $('txRefInst').value = localStorage.getItem('srgen.trans.ref') || 'gtrNylon';
    $('txRefInst').onchange = (e) => localStorage.setItem('srgen.trans.ref', e.target.value);
    document.querySelectorAll('#trans [data-ref]').forEach((b) => { b.onclick = () => refTone(+b.dataset.ref); });
    const noteIn = $('txNoteIn');
    $('txNoteAt').onclick = () => { pendingT = au.currentTime; noteIn.placeholder = '@ ' + fmt(pendingT) + '：和弦或文字，回车'; noteIn.focus(); };
    noteIn.onkeydown = (e) => {
      if (e.key === 'Enter') { addNote(noteIn.value, pendingT); noteIn.value = ''; pendingT = null; noteIn.placeholder = '和弦或文字，回车（记在当前时间）'; noteIn.blur(); e.preventDefault(); }
      else if (e.key === 'Escape') { noteIn.value = ''; pendingT = null; noteIn.blur(); e.preventDefault(); }
      e.stopPropagation();
    };
    $('txNoteExp').onclick = exportNotes;
    $('txNoteClr').onclick = () => { if (S.notes.length && confirm('清空全部 ' + S.notes.length + ' 个标注？')) { S.notes = []; save(); ui(); } };

    // 鼠标：拖动新建区间 / 拖边缘微调 / 单击跳转 / 滚轮平移
    const tAt = (c, e, t0, t1) => { const r = c.getBoundingClientRect(); return t0 + (e.clientX - r.left) / r.width * (t1 - t0); };
    zm.addEventListener('pointerdown', (e) => {
      if (!cur) return;
      const t = tAt(zm, e, S.viewStart, S.viewStart + S.viewLen), pxPerSec = zm.getBoundingClientRect().width / S.viewLen;
      const near = (v) => Math.abs(t - v) * pxPerSec < 9;
      if (near(S.a)) dragging = { mode: 'a' };
      else if (near(S.b)) dragging = { mode: 'b' };
      else dragging = { mode: 'new', t0: t, moved: false };
      e.preventDefault();
    });
    window.addEventListener('pointermove', (e) => {
      if (!active || !cur) return;
      const t = tAt(zm, e, S.viewStart, S.viewStart + S.viewLen);
      if (!dragging) {
        const pxPerSec = zm.getBoundingClientRect().width / S.viewLen;
        zm.style.cursor = (Math.abs(t - S.a) * pxPerSec < 9 || Math.abs(t - S.b) * pxPerSec < 9) ? 'ew-resize' : 'crosshair';
        return;
      }
      const tc = clamp(t, 0, dur());
      if (dragging.mode === 'a') S.a = Math.min(tc, S.b - 0.05);
      else if (dragging.mode === 'b') S.b = Math.max(tc, S.a + 0.05);
      else {
        if (Math.abs(tc - dragging.t0) * zm.getBoundingClientRect().width / S.viewLen > 4) dragging.moved = true;
        if (dragging.moved) { S.a = Math.min(dragging.t0, tc); S.b = Math.max(dragging.t0, tc); }
      }
      ui();
    });
    window.addEventListener('pointerup', () => {
      if (!dragging) return;
      const d = dragging; dragging = null;
      if (d.mode === 'new' && !d.moved) { cancelWait(); au.currentTime = clamp(d.t0, 0, dur()); uiPlay(); }
      else { full = false; loopCount = 0; save(); restart(); }
      ui();
    });
    zm.addEventListener('wheel', (e) => {
      if (!cur) return;
      e.preventDefault();
      if (e.ctrlKey) {
        const t = tAt(zm, e, S.viewStart, S.viewStart + S.viewLen), f = e.deltaY > 0 ? 1.25 : 0.8;
        const nl = clamp(S.viewLen * f, 2, dur());
        S.viewStart = t - (t - S.viewStart) * nl / S.viewLen; S.viewLen = nl;
      } else S.viewStart += (e.deltaY + e.deltaX) / 400 * S.viewLen * 0.25;
      S.viewStart = clamp(S.viewStart, 0, Math.max(0, dur() - S.viewLen)); save(); draw();
    }, { passive: false });
    ov.addEventListener('pointerdown', (e) => {
      if (!cur) return;
      const t = tAt(ov, e, 0, dur());
      S.viewStart = clamp(t - S.viewLen / 2, 0, Math.max(0, dur() - S.viewLen));
      if (au.paused && !waiting) au.currentTime = clamp(t, 0, dur());
      save(); draw();
    });

    // 快捷键
    document.addEventListener('keydown', (e) => {
      if (!active || document.body.classList.contains('showSettings')) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'select' || tag === 'textarea' || (tag === 'input' && e.target.type !== 'range')) return;
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === 'Escape') { if (!document.fullscreenElement) $('txHome').click(); return; }
      if (!cur || document.body.classList.contains('txLibMode')) return;
      const step = e.shiftKey ? 0.02 : 0.1;
      switch (e.key.toLowerCase()) {
        case ' ': togglePlay(); break;
        case 'r': restart(); break;
        case 'w': playFull(); break;
        case 'l': S.loop = !S.loop; save(); ui(); break;
        case 'm': addMarker(); break;
        case 'e': $('txEcho').click(); break;
        case 'k': if (use === 'solo') return; $('txNoteAt').click(); break;
        case 'a': if (use === 'solo') return; analyzeAB(); break;
        case ',': case '<': setSemi(S.semi - 1); break;
        case '.': case '>': setSemi(S.semi + 1); break;
        case '[': case '{': setAB(au.currentTime, Math.max(S.b, au.currentTime + 0.5)); status('A = ' + fmt(S.a)); break;
        case ']': case '}': setAB(Math.min(S.a, au.currentTime - 0.5), au.currentTime); status('B = ' + fmt(S.b)); restart(); break;
        case 'z': nudge('a', -step); break;
        case 'x': nudge('a', step); break;
        case 'c': nudge('b', -step); break;
        case 'v': nudge('b', step); break;
        case 'n': { const i = curSegIndex(); gotoSeg(i < 0 ? 0 : i + 1 + (S.joinNext || 0), 0); break; }
        case 'p': { const i = curSegIndex(); gotoSeg(i < 0 ? 0 : i - 1, 0); break; }
        case 'j': joinNext(); break;
        case 'f': $('btnFull').click(); break;
        case 'arrowleft': cancelWait(); au.currentTime = Math.max(0, au.currentTime - (e.shiftKey ? 0.5 : 2)); break;
        case 'arrowright': au.currentTime = Math.min(dur(), au.currentTime + (e.shiftKey ? 0.5 : 2)); break;
        case '-': case '_': setRate(S.rate - 0.05); break;
        case '=': case '+': setRate(S.rate + 0.05); break;
        default: return;
      }
      e.preventDefault();
    });
    window.addEventListener('resize', () => draw());
  }

  window.__srTrans = { init, open, leave, renderLib, count: async () => { await migrateSolo(); return (await dbAll()).length; }, get S() { return S; }, get cur() { return cur; }, importFiles, analyzeAB, _t: { SHIFT_CORE, analyzeSamples, guessChords, graph, routeAudio, PC } };
})();
