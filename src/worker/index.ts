export interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  FREEMODEL_BASE_URL: string;
  FREEMODEL_API_KEY: string;
  DEFAULT_MODEL: string;
  AGENTS: string;
}
type Agent = { id: string; name: string; model: string; system: string };
type Msg = { role: "system" | "user" | "assistant"; content: string };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
function agents(env: Env): Agent[] {
  try { const a = JSON.parse(env.AGENTS || "[]"); return Array.isArray(a) ? a : []; } catch { return []; }
}
async function upstream(env: Env, path: string, init?: RequestInit) {
  if (!env.FREEMODEL_API_KEY) throw new Error("Missing FREEMODEL_API_KEY Worker secret.");
  const base = (env.FREEMODEL_BASE_URL || "https://freemodel.in/v1").replace(/\/+$/, "");
  return fetch(base + path, { ...init, headers: { Authorization: `Bearer ${env.FREEMODEL_API_KEY}`, "Content-Type": "application/json", ...(init?.headers || {}) } });
}
async function completion(env: Env, model: string, messages: Msg[]) {
  const res = await upstream(env, "/chat/completions", { method: "POST", body: JSON.stringify({ model, messages, temperature: 0.7 }) });
  const data = await res.json() as any;
  if (!res.ok) throw new Error(data?.error?.message || data?.message || `FreeModel returned HTTP ${res.status}`);
  const answer = data?.choices?.[0]?.message?.content;
  if (typeof answer !== "string") throw new Error("Unexpected response from FreeModel.");
  const usage = data?.usage || {};
  return { answer, usage: { prompt_tokens: Number(usage.prompt_tokens || 0), completion_tokens: Number(usage.completion_tokens || 0), total_tokens: Number(usage.total_tokens || 0) } };
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true, service: "Storm Agents", provider: "FreeModel", configured: Boolean(env.FREEMODEL_API_KEY) });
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
          const result = await completion(env, body.model || agent.model || env.DEFAULT_MODEL, [{ role: "system", content: agent.system }, ...history, { role: "user", content: message }]);
          return json({ reply: result.answer, agentName: agent.name, usage: result.usage, agentUsage: [{ id: agent.id, name: agent.name, usage: result.usage }] });
        }
        // FreeModel account concurrency is shared across all keys; keep council fan-out small.
        const selected: Agent[] = list.slice(0, 3);
        const replies = await Promise.all(selected.map(async a => { const result = await completion(env, a.model || env.DEFAULT_MODEL, [{ role: "system", content: a.system + " Give an independent perspective. Do not claim to have read other agents." }, { role: "user", content: message }]); return { agentId: a.id, agentName: a.name, content: result.answer, usage: result.usage }; }));
        const summary = await completion(env, env.DEFAULT_MODEL, [{ role: "system", content: "You moderate Storm Agents Council. Synthesize the agents' views, note agreement and disagreement, and give a practical conclusion without inventing facts." }, { role: "user", content: "User request:\n" + message + "\n\nAgent responses:\n" + replies.map(r => "## " + r.agentName + "\n" + r.content).join("\n\n") }]);
        const usage = [...replies.map(r => r.usage), summary.usage].reduce((sum, u) => ({ prompt_tokens: sum.prompt_tokens + u.prompt_tokens, completion_tokens: sum.completion_tokens + u.completion_tokens, total_tokens: sum.total_tokens + u.total_tokens }), { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 });
        return json({ replies, summary: summary.answer, usage, agentUsage: [...replies.map(r => ({ id: r.agentId, name: r.agentName, usage: r.usage })), { id: "moderator", name: "Storm Moderator", usage: summary.usage }] });
      } catch (e) { return json({ error: e instanceof Error ? e.message : "AI request failed." }, 502); }
    }
    if (url.pathname.startsWith("/api/")) return json({ error: "Not found." }, 404);
    return env.ASSETS.fetch(request);
  }
};