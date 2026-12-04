import { NextResponse } from "next/server";
import { isDemoModeEnabled } from "@/lib/auth-store";
import { noStoreHeaders } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

/**
 * Legacy demo switcher endpoint — permanently disabled in production.
 */
export async function POST() {
  if (!isDemoModeEnabled()) {
    return NextResponse.json(
      {
        error:
          "Demo authentication bypass is disabled. Sign in with a verified Supabase Auth account.",
      },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { error: "Demo switch accounts are deprecated; use Supabase Auth login." },
    { status: 403, headers: noStoreHeaders() }
  );
}
