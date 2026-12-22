/* ===================================================================
 * 即兴伴奏：采样加载、混音（每轨音量/静音/独奏）、调度播放
 * =================================================================== */
const SRBandAudio = (function () {
  'use strict';
  let ctx = null, master = null, rev = null;
  const tracks = {}; // keys/bass/drums -> gain node
  const buf = { inst: {}, drums: {} };
  const D = (typeof SR_BAND_SAMPLES !== 'undefined') ? SR_BAND_SAMPLES : { instruments: [], drums: {} };

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      master = ctx.createGain(); master.gain.value = 0.8;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10; comp.ratio.value = 3; comp.attack.value = 0.005; comp.release.value = 0.15;
      master.connect(comp); comp.connect(ctx.destination);
      // 简单混响（合成的指数衰减噪声脉冲）
      rev = ctx.createConvolver();
      const n = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, n, ctx.sampleRate);
      for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2); }
      rev.buffer = ir;
      const rg = ctx.createGain(); rg.gain.value = 0.18; rev.connect(rg); rg.connect(master);
      ['keys', 'bass', 'drums'].forEach((k) => { const g = ctx.createGain(); g.connect(master); tracks[k] = g; });
      const send = ctx.createGain(); send.gain.value = 0.5; tracks.keys.connect(send); send.connect(rev);
      const send2 = ctx.createGain(); send2.gain.value = 0.25; tracks.drums.connect(send2); send2.connect(rev);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function b64buf(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u.buffer;
  }
  const instList = () => D.instruments.map((x) => ({ id: x.id, name: x.name }));
  async function loadInst(id) {
    ensure();
    if (buf.inst[id]) return buf.inst[id];
    const I = D.instruments.find((x) => x.id === id);
    if (!I) return null;
    const out = {};
    await Promise.all(Object.entries(I.notes).map(async ([m, b64]) => { out[m] = await ctx.decodeAudioData(b64buf(b64)); }));
    // 峰值归一化：FluidR3 预渲染 MP3 电平很低（约 -20 dBFS），统一拉到与鼓相近
    let pk = 0;
    Object.values(out).forEach((b) => { const d = b.getChannelData(0); for (let i = 0; i < d.length; i += 4) { const a = Math.abs(d[i]); if (a > pk) pk = a; } });
    out.__gain = pk > 0 ? Math.min(12, 0.7 / pk) : 1;
    buf.inst[id] = out;
    return out;
  }
  async function loadDrums() {
    ensure();
    if (buf.drumsLoaded) return buf.drums;
    await Promise.all(Object.entries(D.drums).map(async ([k, b64]) => { buf.drums[k] = await ctx.decodeAudioData(b64buf(b64)); }));
    buf.drumsLoaded = true;
    return buf.drums;
  }
  function nearestSample(bank, midi) {
    if (bank[midi]) return [bank[midi], 1];
    let best = null;
    for (const k in bank) { if (k === '__gain') continue; const d = Math.abs(+k - midi); if (best == null || d < best[1]) best = [+k, d]; }
    return [bank[best[0]], Math.pow(2, (midi - best[0]) / 12)];
  }

  const live = new Set();
  function playNote(bank, midi, t, dur, vel, dest, release) {
    const [b, rate] = nearestSample(bank, midi);
    if (!b) return;
    const s = ctx.createBufferSource();
    s.buffer = b; s.playbackRate.value = rate;
    const g = ctx.createGain();
    const v = (0.15 + vel * 0.85) * (bank.__gain || 1);
    g.gain.setValueAtTime(v, t);
    const end = t + Math.max(0.06, dur);
    g.gain.setValueAtTime(v, end);
    g.gain.exponentialRampToValueAtTime(0.0008, end + release);
    s.connect(g); g.connect(dest);
    s.start(t); s.stop(end + release + 0.05);
    live.add(s); s.onended = () => { live.delete(s); try { s.disconnect(); g.disconnect(); } catch (e) { /* */ } };
  }
  function playDrum(name, t, vel) {
    const b = buf.drums[name]; if (!b) return;
    const s = ctx.createBufferSource(); s.buffer = b;
    // 轻微随机化，避免机关枪效果
    s.playbackRate.value = 1 + (Math.random() - 0.5) * 0.02;
    const g = ctx.createGain(); g.gain.value = Math.pow(vel, 1.3) * 1.1;
    s.connect(g); g.connect(tracks.drums); s.start(t);
    live.add(s); s.onended = () => { live.delete(s); try { s.disconnect(); g.disconnect(); } catch (e) { /* */ } };
  }

  /* ---------- 混音 ---------- */
  let mix = { keys: { vol: 0.8, mute: false, solo: false }, bass: { vol: 0.9, mute: false, solo: false }, drums: { vol: 0.75, mute: false, solo: false } };
  function setMix(m) {
    mix = m;
    if (!ctx) return;
    const anySolo = ['keys', 'bass', 'drums'].some((k) => mix[k].solo);
    ['keys', 'bass', 'drums'].forEach((k) => {
      const on = !mix[k].mute && (!anySolo || mix[k].solo) && !(dropped[k]);
      tracks[k].gain.setTargetAtTime(on ? mix[k].vol : 0, ctx.currentTime, 0.02);
    });
  }
  let dropped = {};
  function setDropped(d) { dropped = d || {}; setMix(mix); }

  /* ---------- 播放 ----------
   * getChorus(i) -> { events, totalBeats, bpm }（每一轮重新生成，可变速/变调/去乐器）
   * hooks.onBeat({chorus, beat, bar})  */
  let st = null;
  async function start(opts, getChorus, hooks) {
    stop();
    ensure();
    const [keys, bass] = await Promise.all([loadInst(opts.keysInst), loadInst(opts.bassInst), loadDrums()]);
    setMix(opts.mix || mix);
    const S = { keys, bass, chorus: -1, cStart: 0, cData: null, idx: 0, timer: 0, raf: 0, hooks, opts, beatQ: [] };
    st = S;
    let t = ctx.currentTime + 0.15;
    // 预备拍
    const ci = opts.countIn | 0;
    if (ci > 0) {
      const first = getChorus(0);
      const spb = 60 / first.bpm;
      const n = ci * first.beatsPerBar;
      for (let i = 0; i < n; i++) { playDrum(i % first.beatsPerBar === 0 ? 'xstick' : 'hhPedal', t + i * spb, i % first.beatsPerBar === 0 ? 0.9 : 0.7); S.beatQ.push({ t: t + i * spb, count: n - i, chorus: -1 }); }
      t += n * spb;
    }
    S.cStart = t;
    const nextChorus = () => {
      S.chorus++;
      const c = getChorus(S.chorus);
      if (!c) return false;
      S.cData = c; S.idx = 0; S.spb = 60 / c.bpm;
      setDropped(c.dropped);
      for (let b = 0; b < c.totalBeats; b++) S.beatQ.push({ t: S.cStart + b * S.spb, beat: b, bar: Math.floor(b / c.beatsPerBar), chorus: S.chorus, bpm: c.bpm, transpose: c.transpose, dropped: c.dropped });
      return true;
    };
    if (!nextChorus()) return;
    const pump = () => {
      if (st !== S) return;
      const horizon = ctx.currentTime + 0.35;
      for (;;) {
        const c = S.cData;
        if (S.idx >= c.events.length) {
          const endT = S.cStart + c.totalBeats * S.spb;
          if (endT > horizon) break;
          S.cStart = endT;
          if (!nextChorus()) { S.ending = endT; break; }
          continue;
        }
        const e = c.events[S.idx];
        const t0 = S.cStart + e.t * S.spb;
        if (t0 > horizon) break;
        S.idx++;
        if (t0 < ctx.currentTime - 0.02) continue;
        const dur = e.dur * S.spb;
        if (e.inst === 'drums') playDrum(e.drum, t0, e.vel);
        else if (e.inst === 'keys') playNote(S.keys, e.midi, t0, dur, e.vel * 0.8, tracks.keys, opts.keysInst === 'organ' ? 0.08 : 0.35);
        else playNote(S.bass, e.midi, t0, dur, e.vel, tracks.bass, 0.08);
      }
    };
    pump();
    S.timer = setInterval(pump, 40);
    const draw = () => {
      if (st !== S) return;
      const now = ctx.currentTime;
      while (S.beatQ.length && S.beatQ[0].t <= now + 0.01) { const b = S.beatQ.shift(); if (hooks.onBeat) hooks.onBeat(b); }
      if (S.ending && now > S.ending + 0.5) { stop(); if (hooks.onEnd) hooks.onEnd(); return; }
      S.raf = requestAnimationFrame(draw);
    };
    S.raf = requestAnimationFrame(draw);
  }
  function stop() {
    if (!st) return;
    clearInterval(st.timer); cancelAnimationFrame(st.raf);
    st = null;
    live.forEach((s) => { try { s.stop(); } catch (e) { /* */ } });
    live.clear();
  }
  const playing = () => !!st;

  /* 预览单个和弦（编辑时点和弦听一下） */
  async function previewChord(midis, bassMidi, instId, bassId) {
    ensure();
    const [k, b] = await Promise.all([loadInst(instId), loadInst(bassId)]);
    setMix(mix);
    const t = ctx.currentTime + 0.03;
    midis.forEach((m) => playNote(k, m, t, 1.2, 0.55, tracks.keys, 0.4));
    if (bassMidi) playNote(b, bassMidi, t, 1.2, 0.8, tracks.bass, 0.1);
  }

  /* ---------- 演奏训练用：一次性播放给定事件（伴奏 + 旋律 + 节拍器），单位为秒 ----------
   * opts: { keysInst, bassInst, melodyInst, events:[{t, dur, inst:'keys'|'bass'|'drums'|'melody'|'click', midi|drum, vel}],
   *         total(秒), mix:{keys,bass,drums,melody,click}, onTick(秒) , onEnd } */
  let solo = null;
  async function playTimeline(opts) {
    stop(); stopTimeline();
    ensure();
    const want = [opts.keysInst, opts.bassInst, opts.melodyInst].filter(Boolean);
    const banks = {};
    await Promise.all(want.map(async (id) => { banks[id] = await loadInst(id); }));
    await loadDrums();
    if (!tracks.melody) { const g = ctx.createGain(); g.connect(master); tracks.melody = g; const g2 = ctx.createGain(); g2.connect(master); tracks.click = g2; }
    const mx = opts.mix || {};
    const setG = () => {
      const anySolo = ['keys', 'bass', 'drums', 'melody'].some((k) => mx[k] && mx[k].solo);
      ['keys', 'bass', 'drums', 'melody', 'click'].forEach((k) => {
        const m = mx[k] || { vol: 0.8 };
        const on = !m.mute && (!anySolo || m.solo || k === 'click');
        tracks[k].gain.setTargetAtTime(on ? m.vol : 0, ctx.currentTime, 0.02);
      });
    };
    setG();
    const t0 = ctx.currentTime + 0.15;
    const S = { t0, idx: 0, timer: 0, raf: 0, ev: opts.events.slice().sort((a, b) => a.t - b.t), opts, setG };
    solo = S;
    const pump = () => {
      if (solo !== S) return;
      const hz = ctx.currentTime + 0.35;
      while (S.idx < S.ev.length && t0 + S.ev[S.idx].t < hz) {
        const e = S.ev[S.idx++], t = t0 + e.t;
        if (t < ctx.currentTime - 0.02) continue;
        if (e.inst === 'drums') playDrum(e.drum, t, e.vel);
        else if (e.inst === 'click') { const b = buf.drums[e.drum || 'xstick']; if (b) { const s = ctx.createBufferSource(); s.buffer = b; const g = ctx.createGain(); g.gain.value = e.vel; s.connect(g); g.connect(tracks.click); s.start(t); live.add(s); s.onended = () => live.delete(s); } }
        else if (e.inst === 'keys') playNote(banks[opts.keysInst], e.midi, t, e.dur, e.vel * 0.8, tracks.keys, 0.35);
        else if (e.inst === 'bass') playNote(banks[opts.bassInst], e.midi, t, e.dur, e.vel, tracks.bass, 0.08);
        else if (e.inst === 'melody') playNote(banks[opts.melodyInst], e.midi, t, e.dur, e.vel, tracks.melody, 0.25);
      }
    };
    pump();
    S.timer = setInterval(pump, 40);
    const tick = () => {
      if (solo !== S) return;
      const now = ctx.currentTime - t0;
      if (opts.onTick) opts.onTick(now);
      if (now > opts.total + 0.4) { stopTimeline(); if (opts.onEnd) opts.onEnd(); return; }
      S.raf = requestAnimationFrame(tick);
    };
    S.raf = requestAnimationFrame(tick);
    return S;
  }
  function stopTimeline() {
    if (!solo) return;
    clearInterval(solo.timer); cancelAnimationFrame(solo.raf); solo = null;
    live.forEach((s) => { try { s.stop(); } catch (e) { /* */ } }); live.clear();
  }
  const timelinePlaying = () => !!solo;
  function updateTimelineMix() { if (solo) solo.setG(); }

  /* ---------- 视奏训练用：单个采样音（同一个 AudioContext，返回 source 以便停止） ---------- */
  function sampleNote(bank, midi, t, dur, vol, release) {
    const [b, rate] = nearestSample(bank, midi);
    if (!b) return null;
    const s = ctx.createBufferSource();
    s.buffer = b; s.playbackRate.value = rate;
    const g = ctx.createGain();
    const v = vol * (bank.__gain || 1);
    g.gain.setValueAtTime(v, t);
    const end = t + Math.max(0.08, dur);
    g.gain.setValueAtTime(v, end);
    g.gain.exponentialRampToValueAtTime(0.0008, end + (release || 0.25));
    s.connect(g); g.connect(master);
    s.start(t); s.stop(end + (release || 0.25) + 0.05);
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* */ } };
    return s;
  }
  const getCtx = () => ensure();

  return { ensure, getCtx, sampleNote, instList, loadInst, loadDrums, start, stop, playing, setMix, previewChord, playTimeline, stopTimeline, timelinePlaying, updateTimelineMix };
})();
