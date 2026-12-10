// Options backtest engine. Replays daily underlying bars and simulates
// defined-risk premium-selling strategies (credit spreads / iron condors /
// cash-secured puts).
//
// Honesty guards:
//   - positions are marked to model every bar with Black-Scholes, so theta,
//     vega, and gamma P&L are captured — not just the terminal payoff;
//   - implied vol is re-estimated from trailing realized vol each bar, so a vol
//     spike correctly hurts short-premium positions;
//   - fees and per-share slippage are charged on entry and exit;
//   - management closes at take-profit, a loss cap (fraction of defined risk),
//     a short-strike breach, or 1 DTE to avoid expiration/pin/gap risk;
//   - entry uses only trailing realized vol, its percentile (or VIX percentile
//     when provided), the vol term structure, and the 200-day regime — no
//     lookahead.

import { realizedVolatility } from "./indicators.js";
import { regimeSeries } from "./regime.js";
import { bsPrice } from "./optgreeks.js";
import { ivSurface, syntheticChain, pickByDelta } from "./optchain.js";
import { RiskEngine } from "./risk.js";
import { CONFIG } from "./config.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Percentile of each value within a trailing window (no lookahead). Generic over
// any numeric series (realized vol, VIX closes, ...).
export function ivPercentileSeries(values, window = 126) {
  const out = new Array(values.length).fill(null);
  const seen = [];
  for (let i = 0; i < values.length; i++) {
    if (values[i] == null) continue;
    seen.push(values[i]);
    const recent = seen.length > window ? seen.slice(seen.length - window) : seen;
    const below = recent.filter((v) => v < values[i]).length;
    out[i] = below / recent.length;
  }
  return out;
}

// Vol term structure: true when short-term realized vol is below long-term
// (vol contracting — friendlier for selling premium), false when expanding.
export function termStructureSeries(closes, shortPeriod = 10, longPeriod = 60) {
  const short = realizedVolatility(closes, shortPeriod);
  const long = realizedVolatility(closes, longPeriod);
  const out = new Array(closes.length).fill(null);
  for (let i = 0; i < closes.length; i++) {
    if (short[i] != null && long[i] != null) out[i] = short[i] < long[i];
  }
  return out;
}

function legPremium(leg, spot, T, atmIv, skew, rate) {
  const sigma = ivSurface(atmIv, spot, leg.strike, skew);
  return bsPrice({ S: spot, K: leg.strike, T, r: rate, sigma, type: leg.type });
}

function legsValue(legs, spot, T, atmIv, skew, rate, contracts) {
  let value = 0;
  for (const leg of legs) {
    value +=
      (leg.side === "short" ? 1 : -1) *
      legPremium(leg, spot, T, atmIv, skew, rate) *
      100 *
      leg.qty *
      contracts;
  }
  return value;
}

function legCount(legs, contracts) {
  return legs.reduce((a, l) => a + l.qty, 0) * contracts;
}

function verticalWidth(legs, type) {
  const ofType = legs.filter((l) => l.type === type);
  if (ofType.length < 2) return 0;
  const short = ofType.find((l) => l.side === "short");
  const long = ofType.find((l) => l.side === "long");
  if (!short || !long) return 0;
  return type === "put" ? short.strike - long.strike : long.strike - short.strike;
}

// Capital required to hold one contract (margin for a spread, full cash
// collateral for a cash-secured put). Defined risk = collateral − credit.
function collateralPerContract(strategy, legs, mode = "defined-risk") {
  if (mode === "notional") {
    const shortPut = legs.find((l) => l.side === "short" && l.type === "put");
    return shortPut ? shortPut.strike * 100 * shortPut.qty : 0;
  }
  const width = Math.max(verticalWidth(legs, "put"), verticalWidth(legs, "call"));
  return width * 100;
}

function shortStrikes(legs) {
  let shortPut = null;
  let shortCall = null;
  for (const l of legs) {
    if (l.side !== "short") continue;
    if (l.type === "put") shortPut = l.strike;
    else shortCall = l.strike;
  }
  return { shortPut, shortCall };
}

function breached(legs, spot) {
  const { shortPut, shortCall } = shortStrikes(legs);
  return (shortPut != null && spot < shortPut) || (shortCall != null && spot > shortCall);
}

function summarizeOptionTrades(trades, initialCapital) {
  const wins = trades.filter((t) => t.win).length;
  const losses = trades.length - wins;
  const grossWin = trades.filter((t) => t.pnl > 0).reduce((a, t) => a + t.pnl, 0);
  const grossLoss = Math.abs(trades.filter((t) => t.pnl < 0).reduce((a, t) => a + t.pnl, 0));
  const totalPnl = trades.reduce((a, t) => a + t.pnl, 0);
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0;
  return {
    tradeCount: trades.length,
    wins,
    losses,
    winRate: trades.length ? wins / trades.length : 0,
    totalPnl: +totalPnl.toFixed(2),
    totalReturn: initialCapital > 0 ? totalPnl / initialCapital : 0,
    profitFactor: Number.isFinite(pf) ? pf : 10,
    avgWin: wins ? grossWin / wins : 0,
    avgLoss: losses ? grossLoss / losses : 0,
    worstTrade: trades.length ? Math.min(...trades.map((t) => t.pnl)) : 0,
    avgReturnOnRisk: trades.length
      ? trades.reduce((a, t) => a + t.returnOnRisk, 0) / trades.length
      : 0,
  };
}

function computeCurveStats(equityCurve) {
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
  return { maxDrawdown: maxDD, sharpe };
}

// `volContext` is { vixPct: number[]|null } aligned to `dataset` dates. When
// VIX percentile is missing, the engine falls back to realized-vol percentile.
export function backtestOptionsStrategy(strategy, dataset, config = CONFIG, { params = null, volContext = null } = {}) {
  const opt = config.options ?? {};
  const warmup = Math.max(opt.warmupBars ?? 200, 200);
  const closes = dataset.closes;
  const dates = dataset.dates;
  const n = closes.length;

  const p = { ...(strategy.defaults ?? {}), ...(params ?? {}) };
  const dte = p.dte ?? opt.dte ?? 30;
  const manage = {
    takeProfitPct: p.takeProfitPct ?? 0.5,
    lossStopPct: p.lossStopPct ?? 0.75,
    breachExit: p.breachExit ?? true,
    closeDte: p.closeDte ?? 1,
  };
  const rollCfg = {
    maxRolls: p.maxRolls ?? 0,
    rollDte: p.rollDte ?? dte,
    rollDelta: p.rollDelta ?? p.delta ?? 0.3,
    rollMinCredit: p.rollMinCredit ?? 0, // $/share net credit required (negative = allow a small debit roll)
  };

  const rv = realizedVolatility(closes, opt.volLookback ?? 20);
  const regime = regimeSeries(closes, 200, 20);
  const ivPct = ivPercentileSeries(rv, opt.volPctWindow ?? 126);
  const termContango = termStructureSeries(closes, 10, 60);
  const vixPct = volContext?.vixPct ?? null;

  const rate = opt.rate ?? 0;
  const vrp = opt.volRiskPremium ?? 1.15;
  const skew = opt.skew ?? 0.15;
  const minIv = opt.minIv ?? 0.1;
  const maxIv = opt.maxIv ?? 2.0;
  const fee = opt.feePerContract ?? 0.65;
  const slippagePerShare = opt.slippagePerShare ?? 0.02;

  const risk = new RiskEngine(opt.risk);
  const trades = [];
  const equityCurve = [];
  const halts = new Set();

  let cash = opt.initialCapital ?? 100000;
  let position = null;

  const sideCost = (legs, contracts) =>
    legCount(legs, contracts) * fee + legCount(legs, contracts) * slippagePerShare * 100;

  const markPosition = (pos, spot, i) => {
    const T = Math.max(daysToExpiry(pos.expiryBar, i) / 252, 0);
    const atmIv = clamp((rv[i] ?? 0.25) * vrp, minIv, maxIv);
    const mark = legsValue(pos.legs, spot, T, atmIv, skew, rate, pos.contracts);
    const closeFees = sideCost(pos.legs, pos.contracts);
    return { mark, closeFees };
  };

  // Roll a breached cash-secured put out in time for a net credit. Returns true
  // when the position was rolled in place, false when it should close instead.
  const rollPosition = (pos, spot, i) => {
    if (!(rollCfg.maxRolls > 0) || (pos.rolls ?? 0) >= rollCfg.maxRolls) return false;
    if (pos.legs.length !== 1 || pos.legs[0].side !== "short" || pos.legs[0].type !== "put") {
      return false;
    }

    const oldLeg = pos.legs[0];
    const oldT = Math.max(daysToExpiry(pos.expiryBar, i) / 252, 0);
    const atmIv = clamp((rv[i] ?? 0.25) * vrp, minIv, maxIv);
    const oldPrem = legPremium(oldLeg, spot, oldT, atmIv, skew, rate);
    const buyback = oldPrem * 100 * oldLeg.qty * pos.contracts;
    const closeFeesOld = sideCost(pos.legs, pos.contracts);

    const chain = syntheticChain({
      spot,
      realizedVol: rv[i],
      dte: rollCfg.rollDte,
      rate,
      width: opt.width ?? null,
      strikeCount: opt.strikeCount ?? 31,
      vrp,
      skew,
      minIv,
      maxIv,
    });
    const newShort = pickByDelta(chain, "put", rollCfg.rollDelta);
    if (!newShort) return false;

    const newPrem = newShort.put.price;
    if (!(newPrem - oldPrem >= rollCfg.rollMinCredit)) return false; // net-credit (or small-debit) roll only

    const newLegs = [{ type: "put", side: "short", strike: newShort.strike, qty: oldLeg.qty }];
    const newCredit = newPrem * 100 * oldLeg.qty * pos.contracts;
    const entryFeesNew = sideCost(newLegs, pos.contracts);

    // Bank the old leg's P&L, then open the new leg.
    pos.realized = (pos.realized ?? 0) + (pos.credit - buyback - closeFeesOld);
    cash += newCredit - buyback - closeFeesOld - entryFeesNew;
    pos.legs = newLegs;
    pos.credit = newCredit;
    pos.entryFees = entryFeesNew;
    pos.expiryBar = i + rollCfg.rollDte;
    pos.rolls = (pos.rolls ?? 0) + 1;
    return true;
  };

  for (let i = warmup; i < n; i++) {
    const date = dates[i];
    const spot = closes[i];

    let equity = cash;
    if (position) {
      const { mark, closeFees } = markPosition(position, spot, i);
      equity = cash - mark - closeFees;
    }

    const halt = risk.beginBar(date, equity);
    if (halt) halts.add(halt);

    if (position) {
      const { mark, closeFees } = markPosition(position, spot, i);
      const dteLeft = daysToExpiry(position.expiryBar, i);

      let close = false;
      let reason = null;
      if (mark <= (1 - manage.takeProfitPct) * position.credit) {
        close = true;
        reason = "take_profit";
      } else if (mark >= position.credit + manage.lossStopPct * position.maxLoss) {
        close = true;
        reason = "loss_stop";
      } else if (manage.breachExit && breached(position.legs, spot)) {
        if (!rollPosition(position, spot, i)) {
          close = true;
          reason = "breach";
        }
      } else if (dteLeft <= manage.closeDte) {
        close = true;
        reason = "expiry_management";
      } else if (i === n - 1) {
        close = true;
        reason = "end_of_data";
      }

      if (close) {
        cash -= mark + closeFees;
        const pnl =
          (position.realized ?? 0) + position.credit - mark - position.entryFees - closeFees;
        risk.onClose(
          { maxLoss: position.maxLoss, collateral: position.collateral, mode: position.mode },
          pnl,
          date
        );
        trades.push({
          symbol: dataset.symbol,
          strategyId: strategy.id,
          strategyName: strategy.name,
          entryDate: position.entryDate,
          exitDate: date,
          entryBar: position.entryBar,
          exitBar: i,
          contracts: position.contracts,
          legs: position.legs.map((l) => ({
            type: l.type,
            side: l.side,
            strike: l.strike,
            qty: l.qty,
          })),
          credit: +position.credit.toFixed(2),
          maxLoss: +position.maxLoss.toFixed(2),
          entryFees: +position.entryFees.toFixed(2),
          pnl: +pnl.toFixed(2),
          returnOnRisk: position.maxLoss > 0 ? pnl / position.maxLoss : 0,
          win: pnl > 0,
          reason,
          rolls: position.rolls ?? 0,
          barsHeld: i - position.entryBar,
          regime: position.entryRegime,
        });
        position = null;
      }
    } else if (rv[i] != null && spot > 0) {
      const chain = syntheticChain({
        spot,
        realizedVol: rv[i],
        dte,
        rate,
        width: opt.width ?? null,
        strikeCount: opt.strikeCount ?? 31,
        vrp,
        skew,
        minIv,
        maxIv,
      });
      const volPct = vixPct?.[i] ?? ivPct[i];
      const signal = strategy.entry({
        chain,
        regime: regime[i],
        volPct,
        termContango: termContango[i],
        params: p,
      });
      if (signal && Array.isArray(signal.legs) && signal.legs.length) {
        const legs = signal.legs;
        const atmIv = clamp(rv[i] * vrp, minIv, maxIv);
        const entryT = dte / 252;
        const creditPerContract = legsValue(legs, spot, entryT, atmIv, skew, rate, 1);
        if (creditPerContract > 0) {
          const mode = strategy.sizingMode ?? "defined-risk";
          const collateralPer = collateralPerContract(strategy, legs, mode);
          const maxLossPer = Math.max(0, collateralPer - creditPerContract);
          const contracts = risk.sizeFor({ maxLoss: maxLossPer, collateral: collateralPer, mode });
          if (contracts > 0) {
            const credit = creditPerContract * contracts;
            const entryFees = sideCost(legs, contracts);
            const maxLoss = maxLossPer * contracts;
            const collateral = collateralPer * contracts;
            cash += credit - entryFees;
            position = {
              legs,
              contracts,
              credit,
              entryFees,
              maxLoss,
              collateral,
              mode,
              realized: 0,
              rolls: 0,
              expiryBar: i + dte,
              entryBar: i,
              entryDate: date,
              entryRegime: regime[i],
            };
            risk.onOpen({ maxLoss, collateral, mode });
          }
        }
      }
    }

    let endEquity = cash;
    if (position) {
      const { mark, closeFees } = markPosition(position, spot, i);
      endEquity = cash - mark - closeFees;
    }
    equityCurve.push({ i, date, equity: endEquity });
  }

  const stats = summarizeOptionTrades(trades, opt.initialCapital ?? 100000);
  const curve = computeCurveStats(equityCurve);
  return {
    symbol: dataset.symbol,
    strategyId: strategy.id,
    strategyName: strategy.name,
    trades,
    ...stats,
    ...curve,
    equityCurve,
    haltedReasons: [...halts],
  };
}

export function aggregateOptionResults(strategy, perSymbol, config = CONFIG) {
  const trades = perSymbol.flatMap((r) => r.trades);
  const symbols = perSymbol.length || 1;
  const initialCapital = (config.options?.initialCapital ?? 100000) * symbols;
  const summary = summarizeOptionTrades(trades, initialCapital);
  const maxDrawdown = perSymbol.length ? Math.min(...perSymbol.map((r) => r.maxDrawdown)) : 0;
  const sharpe = perSymbol.length
    ? perSymbol.reduce((a, r) => a + r.sharpe, 0) / symbols
    : 0;
  return {
    id: strategy.id,
    name: strategy.name,
    category: strategy.category,
    desc: strategy.desc,
    ...summary,
    totalReturn: initialCapital > 0 ? summary.totalPnl / initialCapital : 0,
    maxDrawdown,
    sharpe,
    meaningful: trades.length >= (config.options?.minTrades ?? 5),
    perSymbol: perSymbol.map((r) => ({
      symbol: r.symbol,
      tradeCount: r.tradeCount,
      winRate: r.winRate,
      totalReturn: r.totalReturn,
      totalPnl: r.totalPnl,
      maxDrawdown: r.maxDrawdown,
      sharpe: r.sharpe,
    })),
  };
}

function daysToExpiry(expiryBar, i) {
  return Math.max(0, expiryBar - i);
}
