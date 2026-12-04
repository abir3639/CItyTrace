import type { User as SupabaseAuthUser } from "@supabase/supabase-js";
import { SECTORS } from "@/data";
import type {
  AccountStatus,
  PublicUser,
  UserRef,
  UserRole,
} from "@/types/citytrace";
import { getDepartment } from "./departments";
import { isProductionRuntime } from "./supabase/config";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "./supabase/server";

/**
 * Persistent Supabase Auth + `public.profiles` identity & authorization resolver.
 *
 * - Verifies identity server-side via `supabase.auth.getUser()`.
 * - Reads live `role`, `department`, and `account_status` from `public.profiles`
 *   on every request so role revocations or suspensions take effect immediately.
 * - Never falls back to temporary files, stateless cookies, or hardcoded credentials
 *   in production.
 *
 * Server-only — never import this from a client component.
 */

const AVATAR_PALETTE = [
  "#007AFF",
  "#34C759",
  "#AF52DE",
  "#FF9500",
  "#5856D6",
  "#0D9488",
  "#E11D48",
] as const;

export interface ProfileRow {
  id: string;
  full_name: string;
  email: string;
  avatar_url: string | null;
  role: UserRole;
  department: string | null;
  designation: string | null;
  ward: string | null;
  sector_id: string | null;
  initials: string | null;
  avatar_color: string | null;
  account_status: AccountStatus;
  created_at: string;
  updated_at: string;
}

export interface VerifiedAuthSession {
  user: PublicUser;
  authUser: SupabaseAuthUser;
  aal: "aal1" | "aal2" | null;
  mfaEnrolled: boolean;
  totpFactorId: string | null;
}

export function computeInitials(name: string): string {
  const cleaned = name
    .replace(/\b(engr|dr|mr|mrs|ms)\.?\s+/gi, "")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "CT";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[words.length - 1][0]}`.toUpperCase();
}

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) % 100_000;
  }
  return AVATAR_PALETTE[hash % AVATAR_PALETTE.length];
}

export function toUserRef(user: PublicUser): UserRef {
  return {
    id: user.id,
    name: user.name,
    role: user.role,
    initials: user.initials,
    avatarColor: user.avatarColor,
    sectorId: user.sectorId,
    ...(user.departmentId ? { departmentId: user.departmentId } : {}),
  };
}

/**
 * Historical read-only identities used ONLY to enrich the curated 22 seeded Dhaka
 * demonstration records when stored records predate Supabase Auth UUIDs.
 * Cannot authenticate, cannot sign in, and are never accepted as session users.
 */
export const SEEDED_PUBLIC_USERS: readonly PublicUser[] = [
  {
    id: "USR-001",
    name: "Farhana Rahman",
    email: "farhana@citytrace.example",
    role: "citizen",
    sectorId: "S04",
    initials: "FR",
    avatarColor: "#007AFF",
    accountStatus: "active",
    joinedAt: "2023-02-10",
  },
  {
    id: "USR-002",
    name: "Tanvir Ahmed",
    email: "tanvir@citytrace.example",
    role: "citizen",
    sectorId: "S02",
    initials: "TA",
    avatarColor: "#34C759",
    accountStatus: "active",
    joinedAt: "2023-04-18",
  },
  {
    id: "USR-003",
    name: "Nusrat Jahan",
    email: "nusrat@citytrace.example",
    role: "verifier",
    sectorId: "S06",
    initials: "NJ",
    avatarColor: "#AF52DE",
    accountStatus: "active",
    joinedAt: "2023-01-22",
  },
  {
    id: "USR-004",
    name: "Engr. Mahmudul Hasan",
    email: "mahmudul@citytrace.example",
    role: "official",
    sectorId: "S07",
    departmentId: "DEPT-ROADS",
    initials: "MH",
    avatarColor: "#FF9500",
    accountStatus: "active",
    joinedAt: "2022-11-05",
  },
  {
    id: "USR-005",
    name: "Engr. Rafiqul Islam",
    email: "rafiqul@citytrace.example",
    role: "official",
    sectorId: "S02",
    departmentId: "DEPT-DRAINAGE",
    initials: "RI",
    avatarColor: "#E67E22",
    accountStatus: "active",
    joinedAt: "2023-01-12",
  },
];

/**
 * Legacy demo switcher is disabled unconditionally in production and requires
 * explicit development opt-in (`CITYTRACE_ALLOW_DEV_DEMO_AUTH=1` in non-prod).
 */
export function isDemoModeEnabled(): boolean {
  if (isProductionRuntime()) return false;
  return process.env.CITYTRACE_ALLOW_DEV_DEMO_AUTH === "1";
}

export const DEMO_SWITCH_ACCOUNTS: readonly PublicUser[] = [];

function normalizeRole(raw: unknown): UserRole {
  if (raw === "verifier" || raw === "official" || raw === "admin") {
    return raw;
  }
  return "citizen";
}

function normalizeStatus(raw: unknown): AccountStatus {
  return raw === "suspended" ? "suspended" : "active";
}

export function profileRowToPublicUser(
  row: ProfileRow,
  extras?: { emailVerified?: boolean; mfaEnabled?: boolean }
): PublicUser {
  const sectorId =
    row.sector_id && SECTORS.some((s) => s.id === row.sector_id)
      ? row.sector_id
      : SECTORS[0].id;
  const role = normalizeRole(row.role);
  const departmentId =
    role === "official" && row.department
      ? (getDepartment(row.department)?.id ?? row.department)
      : undefined;

  return {
    id: row.id,
    name: row.full_name,
    email: row.email,
    role,
    sectorId,
    ...(departmentId ? { departmentId } : {}),
    ...(row.designation ? { designation: row.designation } : {}),
    ...(row.ward ? { ward: row.ward } : {}),
    ...(row.avatar_url ? { avatarUrl: row.avatar_url } : {}),
    initials: row.initials || computeInitials(row.full_name),
    avatarColor: row.avatar_color || pickAvatarColor(row.email),
    accountStatus: normalizeStatus(row.account_status),
    ...(extras?.emailVerified !== undefined
      ? { emailVerified: extras.emailVerified }
      : {}),
    ...(extras?.mfaEnabled !== undefined
      ? { mfaEnabled: extras.mfaEnabled }
      : {}),
    joinedAt: row.created_at.slice(0, 10),
  };
}

/**
 * Lazily ensures a `public.profiles` record exists for a verified Supabase Auth user,
 * always initializing new rows strictly with `role = 'citizen'` and `account_status = 'active'`.
 */
export async function ensureProfileForAuthUser(
  authUser: SupabaseAuthUser
): Promise<ProfileRow | null> {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;

  const { data: existing, error: readErr } = await admin
    .from("profiles")
    .select("*")
    .eq("id", authUser.id)
    .maybeSingle();

  if (readErr) {
    console.error("[auth] Failed to query public.profiles:", readErr.message);
    return null;
  }

  if (existing) {
    return existing as ProfileRow;
  }

  const meta = (authUser.user_metadata ?? {}) as Record<string, unknown>;
  const rawName =
    typeof meta.full_name === "string" && meta.full_name.trim().length >= 2
      ? meta.full_name.trim()
      : (authUser.email?.split("@")[0] ?? "CityTrace User");
  const rawSector =
    typeof meta.sector_id === "string" && SECTORS.some((s) => s.id === meta.sector_id)
      ? meta.sector_id
      : SECTORS[0].id;
  const rawWard =
    typeof meta.ward === "string" && meta.ward.trim().length > 0
      ? meta.ward.trim().slice(0, 60)
      : null;

  const insertPayload = {
    id: authUser.id,
    full_name: rawName.slice(0, 80),
    email: (authUser.email ?? "").toLowerCase(),
    role: "citizen",
    department: null,
    ward: rawWard,
    sector_id: rawSector,
    initials: computeInitials(rawName),
    avatar_color: pickAvatarColor(authUser.email ?? authUser.id),
    account_status: "active",
  };

  const { data: created, error: insertErr } = await admin
    .from("profiles")
    .upsert(insertPayload, { onConflict: "id" })
    .select("*")
    .single();

  if (insertErr) {
    console.error("[auth] Failed to initialize citizen profile:", insertErr.message);
    return null;
  }

  return created as ProfileRow;
}

/**
 * Resolves the verified server-side Supabase Auth user, live `public.profiles` row,
 * and MFA authenticator assurance level. Returns `null` when unauthenticated.
 */
export async function getCurrentAuthSession(): Promise<VerifiedAuthSession | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;

  const {
    data: { user: authUser },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !authUser) {
    return null;
  }

  // Prefer reading via user-scoped RLS client first; lazily initialize via service_role if absent.
  let profile: ProfileRow | null = null;
  const { data: ownProfile, error: ownErr } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", authUser.id)
    .maybeSingle();

  if (!ownErr && ownProfile) {
    profile = ownProfile as ProfileRow;
  } else {
    profile = await ensureProfileForAuthUser(authUser);
  }

  if (!profile) {
    return null;
  }

  let aal: "aal1" | "aal2" | null = null;
  let totpFactorId: string | null = null;
  let mfaEnrolled = false;

  try {
    const { data: aalData } =
      await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const level = aalData?.currentLevel;
    aal = level === "aal2" ? "aal2" : level === "aal1" ? "aal1" : null;
    const { data: factorData } = await supabase.auth.mfa.listFactors();
    const verifiedTotp = (factorData?.totp ?? []).find(
      (f) => f.status === "verified"
    );
    if (verifiedTotp) {
      mfaEnrolled = true;
      totpFactorId = verifiedTotp.id;
    }
  } catch {
    // MFA metadata unavailable when client session has no verified factors.
  }

  const publicUser = profileRowToPublicUser(profile, {
    emailVerified: Boolean(authUser.email_confirmed_at),
    mfaEnabled: mfaEnrolled,
  });

  return {
    user: publicUser,
    authUser,
    aal,
    mfaEnrolled,
    totpFactorId,
  };
}

/**
 * Returns the authenticated and ACTIVE PublicUser.
 * Suspended or unauthenticated accounts return `null` (or inspect `getCurrentAuthSession`
 * when you need to display a specific suspended-account error message).
 */
export async function getCurrentUser(): Promise<PublicUser | null> {
  const session = await getCurrentAuthSession();
  if (!session) return null;
  if (session.user.accountStatus === "suspended") return null;
  return session.user;
}

/**
 * Lists active users from `public.profiles` (used for targeted role & watchlist notifications).
 */
export async function listPublicUsers(): Promise<PublicUser[]> {
  const admin = createSupabaseAdminClient();
  if (!admin) return [];

  const { data, error } = await admin
    .from("profiles")
    .select("*")
    .eq("account_status", "active")
    .order("created_at", { ascending: false })
    .limit(500);

  if (error || !Array.isArray(data)) {
    return [];
  }

  return (data as ProfileRow[]).map((row) => profileRowToPublicUser(row));
}

export async function findUserById(id: string): Promise<PublicUser | null> {
  const admin = createSupabaseAdminClient();
  if (!admin) return null;

  const { data, error } = await admin
    .from("profiles")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error || !data) return null;
  return profileRowToPublicUser(data as ProfileRow);
}
