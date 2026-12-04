import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Shield } from "lucide-react";

export const metadata: Metadata = {
  title: "Admin Governance Console · CityTrace",
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative min-h-screen bg-[#F5F5F7]">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="absolute -top-28 -left-24 h-[420px] w-[420px] rounded-full bg-[#FF3B30]/[0.07] blur-[95px]" />
        <div className="absolute top-[38%] right-[-8%] h-[360px] w-[360px] rounded-full bg-[#007AFF]/[0.10] blur-[95px]" />
      </div>

      <div className="relative z-10 mx-auto flex min-h-screen max-w-[1440px] flex-col px-4 py-5 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-black/[0.06] pb-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-[#1D1D1F] text-white shadow-xs">
              <Shield className="h-4.5 w-4.5" />
            </span>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#C9241B]">
                Restricted Portal
              </p>
              <p className="text-[16px] font-semibold tracking-[-0.02em] text-[#1D1D1F]">
                CityTrace Administration
              </p>
            </div>
          </div>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white/85 px-3.5 py-1.5 text-[13px] font-medium text-[#1D1D1F] shadow-2xs transition-colors hover:bg-white"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#007AFF]" /> Back to Public Portal
          </Link>
        </header>

        <main className="flex-1 py-6">{children}</main>
      </div>
    </div>
  );
}
