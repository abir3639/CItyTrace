import { NextResponse } from "next/server";
import { getCurrentAuthSession } from "@/lib/auth-store";
import { noStoreHeaders } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getCurrentAuthSession();
  if (!session || session.user.accountStatus === "suspended") {
    return NextResponse.json(
      { user: null, suspended: session?.user.accountStatus === "suspended" },
      { status: 200, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { user: session.user, aal: session.aal },
    { status: 200, headers: noStoreHeaders() }
  );
}
