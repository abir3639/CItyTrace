"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, Loader2 } from "lucide-react";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setSentMessage(null);

    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const payload = (await response.json()) as { error?: string; message?: string };
      if (!response.ok) {
        setError(payload.error ?? "Could not send password reset email.");
        return;
      }
      setSentMessage(
        payload.message ??
          "If an account exists for that email address, a password reset link has been sent."
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Network error.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="ct-glass ct-fade-up rounded-[28px] p-6 sm:p-8">
      <Link
        href="/login"
        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#007AFF] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Back to Sign in
      </Link>

      <h1 className="mt-4 text-[24px] font-semibold tracking-[-0.03em] text-[#1D1D1F]">
        Reset your password
      </h1>
      <p className="mt-1 text-[13.5px] leading-relaxed text-[#6E6E73]">
        Enter the email linked to your CityTrace account and we&apos;ll send a secure reset link.
      </p>

      {sentMessage ? (
        <div className="mt-5 rounded-[16px] border border-[#34C759]/25 bg-[#34C759]/[0.08] p-4 text-[13.5px] text-[#1A7F37]">
          <p className="flex items-start gap-2 font-medium">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            {sentMessage}
          </p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-5 flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="reset-email" className="text-[12.5px] font-medium text-[#1D1D1F]">
              Email address *
            </label>
            <input
              id="reset-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="name@example.com"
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
                <Loader2 className="h-4 w-4 animate-spin" /> Sending reset link…
              </>
            ) : (
              <>
                Send reset link <ArrowRight className="h-4 w-4" />
              </>
            )}
          </button>
        </form>
      )}
    </div>
  );
}
