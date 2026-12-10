// Market-regime detection from price-derived signals only (no news/macro feeds).
// A bar is BULL when price is above its 200-day SMA and the SMA is rising,
// BEAR when below and falling, otherwise CHOP (transition/mixed).

import { sma } from "./indicators.js";

export const BULL = "BULL";
export const BEAR = "BEAR";
export const CHOP = "CHOP";
export const REGIME_ORDER = [BULL, BEAR, CHOP];

// Per-bar regime labels aligned with `closes`. Uses only data available at bar i
// (the 200-day SMA and its slope are both known at bar i), so there is no lookahead.
export function regimeSeries(closes, period = 200, slopeBars = 20) {
  const sma200 = sma(closes, period);
  const labels = new Array(closes.length).fill(CHOP);
  for (let i = period; i < closes.length; i++) {
    const above = closes[i] > sma200[i];
    const prev = sma200[i - slopeBars];
    const slope = prev != null ? sma200[i] - prev : 0;
    labels[i] = above && slope > 0 ? BULL : !above && slope < 0 ? BEAR : CHOP;
  }
  return labels;
}

// Current market regime across all loaded datasets: the proxy symbol's 200-day
// trend plus breadth (fraction of symbols above their own 200-day SMA).
export function currentRegime(datasets, config) {
  const proxySymbol = config.regimeProxy || config.underlyings[0];
  const proxy = datasets.find((d) => d.symbol === proxySymbol) || datasets[0];
  const slopeBars = config.regimeSlopeBars || 20;

  const closes = proxy.closes;
  const sma200 = sma(closes, 200);
  const last = closes.length - 1;
  const price = closes[last];
  const ma = sma200[last];
  const prevMa = sma200[last - slopeBars];
  const slope = ma != null && prevMa != null ? ma - prevMa : 0;

  let breadthCount = 0;
  let breadthTotal = 0;
  for (const ds of datasets) {
    const s = sma(ds.closes, 200);
    const i = ds.closes.length - 1;
    if (s[i] != null) {
      breadthTotal++;
      if (ds.closes[i] > s[i]) breadthCount++;
    }
  }
  const breadth = breadthTotal ? breadthCount / breadthTotal : 0;

  const above = ma != null && price > ma;
  let label = CHOP;
  if (above && slope > 0) label = BULL;
  else if (ma != null && !above && slope < 0) label = BEAR;

  const distance = ma != null && ma > 0 ? (price - ma) / ma : 0;
  const distStrength = Math.min(1, Math.abs(distance) * 10); // 10% away => 1.0
  const breadthAgree = label === BULL ? breadth : label === BEAR ? 1 - breadth : 0.5;
  const confidence = label === CHOP ? 0.5 : Math.min(1, (distStrength + breadthAgree) / 2);

  return {
    label,
    confidence: +confidence.toFixed(3),
    proxy: proxy.symbol,
    price: +price.toFixed(2),
    sma200: ma != null ? +ma.toFixed(2) : null,
    distancePct: +(distance * 100).toFixed(2),
    slope: +slope.toFixed(4),
    breadth: +breadth.toFixed(3),
    asOfDate: proxy.dates[last],
  };
}
