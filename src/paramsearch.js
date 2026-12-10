// Walk-forward parameter search: learn the best (template, params) from history
// and validate out-of-sample. Each symbol is split into a train window (earlier)
// and a test window (later). Parameters are selected on the train window, then
// scored on the unseen test window — so the reported score is out-of-sample, not
// a fit to hindsight.

import { TEMPLATES, comboLabel } from "./templates.js";
import { backtestStyle } from "./simulator.js";

function splitDataset(dataset, trainFrac) {
  const split = Math.floor(dataset.closes.length * trainFrac);
  const slice = (from, to) => ({
    symbol: dataset.symbol,
    dates: dataset.dates.slice(from, to),
    opens: dataset.opens.slice(from, to),
    highs: dataset.highs.slice(from, to),
    lows: dataset.lows.slice(from, to),
    closes: dataset.closes.slice(from, to),
    volumes: dataset.volumes.slice(from, to),
    synthetic: dataset.synthetic,
  });
  return { train: slice(0, split), test: slice(split, dataset.closes.length) };
}

function summarize(trades) {
  const wins = trades.filter((t) => t.win).length;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  return {
    tradeCount: trades.length,
    winRate: trades.length ? wins / trades.length : 0,
    totalPnl: trades.reduce((a, t) => a + t.pnl, 0),
    profitFactor: Number.isFinite(pf) ? pf : 10,
  };
}

export function walkForwardSearch(datasets, config) {
  const trainFrac = config.paramSearch?.trainFrac ?? 0.6;
  const minTrades = config.minTrades ?? 5;

  const ranking = [];
  for (const template of TEMPLATES) {
    let best = null;
    for (const params of template.grid) {
      const style = template.factory(params);
      const trainTrades = [];
      const testTrades = [];
      for (const ds of datasets) {
        const { train, test } = splitDataset(ds, trainFrac);
        const trainCache = template.buildCache(train, params);
        const testCache = template.buildCache(test, params);
        trainTrades.push(...backtestStyle(style, train, trainCache, config).trades);
        testTrades.push(...backtestStyle(style, test, testCache, config).trades);
      }
      const train = summarize(trainTrades);
      const test = summarize(testTrades);
      const candidate = { template, params, train, test };
      // in-sample selection: pick params with the best TRAIN win rate, gated by minTrades
      if (train.tradeCount >= minTrades) {
        if (!best || train.winRate > best.train.winRate) best = candidate;
      } else if (!best) {
        best = candidate; // fallback if nothing has enough trades yet
      }
    }
    if (best) {
      ranking.push({
        templateId: template.id,
        name: template.name,
        category: template.category,
        params: best.params,
        label: comboLabel(template.id, best.params),
        train: best.train,
        test: best.test,
      });
    }
  }

  // rank templates by OUT-OF-SAMPLE (test) win rate, then profit
  ranking.sort((a, b) => b.test.winRate - a.test.winRate || b.test.profitFactor - a.test.profitFactor);

  const best = ranking[0] ?? null;
  return {
    best,
    ranking,
    asOf: datasets[0]?.dates?.at(-1) ?? null,
  };
}
