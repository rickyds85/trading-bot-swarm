const $ = (sel) => document.querySelector(sel);

let state = null;
let selectedStyleId = null;

function fmtPct(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  return (v * 100).toFixed(1) + "%";
}

function fmtMoney(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : "";
  return sign + "$" + Math.round(v).toLocaleString();
}

function fmtNum(v) {
  if (v == null || !Number.isFinite(v)) return "—";
  return Math.round(v).toLocaleString();
}

function fmtX(v, digits = 2) {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

async function fetchState() {
  try {
    const res = await fetch("/api/state");
    state = await res.json();
    if (!selectedStyleId && state.styles?.length) selectedStyleId = state.styles[0].id;
    render();
  } catch (e) {
    $("#statusBar").textContent = "offline: " + e.message;
  }
}

function render() {
  if (!state) return;
  renderRegime();
  renderSummary();
  renderRanking();
  renderDetail();
  renderDbTrades();
  renderStatus();
}

function renderRegime() {
  const r = state.regime;
  const rec = state.recommendation;
  const el = $("#regimePanel");
  if (!r) {
    el.style.display = "none";
    return;
  }
  el.style.display = "";
  const regimeCls = r.label === "BULL" ? "pnl-pos" : r.label === "BEAR" ? "pnl-neg" : "";
  const distCls = r.distancePct >= 0 ? "pnl-pos" : "pnl-neg";
  $("#regimeLabel").textContent = `${r.label} · ${r.proxy} $${r.price} · as of ${r.asOfDate}`;
  $("#regimeContent").innerHTML = `
    <div class="card">
      <div class="label">Regime</div>
      <div class="value ${regimeCls}">${r.label}</div>
      <div class="hint">${Math.round(r.confidence * 100)}% confidence</div>
    </div>
    <div class="card">
      <div class="label">${r.proxy} vs 200-day SMA</div>
      <div class="value ${distCls}">${r.distancePct >= 0 ? "+" : ""}${r.distancePct}%</div>
      <div class="hint">SMA $${r.sma200 ?? "—"}</div>
    </div>
    <div class="card">
      <div class="label">Breadth</div>
      <div class="value">${fmtPct(r.breadth)}</div>
      <div class="hint">symbols above 200-day SMA</div>
    </div>
    <div class="card">
      <div class="label">Recommended style</div>
      <div class="value">${rec ? rec.styleName : "—"}</div>
      <div class="hint">${rec ? `${fmtPct(rec.winRate)} win rate in ${rec.regime}` : "insufficient data"}</div>
    </div>`;
}

function renderSummary() {
  const best = state.best;
  const styles = state.styles || [];
  const meaningful = styles.filter((s) => s.meaningful);
  const avgWin = meaningful.length
    ? meaningful.reduce((a, s) => a + s.winRate, 0) / meaningful.length
    : null;
  const db = state.db || {};

  $("#summary").innerHTML = `
    <div class="card">
      <div class="label">Best style</div>
      <div class="value">${best ? best.name : "—"}</div>
      <div class="hint">${best ? fmtPct(best.winRate) + " win rate" : "no data yet"}</div>
    </div>
    <div class="card">
      <div class="label">Best win rate</div>
      <div class="value pnl-pos">${fmtPct(best?.winRate)}</div>
      <div class="hint">${best ? fmtNum(best.tradeCount) + " trades" : "—"}</div>
    </div>
    <div class="card">
      <div class="label">Best total return</div>
      <div class="value ${(best?.totalReturn ?? 0) >= 0 ? "pnl-pos" : "pnl-neg"}">${fmtPct(best?.totalReturn)}</div>
      <div class="hint">${best ? fmtMoney(best.totalPnl) + " P&L" : "—"}</div>
    </div>
    <div class="card">
      <div class="label">Avg win rate</div>
      <div class="value">${fmtPct(avgWin)}</div>
      <div class="hint">across ${meaningful.length} meaningful styles</div>
    </div>
    <div class="card">
      <div class="label">Symbols</div>
      <div class="value">${(state.underlyings || []).length}</div>
      <div class="hint">${(state.underlyings || []).join(", ")}</div>
    </div>
    <div class="card">
      <div class="label">Trade DB</div>
      <div class="value">${fmtNum(db.total)}</div>
      <div class="hint">${fmtPct(db.winRate)} win · ${db.styles ?? 0} styles</div>
    </div>
  `;
}

function renderRanking() {
  const styles = state.styles || [];
  $("#styleCount").textContent = styles.length;

  if (!styles.length) {
    $("#rankTable").innerHTML = `<div class="best-empty">No results yet.</div>`;
    return;
  }

  const rows = styles
    .map((s) => {
      const cls = [
        "rank-row",
        s.rank === 1 ? "best" : "",
        s.id === selectedStyleId ? "selected" : "",
      ].join(" ");
      const retCls = (s.totalReturn ?? 0) >= 0 ? "pnl-pos" : "pnl-neg";
      const wrWarn = !s.meaningful ? ' <span class="warn" title="too few trades to be meaningful">*</span>' : "";
      return `
      <tr class="${cls}" data-style="${s.id}">
        <td class="rank-num">#${s.rank}</td>
        <td>
          <b>${s.name}</b>
          <span class="badge ${s.category}">${s.category}</span>
        </td>
        <td class="wr-cell num">${fmtPct(s.winRate)}${wrWarn}</td>
        <td class="num">${fmtNum(s.tradeCount)}</td>
        <td class="${retCls} num">${fmtPct(s.totalReturn)}</td>
        <td class="num">${fmtX(s.profitFactor)}</td>
        <td class="num">${fmtPct(s.maxDrawdown)}</td>
        <td class="num">${fmtX(s.sharpe)}</td>
      </tr>`;
    })
    .join("");

  $("#rankTable").innerHTML = `
    <table>
      <thead>
        <tr>
          <th>#</th><th>Style</th><th>Win rate</th><th>Trades</th><th>Return</th>
          <th>Profit factor</th><th>Max DD</th><th>Sharpe</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
    <div class="muted" style="margin-top:10px">* too few trades to be meaningful</div>`;

  $("#rankTable").querySelectorAll(".rank-row").forEach((tr) => {
    tr.addEventListener("click", () => {
      selectedStyleId = tr.dataset.style;
      renderRanking();
      renderDetail();
      loadStyleTrades(selectedStyleId);
    });
  });
}

function renderDetail() {
  const styles = state.styles || [];
  const style = styles.find((s) => s.id === selectedStyleId);
  if (!style) {
    $("#detailPanel").innerHTML = `<div class="best-empty">Click a style above to see its per-symbol breakdown.</div>`;
    $("#detailLabel").textContent = "";
    return;
  }

  $("#detailLabel").textContent = `— ${style.name}`;
  const perSymbolRows = (style.perSymbol || [])
    .map((p) => {
      const retCls = (p.totalReturn ?? 0) >= 0 ? "pnl-pos" : "pnl-neg";
      return `
      <tr>
        <td><b>${p.symbol}</b></td>
        <td class="wr-cell num">${fmtPct(p.winRate)}</td>
        <td class="${retCls} num">${fmtPct(p.totalReturn)}</td>
        <td class="num">${fmtMoney(p.totalPnl)}</td>
        <td class="num">${fmtNum(p.tradeCount)}</td>
        <td class="num">${fmtPct(p.maxDrawdown)}</td>
        <td class="num">${fmtX(p.sharpe)}</td>
      </tr>`;
    })
    .join("");

  $("#detailPanel").innerHTML = `
    <p class="muted" style="margin-top:0">${style.desc}</p>
    <table>
      <thead>
        <tr><th>Symbol</th><th>Win rate</th><th>Return</th><th>P&L</th><th>Trades</th><th>Max DD</th><th>Sharpe</th></tr>
      </thead>
      <tbody>${perSymbolRows}</tbody>
    </table>
    <div class="muted" style="margin-top:12px">Trades for ${style.name}:</div>
    <div id="styleTrades" class="trades" style="margin-top:6px"><span class="muted">loading…</span></div>`;
}

async function loadStyleTrades(styleId) {
  try {
    const res = await fetch(`/api/trades?style=${encodeURIComponent(styleId)}&limit=100`);
    const data = await res.json();
    const trades = data.trades || [];
    const el = $("#styleTrades");
    if (!el || selectedStyleId !== styleId) return;
    if (!trades.length) {
      el.innerHTML = `<div class="best-empty">No trades for this style.</div>`;
      return;
    }
    const rows = trades
      .map(
        (t) => `
      <tr>
        <td>${t.symbol}</td>
        <td>${t.entry_date ?? ""}</td>
        <td>${t.exit_date ?? ""}</td>
        <td class="num">$${(t.entry_price ?? 0).toFixed(2)}</td>
        <td class="num">$${(t.exit_price ?? 0).toFixed(2)}</td>
        <td class="num">${fmtNum(t.shares)}</td>
        <td class="${(t.pnl ?? 0) >= 0 ? "pnl-pos" : "pnl-neg"} num">${fmtMoney(t.pnl)}</td>
        <td><span class="badge ${t.win ? "win" : "loss"}">${t.win ? "WIN" : "LOSS"}</span></td>
        <td>${t.reason ?? ""}</td>
      </tr>`
      )
      .join("");
    el.innerHTML = `
      <table>
        <thead><tr><th>Symbol</th><th>Entry</th><th>Exit</th><th>Entry $</th><th>Exit $</th><th>Shares</th><th>P&L</th><th>Result</th><th>Reason</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  } catch (e) {
    const el = $("#styleTrades");
    if (el) el.innerHTML = `<div class="best-empty">failed to load trades: ${e.message}</div>`;
  }
}

function renderDbTrades() {
  const trades = state.db?.recent || [];
  const db = state.db || {};
  $("#dbLabel").textContent = `${fmtNum(db.total)} trades logged`;
  if (!trades.length) {
    $("#dbTrades").innerHTML = `<div class="best-empty">No trades logged yet.</div>`;
    return;
  }
  const rows = trades
    .map(
      (t) => `
    <tr>
      <td>${t.symbol}</td>
      <td>${t.style_name ?? t.style_id ?? ""}</td>
      <td>${t.entry_date ?? ""}</td>
      <td>${t.exit_date ?? ""}</td>
      <td class="num">$${(t.entry_price ?? 0).toFixed(2)}</td>
      <td class="num">$${(t.exit_price ?? 0).toFixed(2)}</td>
      <td class="${(t.pnl ?? 0) >= 0 ? "pnl-pos" : "pnl-neg"} num">${fmtMoney(t.pnl)}</td>
      <td><span class="badge ${t.win ? "win" : "loss"}">${t.win ? "WIN" : "LOSS"}</span></td>
    </tr>`
    )
    .join("");
  $("#dbTrades").innerHTML = `
    <table>
      <thead><tr><th>Symbol</th><th>Style</th><th>Entry</th><th>Exit</th><th>Entry $</th><th>Exit $</th><th>P&L</th><th>Result</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

function renderStatus() {
  const parts = [];
  parts.push(`status: ${state.status ?? "—"}`);
  parts.push(`symbols: ${(state.underlyings || []).join(", ")}`);
  parts.push(`bars: ${state.bars ?? "—"} · capital: $${fmtNum(state.initialCapital)}`);
  $("#statusBar").textContent = parts.join("  ·  ");

  const running = state.status === "backtesting" || state.status === "loading data";
  $("#runBtn").disabled = running;
  $("#runBtn").textContent = running ? "Backtesting…" : "Re-run Backtest";
}

$("#runBtn").addEventListener("click", async () => {
  await fetch("/api/run", { method: "POST" });
  fetchState();
});

fetchState();
setInterval(fetchState, 2500);
