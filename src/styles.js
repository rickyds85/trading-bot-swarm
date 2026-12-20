// Trading styles. Each style is a deterministic long/flat strategy:
//   enter(cache, i)  -> true to open a long position when flat at bar i
//   exit(cache, i)   -> true to close the long position when in one at bar i
// Optional risk overlays (null = none) are applied by the backtest engine:
//   takeProfit  -> exit when return >= +X (fraction)
//   stopLoss    -> exit when return <= -X
//   maxHold     -> exit after X bars in the trade
// All signal helpers are null-safe so a style simply stays flat until its
// indicators have enough history.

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
  return (
    i > 0 &&
    a[i] != null && a[i - 1] != null &&
    a[i] > level && a[i - 1] <= level
  );
}

const above = (arr, level, i) => arr[i] != null && arr[i] > level;
const below = (arr, level, i) => arr[i] != null && arr[i] < level;

export const STYLES = [
  {
    id: "buy_hold",
    name: "Buy & Hold",
    category: "baseline",
    desc: "Baseline: buy at the first tradable bar and hold to the end.",
    enter: () => true,
    exit: () => false,
    takeProfit: null,
    stopLoss: null,
    maxHold: null,
  },

  {
    id: "sma_cross",
    name: "SMA Trend Crossover",
    category: "trend",
    desc: "Long when the 20-day SMA crosses above the 50-day SMA; exit on the reverse cross.",
    enter: (c, i) => crossUp(c.sma20, c.sma50, i),
    exit: (c, i) => crossDown(c.sma20, c.sma50, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: null,
  },

  {
    id: "golden_cross",
    name: "Golden Cross",
    category: "trend",
    desc: "Long when the 50-day SMA crosses above the 200-day SMA; exit on the death cross.",
    enter: (c, i) => crossUp(c.sma50, c.sma200, i),
    exit: (c, i) => crossDown(c.sma50, c.sma200, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: null,
  },

  {
    id: "rsi_reversion",
    name: "RSI Oversold Reversion",
    category: "mean-reversion",
    desc: "Buy when RSI drops below 30 (oversold); exit when it recovers above 55.",
    enter: (c, i) => below(c.rsi, 30, i),
    exit: (c, i) => above(c.rsi, 55, i),
    takeProfit: 0.06,
    stopLoss: 0.08,
    maxHold: 40,
  },

  {
    id: "rsi_reversion_hf",
    name: "RSI Reversion (High-Freq)",
    category: "mean-reversion",
    desc: "Higher-frequency variant: buy when RSI(10) drops below 49; exit when it recovers above 50. 20% of equity per trade.",
    enter: (c, i) => below(c.rsi10, 49, i),
    exit: (c, i) => above(c.rsi10, 50, i),
    takeProfit: 0.06,
    stopLoss: 0.08,
    maxHold: 40,
    positionSize: 0.2,
  },

  {
    id: "rsi_momentum",
    name: "RSI Momentum",
    category: "momentum",
    desc: "Buy when RSI crosses above 50; exit when it falls back below 45.",
    enter: (c, i) => crossUpLevel(c.rsi, 50, i),
    exit: (c, i) => below(c.rsi, 45, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 60,
  },

  {
    id: "bb_reversion",
    name: "Bollinger Reversion",
    category: "mean-reversion",
    desc: "Buy when price closes below the lower Bollinger Band; exit at the middle band.",
    enter: (c, i) => below(c.bollinger.percentB, 0, i),
    exit: (c, i) => above(c.bollinger.percentB, 0.5, i),
    takeProfit: 0.06,
    stopLoss: 0.08,
    maxHold: 40,
  },

  {
    id: "bb_breakout",
    name: "Bollinger Breakout",
    category: "breakout",
    desc: "Buy when price closes above the upper Bollinger Band; exit back below the middle band.",
    enter: (c, i) => above(c.bollinger.percentB, 1, i),
    exit: (c, i) => below(c.bollinger.percentB, 0.5, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 60,
  },

  {
    id: "momentum",
    name: "Rate-of-Change Momentum",
    category: "momentum",
    desc: "Buy when 10-bar return turns positive; exit when it turns negative.",
    enter: (c, i) => crossUpLevel(c.roc, 0, i),
    exit: (c, i) => below(c.roc, 0, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 60,
  },

  {
    id: "macd_cross",
    name: "MACD Crossover",
    category: "trend",
    desc: "Buy when the MACD line crosses above its signal line; exit on the reverse cross.",
    enter: (c, i) => crossUpLevel(c.macd.hist, 0, i),
    exit: (c, i) => below(c.macd.hist, 0, i),
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 80,
  },

  {
    id: "donchian_breakout",
    name: "Donchian Breakout",
    category: "breakout",
    desc: "Buy on a 20-day high breakout; exit on a 20-day low breakdown.",
    enter: (c, i) => above(c.donchian20.high, -Infinity, i) && c.closes[i] > c.donchian20.high[i],
    exit: (c, i) => c.closes[i] < c.donchian20.low[i],
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 80,
  },

  {
    id: "atr_breakout",
    name: "ATR Volatility Breakout",
    category: "breakout",
    desc: "Buy when price breaks above the 20-day SMA by 1.5× ATR; exit back below the SMA.",
    enter: (c, i) =>
      c.closes[i] != null && c.sma20[i] != null && c.atr[i] != null &&
      c.closes[i] > c.sma20[i] + 1.5 * c.atr[i],
    exit: (c, i) => c.closes[i] != null && c.sma20[i] != null && c.closes[i] < c.sma20[i],
    takeProfit: null,
    stopLoss: 0.1,
    maxHold: 60,
  },

  {
    id: "ema_pullback",
    name: "EMA Pullback",
    category: "trend",
    desc: "In an uptrend (above 200-day SMA), buy a dip below the 20-day EMA; exit on recovery above the 50-day EMA or trend break.",
    enter: (c, i) =>
      above(c.sma200, 0, i) && c.closes[i] > c.sma200[i] &&
      c.ema20[i] != null && c.closes[i] < c.ema20[i],
    exit: (c, i) =>
      (c.sma200[i] != null && c.closes[i] < c.sma200[i]) ||
      (c.ema50[i] != null && c.closes[i] > c.ema50[i]),
    takeProfit: 0.08,
    stopLoss: 0.08,
    maxHold: 60,
  },
];

export const STYLE_BY_ID = Object.fromEntries(STYLES.map((s) => [s.id, s]));
