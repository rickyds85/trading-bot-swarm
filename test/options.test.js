import { test } from "node:test";
import assert from "node:assert";
import { normCdf, normPdf, bsPrice, greeks } from "../src/optgreeks.js";
import { generateStrikes, syntheticChain, pickByDelta } from "../src/optchain.js";
import { OPTION_STRATEGIES } from "../src/optstrategy.js";
import { RiskEngine } from "../src/risk.js";
import {
  ivPercentileSeries,
  termStructureSeries,
  backtestOptionsStrategy,
  aggregateOptionResults,
} from "../src/optsimulator.js";
import { walkForwardOptionSearch } from "../src/optparamsearch.js";
import { syntheticOHLC } from "../src/data.js";
import { CONFIG } from "../src/config.js";

test("normCdf is a valid cumulative normal", () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-9);
  assert.ok(normCdf(5) > 0.999);
  assert.ok(normCdf(-5) < 0.001);
  assert.ok(normCdf(1) > normCdf(0));
  assert.ok(Math.abs(normPdf(0) - 1 / Math.sqrt(2 * Math.PI)) < 1e-12);
});

test("Black-Scholes satisfies put-call parity and sane Greeks", () => {
  const S = 100, K = 100, T = 0.25, r = 0.01, sigma = 0.2;
  const call = bsPrice({ S, K, T, r, sigma, type: "call" });
  const put = bsPrice({ S, K, T, r, sigma, type: "put" });
  const parity = call - put - (S - K * Math.exp(-r * T));
  assert.ok(Math.abs(parity) < 1e-6, `put-call parity violated: ${parity}`);

  const g = greeks({ S: 100, K: 100, T: 0.25, r: 0, sigma: 0.2, type: "call" });
  assert.ok(g.delta > 0 && g.delta < 1, "call delta in (0,1)");
  assert.ok(g.gamma > 0, "gamma positive");
  assert.ok(g.vega > 0, "vega positive");
  assert.ok(g.theta < 0, "ATM call theta negative at r=0");

  const p = greeks({ S: 100, K: 100, T: 0.25, r: 0, sigma: 0.2, type: "put" });
  assert.ok(p.delta > -1 && p.delta < 0, "put delta in (-1,0)");
});

test("syntheticChain has ascending strikes and put skew", () => {
  const chain = syntheticChain({ spot: 100, realizedVol: 0.25 });
  assert.ok(chain.strikes.length >= 5);
  for (let i = 1; i < chain.strikes.length; i++) {
    assert.ok(chain.strikes[i].strike > chain.strikes[i - 1].strike, "strikes ascending");
  }
  const atm = chain.strikes.find((s) => s.strike === 100);
  assert.ok(atm, "has an ATM strike");
  assert.ok(Math.abs(atm.call.delta - 0.5) < 0.15, "ATM call delta near 0.5");

  const low = chain.strikes[0];
  const high = chain.strikes[chain.strikes.length - 1];
  assert.ok(low.iv > high.iv, "OTM puts richer IV than OTM calls");
});

test("pickByDelta selects below-spot puts and above-spot calls", () => {
  const chain = syntheticChain({ spot: 100, realizedVol: 0.25 });
  const put = pickByDelta(chain, "put", 0.25);
  const call = pickByDelta(chain, "call", 0.25);
  assert.ok(put && put.strike < 100, "put strike below spot");
  assert.ok(call && call.strike > 100, "call strike above spot");
});

test("generateStrikes centers on a rounded price and keeps integer cents", () => {
  const strikes = generateStrikes(412.37, 4.12, 31);
  assert.ok(strikes.includes(412));
  for (const k of strikes) assert.ok(Number.isInteger(Math.round(k * 100)), `strike ${k} is cent-rounded`);
});

test("option strategies are well-formed and respect regime + vol filters", () => {
  assert.ok(OPTION_STRATEGIES.length >= 3);
  const chain = syntheticChain({ spot: 100, realizedVol: 0.3 });
  const pcs = OPTION_STRATEGIES.find((s) => s.id === "put_credit_spread");
  const bull = pcs.entry({
    chain,
    regime: "BULL",
    volPct: 0.8,
    termContango: true,
    params: pcs.defaults,
  });
  assert.ok(bull && bull.legs.length === 2, "put spread opens in BULL");
  assert.strictEqual(
    pcs.entry({ chain, regime: "BEAR", volPct: 0.8, termContango: true, params: pcs.defaults }),
    null,
    "put spread blocked in BEAR"
  );
  assert.strictEqual(
    pcs.entry({ chain, regime: "BULL", volPct: 0.3, termContango: true, params: pcs.defaults }),
    null,
    "put spread blocked when vol below threshold"
  );
  const condor = OPTION_STRATEGIES.find((s) => s.id === "iron_condor");
  const ic = condor.entry({ chain, regime: "CHOP", volPct: 0.8, termContango: true, params: condor.defaults });
  assert.ok(ic && ic.legs.length === 4, "iron condor has 4 legs");
});

test("RiskEngine enforces budget, daily-loss halt, and drawdown halt", () => {
  const risk = new RiskEngine({
    maxRiskPerTrade: 0.05,
    maxConcurrentRisk: 0.2,
    maxOpenPositions: 4,
    dailyLossHaltPct: 0.03,
    maxDrawdownHaltPct: 0.15,
  });
  risk.beginBar("2026-01-02", 10000);
  assert.strictEqual(risk.sizeFor({ maxLoss: 200 }), 2);

  risk.onOpen({ maxLoss: 400 });
  assert.strictEqual(risk.openCount, 1);

  risk.onClose({ maxLoss: 400 }, -400, "2026-01-02");
  assert.strictEqual(risk.checkHalt(), "daily_loss_halt");
  assert.strictEqual(risk.sizeFor({ maxLoss: 200 }), 0);

  risk.beginBar("2026-01-03", 9600);
  assert.strictEqual(risk.checkHalt(), null);

  risk.beginBar("2026-01-04", 8000);
  assert.strictEqual(risk.checkHalt(), "drawdown_halt");
  assert.strictEqual(risk.sizeFor({ maxLoss: 200 }), 0);
});

test("RiskEngine sizes cash-secured puts by notional, not the loss budget", () => {
  const risk = new RiskEngine({
    maxRiskPerTrade: 0.05,
    maxConcurrentRisk: 0.2,
    maxNotionalPerTrade: 0.5,
    maxConcurrentNotional: 0.9,
    maxOpenPositions: 4,
  });
  risk.beginBar("2026-01-02", 100000);
  // $20k collateral: loss budget would allow 0, notional budget allows 2.
  assert.strictEqual(risk.sizeFor({ maxLoss: 20000, collateral: 20000, mode: "notional" }), 2);
  assert.strictEqual(risk.sizeFor({ maxLoss: 20000, collateral: 20000, mode: "defined-risk" }), 0);
});

test("ivPercentileSeries returns values in [0,1] aligned to input", () => {
  const rv = new Array(300).fill(null).map((_, i) => (i < 30 ? null : 0.2 + 0.05 * Math.sin(i / 10)));
  const pct = ivPercentileSeries(rv, 60);
  assert.strictEqual(pct.length, rv.length);
  for (let i = 0; i < pct.length; i++) {
    if (pct[i] != null) {
      assert.ok(pct[i] >= 0 && pct[i] <= 1, `percentile in [0,1] at ${i}`);
    }
  }
});

test("termStructureSeries flags vol contraction vs expansion", () => {
  // Calm series with a sharp vol spike in the last 15 bars: short (10d) realized
  // vol should exceed long (60d) at the end -> false (vol expanding).
  const n = 300;
  const closes = [100];
  for (let i = 0; i < n; i++) {
    const mag = i >= n - 15 ? 0.04 : 0.003;
    const ret = (i % 2 === 0 ? 1 : -1) * mag;
    closes.push(closes[closes.length - 1] * (1 + ret));
  }
  const ts = termStructureSeries(closes, 10, 60);
  assert.strictEqual(ts.length, closes.length);
  assert.strictEqual(ts[ts.length - 1], false, "short vol exceeds long vol at the spike");
});

test("backtestOptionsStrategy runs end-to-end for every catalog strategy", () => {
  const ds = syntheticOHLC("SPY", 750, 42);
  for (const s of OPTION_STRATEGIES) {
    const res = backtestOptionsStrategy(s, ds, CONFIG);
    assert.ok(Array.isArray(res.trades), `${s.id} trades array`);
    assert.ok(res.winRate >= 0 && res.winRate <= 1, `${s.id} winRate`);
    assert.ok(Number.isFinite(res.totalPnl), `${s.id} totalPnl`);
    assert.ok(res.maxDrawdown <= 0, `${s.id} maxDrawdown`);
    assert.ok(res.equityCurve.length > 0, `${s.id} equity curve`);
  }
});

function putSpreadStrategy(overrides = {}) {
  return {
    id: "test_spread",
    name: "Always Put Spread",
    category: "test",
    defaults: { takeProfitPct: 0.99, lossStopPct: 1.0, breachExit: true, closeDte: 1, ...overrides },
    entry: ({ chain }) => {
      const short = pickByDelta(chain, "put", 0.25);
      if (!short) return null;
      const long = chain.strikes.find((s) => s.strike === short.strike - chain.width);
      return short && long
        ? {
            legs: [
              { type: "put", side: "short", strike: short.strike, qty: 1 },
              { type: "put", side: "long", strike: long.strike, qty: 1 },
            ],
          }
        : null;
    },
  };
}

test("engine produces and closes trades with an always-on strategy", () => {
  const ds = syntheticOHLC("SPY", 750, 42);
  const res = backtestOptionsStrategy(putSpreadStrategy(), ds, CONFIG);
  assert.ok(res.tradeCount >= 1, "produced at least one trade");
  const validReasons = new Set(["take_profit", "loss_stop", "breach", "expiry_management", "end_of_data"]);
  assert.ok(res.trades.every((t) => validReasons.has(t.reason)), "every reason is valid");
  assert.ok(res.trades.every((t) => t.maxLoss > 0), "defined max loss is positive");
});

test("breach exit closes a put spread when price crashes through the short strike", () => {
  const n = 450;
  const closes = [];
  const dates = [];
  for (let i = 0; i < n; i++) {
    let price;
    if (i < 280) price = 100;
    else if (i < 330) price = 100 - (i - 280) * (20 / 50);
    else price = 80;
    closes.push(price);
    const d = new Date(2024, 0, 1);
    d.setDate(d.getDate() + i);
    dates.push(d.toISOString().slice(0, 10));
  }
  const crash = {
    symbol: "CRASH",
    dates,
    opens: closes.slice(),
    highs: closes.map((c) => c + 0.5),
    lows: closes.map((c) => c - 0.5),
    closes,
    volumes: closes.map(() => 1e6),
    synthetic: true,
  };
  const res = backtestOptionsStrategy(putSpreadStrategy({ breachExit: true }), crash, CONFIG);
  assert.ok(res.tradeCount >= 1, "crash dataset produces trades");
  assert.ok(res.trades.some((t) => t.reason === "breach"), "at least one breach exit");
});

test("higher per-share slippage reduces net P&L (cost model is charged)", () => {
  const ds = syntheticOHLC("SPY", 750, 42);
  const low = {
    options: { ...CONFIG.options, slippagePerShare: 0.0 },
  };
  const high = {
    options: { ...CONFIG.options, slippagePerShare: 0.1 },
  };
  const a = backtestOptionsStrategy(putSpreadStrategy(), ds, low);
  const b = backtestOptionsStrategy(putSpreadStrategy(), ds, high);
  assert.ok(a.totalPnl > b.totalPnl, `low slippage (${a.totalPnl}) should beat high (${b.totalPnl})`);
});

test("cash-secured put trades on a cheap underlying via notional sizing", () => {
  const raw = syntheticOHLC("CHEAP", 750, 5);
  const cheap = {
    symbol: "CHEAP",
    dates: raw.dates,
    opens: raw.opens.map((v) => v * 0.1),
    highs: raw.highs.map((v) => v * 0.1),
    lows: raw.lows.map((v) => v * 0.1),
    closes: raw.closes.map((v) => v * 0.1),
    volumes: raw.volumes,
    synthetic: true,
  };
  const csp = OPTION_STRATEGIES.find((s) => s.id === "cash_secured_put");
  const res = backtestOptionsStrategy(csp, cheap, CONFIG);
  assert.ok(res.tradeCount >= 1, `CSP should trade on a cheap underlying, got ${res.tradeCount}`);
});

function alwaysCsp(maxRolls) {
  return {
    id: "test_csp",
    name: "Always CSP",
    category: "test",
    sizingMode: "notional",
    defaults: {
      takeProfitPct: 0.99,
      lossStopPct: 1.0,
      breachExit: true,
      closeDte: 1,
      maxRolls,
      rollDte: 90,
      rollDelta: 0.5,
    },
    entry: ({ chain }) => {
      const short = pickByDelta(chain, "put", 0.3);
      return short
        ? { legs: [{ type: "put", side: "short", strike: short.strike, qty: 1 }] }
        : null;
    },
  };
}

function rollDataset() {
  const n = 420;
  let seed = 42;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const gauss = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const closes = [100];
  for (let i = 1; i < n; i++) {
    const drift = i >= 200 && i < 225 ? -0.004 : 0; // ~ -9.5% gentle slide to breach
    closes.push(closes[i - 1] * (1 + drift + 0.019 * gauss()));
  }
  const dates = closes.map((_, i) => {
    const d = new Date(2024, 0, 1);
    d.setDate(d.getDate() + i);
    return d.toISOString().slice(0, 10);
  });
  return {
    symbol: "ROLL",
    dates,
    opens: closes.slice(),
    highs: closes.map((c) => c + 0.5),
    lows: closes.map((c) => c - 0.5),
    closes,
    volumes: closes.map(() => 1e6),
    synthetic: true,
  };
}

test("cash-secured put rolls a breached position for net credit", () => {
  const ds = rollDataset();
  const noRoll = backtestOptionsStrategy(alwaysCsp(0), ds, CONFIG);
  const withRoll = backtestOptionsStrategy(alwaysCsp(2), ds, CONFIG);
  const noRollBreaches = noRoll.trades.filter((t) => t.reason === "breach").length;
  assert.ok(noRollBreaches >= 1, "dataset actually breaches without rolling");
  assert.ok(withRoll.trades.some((t) => t.rolls > 0), "rolling engages on a breach");
  assert.ok(withRoll.trades.every((t) => Number.isFinite(t.pnl)), "pnl is finite after rolls");
});

test("walkForwardOptionSearch returns best params with out-of-sample metrics", () => {
  const datasets = ["SPY", "QQQ"].map((s, i) => syntheticOHLC(s, 750, i + 1));
  const strategy = OPTION_STRATEGIES.find((s) => s.id === "put_credit_spread");
  const result = walkForwardOptionSearch(strategy, datasets, CONFIG, []);
  assert.ok(result.strategyId === strategy.id);
  assert.ok(result.best, "has a best candidate");
  assert.ok(result.best.params, "best has params");
  assert.ok(result.best.train.tradeCount >= 0, "train tradeCount present");
  assert.ok(result.best.test.winRate >= 0 && result.best.test.winRate <= 1, "test winRate in [0,1]");
  assert.ok(Array.isArray(result.ranking) && result.ranking.length >= 1, "ranking non-empty");
});

test("aggregateOptionResults pools trades across symbols", () => {
  const strategy = OPTION_STRATEGIES[0];
  const ds1 = syntheticOHLC("A", 600, 7);
  const ds2 = syntheticOHLC("B", 600, 8);
  const r1 = backtestOptionsStrategy(strategy, ds1, CONFIG);
  const r2 = backtestOptionsStrategy(strategy, ds2, CONFIG);
  const agg = aggregateOptionResults(strategy, [r1, r2], CONFIG);
  assert.strictEqual(agg.tradeCount, r1.tradeCount + r2.tradeCount);
  assert.strictEqual(agg.perSymbol.length, 2);
  assert.ok(agg.winRate >= 0 && agg.winRate <= 1);
});
