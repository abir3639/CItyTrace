/**
 * Centralized Supabase & runtime configuration resolver.
 *
 * Supports both Next.js public env vars and the server env names automatically
 * provisioned by the official Vercel–Supabase integration. Never exposes
 * SUPABASE_SERVICE_ROLE_KEY to client code.
 */

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production" || process.env.VERCEL === "1";
}

export function getSupabaseUrl(): string | null {
  const url =
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    process.env.SUPABASE_URL?.trim();
  return url && url.length > 0 ? url : null;
}

export function getSupabaseAnonKey(): string | null {
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.SUPABASE_PUBLISHABLE_KEY?.trim() ||
    process.env.SUPABASE_ANON_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function getSupabaseServiceRoleKey(): string | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  return key && key.length > 0 ? key : null;
}

export function getSiteUrl(request?: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (request) {
    try {
      const forwardedHost = request.headers
        .get("x-forwarded-host")
        ?.split(",")[0]
        ?.trim();
      const forwardedProto = request.headers
        .get("x-forwarded-proto")
        ?.split(",")[0]
        ?.trim();
      if (forwardedHost) {
        return `${forwardedProto || "https"}://${forwardedHost}`;
      }
      const parsed = new URL(request.url);
      return `${parsed.protocol}//${parsed.host}`;
    } catch {
      // fallback below
    }
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return "http://localhost:3000";
}

export function noStoreHeaders(): Record<string, string> {
  return {
    "Cache-Control": "private, no-store, no-cache, must-revalidate, max-age=0",
  };
}
