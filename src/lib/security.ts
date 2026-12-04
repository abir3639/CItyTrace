import { getSiteUrl } from "./supabase/config";

interface RateBucket {
  timestamps: number[];
}

const RATE_STORE = new Map<string, RateBucket>();

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remaining: number;
}

/**
 * In-memory sliding-window rate limiter per serverless instance.
 * Complements Supabase Auth built-in auth rate limiting to mitigate brute-force
 * and credential-stuffing spikes.
 */
export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = RATE_STORE.get(key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    RATE_STORE.set(key, bucket);
    return { allowed: false, retryAfterSeconds, remaining: 0 };
  }

  bucket.timestamps.push(now);
  RATE_STORE.set(key, bucket);

  // Opportunistic cleanup so map never grows unbounded.
  if (RATE_STORE.size > 2000) {
    for (const [k, v] of RATE_STORE.entries()) {
      if (v.timestamps.every((t) => t <= cutoff)) {
        RATE_STORE.delete(k);
      }
    }
  }

  return {
    allowed: true,
    retryAfterSeconds: 0,
    remaining: Math.max(0, maxRequests - bucket.timestamps.length),
  };
}

export function getClientIp(request: Request): string {
  const forwarded = request.headers
    .get("x-forwarded-for")
    ?.split(",")[0]
    ?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  return forwarded || realIp || "unknown";
}

/**
 * Verifies same-origin for cookie-authenticated state-changing requests (CSRF defence).
 * Allows same-host requests and non-browser API test clients without an Origin header,
 * while rejecting mismatched cross-origin browser requests.
 */
export function assertSameOrigin(request: Request): { ok: true } | { ok: false; reason: string } {
  const origin = request.headers.get("origin");
  if (!origin) {
    return { ok: true };
  }

  let originHost: string;
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    return { ok: false, reason: "Invalid request Origin header." };
  }

  const allowedHosts = new Set<string>();
  const reqHost = request.headers.get("host")?.split(",")[0]?.trim().toLowerCase();
  const fwdHost = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim()
    .toLowerCase();
  if (reqHost) allowedHosts.add(reqHost);
  if (fwdHost) allowedHosts.add(fwdHost);

  try {
    allowedHosts.add(new URL(getSiteUrl(request)).host.toLowerCase());
  } catch {
    // ignore
  }
  if (process.env.VERCEL_URL) {
    allowedHosts.add(process.env.VERCEL_URL.toLowerCase());
  }

  if (!allowedHosts.has(originHost)) {
    return { ok: false, reason: "Cross-origin state-changing request rejected." };
  }

  return { ok: true };
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8 || password.length > 100) {
    return "Password must be between 8 and 100 characters.";
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return "Password must include at least one letter and one number.";
  }
  return null;
}

export function sanitizeErrorMessage(error: unknown, fallback: string): string {
  if (!error) return fallback;
  const raw = error instanceof Error ? error.message : String(error);
  // Strip any accidental key/JWT/URL details before displaying to UI or logs.
  const cleaned = raw
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
    .slice(0, 240);
  return cleaned || fallback;
}
