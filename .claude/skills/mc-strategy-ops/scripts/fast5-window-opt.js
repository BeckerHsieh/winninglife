// Grid-optimise 0_NO6_Fast5 (MXF, two instances) for a short window. Usage: node fast5-window-opt.js <bars.csv> <fromDate>
'use strict';
const F = require('./fast5-engine'); const base = require('./mxf-fast5.config.json');
const [f, from] = [process.argv[2], +process.argv[3]];
const P = F.prep(F.loadBars(f)); const out = [];
const g = { StopLossPt: [150, 200, 300, 400], BasePoint: [100, 150, 250], LExit: [-60, -30, -120], LEntry: [-5, -20], bStopPt: [200, 300, 500], FastAvg: [60, 90], AvgFitr: [60, 90] };
const keys = Object.keys(g); const idx = keys.map(() => 0);
for (;;) {
  const o = {}; keys.forEach((k, i) => o[k] = g[k][idx[i]]);
  const r = F.run(P, base.map(c => ({ ...c, ...o })));
  const w = F.stats(r.trades, from), pre = F.stats(r.trades, 0, from - 1), all = F.stats(r.trades);
  out.push({ o, w, pre: pre.net, all: all.net, mdd: all.mdd });
  let k = 0; while (k < keys.length && ++idx[k] === g[keys[k]].length) idx[k++] = 0; if (k === keys.length) break;
}
const b = F.stats(F.run(P, base).trades, from); console.log('baseline window', b, 'combos', out.length, 'window>0:', out.filter(x => x.w.net > 0).length);
out.sort((a, b) => b.w.net - a.w.net);
for (const x of out.slice(0, 12)) console.log(JSON.stringify(x.o), 'win', x.w.net, x.w.n, 'pre', x.pre, 'all', x.all, 'mdd', x.mdd);
console.log('--- best by all-period among window>0');
for (const x of out.filter(x => x.w.net > 0).sort((a, b) => b.all - a.all).slice(0, 8)) console.log(JSON.stringify(x.o), 'win', x.w.net, 'pre', x.pre, 'all', x.all, 'mdd', x.mdd);
