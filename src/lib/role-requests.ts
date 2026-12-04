import crypto from "node:crypto";
import type { PublicUser, RoleRequest, RoleRequestStatus } from "@/types/citytrace";
import { getDepartment } from "./departments";
import { dispatchAccountabilityNotifications } from "./governance-store";
import { createSupabaseAdminClient } from "./supabase/server";

export const ROLE_DOCUMENTS_BUCKET = "role-documents";
export const MAX_ROLE_DOC_BYTES = 5 * 1024 * 1024; // 5 MB

type DocMime = "application/pdf" | "image/jpeg" | "image/png" | "image/webp";

const DOC_EXT: Record<DocMime, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

interface RoleRequestRow {
  id: string;
  user_id: string;
  requested_role: "verifier" | "official";
  requested_department: string | null;
  designation: string | null;
  justification: string;
  supporting_info: string | null;
  supporting_doc_path: string | null;
  status: RoleRequestStatus;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
  decision_notes: string | null;
}

export function mapRoleRequestRow(
  row: RoleRequestRow,
  peopleById?: Map<string, { name: string; email: string }>
): RoleRequest {
  const applicant = peopleById?.get(row.user_id);
  const reviewer = row.reviewed_by ? peopleById?.get(row.reviewed_by) : undefined;
  return {
    id: row.id,
    userId: row.user_id,
    ...(applicant ? { applicantName: applicant.name, applicantEmail: applicant.email } : {}),
    requestedRole: row.requested_role,
    ...(row.requested_department ? { requestedDepartment: row.requested_department } : {}),
    ...(row.designation ? { designation: row.designation } : {}),
    justification: row.justification,
    ...(row.supporting_info ? { supportingInfo: row.supporting_info } : {}),
    ...(row.supporting_doc_path ? { supportingDocPath: row.supporting_doc_path } : {}),
    status: row.status,
    createdAt: row.created_at,
    ...(row.reviewed_at ? { reviewedAt: row.reviewed_at } : {}),
    ...(row.reviewed_by ? { reviewedBy: row.reviewed_by } : {}),
    ...(reviewer ? { reviewerName: reviewer.name } : {}),
    ...(row.decision_notes ? { decisionNotes: row.decision_notes } : {}),
  };
}

function detectDocumentMime(bytes: Buffer): DocMime | null {
  if (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "%PDF") {
    return "application/pdf";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

export async function uploadPrivateRoleDocument(
  userId: string,
  bytes: Buffer
): Promise<{ path: string } | { error: string; status: number }> {
  if (bytes.length === 0) {
    return { error: "Uploaded file is empty.", status: 422 };
  }
  if (bytes.length > MAX_ROLE_DOC_BYTES) {
    return { error: "Supporting document must be under 5 MB.", status: 422 };
  }
  const detectedMime = detectDocumentMime(bytes);
  if (!detectedMime) {
    return {
      error: "Supporting document must be a valid PDF, JPEG, PNG, or WebP file.",
      status: 422,
    };
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return { error: "Document storage service is unavailable.", status: 503 };
  }

  const objectPath = `${userId}/${crypto.randomUUID()}.${DOC_EXT[detectedMime]}`;
  const { error } = await admin.storage
    .from(ROLE_DOCUMENTS_BUCKET)
    .upload(objectPath, bytes, {
      contentType: detectedMime,
      upsert: false,
    });

  if (error) {
    console.error("[role-documents] Upload failed:", error.message);
    return { error: "Could not upload supporting document.", status: 502 };
  }

  return { path: objectPath };
}

export async function createSignedRoleDocumentUrl(
  objectPath: string,
  expiresInSeconds = 60
): Promise<string | null> {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;

  const { data, error } = await admin.storage
    .from(ROLE_DOCUMENTS_BUCKET)
    .createSignedUrl(objectPath, expiresInSeconds);

  if (error || !data?.signedUrl) {
    return null;
  }
  return data.signedUrl;
}

export async function listUserRoleRequests(userId: string): Promise<RoleRequest[]> {
  const admin = createSupabaseAdminClient();
  if (!admin) return [];

  const { data, error } = await admin
    .from("role_requests")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error || !Array.isArray(data)) {
    return [];
  }
  return (data as RoleRequestRow[]).map((r) => mapRoleRequestRow(r));
}

export async function findRoleRequestById(requestId: string): Promise<RoleRequest | null> {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;

  const { data, error } = await admin
    .from("role_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (error || !data) return null;
  return mapRoleRequestRow(data as RoleRequestRow);
}

export async function submitRoleRequest(
  user: PublicUser,
  input: {
    requestedRole: string;
    requestedDepartment?: string;
    designation?: string;
    justification: string;
    supportingInfo?: string;
    supportingDocBytes?: Buffer;
  }
): Promise<
  { ok: true; request: RoleRequest } | { ok: false; error: string; status: number }
> {
  if (user.accountStatus === "suspended") {
    return { ok: false, error: "Suspended accounts cannot apply for roles.", status: 403 };
  }
  if (user.role === "admin") {
    return { ok: false, error: "Administrators cannot submit role requests.", status: 403 };
  }

  if (input.requestedRole !== "verifier" && input.requestedRole !== "official") {
    return {
      ok: false,
      error: 'Requested role must be "verifier" or "official".',
      status: 422,
    };
  }

  let department: string | null = null;
  if (input.requestedRole === "official") {
    const dept = getDepartment(input.requestedDepartment);
    if (!dept) {
      return {
        ok: false,
        error: "Select an authorized municipal department for Official access.",
        status: 422,
      };
    }
    department = dept.id;
  }

  const justification = input.justification.trim();
  if (justification.length < 15 || justification.length > 1500) {
    return {
      ok: false,
      error: "Provide an application justification between 15 and 1,500 characters.",
      status: 422,
    };
  }

  const designation = input.designation?.trim().slice(0, 80) || null;
  const supportingInfo = input.supportingInfo?.trim().slice(0, 600) || null;

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return { ok: false, error: "Database service unavailable.", status: 503 };
  }

  // Prevent duplicate active pending request cleanly before uploading document.
  const { data: pendingExisting, error: checkErr } = await admin
    .from("role_requests")
    .select("id")
    .eq("user_id", user.id)
    .eq("status", "pending")
    .maybeSingle();

  if (checkErr) {
    return { ok: false, error: "Could not verify application eligibility.", status: 503 };
  }
  if (pendingExisting) {
    return {
      ok: false,
      error: "You already have a pending role application awaiting administrator review.",
      status: 409,
    };
  }

  let docPath: string | null = null;
  if (input.supportingDocBytes) {
    const uploadRes = await uploadPrivateRoleDocument(user.id, input.supportingDocBytes);
    if ("error" in uploadRes) {
      return { ok: false, error: uploadRes.error, status: uploadRes.status };
    }
    docPath = uploadRes.path;
  }

  const { data: inserted, error: insertErr } = await admin
    .from("role_requests")
    .insert({
      user_id: user.id,
      requested_role: input.requestedRole,
      requested_department: department,
      designation,
      justification,
      supporting_info: supportingInfo,
      supporting_doc_path: docPath,
      status: "pending",
    })
    .select("*")
    .single();

  if (insertErr || !inserted) {
    if (docPath) {
      await admin.storage.from(ROLE_DOCUMENTS_BUCKET).remove([docPath]).catch(() => undefined);
    }
    const isDuplicate = insertErr?.code === "23505";
    return {
      ok: false,
      error: isDuplicate
        ? "You already have a pending role application awaiting review."
        : "Could not submit your role application. Please retry.",
      status: isDuplicate ? 409 : 500,
    };
  }

  try {
    await dispatchAccountabilityNotifications({
      dedupeKey: `role_request:${inserted.id}`,
      category: "status_update",
      title: `New ${input.requestedRole} role application`,
      message: `${user.name} (${user.email}) applied for ${input.requestedRole} access.`,
      href: "/admin",
      targetRoles: ["admin"],
      excludeUserId: user.id,
      at: new Date().toISOString().slice(0, 10),
    });
  } catch {
    // Non-blocking notification failure.
  }

  return { ok: true, request: mapRoleRequestRow(inserted as RoleRequestRow) };
}

export async function withdrawRoleRequest(
  requestId: string,
  userId: string
): Promise<
  { ok: true; request: RoleRequest } | { ok: false; error: string; status: number }
> {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return { ok: false, error: "Database service unavailable.", status: 503 };
  }

  const { data: existing, error: readErr } = await admin
    .from("role_requests")
    .select("*")
    .eq("id", requestId)
    .maybeSingle();

  if (readErr) {
    return { ok: false, error: "Could not load application.", status: 503 };
  }
  if (!existing) {
    return { ok: false, error: "Role application not found.", status: 404 };
  }
  if (existing.user_id !== userId) {
    return { ok: false, error: "You can only withdraw your own application.", status: 403 };
  }
  if (existing.status !== "pending") {
    return { ok: false, error: "Only pending applications can be withdrawn.", status: 422 };
  }

  const { data: updated, error: updErr } = await admin
    .from("role_requests")
    .update({ status: "withdrawn" })
    .eq("id", requestId)
    .eq("user_id", userId)
    .eq("status", "pending")
    .select("*")
    .single();

  if (updErr || !updated) {
    return { ok: false, error: "Could not withdraw application.", status: 500 };
  }

  return { ok: true, request: mapRoleRequestRow(updated as RoleRequestRow) };
}
