#!/usr/bin/env node
// Grid search for 0_NO6_MACD_STOCK_NAF (pPctMode = 1: thresholds in % of price) on a stock-futures 1-min chart.
//   node stock-opt.js long|short|short2 <bars.csv> <out.json> <trainTo YYYYMMDD> [maxBarsBack]
// Long and short sides are optimised separately (tradeSignal 1 / -1). Picks use the train period only.
'use strict';
const fs = require('fs'); const S = require('./stock-engine');
function grid(side) {
  const out = [], L = side === 'long', sg = L ? 1 : -1;
  if (side === 'short2') {   // slow short grid (2026-11-15): the fast grid below is ~95% negative on NAF, this region is ~60% positive
    for (const [fa, sa] of [[120, 480], [240, 960]]) for (const [mf, ms] of [[20, 240], [40, 480], [80, 960]])
      for (const en of [0.05, 0.1, 0.2]) for (const ex of [0.3, 0.6]) for (const st of [1.5, 2, 3]) for (const tp of [6, 8, 12]) for (const hl of [1, 2])
        out.push({ pPctMode: 1, tradeSignal: -1, HLScope: hl, sFastAvg: fa, sSlowAvg: sa, sMacdFast: mf, sMacdSlow: ms, SEntry: -en, SExit: ex, SStopPt: st, SProfitPt: tp });
    return out;
  }
  for (const [fa, sa] of [[10, 60], [20, 120], [60, 240]]) for (const [mf, ms] of [[10, 160], [20, 160], [20, 240]])
    for (const en of [0.01, 0.05, 0.1]) for (const ex of [0.2, 0.4, 0.6, 1.0]) for (const st of [0, 2, 4]) for (const tp of [0, 8]) for (const hl of [0.5, 1, 2]) {
      const c = { pPctMode: 1, tradeSignal: sg, HLScope: hl };
      if (L) Object.assign(c, { FastAvg: fa, SlowAvg: sa, macdFast: mf, macdSlow: ms, LEntry: en, LExit: -ex, LStopPt: st, LProfitPt: tp });
      else Object.assign(c, { sFastAvg: fa, sSlowAvg: sa, sMacdFast: mf, sMacdSlow: ms, SEntry: -en, SExit: ex, SStopPt: st, SProfitPt: tp });
      out.push(c);
    }
  return out;
}
const brief = c => Object.entries(c).filter(([k]) => !['pPctMode', 'tradeSignal', 'maxBarsBack'].includes(k)).map(([k, v]) => k.replace(/^s(?=[A-Z])/, '').replace('macd', 'm').replace('Macd', 'm') + '=' + v).join(' ');
if (require.main === module) {
  const [side, bars, outF, trainTo, mbb = '1000'] = process.argv.slice(2);
  const P = S.prep(S.loadBars(bars)), res = [], tt = +trainTo;
  for (const c0 of grid(side)) {
    const c = { ...c0, maxBarsBack: +mbb }, r = S.run(P, c);
    res.push({ c, tr: S.stats(r.trades, 0, tt), te: S.stats(r.trades, tt + 1), q: S.byPeriod(r.trades.filter(x => x.xDate <= tt), 'q') });
  }
  fs.writeFileSync(outF, JSON.stringify(res));
  const pos = res.filter(x => x.tr.net > 0).length;
  const ok = res.filter(x => x.tr.n >= 12 && Object.values(x.q).every(v => v.net > 0)).sort((a, b) => b.tr.net / (b.tr.mdd + 100000) - a.tr.net / (a.tr.mdd + 100000));
  console.log(side, 'combos', res.length, 'train net>0', pos, 'n>=12 & every train quarter>0', ok.length);
  for (const x of ok.slice(0, 15)) console.log(brief(x.c), '| TR', x.tr.net, x.tr.mdd, x.tr.pf, x.tr.n);
}
module.exports = { grid, brief };
