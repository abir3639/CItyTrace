import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { profileRowToPublicUser, type ProfileRow } from "@/lib/auth-store";
import { listIssues } from "@/lib/issue-store";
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
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
  const roleFilter = url.searchParams.get("role") ?? "all";
  const statusFilter = url.searchParams.get("status") ?? "all";
  const deptFilter = url.searchParams.get("dept") ?? "all";
  const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
  const pageSize = Math.min(50, Math.max(5, Number(url.searchParams.get("pageSize") ?? "12") || 12));

  let query = admin
    .from("profiles")
    .select("*")
    .order("created_at", { ascending: false });

  if (roleFilter !== "all") {
    query = query.eq("role", roleFilter);
  }
  if (statusFilter !== "all") {
    query = query.eq("account_status", statusFilter);
  }
  if (deptFilter !== "all") {
    query = query.eq("department", deptFilter);
  }

  const [{ data, error }, issues] = await Promise.all([query, listIssues()]);
  if (error || !Array.isArray(data)) {
    return NextResponse.json(
      { error: "Failed to query registered users." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const reportCountByUser = new Map<string, number>();
  const voteCountByUser = new Map<string, number>();
  for (const issue of issues) {
    if (issue.reportedBy?.id) {
      reportCountByUser.set(
        issue.reportedBy.id,
        (reportCountByUser.get(issue.reportedBy.id) ?? 0) + 1
      );
    }
    for (const v of issue.votes ?? []) {
      voteCountByUser.set(v.userId, (voteCountByUser.get(v.userId) ?? 0) + 1);
    }
  }

  const filtered = (data as ProfileRow[]).filter((row) => {
    if (!q) return true;
    return (
      row.full_name.toLowerCase().includes(q) ||
      row.email.toLowerCase().includes(q) ||
      (row.designation ?? "").toLowerCase().includes(q)
    );
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const slice = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const users = slice.map((row) => ({
    ...profileRowToPublicUser(row),
    reportsFiled: reportCountByUser.get(row.id) ?? 0,
    votesCast: voteCountByUser.get(row.id) ?? 0,
  }));

  return NextResponse.json(
    { users, total, page: safePage, pageSize, totalPages },
    { status: 200, headers: noStoreHeaders() }
  );
}
