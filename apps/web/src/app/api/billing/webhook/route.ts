import type Stripe from "stripe";
import { getStripe } from "@/lib/billing";
import { serverEnv } from "@/lib/server-env";
import { subscriptionRow } from "@/lib/subscription-row";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

/**
 * POST /api/billing/webhook：Stripe からの通知。署名を確かめてから、有料会員の状態を記録する。
 * 通知は順番が入れ替わることがあるので、定期購読はその場で Stripe から最新の状態を取り直して書く。
 * 利用者向けの API ではないため、Cookie の認証や Origin の確認はしない（署名で確かめる）。
 */
export async function POST(request: Request): Promise<Response> {
  const stripe = getStripe();
  const secret = serverEnv.stripeWebhookSecret;
  if (!stripe || !secret) return new Response("billing is not configured", { status: 503 });

  const signature = request.headers.get("stripe-signature");
  if (!signature) return new Response("missing signature", { status: 400 });
  const payload = await request.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(payload, signature, secret);
  } catch {
    return new Response("invalid signature", { status: 400 });
  }

  try {
    const subscriptionId = subscriptionIdOf(event);
    if (subscriptionId) {
      const subscription = await stripe.subscriptions.retrieve(subscriptionId);
      const userId =
        subscription.metadata.user_id ||
        (event.type === "checkout.session.completed"
          ? (event.data.object.client_reference_id ?? "")
          : "");
      await saveSubscription(subscription, userId);
    }
  } catch (error) {
    console.error("[billing/webhook] failed", event.type, error);
    return new Response("failed", { status: 500 }); // Stripe が後で送り直す
  }
  return Response.json({ received: true });
}

function subscriptionIdOf(event: Stripe.Event): string | null {
  switch (event.type) {
    case "checkout.session.completed": {
      const session = event.data.object;
      if (session.mode !== "subscription" || !session.subscription) return null;
      return typeof session.subscription === "string"
        ? session.subscription
        : session.subscription.id;
    }
    case "customer.subscription.created":
    case "customer.subscription.updated":
    case "customer.subscription.deleted":
    case "customer.subscription.paused":
    case "customer.subscription.resumed":
      return event.data.object.id;
    default:
      return null;
  }
}

async function saveSubscription(subscription: Stripe.Subscription, userId: string): Promise<void> {
  const admin = createSupabaseAdminClient();
  if (userId) {
    const { error } = await admin
      .from("subscriptions")
      .upsert(subscriptionRow(subscription, userId), { onConflict: "user_id" });
    // 退会などでプロフィールがない利用者の通知は、記録せずに受け取る
    if (error && error.code !== "23503") throw error;
    return;
  }
  // 利用者が分からない通知は、記録済みの定期購読だけを更新する
  const row = subscriptionRow(subscription, "");
  const { error } = await admin
    .from("subscriptions")
    .update({
      status: row.status,
      current_period_end: row.current_period_end,
      cancel_at_period_end: row.cancel_at_period_end,
    })
    .eq("subscription_id", row.subscription_id);
  if (error) throw error;
}
