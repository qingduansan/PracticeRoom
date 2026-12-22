/* ===================================================================
 * 音高编辑（参考 Melodyne 的单声部模式）：
 *  导入单声部录音 → YIN 检测音高（在 Worker 里运行）→ 自动分割音符 →
 *  钢琴卷帘上显示音符块 + 音高曲线 + 大号音名；
 *  拖动改音高、音高中心校正、漂移校正、颤音幅度、音量 / 静音、拆分 / 合并、撤销 / 重做；
 *  修改用 TD-PSOLA 重新合成（保留共振峰），未修改的部分与原始音频逐样本一致；
 *  可导出 WAV / MIDI。
 * 存储：IndexedDB 'srpitch'（files：音频文件；edits：分析结果与编辑），只存本机。
 * =================================================================== */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const sh = () => window.__srShared;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const LAST = 'srgen.pitch.last', PREFK = 'srgen.pitch.pref';
  const RANGES = { guitar: ['吉他（单音）', 75, 1400], voice: ['人声', 70, 1100], bass: ['贝斯', 35, 420], wind: ['管乐 / 口琴', 100, 1500], lead: ['乐队录音里的高音旋律（忽略 E3 以下）', 160, 1500], wide: ['通用（宽音域）', 40, 1600] };
  const SENS = { low: ['少拆分', 10, 100], mid: ['标准', 7, 70], high: ['多拆分', 5, 45] }; // [名称, 起音 dB, 音高跳变音分]
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], harm: [0, 2, 3, 5, 7, 8, 11] };
  const MODE_NAME = { major: '大调', minor: '小调', harm: '和声小调' };
  const N_SHARP = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const N_FLAT = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'G♭', 'G', 'A♭', 'A', 'B♭', 'B'];
  const N_MIX = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const KEY_MAJ = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
  const KEY_MIN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'B♭', 'B'];
  const REF_INST = [['gtrNylon', '古典吉他'], ['gtrClean', '电吉他'], ['gtrJazz', '爵士电吉他'], ['ebass', '电贝斯'], ['piano', '钢琴']];
  const pref = Object.assign({ font: 26, follow: true, audition: true, cents: true, range: 'guitar', sens: 'mid', snap: 'semi', refInst: 'gtrNylon' },
    (() => { try { return JSON.parse(localStorage.getItem(PREFK)) || {}; } catch (e) { return {}; } })());
  const savePref = () => { try { localStorage.setItem(PREFK, JSON.stringify(pref)); } catch (e) { /* */ } };

  /* ---------- IndexedDB ---------- */
  let dbp = null;
  function idb() {
    if (!dbp) dbp = new Promise((res, rej) => {
      const r = indexedDB.open('srpitch', 1);
      r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains('files')) d.createObjectStore('files', { keyPath: 'id' }); if (!d.objectStoreNames.contains('edits')) d.createObjectStore('edits', { keyPath: 'id' }); };
      r.onsuccess = () => res(r.result); r.onerror = () => { dbp = null; rej(r.error); };
    });
    return dbp;
  }
  async function req(store, mode, fn) {
    const d = await idb();
    return new Promise((res, rej) => { const t = d.transaction(store, mode); const q = fn(t.objectStore(store)); t.oncomplete = () => res(q ? q.result : undefined); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  }
  const dbAll = (s) => req(s, 'readonly', (o) => o.getAll()).catch(() => []);
  const dbGet = (s, id) => req(s, 'readonly', (o) => o.get(id)).catch(() => null);
  const dbPut = (s, v) => req(s, 'readwrite', (o) => o.put(v));
  const dbDel = (s, id) => req(s, 'readwrite', (o) => o.delete(id)).catch(() => {});

  /* ---------- 音高检测：YIN（差分函数用 FFT 计算）。整个函数会被转成字符串放进 Worker ---------- */
  function yinCore(x, sr, hop, fmin, fmax, prog) {
    const tauMax = Math.ceil(sr / fmin), tauMin = Math.max(2, Math.floor(sr / fmax));
    let W = 64; while (W < tauMax) W <<= 1;
    const L = W + tauMax + 2;
    let N = 64; while (N < L) N <<= 1;
    const n = x.length < L ? 0 : Math.floor((x.length - L) / hop) + 1;
    const f0 = new Float32Array(n), conf = new Float32Array(n), rms = new Float32Array(n);
    const cs = new Float64Array(x.length + 1);
    for (let i = 0; i < x.length; i++) cs[i + 1] = cs[i] + x[i] * x[i];
    const bits = Math.round(Math.log2(N)), rev = new Uint32Array(N);
    for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
    const cosT = new Float64Array(N / 2), sinT = new Float64Array(N / 2);
    for (let k = 0; k < N / 2; k++) { cosT[k] = Math.cos(2 * Math.PI * k / N); sinT[k] = Math.sin(2 * Math.PI * k / N); }
    const fft = (re, im, inv) => {
      for (let i = 0; i < N; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
      for (let len = 2; len <= N; len <<= 1) {
        const half = len >> 1, step = N / len;
        for (let i = 0; i < N; i += len) {
          for (let k = 0; k < half; k++) {
            const wr = cosT[k * step], wi = inv ? sinT[k * step] : -sinT[k * step];
            const a = i + k, b = a + half, tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
            re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
    };
    const re = new Float64Array(N), im = new Float64Array(N), cr = new Float64Array(N), ci = new Float64Array(N), d = new Float64Array(tauMax + 2);
    for (let f = 0; f < n; f++) {
      const t = f * hop;
      // 一次复数 FFT 同时算两个实信号：实部 = 前 W 个样本，虚部 = 前 L 个样本
      for (let j = 0; j < N; j++) { re[j] = j < W ? x[t + j] : 0; im[j] = j < L ? x[t + j] : 0; }
      fft(re, im, false);
      for (let k = 0; k <= N / 2; k++) {
        const m = (N - k) & (N - 1);
        const a = re[k], b = im[k], c = re[m], dd = im[m];
        let Ar = (a + c) / 2, Ai = (b - dd) / 2, Br = (b + dd) / 2, Bi = (c - a) / 2;
        cr[k] = Ar * Br + Ai * Bi; ci[k] = Ar * Bi - Ai * Br;
        if (m !== k) {
          Ar = (c + a) / 2; Ai = (dd - b) / 2; Br = (dd + b) / 2; Bi = (a - c) / 2;
          cr[m] = Ar * Br + Ai * Bi; ci[m] = Ar * Bi - Ai * Br;
        }
      }
      fft(cr, ci, true); // cr[tau]/N = Σ x[j]·x[j+tau]
      const E0 = cs[t + W] - cs[t];
      rms[f] = Math.sqrt(E0 / W);
      let run = 0, best = -1;
      d[0] = 1;
      for (let tau = 1; tau <= tauMax + 1; tau++) {
        const dv = E0 + (cs[t + tau + W] - cs[t + tau]) - 2 * cr[tau] / N;
        run += dv;
        d[tau] = run > 0 ? dv * tau / run : 1;
      }
      for (let tau = tauMin; tau <= tauMax; tau++) {
        if (d[tau] < 0.15) { while (tau + 1 <= tauMax && d[tau + 1] < d[tau]) tau++; best = tau; break; }
      }
      if (best < 0) { let mv = Infinity; for (let tau = tauMin; tau <= tauMax; tau++) if (d[tau] < mv) { mv = d[tau]; best = tau; } }
      let tp = best;
      if (best > 1 && best <= tauMax) { const y0 = d[best - 1], y1 = d[best], y2 = d[best + 1], den = y0 - 2 * y1 + y2; if (Math.abs(den) > 1e-12) tp = best + 0.5 * (y0 - y2) / den; }
      f0[f] = sr / tp; conf[f] = Math.max(0, Math.min(1, 1 - d[best]));
      if (prog && f % 400 === 0) prog(f / n);
    }
    return { f0, conf, rms, hop, W, sr, n };
  }
  function workerMain() {
    self.onmessage = (e) => {
      const q = e.data;
      const r = yinCore(q.x, q.sr, q.hop, q.fmin, q.fmax, (p) => self.postMessage({ p }));
      self.postMessage({ r }, [r.f0.buffer, r.conf.buffer, r.rms.buffer]);
    };
  }
  function runYin(x, sr, hop, fmin, fmax, prog) {
    const local = (res, rej) => setTimeout(() => { try { res(yinCore(x, sr, hop, fmin, fmax, prog)); } catch (er) { rej(er); } }, 30);
    return new Promise((res, rej) => {
      let w = null, url = null;
      try {
        url = URL.createObjectURL(new Blob([yinCore.toString() + '\n(' + workerMain.toString() + ')();'], { type: 'application/javascript' }));
        w = new Worker(url);
      } catch (e) { w = null; }
      if (!w) { local(res, rej); return; }
      w.onmessage = (e) => {
        if (e.data.p != null) { prog(e.data.p); return; }
        w.terminate(); URL.revokeObjectURL(url); res(e.data.r);
      };
      w.onerror = (e) => { e.preventDefault(); w.terminate(); URL.revokeObjectURL(url); local(res, rej); };
      w.postMessage({ x, sr, hop, fmin, fmax });
    });
  }

  /* ---------- 状态 ---------- */
  let active = false, cur = null, origBuf = null, renBuf = null, O = [], R = [];
  let ana = null, nF = 0, T = null, cv = null, slow = null, D = null, G = null;
  let notes = [], key = '', undoS = [], redoS = [];
  const sel = new Set();
  let ranges = [], renderTimer = 0, saveTimer = 0, dirty = true, raf = 0, statusTimer = 0;
  const V = { t0: 0, pps: 120, rowH: 26, top: 72 };
  let cnv = null, cssW = 0, cssH = 0;
  const KW = 78, RH = 30;

  const ft = (i) => (i * ana.hop + ana.W / 2) / ana.sr;
  const frameAt = (t) => (t * ana.sr - ana.W / 2) / ana.hop;
  const hopSec = () => ana.hop / ana.sr;
  const dur = () => (origBuf ? origBuf.duration : 0);
  const targetC = (n) => n.C + n.cc * (n.tgt - n.C) + n.shift;
  const sgn = (v) => (v > 0 ? '+' : v < 0 ? '−' : '±') + Math.abs(v);
  function fmt(t) { if (!isFinite(t)) return '-'; const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(2); }
  function status(msg) { const el = $('peStatus'); el.textContent = msg; clearTimeout(statusTimer); statusTimer = setTimeout(() => { el.textContent = ''; }, 3000); }
  function busy(msg) { const b = $('peBusy'); b.textContent = msg || ''; b.classList.toggle('on', !!msg); }

  /* ---------- 调与音名 ---------- */
  function flatKey() { if (!key) return null; const [r, m] = key.split(':'); const maj = m === 'major' ? +r : (+r + 3) % 12; return [5, 10, 3, 8, 1, 6].includes(maj); }
  function nameOf(midi) { const fk = flatKey(); const arr = fk == null ? N_MIX : fk ? N_FLAT : N_SHARP; return arr[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1); }
  function inScale(m) { if (!key) return false; const [r, md] = key.split(':'); return SCALES[md].includes((((m - +r) % 12) + 12) % 12); }
  function snapTarget(c) {
    if (pref.snap === 'scale' && key) {
      const m0 = Math.round(c / 100); let best = m0, bd = Infinity;
      for (let m = m0 - 2; m <= m0 + 2; m++) if (inScale(m) && Math.abs(m * 100 - c) < bd) { bd = Math.abs(m * 100 - c); best = m; }
      return best * 100;
    }
    return Math.round(c / 100) * 100;
  }
  function detectKey() {
    const h = new Array(12).fill(0);
    notes.forEach((n) => { if (!n.mute) h[((Math.round(targetC(n) / 100) % 12) + 12) % 12] += n.e - n.s; });
    if (!h.some((v) => v > 0)) return '';
    const MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
    const corr = (a, b) => { const ma = a.reduce((s, v) => s + v, 0) / 12, mb = b.reduce((s, v) => s + v, 0) / 12; let n = 0, da = 0, db = 0; for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return n / Math.sqrt(da * db || 1); };
    let best = -2, bk = '';
    for (let r = 0; r < 12; r++) {
      const rot = (p) => p.map((_, i) => p[((i - r) % 12 + 12) % 12]);
      const a = corr(h, rot(MAJ)), b = corr(h, rot(MIN));
      if (a > best) { best = a; bk = r + ':major'; }
      if (b > best) { best = b; bk = r + ':minor'; }
    }
    return bk;
  }

  /* ---------- 音高曲线整理与音符分割 ---------- */
  function buildTrack() {
    const n = nF, cents = new Float32Array(n), voiced = new Uint8Array(n), db = new Float32Array(n), amp = new Float32Array(n);
    let mx = 1e-9; for (let i = 0; i < n; i++) if (ana.rms[i] > mx) mx = ana.rms[i];
    for (let i = 0; i < n; i++) {
      const r = ana.rms[i] / mx; db[i] = 20 * Math.log10(r + 1e-9); amp[i] = Math.sqrt(r);
      const c = 1200 * Math.log2(ana.f0[i] / 440) + 6900; cents[i] = c;
      voiced[i] = (ana.conf[i] >= 0.7 && db[i] > -42 && isFinite(c)) ? 1 : 0;
    }
    // 八度错误：与前后 ±4 帧的中位数比较，差一个八度左右的折回；孤立的离群点视为无音高
    const fixd = cents.slice(), tmp = [];
    for (let i = 0; i < n; i++) {
      if (!voiced[i]) continue;
      tmp.length = 0;
      for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) if (voiced[j]) tmp.push(cents[j]);
      if (tmp.length < 5) continue;
      tmp.sort((a, b) => a - b);
      const med = tmp[tmp.length >> 1];
      let c = cents[i]; const k = Math.round((med - c) / 1200); if (k) c += 1200 * k;
      if (Math.abs(c - med) > 350) {
        const near = (j) => j >= 0 && j < n && voiced[j] && Math.abs(cents[j] - cents[i]) < 100;
        if (!near(i - 1) && !near(i + 1)) voiced[i] = 0;
      } else fixd[i] = c;
    }
    return { cents: fixd, voiced, db, amp };
  }
  function centerOf(s, e) {
    const a = s + Math.floor((e - s) * 0.15), b = e - Math.floor((e - s) * 0.15), arr = [];
    for (let i = a; i < b; i++) if (T.voiced[i]) arr.push(T.cents[i]);
    if (!arr.length) for (let i = s; i < e; i++) if (T.voiced[i]) arr.push(T.cents[i]);
    if (!arr.length) return 6000;
    arr.sort((x, y) => x - y);
    return Math.round(arr[arr.length >> 1] * 10) / 10;
  }
  function segment() {
    const [, onDb, jump] = SENS[pref.sens] || SENS.mid;
    const c = T.cents, v = T.voiced, db = T.db, n = nF;
    const sm = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      if (!v[i]) { sm[i] = NaN; continue; }
      let s = 0, k = 0;
      for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) if (v[j] && Math.abs(c[j] - c[i]) < 300) { s += c[j]; k++; }
      sm[i] = s / k;
    }
    const out = []; let cur_ = null, gap = 0, devAt = -1, sum = 0, cnt = 0;
    const acc = (j) => { if (v[j] && j - cur_.s >= 2) { sum += sm[j]; cnt++; } };
    const open = (i) => { cur_ = { s: i }; sum = 0; cnt = 0; gap = 0; devAt = -1; };
    const close = (e) => { if (cur_ && e - cur_.s >= 8) { cur_.e = e; out.push(cur_); } cur_ = null; };
    for (let i = 0; i < n; i++) {
      if (!v[i]) { if (cur_ && ++gap > 4) close(i - gap + 1); continue; }
      if (!cur_) { open(i); continue; }
      if (gap > 0) { const g = gap; gap = 0; if (cnt && Math.abs(sm[i] - sum / cnt) > jump) { close(i - g); open(i); continue; } }
      // 起音：同一个音重复弹时，靠音量突增拆开
      if (i - cur_.s >= 10) {
        let lo = Infinity, jm = -1;
        for (let j = i - 8; j < i; j++) if (db[j] < lo) { lo = db[j]; jm = j; }
        if (db[i] - lo > onDb && db[i] > db[i - 1] && jm - cur_.s >= 8) { close(jm); open(jm); for (let j = jm; j <= i; j++) acc(j); continue; }
      }
      // 音高跳变：平滑曲线偏离当前音的平均音高持续 25ms 以上
      const ref = cnt ? sum / cnt : sm[i];
      if (i - cur_.s >= 6 && Math.abs(sm[i] - ref) > jump) {
        if (devAt < 0) devAt = i;
        if (i - devAt >= 5) { const st = devAt; close(st); open(st); for (let j = st; j <= i; j++) acc(j); }
      } else { devAt = -1; acc(i); }
    }
    if (cur_) close(n - gap);
    return out.map((nt) => { nt.C = centerOf(nt.s, nt.e); return Object.assign(nt, { shift: 0, cc: 0, tgt: nt.C, dc: 0, mod: 1, gain: 0, mute: false }); });
  }
  /* 音符内的连续音高曲线（无音高的帧插值）与慢变化曲线（±150ms 均值，用来区分漂移与颤音） */
  function noteCurves(nt) {
    const { s, e, C } = nt;
    let last = -1;
    for (let i = s; i < e; i++) {
      if (!(T.voiced[i] && Math.abs(T.cents[i] - C) < 700)) continue;
      if (last < 0) { for (let j = s; j < i; j++) cv[j] = T.cents[i]; } else if (last < i - 1) { const a = cv[last], b = T.cents[i]; for (let j = last + 1; j < i; j++) cv[j] = a + (b - a) * (j - last) / (i - last); }
      cv[i] = T.cents[i]; last = i;
    }
    if (last < 0) { for (let i = s; i < e; i++) cv[i] = C; } else for (let j = last + 1; j < e; j++) cv[j] = cv[last];
    const r = 30, pre = new Float64Array(e - s + 1);
    for (let i = s; i < e; i++) pre[i - s + 1] = pre[i - s] + cv[i];
    for (let i = s; i < e; i++) { const a = Math.max(s, i - r), b = Math.min(e, i + r + 1); slow[i] = (pre[b - s] - pre[a - s]) / (b - a); }
  }
  function allCurves() { cv.fill(NaN); slow.fill(NaN); notes.forEach(noteCurves); }
  function setAna(a) {
    ana = a; nF = a.n; T = buildTrack();
    cv = new Float32Array(nF); slow = new Float32Array(nF); D = new Float32Array(nF); G = new Float32Array(nF);
  }
  /* 每帧的目标音高偏移 D（音分）与音量 G */
  function curves() {
    D.fill(0); G.fill(1);
    for (const nt of notes) {
      const tc = targetC(nt), ident = Math.abs(tc - nt.C) < 0.01 && nt.dc === 0 && nt.mod === 1;
      const g = nt.mute ? 0 : Math.pow(10, nt.gain / 20);
      for (let i = nt.s; i < nt.e; i++) {
        if (g !== 1) G[i] = g;
        if (ident) continue;
        const sl = slow[i], c = cv[i];
        const tgt = tc + (1 - nt.dc) * (sl - nt.C) + nt.mod * (c - sl);
        const w = Math.min(1, (i - nt.s + 1) / 4, (nt.e - i) / 4);
        D[i] = (tgt - c) * w;
      }
    }
  }

  /* ---------- 重新合成（TD-PSOLA，按时间保持不变） ---------- */
  function interpF(arr, ff) {
    const n = arr.length; if (ff <= 0) return arr[0]; if (ff >= n - 1) return arr[n - 1];
    const i = Math.floor(ff), a = ff - i; return arr[i] + (arr[i + 1] - arr[i]) * a;
  }
  function smpOfFrame(i) { return Math.round(ft(i) * origBuf.sampleRate); }
  function calcRanges() {
    const out = []; let st = -1, lastOn = -1e9;
    for (let i = 0; i < nF; i++) {
      if (D[i] !== 0 || G[i] !== 1) {
        if (st < 0) st = i; else if (i - lastOn > 20) { out.push([st, lastOn]); st = i; }
        lastOn = i;
      }
    }
    if (st >= 0) out.push([st, lastOn]);
    const len = origBuf.length;
    return out.map(([a, b]) => [Math.max(0, smpOfFrame(a - 10)), Math.min(len, smpOfFrame(b + 11))]).filter(([a, b]) => b - a > 16);
  }
  function renderRange(A, B) {
    const sr = origBuf.sampleRate, nc = O.length, len = origBuf.length, n = B - A;
    const fOf = (smp) => (smp / sr * ana.sr - ana.W / 2) / ana.hop;
    const fa = Math.max(0, Math.floor(fOf(A))), fb = Math.min(nF - 1, Math.ceil(fOf(B)));
    let shift = false, gain = false;
    for (let i = fa; i <= fb; i++) { if (D[i] !== 0) shift = true; if (G[i] !== 1) gain = true; }
    const out = [];
    if (!shift) { for (let c = 0; c < nc; c++) out.push(O[c].subarray(A, B)); }
    else {
      for (let c = 0; c < nc; c++) out.push(new Float32Array(n));
      const minP = Math.round(sr / 2000), maxP = Math.round(sr * 0.03), unv = Math.round(sr * 0.005);
      const pad = maxP * 2, lo = Math.max(0, A - pad), hi = Math.min(len, B + pad);
      // 低通后的单声道信号，用来把基音标记对齐到每个周期的波峰
      const lp = new Float32Array(hi - lo), al = 1 - Math.exp(-2 * Math.PI * 900 / sr); let y = 0;
      for (let i = lo; i < hi; i++) { let s = 0; for (let c = 0; c < nc; c++) s += O[c][i]; y += al * (s / nc - y); lp[i - lo] = y; }
      const marks = []; let m = A;
      for (;;) {
        marks.push(m); if (m >= B) break;
        const cvv = interpF(cv, fOf(m));
        let P = isFinite(cvv) ? sr / (440 * Math.pow(2, (cvv - 6900) / 1200)) : unv;
        P = clamp(P, minP, maxP);
        let nx = Math.round(m + P);
        if (isFinite(cvv)) {
          const r = Math.max(1, Math.round(P * 0.12)); let best = -Infinity, bi = nx;
          for (let j = nx - r; j <= nx + r; j++) { const k = j - lo; if (k >= 0 && k < lp.length && lp[k] > best) { best = lp[k]; bi = j; } }
          nx = bi;
        }
        if (nx < m + P * 0.5) nx = Math.round(m + P);
        m = nx;
      }
      marks.push(m + unv);
      const base = A - pad, Wn = n + pad * 2, acc = [], ws = new Float32Array(Wn);
      for (let c = 0; c < nc; c++) acc.push(new Float32Array(Wn));
      let ts = marks[0], k = 0; const K = marks.length;
      while (ts < B) {
        while (k + 2 < K && Math.abs(marks[k + 1] - ts) <= Math.abs(marks[k] - ts)) k++;
        const am = marks[k], Pr = marks[k + 1] - am, Pl = k > 0 ? am - marks[k - 1] : Pr;
        const r = Math.pow(2, interpF(D, fOf(ts)) / 1200), t0 = Math.round(ts);
        for (let j = -Pl; j < Pr; j++) {
          const src = am + j, dst = t0 + j - base;
          if (src < 0 || src >= len || dst < 0 || dst >= Wn) continue;
          const w = j < 0 ? Math.sin(Math.PI / 2 * (j + Pl) / Pl) ** 2 : Math.cos(Math.PI / 2 * j / Pr) ** 2;
          ws[dst] += w;
          for (let c = 0; c < nc; c++) acc[c][dst] += w * O[c][src];
        }
        if (Math.abs(r - 1) < 1e-4) { const off = ts - am; ts = marks[k + 1] + (Math.abs(off) < 0.5 ? 0 : off * 0.5); } // 不变调处逐渐回到原始相位
        else ts += Pr / r;
      }
      for (let c = 0; c < nc; c++) { const a = acc[c], o = out[c]; for (let i = 0; i < n; i++) { const q = ws[i + A - base]; o[i] = a[i + A - base] / (q > 1 ? q : 1); } }
    }
    let gArr = null;
    if (gain) { gArr = new Float32Array(n); for (let i = 0; i < n; i++) gArr[i] = interpF(G, fOf(A + i)); }
    const xf = Math.max(1, Math.min(Math.round(sr * 0.004), n >> 2));
    for (let c = 0; c < nc; c++) {
      const o = out[c], src = O[c], dst = R[c];
      for (let i = 0; i < n; i++) {
        let v = gArr ? o[i] * gArr[i] : o[i];
        if (i < xf) { const w = i / xf; v = src[A + i] * (1 - w) + v * w; } else if (i >= n - xf) { const w = (n - 1 - i) / xf; v = src[A + i] * (1 - w) + v * w; }
        dst[A + i] = v;
      }
    }
  }
  function doRender() {
    clearTimeout(renderTimer); renderTimer = 0;
    if (!origBuf || !ana) return;
    curves();
    const nr = calcRanges();
    for (let c = 0; c < O.length; c++) R[c] = renBuf.getChannelData(c);
    ranges.forEach(([a, b]) => { for (let c = 0; c < O.length; c++) R[c].set(O[c].subarray(a, b), a); });
    nr.forEach(([a, b]) => renderRange(a, b));
    ranges = nr;
    if (src && !bypass) play(pos());
  }
  const scheduleRender = () => { clearTimeout(renderTimer); renderTimer = setTimeout(doRender, 150); };

  /* ---------- 播放 ---------- */
  let src = null, aud = null, playT0 = 0, playOff = 0, bypass = false, loopOn = false, outG = null;
  const actx = () => SRBandAudio.getCtx();
  function outNode() { if (!outG) { outG = actx().createGain(); outG.connect(actx().destination); } return outG; }
  function loopRange() {
    if (!loopOn || !sel.size) return null;
    let a = Infinity, b = 0; sel.forEach((n) => { a = Math.min(a, ft(n.s)); b = Math.max(b, ft(n.e)); });
    return [Math.max(0, a - 0.05), Math.min(dur(), b + 0.05)];
  }
  function pos() {
    if (!src) return playOff;
    let p = actx().currentTime - playT0;
    if (src.loop) { const L = src.loopEnd - src.loopStart; if (p >= src.loopEnd && L > 0) p = src.loopStart + ((p - src.loopStart) % L); }
    return Math.min(p, dur());
  }
  function stopAud() { if (aud) { try { aud.stop(); } catch (e) { /* */ } aud = null; } }
  function play(from) {
    stopAud();
    const c = actx();
    if (src) { src.onended = null; try { src.stop(); } catch (e) { /* */ } src = null; }
    const s = c.createBufferSource(); s.buffer = bypass ? origBuf : renBuf; s.connect(outNode());
    const lr = loopRange();
    if (lr) { s.loop = true; s.loopStart = lr[0]; s.loopEnd = lr[1]; if (from < lr[0] || from >= lr[1]) from = lr[0]; }
    from = clamp(from, 0, Math.max(0, dur() - 0.01));
    s.start(0, from); playT0 = c.currentTime - from; src = s;
    s.onended = () => { if (src === s) { src = null; playOff = 0; uiPlay(); dirty = true; } };
    uiPlay(); dirty = true;
  }
  function stop() { if (!src) return; playOff = pos(); src.onended = null; try { src.stop(); } catch (e) { /* */ } src = null; uiPlay(); dirty = true; }
  function togglePlay() { if (!origBuf) return; if (src) stop(); else { if (renderTimer) doRender(); play(playOff); } }
  function audition(nt) {
    if (src || !origBuf) return;
    if (renderTimer) doRender();
    stopAud();
    const c = actx(), s = c.createBufferSource(); s.buffer = bypass ? origBuf : renBuf; s.connect(outNode());
    const a = ft(nt.s), b = ft(nt.e); s.start(0, Math.max(0, a - 0.01), Math.min(3, b - a + 0.06)); aud = s;
  }
  function seek(t) { playOff = clamp(t, 0, dur()); if (src) play(playOff); $('peNow').textContent = fmt(playOff); dirty = true; }
  function uiPlay() { $('pePlay').textContent = src ? '⏸ 暂停' : '▶ 播放'; }
  function refTone(m) { if (typeof SRAudio !== 'undefined') SRAudio.previewNote(m, pref.refInst); }

  /* ---------- 绘制 ---------- */
  let C = {};
  function readColors() {
    const cs = getComputedStyle($('pitch'));
    ['bg', 'rowB', 'line', 'lineC', 'scale', 'tonic', 'blob', 'blobSel', 'blobTxt', 'blobSelTxt', 'halo', 'muted', 'curve', 'ghost', 'head', 'ruler', 'rulerTxt', 'keyW', 'keyB', 'keyTxt', 'keyBTxt', 'band', 'selRect']
      .forEach((k) => { C[k] = cs.getPropertyValue('--pe-' + k).trim(); });
  }
  function fitCanvas() {
    const r = cnv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    cssW = r.width; cssH = r.height;
    const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
    if (w && h && (cnv.width !== w || cnv.height !== h)) { cnv.width = w; cnv.height = h; }
    return dpr;
  }
  const xOf = (t) => KW + (t - V.t0) * V.pps, tOf = (x) => V.t0 + (x - KW) / V.pps;
  const yOf = (m) => RH + (V.top - m) * V.rowH, mOf = (y) => V.top - (y - RH) / V.rowH;
  function clampView() {
    V.pps = clamp(V.pps, 4, 3000); V.rowH = clamp(V.rowH, 8, 96);
    V.t0 = clamp(V.t0, 0, Math.max(0, dur() - (cssW - KW) / V.pps * 0.5));
    const rows = (cssH - RH) / V.rowH;
    V.top = clamp(V.top, 20 + rows, 112);
  }
  function blobPath(g, nt, yc) {
    const stepF = Math.max(1, Math.floor(2 / (V.pps * hopSec()))), pts = [];
    for (let i = nt.s; i < nt.e; i += stepF) pts.push(i);
    if (pts[pts.length - 1] !== nt.e - 1) pts.push(nt.e - 1);
    const h = (i) => Math.max(1.5, V.rowH * (0.16 + 0.32 * T.amp[i]) * Math.min(1, (i - nt.s + 1) / 3, (nt.e - i) / 3));
    g.beginPath();
    pts.forEach((i, k) => { const x = xOf(ft(i)), y = yc - h(i); if (k) g.lineTo(x, y); else g.moveTo(x, y); });
    for (let k = pts.length - 1; k >= 0; k--) { const i = pts[k]; g.lineTo(xOf(ft(i)), yc + h(i)); }
    g.closePath();
  }
  function timeStep() { return [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120].find((s) => s * V.pps >= 80) || 120; }
  function fmtT(t, st) { const m = Math.floor(t / 60), s = t - m * 60; return m + ':' + (s < 10 ? '0' : '') + (st < 1 ? s.toFixed(1) : Math.round(s)); }
  let band = null;
  function draw() {
    if (!active || !cnv) return;
    const dpr = fitCanvas(), g = cnv.getContext('2d');
    if (!cssW || !cssH) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.bg; g.fillRect(0, 0, cssW, cssH);
    if (!origBuf || !ana) return;
    clampView();
    const mTop = Math.ceil(V.top + 0.5), mBot = Math.floor(mOf(cssH) - 0.5), tonic = key ? +key.split(':')[0] : -1;
    for (let m = mBot; m <= mTop; m++) {
      const y = yOf(m + 0.5), pc = ((m % 12) + 12) % 12;
      if ([1, 3, 6, 8, 10].includes(pc)) { g.fillStyle = C.rowB; g.fillRect(KW, y, cssW - KW, V.rowH); }
      if (key && inScale(m)) { g.fillStyle = pc === tonic ? C.tonic : C.scale; g.fillRect(KW, y, cssW - KW, V.rowH); }
      g.fillStyle = pc === 0 ? C.lineC : C.line; g.fillRect(KW, Math.round(yOf(m - 0.5)), cssW - KW, pc === 0 ? 1.5 : 1);
    }
    const st = timeStep(), tA = tOf(KW), tB = tOf(cssW);
    g.fillStyle = C.line;
    for (let t = Math.ceil(tA / st) * st; t <= tB; t += st) g.fillRect(Math.round(xOf(t)), RH, 1, cssH - RH);
    const lr = loopRange();
    if (lr) { g.fillStyle = C.band; g.fillRect(xOf(lr[0]), RH, xOf(lr[1]) - xOf(lr[0]), cssH - RH); }

    const fS = +pref.font, labels = [];
    g.save(); g.beginPath(); g.rect(KW, RH, cssW - KW, cssH - RH); g.clip();
    const stepF = Math.max(1, Math.floor(2 / (V.pps * hopSec())));
    for (const nt of notes) {
      const xa = xOf(ft(nt.s)), xb = xOf(ft(nt.e)); if (xb < KW || xa > cssW) continue;
      const tc = targetC(nt), yc = yOf(tc / 100); if (yc < RH - V.rowH * 3 || yc > cssH + V.rowH * 3) continue;
      const isSel = sel.has(nt);
      if (Math.abs(tc - nt.C) >= 30) { blobPath(g, nt, yOf(nt.C / 100)); g.setLineDash([4, 3]); g.strokeStyle = C.ghost; g.lineWidth = 1; g.stroke(); g.setLineDash([]); }
      blobPath(g, nt, yc);
      if (nt.mute) { g.setLineDash([5, 3]); g.strokeStyle = C.muted; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]); }
      else { g.fillStyle = isSel ? C.blobSel : C.blob; g.fill(); }
      if (isSel) { g.strokeStyle = C.selRect; g.lineWidth = 1.5; g.stroke(); }
      // 音高曲线：按编辑后的目标画（不含起止处的过渡斜坡）；离音符中心太远的起音 / 滑入部分断开不画
      const ident = Math.abs(tc - nt.C) < 0.01 && nt.dc === 0 && nt.mod === 1;
      g.beginPath(); let pen = false;
      for (let i = nt.s; i < nt.e; i += stepF) {
        const c = ident ? cv[i] : tc + (1 - nt.dc) * (slow[i] - nt.C) + nt.mod * (cv[i] - slow[i]);
        if (!isFinite(c) || Math.abs(c - tc) > 180) { pen = false; continue; }
        const x = xOf(ft(i)), y = yOf(c / 100);
        if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
      }
      g.strokeStyle = C.curve; g.lineWidth = 1.5; g.stroke();
      labels.push([nt, xa, yc, tc, isSel]);
    }
    // 音名最后画，带描边，避免被相邻音符块盖住
    const font = `bold ${fS}px "Segoe UI","Microsoft YaHei",sans-serif`, font2 = `bold ${Math.round(fS * 0.5)}px Consolas,monospace`;
    g.font = font; g.textBaseline = 'middle'; g.lineJoin = 'round';
    let lastR = -1e9, lastY = 0;
    if (fS > 0) for (const [nt, xa, yc, tc, isSel] of labels) {
      const mid = Math.round(tc / 100), nm = nameOf(mid), dev = Math.round(tc - mid * 100);
      const x = Math.max(xa + 4, KW + 4);
      if (x < lastR + 6 && Math.abs(yc - lastY) < fS * 1.1) continue;
      g.font = font;
      const tw = g.measureText(nm).width;
      g.lineWidth = Math.max(3, fS / 6); g.strokeStyle = C.halo; g.strokeText(nm, x, yc);
      g.fillStyle = nt.mute ? C.muted : (isSel ? C.blobSelTxt : C.blobTxt); g.fillText(nm, x, yc);
      let r = x + tw;
      if (pref.cents && Math.abs(dev) >= 1) {
        g.font = font2; const s2 = (dev > 0 ? '+' : '−') + Math.abs(dev), yy = yc - fS * 0.22;
        g.lineWidth = 3; g.strokeText(s2, r + 3, yy); g.fillText(s2, r + 3, yy); r += 3 + g.measureText(s2).width;
      }
      lastR = r; lastY = yc;
    }
    g.restore();
    if (band) {
      g.strokeStyle = C.selRect; g.lineWidth = 1; g.setLineDash([4, 3]);
      g.strokeRect(Math.min(band.x0, band.x1) + 0.5, Math.min(band.y0, band.y1) + 0.5, Math.abs(band.x1 - band.x0), Math.abs(band.y1 - band.y0)); g.setLineDash([]);
    }
    // 标尺
    g.fillStyle = C.ruler; g.fillRect(KW, 0, cssW - KW, RH);
    if (lr) { g.fillStyle = C.selRect; g.fillRect(xOf(lr[0]), RH - 4, xOf(lr[1]) - xOf(lr[0]), 4); }
    g.font = '12px Consolas,monospace'; g.textBaseline = 'middle';
    for (let t = Math.ceil(tA / st) * st; t <= tB; t += st) { const x = Math.round(xOf(t)); g.fillStyle = C.rulerTxt; g.fillRect(x, RH - 8, 1, 8); g.fillText(fmtT(t, st), x + 4, RH / 2 - 2); }
    // 播放头
    const px = xOf(pos());
    if (px >= KW && px <= cssW) {
      g.fillStyle = C.head; g.fillRect(Math.round(px) - 1, RH, 2, cssH - RH);
      g.beginPath(); g.moveTo(px - 7, RH - 12); g.lineTo(px + 7, RH - 12); g.lineTo(px, RH); g.closePath(); g.fill();
    }
    // 琴键与音名
    const fk = clamp(V.rowH * 0.62, 10, 20);
    for (let m = mBot; m <= mTop; m++) {
      const y = yOf(m + 0.5), pc = ((m % 12) + 12) % 12, black = [1, 3, 6, 8, 10].includes(pc);
      if (y > cssH || y + V.rowH < RH) continue;
      g.fillStyle = black ? C.keyB : C.keyW; g.fillRect(0, Math.max(RH, y), KW - 1, V.rowH);
      g.fillStyle = C.line; g.fillRect(0, Math.round(y + V.rowH), KW - 1, 1);
      if (V.rowH >= 12 || pc === 0) {
        g.font = `${pc === 0 ? 'bold ' : ''}${fk}px "Segoe UI","Microsoft YaHei",sans-serif`; g.textAlign = 'right';
        g.fillStyle = black ? C.keyBTxt : C.keyTxt; g.fillText(nameOf(m), KW - 8, y + V.rowH / 2); g.textAlign = 'left';
      }
    }
    g.fillStyle = C.ruler; g.fillRect(0, 0, KW, RH);
    g.fillStyle = C.rulerTxt; g.font = '12px "Segoe UI","Microsoft YaHei",sans-serif';
    g.fillText(key ? KEYNAME(key) : '未设调', 8, RH / 2);
  }
  function KEYNAME(k) { const [r, m] = k.split(':'); return (m === 'major' ? KEY_MAJ : KEY_MIN)[+r] + ' ' + MODE_NAME[m]; }
  /* 概览条：全曲音符缩略图 + 当前视窗框；拖动视窗框 = 左右移动，点击其他位置 = 跳过去 */
  let ov = null, ovDrag = null;
  function drawOv() {
    if (!ov) return;
    const r = ov.getBoundingClientRect(), dpr = window.devicePixelRatio || 1, w = r.width, h = r.height;
    if (ov.width !== Math.round(w * dpr) || ov.height !== Math.round(h * dpr)) { ov.width = Math.round(w * dpr); ov.height = Math.round(h * dpr); }
    const g = ov.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.ruler; g.fillRect(0, 0, w, h);
    if (!origBuf || !ana || !notes.length) return;
    const D0 = dur(), X = (t) => t / D0 * w;
    let lo = Infinity, hi = -Infinity; notes.forEach((n) => { const m = targetC(n) / 100; lo = Math.min(lo, m); hi = Math.max(hi, m); });
    const sp = Math.max(6, hi - lo), Y = (m) => 4 + (hi - m) / sp * (h - 10);
    notes.forEach((n) => { g.fillStyle = n.mute ? C.muted : sel.has(n) ? C.blobSel : C.blob; g.fillRect(X(ft(n.s)), Y(targetC(n) / 100), Math.max(1.5, X(ft(n.e)) - X(ft(n.s))), 3); });
    const a = X(V.t0), b = X(V.t0 + (cssW - KW) / V.pps);
    g.fillStyle = C.band; g.fillRect(a, 0, b - a, h);
    g.strokeStyle = C.selRect; g.lineWidth = 2; g.strokeRect(a + 1, 1, Math.max(4, b - a - 2), h - 2);
    g.fillStyle = C.head; g.fillRect(X(pos()), 0, 1.5, h);
  }
  function bindOv() {
    ov = $('peOv');
    const tAt = (e) => { const r = ov.getBoundingClientRect(); return (e.clientX - r.left) / r.width * dur(); };
    ov.addEventListener('pointerdown', (e) => {
      if (!ana) return;
      try { ov.setPointerCapture(e.pointerId); } catch (er) { /* */ }
      const t = tAt(e), span = (cssW - KW) / V.pps;
      if (t < V.t0 || t > V.t0 + span) V.t0 = t - span / 2; // 点在框外：先把框移过去
      ovDrag = { x0: e.clientX, t0: V.t0 }; dirty = true; e.preventDefault();
    });
    ov.addEventListener('pointermove', (e) => {
      if (!ovDrag) return;
      const r = ov.getBoundingClientRect();
      V.t0 = ovDrag.t0 + (e.clientX - ovDrag.x0) / r.width * dur(); dirty = true;
    });
    const up = () => { ovDrag = null; };
    ov.addEventListener('pointerup', up); ov.addEventListener('pointercancel', up);
    ov.addEventListener('wheel', (e) => { if (!ana) return; e.preventDefault(); V.t0 += (e.deltaY + e.deltaX) / V.pps * 0.8; dirty = true; }, { passive: false });
  }
  function tick() {
    raf = 0; if (!active) return;
    if (src) {
      const p = pos(); $('peNow').textContent = fmt(p);
      if (pref.follow) { const x = xOf(p); if (x > cssW - 40 || x < KW) V.t0 = p - (cssW - KW) * 0.08 / V.pps; }
      dirty = true;
    }
    if (dirty) { dirty = false; draw(); drawOv(); }
    raf = requestAnimationFrame(tick);
  }
  function fitView(whole) {
    fitCanvas();
    V.t0 = 0;
    V.pps = whole ? (cssW - KW) / Math.max(1, dur()) : clamp((cssW - KW) / Math.max(1, Math.min(dur(), 12)), 20, 400);
    if (!notes.length) { V.rowH = 26; V.top = 76; return; }
    let lo = Infinity, hi = -Infinity;
    notes.forEach((n) => { if (ft(n.s) > V.t0 + (cssW - KW) / V.pps && !whole) return; const m = targetC(n) / 100; lo = Math.min(lo, m); hi = Math.max(hi, m); });
    if (!isFinite(lo)) notes.forEach((n) => { const m = targetC(n) / 100; lo = Math.min(lo, m); hi = Math.max(hi, m); });
    const rows = Math.max(12, hi - lo + 5);
    V.rowH = clamp((cssH - RH) / rows, 16, 52);
    V.top = hi + 2.5 + Math.max(0, ((cssH - RH) / V.rowH - rows) / 2);
  }
  function ensureVisible(n) {
    const xa = xOf(ft(n.s)), xb = xOf(ft(n.e));
    if (xa < KW + 20 || xb > cssW - 20) V.t0 = Math.max(0, ft(n.s) - (cssW - KW) * 0.3 / V.pps);
    const y = yOf(targetC(n) / 100);
    if (y < RH + V.rowH || y > cssH - V.rowH) V.top = targetC(n) / 100 + (cssH - RH) / V.rowH / 2;
  }

  /* ---------- 编辑 ---------- */
  const snapshot = () => JSON.stringify(notes);
  function pushUndo(s) { undoS.push(s); if (undoS.length > 100) undoS.shift(); redoS.length = 0; }
  function afterEdit() { curves(); scheduleRender(); save(); inspector(); dirty = true; }
  function restoreSnap(s) { notes = JSON.parse(s); sel.clear(); allCurves(); afterEdit(); }
  function undo() { if (!undoS.length) return; redoS.push(snapshot()); restoreSnap(undoS.pop()); status('已撤销'); }
  function redo() { if (!redoS.length) return; undoS.push(snapshot()); restoreSnap(redoS.pop()); status('已重做'); }
  const targets = () => (sel.size ? [...sel] : notes.slice());
  function edit(fn, list) { const l = list || [...sel]; if (!l.length) { status('先选中音符'); return; } pushUndo(snapshot()); l.forEach(fn); afterEdit(); }
  function snapNote(n) { n.cc = 1; n.tgt = snapTarget(n.C); n.shift = Math.round(n.shift / 100) * 100; }
  function resetNote(n) { Object.assign(n, { shift: 0, cc: 0, tgt: n.C, dc: 0, mod: 1, gain: 0, mute: false }); }
  function toggleMute() { const l = [...sel]; if (!l.length) { status('先选中音符'); return; } const all = l.every((n) => n.mute); edit((n) => { n.mute = !all; }, l); }
  function splitAt(t) {
    const k = Math.round(frameAt(t)), nt = notes.find((n) => k > n.s + 3 && k < n.e - 3);
    if (!nt) { status('这里没有可拆分的音符（离音符两端太近也不能拆）'); return; }
    pushUndo(snapshot());
    const a = Object.assign({}, nt, { e: k }), b = Object.assign({}, nt, { s: k });
    [a, b].forEach((x) => { x.C = centerOf(x.s, x.e); x.tgt = x.cc ? snapTarget(x.C) : x.C; });
    notes.splice(notes.indexOf(nt), 1, a, b); noteCurves(a); noteCurves(b);
    sel.clear(); sel.add(b); afterEdit(); status('已拆分');
  }
  function splitHere() {
    const t = (mouse.inside && hit(mouse.x, mouse.y)) ? tOf(mouse.x) : pos();
    splitAt(t);
  }
  function merge() {
    const list = [...sel].sort((a, b) => a.s - b.s);
    if (list.length < 2) { status('先选中两个以上相邻的音符（Shift+点击多选）'); return; }
    const i0 = notes.indexOf(list[0]), i1 = notes.indexOf(list[list.length - 1]);
    if (i1 - i0 + 1 !== list.length) { status('只能合并相邻的音符'); return; }
    pushUndo(snapshot());
    const m = Object.assign({}, list[0], { e: list[list.length - 1].e }); m.C = centerOf(m.s, m.e); m.tgt = m.cc ? snapTarget(m.C) : m.C;
    notes.splice(i0, list.length, m); noteCurves(m);
    sel.clear(); sel.add(m); afterEdit(); status('已合并');
  }
  function stepSel(d) {
    if (!notes.length) return;
    let i;
    if (sel.size) { const l = [...sel].sort((a, b) => a.s - b.s); i = notes.indexOf(d > 0 ? l[l.length - 1] : l[0]) + d; }
    else { const p = pos(); i = notes.findIndex((n) => ft(n.e) > p); if (i < 0) i = notes.length - 1; }
    i = clamp(i, 0, notes.length - 1);
    sel.clear(); sel.add(notes[i]); ensureVisible(notes[i]);
    if (pref.audition) audition(notes[i]);
    inspector(); dirty = true;
  }
  function inspector() {
    const info = $('peInfo');
    if (!ana) { info.innerHTML = ''; return; }
    const list = [...sel].sort((a, b) => a.s - b.s), f = list[0] || notes[0];
    if (list.length === 1) {
      const tc = targetC(f), m = Math.round(tc / 100), dev = Math.round(tc - m * 100), om = Math.round(f.C / 100), od = Math.round(f.C - om * 100);
      info.innerHTML = `<div class="peBig">${nameOf(m)}</div><div>偏差 <b>${sgn(dev)}</b> 音分</div>` +
        (Math.abs(tc - f.C) >= 1 ? `<div class="solbl">原来 ${nameOf(om)} ${sgn(od)} 音分</div>` : '') +
        `<div class="solbl">${fmt(ft(f.s))} · 长 ${(ft(f.e) - ft(f.s)).toFixed(2)}s${f.mute ? ' · 已静音' : ''}</div>`;
    } else if (list.length) info.innerHTML = `<div class="peBig">${list.length}</div><div>个音符已选</div><div class="solbl">右边的调整作用于所选音符</div>`;
    else info.innerHTML = `<div class="peBig">${notes.length}</div><div>个音符</div><div class="solbl">未选音符时，右边的调整作用于全部音符</div>`;
    $('peScope').textContent = list.length ? `作用于所选 ${list.length} 个音符` : `作用于全部 ${notes.length} 个音符`;
    if (f) {
      $('peCC').value = Math.round(f.cc * 100); $('peCCv').textContent = Math.round(f.cc * 100) + '%';
      $('peDC').value = Math.round(f.dc * 100); $('peDCv').textContent = Math.round(f.dc * 100) + '%';
      $('peMod').value = Math.round(f.mod * 100); $('peModv').textContent = Math.round(f.mod * 100) + '%';
      $('peGain').value = f.gain; $('peGainv').textContent = (f.gain > 0 ? '+' : '') + f.gain + ' dB';
    }
    $('peUndo').disabled = !undoS.length; $('peRedo').disabled = !redoS.length;
  }

  /* ---------- 保存 ---------- */
  function save() { clearTimeout(saveTimer); saveTimer = setTimeout(flushSave, 600); }
  function flushSave() {
    clearTimeout(saveTimer); saveTimer = 0;
    if (!cur || !ana) return;
    dbPut('edits', { id: cur.id, ana, notes, key, opened: Date.now(), view: Object.assign({}, V) }).catch((e) => status('保存失败：' + e.message));
  }

  /* ---------- 检测 ---------- */
  async function detect(keepKey) {
    const [, fmin, fmax] = RANGES[pref.range] || RANGES.guitar;
    busy('正在准备分析…');
    const sr16 = 16000, oc = new OfflineAudioContext(1, Math.max(1, Math.ceil(origBuf.duration * sr16)), sr16);
    const s = oc.createBufferSource(); s.buffer = origBuf; s.connect(oc.destination); s.start();
    const mono = (await oc.startRendering()).getChannelData(0);
    const res = await runYin(mono, sr16, 80, fmin, fmax, (p) => busy('正在检测音高… ' + Math.round(p * 100) + '%'));
    setAna(Object.assign(res, { range: pref.range }));
    notes = segment(); allCurves();
    if (!keepKey || !key) key = detectKey();
    undoS = []; redoS = []; sel.clear();
  }

  /* ---------- 曲目库 ---------- */
  async function importFiles(files) {
    let last = null;
    for (const f of files) {
      const rec = { id: f.name + ':' + f.size, name: f.name, size: f.size, type: f.type, added: Date.now(), blob: f };
      try { await dbPut('files', rec); last = rec; } catch (e) { sh().toast('保存失败：' + e.message); }
    }
    if (last) { if (files.length > 1) sh().toast('已导入 ' + files.length + ' 个文件'); openRec(last); }
  }
  async function renderLib() {
    const [files, edits] = await Promise.all([dbAll('files'), dbAll('edits')]);
    const ed = {}; edits.forEach((e) => { ed[e.id] = e; });
    files.sort((p, q) => ((ed[q.id] && ed[q.id].opened) || q.added) - ((ed[p.id] && ed[p.id].opened) || p.added));
    const box = $('peLibList');
    if (!files.length) { box.innerHTML = '<div class="hint">还没有导入音频。点击右上角「＋ 导入音频」，或把音频 / 视频文件拖到这里。适合单声部录音：人声、吉他或贝斯的单音旋律、管乐。</div>'; return; }
    box.innerHTML = '';
    files.forEach((r) => {
      const e = ed[r.id], row = document.createElement('div');
      row.className = 'pitem' + (cur && cur.id === r.id ? ' cur' : ''); row.tabIndex = 0;
      const nn = e && e.notes ? e.notes.length + ' 个音符' + (e.notes.some((n) => n.shift || n.cc || n.dc || n.mod !== 1 || n.gain || n.mute) ? ' · 已编辑' : '') : '未分析';
      row.innerHTML = `<div class="nm">🎵 ${esc(r.name)}<div class="ds">${(r.size / 1048576).toFixed(1)} MB · ${nn}${e && e.key ? ' · ' + KEYNAME(e.key) : ''}</div></div><button class="btn icon" title="删除">✕</button>`;
      row.onclick = () => openRec(r);
      row.onkeydown = (ev) => { if (ev.key === 'Enter') openRec(r); };
      row.querySelector('button').onclick = async (ev) => {
        ev.stopPropagation();
        if (!confirm('删除「' + r.name + '」以及它的音高编辑？')) return;
        if (cur && cur.id === r.id) closeCur();
        await dbDel('files', r.id); await dbDel('edits', r.id); renderLib();
      };
      box.appendChild(row);
    });
  }
  function showLib(on) { document.body.classList.toggle('peLibMode', on); if (on) renderLib(); else { dirty = true; requestAnimationFrame(() => { fitCanvas(); dirty = true; }); } }
  function closeCur() {
    flushSave(); stop(); stopAud();
    cur = null; origBuf = null; renBuf = null; O = []; R = []; ana = null; notes = []; sel.clear(); ranges = []; undoS = []; redoS = [];
    $('peFname').textContent = ''; SRStats.stop();
    try { localStorage.removeItem(LAST); } catch (e) { /* */ }
  }
  async function openRec(r) {
    if (cur) closeCur();
    cur = r; $('peFname').textContent = r.name; showLib(false);
    try { localStorage.setItem(LAST, r.id); } catch (e) { /* */ }
    busy('正在解码音频…');
    try {
      const buf = await actx().decodeAudioData(await r.blob.arrayBuffer());
      if (cur !== r) return;
      origBuf = buf;
      renBuf = actx().createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
      O = []; R = [];
      for (let c = 0; c < buf.numberOfChannels; c++) { O.push(buf.getChannelData(c)); renBuf.copyToChannel(O[c], c); R.push(renBuf.getChannelData(c)); }
      const e = await dbGet('edits', r.id);
      let view = null;
      if (e && e.ana && e.notes) { setAna(e.ana); notes = e.notes; key = e.key || ''; allCurves(); view = e.view; if (e.ana.range) pref.range = e.ana.range; }
      else { key = ''; await detect(false); }
      if (cur !== r) return;
      uiKey(); $('peRange').value = pref.range;
      playOff = 0; ranges = []; doRender();
      busy(null);
      if (view && view.pps) Object.assign(V, view); else fitView(false);
      inspector(); save(); dirty = true;
      if (active) SRStats.start(r.name, 'pitch');
    } catch (err) { console.error(err); busy(null); sh().toast('无法打开：' + (err && err.message || err)); }
  }

  /* ---------- 导出 ---------- */
  function download(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 8000);
  }
  const baseName = () => cur.name.replace(/\.[^.]+$/, '');
  function exportWav() {
    if (!renBuf) return;
    if (renderTimer) doRender();
    const nc = renBuf.numberOfChannels, n = renBuf.length, sr = renBuf.sampleRate, buf = new ArrayBuffer(44 + n * nc * 2), v = new DataView(buf);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 2, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, n * nc * 2, true);
    const pcm = new Int16Array(buf, 44), ch = []; for (let c = 0; c < nc; c++) ch.push(renBuf.getChannelData(c));
    for (let i = 0, o = 0; i < n; i++) for (let c = 0; c < nc; c++, o++) { const s = Math.max(-1, Math.min(1, ch[c][i])); pcm[o] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    download(new Blob([buf], { type: 'audio/wav' }), baseName() + '_音高编辑.wav');
  }
  function exportMidi() {
    if (!notes.length) return;
    const tps = 960, ev = []; // 480 tick/四分音符，♩=120 → 每秒 960 tick
    notes.forEach((n) => {
      if (n.mute) return;
      const m = clamp(Math.round(targetC(n) / 100), 0, 127); let a = 0;
      for (let i = n.s; i < n.e; i++) a = Math.max(a, T.amp[i]);
      ev.push([Math.round(ft(n.s) * tps), 0x90, m, clamp(Math.round(40 + 87 * a), 1, 127)], [Math.round(ft(n.e) * tps), 0x80, m, 0]);
    });
    ev.sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    const vlq = (x) => { const b = [x & 0x7f]; while ((x >>= 7)) b.unshift((x & 0x7f) | 0x80); return b; };
    const trk = [0, 0xFF, 0x51, 3, 0x07, 0xA1, 0x20]; let last = 0;
    ev.forEach(([t, s, m, vel]) => { trk.push(...vlq(t - last), s, m, vel); last = t; });
    trk.push(0, 0xFF, 0x2F, 0);
    const L = trk.length, bytes = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 480 >> 8, 480 & 255, 0x4d, 0x54, 0x72, 0x6b, (L >>> 24) & 255, (L >>> 16) & 255, (L >>> 8) & 255, L & 255].concat(trk);
    download(new Blob([new Uint8Array(bytes)], { type: 'audio/midi' }), baseName() + '.mid');
  }

  /* ---------- 进入 / 离开 ---------- */
  async function open() {
    sh().showView('pitch');
    active = true; readColors(); dirty = true;
    if (!raf) raf = requestAnimationFrame(tick);
    if (cur) { showLib(false); if (origBuf) SRStats.start(cur.name, 'pitch'); return; }
    const last = localStorage.getItem(LAST), r = last ? await dbGet('files', last) : null;
    if (r) openRec(r); else showLib(true);
  }
  function leave() {
    active = false; drag = null; band = null;
    stop(); stopAud(); flushSave();
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    SRStats.stop();
  }
  function uiKey() { $('peKey').value = key || ''; }
  function uiToggles() {
    $('peFollow').classList.toggle('on', pref.follow); $('peAud').classList.toggle('on', pref.audition); $('peCents').classList.toggle('on', pref.cents);
    $('peBypass').classList.toggle('on', bypass); $('peBypass').textContent = bypass ? '听：原声' : '听：修改后';
    $('peLoop').classList.toggle('on', loopOn);
  }
  function zoomT(f) { const t = src ? pos() : tOf((KW + cssW) / 2), x = xOf(t); V.pps = clamp(V.pps * f, 4, 3000); V.t0 = t - (x - KW) / V.pps; dirty = true; }
  function zoomR(f) { const m = mOf((RH + cssH) / 2), y = yOf(m); V.rowH = clamp(V.rowH * f, 8, 96); V.top = m + (y - RH) / V.rowH; dirty = true; }

  /* ---------- 鼠标 / 触摸 ---------- */
  let drag = null;
  const mouse = { x: 0, y: 0, inside: false };
  function hit(x, y) {
    if (!ana || x < KW || y < RH) return null;
    const t = tOf(x); let best = null, bd = Infinity;
    for (const nt of notes) {
      if (t < ft(nt.s) - 0.01 || t > ft(nt.e) + 0.01) continue;
      const d = Math.abs(y - yOf(targetC(nt) / 100));
      if (d < Math.max(V.rowH * 0.6, 10) && d < bd) { bd = d; best = nt; }
    }
    return best;
  }
  function bindCanvas() {
    const at = (e) => { const r = cnv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cnv.addEventListener('pointerdown', (e) => {
      if (!ana) return;
      const [x, y] = at(e);
      try { cnv.setPointerCapture(e.pointerId); } catch (er) { /* */ }
      if (e.button === 1 || e.button === 2) { drag = { mode: 'pan', x0: x, y0: y, t0: V.t0, top: V.top, moved: true }; cnv.style.cursor = 'grabbing'; e.preventDefault(); return; }
      if (x < KW && y >= RH) { refTone(Math.round(mOf(y))); return; }
      if (y < RH) { drag = { mode: 'seek' }; seek(tOf(x)); return; }
      const nt = hit(x, y);
      if (nt) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) { if (sel.has(nt)) sel.delete(nt); else sel.add(nt); } else if (!sel.has(nt)) { sel.clear(); sel.add(nt); }
        drag = { mode: 'move', y0: y, snap: snapshot(), start: new Map([...sel].map((n) => [n, n.shift])), delta: 0, moved: false };
        if (pref.audition) audition(nt);
        inspector(); dirty = true; return;
      }
      if (e.pointerType === 'touch') { drag = { mode: 'pan', x0: x, y0: y, t0: V.t0, top: V.top, moved: false }; return; }
      band = { x0: x, y0: y, x1: x, y1: y, add: e.shiftKey || e.ctrlKey || e.metaKey, base: new Set(sel) };
      drag = { mode: 'band' };
    });
    cnv.addEventListener('pointermove', (e) => {
      const [x, y] = at(e); mouse.x = x; mouse.y = y; mouse.inside = true;
      if (!drag) { cnv.style.cursor = x < KW ? 'pointer' : y < RH ? 'col-resize' : hit(x, y) ? 'ns-resize' : 'crosshair'; return; }
      if (drag.mode === 'seek') seek(tOf(x));
      else if (drag.mode === 'move') {
        const dm = (drag.y0 - y) / V.rowH, delta = e.altKey ? Math.round(dm * 100) : Math.round(dm) * 100;
        if (delta !== drag.delta) {
          drag.delta = delta; drag.moved = true;
          drag.start.forEach((s0, n) => { n.shift = s0 + delta; });
          curves(); inspector(); dirty = true;
        }
      } else if (drag.mode === 'pan') {
        if (Math.abs(x - drag.x0) + Math.abs(y - drag.y0) > 6) drag.moved = true;
        V.t0 = drag.t0 - (x - drag.x0) / V.pps; V.top = drag.top + (y - drag.y0) / V.rowH; dirty = true;
      } else if (drag.mode === 'band') {
        band.x1 = x; band.y1 = y;
        const ta = tOf(Math.min(band.x0, x)), tb = tOf(Math.max(band.x0, x)), ya = Math.min(band.y0, y), yb = Math.max(band.y0, y);
        sel.clear(); if (band.add) band.base.forEach((n) => sel.add(n));
        notes.forEach((n) => { const yc = yOf(targetC(n) / 100); if (ft(n.e) >= ta && ft(n.s) <= tb && yc >= ya - V.rowH * 0.4 && yc <= yb + V.rowH * 0.4) sel.add(n); });
        dirty = true;
      }
    });
    cnv.addEventListener('pointerleave', () => { mouse.inside = false; });
    cnv.addEventListener('contextmenu', (e) => e.preventDefault());
    cnv.addEventListener('auxclick', (e) => e.preventDefault());
    const up = (e) => {
      if (!drag) return;
      const d = drag; drag = null;
      if (d.mode === 'move' && d.moved) {
        if (d.delta !== 0) { pushUndo(d.snap); scheduleRender(); save(); status('移调 ' + (d.delta > 0 ? '+' : '') + (d.delta % 100 ? d.delta + ' 音分' : d.delta / 100 + ' 半音')); }
        if (pref.audition && sel.size === 1) setTimeout(() => audition([...sel][0]), 200);
      } else if (d.mode === 'band') {
        const [x] = at(e);
        if (Math.abs(band.x1 - band.x0) < 4 && Math.abs(band.y1 - band.y0) < 4) { sel.clear(); if (band.add) band.base.forEach((n) => sel.add(n)); seek(tOf(x)); }
        band = null;
      } else if (d.mode === 'pan' && !d.moved) { sel.clear(); seek(tOf(at(e)[0])); }
      inspector(); dirty = true;
    };
    cnv.addEventListener('pointerup', up);
    cnv.addEventListener('pointercancel', up);
    cnv.addEventListener('dblclick', (e) => {
      const [x, y] = at(e), nt = hit(x, y); if (!nt) return;
      edit(snapNote, sel.has(nt) ? [...sel] : [nt]);
      status('已吸附到' + (pref.snap === 'scale' && key ? '调内音' : '最近的半音'));
    });
    cnv.addEventListener('wheel', (e) => {
      if (!ana) return;
      e.preventDefault();
      const [x, y] = at(e);
      if (e.ctrlKey) { const t = tOf(x), f = e.deltaY > 0 ? 0.8 : 1.25; V.pps = clamp(V.pps * f, 4, 3000); V.t0 = t - (x - KW) / V.pps; }
      else if (e.altKey) { const m = mOf(y), f = e.deltaY > 0 ? 0.88 : 1.14; V.rowH = clamp(V.rowH * f, 8, 96); V.top = m + (y - RH) / V.rowH; }
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) V.t0 += (e.deltaX || e.deltaY) / V.pps * 0.8;
      else V.top -= e.deltaY / V.rowH * 0.5;
      dirty = true;
    }, { passive: false });
  }

  /* ---------- 初始化 ---------- */
  function bindSlider(id, apply, fmtV) {
    const el = $(id); let snap = null;
    el.addEventListener('pointerdown', () => { snap = snapshot(); });
    el.addEventListener('keydown', () => { if (!snap) snap = snapshot(); });
    el.addEventListener('input', () => {
      if (!notes.length) return;
      if (!snap) snap = snapshot();
      const v = +el.value; targets().forEach((n) => apply(n, v));
      $(id + 'v').textContent = fmtV(v); curves(); dirty = true; scheduleRender();
    });
    el.addEventListener('change', () => { if (snap) { pushUndo(snap); snap = null; } save(); inspector(); });
  }
  function init() {
    cnv = $('peCv');
    $('peHome').onclick = () => sh().showView('main');
    $('peLibBtn').onclick = () => showLib(true);
    $('peLibBack').onclick = () => { if (cur) showLib(false); };
    $('peOpen').onclick = () => $('peFile').click();
    $('peFile').onchange = (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importFiles(fs); };
    $('pitch').addEventListener('dragover', (e) => e.preventDefault());
    $('pitch').addEventListener('drop', (e) => { e.preventDefault(); const fs = [...e.dataTransfer.files].filter((f) => /^(audio|video)\//.test(f.type) || /\.(m4a|mp3|wav|flac|ogg|aac|mp4|webm)$/i.test(f.name)); if (fs.length) importFiles(fs); });
    $('btnTheme7').onclick = () => { $('btnTheme').click(); readColors(); dirty = true; };
    $('btnFull7').onclick = () => $('btnFull').click();

    $('pePlay').onclick = togglePlay;
    $('peToStart').onclick = () => seek(0);
    $('peBypass').onclick = () => { bypass = !bypass; uiToggles(); if (src) play(pos()); };
    $('peLoop').onclick = () => { loopOn = !loopOn; uiToggles(); if (loopOn && !sel.size) status('先选中要循环的音符'); if (src) play(pos()); dirty = true; };
    $('peFollow').onclick = () => { pref.follow = !pref.follow; savePref(); uiToggles(); };
    $('peAud').onclick = () => { pref.audition = !pref.audition; savePref(); uiToggles(); };
    $('peCents').onclick = () => { pref.cents = !pref.cents; savePref(); uiToggles(); dirty = true; };
    $('peKey').innerHTML = '<option value="">未设调</option>' + ['major', 'minor', 'harm'].map((m) => `<optgroup label="${MODE_NAME[m]}">` + KEY_MAJ.map((_, r) => `<option value="${r}:${m}">${(m === 'major' ? KEY_MAJ : KEY_MIN)[r]} ${MODE_NAME[m]}</option>`).join('') + '</optgroup>').join('');
    $('peKey').onchange = (e) => { key = e.target.value; save(); inspector(); dirty = true; };
    $('peKeyAuto').onclick = () => { key = detectKey(); uiKey(); save(); inspector(); dirty = true; status(key ? '识别为 ' + KEYNAME(key) : '音符太少，无法识别'); };
    $('peFont').value = String(pref.font);
    $('peFont').onchange = (e) => { pref.font = +e.target.value; savePref(); dirty = true; };
    document.querySelectorAll('#pitch [data-zt]').forEach((b) => { b.onclick = () => zoomT(+b.dataset.zt); });
    document.querySelectorAll('#pitch [data-zr]').forEach((b) => { b.onclick = () => zoomR(+b.dataset.zr); });
    $('peFit').onclick = () => { fitView(true); dirty = true; };
    $('peUndo').onclick = undo; $('peRedo').onclick = redo;
    $('peExpWav').onclick = exportWav; $('peExpMid').onclick = exportMidi;

    bindSlider('peCC', (n, v) => { n.cc = v / 100; n.tgt = snapTarget(n.C); }, (v) => v + '%');
    bindSlider('peDC', (n, v) => { n.dc = v / 100; }, (v) => v + '%');
    bindSlider('peMod', (n, v) => { n.mod = v / 100; }, (v) => v + '%');
    bindSlider('peGain', (n, v) => { n.gain = v; }, (v) => (v > 0 ? '+' : '') + v + ' dB');
    $('peSnap').value = pref.snap;
    $('peSnap').onchange = (e) => { pref.snap = e.target.value; savePref(); if (pref.snap === 'scale' && !key) status('先在上面选择调（或点「自动识别」）'); };
    $('peQ').onclick = () => edit(snapNote, targets());
    $('peUp').onclick = () => edit((n) => { n.shift += 100; });
    $('peDn').onclick = () => edit((n) => { n.shift -= 100; });
    $('peMute').onclick = toggleMute;
    $('peSplit').onclick = () => splitAt(pos());
    $('peMerge').onclick = merge;
    $('peReset').onclick = () => edit(resetNote, targets());
    $('peRefInst').innerHTML = REF_INST.map(([v, n]) => `<option value="${v}">${n}</option>`).join('');
    $('peRefInst').value = pref.refInst;
    $('peRefInst').onchange = (e) => { pref.refInst = e.target.value; savePref(); };
    $('peRef').onclick = () => { const f = [...sel][0]; if (f) refTone(Math.round(targetC(f) / 100)); else status('先选中一个音符'); };
    $('peRange').innerHTML = Object.entries(RANGES).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('');
    $('peRange').value = pref.range;
    $('peRange').onchange = (e) => { pref.range = e.target.value; savePref(); };
    $('peSens').innerHTML = Object.entries(SENS).map(([k, [n]]) => `<option value="${k}">${n}</option>`).join('');
    $('peSens').value = pref.sens;
    $('peSens').onchange = (e) => { pref.sens = e.target.value; savePref(); };
    $('peRedetect').onclick = async () => {
      if (!origBuf) return;
      if (notes.some((n) => n.shift || n.cc || n.dc || n.mod !== 1 || n.gain || n.mute) && !confirm('重新检测会清除这首录音现有的音高编辑，继续？')) return;
      stop(); const r = cur;
      try { await detect(true); } catch (e) { busy(null); sh().toast('检测失败：' + e.message); return; }
      if (cur !== r) return;
      ranges.forEach(([a, b]) => { for (let c = 0; c < O.length; c++) renBuf.getChannelData(c).set(O[c].subarray(a, b), a); });
      ranges = []; doRender(); busy(null); uiKey(); fitView(false); inspector(); save(); dirty = true;
      status('检测到 ' + notes.length + ' 个音符');
    };
    uiToggles();
    bindCanvas(); bindOv();

    document.addEventListener('keydown', (e) => {
      if (!active || document.body.classList.contains('showSettings')) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'select' || tag === 'textarea' || tag === 'input') { if (e.key === 'Escape') e.target.blur(); return; }
      if (e.key === 'Escape') { if (sel.size) { sel.clear(); inspector(); dirty = true; } else if (!document.fullscreenElement) $('peHome').click(); e.preventDefault(); return; }
      if (!ana || document.body.classList.contains('peLibMode')) return;
      const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey;
      if (ctrl) {
        if (k === 'z' && !e.shiftKey) undo(); else if (k === 'y' || (k === 'z' && e.shiftKey)) redo();
        else if (k === 'a') { notes.forEach((n) => sel.add(n)); inspector(); dirty = true; } else return;
        e.preventDefault(); return;
      }
      switch (k) {
        case ' ': togglePlay(); break;
        case 'home': seek(0); break;
        case 'arrowup': case 'arrowdown': {
          const d = (k === 'arrowup' ? 1 : -1) * (e.shiftKey || e.altKey ? 10 : 100);
          edit((n) => { n.shift += d; });
          if (pref.audition && sel.size === 1) audition([...sel][0]);
          break;
        }
        case 'arrowleft': case 'arrowright': stepSel(k === 'arrowright' ? 1 : -1); break;
        case 'delete': case 'backspace': toggleMute(); break;
        case 'q': edit(snapNote); break;
        case 's': splitHere(); break;
        case 'j': merge(); break;
        case 'b': $('peBypass').click(); break;
        case 'l': $('peLoop').click(); break;
        case 'f': $('btnFull').click(); break;
        case '=': case '+': zoomT(1.25); break;
        case '-': case '_': zoomT(0.8); break;
        default: return;
      }
      e.preventDefault();
    });
    window.addEventListener('resize', () => { dirty = true; });
  }

  window.__srPitch = {
    init, open, leave, renderLib, importFiles,
    count: async () => { try { return await req('files', 'readonly', (o) => o.count()); } catch (e) { return 0; } },
    _t: { yinCore, get notes() { return notes; }, get ana() { return ana; }, get sel() { return sel; }, get ren() { return renBuf; }, get orig() { return origBuf; }, targetC, ft, curves, doRender, snapNote, splitAt, merge, edit, nameOf, get key() { return key; } },
  };
})();
