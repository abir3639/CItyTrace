import { NextResponse } from "next/server";
import { requireAdminApiContext } from "@/lib/admin-auth";
import { readStateWithMeta } from "@/lib/db";
import {
  getSupabaseAnonKey,
  getSupabaseServiceRoleKey,
  getSupabaseUrl,
  noStoreHeaders,
} from "@/lib/supabase/config";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface HealthProbe {
  name: string;
  ok: boolean;
  latencyMs?: number;
  detail: string;
}

export async function GET() {
  const guard = await requireAdminApiContext();
  if (!guard.ok) return guard.response;

  const checkedAt = new Date().toISOString();
  const probes: HealthProbe[] = [];
  const admin = createSupabaseAdminClient();

  const hasUrl = Boolean(getSupabaseUrl());
  const hasAnonKey = Boolean(getSupabaseAnonKey());
  const hasServiceKey = Boolean(getSupabaseServiceRoleKey());

  // 1. Database & schema connectivity
  if (!admin) {
    probes.push({
      name: "Supabase Database",
      ok: false,
      detail: "Server database client is not configured.",
    });
  } else {
    const t0 = Date.now();
    const { count, error } = await admin
      .from("profiles")
      .select("id", { count: "exact", head: true });
    probes.push({
      name: "Supabase Database (public.profiles)",
      ok: !error,
      latencyMs: Date.now() - t0,
      detail: error
        ? `Query error (${error.code ?? "ERR"})`
        : `Connected · ${count ?? 0} profile rows`,
    });
  }

  // 2. Auth service check (via Admin API + public anon key status)
  if (!admin) {
    probes.push({
      name: "Supabase Auth Service",
      ok: false,
      detail: "Admin Auth client unavailable.",
    });
  } else {
    const t0 = Date.now();
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
    probes.push({
      name: "Supabase Auth Service",
      ok: !error && hasAnonKey && hasUrl,
      latencyMs: Date.now() - t0,
      detail: error
        ? `Auth API error: ${error.message}`
        : !hasAnonKey
          ? "Auth user endpoint reachable, but public anon/publishable key is missing for SSR sessions."
          : `Operational · ${(data?.users?.length ?? 0) > 0 ? "verified user pool active" : "0 auth users"}`,
    });
  }

  // 3. app_state persistence probes
  for (const key of ["issues", "governance"] as const) {
    const t0 = Date.now();
    try {
      const state = await readStateWithMeta<Record<string, unknown>>(key, {});
      probes.push({
        name: `app_state ("${key}")`,
        ok: true,
        latencyMs: Date.now() - t0,
        detail: `version=${state.version}${state.updatedAt ? ` · updated ${state.updatedAt.slice(0, 19)}Z` : ""}`,
      });
    } catch (err) {
      probes.push({
        name: `app_state ("${key}")`,
        ok: false,
        latencyMs: Date.now() - t0,
        detail: err instanceof Error ? err.message : "Failed to read app_state",
      });
    }
  }

  // 4. Storage buckets check
  if (!admin) {
    probes.push({
      name: "Supabase Storage Buckets",
      ok: false,
      detail: "Storage client unavailable.",
    });
  } else {
    const t0 = Date.now();
    const { data: buckets, error } = await admin.storage.listBuckets();
    const bucketNames = new Set((buckets ?? []).map((b) => b.id));
    const hasPhotos = bucketNames.has("issue-photos");
    const hasRoleDocs = bucketNames.has("role-documents");
    probes.push({
      name: "Supabase Storage Buckets",
      ok: !error && hasPhotos && hasRoleDocs,
      latencyMs: Date.now() - t0,
      detail: error
        ? `Storage error: ${error.message}`
        : `issue-photos=${hasPhotos ? "ok" : "missing"} · role-documents=${hasRoleDocs ? "ok" : "missing"}`,
    });
  }

  // 5. Governance relational tables check
  if (admin) {
    const t0 = Date.now();
    const [reqErr, logErr] = await Promise.all([
      admin.from("role_requests").select("id", { head: true, count: "exact" }),
      admin.from("admin_audit_logs").select("id", { head: true, count: "exact" }),
    ]);
    const ok = !reqErr.error && !logErr.error;
    probes.push({
      name: "RBAC & Audit Tables",
      ok,
      latencyMs: Date.now() - t0,
      detail: ok
        ? `role_requests (${reqErr.count ?? 0}) · admin_audit_logs (${logErr.count ?? 0})`
        : "One or more migration tables are missing or unreachable.",
    });
  }

  const allOk = probes.every((p) => p.ok) && hasUrl && hasAnonKey && hasServiceKey;

  return NextResponse.json(
    {
      status: allOk ? "healthy" : "degraded",
      checkedAt,
      configuration: {
        supabaseUrlConfigured: hasUrl,
        supabasePublicKeyConfigured: hasAnonKey,
        supabaseServiceKeyConfigured: hasServiceKey,
      },
      probes,
    },
    { status: 200, headers: noStoreHeaders() }
  );
}
