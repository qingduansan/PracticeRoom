/* ===================================================================
 * 节奏练习器：音色、调度、麦克风采集与起音检测
 * =================================================================== */
const SRRhythmAudio = (function () {
  'use strict';
  const R = SRRhythm;
  let ctx = null, bus = null, comp = null;
  const kitBuffers = {};

  function ensure() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      bus = ctx.createGain(); bus.gain.value = 0.9;
      comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -6; comp.knee.value = 4; comp.ratio.value = 3; comp.attack.value = 0.003; comp.release.value = 0.08;
      bus.connect(comp); comp.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }

  /* ---------- 合成音色（三个角色的频谱/包络明显不同） ---------- */
  const SYNTH = [
    { id: 'click', name: '电子 Click', accent: { f: 1760, d: 0.035, type: 'sine', noise: 0.15 }, down: { f: 1320, d: 0.03, type: 'sine', noise: 0.1 }, sub: { f: 880, d: 0.022, type: 'sine', noise: 0.05 } },
    { id: 'beep', name: '电子 Beep', accent: { f: 1568, d: 0.07, type: 'square', lp: 4000 }, down: { f: 1046, d: 0.06, type: 'square', lp: 3000 }, sub: { f: 784, d: 0.035, type: 'triangle' } },
    { id: 'tick', name: '机械滴答', accent: { f: 2400, d: 0.02, noise: 0.9, hp: 1500, body: 600 }, down: { f: 3200, d: 0.015, noise: 0.9, hp: 2500 }, sub: { f: 5000, d: 0.01, noise: 0.8, hp: 4000, vol: 0.6 } },
    { id: 'hat', name: '踩镲 + 底鼓', accent: { kick: true }, down: { hat: 0.06, hp: 7000 }, sub: { hat: 0.025, hp: 9000, vol: 0.6 } },
  ];
  function synthBuffer(spec) {
    const sr = ctx.sampleRate;
    const len = spec.kick ? 0.25 : Math.max(0.05, (spec.hat || spec.d || 0.05) * 4);
    const n = Math.floor(sr * len);
    const b = ctx.createBuffer(1, n, sr);
    const o = b.getChannelData(0);
    let seed = 12345, lp = 0, hp = 0, prev = 0;
    const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2147483648 - 1; };
    const aHP = spec.hp ? Math.exp(-2 * Math.PI * spec.hp / sr) : 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let v = 0;
      if (spec.kick) {
        const f = 50 + 110 * Math.exp(-t / 0.03);
        v = Math.sin(2 * Math.PI * f * t) * Math.exp(-t / 0.12) + 0.3 * rnd() * Math.exp(-t / 0.004);
      } else if (spec.hat) {
        let x = rnd();
        hp = aHP * (hp + x - prev); prev = x;
        v = hp * Math.exp(-t / spec.hat);
      } else {
        const env = Math.exp(-t / spec.d);
        let tone = 0;
        if (spec.type === 'square') tone = Math.sign(Math.sin(2 * Math.PI * spec.f * t)) * 0.5;
        else if (spec.type === 'triangle') tone = (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * spec.f * t));
        else tone = Math.sin(2 * Math.PI * spec.f * t);
        let nz = 0;
        if (spec.noise) {
          const x = rnd();
          if (spec.hp) { hp = aHP * (hp + x - prev); prev = x; nz = hp; } else nz = x;
        }
        v = (tone * (spec.noise > 0.5 ? 0.4 : 1) + nz * (spec.noise || 0)) * env;
        if (spec.body) v += 0.6 * Math.sin(2 * Math.PI * spec.body * t) * Math.exp(-t / 0.03);
        if (spec.lp) { lp += (1 - Math.exp(-2 * Math.PI * spec.lp / sr)) * (v - lp); v = lp; }
      }
      o[i] = v * Math.min(1, t / 0.0008);
    }
    let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(o[i]));
    const g = 0.85 * (spec.vol || 1) / (pk || 1);
    for (let i = 0; i < n; i++) o[i] *= g;
    return b;
  }

  function decodeB64(b64) {
    const bin = atob(b64), u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return ctx.decodeAudioData(u.buffer);
  }
  const SAMPLE_KITS = (typeof SR_SAMPLES !== 'undefined' ? SR_SAMPLES : []);
  function kitList() {
    return SAMPLE_KITS.map((k) => ({ id: k.id, name: k.name, sampled: true })).concat(SYNTH.map((k) => ({ id: k.id, name: k.name, sampled: false })));
  }
  async function loadKit(id) {
    ensure();
    if (kitBuffers[id]) return kitBuffers[id];
    const sk = SAMPLE_KITS.find((k) => k.id === id);
    let out;
    if (sk) out = { accent: await decodeB64(sk.accent), down: await decodeB64(sk.down), sub: await decodeB64(sk.sub) };
    else {
      const k = SYNTH.find((x) => x.id === id) || SYNTH[0];
      out = { accent: synthBuffer(k.accent), down: synthBuffer(k.down), sub: synthBuffer(k.sub) };
    }
    kitBuffers[id] = out;
    return out;
  }

  function hit(kit, role, t, vol) {
    if (vol <= 0) return;
    const s = ctx.createBufferSource();
    s.buffer = kit[role];
    const g = ctx.createGain(); g.gain.value = Math.min(1.6, vol);
    s.connect(g); g.connect(bus);
    s.start(t);
    s.onended = () => { try { s.disconnect(); g.disconnect(); } catch (e) { /* */ } };
  }
  async function preview(kitId, vols) {
    const kit = await loadKit(kitId);
    const t = ctx.currentTime + 0.05;
    hit(kit, 'accent', t, vols.accent); hit(kit, 'down', t + 0.35, vols.down); hit(kit, 'sub', t + 0.7, vols.sub);
  }

  /* ---------- 播放调度 ---------- */
  let st = null;
  /**
   * cfg: { meter, bpm, pattern(bars[][][]), swing, cycle, playBars, restBars, fadeIn, fadeOut, countIn,
   *        vol:{accent,down,sub}, kitId, accentOn }
   * hooks: { onEvent(ev) 每个格子到点时（含未发声的），onBar(info) }
   */
  async function start(cfg, hooks) {
    stop();
    ensure();
    const kit = await loadKit(cfg.kitId);
    const t0 = ctx.currentTime + 0.12;
    st = { cfg, hooks, kit, nextBar: -(cfg.countIn | 0), nextT: t0, queue: [], timer: 0, raf: 0, t0, events: [] };
    const S = st;
    const pump = () => {
      if (st !== S) return;
      const c = S.cfg;
      const horizon = ctx.currentTime + 0.2;
      while (S.nextT < horizon) {
        const b = S.nextBar;
        const counting = b < 0;
        const be = R.barEvents(c, counting ? 0 : b);
        be.evs.forEach((e) => {
          const t = S.nextT + e.t;
          const prog = e.t / be.len;
          const ci = counting ? { play: true, gain: 1, label: '预备拍' } : R.cycleInfo(c, b, prog);
          let on = e.on, role = e.kind;
          if (counting) { on = e.slot === 0; }
          if (role === 'accent' && !c.accentOn) role = 'down';
          const audible = on && ci.play && ci.gain > 0;
          if (audible) hit(S.kit, role, t, (c.vol[e.kind === 'accent' && !c.accentOn ? 'down' : e.kind] || 0) * ci.gain * (c.master || 1));
          const ev = { t, bar: b, beat: e.beat, slot: e.slot, n: e.n, kind: e.kind, on, audible, play: ci.play, counting, label: ci.label, cycleNo: ci.cycleNo, inPhase: ci.inPhase };
          S.queue.push(ev);
          if (!counting) S.events.push(ev);
        });
        S.nextT += be.len;
        S.nextBar++;
      }
    };
    pump();
    S.timer = setInterval(pump, 25);
    const draw = () => {
      if (st !== S) return;
      const now = ctx.currentTime;
      while (S.queue.length && S.queue[0].t <= now + 0.01) {
        const ev = S.queue.shift();
        if (S.hooks.onEvent) S.hooks.onEvent(ev);
      }
      S.raf = requestAnimationFrame(draw);
    };
    S.raf = requestAnimationFrame(draw);
    return S;
  }
  function update(cfg) {
    if (!st) return;
    // 拍号或节奏型改变时，从下一小节生效
    st.cfg = cfg;
    if (cfg.kitId !== st.kitId) loadKit(cfg.kitId).then((k) => { if (st) { st.kit = k; st.kitId = cfg.kitId; } });
  }
  function stop() {
    if (!st) return;
    clearInterval(st.timer); cancelAnimationFrame(st.raf);
    st = null;
  }
  const playing = () => !!st;
  const session = () => st;
  const now = () => (ctx ? ctx.currentTime : 0);

  /* ---------- 麦克风：振幅包络 + 起音检测（只保存在内存） ---------- */
  let mic = null;
  const ENV_RATE = 500; // 每秒包络点数（2ms 分辨率）
  async function micStart() {
    ensure();
    if (mic) return mic;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const src = ctx.createMediaStreamSource(stream);
    const hop = Math.round(ctx.sampleRate / ENV_RATE);
    // 用 AudioWorklet 计算包络；不支持时退回 ScriptProcessor
    const code = `class E extends AudioWorkletProcessor{constructor(){super();this.h=${hop};this.c=0;this.m=0;this.buf=[]}
      process(i){const x=i[0]&&i[0][0];if(!x)return true;for(let k=0;k<x.length;k++){const a=Math.abs(x[k]);if(a>this.m)this.m=a;if(++this.c>=this.h){this.buf.push(this.m);this.c=0;this.m=0}}
      if(this.buf.length>=16){this.port.postMessage({f:currentFrame,b:this.buf});this.buf=[]}return true}}registerProcessor('sr-env',E);`;
    const m = { stream, src, env: new Float32Array(ENV_RATE * 60 * 60 * 2), len: 0, t0: null, onsets: [], level: 0, node: null, gate: { thr: 0.06, last: -1, floor: 0.01 } };
    const push = (endFrame, arr) => {
      const endT = endFrame / ctx.sampleRate;
      const startT = endT - arr.length / ENV_RATE;
      if (m.t0 == null) m.t0 = startT;
      for (let k = 0; k < arr.length; k++) {
        const v = arr[k];
        if (m.len < m.env.length) m.env[m.len++] = v;
        m.level = Math.max(v, m.level * 0.97);
        // 起音检测：超过自适应阈值且距离上一次 > 70ms
        const t = startT + k / ENV_RATE;
        m.gate.floor = m.gate.floor * 0.999 + v * 0.001;
        const thr = Math.max(m.gate.thr, m.gate.floor * 4);
        const prev = m.len >= 3 ? m.env[m.len - 3] : 0;
        if (v > thr && prev < thr * 0.7 && t - m.gate.last > 0.07) { m.onsets.push({ t, amp: v }); m.gate.last = t; }
      }
    };
    try {
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'application/javascript' })));
      const node = new AudioWorkletNode(ctx, 'sr-env');
      node.port.onmessage = (e) => push(e.data.f, e.data.b);
      src.connect(node);
      m.node = node;
    } catch (e) {
      const node = ctx.createScriptProcessor(1024, 1, 1);
      let c = 0, mx = 0;
      node.onaudioprocess = (ev) => {
        const x = ev.inputBuffer.getChannelData(0), arr = [];
        for (let k = 0; k < x.length; k++) { const a = Math.abs(x[k]); if (a > mx) mx = a; if (++c >= hop) { arr.push(mx); c = 0; mx = 0; } }
        push(Math.round(ev.playbackTime * ctx.sampleRate) + x.length, arr);
      };
      src.connect(node); node.connect(ctx.destination);
      m.node = node;
    }
    mic = m;
    return m;
  }
  function micStop() {
    if (!mic) return;
    try { mic.src.disconnect(); mic.node.disconnect(); } catch (e) { /* */ }
    mic.stream.getTracks().forEach((t) => t.stop());
    mic = null;
  }
  function micClear() { if (mic) { mic.len = 0; mic.t0 = null; mic.onsets = []; } }
  const micState = () => mic;
  // 卸载页面时释放所有内存数据
  window.addEventListener('pagehide', () => { micStop(); });

  return { ensure, kitList, loadKit, preview, start, update, stop, playing, session, now, micStart, micStop, micClear, micState, ENV_RATE };
})();
