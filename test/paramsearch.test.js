import { test } from "node:test";
import assert from "node:assert";
import { walkForwardSearch } from "../src/paramsearch.js";
import { TEMPLATES } from "../src/templates.js";
import { syntheticOHLC } from "../src/data.js";

test("walkForwardSearch returns a learned strategy with out-of-sample metrics", () => {
  const datasets = ["SPY", "QQQ", "AAPL"].map((s, i) => syntheticOHLC(s, 500, i + 1));
  const config = { initialCapital: 1000, warmupBars: 60, minTrades: 5, paramSearch: { trainFrac: 0.6 } };
  const result = walkForwardSearch(datasets, config);

  assert.ok(result.best, "expected a best learned strategy");
  assert.ok(result.best.templateId, "best has templateId");
  assert.ok(result.best.params, "best has params");
  assert.ok(result.best.label, "best has label");
  assert.ok(result.best.train.tradeCount >= 0, "train tradeCount present");
  assert.ok(result.best.test.winRate >= 0 && result.best.test.winRate <= 1, "test winRate in [0,1]");
  assert.ok(Array.isArray(result.ranking) && result.ranking.length >= 1, "ranking non-empty");
});

test("templates are well-formed (grid + factory + buildCache)", () => {
  assert.ok(TEMPLATES.length >= 3);
  const ds = syntheticOHLC("SPY", 300, 1);
  for (const t of TEMPLATES) {
    assert.ok(Array.isArray(t.grid) && t.grid.length >= 1, `${t.id} has a grid`);
    for (const p of t.grid) {
      const style = t.factory(p);
      assert.strictEqual(typeof style.enter, "function", `${t.id} enter`);
      assert.strictEqual(typeof style.exit, "function", `${t.id} exit`);
      const cache = t.buildCache(ds, p);
      assert.ok(cache && typeof cache === "object", `${t.id} buildCache returns object`);
    }
  }
});
