import { NextRequest } from "next/server";
import Stripe from "stripe";
import { getServerSupabase } from "@/lib/supabase";

export const runtime = "nodejs";

export async function POST(_req: NextRequest) {
  if (!process.env.STRIPE_SECRET_KEY || !process.env.STRIPE_PRICE_ID) {
    return Response.json(
      { error: "Billing not configured" },
      { status: 503 }
    );
  }
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

  const supa = getServerSupabase();
  const { data: { user } } = supa ? await supa.auth.getUser() : { data: { user: null } };

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{ price: process.env.STRIPE_PRICE_ID!, quantity: 1 }],
    success_url: `${appUrl}/?paid=1`,
    cancel_url: `${appUrl}/?paid=0`,
    client_reference_id: user?.id ?? undefined,
    customer_email: user?.email ?? undefined,
    metadata: user?.id ? { user_id: user.id } : undefined,
  });

  return Response.json({ url: session.url });
}
