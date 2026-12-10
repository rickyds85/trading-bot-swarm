// Orchestrator: loads historical data, backtests every trading style across all
// underlyings, ranks the styles by accuracy (win rate first, return second), and
// exposes a snapshot for the dashboard.

import { CONFIG } from "./config.js";
import { STYLES } from "./styles.js";
import { buildIndicatorCache, backtestStyle, aggregateStyleResults } from "./simulator.js";
import { getHistorical } from "./data.js";
import { insertTrade, clearTrades, queryTrades, dbStats } from "./db.js";
import { currentRegime } from "./regime.js";
import { reconcilePaperPosition } from "./executor.js";
import { sendTelegram } from "./notify.js";
import { walkForwardSearch } from "./paramsearch.js";

export class Manager {
  constructor(config = CONFIG) {
    this.config = config;
    this.datasets = [];
    this.cacheMap = new Map();
    this.results = [];
    this.best = null;
    this.regime = null;
    this.recommendation = null;
    this.execution = null;
    this.lastRegimeLabel = null;
    this.learned = null;
    this.ready = false;
    this.status = "initializing";
  }

  async init() {
    await this.loadData(false);
    await this.runBacktests();
    await this.execute();
    this.ready = true;
    this.status = "ready";
    await sendTelegram(
      `🤖 Bot online — regime ${this.regime?.label}, recommend ${this.recommendation?.styleName ?? "none"}`
    );
  }

  async loadData(forceRefresh = false) {
    this.status = "loading data";
    this.datasets = [];
    this.cacheMap = new Map();
    for (const sym of this.config.underlyings) {
      const ds = await getHistorical(sym, this.config.backtestBars, forceRefresh);
      this.datasets.push(ds);
      this.cacheMap.set(sym, buildIndicatorCache(ds));
    }
    this.regime = currentRegime(this.datasets, this.config);
    if (this.lastRegimeLabel && this.regime.label !== this.lastRegimeLabel) {
      await sendTelegram(
        `📊 Regime change: ${this.lastRegimeLabel} → ${this.regime.label} (confidence ${this.regime.confidence}, breadth ${this.regime.breadth})`
      );
    }
    this.lastRegimeLabel = this.regime.label;
    this.learned = walkForwardSearch(this.datasets, this.config);
  }

  // Re-pull the latest bars and recompute regime + rankings (used by the daemon loop).
  async refresh() {
    await this.loadData(true);
    await this.runBacktests();
    await this.execute();
    this.status = "ready";
  }

  async runBacktests() {
    this.status = "backtesting";
    this.results = [];
    clearTrades();
    for (const style of STYLES) {
      const perSymbol = [];
      for (const ds of this.datasets) {
        const res = backtestStyle(style, ds, this.cacheMap.get(ds.symbol), this.config);
        perSymbol.push(res);
        for (const t of res.trades) insertTrade(t);
      }
      this.results.push(aggregateStyleResults(style, perSymbol, this.config));
    }

    // Accuracy first: rank by pooled win rate, then total return.
    this.results.sort(
      (a, b) => b.winRate - a.winRate || b.totalReturn - a.totalReturn
    );
    this.results.forEach((r, idx) => (r.rank = idx + 1));
    this.best = this.results[0] ?? null;
    this.recommendation = this.computeRecommendation();
    this.status = "ready";
  }

  // Best style for the current regime: rank that regime's historical trades by
  // win rate first, then profit factor, requiring a minimum number of trades.
  // The buy-and-hold baseline is a benchmark, not a candidate style, so it is
  // excluded from recommendations.
  computeRecommendation() {
    const regime = this.regime?.label || "CHOP";
    const candidates = this.results
      .filter((r) => r.category !== "baseline")
      .map((r) => ({ id: r.id, name: r.name, stats: r.byRegime?.[regime] ?? null }))
      .filter((c) => c.stats && c.stats.tradeCount >= this.config.minTrades);
    if (!candidates.length) return null;
    candidates.sort(
      (a, b) => b.stats.winRate - a.stats.winRate || b.stats.profitFactor - a.stats.profitFactor
    );
    const best = candidates[0];
    return {
      regime,
      styleId: best.id,
      styleName: best.name,
      winRate: +best.stats.winRate.toFixed(3),
      profitFactor: +best.stats.profitFactor.toFixed(2),
      tradeCount: best.stats.tradeCount,
    };
  }

  // Reconcile the paper account position with the current recommendation.
  // No-op unless paperTrading.enabled; dryRun logs instead of ordering.
  async execute() {
    if (!this.config.paperTrading?.enabled) {
      this.execution = { action: "none", reason: "disabled" };
      return this.execution;
    }
    try {
      this.execution = await reconcilePaperPosition({
        recommendation: this.recommendation,
        learned: this.learned?.best ?? null,
        datasets: this.datasets,
        cacheMap: this.cacheMap,
        config: this.config,
      });
      const a = this.execution.action;
      if ((a === "buy" || a === "sell") && !this.config.paperTrading.dryRun) {
        await sendTelegram(
          `📈 ${a.toUpperCase()} ${this.execution.qty} ${this.execution.symbol} (${this.execution.style})`
        );
      }
    } catch (e) {
      this.execution = { action: "error", reason: e.message };
      console.error("[execute] failed:", e.message);
      await sendTelegram(`⚠️ Trading bot error: ${e.message}`);
    }
    return this.execution;
  }

  getState() {
    return {
      ready: this.ready,
      status: this.status,
      underlyings: this.config.underlyings,
      initialCapital: this.config.initialCapital,
      bars: this.config.backtestBars,
      minTrades: this.config.minTrades,
      regime: this.regime,
      recommendation: this.recommendation,
      learned: this.learned,
      execution: this.execution,
      paperTrading: this.config.paperTrading,
      best: this.best,
      styles: this.results,
      db: { ...dbStats(), recent: queryTrades({ limit: 25 }) },
    };
  }
}
