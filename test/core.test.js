import { test } from "node:test";
import assert from "node:assert";
import { sma, ema, rsi, bollinger, realizedVolatility, donchian, rateOfChange } from "../src/indicators.js";
import { STYLES } from "../src/styles.js";
import { buildIndicatorCache, backtestStyle, aggregateStyleResults } from "../src/simulator.js";
import { syntheticOHLC } from "../src/data.js";

test("sma/ema/rsi/bollinger produce sane values", () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
  const s = sma(values, 5);
  assert.strictEqual(s[4], 3);
  assert.strictEqual(s[19], 18);
  const e = ema(values, 5);
  assert.ok(e[19] > 15 && e[19] < 20);
  const r = rsi(values, 14);
  assert.ok(r[19] > 0 && r[19] <= 100);
  const bb = bollinger(values, 5);
  assert.ok(bb.percentB[19] >= 0);
  const rv = realizedVolatility(values, 5);
  assert.ok(rv[19] > 0);
});

test("donchian returns prior-window high/low (excludes current bar)", () => {
  const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const d = donchian(values, 3);
  assert.strictEqual(d.high[2], null);
  assert.strictEqual(d.high[3], 3);
  assert.strictEqual(d.low[3], 1);
  assert.strictEqual(d.high[9], 9);
  assert.strictEqual(d.low[9], 7);
});

test("rateOfChange computes percent change", () => {
  const values = [100, 110, 121, 100];
  const r = rateOfChange(values, 2);
  assert.strictEqual(r[2], 0.21);
  assert.ok(Math.abs(r[3] - (100 - 110) / 110) < 1e-12);
});

test("every style exposes id/name/category and enter/exit functions", () => {
  assert.ok(STYLES.length >= 10);
  const ids = new Set();
  for (const s of STYLES) {
    assert.ok(s.id && s.name && s.category, "missing metadata");
    assert.strictEqual(typeof s.enter, "function");
    assert.strictEqual(typeof s.exit, "function");
    assert.ok(!ids.has(s.id), `duplicate style id ${s.id}`);
    ids.add(s.id);
  }
});

test("backtestStyle runs end-to-end for every style on synthetic data", () => {
  const ds = syntheticOHLC("TEST", 400, 12345);
  const cache = buildIndicatorCache(ds);
  for (const style of STYLES) {
    const res = backtestStyle(style, ds, cache, {
      initialCapital: 100000,
      warmupBars: 60,
      minTrades: 5,
    });
    assert.ok(Array.isArray(res.trades), style.id);
    assert.ok(res.winRate >= 0 && res.winRate <= 1, style.id);
    assert.ok(Number.isFinite(res.totalPnl), style.id);
    assert.ok(res.maxDrawdown <= 0, style.id);
  }
});

test("level-crossing styles produce trades (scalar level, not array)", () => {
  const ds = syntheticOHLC("TEST", 400, 12345);
  const cache = buildIndicatorCache(ds);
  const cfg = { initialCapital: 100000, warmupBars: 60, minTrades: 5 };
  for (const id of ["rsi_momentum", "momentum", "macd_cross"]) {
    const style = STYLES.find((s) => s.id === id);
    const res = backtestStyle(style, ds, cache, cfg);
    assert.ok(res.tradeCount > 0, `${id} should produce trades`);
  }
});

test("buy & hold makes exactly one trade and closes at end of data", () => {
  const ds = syntheticOHLC("HOLD", 300, 999);
  const cache = buildIndicatorCache(ds);
  const style = STYLES.find((s) => s.id === "buy_hold");
  const res = backtestStyle(style, ds, cache, { initialCapital: 100000, warmupBars: 60 });
  assert.strictEqual(res.trades.length, 1);
  assert.strictEqual(res.trades[0].reason, "end_of_data");
});

test("aggregateStyleResults pools trades across symbols", () => {
  const ds1 = syntheticOHLC("A", 300, 1);
  const ds2 = syntheticOHLC("B", 300, 2);
  const style = STYLES.find((s) => s.id === "sma_cross");
  const cfg = { initialCapital: 100000, warmupBars: 60, minTrades: 5 };
  const r1 = backtestStyle(style, ds1, buildIndicatorCache(ds1), cfg);
  const r2 = backtestStyle(style, ds2, buildIndicatorCache(ds2), cfg);
  const agg = aggregateStyleResults(style, [r1, r2], { initialCapital: 100000, minTrades: 5 });
  assert.strictEqual(agg.tradeCount, r1.tradeCount + r2.tradeCount);
  assert.ok(agg.winRate >= 0 && agg.winRate <= 1);
  assert.strictEqual(agg.perSymbol.length, 2);
  assert.strictEqual(typeof agg.meaningful, "boolean");
});
