import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { profileRowToPublicUser, type ProfileRow } from "@/lib/auth-store";
import { getDepartment } from "@/lib/departments";
import { dispatchAccountabilityNotifications } from "@/lib/governance-store";
import { listUserRoleRequests } from "@/lib/role-requests";
import { assertSameOrigin, sanitizeErrorMessage } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Database unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const { id } = await context.params;
  const { data: profile, error } = await admin
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error || !profile) {
    return NextResponse.json(
      { error: "User profile not found." },
      { status: 404, headers: noStoreHeaders() }
    );
  }

  const requests = await listUserRoleRequests(id);
  return NextResponse.json(
    { user: profileRowToPublicUser(profile as ProfileRow), roleRequests: requests },
    { status: 200, headers: noStoreHeaders() }
  );
}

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
    role?: unknown;
    departmentId?: unknown;
    accountStatus?: unknown;
    reason?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  const { id } = await context.params;
  const role = typeof body.role === "string" ? body.role.trim() : null;
  const rawDept = typeof body.departmentId === "string" ? body.departmentId.trim() : null;
  const accountStatus =
    typeof body.accountStatus === "string" ? body.accountStatus.trim() : null;
  const reason = typeof body.reason === "string" ? body.reason.trim() : "";

  if (reason.length < 5) {
    return NextResponse.json(
      { error: "Administrative reason must be at least 5 characters." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  if (role && role !== "citizen" && role !== "verifier" && role !== "official") {
    return NextResponse.json(
      {
        error:
          "Dashboard role assignments may set citizen, verifier, or official only. Administrator provisioning uses the operator bootstrap script.",
      },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  if (rawDept && !getDepartment(rawDept)) {
    return NextResponse.json(
      { error: `Unknown department "${rawDept}".` },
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

  const { error: rpcError } = await admin.rpc("admin_update_user_profile", {
    p_target_user_id: id,
    p_admin_id: guard.session.user.id,
    p_role: role,
    p_department: rawDept,
    p_account_status: accountStatus,
    p_reason: reason,
  });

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
      { error: sanitizeErrorMessage(rpcError, "Could not update user permissions.") },
      { status, headers: noStoreHeaders() }
    );
  }

  const { data: refreshed } = await admin
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (refreshed && accountStatus !== "suspended") {
    await dispatchAccountabilityNotifications({
      dedupeKey: `admin-user:${id}:${Date.now()}`,
      category: "status_update",
      title: "Your CityTrace account permissions were updated",
      message: `Role: ${refreshed.role}${refreshed.department ? ` (${refreshed.department})` : ""} · Status: ${refreshed.account_status}. Note: ${reason}`,
      href: "/profile",
      explicitUserIds: [id],
      at: new Date().toISOString().slice(0, 10),
    }).catch(() => undefined);
  }

  return NextResponse.json(
    {
      user: refreshed ? profileRowToPublicUser(refreshed as ProfileRow) : null,
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
