// Synthetic options chain generation. Prices every strike with Black-Scholes
// using a volatility surface derived from the underlying's realized volatility,
// so the engine runs fully offline (no options feed required) and is stable
// across runs. A real chain feed (Tradier / Polygon / OPRA) can slot in later
// by implementing the same { spot, atmIv, dte, width, strikes } shape.

import { greeks } from "./optgreeks.js";

const roundTick = (x) => Math.round(x * 100) / 100;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Equity-style put/call skew: OTM puts (K < S) trade at higher IV than OTM calls.
// moneyness log(S/K) > 0 for OTM puts, < 0 for OTM calls.
export function ivSurface(atmIv, spot, strike, skew = 0.15) {
  const m = Math.log(spot / strike);
  return Math.max(0.01, atmIv * (1 + skew * m));
}

export function generateStrikes(spot, width, count) {
  const center = roundTick(Math.round(spot / width) * width);
  const half = Math.floor(count / 2);
  const strikes = [];
  for (let i = -half; i <= half; i++) {
    const k = roundTick(center + i * width);
    if (k > 0) strikes.push(k);
  }
  return strikes;
}

export function syntheticChain({
  spot,
  realizedVol,
  dte = 30,
  rate = 0,
  width = null,
  strikeCount = 31,
  vrp = 1.15,
  skew = 0.15,
  minIv = 0.1,
  maxIv = 2.0,
}) {
  const atmIv = clamp((realizedVol || 0.25) * vrp, minIv, maxIv);
  const T = Math.max(dte / 252, 1 / 252);
  const w = width ?? Math.max(0.5, roundTick(spot * 0.01));
  const strikes = generateStrikes(spot, w, strikeCount);
  return {
    spot,
    atmIv,
    dte,
    T,
    rate,
    width: w,
    skew,
    strikes: strikes.map((K) => {
      const sigma = ivSurface(atmIv, spot, K, skew);
      return {
        strike: K,
        iv: +sigma.toFixed(4),
        call: greeks({ S: spot, K, T, r: rate, sigma, type: "call" }),
        put: greeks({ S: spot, K, T, r: rate, sigma, type: "put" }),
      };
    }),
  };
}

// Pick the strike whose |delta| is closest to `targetAbsDelta` (0..1).
export function pickByDelta(chain, type, targetAbsDelta) {
  let best = null;
  let bestDiff = Infinity;
  for (const s of chain.strikes) {
    const g = type === "call" ? s.call : s.put;
    const diff = Math.abs(Math.abs(g.delta) - targetAbsDelta);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = s;
    }
  }
  return best;
}
