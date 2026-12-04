import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  checkRateLimit,
  getClientIp,
} from "@/lib/security";
import { getSiteUrl, noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  let body: { email?: unknown };
  try {
    body = (await request.json()) as { email?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json(
      { error: "Enter a valid email address." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`forgot:${ip}:${email}`, 5, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many reset requests. Try again in ${rl.retryAfterSeconds}s.`,
      },
      {
        status: 429,
        headers: {
          ...noStoreHeaders(),
          "Retry-After": String(rl.retryAfterSeconds),
        },
      }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Authentication service is unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const siteUrl = getSiteUrl(request);
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${siteUrl}/auth/callback?next=/reset-password`,
  });

  if (error) {
    console.warn("[auth] resetPasswordForEmail notice:", error.message);
  }

  // Always return uniform success message to prevent email enumeration.
  return NextResponse.json(
    {
      ok: true,
      message:
        "If an account exists for that email address, a password reset link has been sent.",
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
