"use server";

import { redirect } from "next/navigation";
import { isDatabaseConfigured, queryOne } from "@/lib/db";

function normalizeEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!email || email.length > 254) return null;
  // Practical validation: the mail service rejects invalid addresses at send time.
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  return email;
}

export async function subscribeToDigest(formData: FormData) {
  const email = normalizeEmail(String(formData.get("email") ?? ""));
  const nameRaw = String(formData.get("name") ?? "").trim();
  const name = nameRaw ? nameRaw.slice(0, 120) : null;

  if (!email) {
    redirect("/subscribe?err=" + encodeURIComponent("Please enter a valid email address."));
  }

  if (!isDatabaseConfigured()) {
    redirect(
      "/subscribe?err=" +
        encodeURIComponent("Subscriptions are unavailable right now. The database is not configured.")
    );
  }

  // One statement, so two submissions of the same address cannot both insert.
  let outcome: "new" | "reactivated" | "already" | "failed";
  try {
    const row = await queryOne<{ inserted: boolean; was_unsubscribed: boolean }>(
      `with previous as (
         select unsubscribed_at from digest_subscriptions where email = $1
       ), saved as (
         insert into digest_subscriptions (email, name) values ($1, $2)
         on conflict (email) do update
           set name = case when digest_subscriptions.unsubscribed_at is not null then excluded.name else digest_subscriptions.name end,
               subscribed_at = case when digest_subscriptions.unsubscribed_at is not null then now() else digest_subscriptions.subscribed_at end,
               unsubscribed_at = null
         returning (xmax = 0) as inserted
       )
       select saved.inserted, coalesce((select unsubscribed_at is not null from previous), false) as was_unsubscribed
         from saved`,
      [email, name]
    );
    outcome = !row ? "failed" : row.inserted ? "new" : row.was_unsubscribed ? "reactivated" : "already";
  } catch (err) {
    console.error("Digest subscription failed:", err instanceof Error ? err.message : err);
    outcome = "failed";
  }

  if (outcome === "failed") {
    redirect("/subscribe?err=" + encodeURIComponent("Could not save your subscription. Please try again."));
  }
  if (outcome === "reactivated") {
    redirect("/subscribe?msg=" + encodeURIComponent("Welcome back — your weekly digest subscription is active again."));
  }
  if (outcome === "already") {
    redirect("/subscribe?msg=" + encodeURIComponent("You are already subscribed to the weekly digest."));
  }

  redirect(
    "/subscribe?msg=" +
      encodeURIComponent("You are subscribed. You will receive the Abia Scorecard Digest every Monday morning.")
  );
}
