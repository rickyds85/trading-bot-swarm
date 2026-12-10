# Trading Style Backtester

Backtest a catalog of named **trading styles** against **Alpaca** historical
data and rank them by **accuracy** — win rate first, then total return — so you
can see which style is worth trading.

Built with Node.js (no build step). Served as a single-page dashboard.

## What it does

- A fixed catalog of **12 trading styles** — trend-following, mean-reversion,
  momentum, breakout, and a buy-and-hold baseline. Each style is a *deterministic
  long/flat* stock strategy with explicit entry and exit rules (no online
  learning, no parameter fitting).
- Each style is backtested across every underlying (`SPY`, `QQQ`, `AAPL`, `MSFT`,
  `NVDA`, `TSLA` by default) on **split-adjusted daily bars from Alpaca** (IEX
  feed for paper keys), with Yahoo Finance and deterministic synthetic data as
  fallbacks.
- Styles are **ranked by win rate first, then total return** — the "most
  accurate" style sits at the top of the dashboard. Profit factor, max drawdown,
  Sharpe, and per-symbol breakdown are shown alongside.

## Underlyings

`SPY`, `QQQ`, `AAPL`, `MSFT`, `NVDA`, `TSLA` — configurable in `src/config.js`.

## Trading styles

| Style | Category | Entry / exit idea |
|-------|----------|-------------------|
| Buy & Hold | baseline | Hold the whole period (benchmark) |
| SMA Trend Crossover | trend | 20-day SMA crosses 50-day SMA |
| Golden Cross | trend | 50-day SMA crosses 200-day SMA |
| RSI Oversold Reversion | mean-reversion | RSI < 30 buy, RSI > 55 sell |
| RSI Momentum | momentum | RSI crosses 50 up, 45 down |
| Bollinger Reversion | mean-reversion | Close below lower band, exit at mid |
| Bollinger Breakout | breakout | Close above upper band, exit at mid |
| Rate-of-Change Momentum | momentum | 10-bar return turns positive/negative |
| MACD Crossover | trend | MACD crosses signal line |
| Donchian Breakout | breakout | 20-day high/low breakout |
| ATR Volatility Breakout | breakout | Close > SMA20 + 1.5×ATR |
| EMA Pullback | trend | Uptrend dip below EMA20, recover EMA50 |

Each style can carry its own take-profit / stop-loss / max-hold overlay
(`src/styles.js`).

## Run it

```bash
npm install
npm start
```

Then open http://localhost:8787.

- The backtests run automatically on startup.
- **Re-run Backtest** re-pulls data and recomputes the ranking.

## Test

```bash
npm test
```

## Honest caveats

- **These are rule-based strategies, not fitted models** — there is no training
  set, so a style's win rate is a real historical property of its rules. That
  said, a high win rate can still hide a negative return (small wins, big losses)
  or simply be period-luck; check profit factor, max drawdown, and the per-symbol
  breakdown before believing a number.
- **Win rate ≠ profit.** The dashboard ranks by win rate first, but shows return
  right next to it. A style with fewer than `minTrades` trades is flagged `*` as
  not statistically meaningful.
- **Past performance does not predict future results.** Markets change; a style
  that worked over the last ~3 years may stop working.
- **Long/flat only.** No shorting, no leverage, no fees/slippage are modeled —
  real results will be worse after costs.

## Options research engine (paper)

A separate, broker-agnostic **paper** engine for defined-risk premium-selling
strategies — bull put / bear call credit spreads, iron condors, cash-secured
puts. It is honest on purpose:

- Prices options with Black-Scholes and **marks spreads to model every bar**,
  so theta, vega, and gamma P&L are captured (not just terminal payoff).
- Re-estimates implied vol from trailing realized vol each bar, so vol spikes
  correctly hurt short-premium positions.
- Entry filter uses the **VIX percentile** (falls back to trailing realized-vol
  percentile) plus the **vol term structure** — sell premium when vol is
  elevated and not violently expanding.
- Management closes at **take-profit**, a **loss cap** (fraction of defined
  risk), a **short-strike breach**, or 1 DTE to avoid expiration/pin/gap risk.
- Charges **fees per contract** and **slippage per share** on entry and exit.
- A **risk engine** enforces max loss per trade, max concurrent risk, max open
  positions, a daily loss halt, and a drawdown halt.
- A **walk-forward parameter search** (`src/optparamsearch.js`) selects each
  strategy's delta / DTE / vol threshold / loss stop on a train window and
  reports the **out-of-sample** test score — so the headline number is not a
  fit to hindsight.

```bash
npm run options
```

Prints a ranked summary and Telegram-reports it when
`TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` are set. No orders are ever placed.
Options backtests pull ~13 years of daily bars from Yahoo (`getYahooHistorical`),
since Alpaca's free feed caps around 1000 bars.

**Caveat:** live options needs a margin account (FINRA $2,000 minimum), and the
default `options.initialCapital` is $100,000 so results are statistically
meaningful — the $1,000 equity account is below the margin floor and cannot run
credit spreads.

## Project layout

```
server.js            Express server + REST API
src/config.js        Underlyings, capital, bar count, min trades
src/styles.js        The catalog of named trading styles
src/simulator.js     Backtest engine + per-symbol aggregation
src/indicators.js    SMA/EMA/RSI/Bollinger/MACD/ATR/ROC/Donchian
src/data.js          Alpaca bars -> Yahoo -> synthetic fallback
src/alpaca.js        Alpaca Data API v2 (historical bars)
src/db.js            SQLite trade log
src/manager.js       Orchestrator (backtests + ranking)
public/              Dashboard (HTML/CSS/JS)
test/                Node test suite
```
