// Walk-forward parameter search for options strategies. Splits each underlying
// into train (earlier) / test (later) windows, selects parameters on TRAIN using
// profit factor (gated by minimum trades), and reports the OUT-OF-SAMPLE test
// score so the headline number is not a fit to hindsight.

import { backtestOptionsStrategy } from "./optsimulator.js";

function splitDataset(ds, trainFrac) {
  const split = Math.floor(ds.closes.length * trainFrac);
  const slice = (from, to) => ({
    symbol: ds.symbol,
    dates: ds.dates.slice(from, to),
    opens: ds.opens.slice(from, to),
    highs: ds.highs.slice(from, to),
    lows: ds.lows.slice(from, to),
    closes: ds.closes.slice(from, to),
    volumes: ds.volumes.slice(from, to),
    synthetic: ds.synthetic,
  });
  return { train: slice(0, split), test: slice(split, ds.closes.length) };
}

function sliceVolContext(vc, from, to) {
  if (!vc) return null;
  return { vixPct: vc.vixPct ? vc.vixPct.slice(from, to) : null };
}

function poolResults(results) {
  const trades = results.flatMap((r) => r.trades);
  const wins = trades.filter((t) => t.win).length;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  return {
    tradeCount: trades.length,
    wins,
    winRate: trades.length ? wins / trades.length : 0,
    totalPnl: +trades.reduce((a, t) => a + t.pnl, 0).toFixed(2),
    profitFactor: Number.isFinite(pf) ? pf : 10,
  };
}

export function walkForwardOptionSearch(strategy, datasets, config, volContexts = []) {
  const trainFrac = config.options?.search?.trainFrac ?? 0.6;
  const minTrades = config.options?.minTrades ?? 5;
  const grid = strategy.grid && strategy.grid.length ? strategy.grid : [{}];

  let best = null;
  const ranking = [];
  for (const params of grid) {
    const trainResults = [];
    const testResults = [];
    for (let k = 0; k < datasets.length; k++) {
      const ds = datasets[k];
      const vc = volContexts[k] ?? null;
      const { train, test } = splitDataset(ds, trainFrac);
      trainResults.push(
        backtestOptionsStrategy(strategy, train, config, {
          params,
          volContext: sliceVolContext(vc, 0, train.closes.length),
        })
      );
      testResults.push(
        backtestOptionsStrategy(strategy, test, config, {
          params,
          volContext: sliceVolContext(vc, train.closes.length, ds.closes.length),
        })
      );
    }
    const train = poolResults(trainResults);
    const test = poolResults(testResults);
    const candidate = { params, train, test };
    ranking.push(candidate);

    if (train.tradeCount < minTrades) {
      if (!best) best = candidate; // fallback when nothing qualifies yet
      continue;
    }
    if (
      !best ||
      best.train.tradeCount < minTrades ||
      train.profitFactor > best.train.profitFactor ||
      (train.profitFactor === best.train.profitFactor && train.winRate > best.train.winRate)
    ) {
      best = candidate;
    }
  }

  ranking.sort(
    (a, b) => b.test.profitFactor - a.test.profitFactor || b.test.winRate - a.test.winRate
  );

  return {
    strategyId: strategy.id,
    best: best ? { params: best.params, train: best.train, test: best.test } : null,
    ranking: ranking.map((r) => ({ params: r.params, train: r.train, test: r.test })),
  };
}
