"use client";

import { useEffect, useRef, useState } from "react";

type Message = { role: "user" | "assistant"; content: string };
type Tags = {
  emotional_intensity: "high" | "low";
  is_distress_signal: boolean;
  is_routine_task: boolean;
  is_job_landed_signal: boolean;
};
type UserState = "anonymous" | "crisis" | "hunt" | "landed" | "lapsed";

const REGIONS = [
  { code: "", label: "Region (optional, helps if things get hard)" },
  { code: "US", label: "United States" },
  { code: "CA", label: "Canada" },
  { code: "UK", label: "United Kingdom" },
  { code: "IE", label: "Ireland" },
  { code: "AU", label: "Australia" },
  { code: "NZ", label: "New Zealand" },
  { code: "EU", label: "Europe (other)" },
];

const LS = {
  region: "lc.region",
  anonTurns: "lc.anonTurns",
  thread: "lc.thread",
  state: "lc.state",
};

export default function Chat() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [showSafety, setShowSafety] = useState(false);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [region, setRegion] = useState("");
  const [state, setState] = useState<UserState>("anonymous");
  const [anonTurns, setAnonTurns] = useState(0);
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Restore from localStorage so a refresh doesn't erase someone's afternoon.
  useEffect(() => {
    try {
      const t = localStorage.getItem(LS.thread);
      if (t) setMessages(JSON.parse(t));
      const r = localStorage.getItem(LS.region);
      if (r) setRegion(r);
      const a = localStorage.getItem(LS.anonTurns);
      if (a) setAnonTurns(parseInt(a, 10) || 0);
      const s = localStorage.getItem(LS.state) as UserState | null;
      if (s) setState(s);
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LS.thread, JSON.stringify(messages));
    } catch {}
  }, [messages]);

  function persistRegion(r: string) {
    setRegion(r);
    try { localStorage.setItem(LS.region, r); } catch {}
  }

  function autoSize() {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(ta.scrollHeight, 200) + "px";
  }

  async function send() {
    const text = input.trim();
    if (!text || streaming) return;
    setInput("");
    setPaywall(null);
    const next = [...messages, { role: "user" as const, content: text }];
    setMessages(next);
    setStreaming(true);
    // Append an empty assistant placeholder we'll stream into.
    setMessages((m) => [...m, { role: "assistant", content: "" }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next,
          region: region || null,
          state,
          anonTurnsUsed: anonTurns,
        }),
      });

      if (res.status === 402) {
        const data = await res.json();
        setPaywall(data.message || "Want to keep going together?");
        // Strip the empty placeholder we added.
        setMessages((m) => m.slice(0, -1));
        setStreaming(false);
        return;
      }

      if (!res.body) throw new Error("No response stream");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let idx: number;
        while ((idx = buffer.indexOf("\n\n")) !== -1) {
          const chunk = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          handleEvent(chunk);
        }
      }
    } catch (err) {
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = {
          role: "assistant",
          content: "I lost the connection just now. Try sending that again?",
        };
        return copy;
      });
    } finally {
      setStreaming(false);
      // Only anonymous users burn through the cap.
      if (state === "anonymous") {
        const nextTurns = anonTurns + 1;
        setAnonTurns(nextTurns);
        try { localStorage.setItem(LS.anonTurns, String(nextTurns)); } catch {}
      }
    }
  }

  function handleEvent(chunk: string) {
    const lines = chunk.split("\n");
    let evt = "message";
    let data = "";
    for (const line of lines) {
      if (line.startsWith("event:")) evt = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (!data) return;
    let payload: any;
    try { payload = JSON.parse(data); } catch { return; }

    if (evt === "meta") {
      const tags = payload.tags as Tags;
      if (tags?.is_distress_signal) setShowSafety(true);
      if (tags?.is_job_landed_signal && state !== "landed") {
        setState("landed");
        try { localStorage.setItem(LS.state, "landed"); } catch {}
      }
    } else if (evt === "token") {
      const t = payload.t as string;
      setMessages((m) => {
        const copy = [...m];
        const tail = copy[copy.length - 1];
        if (tail?.role === "assistant") {
          copy[copy.length - 1] = { role: "assistant", content: tail.content + t };
        }
        return copy;
      });
    } else if (evt === "error") {
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = {
          role: "assistant",
          content: "Something stalled on my end. Try once more?",
        };
        return copy;
      });
    }
  }

  async function checkout() {
    try {
      const res = await fetch("/api/checkout", { method: "POST" });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else if (data.error) alert(data.error);
    } catch {
      alert("Billing isn't connected in this environment yet.");
    }
  }

  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  return (
    <>
      <div className="region-row">
        <label htmlFor="region">Where are you?</label>
        <select
          id="region"
          value={region}
          onChange={(e) => persistRegion(e.target.value)}
        >
          {REGIONS.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </div>

      {showSafety && (
        <div className="safety-banner">
          If you&apos;re in real danger right now, please reach out to a person
          you trust or a crisis line — they pick up 24/7 and they want to.
          findahelpline.com lists local numbers worldwide.
        </div>
      )}

      <div className="thread">
        {messages.map((m, i) => (
          <div className={`msg ${m.role}`} key={i}>
            <div className="who">{m.role === "user" ? "You" : ""}</div>
            <div className="bubble">
              {m.content}
              {streaming && i === messages.length - 1 && m.role === "assistant" && (
                <span className="cursor" />
              )}
            </div>
          </div>
        ))}
      </div>

      {paywall && (
        <div className="paywall">
          <h3>Stay with me, without a meter</h3>
          <p>{paywall}</p>
          <button onClick={checkout}>Unlock — one time</button>
        </div>
      )}

      <div className="composer">
        <div className="composer-inner">
          <textarea
            ref={taRef}
            className="input"
            placeholder="What just happened?"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              autoSize();
            }}
            onKeyDown={onKey}
            rows={1}
          />
          <button className="send" disabled={!input.trim() || streaming} onClick={send}>
            Send
          </button>
        </div>
      </div>
    </>
  );
}
