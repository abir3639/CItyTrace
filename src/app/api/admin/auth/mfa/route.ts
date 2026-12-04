import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { assertSameOrigin, sanitizeErrorMessage } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAdminApiContext({ requireMfa: false });
  if (!guard.ok) return guard.response;

  return NextResponse.json(
    {
      aal: guard.session.aal,
      mfaEnrolled: guard.session.mfaEnrolled,
      totpFactorId: guard.session.totpFactorId,
    },
    { status: 200, headers: noStoreHeaders() }
  );
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const guard = await requireAdminApiContext({ requireMfa: false });
  if (!guard.ok) return guard.response;

  let body: { action?: unknown; factorId?: unknown; code?: unknown };
  try {
    body = (await request.json()) as {
      action?: unknown;
      factorId?: unknown;
      code?: unknown;
    };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Authentication service unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const action = typeof body.action === "string" ? body.action : "";

  if (action === "enroll") {
    if (guard.session.mfaEnrolled && guard.session.totpFactorId) {
      return NextResponse.json(
        {
          alreadyEnrolled: true,
          factorId: guard.session.totpFactorId,
        },
        { status: 200, headers: noStoreHeaders() }
      );
    }

    // Remove any stale unverified TOTP factors so enrollment never collides.
    const { data: factorList } = await supabase.auth.mfa.listFactors();
    for (const f of factorList?.all ?? []) {
      if (f.factor_type === "totp" && f.status !== "verified") {
        await supabase.auth.mfa.unenroll({ factorId: f.id }).catch(() => undefined);
      }
    }

    const { data: enrolled, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: "CityTrace Admin Authenticator",
    });

    if (error || !enrolled) {
      return NextResponse.json(
        {
          error: sanitizeErrorMessage(error, "Could not start MFA enrollment."),
        },
        { status: 400, headers: noStoreHeaders() }
      );
    }

    return NextResponse.json(
      {
        factorId: enrolled.id,
        qrCodeSvg: enrolled.totp.qr_code,
        secret: enrolled.totp.secret,
        uri: enrolled.totp.uri,
      },
      { status: 200, headers: noStoreHeaders() }
    );
  }

  if (action === "verify") {
    const factorId =
      typeof body.factorId === "string" && body.factorId.trim()
        ? body.factorId.trim()
        : guard.session.totpFactorId;
    const code =
      typeof body.code === "string" ? body.code.replace(/\s+/g, "") : "";

    if (!factorId) {
      return NextResponse.json(
        { error: "Missing authenticator factor ID. Enroll MFA first." },
        { status: 422, headers: noStoreHeaders() }
      );
    }
    if (!/^\d{6}$/.test(code)) {
      return NextResponse.json(
        { error: "Enter the 6-digit verification code from your authenticator app." },
        { status: 422, headers: noStoreHeaders() }
      );
    }

    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId,
      code,
    });

    if (error) {
      return NextResponse.json(
        { error: "Invalid verification code. Please try again." },
        { status: 401, headers: noStoreHeaders() }
      );
    }

    const admin = createSupabaseAdminClient();
    if (admin) {
      await admin.from("admin_audit_logs").insert({
        admin_id: guard.session.user.id,
        action: guard.session.mfaEnrolled ? "admin_mfa_verified" : "admin_mfa_enrolled",
        target_type: "session",
        target_id: guard.session.user.id,
        new_values: { aal: "aal2" },
        reason: "Administrator TOTP MFA verified",
      });
    }

    return NextResponse.json(
      { verified: true, aal: "aal2" },
      { status: 200, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { error: 'Unsupported MFA action. Expected "enroll" or "verify".' },
    { status: 422, headers: noStoreHeaders() }
  );
}
