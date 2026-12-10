import { test } from "node:test";
import assert from "node:assert";
import { decideAction, currentSignal } from "../src/executor.js";
import { syntheticOHLC } from "../src/data.js";
import { buildIndicatorCache, backtestStyle } from "../src/simulator.js";
import { STYLES } from "../src/styles.js";

test("decideAction returns buy/sell/hold correctly", () => {
  assert.strictEqual(decideAction(true, false), "buy");
  assert.strictEqual(decideAction(false, true), "sell");
  assert.strictEqual(decideAction(true, true), "hold");
  assert.strictEqual(decideAction(false, false), "hold");
});

test("currentSignal returns a boolean for a style on synthetic data", () => {
  const ds = syntheticOHLC("SPY", 400, 1);
  const cache = buildIndicatorCache(ds);
  const cfg = { initialCapital: 1000, warmupBars: 60, minTrades: 5 };
  const style = STYLES.find((s) => s.id === "sma_cross");
  assert.strictEqual(typeof currentSignal(style, ds, cache, cfg), "boolean");
});

test("backtestStyle reports isLongAtEnd and deploys full capital via fractional shares", () => {
  const ds = syntheticOHLC("TEST", 400, 12345);
  const cache = buildIndicatorCache(ds);
  const cfg = { initialCapital: 1000, warmupBars: 60, minTrades: 5 };
  const style = STYLES.find((s) => s.id === "buy_hold");
  const res = backtestStyle(style, ds, cache, cfg);
  assert.strictEqual(res.isLongAtEnd, true); // buy & hold is still long at the last bar
  assert.strictEqual(res.trades.length, 1);
  const t = res.trades[0];
  assert.ok(t.shares > 0);
  // fractional shares fully deploy the $1,000 account (shares * entryPrice ≈ capital)
  assert.ok(Math.abs(t.shares * t.entryPrice - 1000) < 1, `deployed ${t.shares * t.entryPrice}`);
});
