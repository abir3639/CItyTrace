import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { getDepartmentForIssue } from "@/lib/departments";
import { DatabaseUnavailableError } from "@/lib/db";
import { listIssues } from "@/lib/issue-store";
import { deriveIssueSla } from "@/lib/sla";
import { noStoreHeaders } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  try {
    const url = new URL(request.url);
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const status = url.searchParams.get("status") ?? "all";
    const category = url.searchParams.get("category") ?? "all";
    const dept = url.searchParams.get("dept") ?? "all";
    const sector = url.searchParams.get("sector") ?? "all";
    const mod = url.searchParams.get("moderation") ?? "all";

    const all = await listIssues();
    const filtered = all
      .filter((issue) => {
        if (status !== "all" && issue.status !== status) return false;
        if (category !== "all" && issue.category !== category) return false;
        if (dept !== "all" && getDepartmentForIssue(issue).id !== dept) return false;
        if (sector !== "all" && issue.sectorId !== sector) return false;
        const issueMod = issue.moderation?.status ?? "active";
        if (mod !== "all" && issueMod !== mod) return false;
        if (q) {
          const hay = `${issue.code} ${issue.title} ${issue.location} ${issue.reportedBy?.name ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((issue) => ({
        ...issue,
        computedDepartmentId: getDepartmentForIssue(issue).id,
        sla: deriveIssueSla(issue),
      }));

    return NextResponse.json(
      { issues: filtered, total: filtered.length },
      { status: 200, headers: noStoreHeaders() }
    );
  } catch (err) {
    const status = err instanceof DatabaseUnavailableError ? 503 : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load civic issues." },
      { status, headers: noStoreHeaders() }
    );
  }
}
