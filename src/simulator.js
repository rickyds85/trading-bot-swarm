// Backtest engine: replay historical price bars and simulate each trading style
// as a long/flat stock strategy (all-in on entries, fully out on exits).

import { CONFIG } from "./config.js";
import * as indicators from "./indicators.js";
import { regimeSeries, BULL, BEAR, CHOP } from "./regime.js";

export function buildIndicatorCache(dataset) {
  const { closes, highs, lows } = dataset;
  const bb = indicators.bollinger(closes, 20, 2);
  const donchian20 = indicators.donchian(closes, 20);
  return {
    closes,
    sma20: indicators.sma(closes, 20),
    sma50: indicators.sma(closes, 50),
    sma200: indicators.sma(closes, 200),
    ema20: indicators.ema(closes, 20),
    ema50: indicators.ema(closes, 50),
    rsi: indicators.rsi(closes, 14),
    rsi10: indicators.rsi(closes, 10),
    bollinger: bb,
    macd: indicators.macd(closes, 12, 26, 9),
    atr: indicators.atr(highs, lows, closes, 14),
    roc: indicators.rateOfChange(closes, 10),
    donchian20,
    regime: regimeSeries(closes, 200, 20),
  };
}

export function backtestStyle(style, dataset, cache, config = CONFIG) {
  const closes = dataset.closes;
  const dates = dataset.dates;
  const n = closes.length;
  const warmup = Math.max(config.warmupBars, 0);

  let cash = config.initialCapital;
  let shares = 0;
  let entryPrice = 0;
  let entryBar = -1;
  let entryRegime = "CHOP";
  const trades = [];
  const equityCurve = [];

  for (let i = warmup; i < n; i++) {
    const price = closes[i];
    if (!(price > 0)) {
      equityCurve.push({ i, equity: cash + shares * price });
      continue;
    }

    if (shares === 0) {
      if (style.enter(cache, i)) {
        const size = style.positionSize != null ? style.positionSize : 1;
        const notional = cash * size; // deploy `positionSize` fraction of current equity
        shares = notional / price;
        if (shares > 0) {
          cash -= shares * price;
          entryPrice = price;
          entryBar = i;
          entryRegime = cache.regime?.[i] ?? "CHOP";
        }
      }
    } else {
      const ret = price / entryPrice - 1;
      const held = i - entryBar;
      let exit = false;
      let reason = null;
      if (style.takeProfit != null && ret >= style.takeProfit) {
        exit = true;
        reason = "take_profit";
      } else if (style.stopLoss != null && ret <= -style.stopLoss) {
        exit = true;
        reason = "stop_loss";
      } else if (style.maxHold != null && held >= style.maxHold) {
        exit = true;
        reason = "max_hold";
      } else if (style.exit(cache, i)) {
        exit = true;
        reason = "signal";
      }

      if (exit || i === n - 1) {
        if (!reason) reason = "end_of_data";
        cash += shares * price;
        const pnl = (price - entryPrice) * shares;
        trades.push({
          symbol: dataset.symbol,
          styleId: style.id,
          styleName: style.name,
          entryDate: dates[entryBar],
          exitDate: dates[i],
          entryPrice: +entryPrice.toFixed(2),
          exitPrice: +price.toFixed(2),
          shares,
          pnl: +pnl.toFixed(2),
          returnPct: +ret.toFixed(4),
          win: pnl > 0,
          reason,
          barsHeld: held,
          regime: entryRegime,
        });
        shares = 0;
        entryPrice = 0;
        entryBar = -1;
      }
    }

    equityCurve.push({ i, equity: cash + shares * price });
  }

  const wins = trades.filter((t) => t.win).length;
  const losses = trades.length - wins;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);
  const winRate = trades.length ? wins / trades.length : 0;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  const totalReturn = totalPnl / config.initialCapital;
  const avgWin = wins ? grossWin / wins : 0;
  const avgLoss = losses ? grossLoss / losses : 0;

  let peak = -Infinity;
  let maxDD = 0;
  for (const p of equityCurve) {
    peak = Math.max(peak, p.equity);
    if (peak > 0) maxDD = Math.min(maxDD, (p.equity - peak) / peak);
  }

  const rets = [];
  for (let i = 1; i < equityCurve.length; i++) {
    const prev = equityCurve[i - 1].equity;
    if (prev > 0) rets.push(equityCurve[i].equity / prev - 1);
  }
  const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
  const variance =
    rets.length > 1 ? rets.reduce((a, b) => a + (b - mean) ** 2, 0) / (rets.length - 1) : 0;
  const sd = Math.sqrt(variance);
  const sharpe = sd > 0 ? (mean / sd) * Math.sqrt(252) : 0;

  return {
    symbol: dataset.symbol,
    styleId: style.id,
    styleName: style.name,
    trades,
    tradeCount: trades.length,
    wins,
    losses,
    winRate,
    totalPnl,
    totalReturn,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : 10,
    avgWin,
    avgLoss,
    maxDrawdown: maxDD,
    sharpe,
    isLongAtEnd: trades.length > 0 && trades[trades.length - 1].reason === "end_of_data",
    equityCurve,
  };
}

// Aggregate a list of trades into summary stats, shared by the overall row and
// the per-regime breakdown.
function summarizeTrades(trades) {
  const tradeCount = trades.length;
  const wins = trades.filter((t) => t.win).length;
  const losses = tradeCount - wins;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  return {
    tradeCount,
    wins,
    losses,
    winRate: tradeCount ? wins / tradeCount : 0,
    totalPnl,
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : 10,
    avgWin: wins ? grossWin / wins : 0,
    avgLoss: losses ? grossLoss / losses : 0,
  };
}

// Pool per-symbol results for one style into a single aggregate summary.
export function aggregateStyleResults(style, perSymbol, config = CONFIG) {
  const trades = perSymbol.flatMap((r) => r.trades);
  const tradeCount = trades.length;
  const wins = trades.filter((t) => t.win).length;
  const losses = tradeCount - wins;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);
  const symbols = perSymbol.length || 1;
  const profitFactor = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;

  return {
    id: style.id,
    name: style.name,
    category: style.category,
    desc: style.desc,
    tradeCount,
    wins,
    losses,
    winRate: tradeCount ? wins / tradeCount : 0,
    totalPnl,
    totalReturn: totalPnl / (config.initialCapital * symbols),
    profitFactor: Number.isFinite(profitFactor) ? profitFactor : 10,
    avgWin: wins ? grossWin / wins : 0,
    avgLoss: losses ? grossLoss / losses : 0,
    maxDrawdown: Math.min(...perSymbol.map((r) => r.maxDrawdown)),
    sharpe: perSymbol.reduce((a, r) => a + r.sharpe, 0) / symbols,
    meaningful: tradeCount >= config.minTrades,
    byRegime: {
      [BULL]: summarizeTrades(trades.filter((t) => t.regime === BULL)),
      [BEAR]: summarizeTrades(trades.filter((t) => t.regime === BEAR)),
      [CHOP]: summarizeTrades(trades.filter((t) => t.regime === CHOP)),
    },
    perSymbol: perSymbol.map((r) => ({
      symbol: r.symbol,
      winRate: r.winRate,
      totalReturn: r.totalReturn,
      totalPnl: r.totalPnl,
      tradeCount: r.tradeCount,
      sharpe: r.sharpe,
      maxDrawdown: r.maxDrawdown,
    })),
  };
}
