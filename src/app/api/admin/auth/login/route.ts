import { NextResponse } from "next/server";
import {
  ensureProfileForAuthUser,
  profileRowToPublicUser,
} from "@/lib/auth-store";
import {
  assertSameOrigin,
  checkRateLimit,
  getClientIp,
} from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  let body: { email?: unknown; password?: unknown };
  try {
    body = (await request.json()) as { email?: unknown; password?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!email || !password) {
    return NextResponse.json(
      { error: "Enter administrator email and password." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`admin-login:${ip}:${email}`, 6, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many administrator sign-in attempts. Retry in ${rl.retryAfterSeconds}s.`,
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
      { error: "Authentication service unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    return NextResponse.json(
      { error: "Invalid administrator credentials." },
      { status: 401, headers: noStoreHeaders() }
    );
  }

  const profileRow = await ensureProfileForAuthUser(data.user);
  if (!profileRow || profileRow.account_status !== "active" || profileRow.role !== "admin") {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        error:
          profileRow?.account_status === "suspended"
            ? "This account is suspended."
            : "Access denied: an active Administrator profile is required.",
      },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const { data: factors } = await supabase.auth.mfa.listFactors();
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  const { data: aalData } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  const mfaState =
    aalData?.currentLevel === "aal2"
      ? "verified"
      : verifiedTotp
        ? "challenge_required"
        : "enroll_required";

  const admin = createSupabaseAdminClient();
  if (admin) {
    await admin.from("admin_audit_logs").insert({
      admin_id: data.user.id,
      action: "admin_password_login",
      target_type: "session",
      target_id: data.user.id,
      new_values: { mfa_state: mfaState },
      reason: "Administrator portal password authentication",
    });
  }

  return NextResponse.json(
    {
      user: profileRowToPublicUser(profileRow, {
        emailVerified: Boolean(data.user.email_confirmed_at),
        mfaEnabled: Boolean(verifiedTotp),
      }),
      mfaState,
      factorId: verifiedTotp?.id ?? null,
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
