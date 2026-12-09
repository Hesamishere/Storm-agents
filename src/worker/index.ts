export interface D1Prepared {
  bind(...values: unknown[]): D1Prepared;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}
export interface D1Binding {
  prepare(query: string): D1Prepared;
}
export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  FREEMODEL_BASE_URL: string;
  FREEMODEL_API_KEY: string;
  DEFAULT_MODEL: string;
  AGENTS: string;
  DB?: D1Binding;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_ALLOWED_USER_IDS?: string;
}
type Agent = { id: string; name: string; model: string; system: string };
type Msg = { role: "system" | "user" | "assistant"; content: string };
type TelegramSession = { agent_id: string; mode: "solo" | "council"; history_json: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
function agents(env: Env): Agent[] {
  try { const a = JSON.parse(env.AGENTS || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}
async function upstream(env: Env, path: string, init?: RequestInit) {
  if (!env.FREEMODEL_API_KEY) throw new Error("Missing FREEMODEL_API_KEY Worker secret.");
  const base = (env.FREEMODEL_BASE_URL || "https://freemodel.in/v1").replace(/\/+$/, "");
  return fetch(base + path, { ...init, headers: { Authorization: `Bearer ${env.FREEMODEL_API_KEY}`, "Content-Type": "application/json", ...(init?.headers || {}) } });
}
async function readUpstreamJson(res: Response, service: string): Promise<any> {
  const raw = await res.text();
  try { return JSON.parse(raw); }
  catch {
    const contentType = res.headers.get("content-type") || "unknown content type";
    const preview = raw.replace(/\\s+/g, " ").slice(0, 220);
    throw new Error(`${service} returned a non-JSON response (HTTP ${res.status}, ${contentType}). ${preview || "The response body was empty."}`);
  }
}
async function completion(env: Env, model: string, messages: Msg[], reasoningEffort?: "low" | "medium" | "high") {
  const payload: Record<string, unknown> = { model, messages, temperature: 0.7 };
  if (reasoningEffort && reasoningEffort !== "medium") payload.reasoning_effort = reasoningEffort;
  const res = await upstream(env, "/chat/completions", { method: "POST", body: JSON.stringify(payload) });
  const raw = await res.text();
  let data: any;
  try { data = JSON.parse(raw); }
  catch {
    if (!res.ok) throw new Error(`FreeModel returned HTTP ${res.status}: ${raw.replace(/\\s+/g, " ").slice(0, 300)}`);
    const contentType = res.headers.get("content-type") || "";
    const looksLikeHtml = /text\\/html/i.test(contentType) || /^\\s*<!doctype\\s+html|^\\s*<html[\\s>]/i.test(raw);
    if (!looksLikeHtml) throw new Error(`FreeModel returned a non-JSON response (HTTP ${res.status}). ${raw.replace(/\\s+/g, " ").slice(0, 220)}`);
    return { answer: raw, usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } };
  }
  if (!res.ok) throw new Error(data?.error?.message || data?.message || `FreeModel returned HTTP ${res.status}`);
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string") throw new Error("Unexpected response from FreeModel.");
  const usage = data?.usage || {};
  return { answer, usage: { prompt_tokens: Number(usage.prompt_tokens || 0), completion_tokens: Number(usage.completion_tokens || 0), total_tokens: Number(usage.total_tokens || 0) } };
}

async function telegramApi(env: Env, method: string, payload: Record<string, unknown>) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Telegram bot token is not configured.");
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  const data = await response.json() as any;
  if (!response.ok || !data?.ok) throw new Error(data?.description || `Telegram API error: ${response.status}`);
  return data.result;
}
async function telegramSend(env: Env, chatId: string, text: string, replyMarkup?: unknown) {
  const chunks = text.match(/[\s\S]{1,3900}/g) || [" "];
  for (let i = 0; i < chunks.length; i++) {
    await telegramApi(env, "sendMessage", {
      chat_id: chatId,
      text: chunks[i],
      ...(i === 0 && replyMarkup ? { reply_markup: replyMarkup } : {}),
      link_preview_options: { is_disabled: true }
    });
  }
}
function telegramKeyboard(list: Agent[]) {
  const rows: unknown[][] = [];
  for (let i = 0; i < list.length; i += 2) {
    rows.push(list.slice(i, i + 2).map(a => ({ text: a.name, callback_data: `agent:${a.id}` })));
  }
  rows.push([{ text: "⚡ Agent Council", callback_data: "mode:council" }, { text: "👤 Solo Chat", callback_data: "mode:solo" }]);
  rows.push([{ text: "♻️ Reset conversation", callback_data: "reset" }]);
  return { inline_keyboard: rows };
}
async function loadTelegramSession(env: Env, chatId: string) {
  const row = await env.DB!.prepare("SELECT agent_id, mode, history_json FROM telegram_sessions WHERE chat_id = ?")
    .bind(chatId).first<TelegramSession>();
  if (!row) return { agentId: agents(env)[0]?.id || "general", mode: "solo" as const, history: [] as Msg[] };
  let history: Msg[] = [];
  try {
    const parsed = JSON.parse(row.history_json || "[]");
    if (Array.isArray(parsed)) history = parsed.filter((m: any) => ["user", "assistant"].includes(m.role) && typeof m.content === "string").slice(-12);
  } catch {}
  return { agentId: row.agent_id, mode: row.mode === "council" ? "council" as const : "solo" as const, history };
}
async function saveTelegramSession(env: Env, chatId: string, agentId: string, mode: "solo" | "council", history: Msg[]) {
  await env.DB!.prepare(`INSERT INTO telegram_sessions (chat_id, agent_id, mode, history_json, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET agent_id=excluded.agent_id, mode=excluded.mode, history_json=excluded.history_json, updated_at=excluded.updated_at`)
    .bind(chatId, agentId, mode, JSON.stringify(history.slice(-12)), Date.now()).run();
}
async function handleTelegram(request: Request, env: Env): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Telegram is not configured." }, 503);
  if (!env.DB) return json({ error: "D1 database binding is missing." }, 503);
  if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized." }, 401);
  let update: any;
  try { update = await request.json(); } catch { return json({ error: "Invalid update." }, 400); }
  const list = agents(env);
  const callback = update?.callback_query;
  const message = update?.message;
  const chat = callback?.message?.chat || message?.chat;
  if (!chat?.id) return json({ ok: true });
  const chatId = String(chat.id);
  const userId = String(callback?.from?.id || message?.from?.id || chat.id);
  const allowedIds = (env.TELEGRAM_ALLOWED_USER_IDS || "").split(",").map(id => id.trim()).filter(Boolean);
  if (!allowedIds.includes(userId)) {
    if (!allowedIds.length && message?.text?.trim().split(/\s+/)[0].split("@")[0] === "/id") {
      await telegramSend(env, chatId, "Telegram user ID: " + userId + "\nاین عدد را در Cloudflare به‌عنوان TELEGRAM_ALLOWED_USER_IDS ثبت کن.");
    } else if (callback) {
      await telegramApi(env, "answerCallbackQuery", { callback_query_id: callback.id, text: allowedIds.length ? "این ربات برای حساب شما فعال نیست." : "ابتدا دستور /id را بفرست و دسترسی را تنظیم کن.", show_alert: true });
    } else if (message?.text) {
      await telegramSend(env, chatId, allowedIds.length ? "⛔ دسترسی به این ربات برای حساب شما فعال نیست." : "برای فعال‌سازی دسترسی، ابتدا /id را بفرست.");
    }
    return json({ ok: true });
  }
  if (chat.type !== "private") {
    if (message?.text) await telegramSend(env, chatId, "برای حفظ حریم خصوصی، Storm Agents فعلاً فقط در گفت‌وگوی خصوصی با ربات کار می‌کند.");
    return json({ ok: true });
  }

  if (callback) {
    const data = String(callback.data || "");
    await telegramApi(env, "answerCallbackQuery", { callback_query_id: callback.id });
    const session = await loadTelegramSession(env, chatId);
    if (data.startsWith("agent:")) {
      const id = data.slice(6);
      const agent = list.find(a => a.id === id);
      if (agent) {
        await saveTelegramSession(env, chatId, agent.id, "solo", session.history);
        await telegramSend(env, chatId, `اکنون با ${agent.name} صحبت می‌کنی. پیام بعدی‌ات را بفرست.`, telegramKeyboard(list));
      }
    } else if (data === "mode:council" || data === "mode:solo") {
      const mode = data === "mode:council" ? "council" : "solo";
      await saveTelegramSession(env, chatId, session.agentId, mode, session.history);
      await telegramSend(env, chatId, mode === "council" ? "حالت Agent Council فعال شد. پیام بعدی را بفرست تا سه ایجنت بررسی کنند و Moderator جمع‌بندی کند." : "حالت Solo Chat فعال شد. ایجنت انتخاب‌شده آماده است.", telegramKeyboard(list));
    } else if (data === "reset") {
      await saveTelegramSession(env, chatId, session.agentId, session.mode, []);
      await telegramSend(env, chatId, "گفت‌وگوی فعلی پاک شد. از اینجا به بعد با حافظه تازه شروع می‌کنیم.", telegramKeyboard(list));
    }
    return json({ ok: true });
  }

  const text = typeof message?.text === "string" ? message.text.trim() : "";
  if (!text) return json({ ok: true });
  const command = text.split(/\s+/)[0].split("@")[0].toLowerCase();
  const session = await loadTelegramSession(env, chatId);
  if (command === "/start" || command === "/help") {
    const current = list.find(a => a.id === session.agentId) || list[0];
    await telegramSend(env, chatId,
      "🌩️ به Storm Agents خوش آمدی.\n\nیک ایجنت انتخاب کن و مستقیم با او چت کن؛ یا Agent Council را برای دریافت چند دیدگاه و جمع‌بندی Moderator فعال کن.\n\nایجنت فعلی: " + (current?.name || "General Agent") + "\n\nدستورها: /agents، /council، /solo، /reset",
      telegramKeyboard(list));
    return json({ ok: true });
  }
  if (command === "/agents" || command === "/agent") {
    await telegramSend(env, chatId, "ایجنت موردنظرت را انتخاب کن:", telegramKeyboard(list));
    return json({ ok: true });
  }
  if (command === "/council" || command === "/solo") {
    const mode = command === "/council" ? "council" : "solo";
    await saveTelegramSession(env, chatId, session.agentId, mode, session.history);
    await telegramSend(env, chatId, mode === "council" ? "⚡ Agent Council فعال شد." : "👤 Solo Chat فعال شد.", telegramKeyboard(list));
    return json({ ok: true });
  }
  if (command === "/reset" || command === "/new") {
    await saveTelegramSession(env, chatId, session.agentId, session.mode, []);
    await telegramSend(env, chatId, "حافظه گفت‌وگو پاک شد. آماده‌ایم.", telegramKeyboard(list));
    return json({ ok: true });
  }
  if (text.startsWith("/")) {
    await telegramSend(env, chatId, "این دستور را نمی‌شناسم. /help را بزن.");
    return json({ ok: true });
  }
  if (text.length > 12000) {
    await telegramSend(env, chatId, "پیامت بیش از حد طولانی است؛ لطفاً آن را کوتاه‌تر کن.");
    return json({ ok: true });
  }

  await telegramApi(env, "sendChatAction", { chat_id: chatId, action: "typing" });
  try {
    const history = session.history.slice(-10);
    if (session.mode === "solo") {
      const agent = list.find(a => a.id === session.agentId) || list[0];
      if (!agent) throw new Error("No agents configured.");
      const result = await completion(env, agent.model || env.DEFAULT_MODEL,
        [{ role: "system", content: agent.system }, ...history, { role: "user", content: text }]);
      const next = [...history, { role: "user" as const, content: text }, { role: "assistant" as const, content: result.answer }].slice(-12);
      await saveTelegramSession(env, chatId, agent.id, "solo", next);
      await telegramSend(env, chatId, result.answer);
    } else {
      const selected = list.slice(0, 3);
      if (!selected.length) throw new Error("No agents configured.");
      const replies = await Promise.all(selected.map(async a => {
        const result = await completion(env, a.model || env.DEFAULT_MODEL,
          [{ role: "system", content: a.system + " Give an independent perspective. Do not claim to have read other agents." }, ...history, { role: "user", content: text }]);
        return { name: a.name, content: result.answer };
      }));
      const summary = await completion(env, env.DEFAULT_MODEL, [
        { role: "system", content: "You moderate Storm Agents Council. Synthesize the agents' views, note agreement and disagreement, and give a practical conclusion without inventing facts." },
        ...history,
        { role: "user", content: "Current request:\n" + text + "\n\nAgent responses:\n" + replies.map(r => "## " + r.name + "\n" + r.content).join("\n\n") }
      ]);
      const next = [...history, { role: "user" as const, content: text }, { role: "assistant" as const, content: summary.answer }].slice(-12);
      await saveTelegramSession(env, chatId, session.agentId, "council", next);
      const report = "🧠 دیدگاه ایجنت‌ها\n\n" + replies.map(r => "【" + r.name + "】\n" + r.content).join("\n\n");
      await telegramSend(env, chatId, report);
      await telegramSend(env, chatId, "⚡ جمع‌بندی Storm Moderator\n\n" + summary.answer);
    }
  } catch (error) {
    await telegramSend(env, chatId, "در پردازش پیام مشکلی پیش آمد:\n" + (error instanceof Error ? error.message : "Unknown error"));
  }
  return json({ ok: true });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/telegram/webhook" && request.method === "POST") return handleTelegram(request, env);
    if (url.pathname === "/api/health") return json({ ok: true, service: "Storm Agents", provider: "FreeModel", configured: Boolean(env.FREEMODEL_API_KEY), telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_WEBHOOK_SECRET && env.DB) });
    if (url.pathname === "/api/agents" && request.method === "GET") return json({ agents: agents(env).map(({ id, name, model }) => ({ id, name, model, category: ({ general: "General", research: "Research", coding: "Development", creative: "Creative", critic: "Review" } as Record<string, string>)[id] || "General" })) });
    if (url.pathname === "/api/models" && request.method === "GET") {
      try {
        const res = await upstream(env, "/models", { method: "GET" });
        const data = await res.json();
        if (!res.ok) return json({ error: (data as any)?.error?.message || "Could not load models." }, res.status);
        return json(data);
      } catch (e) { return json({ error: e instanceof Error ? e.message : "Model list unavailable." }, 502); }
    }
    if (url.pathname === "/api/chat" && request.method === "POST") {
      let body: any;
      try { body = await request.json(); } catch { return json({ error: "Invalid JSON." }, 400); }
      const message = typeof body.message === "string" ? body.message.trim() : "";
      if (!message) return json({ error: "Message is required." }, 400);
      if (message.length > 12000) return json({ error: "Message is too long." }, 400);
      const list = agents(env);
      const history: Msg[] = Array.isArray(body.history) ? body.history.slice(-12).filter((m: any) => ["user","assistant"].includes(m.role) && typeof m.content === "string") : [];
      try {
        if (body.mode !== "council") {
          const agent = list.find(a => a.id === body.agentId) || list[0];
          if (!agent) return json({ error: "No agents configured." }, 500);
          const result = await completion(env, body.model || agent.model || env.DEFAULT_MODEL, [{ role: "system", content: agent.system }, ...history, { role: "user", content: message }], body.reasoningEffort);
          return json({ reply: result.answer, agentName: agent.name, usage: result.usage, agentUsage: [{ id: agent.id, name: agent.name, usage: result.usage }] });
        }
        const selected: Agent[] = list.slice(0, 3);
        const replies = await Promise.all(selected.map(async a => { const result = await completion(env, a.model || env.DEFAULT_MODEL, [{ role: "system", content: a.system + " Give an independent perspective. Do not claim to have read other agents." }, { role: "user", content: message }], body.reasoningEffort); return { agentId: a.id, agentName: a.name, content: result.answer, usage: result.usage }; }));
        const summary = await completion(env, env.DEFAULT_MODEL, [{ role: "system", content: "You moderate Storm Agents Council. Synthesize the agents' views, note agreement and disagreement, and give a practical conclusion without inventing facts." }, { role: "user", content: "User request:\n" + message + "\n\nAgent responses:\n" + replies.map(r => "## " + r.agentName + "\n" + r.content).join("\n\n") }], body.reasoningEffort);
        const usage = [...replies.map(r => r.usage), summary.usage].reduce((sum, u) => ({ prompt_tokens: sum.prompt_tokens + u.prompt_tokens, completion_tokens: sum.completion_tokens + u.completion_tokens, total_tokens: sum.total_tokens + u.total_tokens }), { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
        return json({ replies, summary: summary.answer, usage, agentUsage: [...replies.map(r => ({ id: r.agentId, name: r.agentName, usage: r.usage })), { id: "moderator", name: "Storm Moderator", usage: summary.usage }] });
      } catch (e) { return json({ error: e instanceof Error ? e.message : "AI request failed." }, 502); }
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  }
};
