import { test } from "node:test";
import assert from "node:assert";
import { regimeSeries, currentRegime, BULL, BEAR, CHOP } from "../src/regime.js";
import { syntheticOHLC } from "../src/data.js";
import { buildIndicatorCache, backtestStyle, aggregateStyleResults } from "../src/simulator.js";
import { STYLES } from "../src/styles.js";

test("regimeSeries classifies a rising trend as BULL", () => {
  const closes = Array.from({ length: 260 }, (_, i) => 100 + i);
  const labels = regimeSeries(closes, 200, 20);
  assert.strictEqual(labels[259], BULL);
  assert.strictEqual(labels[100], CHOP); // before the 200-day SMA warms up
});

test("regimeSeries classifies a falling trend as BEAR", () => {
  const closes = Array.from({ length: 260 }, (_, i) => 1000 - i);
  const labels = regimeSeries(closes, 200, 20);
  assert.strictEqual(labels[259], BEAR);
});

test("currentRegime returns a labeled regime with confidence, breadth, and date", () => {
  const datasets = [syntheticOHLC("SPY", 400, 1), syntheticOHLC("QQQ", 400, 2)];
  const cfg = { underlyings: ["SPY", "QQQ"], regimeProxy: "SPY", regimeSlopeBars: 20 };
  const r = currentRegime(datasets, cfg);
  assert.ok([BULL, BEAR, CHOP].includes(r.label));
  assert.ok(r.confidence >= 0 && r.confidence <= 1);
  assert.ok(r.breadth >= 0 && r.breadth <= 1);
  assert.ok(typeof r.asOfDate === "string");
});

test("backtest trades carry a regime tag and aggregate includes byRegime", () => {
  const ds = syntheticOHLC("TEST", 400, 12345);
  const cache = buildIndicatorCache(ds);
  const cfg = { initialCapital: 100000, warmupBars: 60, minTrades: 5 };
  const style = STYLES.find((s) => s.id === "sma_cross");
  const res = backtestStyle(style, ds, cache, cfg);
  for (const t of res.trades) {
    assert.ok([BULL, BEAR, CHOP].includes(t.regime), `invalid regime tag: ${t.regime}`);
  }
  const agg = aggregateStyleResults(style, [res], cfg);
  for (const rg of [BULL, BEAR, CHOP]) {
    const b = agg.byRegime[rg];
    assert.ok(b, `missing ${rg} breakdown`);
    assert.ok(b.winRate >= 0 && b.winRate <= 1);
    assert.ok(Number.isFinite(b.profitFactor));
  }
});
