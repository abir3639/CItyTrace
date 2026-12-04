import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { getDepartment } from "@/lib/departments";
import { dispatchAccountabilityNotifications } from "@/lib/governance-store";
import { mapRoleRequestRow } from "@/lib/role-requests";
import { assertSameOrigin, sanitizeErrorMessage } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function POST(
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
    decision?: unknown;
    assignedDepartment?: unknown;
    decisionNotes?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const decision =
    body.decision === "approved" || body.decision === "rejected"
      ? body.decision
      : null;
  if (!decision) {
    return NextResponse.json(
      { error: 'Decision must be "approved" or "rejected".' },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const decisionNotes =
    typeof body.decisionNotes === "string" ? body.decisionNotes.trim() : "";
  if (decisionNotes.length < 5) {
    return NextResponse.json(
      { error: "Decision notes (at least 5 characters) are required." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const assignedDepartment =
    typeof body.assignedDepartment === "string" && body.assignedDepartment.trim()
      ? body.assignedDepartment.trim()
      : null;
  if (assignedDepartment && !getDepartment(assignedDepartment)) {
    return NextResponse.json(
      { error: `Unknown department "${assignedDepartment}".` },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Database unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const { id } = await context.params;
  const { data: rpcResult, error: rpcError } = await admin.rpc(
    "review_role_request",
    {
      p_request_id: id,
      p_admin_id: guard.session.user.id,
      p_decision: decision,
      p_assigned_department: assignedDepartment,
      p_decision_notes: decisionNotes,
    }
  );

  if (rpcError) {
    const status =
      rpcError.code === "42501"
        ? 403
        : rpcError.code === "P0002"
          ? 404
          : rpcError.code === "P0001"
            ? 409
            : 422;
    return NextResponse.json(
      { error: sanitizeErrorMessage(rpcError, "Could not process role request.") },
      { status, headers: noStoreHeaders() }
    );
  }

  const { data: updatedRow } = await admin
    .from("role_requests")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  const applicantId =
    (rpcResult as { user_id?: string } | null)?.user_id ?? updatedRow?.user_id;
  if (applicantId) {
    await dispatchAccountabilityNotifications({
      dedupeKey: `role_review:${id}:${decision}`,
      category: "status_update",
      title:
        decision === "approved"
          ? "Role elevation application approved"
          : "Role elevation application rejected",
      message:
        decision === "approved"
          ? `An administrator approved your ${updatedRow?.requested_role ?? "elevated"} access request. Note: ${decisionNotes}`
          : `Your role request was rejected (Citizen permissions remain active). Note: ${decisionNotes}`,
      href: "/profile",
      explicitUserIds: [applicantId as string],
      at: new Date().toISOString().slice(0, 10),
    }).catch(() => undefined);
  }

  return NextResponse.json(
    {
      request: updatedRow
        ? mapRoleRequestRow(updatedRow as Parameters<typeof mapRoleRequestRow>[0])
        : null,
      result: rpcResult,
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
