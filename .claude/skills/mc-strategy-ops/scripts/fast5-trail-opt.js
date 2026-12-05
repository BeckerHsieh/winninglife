// Grid for 0_NO6_Fast5 long trailing take-profit (lTrailStart points / lTrailPct give-back %). Usage: node fast5-trail-opt.js <bars.csv> [cfg.json] [splitDate]
'use strict';
const F = require('./fast5-engine');
const [f, cj, sp] = [process.argv[2], process.argv[3] || './mxf1-fast5-B.config.json', +(process.argv[4] || 20260701)];
const base = require(require('path').resolve(cj)); const P = F.prep(F.loadBars(f));
const row = (o) => {
  const r = F.run(P, base.map(c => ({ ...c, ...o }))), a = F.stats(r.trades), tr = F.stats(r.trades, 0, sp - 1), va = F.stats(r.trades, sp);
  const cl = P.c[P.n - 1], op = r.open ? (cl - r.open.ePx) * r.open.dir * 50 - 400 : 0;
  return { o, n: a.n, net: a.net, mdd: a.mdd, pf: a.pf, tr: tr.net, va: va.net, open: op, ltr: r.trades.filter(x => x.name === 'L-TR').length };
};
const b = row({}); console.log('base', JSON.stringify(b));
const out = [];
for (const s of [300, 500, 800, 1000, 1500, 2000, 3000]) for (const p of [20, 30, 40, 50, 60, 70, 80]) out.push(row({ lTrailStart: s, lTrailPct: p }));
out.sort((x, y) => y.net - x.net);
for (const x of out.slice(0, 15)) console.log(JSON.stringify(x.o), 'n', x.n, 'net', x.net, 'mdd', x.mdd, 'pf', x.pf, 'train', x.tr, 'valid', x.va, 'open', x.open, 'TR#', x.ltr);
console.log('combos', out.length, 'net>=base', out.filter(x => x.net >= b.net).length);
