import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { DatabaseUnavailableError } from "@/lib/db";
import { findIssue, moderateIssueByAdmin } from "@/lib/issue-store";
import { assertSameOrigin } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";
import type { IssueModerationStatus } from "@/types/citytrace";

export const dynamic = "force-dynamic";

const VALID_MOD_STATUSES: readonly IssueModerationStatus[] = [
  "active",
  "flagged",
  "spam",
  "duplicate",
  "archived",
];

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  let body: {
    moderationStatus?: unknown;
    departmentId?: unknown;
    duplicateOfIssueId?: unknown;
    reason?: unknown;
    expectedVersion?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const modStatus =
    typeof body.moderationStatus === "string" &&
    VALID_MOD_STATUSES.includes(body.moderationStatus as IssueModerationStatus)
      ? (body.moderationStatus as IssueModerationStatus)
      : undefined;

  if (body.moderationStatus !== undefined && !modStatus) {
    return NextResponse.json(
      { error: "Invalid moderation status." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const departmentId =
    typeof body.departmentId === "string" && body.departmentId.trim()
      ? body.departmentId.trim()
      : undefined;
  const duplicateOfIssueId =
    typeof body.duplicateOfIssueId === "string" && body.duplicateOfIssueId.trim()
      ? body.duplicateOfIssueId.trim()
      : undefined;
  const reason = typeof body.reason === "string" ? body.reason : "";
  const expectedVersion =
    typeof body.expectedVersion === "number" ? body.expectedVersion : undefined;

  try {
    const { id } = await context.params;
    const before = await findIssue(id);

    const result = await moderateIssueByAdmin(id, guard.session.user, {
      moderationStatus: modStatus,
      departmentId,
      duplicateOfIssueId,
      reason,
      expectedVersion,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status, headers: noStoreHeaders() }
      );
    }

    const admin = createSupabaseAdminClient();
    if (admin) {
      await admin.from("admin_audit_logs").insert({
        admin_id: guard.session.user.id,
        action: "issue_moderated",
        target_type: "issue",
        target_id: result.issue.id,
        previous_values: {
          moderation: before?.moderation?.status ?? "active",
          department: before?.departmentId ?? null,
        },
        new_values: {
          moderation: result.issue.moderation?.status ?? "active",
          department: result.issue.departmentId ?? null,
        },
        reason: reason.trim(),
      });
    }

    return NextResponse.json(
      { issue: result.issue },
      { status: 200, headers: noStoreHeaders() }
    );
  } catch (err) {
    const status = err instanceof DatabaseUnavailableError ? 503 : 500;
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Issue moderation failed." },
      { status, headers: noStoreHeaders() }
    );
  }
}
