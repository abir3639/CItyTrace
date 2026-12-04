import { NextResponse } from "next/server";
import { safeNextPath } from "@/lib/auth-helpers";
import { ensureProfileForAuthUser } from "@/lib/auth-store";
import { getSiteUrl } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/**
 * Supabase Auth callback handler for email verification and password reset links.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as
    | "signup"
    | "invite"
    | "magiclink"
    | "recovery"
    | "email_change"
    | "email"
    | null;
  const next = safeNextPath(url.searchParams.get("next"), "/profile");
  const siteUrl = getSiteUrl(request);

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${siteUrl}/login?error=auth_unavailable`);
  }

  if (code) {
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error && data.user) {
      await ensureProfileForAuthUser(data.user);
      return NextResponse.redirect(`${siteUrl}${next}`);
    }
  } else if (tokenHash && type) {
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (!error && data.user) {
      await ensureProfileForAuthUser(data.user);
      return NextResponse.redirect(`${siteUrl}${next}`);
    }
  }

  return NextResponse.redirect(`${siteUrl}/login?error=verification_failed`);
}
