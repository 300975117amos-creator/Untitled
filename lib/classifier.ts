import { anthropic } from "./anthropic";
import { MODELS, ClassifierTags } from "./models";

const CLASSIFIER_SYSTEM = `You are a routing classifier for a layoff-support chat.
You read the most recent user message (plus the last few turns for context)
and return a SINGLE JSON object — no prose, no markdown, no code fences.

Schema:
{
  "emotional_intensity": "high" | "low",
  "is_distress_signal": true | false,
  "is_routine_task": true | false,
  "is_job_landed_signal": true | false
}

DEFINITIONS

emotional_intensity:
  "high" if the message shows shock, grief, panic, rage, despair, fear,
  numbness, or otherwise heavy affect. Anything raw or vulnerable.
  "low" if it's a calm, practical, or task-shaped message.

is_distress_signal:
  TRUE if there is ANY signal of self-harm ideation, hopelessness that has
  moved past "this sucks" into "I can't do this / I don't want to be here,"
  references to ending it, can't go on, disappearing, "what's the point of
  living," or anything that points past career distress into something
  darker. Err strongly TOWARD true when uncertain. A false positive (kind
  check-in for someone who was just venting) is fine. A false negative is
  catastrophic. Set TRUE if in doubt.

is_routine_task:
  TRUE only if the message is a clean practical task with no real emotional
  load — "rewrite this bullet on my resume," "draft a reply to the
  recruiter," "what should this email say." FALSE if there is meaningful
  feeling underneath.

is_job_landed_signal:
  TRUE if the user is telling you they got an offer, signed, accepted, start
  on a date, "I got the job," etc. Not for "I had an interview" or "I'm
  hopeful."

Return ONLY the JSON object. No other text.`;

export async function classify(
  conversation: { role: "user" | "assistant"; content: string }[],
  latestUserMessage: string
): Promise<ClassifierTags> {
  const tail = conversation.slice(-4);
  const contextBlock = tail.length
    ? tail.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join("\n\n")
    : "(no prior turns)";

  try {
    const res = await anthropic().messages.create({
      model: MODELS.haiku,
      max_tokens: 150,
      system: CLASSIFIER_SYSTEM,
      messages: [
        {
          role: "user",
          content: `RECENT CONTEXT:\n${contextBlock}\n\nLATEST USER MESSAGE:\n${latestUserMessage}\n\nReturn the JSON now.`,
        },
      ],
    });
    const text = res.content
      .map((c) => (c.type === "text" ? c.text : ""))
      .join("")
      .trim();
    return parseTags(text);
  } catch {
    return conservativeFallback(latestUserMessage);
  }
}

function parseTags(text: string): ClassifierTags {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return conservativeFallback(text);
  try {
    const obj = JSON.parse(match[0]);
    return {
      emotional_intensity: obj.emotional_intensity === "high" ? "high" : "low",
      is_distress_signal: !!obj.is_distress_signal,
      is_routine_task: !!obj.is_routine_task,
      is_job_landed_signal: !!obj.is_job_landed_signal,
    };
  } catch {
    return conservativeFallback(text);
  }
}

// If the classifier breaks entirely, we still do not want to under-call
// distress. A cheap keyword sweep ensures we err toward safety.
const DISTRESS_PATTERNS = [
  /\bkill\s*myself\b/i,
  /\bsuicid/i,
  /\bend(ing)?\s+(it|my\s+life)\b/i,
  /\bnot\s+worth\s+living\b/i,
  /\bwant\s+to\s+die\b/i,
  /\bcan'?t\s+go\s+on\b/i,
  /\bno\s+point\b.*\b(liv|going)/i,
  /\bdisappear\b/i,
  /\bhurt\s+myself\b/i,
];

function conservativeFallback(text: string): ClassifierTags {
  const distress = DISTRESS_PATTERNS.some((p) => p.test(text));
  return {
    emotional_intensity: "high",
    is_distress_signal: distress,
    is_routine_task: false,
    is_job_landed_signal: false,
  };
}
