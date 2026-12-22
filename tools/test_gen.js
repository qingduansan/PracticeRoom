const G = require('../src/gen.js');
const rnd = (a) => a[Math.floor(Math.random() * a.length)];
let fails = 0, stats = { leapViol: 0, notes: 0, endTonic: 0, endChecks: 0, cross: 0, overlaps: 0, filler: 0, runs: 0 };
const rhythmIds = G.RHYTHMS.map((r) => r.id), restIds = G.RESTS.map((r) => r.id);
for (let it = 0; it < 3000; it++) {
  const inst = rnd(Object.keys(G.INSTRUMENTS));
  const rh = {}; const nR = 1 + Math.floor(Math.random() * 5);
  for (let i = 0; i < nR; i++) rh[rnd(rhythmIds)] = 1;
  const rs = {}; if (Math.random() < 0.6) for (let i = 0; i < 3; i++) rs[rnd(restIds)] = 1;
  const mx = 2 + Math.floor(Math.random() * 7);
  const s = {
    instrument: inst, rhythms: rh, rests: rs, difficulty: rnd(['easy', 'medium', 'hard']),
    timeSigs: [rnd(G.TIME_SIGS)], keySigs: [rnd(Object.keys(G.KEYS))], measures: 4 + Math.floor(Math.random() * 12),
    leapStyle: 'max', maxLeap: mx, accidentals: Math.random() < 0.5, startTonic: Math.random() < 0.5, endTonic: true,
    restFreq: 0.2, dynamics: true,
  };
  const sc = G.generate(s);
  if (sc.error) { console.log('ERR', sc.error); fails++; continue; }
  stats.runs++;
  if (sc.warnings.some((w) => w.includes('临时补入'))) stats.filler++;
  const L = sc.meter.L;
  const inst0 = G.INSTRUMENTS[inst];
  const loM = G.midiOf(G.parseNote(inst0.defLo)), hiM = G.midiOf(G.parseNote(inst0.defHi));
  sc.voices.forEach((v) => {
    const sums = new Array(sc.nMeasures).fill(0);
    v.events.forEach((e) => { sums[e.m] += e.len; if (e.pos + e.len > L) { console.log('cross bar', e); fails++; } });
    sums.forEach((x, m) => { if (x !== L) { console.log('bad sum', m, x, L, sc.meter.id); fails++; } });
    const notes = [];
    v.events.forEach((e) => { if (e.kind === 'note') notes.push(e); if (e.kind === 'tuplet') notes.push(...e.children); });
    let prev = null;
    notes.forEach((n) => {
      stats.notes++;
      if (n.midi < loM - 2 || n.midi > hiM + 2) { console.log('range', n.midi, loM, hiM); fails++; }
      if (prev && !n.chromatic && !prev.chromatic && Math.abs(n.dia - prev.dia) + 1 > mx) stats.leapViol++;
      prev = n;
    });
    stats.endChecks++;
    const last = notes[notes.length - 1];
    if (last && (((last.step - sc.key.tonicStep) % 7) + 7) % 7 === 0) stats.endTonic++;
  });
  if (sc.voices.length === 2) {
    const up = [], lo = [];
    const fl = (v, out) => v.events.forEach((e) => { if (e.kind === 'note') out.push(e); if (e.kind === 'tuplet') out.push(...e.children); });
    fl(sc.voices[0], up); fl(sc.voices[1], lo);
    up.forEach((u) => lo.forEach((l) => { if (l.g < u.g + u.len && l.g + l.len > u.g) { stats.overlaps++; if (u.dia <= l.dia) stats.cross++; } }));
  }
}
console.log('fails', fails, stats);
