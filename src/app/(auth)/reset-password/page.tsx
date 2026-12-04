"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, Loader2 } from "lucide-react";

export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const payload = (await response.json()) as { error?: string };
      if (!response.ok) {
        setError(payload.error ?? "Could not update password.");
        return;
      }
      setDone(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
      <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">
        Choose a new password
      </h1>
      <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
        Use at least 8 characters including both letters and numbers.
      </p>

      {done ? (
        <div className="mt-5 flex flex-col gap-4">
          <div className="rounded-[16px] border border-[#34C759]/25 bg-[#34C759]/[0.08] p-4 text-[13.5px] text-[#1A7F37]">
            <p className="flex items-start gap-2 font-medium">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              Your password has been updated securely.
            </p>
          </div>
          <Link
            href="/profile"
            className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#007AFF] px-5 py-2.5 text-[13.5px] font-semibold text-white hover:bg-[#0066D6]"
          >
            Open My Profile <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="new-pw" className="text-[12.5px] font-medium text-[#1D1D1F]">
              New password *
            </label>
            <div className="relative">
              <input
                id="new-pw"
                type={showPassword ? "text" : "password"}
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 8 characters with letters & numbers"
                className="w-full rounded-[13px] border border-black/[0.08] bg-[#F5F5F7]/90 px-3.5 py-2.5 pr-10 text-[14px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#007AFF] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#007AFF]/12"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-full p-1.5 text-[#6E6E73] hover:bg-black/[0.06] cursor-pointer"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="confirm-pw" className="text-[12.5px] font-medium text-[#1D1D1F]">
              Confirm new password *
            </label>
            <input
              id="confirm-pw"
              type={showPassword ? "text" : "password"}
              required
              minLength={8}
              autoComplete="new-password"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              placeholder="Re-enter your new password"
              className="w-full rounded-[13px] border border-black/[0.08] bg-[#F5F5F7]/90 px-3.5 py-2.5 text-[14px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#007AFF] focus:bg-white focus:outline-none focus:ring-3 focus:ring-[#007AFF]/12"
            />
          </div>

          {error ? (
            <p className="flex items-start gap-2 rounded-[14px] border border-[#FF3B30]/20 bg-[#FF3B30]/[0.08] px-3.5 py-2.5 text-[13px] text-[#C9241B]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              {error}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-[0_6px_18px_-4px_rgba(0,122,255,0.5)] transition-all hover:bg-[#0066D6] disabled:opacity-60 cursor-pointer"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" /> Saving password…
              </>
            ) : (
              <>
                Update password <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
