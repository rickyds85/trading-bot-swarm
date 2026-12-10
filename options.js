// Paper options research engine — standalone entry point.
// Runs defined-risk options backtests across the configured underlyings and
// strategies, then prints (and, if configured, Telegram-sends) a summary.
// No orders are ever placed from this entry point.

import { CONFIG } from "./src/config.js";
import { OptionsManager } from "./src/optmanager.js";

const manager = new OptionsManager(CONFIG);
const report = await manager.run();
console.log(report.text);
