// Telegram notifications for the trading bot. Sends a message via the Telegram
// Bot API. No-ops until TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set in .env.

import { loadEnv } from "../env.js";

function cfg() {
  const env = loadEnv();
  return { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
}

export function notifyEnabled() {
  const c = cfg();
  return Boolean(c.token && c.chatId);
}

export async function sendTelegram(text) {
  const c = cfg();
  if (!c.token || !c.chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${c.token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: c.chatId, text, disable_web_page_preview: true }),
    });
    return res.ok;
  } catch (e) {
    console.warn("[notify] telegram send failed:", e.message);
    return false;
  }
}
