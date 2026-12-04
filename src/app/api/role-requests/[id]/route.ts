import { NextResponse } from "next/server";
import { getCurrentAuthSession } from "@/lib/auth-store";
import {
  createSignedRoleDocumentUrl,
  findRoleRequestById,
  withdrawRoleRequest,
} from "@/lib/role-requests";
import { assertSameOrigin } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getCurrentAuthSession();
  if (!session || session.user.accountStatus === "suspended") {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: session?.user.accountStatus === "suspended" ? 403 : 401, headers: noStoreHeaders() }
    );
  }

  const { id } = await context.params;
  const reqRecord = await findRoleRequestById(id);
  if (!reqRecord) {
    return NextResponse.json(
      { error: "Role request not found." },
      { status: 404, headers: noStoreHeaders() }
    );
  }

  const isOwner = reqRecord.userId === session.user.id;
  const isMfaAdmin = session.user.role === "admin" && session.aal === "aal2";
  if (!isOwner && !isMfaAdmin) {
    return NextResponse.json(
      { error: "Forbidden." },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  if (!reqRecord.supportingDocPath) {
    return NextResponse.json(
      { error: "No supporting document attached." },
      { status: 404, headers: noStoreHeaders() }
    );
  }

  const signedUrl = await createSignedRoleDocumentUrl(reqRecord.supportingDocPath, 60);
  if (!signedUrl) {
    return NextResponse.json(
      { error: "Could not create signed download link." },
      { status: 500, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json({ url: signedUrl }, { status: 200, headers: noStoreHeaders() });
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

  const session = await getCurrentAuthSession();
  if (!session || session.user.accountStatus === "suspended") {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: session?.user.accountStatus === "suspended" ? 403 : 401, headers: noStoreHeaders() }
    );
  }

  let body: { action?: unknown };
  try {
    body = (await request.json()) as { action?: unknown };
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  if (body.action !== "withdraw") {
    return NextResponse.json(
      { error: "Applicants may only withdraw a pending request." },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const { id } = await context.params;
  const result = await withdrawRoleRequest(id, session.user.id);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    { request: result.request },
    { status: 200, headers: noStoreHeaders() }
  );
}
