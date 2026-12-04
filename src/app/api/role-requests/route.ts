import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-store";
import { canUserPerform } from "@/lib/permissions";
import {
  listUserRoleRequests,
  submitRoleRequest,
} from "@/lib/role-requests";
import { assertSameOrigin } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: noStoreHeaders() }
    );
  }
  const requests = await listUserRoleRequests(user.id);
  return NextResponse.json({ requests }, { status: 200, headers: noStoreHeaders() });
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to apply for an elevated role." },
      { status: 401, headers: noStoreHeaders() }
    );
  }

  const perm = canUserPerform(user, "request_role_elevation");
  if (!perm.allowed) {
    return NextResponse.json(
      { error: perm.reason ?? "Forbidden." },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  let requestedRole = "";
  let requestedDepartment: string | undefined;
  let designation: string | undefined;
  let justification = "";
  let supportingInfo: string | undefined;
  let supportingDocBytes: Buffer | undefined;

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    requestedRole = String(form.get("requestedRole") ?? "");
    const rawDept = form.get("requestedDepartment");
    requestedDepartment = typeof rawDept === "string" && rawDept ? rawDept : undefined;
    const rawDesig = form.get("designation");
    designation = typeof rawDesig === "string" && rawDesig ? rawDesig : undefined;
    justification = String(form.get("justification") ?? "");
    const rawSupp = form.get("supportingInfo");
    supportingInfo = typeof rawSupp === "string" && rawSupp ? rawSupp : undefined;

    const file = form.get("document");
    if (file instanceof File && file.size > 0) {
      supportingDocBytes = Buffer.from(await file.arrayBuffer());
    }
  } else {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(
        { error: "Invalid request body." },
        { status: 400, headers: noStoreHeaders() }
      );
    }
    requestedRole = typeof body.requestedRole === "string" ? body.requestedRole : "";
    requestedDepartment =
      typeof body.requestedDepartment === "string" ? body.requestedDepartment : undefined;
    designation = typeof body.designation === "string" ? body.designation : undefined;
    justification = typeof body.justification === "string" ? body.justification : "";
    supportingInfo =
      typeof body.supportingInfo === "string" ? body.supportingInfo : undefined;
  }

  const result = await submitRoleRequest(user, {
    requestedRole,
    requestedDepartment,
    designation,
    justification,
    supportingInfo,
    supportingDocBytes,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { request: result.request },
    { status: 201, headers: noStoreHeaders() }
  );
}
