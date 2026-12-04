import { NextResponse } from "next/server";
import {
  assertSameOrigin,
  sanitizeErrorMessage,
  validatePasswordStrength,
} from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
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

  let body: { password?: unknown };
  try {
    body = (await request.json()) as { password?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const password = typeof body.password === "string" ? body.password : "";
  const pwErr = validatePasswordStrength(password);
  if (pwErr) {
    return NextResponse.json(
      { error: pwErr },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Authentication service is unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();

  if (userErr || !user) {
    return NextResponse.json(
      {
        error:
          "Your password reset link is missing or expired. Request a new password reset email.",
      },
      { status: 401, headers: noStoreHeaders() }
    );
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    return NextResponse.json(
      {
        error: sanitizeErrorMessage(
          error,
          "Could not update password. Please request a fresh link."
        ),
      },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { ok: true, message: "Your password has been updated securely." },
    { status: 200, headers: noStoreHeaders() }
  );
}
