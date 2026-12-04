import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/config";

/**
 * Next.js 16 Proxy (`src/proxy.ts`).
 *
 * Refreshes Supabase Auth session cookies on incoming page/API requests and
 * blocks unauthenticated visitors from reaching `/admin` before SSR render.
 * Authoritative RBAC, account suspension checks, and MFA verification still
 * execute server-side in every page/API handler.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const url = getSupabaseUrl();
  const anonKey = getSupabaseAnonKey();
  const { pathname, search } = request.nextUrl;

  let authenticatedUserId: string | null = null;

  if (url && anonKey) {
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    });

    try {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      authenticatedUserId = user?.id ?? null;
    } catch {
      authenticatedUserId = null;
    }
  }

  // Gate `/admin` pages (except `/admin/login`) so unauthenticated guests are redirected cleanly.
  if (pathname.startsWith("/admin") && pathname !== "/admin/login") {
    if (!authenticatedUserId) {
      const loginUrl = new URL("/admin/login", request.url);
      loginUrl.searchParams.set("next", `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|woff2?|css|js|map)$).*)",
  ],
};
