// Browser-native voice helpers. No external API keys.
//
// Web Speech API is supported in Chrome (desktop + Android), Safari (macOS +
// iOS 14.5+), and Edge. Firefox does not implement SpeechRecognition yet.

export function hasSpeechRecognition(): boolean {
  if (typeof window === "undefined") return false;
  return !!(
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
  );
}

export function hasSpeechSynthesis(): boolean {
  if (typeof window === "undefined") return false;
  return "speechSynthesis" in window;
}

// Prefer warmer, more natural-sounding voices when available across platforms.
// Falls back to whatever en-* voice the browser ships.
const PREFERRED_VOICES = [
  "Samantha",
  "Ava (Premium)",
  "Ava (Enhanced)",
  "Ava",
  "Allison",
  "Karen",
  "Moira",
  "Google US English",
  "Microsoft Aria Online (Natural)",
  "Microsoft Jenny Online (Natural)",
  "Microsoft Aria",
];

export function pickVoice(): SpeechSynthesisVoice | null {
  if (!hasSpeechSynthesis()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;
  for (const name of PREFERRED_VOICES) {
    const v = voices.find((x) => x.name === name);
    if (v) return v;
  }
  return (
    voices.find((v) => v.lang.startsWith("en") && v.localService) ||
    voices.find((v) => v.lang.startsWith("en")) ||
    voices[0]
  );
}

// Browsers load voices async. This resolves once they're ready.
export function whenVoicesReady(): Promise<void> {
  if (!hasSpeechSynthesis()) return Promise.resolve();
  const synth = window.speechSynthesis;
  if (synth.getVoices().length) return Promise.resolve();
  return new Promise((resolve) => {
    const handler = () => {
      synth.removeEventListener("voiceschanged", handler);
      resolve();
    };
    synth.addEventListener("voiceschanged", handler);
    // Belt-and-suspenders: kick the engine.
    setTimeout(() => {
      if (synth.getVoices().length) resolve();
    }, 250);
  });
}

// Strip anything that would sound bad when read aloud.
export function cleanForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/_([^_]+)_/g, "$1")
    .replace(/#{1,6}\s+/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Split a running text buffer into complete sentences + a remainder.
// Used so we can speak sentence-by-sentence as tokens stream in instead of
// waiting for the whole reply.
const SENTENCE_END = /([.!?]+["')\]]*\s+|\n\n+)/;

export function splitSentences(buffer: string): {
  sentences: string[];
  remainder: string;
} {
  const out: string[] = [];
  let rest = buffer;
  while (true) {
    const m = SENTENCE_END.exec(rest);
    if (!m) break;
    const end = m.index + m[0].length;
    const sentence = rest.slice(0, end).trim();
    if (sentence) out.push(sentence);
    rest = rest.slice(end);
  }
  return { sentences: out, remainder: rest };
}

// A small queue around speechSynthesis so sentences play in order and we can
// cleanly cancel mid-utterance when the user wants to interrupt.
export class SpeechQueue {
  private voice: SpeechSynthesisVoice | null = null;
  private onEndAll?: () => void;
  private pending = 0;

  constructor() {
    if (hasSpeechSynthesis()) {
      void whenVoicesReady().then(() => {
        this.voice = pickVoice();
      });
    }
  }

  setOnEndAll(cb: () => void) {
    this.onEndAll = cb;
  }

  enqueue(text: string) {
    if (!hasSpeechSynthesis()) return;
    const clean = cleanForSpeech(text);
    if (!clean) return;
    const u = new SpeechSynthesisUtterance(clean);
    if (this.voice) u.voice = this.voice;
    u.rate = 0.98;
    u.pitch = 1.0;
    u.volume = 1.0;
    this.pending += 1;
    u.onend = () => {
      this.pending -= 1;
      if (this.pending <= 0 && this.onEndAll) this.onEndAll();
    };
    u.onerror = () => {
      this.pending = Math.max(0, this.pending - 1);
      if (this.pending <= 0 && this.onEndAll) this.onEndAll();
    };
    window.speechSynthesis.speak(u);
  }

  cancel() {
    if (!hasSpeechSynthesis()) return;
    this.pending = 0;
    window.speechSynthesis.cancel();
  }

  speaking(): boolean {
    return hasSpeechSynthesis() && window.speechSynthesis.speaking;
  }
}
