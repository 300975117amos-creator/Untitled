import { NextRequest } from "next/server";
import { getServerSupabase } from "@/lib/supabase";

export const runtime = "nodejs";

export async function GET() {
  const supa = getServerSupabase();
  if (!supa) return Response.json({ profile: null });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return Response.json({ profile: null });

  const { data: profile } = await supa
    .from("profiles")
    .select("id, state, region, one_time_paid_at")
    .eq("id", user.id)
    .maybeSingle();

  return Response.json({ profile });
}

export async function PATCH(req: NextRequest) {
  const supa = getServerSupabase();
  if (!supa) return Response.json({ error: "Auth not configured" }, { status: 503 });
  const { data: { user } } = await supa.auth.getUser();
  if (!user) return Response.json({ error: "Not signed in" }, { status: 401 });

  const body = await req.json().catch(() => ({}));
  const update: Record<string, unknown> = {};
  if (typeof body.region === "string") update.region = body.region.toUpperCase().slice(0, 4);
  if (body.state === "landed") update.state = "landed";

  if (!Object.keys(update).length) {
    return Response.json({ ok: true, noop: true });
  }
  const { error } = await supa.from("profiles").update(update).eq("id", user.id);
  if (error) return Response.json({ error: error.message }, { status: 400 });
  return Response.json({ ok: true });
}
