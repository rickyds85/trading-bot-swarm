// Tiny .env loader (Node 26 also supports process.loadEnvFile, but this keeps
// the dependency surface minimal and works across versions).

import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, ".env");

let cached = null;

export function loadEnv() {
  if (cached) return cached;
  const env = { ...process.env };
  if (existsSync(envPath)) {
    try {
      for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith("#")) continue;
        const eq = trimmed.indexOf("=");
        if (eq === -1) continue;
        const key = trimmed.slice(0, eq).trim();
        let val = trimmed.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key) env[key] = val;
      }
    } catch {
      /* ignore malformed .env */
    }
  }
  cached = env;
  return env;
}
