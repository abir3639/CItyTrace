import { NextResponse } from "next/server";
import { SECTORS } from "@/data";
import {
  computeInitials,
  ensureProfileForAuthUser,
  pickAvatarColor,
  profileRowToPublicUser,
} from "@/lib/auth-store";
import {
  assertSameOrigin,
  checkRateLimit,
  getClientIp,
  sanitizeErrorMessage,
  validatePasswordStrength,
} from "@/lib/security";
import { getSiteUrl, noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RegisterBody {
  name?: unknown;
  email?: unknown;
  password?: unknown;
  sectorId?: unknown;
  ward?: unknown;
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const ip = getClientIp(request);
  const rl = checkRateLimit(`register:${ip}`, 8, 15 * 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        error: `Too many registration attempts. Please try again in ${rl.retryAfterSeconds}s.`,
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

  let body: RegisterBody;
  try {
    body = (await request.json()) as RegisterBody;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const name =
    typeof body.name === "string"
      ? body.name.trim().replace(/\s+/g, " ")
      : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const sectorId =
    typeof body.sectorId === "string" && SECTORS.some((s) => s.id === body.sectorId)
      ? body.sectorId
      : SECTORS[0].id;
  const ward =
    typeof body.ward === "string" && body.ward.trim().length > 0
      ? body.ward.trim().slice(0, 60)
      : undefined;

  const fieldErrors: Record<string, string> = {};
  if (name.length < 2 || name.length > 60) {
    fieldErrors.name = "Full name must be between 2 and 60 characters.";
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    fieldErrors.email = "Enter a valid email address.";
  }
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    fieldErrors.password = pwErr;
  }

  if (Object.keys(fieldErrors).length > 0) {
    const firstError = Object.values(fieldErrors)[0];
    return NextResponse.json(
      { error: firstError, fields: fieldErrors },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      {
        error:
          "Supabase Auth client key is not configured on the server. Add NEXT_PUBLIC_SUPABASE_ANON_KEY (or SUPABASE_ANON_KEY) in environment variables.",
      },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const siteUrl = getSiteUrl(request);

  // Public registration NEVER accepts role or department from client input.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${siteUrl}/auth/callback?next=/profile`,
      data: {
        full_name: name,
        sector_id: sectorId,
        ...(ward ? { ward } : {}),
      },
    },
  });

  if (error) {
    const status = /already registered|already exists/i.test(error.message)
      ? 409
      : 400;
    return NextResponse.json(
      {
        error: sanitizeErrorMessage(
          error,
          "Could not register account. Please try again."
        ),
        ...(status === 409
          ? { fields: { email: "An account with this email already exists." } }
          : {}),
      },
      { status, headers: noStoreHeaders() }
    );
  }

  if (!data.user) {
    return NextResponse.json(
      { error: "Registration did not produce an account. Please retry." },
      { status: 500, headers: noStoreHeaders() }
    );
  }

  // Supabase returns an obfuscated user with empty identities if duplicate signup occurs when confirmation is enabled.
  if (Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return NextResponse.json(
      {
        error: "An account with this email already exists. Try signing in or resetting your password.",
        fields: { email: "An account with this email already exists." },
      },
      { status: 409, headers: noStoreHeaders() }
    );
  }

  const ensuredRow = await ensureProfileForAuthUser(data.user);
  const publicUser = ensuredRow
    ? profileRowToPublicUser(ensuredRow, {
        emailVerified: Boolean(data.user.email_confirmed_at),
      })
    : {
        id: data.user.id,
        name,
        email,
        role: "citizen" as const,
        sectorId,
        ...(ward ? { ward } : {}),
        initials: computeInitials(name),
        avatarColor: pickAvatarColor(email),
        accountStatus: "active" as const,
        emailVerified: Boolean(data.user.email_confirmed_at),
        joinedAt: new Date().toISOString().slice(0, 10),
      };

  const requiresEmailVerification = !data.session;

  return NextResponse.json(
    {
      user: publicUser,
      requiresEmailVerification,
      message: requiresEmailVerification
        ? "Account created! Check your inbox and click the verification link before signing in."
        : "Account created and signed in.",
    },
    { status: 201, headers: noStoreHeaders() }
  );
}
