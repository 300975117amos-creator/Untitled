import { NextRequest } from "next/server";
import { anthropic } from "@/lib/anthropic";
import { classify } from "@/lib/classifier";
import { pickModel, UserState } from "@/lib/models";
import { buildSystemPrompt } from "@/lib/prompts";
import { ANON_TURN_CAP } from "@/lib/state";
import { getServerSupabase, getServiceSupabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ClientMessage = { role: "user" | "assistant"; content: string };

type ChatBody = {
  messages: ClientMessage[];
  region?: string | null;
  // Pre-auth, the client tracks state in localStorage. We trust it for
  // turn-counting only; the paywall is enforced server-side below.
  state?: UserState;
  anonTurnsUsed?: number;
  voice?: boolean;
};

export async function POST(req: NextRequest) {
  let body: ChatBody;
  try {
    body = await req.json();
  } catch {
    return jsonError("Bad request body", 400);
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return jsonError("No messages provided", 400);

  const last = messages[messages.length - 1];
  if (last.role !== "user") return jsonError("Last message must be from user", 400);

  // Resolve effective state (auth wins; otherwise client-provided anonymous).
  const supa = getServerSupabase();
  let userId: string | null = null;
  let state: UserState = body.state ?? "anonymous";
  let region: string | null = body.region ?? null;

  if (supa) {
    const { data: { user } } = await supa.auth.getUser();
    if (user) {
      userId = user.id;
      const { data: profile } = await supa
        .from("profiles")
        .select("state, region, one_time_paid_at")
        .eq("id", user.id)
        .maybeSingle();
      if (profile?.state) state = profile.state as UserState;
      if (profile?.region) region = profile.region;
      if (!profile?.one_time_paid_at && state === "anonymous") {
        // Authenticated but unpaid still counts as anonymous for paywall.
        state = "anonymous";
      }
    }
  }

  // Soft paywall — only fires for anonymous users past the cap.
  // Never paywall someone in distress (we don't know that until after the
  // classifier, so the check happens again below).
  const anonTurnsUsed = body.anonTurnsUsed ?? 0;
  let needsPaywall = state === "anonymous" && anonTurnsUsed >= ANON_TURN_CAP;

  // Classify first — drives routing AND safety.
  const tags = await classify(messages.slice(0, -1), last.content);

  // Distress overrides paywall — always.
  if (tags.is_distress_signal) needsPaywall = false;

  if (needsPaywall) {
    return new Response(
      JSON.stringify({
        type: "paywall",
        message:
          "I'd like to keep going with you. To stay with you through this — without limits, without metering, for as long as you need — there's a one-time unlock. Want me to take you there?",
        tags,
      }),
      { status: 402, headers: { "Content-Type": "application/json" } }
    );
  }

  const { id: modelId, key: modelKey } = pickModel(state, tags);

  const systemText = buildSystemPrompt({
    state,
    safety: tags.is_distress_signal,
    regionHint: region,
    voice: !!body.voice,
  });

  // Fire-and-forget side effects: events log + (when possible) persist
  // the just-arrived user message. Never block streaming on these.
  void recordSideEffects({
    userId,
    state,
    tags,
    lastUserContent: last.content,
  });

  const stream = await anthropic().messages.stream({
    model: modelId,
    max_tokens: 1024,
    system: [
      {
        type: "text",
        text: systemText,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
  });

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      // Send the routing metadata as the first event so the client can
      // surface distress UI immediately, before the response starts.
      controller.enqueue(
        encoder.encode(
          `event: meta\ndata: ${JSON.stringify({
            model: modelKey,
            tags,
            state,
          })}\n\n`
        )
      );

      let fullText = "";
      try {
        for await (const event of stream) {
          if (
            event.type === "content_block_delta" &&
            event.delta.type === "text_delta"
          ) {
            fullText += event.delta.text;
            controller.enqueue(
              encoder.encode(
                `event: token\ndata: ${JSON.stringify({ t: event.delta.text })}\n\n`
              )
            );
          }
        }
        const final = await stream.finalMessage();
        controller.enqueue(
          encoder.encode(
            `event: done\ndata: ${JSON.stringify({
              usage: final.usage,
              model: modelKey,
            })}\n\n`
          )
        );
        void persistConversationTurn({
          userId,
          userText: last.content,
          assistantText: fullText,
          modelKey,
          tags,
        });
      } catch (err: any) {
        controller.enqueue(
          encoder.encode(
            `event: error\ndata: ${JSON.stringify({
              message: err?.message ?? "stream failed",
            })}\n\n`
          )
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(readable, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}

function jsonError(message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function recordSideEffects(opts: {
  userId: string | null;
  state: UserState;
  tags: { is_distress_signal: boolean; is_job_landed_signal: boolean };
  lastUserContent: string;
}) {
  const svc = getServiceSupabase();
  if (!svc || !opts.userId) return;

  // Events log — never content, only type. This is how we monitor distress
  // frequency without ever reading a private conversation.
  if (opts.tags.is_distress_signal) {
    await svc
      .from("events")
      .insert({ user_id: opts.userId, type: "distress_flagged" });
  }
  if (opts.tags.is_job_landed_signal) {
    await svc
      .from("events")
      .insert({ user_id: opts.userId, type: "landed" });
  }
}

async function persistConversationTurn(opts: {
  userId: string | null;
  userText: string;
  assistantText: string;
  modelKey: string;
  tags: unknown;
}) {
  if (!opts.userId) return;
  const svc = getServiceSupabase();
  if (!svc) return;

  let { data: convo } = await svc
    .from("conversations")
    .select("id")
    .eq("user_id", opts.userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!convo) {
    const { data: created } = await svc
      .from("conversations")
      .insert({ user_id: opts.userId })
      .select("id")
      .single();
    convo = created;
  }
  if (!convo) return;

  await svc.from("messages").insert([
    {
      conversation_id: convo.id,
      role: "user",
      content: opts.userText,
      classifier_tags: opts.tags as object,
    },
    {
      conversation_id: convo.id,
      role: "assistant",
      content: opts.assistantText,
      model_used: opts.modelKey,
    },
  ]);
}
