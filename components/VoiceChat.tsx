"use client";

import { useEffect, useRef, useState } from "react";
import {
  SpeechQueue,
  hasSpeechRecognition,
  hasSpeechSynthesis,
  splitSentences,
} from "@/lib/voice";

type Message = { role: "user" | "assistant"; content: string };
type Tags = {
  emotional_intensity: "high" | "low";
  is_distress_signal: boolean;
  is_routine_task: boolean;
  is_job_landed_signal: boolean;
};
type UserState = "anonymous" | "crisis" | "hunt" | "landed" | "lapsed";
type Phase = "idle" | "listening" | "thinking" | "speaking";

const REGIONS = [
  { code: "", label: "Region (optional)" },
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

const OPENER =
  "Hey. I'm here. There's no right way to start, so just say whatever's true right now — even if it's a mess. Take your time.";

export default function VoiceChat() {
  const [phase, setPhase] = useState<Phase>("idle");
  const [interim, setInterim] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [supported, setSupported] = useState(true);
  const [showSafety, setShowSafety] = useState(false);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [region, setRegion] = useState("");
  const [state, setState] = useState<UserState>("anonymous");
  const [anonTurns, setAnonTurns] = useState(0);
  const [muted, setMuted] = useState(false);
  const [textInput, setTextInput] = useState("");
  const [showText, setShowText] = useState(false);
  const [needsOpener, setNeedsOpener] = useState(false);

  const recognizerRef = useRef<any>(null);
  const queueRef = useRef<SpeechQueue | null>(null);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const scrollerRef = useRef<HTMLDivElement>(null);
  // After the current TTS queue empties, run this once. Used so the opener
  // can flow straight into "start listening" without a UI step.
  const afterSpeechRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    setSupported(hasSpeechRecognition() && hasSpeechSynthesis());
    queueRef.current = new SpeechQueue();
    queueRef.current.setOnEndAll(() => {
      const next = afterSpeechRef.current;
      afterSpeechRef.current = null;
      if (next) next();
      else setPhase("idle");
    });

    let restoredCount = 0;
    try {
      const t = localStorage.getItem(LS.thread);
      if (t) {
        const parsed: Message[] = JSON.parse(t);
        restoredCount = parsed.length;
        setMessages(parsed);
      }
      const r = localStorage.getItem(LS.region);
      if (r) setRegion(r);
      const a = localStorage.getItem(LS.anonTurns);
      if (a) setAnonTurns(parseInt(a, 10) || 0);
      const s = localStorage.getItem(LS.state) as UserState | null;
      if (s) setState(s);
    } catch {}

    // Only open the door if it's their first time. Returning users already
    // know what this is and would find a canned greeting jarring.
    if (restoredCount === 0) setNeedsOpener(true);

    return () => {
      queueRef.current?.cancel();
      try { recognizerRef.current?.stop(); } catch {}
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LS.thread, JSON.stringify(messages));
    } catch {}
    scrollerRef.current?.scrollTo({ top: 9e6, behavior: "smooth" });
  }, [messages]);

  function persistRegion(r: string) {
    setRegion(r);
    try { localStorage.setItem(LS.region, r); } catch {}
  }

  function startListening() {
    if (!supported) return;
    queueRef.current?.cancel();
    const SR =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = "en-US";
    let finalText = "";

    rec.onstart = () => {
      setPhase("listening");
      setInterim("");
    };
    rec.onresult = (e: any) => {
      let interimText = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript + " ";
        else interimText += r[0].transcript;
      }
      setInterim((finalText + interimText).trim());
    };
    rec.onerror = () => {
      setPhase("idle");
      setInterim("");
    };
    rec.onend = () => {
      const text = finalText.trim() || interim.trim();
      setInterim("");
      if (text) void send(text);
      else setPhase("idle");
    };

    recognizerRef.current = rec;
    try { rec.start(); } catch {}
  }

  function stopListening() {
    try { recognizerRef.current?.stop(); } catch {}
  }

  function interruptAssistant() {
    queueRef.current?.cancel();
    setPhase("idle");
  }

  async function send(userText: string) {
    setPaywall(null);
    const next: Message[] = [
      ...messagesRef.current,
      { role: "user" as const, content: userText },
    ];
    setMessages(next);
    setMessages((m) => [...m, { role: "assistant", content: "" }]);
    setPhase("thinking");

    let spokenBuffer = "";
    let firstTokenSpoken = false;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: next,
          region: region || null,
          state,
          anonTurnsUsed: anonTurns,
          voice: true,
        }),
      });

      if (res.status === 402) {
        const data = await res.json();
        setPaywall(data.message || "Want to keep going together?");
        setMessages((m) => m.slice(0, -1));
        setPhase("idle");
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
          const { evt, payload } = parseSSE(chunk);
          if (!payload) continue;

          if (evt === "meta") {
            const tags = payload.tags as Tags;
            if (tags?.is_distress_signal) setShowSafety(true);
            if (tags?.is_job_landed_signal && state !== "landed") {
              setState("landed");
              try { localStorage.setItem(LS.state, "landed"); } catch {}
            }
          } else if (evt === "token") {
            const t = payload.t as string;
            spokenBuffer += t;
            setMessages((m) => {
              const copy = [...m];
              const tail = copy[copy.length - 1];
              if (tail?.role === "assistant") {
                copy[copy.length - 1] = {
                  role: "assistant",
                  content: tail.content + t,
                };
              }
              return copy;
            });

            // Speak sentence-by-sentence as they complete.
            const { sentences, remainder } = splitSentences(spokenBuffer);
            spokenBuffer = remainder;
            if (sentences.length && !muted && queueRef.current) {
              if (!firstTokenSpoken) {
                firstTokenSpoken = true;
                setPhase("speaking");
              }
              for (const s of sentences) queueRef.current.enqueue(s);
            }
          } else if (evt === "done") {
            // Flush any trailing fragment that never hit a sentence boundary.
            const tail = spokenBuffer.trim();
            if (tail && !muted && queueRef.current) {
              if (!firstTokenSpoken) {
                firstTokenSpoken = true;
                setPhase("speaking");
              }
              queueRef.current.enqueue(tail);
            }
            spokenBuffer = "";
          }
        }
      }
    } catch {
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = {
          role: "assistant",
          content: "I lost the connection. Try again?",
        };
        return copy;
      });
      setPhase("idle");
    } finally {
      if (state === "anonymous") {
        const nextTurns = anonTurns + 1;
        setAnonTurns(nextTurns);
        try { localStorage.setItem(LS.anonTurns, String(nextTurns)); } catch {}
      }
      // If muted, nothing will fire onEndAll, so just settle.
      if (muted || !hasSpeechSynthesis()) setPhase("idle");
    }
  }

  function speakOpener() {
    setNeedsOpener(false);
    setMessages([{ role: "assistant", content: OPENER }]);
    if (muted || !queueRef.current) {
      // No audio path; just drop straight into listening.
      startListening();
      return;
    }
    setPhase("speaking");
    // When the opener finishes, open the mic automatically.
    afterSpeechRef.current = () => startListening();
    queueRef.current.enqueue(OPENER);
  }

  function onMicClick() {
    if (needsOpener) {
      speakOpener();
      return;
    }
    if (phase === "speaking") {
      interruptAssistant();
      startListening();
      return;
    }
    if (phase === "listening") {
      stopListening();
      return;
    }
    startListening();
  }

  async function checkout() {
    try {
      const res = await fetch("/api/checkout", { method: "POST" });
      const data = await res.json();
      if (data.url) window.location.href = data.url;
      else if (data.error) alert(data.error);
    } catch {
      alert("Billing isn't connected yet in this environment.");
    }
  }

  function submitText(e: React.FormEvent) {
    e.preventDefault();
    const t = textInput.trim();
    if (!t || phase === "thinking") return;
    setTextInput("");
    void send(t);
  }

  const phaseLabel =
    phase === "listening"
      ? "Listening…"
      : phase === "thinking"
      ? "Thinking…"
      : phase === "speaking"
      ? "Tap to interrupt"
      : needsOpener
      ? "Tap when you're ready"
      : messages.length
      ? "Tap to keep going"
      : "Tap and start talking";

  return (
    <div className="voice-wrap">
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

      {!supported && (
        <div className="safety-banner">
          Your browser doesn&apos;t support voice yet. Chrome, Safari, and Edge
          do. You can still talk to me by text below.
        </div>
      )}

      {showSafety && (
        <div className="safety-banner">
          If you&apos;re in real danger right now, please reach out to a person
          you trust or a crisis line — they pick up 24/7. findahelpline.com
          lists local numbers worldwide.
        </div>
      )}

      <div className="orb-stage">
        <button
          className={`orb orb-${phase}`}
          onClick={onMicClick}
          disabled={phase === "thinking" || !supported}
          aria-label={phaseLabel}
        >
          <span className="orb-inner" />
        </button>
        <div className="orb-label">{phaseLabel}</div>
        {interim && <div className="interim">“{interim}”</div>}
      </div>

      <div className="thread-toggle">
        <button
          className="ghost"
          onClick={() => setMuted((m) => !m)}
          aria-pressed={muted}
        >
          {muted ? "Voice off" : "Voice on"}
        </button>
        <button
          className="ghost"
          onClick={() => setShowText((s) => !s)}
          aria-pressed={showText}
        >
          {showText ? "Hide transcript" : "Show transcript"}
        </button>
      </div>

      {showText && (
        <div className="thread" ref={scrollerRef}>
          {messages.map((m, i) => (
            <div className={`msg ${m.role}`} key={i}>
              <div className="who">{m.role === "user" ? "You" : ""}</div>
              <div className="bubble">{m.content}</div>
            </div>
          ))}
          <form className="text-row" onSubmit={submitText}>
            <input
              type="text"
              placeholder="Or type instead"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
            />
            <button type="submit" disabled={!textInput.trim() || phase === "thinking"}>
              Send
            </button>
          </form>
        </div>
      )}

      {paywall && (
        <div className="paywall">
          <h3>Stay with me, without a meter</h3>
          <p>{paywall}</p>
          <button onClick={checkout}>Unlock — one time</button>
        </div>
      )}
    </div>
  );
}

function parseSSE(chunk: string): { evt: string; payload: any | null } {
  const lines = chunk.split("\n");
  let evt = "message";
  let data = "";
  for (const line of lines) {
    if (line.startsWith("event:")) evt = line.slice(6).trim();
    else if (line.startsWith("data:")) data += line.slice(5).trim();
  }
  if (!data) return { evt, payload: null };
  try {
    return { evt, payload: JSON.parse(data) };
  } catch {
    return { evt, payload: null };
  }
}
