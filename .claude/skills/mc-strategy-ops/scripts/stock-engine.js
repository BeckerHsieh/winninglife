// stock-engine (skill mc-strategy-ops). Local replica of 0_NO6_MACD_STOCK_IRF / _CYF / _OWF / _NAF (v4):
// MACD threshold cross + MA direction + volatility filter + daily entry count, signal exits, TP/SL in points with
// price-limit guard, tick rounding, last-bar guard and pNearPct. Market entries only (pEntryTk = 0).
// Bar-close evaluation; market orders fill at next bar open, stop/limit orders inside the next bar.
// Usage: const S = require('./stock-engine'); const P = S.prep(bars); S.run(P, cfg) -> { trades }
'use strict';
const { loadBars } = require('./mc-bt-engine');

const DEFAULT = {            // defaults of 0_NO6_MACD_STOCK_IRF
  tradeSignal: 0, pSTime: 915, pETime: 2400, pLastBar: 1345, pBEntryLen: 1, AvgFitr: 60, HLScope: 8,
  FastAvg: 20, SlowAvg: 120, macdFast: 20, macdSlow: 160, macdSmooth: 9, LEntry: 0.1, LExit: -4.8, LStopPt: 17.5, LProfitPt: 0,
  sFastAvg: 60, sSlowAvg: 240, sMacdFast: 15, sMacdSlow: 240, sMacdSmooth: 9, SEntry: -1.5, SExit: 6, SStopPt: 0, SProfitPt: 100,
  pNearPct: 4,
  sTrendLen: 0,   // engine-only test option (not in any .pla; did not help on NAF): > 0 = shorts only while Close < Average(Close, sTrendLen) (needs maxBarsBack >= sTrendLen)
  sTrailStart: 0, sTrailPt: 0,   // engine-only test option (not in any .pla): short trailing stop (points, or % of EntryPrice when pPctMode = 1); both > 0 = on
  pReverse: 0,    // _NAF v5: 0 = entries only when flat; 1 = an entry may reverse the opposite position; 2 = only longs reverse shorts; 3 = only shorts reverse longs
  pSepCnt: 0,     // _NAF v5: 1 = long and short sides count daily entries separately
  pHardStopPct: 0, // v5 hard stop: > 0 = close-based % adverse move from EntryPrice -> market exit next bar (immune to price limit / tick / pNearPct); deferred on the last bar
  pPctMode: 0,   // _NAF: 1 = LEntry/LExit/SEntry/SExit/HLScope are % of Close and the 4 stop/target inputs are % of EntryPrice
  bpv: 2000, commission: 600, slippagePts: 0, maxBarsBack: 5000,
};

function prep(bars) {
  const n = bars.length, c = new Float64Array(n), o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), t = new Int32Array(n), d = new Int32Array(n);
  for (let i = 0; i < n; i++) { c[i] = bars[i].c; o[i] = bars[i].o; h[i] = bars[i].h; l[i] = bars[i].l; t[i] = bars[i].t; d[i] = bars[i].date; }
  const cum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) cum[i + 1] = cum[i] + c[i];
  return { n, c, o, h, l, t, d, cum, C: new Map() };
}
const memo = (P, key, f) => { if (!P.C.has(key)) { if (P.C.size > 400) P.C.clear(); P.C.set(key, f()); } return P.C.get(key); };
const sma = (P, len) => memo(P, 'S' + len, () => { const a = new Float64Array(P.n); for (let i = 0; i < P.n; i++) a[i] = (P.cum[i + 1] - P.cum[Math.max(0, i - len + 1)]) / len; return a; });
// XAverage started at bar index mbb (CurrentBar = 1 -> value = price)
const ema = (P, len, mbb) => memo(P, 'E' + len + '_' + mbb, () => { const a = new Float64Array(P.n), k = 2 / (len + 1); a[mbb] = P.c[mbb]; for (let i = mbb + 1; i < P.n; i++) a[i] = a[i - 1] + k * (P.c[i] - a[i - 1]); return a; });
const xmacd = (P, f, s, sm, mbb) => memo(P, 'X' + f + '_' + s + '_' + sm + '_' + mbb, () => {
  const ef = ema(P, f, mbb), es = ema(P, s, mbb), a = new Float64Array(P.n), k = 2 / (sm + 1); let dem = 0;
  for (let i = mbb; i < P.n; i++) { const dif = ef[i] - es[i]; dem = i === mbb ? dif : dem + k * (dif - dem); a[i] = dif - dem; }
  return a;
});
const hlRange = (P, len) => memo(P, 'R' + len, () => {
  const n = P.n, a = new Float64Array(n), qh = new Int32Array(n), ql = new Int32Array(n); let hh = 0, ht = 0, lh = 0, lt = 0;
  for (let i = 0; i < n; i++) {
    while (ht > hh && P.h[qh[ht - 1]] <= P.h[i]) ht--; qh[ht++] = i; if (qh[hh] <= i - len) hh++;
    while (lt > lh && P.l[ql[lt - 1]] >= P.l[i]) lt--; ql[lt++] = i; if (ql[lh] <= i - len) lh++;
    a[i] = P.h[qh[hh]] - P.l[ql[lh]];
  }
  return a;
});
const tick = px => px < 10 ? 0.01 : px < 50 ? 0.05 : px < 100 ? 0.1 : px < 500 ? 0.5 : px < 1000 ? 1 : 5;
const up = px => { const k = tick(px); return Math.ceil(px / k - 0.000001) * k; };
const dn = px => { const k = tick(px); return Math.floor(px / k + 0.000001) * k; };

function run(P, cfgIn = {}) {
  const cfg = { ...DEFAULT, ...cfgIn }, { n, c, o, h, l, t, d } = P, m = cfg.maxBarsBack;
  const fma = sma(P, cfg.FastAvg), sl = sma(P, cfg.SlowAvg), sfma = sma(P, cfg.sFastAvg), ssl = sma(P, cfg.sSlowAvg);
  const xm = xmacd(P, cfg.macdFast, cfg.macdSlow, cfg.macdSmooth, m), sx = xmacd(P, cfg.sMacdFast, cfg.sMacdSlow, cfg.sMacdSmooth, m);
  const rng = hlRange(P, cfg.AvgFitr), trd = cfg.sTrendLen > 0 ? sma(P, cfg.sTrendLen) : null;
  const rev = cfg.pReverse, si = cfg.pSepCnt ? 1 : 0;   // short-side daily entry counter index
  const aL = cfg.tradeSignal !== -1, aS = cfg.tradeSignal !== 1, slip = cfg.slippagePts, trades = [];
  let mp = 0, ePx = 0, eI = -1, eName = '', cnt = [0, 0], upLim = 99999, dnLim = 0, dayHi = 0, dayLo = 0, lPend = false, sPend = false, hPend = false, both = 0;
  let ordM = null, stopPx = 0, limPx = 0, stopName = '', sLow = 0;         // orders for the next bar
  const close = (i, px, name) => {
    const pnl = (px - ePx) * mp * cfg.bpv - 2 * cfg.commission - 2 * slip * cfg.bpv;
    trades.push({ dir: mp, eDate: d[eI], eT: t[eI], ePx, xDate: d[i], xT: t[i], xPx: px, eName, name, pnl });
    mp = 0;
  };
  for (let i = m; i < n; i++) {
    // ---- fills on bar i ----
    if (ordM) {
      if (ordM.exit && mp !== 0) close(i, o[i], ordM.exit);
      for (const e of ordM.entries) {
        if (mp === -e.dir) close(i, o[i], e.name);
        if (mp === 0) { mp = e.dir; ePx = o[i]; eI = i; eName = e.name; }
      }
    }
    if (mp !== 0 && eI < i && (stopPx || limPx)) {
      const long = mp > 0;
      const hitS = stopPx && (long ? l[i] <= stopPx : h[i] >= stopPx), hitL = limPx && (long ? h[i] >= limPx : l[i] <= limPx);
      const fS = () => close(i, long ? Math.min(o[i], stopPx) : Math.max(o[i], stopPx), long ? 'L-SL' : stopName);
      const fL = () => close(i, long ? Math.max(o[i], limPx) : Math.min(o[i], limPx), long ? 'L-TP' : 'S-TP');
      if (hitS && hitL) {                           // MC intrabar assumption: open nearer the high -> O-H-L-C, else O-L-H-C
        const highFirst = (h[i] - o[i]) < (o[i] - l[i]);
        if (long === highFirst) fL(); else fS();
      } else if (hitS) fS(); else if (hitL) fL();
    }
    ordM = null; stopPx = 0; limPx = 0;
    // ---- bar-close logic ----
    if (d[i] !== d[i - 1]) { cnt[0] = 0; cnt[1] = 0; upLim = c[i - 1] * 1.09; dnLim = c[i - 1] * 0.91; dayHi = h[i]; dayLo = l[i]; }
    else { if (h[i] > dayHi) dayHi = h[i]; if (l[i] < dayLo) dayLo = l[i]; }
    if (dayHi * 0.9 / 1.1 * 1.005 > dnLim) dnLim = dayHi * 0.9 / 1.1 * 1.005;
    if (dayLo * 1.1 / 0.9 * 0.995 < upLim) upLim = dayLo * 1.1 / 0.9 * 0.995;
    const last = t[i] >= cfg.pLastBar;
    const ordUp = last ? c[i] * 1.09 : upLim, ordDn = last ? c[i] * 0.91 : dnLim;
    const condT = t[i] > cfg.pSTime && t[i] < cfg.pETime && !last;
    const entries = []; let exit = null;
    const k = cfg.pPctMode ? c[i] / 100 : 1, k1 = cfg.pPctMode ? c[i - 1] / 100 : 1;   // xmacd[i] / k crosses the threshold
    const hls = cfg.HLScope * k;
    if (rng[i] > hls) {
      const maxE = cfg.pBEntryLen + Math.trunc(rng[i] / hls);
      if (condT && (mp === 0 || (mp === -1 && (rev === 1 || rev === 2))) && cnt[0] < maxE && aL && fma[i] > sl[i] && c[i] < upLim && xm[i] / k > cfg.LEntry && xm[i - 1] / k1 <= cfg.LEntry) { entries.push({ dir: 1, name: 'MACD-L' }); cnt[0]++; }
      if (condT && (mp === 0 || (mp === 1 && (rev === 1 || rev === 3))) && cnt[si] < maxE && aS && sfma[i] < ssl[i] && (!trd || c[i] < trd[i]) && c[i] > dnLim && sx[i] / k < cfg.SEntry && sx[i - 1] / k1 >= cfg.SEntry) { entries.push({ dir: -1, name: 'MACD-S' }); cnt[si]++; }
      if (entries.length === 2) both++;
    }
    if (mp !== 1) lPend = false;
    if (mp !== -1) sPend = false;
    if (mp === 1 && ((xm[i] / k < cfg.LExit && xm[i - 1] / k1 >= cfg.LExit) || lPend)) { if (last) lPend = true; else exit = 'MACD-LX'; }
    if (mp === -1 && ((sx[i] / k > cfg.SExit && sx[i - 1] / k1 <= cfg.SExit) || sPend)) { if (last) sPend = true; else exit = 'MACD-SX'; }
    if (mp !== 0 && cfg.pHardStopPct > 0 && (hPend || (mp > 0 ? ePx - c[i] : c[i] - ePx) >= ePx * cfg.pHardStopPct / 100)) {
      if (last) hPend = true; else { exit = mp > 0 ? 'HS-L' : 'HS-S'; hPend = false; }
    }
    const near = px => cfg.pNearPct <= 0 || Math.abs(px - c[i]) <= c[i] * cfg.pNearPct / 100;
    const ke = cfg.pPctMode ? ePx / 100 : 1;
    if (mp === 1) {
      if (cfg.LStopPt > 0) { const px = up(ePx - cfg.LStopPt * ke); if (px > ordDn && px < ordUp && near(px)) stopPx = px; }
      if (cfg.LProfitPt > 0) { const px = up(ePx + cfg.LProfitPt * ke); if (px < ordUp && px > ordDn && near(px)) limPx = px; }
    } else if (mp === -1) {
      if (cfg.SStopPt > 0) { const px = dn(ePx + cfg.SStopPt * ke); if (px < ordUp && px > ordDn && near(px)) { stopPx = px; stopName = 'S-SL'; } }
      sLow = eI === i ? l[i] : Math.min(sLow, l[i]);          // lowest Low since entry (entry bar included)
      if (cfg.sTrailStart > 0 && cfg.sTrailPt > 0 && ePx - sLow >= cfg.sTrailStart * ke) {
        const px = dn(sLow + cfg.sTrailPt * ke);
        if (px < ordUp && px > ordDn && near(px) && (!stopPx || px < stopPx)) { stopPx = px; stopName = 'S-TR'; }
      }
      if (cfg.SProfitPt > 0) { const px = dn(ePx - cfg.SProfitPt * ke); if (px > ordDn && px < ordUp && near(px)) limPx = px; }
    }
    if (entries.length || exit) ordM = { exit, entries };
  }
  return { trades, open: mp ? { dir: mp, ePx, eDate: d[eI], eT: t[eI] } : null, both };
}

function stats(trades, from = 0, to = 99999999) {
  const tr = trades.filter(x => x.xDate >= from && x.xDate <= to);
  let net = 0, peak = 0, mdd = 0, gp = 0, gl = 0, w = 0;
  for (const x of tr) { net += x.pnl; peak = Math.max(peak, net); mdd = Math.max(mdd, peak - net); if (x.pnl > 0) { gp += x.pnl; w++; } else gl -= x.pnl; }
  return { n: tr.length, net: Math.round(net), mdd: Math.round(mdd), pf: gl ? +(gp / gl).toFixed(2) : (gp ? 99 : 0), win: tr.length ? +(w / tr.length * 100).toFixed(1) : 0 };
}
// net by period key: 'm' = YYYYMM, 'q' = YYYYQn, 'y' = YYYY
function byPeriod(trades, kind = 'q') {
  const y = {};
  for (const x of trades) {
    const yy = Math.floor(x.xDate / 10000), mm = Math.floor(x.xDate / 100) % 100;
    const k = kind === 'y' ? '' + yy : kind === 'm' ? '' + (yy * 100 + mm) : yy + 'Q' + Math.ceil(mm / 3);
    (y[k] = y[k] || { n: 0, net: 0 }); y[k].n++; y[k].net += x.pnl;
  }
  return y;
}
module.exports = { loadBars, prep, run, stats, byPeriod, DEFAULT };

if (require.main === module) {
  const [f, cfgJ] = process.argv.slice(2);
  const r = run(prep(loadBars(f)), cfgJ ? JSON.parse(cfgJ) : {});
  console.log(stats(r.trades), byPeriod(r.trades), r.open, 'both', r.both);
}
