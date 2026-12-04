import { NextResponse } from "next/server";
import { SECTORS } from "@/data";
import {
  computeInitials,
  getCurrentAuthSession,
  profileRowToPublicUser,
  type ProfileRow,
} from "@/lib/auth-store";
import { assertSameOrigin, sanitizeErrorMessage } from "@/lib/security";
import { noStoreHeaders } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const FORBIDDEN_PROFILE_KEYS = [
  "role",
  "department",
  "departmentId",
  "accountStatus",
  "account_status",
  "email",
  "id",
] as const;

export async function GET() {
  const session = await getCurrentAuthSession();
  if (!session) {
    return NextResponse.json(
      { error: "Authentication required." },
      { status: 401, headers: noStoreHeaders() }
    );
  }
  return NextResponse.json(
    { user: session.user },
    { status: 200, headers: noStoreHeaders() }
  );
}

export async function PATCH(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      { error: csrf.reason },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  const session = await getCurrentAuthSession();
  if (!session) {
    return NextResponse.json(
      { error: "Please sign in to update your profile." },
      { status: 401, headers: noStoreHeaders() }
    );
  }
  if (session.user.accountStatus === "suspended") {
    return NextResponse.json(
      { error: "Suspended accounts cannot update profile information." },
      { status: 403, headers: noStoreHeaders() }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  for (const key of FORBIDDEN_PROFILE_KEYS) {
    if (key in body && body[key] !== undefined) {
      return NextResponse.json(
        {
          error: `Forbidden: "${key}" cannot be modified by the account holder.`,
        },
        { status: 403, headers: noStoreHeaders() }
      );
    }
  }

  const updates: Record<string, string | null> = {};

  if (typeof body.fullName === "string" || typeof body.name === "string") {
    const rawName = String(body.fullName ?? body.name)
      .trim()
      .replace(/\s+/g, " ");
    if (rawName.length < 2 || rawName.length > 60) {
      return NextResponse.json(
        { error: "Full name must be between 2 and 60 characters." },
        { status: 422, headers: noStoreHeaders() }
      );
    }
    updates.full_name = rawName;
    updates.initials = computeInitials(rawName);
  }

  if (typeof body.sectorId === "string") {
    if (!SECTORS.some((s) => s.id === body.sectorId)) {
      return NextResponse.json(
        { error: "Choose a valid Dhaka sector." },
        { status: 422, headers: noStoreHeaders() }
      );
    }
    updates.sector_id = body.sectorId;
  }

  if (typeof body.ward === "string") {
    const cleanWard = body.ward.trim().slice(0, 60);
    updates.ward = cleanWard.length > 0 ? cleanWard : null;
  }

  if (typeof body.designation === "string") {
    const cleanDesignation = body.designation.trim().slice(0, 80);
    updates.designation = cleanDesignation.length > 0 ? cleanDesignation : null;
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json(
      { error: "No valid profile fields supplied to update." },
      { status: 422, headers: noStoreHeaders() }
    );
  }

  // Executes using user-scoped SSR client so Postgres RLS + triggers enforce least privilege.
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Database connection unavailable." },
      { status: 503, headers: noStoreHeaders() }
    );
  }

  const { data: updated, error } = await supabase
    .from("profiles")
    .update(updates)
    .eq("id", session.user.id)
    .eq("account_status", "active")
    .select("*")
    .single();

  if (error || !updated) {
    return NextResponse.json(
      {
        error: sanitizeErrorMessage(error, "Could not update profile."),
      },
      { status: 400, headers: noStoreHeaders() }
    );
  }

  return NextResponse.json(
    {
      user: profileRowToPublicUser(updated as ProfileRow, {
        emailVerified: session.user.emailVerified,
        mfaEnabled: session.user.mfaEnabled,
      }),
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
