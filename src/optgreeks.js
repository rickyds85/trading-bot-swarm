// Black-Scholes option pricing and Greeks for European options.
//
// Used to mark defined-risk option spreads to model during backtests so that
// theta, vega, and gamma P&L are captured — not just the terminal payoff.
// Equity options are American (early-exercise risk on dividends), but for the
// short-dated, OTM credit spreads this engine trades, the European model is a
// standard, close approximation.
//
// Conventions:
//   - prices are per share (×100 for one contract)
//   - theta is per year (divide by 365 for per-calendar-day)
//   - vega is per 1.0 absolute change in volatility (÷100 for per-1-vol-point)

export function normPdf(x) {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

// Cumulative standard normal via Abramowitz & Stegun 7.1.26 (erf approximation).
export function normCdf(x) {
  const p = 0.3275911;
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + p * ax);
  const erf =
    1 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-ax * ax);
  return 0.5 * (1 + sign * erf);
}

export function intrinsic(S, K, type) {
  return type === "call" ? Math.max(S - K, 0) : Math.max(K - S, 0);
}

export function bsPrice({ S, K, T, r = 0, sigma, type }) {
  if (!(S > 0) || !(K > 0)) return 0;
  if (T <= 0 || sigma <= 0) return intrinsic(S, K, type);
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  if (type === "call") {
    return S * normCdf(d1) - K * Math.exp(-r * T) * normCdf(d2);
  }
  return K * Math.exp(-r * T) * normCdf(-d2) - S * normCdf(-d1);
}

export function greeks({ S, K, T, r = 0, sigma, type }) {
  const price = bsPrice({ S, K, T, r, sigma, type });
  if (!(S > 0) || T <= 0 || sigma <= 0) {
    const delta = type === "call" ? (S > K ? 1 : 0) : S > K ? 0 : -1;
    return { price, delta, gamma: 0, theta: 0, vega: 0, iv: sigma };
  }
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;
  const pdf = normPdf(d1);
  const gamma = pdf / (S * sigma * sqrtT);
  const vega = S * pdf * sqrtT;
  const delta = type === "call" ? normCdf(d1) : normCdf(d1) - 1;
  const thetaCall =
    -S * pdf * sigma / (2 * sqrtT) - r * K * Math.exp(-r * T) * normCdf(d2);
  const thetaPut =
    -S * pdf * sigma / (2 * sqrtT) + r * K * Math.exp(-r * T) * normCdf(-d2);
  return {
    price,
    delta,
    gamma,
    theta: type === "call" ? thetaCall : thetaPut,
    vega,
    iv: sigma,
  };
}
