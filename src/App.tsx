import { useEffect, useMemo, useState } from "react";
import { Activity, ArrowLeft, Bot, Check, ChevronDown, Code2, Copy, Menu, MessageSquare, Plus, Send, Settings2, ShieldCheck, Sparkles, Users, X, Zap } from "lucide-react";
type Agent = { id: string; name: string; model: string };
type Message = { role: "user" | "assistant"; content: string; name?: string };
type Model = { id: string; name?: string; context_length?: number };
const fallbackAgents: Agent[] = [
  { id: "general", name: "General Agent", model: "gpt-6-luna" },
  { id: "research", name: "Research Agent", model: "deepseek-v4.1-flash-1017" },
  { id: "coding", name: "Coding Agent", model: "gpt-6-luna" },
  { id: "creative", name: "Creative Agent", model: "claude-haiku-5.5" },
  { id: "critic", name: "Critical Agent", model: "grok-4.7" }
];
const glyphs = [Bot, Sparkles, Code2, Zap, ShieldCheck];
export default function App() {
  const [agents, setAgents] = useState<Agent[]>(fallbackAgents);
  const [models, setModels] = useState<Model[]>([]);
  const [active, setActive] = useState("general");
  const [mode, setMode] = useState<"solo" | "council">("solo");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [model, setModel] = useState("");
  const [mobile, setMobile] = useState(false);
  const [copiedMessage, setCopiedMessage] = useState<number | null>(null);
  const selected = useMemo(() => agents.find(a => a.id === active) || agents[0], [agents, active]);
  useEffect(() => {
    fetch("/api/agents").then(r => r.json()).then(d => { if (Array.isArray(d.agents) && d.agents.length) setAgents(d.agents); }).catch(() => {});
    fetch("/api/models").then(r => r.json()).then(d => { if (Array.isArray(d.data)) setModels(d.data); }).catch(() => {});
  }, []);
  useEffect(() => { setModel(selected?.model || ""); }, [selected?.id, selected?.model]);
  async function copyMessage(content: string, index: number) {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedMessage(index);
      window.setTimeout(() => setCopiedMessage(current => current === index ? null : current), 1800);
    } catch {
      setError("Copy failed. Please allow clipboard access in your browser.");
    }
  }
  async function send() {
    const text = input.trim(); if (!text || busy) return;
    setInput(""); setError(""); setMessages(old => [...old, { role: "user", content: text }]); setBusy(true);
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode, agentId: active, model: mode === "solo" ? model : undefined, message: text, history: messages.slice(-12).map(m => ({ role: m.role, content: m.content })) }) });
      const data = await res.json(); if (!res.ok) throw new Error(data.error || "Request failed");
      if (mode === "solo") setMessages(old => [...old, { role: "assistant", content: data.reply, name: selected?.name }]);
      else setMessages(old => [...old, ...(data.replies || []).map((r: any) => ({ role: "assistant" as const, content: r.content, name: r.agentName })), { role: "assistant", content: data.summary, name: "Storm Moderator" }]);
    } catch (e) { setError(e instanceof Error ? e.message : "Unknown error"); }
    finally { setBusy(false); }
  }
  return <div className="shell">
    <aside className={mobile ? "sidebar open" : "sidebar"}>
      <div className="brand"><div className="brandIcon"><Zap size={20} fill="currentColor"/></div><div><b>STORM</b><small>AGENTS</small></div></div>
      <button className="newChat" onClick={() => { setMessages([]); setError(""); setMobile(false); }}><Plus size={16}/> New conversation <kbd>⌘ K</kbd></button>
      <div className="label">WORKSPACE</div>
      <button className={mode === "solo" ? "nav active" : "nav"} onClick={() => { setMode("solo"); setMobile(false); }}><MessageSquare size={16}/> Solo Chat</button>
      <button className={mode === "council" ? "nav active" : "nav"} onClick={() => { setMode("council"); setMobile(false); }}><Users size={16}/> Agent Council <i>BETA</i></button>
      <div className="label agentLabel">YOUR AGENTS <Settings2 size={14}/></div>
      {agents.map((a, i) => { const Icon = glyphs[i % glyphs.length]; return <button key={a.id} className={active === a.id ? "agent activeAgent" : "agent"} onClick={() => { setActive(a.id); setMode("solo"); setMobile(false); }}><span className={"agentGlyph g" + i}><Icon size={15}/></span>{a.name}<span className="dot"/></button>; })}
      <div className="sideBottom"><div className="apiCard"><b><Activity size={14}/> FreeModel API</b><p>Connected through secure Worker secret.</p><span>Credentials stay server-side</span></div><div className="profile"><div>S</div><b>Storm Workspace</b><ChevronDown size={14}/></div></div>
    </aside>
    <main>
      <header><button className="dashboardBack" onClick={() => { setMessages([]); setError(""); setMobile(false); }}><ArrowLeft size={15}/> Dashboard</button><button className="menu" aria-label="Open navigation" onClick={() => setMobile(!mobile)}>{mobile ? <X size={19}/> : <Menu size={19}/>}</button><button className="mobileBack" onClick={() => setMobile(false)}><ArrowLeft size={17}/> Back to chat</button><div className="crumb">Workspace <span>/</span> <b>{mode === "solo" ? selected?.name : "Agent Council"}</b></div><small><ShieldCheck size={13}/> Private workspace</small></header>
      <section className="chat">
        {!messages.length ? <div className="welcome">
          <div className="orb"><Zap size={29} fill="currentColor"/></div><div className="eyebrow">MULTI-AGENT INTELLIGENCE</div>
          <h1>Make ideas<br/><em>move faster.</em></h1>
          <p>{mode === "solo" ? "A focused space to think, build and explore with your AI agents." : "Bring multiple agents together to compare perspectives and build a stronger answer."}</p>
          <div className="switch"><button className={mode === "solo" ? "chosen" : ""} onClick={() => setMode("solo")}><Bot size={15}/> Solo Chat</button><button className={mode === "council" ? "chosen" : ""} onClick={() => setMode("council")}><Users size={15}/> Agent Council</button></div>
          {mode === "solo" && <div className="modelPick"><label>MODEL</label><select value={model} onChange={e => setModel(e.target.value)}>{(models.length ? models : [{ id: selected?.model || "gpt-6-luna" }]).map(m => <option key={m.id} value={m.id}>{m.name || m.id}</option>)}</select></div>}
          <div className="ideas"><button onClick={() => setInput("Help me plan a new project from idea to launch.")}><Sparkles size={14}/> Plan a project</button><button onClick={() => setInput("Review this idea and identify its risks.")}><ShieldCheck size={14}/> Challenge an idea</button><button onClick={() => setInput("Help me design a web application architecture.")}><Code2 size={14}/> Design architecture</button></div>
        </div> : <div className="messages">{messages.map((m, i) => <div key={i} className={"msg " + m.role}>{m.role === "assistant" && <div className="msgIcon"><Bot size={15}/></div>}<div><small>{m.role === "assistant" ? m.name : "You"}</small><article>{m.content}</article>{m.role === "assistant" && <button className="copyMessage" onClick={() => void copyMessage(m.content, i)} aria-label="Copy agent message">{copiedMessage === i ? <><Check size={13}/> Copied</> : <><Copy size={13}/> Copy</>}</button>}</div></div>)}{busy && <div className="thinking"><span/> <span/> <span/> Storm is thinking…</div>}</div>}
      </section>
      <div className="composerWrap">{error && <div className="error">{error}</div>}{mode === "council" && <div className="hint"><Users size={13}/> Three agents respond independently, then the moderator synthesizes their views.</div>}
        <div className="composer"><textarea value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(); } }} placeholder={mode === "solo" ? "Message " + (selected?.name || "agent") + "…" : "Ask the council anything…"} rows={1}/><div><small>Enter to send · Shift + Enter for newline</small><button disabled={busy || !input.trim()} onClick={() => void send()}><Send size={15}/></button></div></div><footer>Storm Agents can make mistakes. Verify important information.</footer>
      </div>
    </main>
  </div>;
}