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
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface LoginBody {
  email?: unknown;
  password?: unknown;
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  let body: LoginBody;
  try {
    body = (await request.json()) as LoginBody;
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
      { error: "Enter both email and password." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`login:${ip}:${email}`, 12, 10 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many sign-in attempts. Wait ${rl.retryAfterSeconds}s and try again.`,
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
      {
        error:
          "Supabase authentication is unavailable. Ensure SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY are configured.",
      },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error || !data.user) {
    const needsVerification =
      error?.message && /email not confirmed/i.test(error.message);
    return NextResponse.json(
      {
        error: needsVerification
          ? "Please verify your email address from the confirmation link in your inbox before signing in."
          : "Invalid email or password.",
        ...(needsVerification ? { code: "EMAIL_NOT_VERIFIED" } : {}),
      },
      { status: needsVerification ? 403 : 401, headers: noStoreHeaders() }
    );
  }

  const profileRow = await ensureProfileForAuthUser(data.user);
  if (!profileRow) {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        error:
          "Database profile table is unavailable or not yet migrated. Please contact the platform administrator.",
      },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  if (profileRow.account_status === "suspended") {
    await supabase.auth.signOut();
    return NextResponse.json(
      {
        error:
          "Your account has been suspended by an administrator. Protected actions are disabled.",
        code: "ACCOUNT_SUSPENDED",
      },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const publicUser = profileRowToPublicUser(profileRow, {
    emailVerified: Boolean(data.user.email_confirmed_at),
  });

  return NextResponse.json(
    { user: publicUser },
    { status: 200, headers: noStoreHeaders() }
  );
}
