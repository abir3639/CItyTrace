import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { mapRoleRequestRow } from "@/lib/role-requests";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Database unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const url = new URL(request.url);
  const status = url.searchParams.get("status") ?? "pending";

  let query = admin
    .from("role_requests")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(100);

  if (status !== "all") {
    query = query.eq("status", status);
  }

  const [reqRes, profilesRes] = await Promise.all([
    query,
    admin.from("profiles").select("id, full_name, email"),
  ]);

  if (reqRes.error || profilesRes.error) {
    return NextResponse.json(
      { error: "Failed to load role applications." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const peopleById = new Map<string, { name: string; email: string }>();
  for (const p of profilesRes.data ?? []) {
    peopleById.set(p.id as string, {
      name: p.full_name as string,
      email: p.email as string,
    });
  }

  const requests = (reqRes.data ?? []).map((row) =>
    mapRoleRequestRow(row as Parameters<typeof mapRoleRequestRow>[0], peopleById)
  );

  return NextResponse.json(
    { requests },
    { status: 200, headers: noStoreHeaders() }
  );
}
