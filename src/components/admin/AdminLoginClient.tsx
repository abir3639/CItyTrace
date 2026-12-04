"use client";

import { useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import type { PublicUser } from "@/types/citytrace";
import { RolePill } from "@/components/ui/UserAvatar";
import SignOutButton from "@/components/auth/SignOutButton";

type MfaState = "verified" | "challenge_required" | "enroll_required" | null;

export default function AdminLoginClient({
  nextHref,
  existingUser,
  initialMfaState,
  initialFactorId,
}: {
  nextHref: string;
  existingUser: PublicUser | null;
  initialMfaState: MfaState;
  initialFactorId: string | null;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [mfaState, setMfaState] = useState<MfaState>(initialMfaState);
  const [factorId, setFactorId] = useState<string | null>(initialFactorId);
  const [qrCodeSvg, setQrCodeSvg] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState("");

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // If currently signed in as a non-admin or suspended user, block access cleanly.
  if (
    existingUser &&
    (existingUser.role !== "admin" || existingUser.accountStatus === "suspended")
  ) {
    return (
      <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
        <div className="flex items-start gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#FF3B30]/[0.1] text-[#C9241B]">
            <ShieldAlert className="h-5 w-5" />
          </span>
          <div>
            <h1 className="text-[20px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
              Administrator Access Restricted
            </h1>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
              You are currently signed in as{" "}
              <span className="font-semibold text-[#1D1D1F]">{existingUser.name}</span>{" "}
              <RolePill role={existingUser.role} className="ml-1" />. Citizen, Civic
              Verifier, and Government Official accounts cannot enter the Admin Console.
            </p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap items-center gap-2.5">
          <SignOutButton label="Sign out & use Administrator account" redirectTo="/admin/login" />
        </div>
      </div>
    );
  }

  const startEnrollment = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enroll" }),
      });
      const payload = (await res.json()) as {
        factorId?: string;
        qrCodeSvg?: string;
        secret?: string;
        alreadyEnrolled?: boolean;
        error?: string;
      };
      if (!res.ok) {
        setError(payload.error ?? "Could not start MFA enrollment.");
        return;
      }
      if (payload.alreadyEnrolled && payload.factorId) {
        setFactorId(payload.factorId);
        setMfaState("challenge_required");
        return;
      }
      setFactorId(payload.factorId ?? null);
      setQrCodeSvg(payload.qrCodeSvg ?? null);
      setTotpSecret(payload.secret ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const payload = (await res.json()) as {
        mfaState?: MfaState;
        factorId?: string | null;
        error?: string;
      };
      if (!res.ok) {
        setError(payload.error ?? "Administrator sign-in failed.");
        return;
      }
      if (payload.mfaState === "verified") {
        window.location.assign(nextHref);
        return;
      }
      setFactorId(payload.factorId ?? null);
      setMfaState(payload.mfaState ?? "enroll_required");
      if (payload.mfaState === "enroll_required") {
        await startEnrollment();
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/auth/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verify",
          factorId,
          code: otpCode,
        }),
      });
      const payload = (await res.json()) as { verified?: boolean; error?: string };
      if (!res.ok || !payload.verified) {
        setError(payload.error ?? "Verification failed.");
        return;
      }
      window.location.assign(nextHref);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setBusy(false);
    }
  };

  const inputCls =
    "w-full rounded-[13px] border border-black/[0.08] bg-[#F5F5F7]/90 px-3.5 py-2.5 text-[14px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#007AFF] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#007AFF]/12";

  if (mfaState === "enroll_required" || mfaState === "challenge_required") {
    return (
      <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
        <div className="flex items-center gap-2 text-[12px] font-semibold text-[#C9241B]">
          <KeyRound className="h-4 w-4" /> Mandatory Two-Factor Authentication
        </div>
        <h1 className="mt-2 text-[22px] font-semibold tracking-[-0.025em] text-[#1D1D1F]">
          {mfaState === "enroll_required"
            ? "Enroll Administrator Authenticator"
            : "Verify 6-Digit Authenticator Code"}
        </h1>
        <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
          {mfaState === "enroll_required"
            ? "Scan this QR code in Google Authenticator, 1Password, or Bitwarden and enter the 6-digit TOTP code to unlock the Admin Console."
            : "Enter the current 6-digit code from your enrolled authenticator app to elevate this session to AAL2."}
        </p>

        {mfaState === "enroll_required" && !qrCodeSvg ? (
          <div className="mt-5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void startEnrollment()}
              className="inline-flex items-center gap-2 rounded-full bg-[#1D1D1F] px-5 py-2.5 text-[13.5px] font-semibold text-white hover:bg-black disabled:opacity-60 cursor-pointer"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
              Generate Authenticator QR Code
            </button>
          </div>
        ) : null}

        {qrCodeSvg ? (
          <div className="mt-5 flex flex-col items-center gap-3 rounded-[18px] border border-black/[0.06] bg-white p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qrCodeSvg} alt="Authenticator TOTP QR Code" className="h-44 w-44 rounded-lg" />
            {totpSecret ? (
              <p className="text-center text-[11.5px] text-[#6E6E73]">
                Manual entry key:{" "}
                <code className="rounded bg-[#F5F5F7] px-2 py-0.5 font-mono text-[11px] text-[#1D1D1F]">
                  {totpSecret}
                </code>
              </p>
            ) : null}
          </div>
        ) : null}

        <form onSubmit={handleVerifyOtp} className="mt-5 flex flex-col gap-4">
          <div>
            <label htmlFor="admin-otp" className="text-[12.5px] font-medium text-[#1D1D1F]">
              6-digit verification code *
            </label>
            <input
              id="admin-otp"
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              autoComplete="one-time-code"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className={`mt-1 text-center font-mono text-[18px] tracking-[0.35em] ${inputCls}`}
            />
          </div>

          {error ? (
            <p className="flex items-start gap-2 rounded-[14px] border border-[#FF3B30]/20 bg-[#FF3B30]/[0.08] px-3.5 py-2.5 text-[13px] text-[#C9241B]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <SignOutButton label="Cancel & Sign out" redirectTo="/admin/login" />
            <button
              type="submit"
              disabled={busy || otpCode.length !== 6}
              className="inline-flex items-center gap-2 rounded-full bg-[#1D1D1F] px-5 py-2.5 text-[13.5px] font-semibold text-white hover:bg-black disabled:opacity-60 cursor-pointer"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Verify & Enter Console <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
      <div className="inline-flex items-center gap-1.5 rounded-full border border-[#FF3B30]/20 bg-[#FF3B30]/[0.08] px-3 py-1 text-[11.5px] font-semibold text-[#C9241B]">
        <Lock className="h-3.5 w-3.5" /> Administrator Portal · MFA Required
      </div>

      <h1 className="mt-4 text-[24px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">
        Administrator Sign In
      </h1>
      <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
        Authorized platform administrators only. Accounts must be verified in Supabase Auth,
        assigned active <span className="font-semibold">admin</span> status, and verified with
        TOTP two-factor authentication.
      </p>

      <form onSubmit={handlePasswordLogin} className="mt-5 flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-email" className="text-[12.5px] font-medium text-[#1D1D1F]">
            Administrator email *
          </label>
          <input
            id="admin-email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@organization.org"
            className={inputCls}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="admin-pw" className="text-[12.5px] font-medium text-[#1D1D1F]">
            Password *
          </label>
          <div className="relative">
            <input
              id="admin-pw"
              type={showPassword ? "text" : "password"}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter administrator password"
              className={`${inputCls} pr-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((p) => !p)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1.5 text-[#6E6E73] hover:bg-black/[0.06] cursor-pointer"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {error ? (
          <p className="flex items-start gap-2 rounded-[14px] border border-[#FF3B30]/20 bg-[#FF3B30]/[0.08] px-3.5 py-2.5 text-[13px] text-[#C9241B]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={busy}
          className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#1D1D1F] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition-all hover:bg-black disabled:opacity-60 cursor-pointer"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Continue to MFA Verification <ArrowRight className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
