// Options research orchestrator. Loads underlying bars (plus VIX when enabled),
// runs a walk-forward parameter search for each defined-risk strategy, then
// reports the OUT-OF-SAMPLE test score alongside the learned parameters.
// Paper/research only — this module never places orders.

import { getYahooHistorical } from "./data.js";
import { OPTION_STRATEGIES, OPTION_STRATEGY_BY_ID } from "./optstrategy.js";
import { backtestOptionsStrategy, aggregateOptionResults, ivPercentileSeries } from "./optsimulator.js";
import { walkForwardOptionSearch } from "./optparamsearch.js";
import { sendTelegram } from "./notify.js";
import { CONFIG } from "./config.js";

export class OptionsManager {
  constructor(config = CONFIG) {
    this.config = config;
    this.datasets = [];
    this.results = [];
    this.status = "initializing";
    this.vixAvailable = false;
  }

  buildVolContext(ds, vixDs) {
    if (!vixDs) return { vixPct: null };
    const vixPct = ivPercentileSeries(vixDs.closes, this.config.options?.volPctWindow ?? 126);
    const map = new Map();
    for (let i = 0; i < vixDs.closes.length; i++) {
      if (vixPct[i] != null) map.set(vixDs.dates[i], vixPct[i]);
    }
    return { vixPct: ds.dates.map((d) => map.get(d) ?? null) };
  }

  async run() {
    const opt = this.config.options ?? {};
    this.status = "loading data";
    this.datasets = [];
    for (const sym of opt.underlyings ?? []) {
      this.datasets.push(await getYahooHistorical(sym, opt.backtestBars ?? 2000));
    }

    let vixDs = null;
    if (opt.useVix) {
      const v = await getYahooHistorical(opt.vixSymbol ?? "^VIX", opt.backtestBars ?? 2000);
      if (v && !v.synthetic) {
        vixDs = v;
        this.vixAvailable = true;
      }
    }
    const volContexts = this.datasets.map((ds) => this.buildVolContext(ds, vixDs));

    this.status = "searching";
    this.results = [];
    const strategyIds = opt.strategies ?? OPTION_STRATEGIES.map((s) => s.id);
    for (const id of strategyIds) {
      const strategy = OPTION_STRATEGY_BY_ID[id];
      if (!strategy) continue;
      const search = walkForwardOptionSearch(strategy, this.datasets, this.config, volContexts);
      const bestParams = search.best?.params ?? {};
      const perSymbol = [];
      for (let k = 0; k < this.datasets.length; k++) {
        perSymbol.push(
          backtestOptionsStrategy(strategy, this.datasets[k], this.config, {
            params: bestParams,
            volContext: volContexts[k],
          })
        );
      }
      const full = aggregateOptionResults(strategy, perSymbol, this.config);
      this.results.push({
        id: strategy.id,
        name: strategy.name,
        category: strategy.category,
        bestParams,
        oos: search.best?.test ?? null,
        train: search.best?.train ?? null,
        full,
      });
    }

    this.results.sort(
      (a, b) =>
        (b.oos?.profitFactor ?? 0) - (a.oos?.profitFactor ?? 0) ||
        (b.oos?.winRate ?? 0) - (a.oos?.winRate ?? 0)
    );
    this.status = "ready";

    const text = this.reportText();
    if (opt.telegramReport) await sendTelegram(text);
    return { text, results: this.results, state: this.getState() };
  }

  labelFor(params) {
    const p = params ?? {};
    const parts = [];
    if (p.delta != null) parts.push(`δ${p.delta}`);
    if (p.dte != null) parts.push(`${p.dte}D`);
    if (p.volMin != null) parts.push(`vol≥${p.volMin}`);
    if (p.lossStopPct != null) parts.push(`stop${Math.round(p.lossStopPct * 100)}%`);
    if (p.requireContango) parts.push("ctg");
    if ((p.maxRolls ?? 0) > 0) parts.push(`roll${p.maxRolls}`);
    return parts.join(" ");
  }

  reportText() {
    const opt = this.config.options ?? {};
    const fee = opt.feePerContract ?? 0.65;
    const slip = (opt.slippagePerShare ?? 0.02).toFixed(2);
    const filter = this.vixAvailable ? "VIX" : "realized-vol";
    const lines = [];
    lines.push(`📊 Options paper report (${new Date().toISOString().slice(0, 10)})`);
    lines.push(
      `Capital $${(opt.initialCapital ?? 100000).toLocaleString()} · ` +
        `${opt.underlyings?.join(", ") ?? ""} · walk-forward · ${filter} filter`
    );
    lines.push("");
    for (const r of this.results) {
      const o = r.oos ?? {};
      const star = (o.tradeCount ?? 0) >= (opt.minTrades ?? 5) ? "" : "*";
      lines.push(`${r.name} [${this.labelFor(r.bestParams)}]`);
      lines.push(
        `  ${star}OOS: win ${((o.winRate ?? 0) * 100).toFixed(0)}% · ${o.tradeCount ?? 0} tr · ` +
          `PF ${(o.profitFactor ?? 0).toFixed(2)} · PnL $${(o.totalPnl ?? 0).toFixed(0)}`
      );
      lines.push(
        `  full: ret ${((r.full?.totalReturn ?? 0) * 100).toFixed(1)}% · ` +
          `DD ${((r.full?.maxDrawdown ?? 0) * 100).toFixed(1)}% · ` +
          `sharpe ${(r.full?.sharpe ?? 0).toFixed(2)}`
      );
    }
    lines.push("");
    lines.push(
      `⚠️ Paper only — no orders. Fees $${fee}/contract + $${slip}/share slippage. ` +
        `OOS = out-of-sample; * = <${opt.minTrades ?? 5} trades.`
    );
    return lines.join("\n");
  }

  getState() {
    return {
      status: this.status,
      underlyings: this.config.options?.underlyings ?? [],
      initialCapital: this.config.options?.initialCapital ?? 100000,
      risk: this.config.options?.risk ?? {},
      vixAvailable: this.vixAvailable,
      results: this.results,
    };
  }
}
