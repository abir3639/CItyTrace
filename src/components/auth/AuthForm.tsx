"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MailCheck,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import { SECTORS } from "@/data";
import { safeNextPath } from "@/lib/auth-helpers";
import type { PublicUser } from "@/types/citytrace";
import { RolePill, UserAvatar } from "@/components/ui/UserAvatar";
import SignOutButton from "./SignOutButton";

function passwordStrength(password: string): {
  level: 0 | 1 | 2 | 3;
  label: string;
  color: string;
} {
  if (!password) return { level: 0, label: "", color: "bg-black/[0.08]" };
  let score = 0;
  if (password.length >= 8 && /[A-Za-z]/.test(password) && /[0-9]/.test(password)) {
    score += 1;
  }
  if (password.length >= 10) score += 1;
  if (/[^A-Za-z0-9]/.test(password) && /[A-Z]/.test(password)) score += 1;
  if (score <= 1) return { level: 1, label: "Weak", color: "bg-[#FF3B30]" };
  if (score === 2) return { level: 2, label: "Fair", color: "bg-[#FF9500]" };
  return { level: 3, label: "Strong", color: "bg-[#34C759]" };
}

export default function AuthForm({
  mode,
  initialNext,
  initialError,
  currentUser,
}: {
  mode: "login" | "register";
  initialNext?: string;
  initialError?: string;
  currentUser: PublicUser | null;
}) {
  const nextHref = safeNextPath(initialNext, mode === "register" ? "/profile" : "/");
  const nextQuery = initialNext ? `?next=${encodeURIComponent(safeNextPath(initialNext))}` : "";

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [ward, setWard] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sectorId, setSectorId] = useState(SECTORS[0].id);

  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(
    initialError === "verification_failed"
      ? "Email verification link is invalid or expired. Try signing in or requesting a new link."
      : initialError === "auth_unavailable"
        ? "Authentication service is temporarily unavailable."
        : null
  );
  const [verificationSent, setVerificationSent] = useState<{
    email: string;
    message: string;
  } | null>(null);

  if (currentUser) {
    return (
      <div className="ct-glass ct-fade-up rounded-[26px] p-6 sm:p-8">
        <div className="flex items-center gap-3.5 border-b border-black/[0.06] pb-5">
          <UserAvatar
            initials={currentUser.initials}
            color={currentUser.avatarColor}
            size="lg"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-[17px] font-semibold text-[#1D1D1F]">
                {currentUser.name}
              </p>
              <RolePill role={currentUser.role} />
            </div>
            <p className="mt-0.5 truncate text-[13px] text-[#6E6E73]">
              {currentUser.email}
            </p>
          </div>
        </div>

        <p className="mt-5 text-[14px] leading-relaxed text-[#48484A]">
          Your verified CityTrace session is active. Every complaint you file, site confirmation
          you record, and audit entry you submit is persisted to your Supabase profile.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Link
            href="/profile"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-[0_4px_14px_-4px_rgba(0,122,255,0.5)] transition-all hover:bg-[#0066D6] active:scale-[0.98]"
          >
            <UserCheck className="h-4 w-4" />
            Open My Profile
          </Link>
          {currentUser.role === "admin" ? (
            <Link
              href="/admin"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#FF3B30]/25 bg-[#FF3B30]/[0.08] px-4 py-2.5 text-[13.5px] font-semibold text-[#C9241B] transition-colors hover:bg-[#FF3B30]/[0.14]"
            >
              <ShieldCheck className="h-4 w-4" />
              Admin Console
            </Link>
          ) : null}
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white px-4 py-2.5 text-[13.5px] font-medium text-[#1D1D1F] transition-colors hover:bg-[#F5F5F7]"
          >
            Dashboard
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
          <SignOutButton label="Switch account" />
        </div>
      </div>
    );
  }

  if (verificationSent) {
    return (
      <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#34C759]/[0.14] text-[#1A7F37]">
          <MailCheck className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-[22px] font-semibold tracking-[-0.025em] text-[#1D1D1F]">
          Verify your email address
        </h1>
        <p className="mt-2 text-[14px] leading-relaxed text-[#48484A]">
          {verificationSent.message}
        </p>
        <div className="mt-4 rounded-[14px] border border-black/[0.06] bg-[#F5F5F7] px-4 py-3 text-[13px] text-[#48484A]">
          Confirmation email sent to{" "}
          <span className="font-semibold text-[#1D1D1F]">{verificationSent.email}</span>.
          Default role assigned: <span className="font-semibold text-[#0055CC]">Citizen</span>.
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <Link
            href={`/login${nextQuery}`}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-xs hover:bg-[#0066D6]"
          >
            Continue to Sign in <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    );
  }

  const strength = passwordStrength(password);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const body =
        mode === "login"
          ? { email, password }
          : {
              name,
              email,
              password,
              sectorId,
              ...(ward.trim() ? { ward: ward.trim() } : {}),
            };

      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const payload = (await response.json()) as {
        user?: PublicUser;
        requiresEmailVerification?: boolean;
        message?: string;
        error?: string;
        fields?: Record<string, string>;
      };

      if (!response.ok || !payload.user) {
        setFieldErrors(payload.fields ?? {});
        setFormError(payload.error ?? `Request failed with HTTP ${response.status}.`);
        return;
      }

      if (mode === "register" && payload.requiresEmailVerification) {
        setVerificationSent({
          email: payload.user.email,
          message:
            payload.message ??
            "Check your email inbox and click the confirmation link before signing in.",
        });
        return;
      }

      window.location.assign(nextHref);
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setSubmitting(false);
    }
  };

  const inputClasses =
    "w-full rounded-[13px] border border-black/[0.08] bg-[#F5F5F7]/90 px-3.5 py-2.5 text-[14px] text-[#1D1D1F] placeholder:text-[#86868B] transition-all focus:border-[#007AFF] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#007AFF]/12";

  return (
    <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
      {/* Mode switcher */}
      <div className="flex items-center justify-between gap-3">
        <div className="ct-segmented">
          <Link
            href={`/login${nextQuery}`}
            aria-current={mode === "login" ? "page" : undefined}
            className="ct-segmented-item px-4"
          >
            Sign in
          </Link>
          <Link
            href={`/register${nextQuery}`}
            aria-current={mode === "register" ? "page" : undefined}
            className="ct-segmented-item px-4"
          >
            Create account
          </Link>
        </div>
        <span className="hidden items-center gap-1 text-[11.5px] font-medium text-[#6E6E73] sm:inline-flex">
          <CheckCircle2 className="h-3.5 w-3.5 text-[#34C759]" />
          Supabase Auth
        </span>
      </div>

      <div className="mt-5">
        <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">
          {mode === "login" ? "Welcome back" : "Join the Civic Register"}
        </h1>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
          {mode === "login"
            ? "Sign in with your verified CityTrace account to file reports, confirm hazards, or review assigned work."
            : "Every public registration starts as a Citizen account. Verified users can apply for Verifier or Official approval from My Profile."}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
        {mode === "register" ? (
          <div className="flex flex-col gap-1.5">
            <label htmlFor="auth-name" className="text-[12.5px] font-medium text-[#1D1D1F]">
              Full name *
            </label>
            <input
              id="auth-name"
              type="text"
              required
              autoComplete="name"
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Amina Karim"
              className={inputClasses}
            />
            {fieldErrors.name ? (
              <span className="text-[12px] text-[#C9241B]">{fieldErrors.name}</span>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label htmlFor="auth-email" className="text-[12.5px] font-medium text-[#1D1D1F]">
            Email address *
          </label>
          <input
            id="auth-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="name@example.com"
            className={inputClasses}
          />
          {fieldErrors.email ? (
            <span className="text-[12px] text-[#C9241B]">{fieldErrors.email}</span>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="auth-password" className="text-[12.5px] font-medium text-[#1D1D1F]">
              Password *
            </label>
            {mode === "login" ? (
              <Link
                href="/forgot-password"
                className="text-[12px] font-medium text-[#007AFF] hover:underline"
              >
                Forgot password?
              </Link>
            ) : null}
          </div>
          <div className="relative">
            <input
              id="auth-password"
              type={showPassword ? "text" : "password"}
              required
              minLength={mode === "register" ? 8 : 1}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={
                mode === "register"
                  ? "At least 8 characters with letters & numbers"
                  : "Enter your password"
              }
              className={`${inputClasses} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1.5 text-[#6E6E73] transition-colors hover:bg-black/[0.06] hover:text-[#1D1D1F] cursor-pointer"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          {mode === "register" && password.length > 0 ? (
            <div className="mt-1 flex items-center gap-2">
              <div className="grid flex-1 grid-cols-3 gap-1">
                {[1, 2, 3].map((step) => (
                  <span
                    key={step}
                    className={`h-1 rounded-full transition-colors ${
                      strength.level >= step ? strength.color : "bg-black/[0.08]"
                    }`}
                  />
                ))}
              </div>
              <span className="text-[11px] font-medium text-[#6E6E73]">{strength.label}</span>
            </div>
          ) : null}

          {fieldErrors.password ? (
            <span className="text-[12px] text-[#C9241B]">{fieldErrors.password}</span>
          ) : null}
        </div>

        {mode === "register" ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-sector" className="text-[12.5px] font-medium text-[#1D1D1F]">
                Home sector
              </label>
              <select
                id="auth-sector"
                value={sectorId}
                onChange={(event) => setSectorId(event.target.value)}
                className={inputClasses}
              >
                {SECTORS.map((sector) => (
                  <option key={sector.id} value={sector.id}>
                    {sector.code} — {sector.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label htmlFor="auth-ward" className="text-[12.5px] font-medium text-[#1D1D1F]">
                Ward (optional)
              </label>
              <input
                id="auth-ward"
                type="text"
                maxLength={60}
                value={ward}
                onChange={(event) => setWard(event.target.value)}
                placeholder="e.g. Ward 09"
                className={inputClasses}
              />
            </div>
          </div>
        ) : null}

        {formError ? (
          <p className="flex items-start gap-2 rounded-[14px] border border-[#FF3B30]/20 bg-[#FF3B30]/[0.08] px-3.5 py-2.5 text-[13px] text-[#C9241B]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {formError}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-[0_6px_18px_-4px_rgba(0,122,255,0.5)] transition-all hover:bg-[#0066D6] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              {mode === "login" ? "Signing in…" : "Creating account…"}
            </>
          ) : (
            <>
              {mode === "login" ? "Sign in to CityTrace" : "Create Citizen Account"}
              <ArrowRight className="h-4 w-4" />
            </>
          )}
        </button>
      </form>

      <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-black/[0.06] pt-4 text-[12px] text-[#6E6E73]">
        <span>Role elevation happens securely after email verification.</span>
        <Link
          href="/admin/login"
          className="inline-flex items-center gap-1 font-medium text-[#48484A] hover:text-[#1D1D1F]"
        >
          <Lock className="h-3 w-3" /> Admin Console Login
        </Link>
      </div>
    </div>
  );
}
