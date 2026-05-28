import { NextRequest } from "next/server";
import Stripe from "stripe";
import { getServiceSupabase } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  if (!secret || !stripeKey) {
    return new Response("Billing not configured", { status: 503 });
  }
  const stripe = new Stripe(stripeKey);

  const sig = req.headers.get("stripe-signature");
  const body = await req.text();
  if (!sig) return new Response("Missing signature", { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, secret);
  } catch (err: any) {
    return new Response(`Webhook error: ${err.message}`, { status: 400 });
  }

  if (event.type === "checkout.session.completed") {
    const session = event.data.object as Stripe.Checkout.Session;
    const userId = session.client_reference_id || session.metadata?.user_id;
    if (userId) {
      const svc = getServiceSupabase();
      if (svc) {
        const now = new Date().toISOString();
        await svc
          .from("profiles")
          .update({ one_time_paid_at: now, state: "crisis" })
          .eq("id", userId);
        await svc
          .from("events")
          .insert({ user_id: userId, type: "paid" });
      }
    }
  }

  return new Response("ok", { status: 200 });
}
