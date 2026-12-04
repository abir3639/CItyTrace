import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { listIssues } from "@/lib/issue-store";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Database unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const [profilesRes, requestsRes, logsRes, issues] = await Promise.all([
    admin.from("profiles").select("id, full_name, role, account_status"),
    admin.from("role_requests").select("id, status"),
    admin
      .from("admin_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(12),
    listIssues(),
  ]);

  if (profilesRes.error || requestsRes.error || logsRes.error) {
    return NextResponse.json(
      { error: "Failed to load overview metrics from Supabase." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const profiles = profilesRes.data ?? [];
  const nameById = new Map(profiles.map((p) => [p.id as string, p.full_name as string]));
  const requests = requestsRes.data ?? [];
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

  const stats = {
    totalUsers: profiles.length,
    activeUsers: profiles.filter((p) => p.account_status === "active").length,
    suspendedUsers: profiles.filter((p) => p.account_status === "suspended").length,
    totalCitizens: profiles.filter((p) => p.role === "citizen").length,
    totalVerifiers: profiles.filter((p) => p.role === "verifier").length,
    totalOfficials: profiles.filter((p) => p.role === "official").length,
    totalAdmins: profiles.filter((p) => p.role === "admin").length,
    pendingRoleRequests: requests.filter((r) => r.status === "pending").length,
    totalCivicReports: issues.length,
    pendingCivicReports: issues.filter((i) => i.status !== "resolved").length,
    resolvedCivicReports: issues.filter((i) => i.status === "resolved").length,
  };

  return NextResponse.json(
    { stats, recentActivity: logs },
    { status: 200, headers: noStoreHeaders() }
  );
}
