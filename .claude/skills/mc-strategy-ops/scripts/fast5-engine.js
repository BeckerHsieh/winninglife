// fast5-engine (skill mc-strategy-ops). Local replica of mc/0_NO6_Fast5.pla (long = MACD cross, short = breakdown stop order).
// Bar-close evaluation; orders live for the next bar only. First maxBarsBack bars are not evaluated (state still updates).
// Usage: const F = require('./fast5-engine'); const P = F.prep(bars); F.run(P, cfg) or F.run(P, [cfgA, cfgB]) (shared position)
'use strict';
const M = require('./mv3-engine');

const DEFAULT = {
  tradeSignal: 0, pSTime: 915, pETime: 2400, pSTime2: 0, pETime2: 450,
  pBEntryLen: 3, FastAvg: 90, SlowAvg: 150, AvgFitr: 90, HLScope: 350, BasePoint: 150, StopLossPt: 300,
  lBEntryLen: 1, lFastAvg: 60, lSlowAvg: 200, lAvgFitr: 60, lHLScope: 50,
  lMacdFast: 25, lMacdSlow: 80, lMacdSmooth: 9, LEntry: -5, LExit: -60, LStopPt: 0, pExitWin: 0, lTrailStart: 0, lTrailPct: 0, sTrailStart: 0, sTrailPct: 0, bStopPt: 0,   // bStopPt = MC built-in Stop Loss (points, 0 = off): price-order fill; a later entry stop on the same bar still fills after a non-entry exit
  
  bpv: 50, commission: 200, slippagePts: 0, maxBarsBack: 1500,
};

function xavg(arr, len) {                      // EasyLanguage XAverage: seeded with first value
  const a = new Float64Array(arr.length), k = 2 / (len + 1); a[0] = arr[0];
  for (let i = 1; i < arr.length; i++) a[i] = a[i - 1] + k * (arr[i] - a[i - 1]);
  return a;
}
function rollHL(P, isMax, len) {               // rolling max of high / min of low incl. current bar
  P.rc = P.rc || new Map(); const key = (isMax ? 'H' : 'L') + len; if (P.rc.has(key)) return P.rc.get(key);
  if (P.rc.size > 80) P.rc.clear();
  const src = isMax ? P.h : P.l, n = P.n, a = new Float64Array(n), q = new Int32Array(n); let hd = 0, tl = 0;
  for (let i = 0; i < n; i++) {
    if (isMax) while (tl > hd && src[q[tl - 1]] <= src[i]) tl--; else while (tl > hd && src[q[tl - 1]] >= src[i]) tl--;
    q[tl++] = i; if (q[hd] <= i - len) hd++;
    a[i] = src[q[hd]];
  }
  P.rc.set(key, a); return a;
}
function smaOf(P, len) {
  if (P.smaC.has(len)) return P.smaC.get(len);
  if (P.smaC.size > 60) P.smaC.clear();
  const a = new Float64Array(P.n);
  for (let i = 0; i < P.n; i++) { const s = Math.max(0, i - len + 1); a[i] = (P.cum[i + 1] - P.cum[s]) / len; }
  P.smaC.set(len, a); return a;
}
function xmacd(P, f, s, m) {
  P.xc = P.xc || new Map(); const key = f + '_' + s + '_' + m; if (P.xc.has(key)) return P.xc.get(key);
  if (P.xc.size > 60) P.xc.clear();
  const ef = xavg(P.c, f), es = xavg(P.c, s), dif = new Float64Array(P.n);
  for (let i = 0; i < P.n; i++) dif[i] = ef[i] - es[i];
  const dem = xavg(dif, m), x = new Float64Array(P.n);
  for (let i = 0; i < P.n; i++) x[i] = dif[i] - dem[i];
  P.xc.set(key, x); return x;
}

function run(P, cfgIn = {}) {
  const cfgs = (Array.isArray(cfgIn) ? cfgIn : [cfgIn]).map(x => ({ ...DEFAULT, ...x }));
  const g = cfgs[0], { n, c, o, h, l, t, d } = P;
  const S = cfgs.map(cfg => ({
    cfg, fma: smaOf(P, cfg.FastAvg), sma2: smaOf(P, cfg.SlowAvg), flt: smaOf(P, cfg.AvgFitr),
    hh: rollHL(P, true, cfg.AvgFitr), ll: rollHL(P, false, cfg.AvgFitr),
    lf: smaOf(P, cfg.lFastAvg), ls: smaOf(P, cfg.lSlowAvg), lhh: rollHL(P, true, cfg.lAvgFitr), lll: rollHL(P, false, cfg.lAvgFitr),
    xm: xmacd(P, cfg.lMacdFast, cfg.lMacdSlow, cfg.lMacdSmooth),
    entryCount: 0, lEntryCount: 0, timeWin: 0, prevWin: 0, prevCond: false, own: true,
  }));
  const slip = g.slippagePts, trades = [];
  let mp = 0, ePx = 0, eI = -1, eName = '', pend = null, pk = 0;   // pk = best price since entry (High for long, Low for short), entry bar included
  const close = (i, px, name) => {
    const pnl = (px - ePx) * mp * g.bpv - 2 * g.commission - 2 * slip * g.bpv;
    trades.push({ dir: mp, eDate: d[eI], eT: t[eI], ePx, xDate: d[i], xT: t[i], xPx: px, eName, name, pnl });
    mp = 0;
  };
  const open = (i, dir, px, name) => { mp = dir; ePx = px; eI = i; eName = name; };
  for (let i = 0; i < n; i++) {
    if (i >= g.maxBarsBack && pend) {
      // 1) market orders at the open
      if (pend.exit && mp !== 0) close(i, o[i], pend.exit);
      if (pend.buy && mp === 0) open(i, 1, o[i], pend.buy);
      // 2) stop orders (bar range); sells are hit from high to low, buys from low to high
      if (mp !== 0 || pend.stops.length) {
        const pri = () => 0;   // MC fills stops in price order (verified 2026-11-20)
        const sells = pend.stops.filter(s => s.dir === -1).sort((a, b) => pri(a, b) || b.px - a.px);
        const buys = pend.stops.filter(s => s.dir === 1).sort((a, b) => pri(a, b) || a.px - b.px);
        if (mp > 0) for (const s of sells) { if (mp > 0 && l[i] <= s.px) { const px = Math.min(o[i], s.px); close(i, px, s.name); if (s.entry) open(i, -1, px, s.name); else { const e2 = sells.find(q => q.entry && q.px <= s.px && l[i] <= q.px); if (e2) open(i, -1, Math.min(o[i], e2.px), e2.name); } break; } }
        else if (mp < 0) for (const s of buys) { if (mp < 0 && h[i] >= s.px) { close(i, Math.max(o[i], s.px), s.name); break; } }
        else for (const s of sells) { if (s.entry && l[i] <= s.px) { open(i, -1, Math.min(o[i], s.px), s.name); break; } }
      }
    }
    pend = null;
    // signal evaluation at the close of bar i
    const ti = t[i];
    let exit = null, buy = null; const stops = [];
    let ownFresh = mp !== 0 && eI === i;
    if (mp === 1) pk = eI === i ? h[i] : Math.max(pk, h[i]); else if (mp === -1) pk = eI === i ? l[i] : Math.min(pk, l[i]);
    for (const s of S) {
      const cfg = s.cfg;
      s.timeWin = (ti > cfg.pSTime && ti < cfg.pETime) ? 1 : (ti > cfg.pSTime2 && ti < cfg.pETime2) ? 2 : 0;
      const cond = s.timeWin > 0;
      if (s.timeWin > 0 && s.timeWin !== s.prevWin) { s.entryCount = 0; s.lEntryCount = 0; }
      const allowL = cfg.tradeSignal === 1 || cfg.tradeSignal === 0, allowS = cfg.tradeSignal === -1 || cfg.tradeSignal === 0;
      const longSig = i > 0 && s.xm[i] > cfg.LEntry && s.xm[i - 1] <= cfg.LEntry;
      const longExit = i > 0 && s.xm[i] < cfg.LExit && s.xm[i - 1] >= cfg.LExit;
      let longOrder = false;
      const lRange = s.lhh[i] - s.lll[i];
      if (lRange > cfg.lHLScope) {
        const maxE = cfg.lBEntryLen + Math.trunc(lRange / cfg.lHLScope);
        if (cond && mp === 0 && s.lEntryCount < maxE && allowL && s.lf[i] > s.ls[i] && longSig) {
          buy = buy || 'MACD-L'; s.lEntryCount++; longOrder = true;
        }
      }
      const range = s.hh[i] - s.ll[i];
      if (range > cfg.HLScope && !longOrder) {
        const maxE = cfg.pBEntryLen + Math.trunc(range / cfg.HLScope);
        const llPrev = i > 0 ? s.ll[i - 1] : 0;                         // Lowest(Low, AvgFitr)[1]
        if (cond && mp >= 0 && s.entryCount < maxE && allowS && s.fma[i] < s.sma2[i] && c[i] < s.flt[i] && c[i] < llPrev && i >= 3) {
          stops.push({ dir: -1, px: c[i - 3] - cfg.BasePoint, name: 'SF2', entry: true }); s.entryCount++;
        }
      }
      if (ownFresh) s.own = s.prevCond;                                  // OwnPos = ConditionTime[1]
      const exOK = cfg.pExitWin === 0 || s.own;
      if (mp === 1 && longExit && exOK) exit = exit || 'MACD-LX';
      if (mp === -1 && s.fma[i] > s.sma2[i] && exOK) exit = exit || 'SF2Exit';
      if (mp === -1 && exOK && cfg.StopLossPt > 0) stops.push({ dir: 1, px: ePx + cfg.StopLossPt, name: 'SF2SL' });
      if (mp === 1 && exOK && cfg.lTrailStart > 0 && cfg.lTrailPct > 0 && pk - ePx >= cfg.lTrailStart) stops.push({ dir: -1, px: Math.round(pk - (pk - ePx) * cfg.lTrailPct / 100), name: 'L-TR' });
      if (mp === -1 && exOK && cfg.sTrailStart > 0 && cfg.sTrailPct > 0 && ePx - pk >= cfg.sTrailStart) stops.push({ dir: 1, px: Math.round(pk + (ePx - pk) * cfg.sTrailPct / 100), name: 'S-TR' });
      if (mp === 1 && exOK && cfg.LStopPt > 0) stops.push({ dir: -1, px: ePx - cfg.LStopPt, name: 'L-SL' });
      s.prevWin = s.timeWin; s.prevCond = cond;
    }
    if (g.bStopPt > 0 && mp !== 0) stops.push({ dir: -mp, px: ePx - mp * g.bStopPt, name: 'Stop Loss', low: true });
    if (exit || buy || stops.length) pend = { exit, buy, stops };
  }
  return { trades, open: mp ? { dir: mp, ePx, eDate: d[eI], eT: t[eI] } : null };
}

module.exports = { loadBars: M.loadBars, prep: M.prep, run, stats: M.stats, yearly: M.yearly, eqDD: M.eqDD, DEFAULT };

if (require.main === module) {
  const [f, cfgJ] = process.argv.slice(2);
  const P = M.prep(M.loadBars(f));
  const cfg = cfgJ ? JSON.parse(cfgJ) : {};
  const r = run(P, cfg);
  console.log(M.stats(r.trades), M.yearly(r.trades), r.open);
}
