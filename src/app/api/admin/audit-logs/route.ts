import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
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
  const action = url.searchParams.get("action") ?? "all";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
  const pageSize = Math.min(50, Math.max(10, Number(url.searchParams.get("pageSize") ?? "20") || 20));
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  let query = admin
    .from("admin_audit_logs")
    .select("*", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(from, to);

  if (action !== "all") {
    query = query.eq("action", action);
  }

  const [logsRes, profilesRes] = await Promise.all([
    query,
    admin.from("profiles").select("id, full_name"),
  ]);

  if (logsRes.error) {
    return NextResponse.json(
      { error: "Could not read administrative audit logs." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const nameById = new Map(
    (profilesRes.data ?? []).map((p) => [p.id as string, p.full_name as string])
  );

  const logs = (logsRes.data ?? []).map((row) => ({
    id: row.id as string,
    adminId: row.admin_id as string,
    adminName: nameById.get(row.admin_id as string) ?? "Administrator",
    action: row.action as string,
    targetType: row.target_type as string,
    targetId: row.target_id as string,
    previousValues: (row.previous_values as Record<string, unknown> | null) ?? null,
    newValues: (row.new_values as Record<string, unknown> | null) ?? null,
    reason: (row.reason as string | null) ?? null,
    createdAt: row.created_at as string,
  }));

  const total = logsRes.count ?? logs.length;

  return NextResponse.json(
    {
      logs,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
