// Parameterized trading-style templates. Each template is a factory over a small,
// bounded parameter grid. The walk-forward search (paramsearch.js) backtests every
// (template, params) combo to learn the best parameters from history.

import { sma, rsi, bollinger, macd, rateOfChange } from "./indicators.js";

function crossUp(a, b, i) {
  return (
    i > 0 &&
    a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null &&
    a[i] > b[i] && a[i - 1] <= b[i - 1]
  );
}

function crossDown(a, b, i) {
  return (
    i > 0 &&
    a[i] != null && b[i] != null && a[i - 1] != null && b[i - 1] != null &&
    a[i] < b[i] && a[i - 1] >= b[i - 1]
  );
}

function crossUpLevel(a, level, i) {
  return i > 0 && a[i] != null && a[i - 1] != null && a[i] > level && a[i - 1] <= level;
}

const above = (arr, level, i) => arr[i] != null && arr[i] > level;
const below = (arr, level, i) => arr[i] != null && arr[i] < level;

export const TEMPLATES = [
  {
    id: "sma_cross",
    name: "SMA Crossover",
    category: "trend",
    grid: [
      { fast: 10, slow: 40, stop: 0.05 },
      { fast: 10, slow: 50, stop: 0.1 },
      { fast: 20, slow: 40, stop: 0.1 },
      { fast: 20, slow: 50, stop: 0.05 },
      { fast: 20, slow: 60, stop: 0.1 },
      { fast: 30, slow: 50, stop: 0.1 },
    ],
    buildCache: (d, p) => ({ closes: d.closes, fast: sma(d.closes, p.fast), slow: sma(d.closes, p.slow) }),
    factory: (p) => ({
      enter: (c, i) => crossUp(c.fast, c.slow, i),
      exit: (c, i) => crossDown(c.fast, c.slow, i),
      takeProfit: null,
      stopLoss: p.stop,
      maxHold: null,
    }),
  },

  {
    id: "rsi_reversion",
    name: "RSI Oversold Reversion",
    category: "mean-reversion",
    grid: [
      { period: 14, oversold: 25, exit: 55, takeProfit: 0.06, stopLoss: 0.08, maxHold: 40 },
      { period: 14, oversold: 30, exit: 55, takeProfit: 0.06, stopLoss: 0.08, maxHold: 40 },
      { period: 14, oversold: 30, exit: 60, takeProfit: 0.04, stopLoss: 0.08, maxHold: 40 },
      { period: 14, oversold: 25, exit: 60, takeProfit: 0.08, stopLoss: 0.1, maxHold: 60 },
    ],
    buildCache: (d, p) => ({ closes: d.closes, rsi: rsi(d.closes, p.period) }),
    factory: (p) => ({
      enter: (c, i) => below(c.rsi, p.oversold, i),
      exit: (c, i) => above(c.rsi, p.exit, i),
      takeProfit: p.takeProfit,
      stopLoss: p.stopLoss,
      maxHold: p.maxHold,
    }),
  },

  {
    id: "bb_reversion",
    name: "Bollinger Reversion",
    category: "mean-reversion",
    grid: [
      { period: 20, k: 2, takeProfit: 0.06, stopLoss: 0.08, maxHold: 40 },
      { period: 20, k: 2.5, takeProfit: 0.06, stopLoss: 0.08, maxHold: 40 },
      { period: 25, k: 2, takeProfit: 0.08, stopLoss: 0.1, maxHold: 60 },
      { period: 20, k: 2, takeProfit: 0.04, stopLoss: 0.06, maxHold: 30 },
    ],
    buildCache: (d, p) => ({ closes: d.closes, bollinger: bollinger(d.closes, p.period, p.k) }),
    factory: (p) => ({
      enter: (c, i) => below(c.bollinger.percentB, 0, i),
      exit: (c, i) => above(c.bollinger.percentB, 0.5, i),
      takeProfit: p.takeProfit,
      stopLoss: p.stopLoss,
      maxHold: p.maxHold,
    }),
  },

  {
    id: "macd_cross",
    name: "MACD Crossover",
    category: "trend",
    grid: [
      { fast: 12, slow: 26, signal: 9, stop: 0.1, maxHold: 80 },
      { fast: 8, slow: 21, signal: 5, stop: 0.1, maxHold: 80 },
      { fast: 12, slow: 26, signal: 9, stop: 0.08, maxHold: 60 },
    ],
    buildCache: (d, p) => ({ closes: d.closes, macd: macd(d.closes, p.fast, p.slow, p.signal) }),
    factory: (p) => ({
      enter: (c, i) => crossUpLevel(c.macd.hist, 0, i),
      exit: (c, i) => below(c.macd.hist, 0, i),
      takeProfit: null,
      stopLoss: p.stop,
      maxHold: p.maxHold,
    }),
  },

  {
    id: "momentum",
    name: "Rate-of-Change Momentum",
    category: "momentum",
    grid: [
      { period: 10, stop: 0.1, maxHold: 60 },
      { period: 15, stop: 0.1, maxHold: 60 },
      { period: 20, stop: 0.1, maxHold: 80 },
    ],
    buildCache: (d, p) => ({ closes: d.closes, roc: rateOfChange(d.closes, p.period) }),
    factory: (p) => ({
      enter: (c, i) => crossUpLevel(c.roc, 0, i),
      exit: (c, i) => below(c.roc, 0, i),
      takeProfit: null,
      stopLoss: p.stop,
      maxHold: p.maxHold,
    }),
  },
];

export function comboLabel(templateId, params) {
  return `${templateId}(${Object.entries(params).map(([k, v]) => `${k}=${v}`).join(",")})`;
}
