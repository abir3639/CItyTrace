import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  getSupabaseAnonKey,
  getSupabaseServiceRoleKey,
  getSupabaseUrl,
} from "./config";

/**
 * Creates a request-scoped SSR Supabase Auth client backed by HTTP cookies.
 * Uses only the public URL + anon/publishable key so user-scoped operations
 * respect Row Level Security (RLS). Never uses the service role key.
 */
export async function createSupabaseServerClient(): Promise<SupabaseClient | null> {
  const url = getSupabaseUrl();
  const anonKey = getSupabaseAnonKey();
  if (!url || !anonKey) return null;

  const cookieStore = await cookies();

  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called inside a Server Component render where cookies are read-only;
          // `src/proxy.ts` handles token refresh writes before render.
        }
      },
    },
  });
}

let cachedAdminClient: SupabaseClient | null = null;
let cachedAdminSignature = "";

/**
 * Creates a server-only privileged Supabase client using SUPABASE_SERVICE_ROLE_KEY.
 * Because service_role bypasses RLS, callers MUST enforce strict application-level
 * authentication, authorization, and state-machine validation before invoking queries.
 */
export function createSupabaseAdminClient(): SupabaseClient | null {
  const url = getSupabaseUrl();
  const serviceKey = getSupabaseServiceRoleKey();
  if (!url || !serviceKey) return null;

  const signature = `${url}:${serviceKey.slice(-12)}`;
  if (!cachedAdminClient || cachedAdminSignature !== signature) {
    cachedAdminClient = createClient(url, serviceKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
    cachedAdminSignature = signature;
  }

  return cachedAdminClient;
}
