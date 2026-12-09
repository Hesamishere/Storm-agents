import { useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowLeft, Bot, Check, ChevronDown, Code2, Copy, FileDown, Menu, MessageSquare, Plus, Send, ShieldCheck, Sparkles, Users, X, Zap } from "lucide-react";
type Agent = { id: string; name: string; model: string };
type Message = { role: "user" | "assistant"; content: string; name?: string };
type Model = { id: string; name?: string; context_length?: number };
type Usage = { prompt_tokens: number; completion_tokens: number; total_tokens: number };
type AgentUsage = Usage & { name: string };
type SavedChat = { id: string; title: string; messages: Message[]; agentId: string; mode: "solo" | "council"; updatedAt: number };
function isHtmlDocument(value: string) { return /^\s*(?:<!doctype\s+html|<html[\s>])/i.test(value); }
const fallbackAgents: Agent[] = [
  { id: "general", name: "General Agent", model: "deepseek-v4.1-flash-1017" },
  { id: "research", name: "Research Agent", model: "deepseek-v4.1-flash-1017" },
  { id: "coding", name: "Coding Agent", model: "deepseek-v4.1-flash-1017" },
  { id: "creative", name: "Creative Agent", model: "claude-haiku-5.5" },
  { id: "critic", name: "Critical Agent", model: "grok-4.7" }
];
export default function App() {
  const [agents, setAgents] = useState<Agent[]>(fallbackAgents);
  const [models, setModels] = useState<Model[]>([]);
  const [active, setActive] = useState("general");
  const [mode, setMode] = useState<"solo" | "council">("solo");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [model, setModel] = useState("deepseek-v4.1-flash-1017");
  const [effort, setEffort] = useState<"low" | "medium" | "high">("medium");
  const [mobile, setMobile] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState<number | null>(null);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [usage, setUsage] = useState<Usage>(() => { try { const v = JSON.parse(localStorage.getItem("storm-usage") || "{}"); return { prompt_tokens: v.prompt_tokens || 0, completion_tokens: v.completion_tokens || 0, total_tokens: v.total_tokens || 0 }; } catch { return { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }; } });
  const [history, setHistory] = useState<SavedChat[]>(() => { try { return JSON.parse(localStorage.getItem("storm-history") || "[]"); } catch { return []; } });
  const [chatId, setChatId] = useState("");
  const [page, setPage] = useState<"chat" | "history" | "usage">("chat");
  const [agentUsage, setAgentUsage] = useState<Record<string, AgentUsage>>(() => { try { return JSON.parse(localStorage.getItem("storm-agent-usage") || "{}"); } catch { return {}; } });
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => agents.find(a => a.id === active) || agents[0], [agents, active]);
  useEffect(() => {
    fetch("/api/agents").then(r => r.json()).then(d => { if (Array.isArray(d.agents) && d.agents.length) setAgents(d.agents); }).catch(() => {});
    fetch("/api/models").then(r => r.json()).then(d => { if (Array.isArray(d.data)) { setModels(d.data); if (d.data.length && !d.data.some((m: Model) => m.id === model)) setModel(d.data[0].id); } }).catch(() => {});
  }, []);
  useEffect(() => { try { localStorage.setItem("storm-history", JSON.stringify(history)); } catch {} }, [history]);
  useEffect(() => { try { localStorage.setItem("storm-usage", JSON.stringify(usage)); localStorage.setItem("storm-agent-usage", JSON.stringify(agentUsage)); } catch {} }, [usage, agentUsage]);
  useEffect(() => { messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, busy]);
  useEffect(() => { if (!chatId || !messages.length) return; const item: SavedChat = { id: chatId, title: (messages.find(m => m.role === "user")?.content || "New chat").slice(0, 60), messages, agentId: active, mode, updatedAt: Date.now() }; setHistory(old => [item, ...old.filter(x => x.id !== chatId)].slice(0, 100)); }, [messages, chatId, active, mode]);
  async function copyMessage(content: string, index: number) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessage(index);
      window.setTimeout(() => setCopiedMessage(current => current === index ? null : current), 1800);
    } catch {
      setError("Copy failed. Please allow clipboard access in your browser.");
    }
  }
  async function copyCode(code: string, key: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(key);
      window.setTimeout(() => setCopiedCode(current => current === key ? null : current), 1800);
    } catch {
      setError("Code copy failed. Please allow clipboard access in your browser.");
    }
  }
  function downloadHtml(content: string, index: number) {
    const blob = new Blob([content], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `storm-agent-${index + 1}.html`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }
  async function send() {
    const text = input.trim(); if (!text || busy) return;
    const id = chatId || (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now())); setChatId(id);
    setInput(""); setError(""); setMessages(old => [...old, { role: "user", content: text }]); setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, agentId: active, model: mode === "solo" ? model : undefined, reasoningEffort: effort, message: text, history: messages.slice(-12).map(m => ({ role: m.role, content: m.content })) }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Request failed");
      if (data.usage) setUsage(old => ({ prompt_tokens: old.prompt_tokens + data.usage.prompt_tokens, completion_tokens: old.completion_tokens + data.usage.completion_tokens, total_tokens: old.total_tokens + data.usage.total_tokens }));
      const usageRows = data.agentUsage || [{ id: active, name: selected?.name || active, usage: data.usage }];
      setAgentUsage(old => { const next = { ...old }; for (const row of usageRows) { const u = row.usage || {}; const prev = next[row.id] || { name: row.name || row.id, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }; next[row.id] = { name: row.name || prev.name, prompt_tokens: prev.prompt_tokens + (u.prompt_tokens || 0), completion_tokens: prev.completion_tokens + (u.completion_tokens || 0), total_tokens: prev.total_tokens + (u.total_tokens || 0) }; } return next; });
      if (mode === "solo") setMessages(old => [...old, { role: "assistant", content: data.reply, name: selected?.name }]);
      else setMessages(old => [...old, ...(data.replies || []).map((r: any) => ({ role: "assistant" as const, content: r.content, name: r.agentName })), { role: "assistant", content: data.summary, name: "Storm Moderator" }]);
    } catch (e) { setError(e instanceof Error ? e.message : "Unknown error"); }
    finally { setBusy(false); }
  }
  return <div className="shell">
    <aside className={mobile ? "sidebar open" : "sidebar"}>
      <div className="sidebarTop"><div className="brand"><div className="brandIcon"><Zap size={20} fill="currentColor"/></div><div><b>STORM</b><small>AGENTS</small></div></div><button className="sideClose" onClick={() => setMobile(false)} aria-label="Close menu"><X size={20}/></button></div>
      <button className="newChat" onClick={() => { setMessages([]); setChatId(""); setError(""); setPage("chat"); setMobile(false); }}><Plus size={16}/> New conversation <kbd>⌘ K</kbd></button>
      <div className="label">WORKSPACE</div>
      <button className={page === "history" ? "nav active" : "nav"} onClick={() => { setPage("history"); setMobile(false); }}><MessageSquare size={16}/> History ({history.length})</button>
      <button className={page === "usage" ? "nav active" : "nav"} onClick={() => { setPage("usage"); setMobile(false); }}><Activity size={16}/> Token usage</button>
      <button className={mode === "solo" ? "nav active" : "nav"} onClick={() => { setMode("solo"); setMobile(false); }}><MessageSquare size={16}/> Solo Chat</button>
      <button className={mode === "council" ? "nav active" : "nav"} onClick={() => { setMode("council"); setMobile(false); }}><Users size={16}/> Agent Council <i>BETA</i></button>
      <div className="sideBottom"><div className="apiCard"><b><Activity size={14}/> FreeModel API</b><p>Connected through secure Worker secret.</p><span>Credentials stay server-side</span></div><div className="profile"><div>S</div><b>Storm Workspace</b><ChevronDown size={14}/></div></div>
    </aside>
    <main>
      <header><button className="dashboardBack" onClick={() => { setMessages([]); setChatId(""); setError(""); setPage("chat"); setMobile(false); }}><ArrowLeft size={15}/> Dashboard</button><button className="menu" aria-label="Open navigation" onClick={() => setMobile(!mobile)}>{mobile ? <X size={19}/> : <Menu size={19}/>}</button><button className="mobileBack" onClick={() => setMobile(false)}><ArrowLeft size={17}/> Back to chat</button><div className="crumb">Workspace <span>/</span> <b>{mode === "solo" ? selected?.name : "Agent Council"}</b></div><small><ShieldCheck size={13}/> Private workspace</small></header>
      {page === "history" ? <section className="utilityPage"><h1>Conversation history</h1>{history.length ? history.map(c => <div className="historyRow" key={c.id}><button onClick={() => { setMessages(c.messages); setChatId(c.id); setActive(c.agentId); setMode(c.mode); setPage("chat"); }}>{c.title}<small>{new Date(c.updatedAt).toLocaleString()}</small></button><button onClick={() => setHistory(old => old.filter(x => x.id !== c.id))}>×</button></div>) : <p>No saved conversations yet.</p>}</section> : page === "usage" ? <section className="utilityPage"><div className="usageTitle"><div><div className="eyebrow">WORKSPACE ANALYTICS</div><h1>Token usage</h1><p>Actual token counts reported by FreeModel</p></div><button onClick={() => { setUsage({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }); setAgentUsage({}); }}>Reset</button></div><div className="tokenCards"><div>Total<strong>{usage.total_tokens.toLocaleString()}</strong></div><div>Input<strong>{usage.prompt_tokens.toLocaleString()}</strong></div><div>Output<strong>{usage.completion_tokens.toLocaleString()}</strong></div></div><div className="usageBreakdown"><h2>Usage by agent</h2>{agents.length ? [...agents.map(a => ({ id: a.id, usage: agentUsage[a.id] || { name: a.name, prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } })), ...(agentUsage.moderator ? [{ id: "moderator", usage: agentUsage.moderator }] : [])].sort((a,b) => b.usage.total_tokens-a.usage.total_tokens).map(({id,usage: u}) => <div className="agentUsageRow" key={id}><div className="agentUsageMeta"><b>{u.name}</b><span>{u.total_tokens.toLocaleString()} tokens · in {u.prompt_tokens.toLocaleString()} / out {u.completion_tokens.toLocaleString()}</span></div><div className="usageBar"><span style={{width: (usage.total_tokens ? Math.max(2,u.total_tokens / usage.total_tokens * 100) : 0) + "%"}}/></div></div>) : <p>No agents configured.</p>}</div><p className="usageFootnote">Usage is stored on this browser. Council includes agent and moderator calls when FreeModel reports their usage.</p></section> : <section className="chat">
        {!messages.length ? <div className="welcome">
          <div className="orb"><Zap size={29} fill="currentColor"/></div><div className="eyebrow">MULTI-AGENT INTELLIGENCE</div>
          <h1>Make ideas<br/><em>move faster.</em></h1>
          <p>{mode === "solo" ? "A focused space to think, build and explore with your AI agents." : "Bring multiple agents together to compare perspectives and build a stronger answer."}</p>
          <div className="switch"><button className={mode === "solo" ? "chosen" : ""} onClick={() => setMode("solo")}><Bot size={15}/> Solo Chat</button><button className={mode === "council" ? "chosen" : ""} onClick={() => setMode("council")}><Users size={15}/> Agent Council</button></div>
          {mode === "solo" && <div className="modelPick"><label>MODEL</label><select value={model} onChange={e => setModel(e.target.value)}>{(models.length ? models : [{ id: selected?.model || "gpt-6-luna" }]).map(m => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}</select></div>}
          <div className="ideas"><button onClick={() => setInput("Help me plan a new project from idea to launch.")}><Sparkles size={14}/> Plan a project</button><button onClick={() => setInput("Review this idea and identify its risks.")}><ShieldCheck size={14}/> Challenge an idea</button><button onClick={() => setInput("Help me design a web application architecture.")}><Code2 size={14}/> Design architecture</button></div>
        </div> : <div className="messages">{messages.map((m, i) => <div key={i} className={"msg " + m.role}>{m.role === "assistant" && <div className="msgIcon"><Bot size={15}/></div>}<div><small>{m.role === "assistant" ? m.name : "You"}</small><article>{m.content.split(/```([\\s\\S]*?)```/g).map((part, partIndex) => {
              if (partIndex % 2 === 0) return part ? <span key={partIndex} className="messageText">{part}</span> : null;
              const lines = part.replace(/^\\n/, "").replace(/\\n$/, "").split("\\n");
              const first = lines[0] || "";
              const hasLanguage = /^[a-zA-Z0-9_+#.-]{1,24}$/.test(first.trim());
              const code = (hasLanguage ? lines.slice(1) : lines).join("\\n");
              const key = i + ":" + partIndex;
              return <div className="codeBlock" key={partIndex}><div className="codeBlockTop"><small>{hasLanguage ? first.trim() : "CODE"}</small><button className="codeCopy" onClick={() => void copyCode(code, key)}>{copiedCode === key ? <><Check size={12}/> Copied</> : <><Copy size={12}/> Copy code</>}</button></div><pre><code>{code}</code></pre></div>;
            })}</article>{m.role === "assistant" && <button className="copyMessage" onClick={() => void copyMessage(m.content, i)} aria-label="Copy agent message">{copiedMessage === i ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}</button>}{m.role === "assistant" && isHtmlDocument(m.content) && <button className="copyMessage" onClick={() => downloadHtml(m.content, i)}><FileDown size={13}/> Download HTML</button>}</div></div>)}{busy && <div className="thinking"><span/> <span/> <span/> Storm is thinking…</div>}<div ref={messagesEndRef}/></div>}
      </section>}
      {page === "chat" && <div className="composerWrap">{error && <div className="error">{error}</div>}{mode === "council" && <div className="hint"><Users size={13}/> Three agents respond independently, then the moderator synthesizes their views.</div>}
        <div className="composer"><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} placeholder={mode === "solo" ? "Message " + (selected?.name || "agent") + "…" : "Ask the council anything…"} rows={1}/><div className="composerBottom"><small>Enter to send · Shift + Enter for newline</small><div className="composerControls"><label className="controlSelect modelSelect" title="Choose AI model"><Bot size={13}/><select aria-label="Choose AI model" value={model} onChange={e => setModel(e.target.value)} disabled={busy || mode === "council"}>{(models.length ? models : [{ id: model || "deepseek-v4.1-flash-1017" }]).map(m => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}</select><ChevronDown size={12}/></label><label className="controlSelect effortSelect" title="Reasoning effort"><Zap size={13}/><select aria-label="Reasoning effort" value={effort} onChange={e => setEffort(e.target.value as "low" | "medium" | "high")} disabled={busy}><option value="low">Fast</option><option value="medium">Balanced</option><option value="high">Deep</option></select><ChevronDown size={12}/></label><button className="sendButton" aria-label="Send message" disabled={busy || !input.trim()} onClick={() => void send()}><Send size={15}/></button></div></div></div><footer>Storm Agents can make mistakes. Verify important information.</footer>
      </div>}
    </main>
  </div>;
}