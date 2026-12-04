import { NextResponse } from "next/server";
import { getCurrentAuthSession, type VerifiedAuthSession } from "./auth-store";
import { noStoreHeaders } from "./supabase/config";

export type AdminGuardFailure = {
  ok: false;
  response: NextResponse;
};

export type AdminGuardSuccess = {
  ok: true;
  session: VerifiedAuthSession;
};

/**
 * Server-side authorization guard for `/admin` API endpoints.
 * Checks:
 *   1. Valid Supabase Auth session (`getUser()`)
 *   2. Active account status (`accountStatus === "active"`)
 *   3. Administrator role (`role === "admin"`)
 *   4. Verified TOTP MFA session (`aal === "aal2"`), unless `requireMfa: false`
 *      for the MFA enrollment/challenge routes themselves.
 */
export async function requireAdminApiContext(options?: {
  requireMfa?: boolean;
}): Promise<AdminGuardSuccess | AdminGuardFailure> {
  const requireMfa = options?.requireMfa ?? true;
  const session = await getCurrentAuthSession();

  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Administrator authentication required.", code: "AUTH_REQUIRED" },
        { status: 401, headers: noStoreHeaders() }
      ),
    };
  }

  if (session.user.accountStatus === "suspended") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "This account is suspended.", code: "ACCOUNT_SUSPENDED" },
        { status: 403, headers: noStoreHeaders() }
      ),
    };
  }

  if (session.user.role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Administrator privileges required.", code: "FORBIDDEN" },
        { status: 403, headers: noStoreHeaders() }
      ),
    };
  }

  if (requireMfa && session.aal !== "aal2") {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: session.mfaEnrolled
            ? "Two-factor authentication (MFA) verification required."
            : "Administrator MFA enrollment required before accessing the dashboard.",
          code: session.mfaEnrolled ? "MFA_REQUIRED" : "MFA_ENROLL_REQUIRED",
        },
        { status: 403, headers: noStoreHeaders() }
      ),
    };
  }

  return { ok: true, session };
}
