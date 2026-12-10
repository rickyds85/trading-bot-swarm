// Backtest tool configuration. Each entry in `underlyings` is backtested for
// every trading style in src/styles.js, then styles are ranked by accuracy
// (win rate first, total return second).

export const CONFIG = {
  underlyings: ["SPY", "QQQ", "AAPL", "MSFT", "NVDA", "TSLA"],
  initialCapital: 1000, // per-symbol starting capital ($1,000 account)
  backtestBars: 750, // ~3 years of daily bars
  warmupBars: 60, // bars to skip so indicators are warmed up
  minTrades: 5, // a style needs this many trades before its stats are meaningful
  regimeProxy: "SPY", // symbol used as the market trend proxy for regime detection
  regimeSlopeBars: 20, // SMA slope lookback used to classify bull/bear
  refreshIntervalMs: 60 * 60 * 1000, // daemon re-evaluation interval (1 hour)
  paperTrading: {
    enabled: true, // auto paper-trade feature on (dry-run until dryRun is false)
    symbol: "SPY", // which symbol to trade (the regime proxy)
    notional: 1000, // target $ position size (full $1,000 account)
    dryRun: true, // log decisions instead of placing orders (set false to actually paper-trade)
  },
  paramSearch: {
    trainFrac: 0.6, // walk-forward split: train on first 60% of bars, validate on last 40%
  },
  // Paper options research engine (no orders, no broker). Models defined-risk
  // premium-selling strategies with Black-Scholes mark-to-market, fees + slippage.
  // Live options needs a margin account (FINRA $2,000 min); this is research only.
  options: {
    enabled: true,
    underlyings: ["SPY", "QQQ", "IWM", "EEM", "XLF"],
    initialCapital: 100000, // paper research account (live defined-risk sizing realistically wants $5k+)
    backtestBars: 2000, // ~8 years of daily bars (Yahoo) for a meaningful walk-forward test window
    warmupBars: 200, // bars skipped so the 200-day regime + vol percentile are valid
    strategies: ["put_credit_spread", "call_credit_spread", "iron_condor", "cash_secured_put"],
    dte: 30, // days-to-expiry (trading days) at entry (per-strategy grid can override)
    volLookback: 20, // realized-volatility window for ATM IV
    volPctWindow: 126, // trailing window for the vol-percentile entry filter
    volRiskPremium: 1.15, // ATM IV = realizedVol × this
    skew: 0.15, // put/call skew (equity-style: OTM puts richer than OTM calls)
    minIv: 0.1,
    maxIv: 2.0,
    feePerContract: 0.65, // $ per contract per side
    slippagePerShare: 0.02, // $/share adverse fill (×100 = $/contract) per side
    useVix: true, // use VIX percentile as the vol-richness signal (falls back to realized vol)
    vixSymbol: "^VIX",
    search: { trainFrac: 0.6 }, // walk-forward train/test split
    minTrades: 5,
    telegramReport: true,
    risk: {
      maxRiskPerTrade: 0.05, // max loss per trade = 5% of capital (spreads)
      maxConcurrentRisk: 0.2, // total open risk = 20% of capital
      maxNotionalPerTrade: 0.5, // max cash-secured notional per CSP = 50% of capital
      maxConcurrentNotional: 0.9, // total cash-secured notional = 90% of capital
      maxOpenPositions: 4,
      dailyLossHaltPct: 0.03, // halt new entries after -3% realized day
      maxDrawdownHaltPct: 0.15, // halt new entries when -15% from peak
    },
  },
};
