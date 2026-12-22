/* ===================================================================
 * 音频：拨弦合成（Karplus-Strong）、节拍器、预备拍、播放光标
 * =================================================================== */
const SRAudio = (function () {
  'use strict';
  let ctx = null, master = null;
  const bufCache = {};
  function ensure() {
    if (!ctx) {
      ctx = (typeof SRBandAudio !== 'undefined') ? SRBandAudio.getCtx() : new (window.AudioContext || window.webkitAudioContext)();
      master = ctx.createGain(); master.gain.value = 0.8; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  const freq = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  function pluckBuffer(midi, kind) {
    const k = kind + midi;
    if (bufCache[k]) return bufCache[k];
    const sr = ctx.sampleRate, dur = kind === 'bass' ? 2.6 : 2.2;
    const N = Math.floor(sr * dur);
    const buf = ctx.createBuffer(1, N, sr);
    const out = buf.getChannelData(0);
    const f = freq(midi);
    const P = sr / f;
    const Pi = Math.floor(P), frac = P - Pi;
    const ring = new Float32Array(Pi + 2);
    // 初始激励：带低通的噪声
    let lp = 0;
    const bright = kind === 'bass' ? 0.35 : 0.6;
    for (let i = 0; i < ring.length; i++) { const r = Math.random() * 2 - 1; lp += bright * (r - lp); ring[i] = lp; }
    const decay = kind === 'bass' ? 0.996 : 0.994;
    const damp = Math.min(0.9995, decay + (1 - decay) * Math.min(1, 220 / f) * 0.6);
    let idx = 0, prev = 0, peak = 0;
    for (let i = 0; i < N; i++) {
      const a = ring[idx], b = ring[(idx + 1) % ring.length];
      const v = a + frac * (b - a);
      const nv = damp * 0.5 * (v + prev);
      prev = v;
      ring[idx] = nv;
      idx = (idx + 1) % (Pi + (frac > 0.5 ? 1 : 0) || 1);
      out[i] = v;
      if (Math.abs(v) > peak) peak = Math.abs(v);
    }
    const g = peak > 0 ? 0.6 / peak : 1;
    const fadeN = Math.floor(sr * 0.05);
    for (let i = 0; i < N; i++) { out[i] *= g; if (i > N - fadeN) out[i] *= (N - i) / fadeN; }
    bufCache[k] = buf;
    return buf;
  }

  /* 采样音色：音色 id → 已解码的采样（由 SRBandAudio 加载） */
  const banks = {};
  const SAMPLE_OF = { guitar: 'gtrNylon', bass: 'ebass' };
  const SYNTH_OF = { guitarSynth: 'guitar', bassSynth: 'bass' };
  async function prepare(kind) {
    if (SYNTH_OF[kind]) return;
    const id = SAMPLE_OF[kind] || kind;
    if (typeof SRBandAudio === 'undefined' || !SRBandAudio.instList().some((x) => x.id === id)) return;
    if (!banks[id]) banks[id] = await SRBandAudio.loadInst(id);
  }
  function playNote(midi, t, dur, kind, vol) {
    if (SYNTH_OF[kind]) kind = SYNTH_OF[kind];
    const id = SYNTH_OF[kind] ? null : (SAMPLE_OF[kind] || kind);
    if (id && banks[id]) return SRBandAudio.sampleNote(banks[id], midi, t, dur, vol * 1.6, /bass|upright/.test(id) ? 0.12 : 0.35);
    const src = ctx.createBufferSource();
    src.buffer = pluckBuffer(midi, kind);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    const end = t + Math.max(0.08, dur);
    g.gain.setValueAtTime(vol, end - 0.03);
    g.gain.linearRampToValueAtTime(0.0001, end + 0.06);
    src.connect(g); g.connect(master);
    src.start(t); src.stop(end + 0.1);
    return src;
  }
  function click(t, accent, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol * (accent ? 0.5 : 0.32), t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + 0.06);
  }

  /* 节拍速度对应的单位：x/4 → 四分；x/2 与 ¢ → 二分；复拍子 → 附点四分；5/8、7/8 → 八分 */
  function beatUnitOf(meter) {
    if (meter.den === 4) return 12;
    if (meter.den === 2) return 24;
    if (meter.compound) return 18;
    return 6;
  }
  function beatLabel(meter) {
    return { 12: '♩', 24: '𝅗𝅥', 18: '♩.', 6: '♪' }[beatUnitOf(meter)];
  }

  let state = null;
  function stop() {
    if (!state) return;
    state.sources.forEach((s) => { try { s.stop(); } catch (e) { /* ignore */ } });
    if (state.raf) cancelAnimationFrame(state.raf);
    if (state.timer) clearInterval(state.timer);
    const cb = state.onEnd;
    state.highlighted.forEach((el) => el && el.classList.remove('playing'));
    state = null;
    if (cb) cb();
  }

  /**
   * opts: { bpm, melody, metronome, countIn(小节数), loop, onHighlight(entry), onEnd, kind, volume }
   */
  async function play(score, view, opts) {
    stop();
    ensure();
    try { await prepare(opts.kind); } catch (e) { /* 采样不可用时退回合成音 */ }
    const meter = score.meter;
    const unitSec = 60 / opts.bpm / beatUnitOf(meter);
    const L = meter.L;
    const t0 = ctx.currentTime + 0.12;
    const countIn = Math.max(0, opts.countIn | 0);
    const start = t0 + countIn * L * unitSec;
    const totalU = score.nMeasures * L;
    const events = [];
    // 节拍器
    const clicks = [];
    const nBars = score.nMeasures + countIn;
    for (let b = 0; b < nBars; b++) {
      const isCount = b < countIn;
      if (!isCount && !opts.metronome) continue;
      meter.starts.forEach((p, i) => clicks.push({ t: t0 + (b * L + p) * unitSec, accent: i === 0 }));
    }
    // 旋律
    const notes = [];
    score.voices.forEach((v) => {
      const seq = [];
      v.events.forEach((e) => { if (e.kind === 'tuplet') seq.push(...e.children); else seq.push(e); });
      for (let i = 0; i < seq.length; i++) {
        const e = seq[i];
        if (e.kind !== 'note' || e.tiedFromPrev) continue;
        let len = e.len, j = i;
        while (seq[j].tieNext && seq[j + 1]) { j++; len += seq[j].len; }
        [e].concat(e.extra || []).forEach((q, qi) => notes.push({ t: start + e.g * unitSec + qi * 0.012, dur: len * unitSec * 0.95, midi: q.midi - 12, vol: e.extra ? 0.75 : 1 }));
      }
    });
    // 光标：按时间排序的高亮条目
    const hl = view.noteIndex.map((n) => ({ t: start + n.g * unitSec, end: start + (n.g + n.len) * unitSec, el: n.el, line: n.line }))
      .sort((a, b) => a.t - b.t);

    state = { sources: [], highlighted: new Set(), onEnd: opts.onEnd, raf: 0, timer: 0 };
    const S = state;
    // 分批调度（避免一次创建太多节点）
    const queue = [];
    clicks.forEach((c) => queue.push({ t: c.t, f: () => click(c.t, c.accent, opts.clickVol != null ? opts.clickVol : 0.8) }));
    if (opts.melody) notes.forEach((n) => queue.push({ t: n.t, f: () => { const src = playNote(n.midi, n.t, n.dur, opts.kind, 0.55 * (n.vol || 1) * (opts.volume != null ? opts.volume : 1)); if (src) S.sources.push(src); } }));
    queue.sort((a, b) => a.t - b.t);
    let qi = 0;
    const pump = () => {
      const horizon = ctx.currentTime + 1.0;
      while (qi < queue.length && queue[qi].t < horizon) { queue[qi].f(); qi++; }
    };
    pump();
    S.timer = setInterval(pump, 200);
    const endT = start + totalU * unitSec + 0.3;
    let hi = 0;
    const tick = () => {
      if (state !== S) return;
      const now = ctx.currentTime;
      S.highlighted.forEach((el) => {
        const it = el.__srEnd; if (it != null && now >= it) { el.classList.remove('playing'); S.highlighted.delete(el); }
      });
      while (hi < hl.length && hl[hi].t <= now) {
        const h = hl[hi];
        if (h.el) { h.el.classList.add('playing'); h.el.__srEnd = h.end - 0.02; S.highlighted.add(h.el); }
        if (opts.onHighlight) opts.onHighlight(h);
        hi++;
      }
      if (opts.onTime) opts.onTime(now - start, countIn > 0 && now < start ? Math.floor((now - t0) / (L * unitSec)) + 1 : 0);
      if (now >= endT) {
        if (opts.loop) { const o = Object.assign({}, opts); S.onEnd = null; stop(); if (opts.onLoop) opts.onLoop(); else play(score, view, o); return; }
        stop(); return;
      }
      S.raf = requestAnimationFrame(tick);
    };
    S.raf = requestAnimationFrame(tick);
  }

  async function previewNote(midi, kind) { ensure(); try { await prepare(kind); } catch (e) { /* */ } playNote(midi, ctx.currentTime + 0.02, 0.8, kind, 0.5); }
  const isPlaying = () => !!state;

  return { play, stop, isPlaying, beatUnitOf, beatLabel, previewNote, ensure, prepare, SAMPLE_OF };
})();
