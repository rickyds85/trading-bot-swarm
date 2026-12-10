// Defined-risk, premium-selling option strategies. Each strategy has:
//   defaults -> base parameters (delta, volMin, requireContango, management)
//   grid     -> bounded parameter combos for the walk-forward search
//   entry({ chain, regime, volPct, termContango, params }) -> { legs } | null
//
// A leg is { type: "call"|"put", side: "short"|"long", strike, qty }. qty is per
// contract count (1 by default; the risk engine scales total contracts).
//
// Entry posture is "sell premium when vol is elevated and the regime does not
// oppose the side" — defined max loss, high win rate, income from time decay.
// `params` is the strategy.defaults merged with any search/override params.

import { pickByDelta } from "./optchain.js";

function spread(chain, type, delta) {
  const shortStrike = pickByDelta(chain, type, delta);
  if (!shortStrike) return null;
  const longStrike =
    type === "put"
      ? Math.round((shortStrike.strike - chain.width) * 100) / 100
      : Math.round((shortStrike.strike + chain.width) * 100) / 100;
  const long = chain.strikes.find((s) => s.strike === longStrike);
  if (!long) return null;
  return [
    { type, side: "short", strike: shortStrike.strike, qty: 1 },
    { type, side: "long", strike: long.strike, qty: 1 },
  ];
}

export const OPTION_STRATEGIES = [
  {
    id: "put_credit_spread",
    name: "Bull Put Credit Spread",
    category: "premium-sell",
    desc: "Sell an OTM put, buy a put one width lower. Bullish/neutral; profits from time decay.",
    defaults: {
      delta: 0.25,
      volMin: 0.6,
      requireContango: false,
      dte: 30,
      takeProfitPct: 0.5,
      lossStopPct: 0.75,
      breachExit: true,
      closeDte: 1,
    },
    grid: [
      { delta: 0.16, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.2, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.3, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 30, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 60, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 45, volMin: 0.8, lossStopPct: 0.75 },
      { delta: 0.25, dte: 45, volMin: 0.6, requireContango: true, lossStopPct: 0.75 },
      { delta: 0.25, dte: 45, volMin: 0.6, lossStopPct: 0.5 },
      { delta: 0.25, dte: 45, volMin: 0.6, lossStopPct: 1.0 },
      { delta: 0.2, dte: 45, volMin: 0.8, requireContango: true, lossStopPct: 0.5 },
      { delta: 0.3, dte: 30, volMin: 0.8, lossStopPct: 0.5 },
    ],
    entry: ({ chain, regime, volPct, termContango, params }) => {
      if (regime === "BEAR") return null;
      if ((volPct ?? 0) < params.volMin) return null;
      if (params.requireContango && termContango === false) return null;
      const legs = spread(chain, "put", params.delta);
      return legs ? { legs } : null;
    },
  },
  {
    id: "call_credit_spread",
    name: "Bear Call Credit Spread",
    category: "premium-sell",
    desc: "Sell an OTM call, buy a call one width higher. Bearish/neutral; profits from time decay.",
    defaults: {
      delta: 0.25,
      volMin: 0.6,
      requireContango: false,
      dte: 30,
      takeProfitPct: 0.5,
      lossStopPct: 0.75,
      breachExit: true,
      closeDte: 1,
    },
    grid: [
      { delta: 0.2, dte: 30, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 30, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.25, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.3, dte: 30, volMin: 0.8, lossStopPct: 0.5 },
    ],
    entry: ({ chain, regime, volPct, termContango, params }) => {
      if (regime === "BULL") return null;
      if ((volPct ?? 0) < params.volMin) return null;
      if (params.requireContango && termContango === false) return null;
      const legs = spread(chain, "call", params.delta);
      return legs ? { legs } : null;
    },
  },
  {
    id: "iron_condor",
    name: "Iron Condor",
    category: "premium-sell",
    desc: "Put credit spread + call credit spread. Neutral; profits if price stays in range.",
    defaults: {
      delta: 0.16,
      volMin: 0.6,
      requireContango: false,
      dte: 30,
      takeProfitPct: 0.5,
      lossStopPct: 0.75,
      breachExit: true,
      closeDte: 1,
    },
    grid: [
      { delta: 0.16, dte: 30, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.16, dte: 45, volMin: 0.6, lossStopPct: 0.75 },
      { delta: 0.2, dte: 30, volMin: 0.7, lossStopPct: 0.5 },
    ],
    entry: ({ chain, regime, volPct, termContango, params }) => {
      if (regime !== "CHOP") return null;
      if ((volPct ?? 0) < params.volMin) return null;
      if (params.requireContango && termContango === false) return null;
      const putLegs = spread(chain, "put", params.delta);
      const callLegs = spread(chain, "call", params.delta);
      if (!putLegs || !callLegs) return null;
      return { legs: [...putLegs, ...callLegs] };
    },
  },
  {
    id: "cash_secured_put",
    name: "Cash-Secured Put",
    category: "premium-sell",
    desc: "Sell one OTM put, cash-secured. Bullish income; risk is the strike price if assigned.",
    sizingMode: "notional", // size by cash-secured collateral, not the loss budget
    defaults: {
      delta: 0.3,
      volMin: 0.5,
      requireContango: false,
      dte: 30,
      takeProfitPct: 0.5,
      lossStopPct: 1.0,
      breachExit: true,
      closeDte: 1,
      maxRolls: 2,
      rollDte: 45,
      rollDelta: 0.3,
      rollMinCredit: 0,
    },
    grid: [
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 0 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 2, rollDte: 45, rollDelta: 0.3 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 2, rollDte: 60, rollDelta: 0.3 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 2, rollDte: 90, rollDelta: 0.3 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 3, rollDte: 60, rollDelta: 0.35 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 2, rollDte: 45, rollDelta: 0.5 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 2, rollDte: 60, rollDelta: 0.5, rollMinCredit: -0.2 },
      { delta: 0.3, dte: 30, volMin: 0.6, requireContango: true, maxRolls: 3, rollDte: 90, rollDelta: 0.5, rollMinCredit: -0.2 },
    ],
    entry: ({ chain, regime, volPct, termContango, params }) => {
      if (regime === "BEAR") return null;
      if ((volPct ?? 0) < params.volMin) return null;
      if (params.requireContango && termContango === false) return null;
      const shortStrike = pickByDelta(chain, "put", params.delta);
      return shortStrike
        ? { legs: [{ type: "put", side: "short", strike: shortStrike.strike, qty: 1 }] }
        : null;
    },
  },
];

export const OPTION_STRATEGY_BY_ID = Object.fromEntries(
  OPTION_STRATEGIES.map((s) => [s.id, s])
);
