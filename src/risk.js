// Account-level risk engine — the layer where capital preservation actually
// lives, independent of any strategy. Enforces:
//   - max loss per trade (% of capital) for defined-risk strategies (spreads)
//   - max notional per trade + total notional for cash-secured puts
//   - max number of concurrent positions
//   - a daily loss halt (no new entries for the rest of the day)
//   - a drawdown halt (no new entries while below a peak-to-trough threshold)
//
// The simulator drives it: beginBar() each bar, sizeFor()/onOpen() at entry,
// onClose() at exit. A position is described by { maxLoss, collateral, mode }:
//   - mode "defined-risk" (spreads/condors): size by max loss vs loss budgets
//   - mode "notional"     (cash-secured puts): size by collateral vs notional budgets

export class RiskEngine {
  constructor(cfg = {}) {
    this.cfg = {
      maxRiskPerTrade: cfg.maxRiskPerTrade ?? 0.05,
      maxConcurrentRisk: cfg.maxConcurrentRisk ?? 0.2,
      maxNotionalPerTrade: cfg.maxNotionalPerTrade ?? 0.5,
      maxConcurrentNotional: cfg.maxConcurrentNotional ?? 0.9,
      maxOpenPositions: cfg.maxOpenPositions ?? 4,
      dailyLossHaltPct: cfg.dailyLossHaltPct ?? 0.03,
      maxDrawdownHaltPct: cfg.maxDrawdownHaltPct ?? 0.15,
    };
    this.capital = 0;
    this.peakCapital = 0;
    this.openRisk = 0;
    this.openNotional = 0;
    this.openCount = 0;
    this.day = null;
    this.dailyPnl = 0;
    this.haltedReason = null;
  }

  // Called at the start of each bar with current account equity and bar date.
  // Resets the daily P&L when the date rolls over, then recomputes halt state.
  beginBar(date, capital) {
    this.capital = capital;
    this.peakCapital = Math.max(this.peakCapital, capital);
    if (this.day !== date) {
      this.day = date;
      this.dailyPnl = 0;
    }
    this.haltedReason = this.computeHalt();
    return this.haltedReason;
  }

  computeHalt() {
    const cfg = this.cfg;
    if (!(this.capital > 0)) return "capital_exhausted";
    const dd = (this.capital - this.peakCapital) / this.peakCapital;
    if (dd <= -cfg.maxDrawdownHaltPct) return "drawdown_halt";
    if (this.dailyPnl <= -cfg.dailyLossHaltPct * this.capital) return "daily_loss_halt";
    return null;
  }

  checkHalt() {
    return this.computeHalt();
  }

  // How many contracts of a position described by `risk` fit within all limits.
  // Returns 0 when the position cannot be opened (halted or no room).
  sizeFor(risk) {
    const { maxLoss, collateral = maxLoss, mode = "defined-risk" } = risk;
    const cfg = this.cfg;
    if (this.checkHalt()) return 0;
    if (!(maxLoss > 0) || !(this.capital > 0)) return 0;

    let byBudget = Infinity;
    if (mode === "notional") {
      if (!(collateral > 0)) return 0;
      byBudget = Math.floor((cfg.maxNotionalPerTrade * this.capital) / collateral);
      const remaining = cfg.maxConcurrentNotional * this.capital - this.openNotional;
      if (remaining < collateral) return 0;
    } else {
      byBudget = Math.floor((cfg.maxRiskPerTrade * this.capital) / maxLoss);
      const remaining = cfg.maxConcurrentRisk * this.capital - this.openRisk;
      if (remaining < maxLoss) return 0;
    }
    if (byBudget < 1) return 0;

    const byCount = cfg.maxOpenPositions - this.openCount;
    if (byCount < 1) return 0;

    return Math.max(1, Math.min(byBudget, byCount));
  }

  onOpen(risk) {
    const { maxLoss, collateral = maxLoss, mode = "defined-risk" } = risk;
    if (mode === "notional") this.openNotional += collateral;
    else this.openRisk += maxLoss;
    this.openCount += 1;
  }

  onClose(risk, pnl, date) {
    const { maxLoss, collateral = maxLoss, mode = "defined-risk" } = risk;
    if (mode === "notional") this.openNotional = Math.max(0, this.openNotional - collateral);
    else this.openRisk = Math.max(0, this.openRisk - maxLoss);
    this.openCount = Math.max(0, this.openCount - 1);
    if (date === this.day) this.dailyPnl += pnl;
  }
}
