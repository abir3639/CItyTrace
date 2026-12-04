"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  FileUp,
  Loader2,
  Paperclip,
  Save,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { SECTORS } from "@/data";
import { DEPARTMENTS, getDepartment } from "@/lib/departments";
import type { PublicUser, RoleRequest } from "@/types/citytrace";
import { USER_ROLE_LABELS } from "@/types/citytrace";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";

const STATUS_BADGE: Record<RoleRequest["status"], { label: string; tone: "warn" | "ok" | "danger" | "neutral" }> = {
  pending: { label: "Pending Admin Review", tone: "warn" },
  approved: { label: "Approved", tone: "ok" },
  rejected: { label: "Rejected", tone: "danger" },
  withdrawn: { label: "Withdrawn", tone: "neutral" },
};

export default function ProfileEditorAndRoleRequest({
  user,
  initialRequests,
}: {
  user: PublicUser;
  initialRequests: RoleRequest[];
}) {
  const router = useRouter();

  // Profile editor state
  const [fullName, setFullName] = useState(user.name);
  const [sectorId, setSectorId] = useState(user.sectorId);
  const [ward, setWard] = useState(user.ward ?? "");
  const [designation, setDesignation] = useState(user.designation ?? "");
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  // Role application state
  const [requests, setRequests] = useState<RoleRequest[]>(initialRequests);
  const [requestedRole, setRequestedRole] = useState<"verifier" | "official">("verifier");
  const [requestedDepartment, setRequestedDepartment] = useState(DEPARTMENTS[0].id);
  const [appDesignation, setAppDesignation] = useState(user.designation ?? "");
  const [justification, setJustification] = useState("");
  const [supportingInfo, setSupportingInfo] = useState("");
  const [docFile, setDocFile] = useState<File | null>(null);
  const [submittingApp, setSubmittingApp] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [appMsg, setAppMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const hasPending = requests.some((r) => r.status === "pending");

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fullName, sectorId, ward, designation }),
      });
      const payload = (await response.json()) as { user?: PublicUser; error?: string };
      if (!response.ok || !payload.user) {
        setProfileMsg({ kind: "err", text: payload.error ?? "Could not update profile." });
        return;
      }
      setProfileMsg({ kind: "ok", text: "Profile details saved." });
      router.refresh();
    } catch (caught) {
      setProfileMsg({
        kind: "err",
        text: caught instanceof Error ? caught.message : "Network error.",
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSubmitRoleRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmittingApp(true);
    setAppMsg(null);

    try {
      const form = new FormData();
      form.append("requestedRole", requestedRole);
      if (requestedRole === "official") {
        form.append("requestedDepartment", requestedDepartment);
      }
      if (appDesignation.trim()) form.append("designation", appDesignation.trim());
      form.append("justification", justification.trim());
      if (supportingInfo.trim()) form.append("supportingInfo", supportingInfo.trim());
      if (docFile) form.append("document", docFile);

      const response = await fetch("/api/role-requests", {
        method: "POST",
        body: form,
      });
      const payload = (await response.json()) as { request?: RoleRequest; error?: string };
      if (!response.ok || !payload.request) {
        setAppMsg({ kind: "err", text: payload.error ?? "Application could not be submitted." });
        return;
      }
      setRequests((prev) => [payload.request!, ...prev]);
      setJustification("");
      setSupportingInfo("");
      setDocFile(null);
      setAppMsg({
        kind: "ok",
        text: "Role elevation request submitted and queued for administrator approval.",
      });
      router.refresh();
    } catch (caught) {
      setAppMsg({
        kind: "err",
        text: caught instanceof Error ? caught.message : "Network error.",
      });
    } finally {
      setSubmittingApp(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    setWithdrawingId(id);
    setAppMsg(null);
    try {
      const response = await fetch(`/api/role-requests/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "withdraw" }),
      });
      const payload = (await response.json()) as { request?: RoleRequest; error?: string };
      if (!response.ok || !payload.request) {
        setAppMsg({ kind: "err", text: payload.error ?? "Could not withdraw request." });
        return;
      }
      setRequests((prev) => prev.map((r) => (r.id === id ? payload.request! : r)));
    } finally {
      setWithdrawingId(null);
    }
  };

  const handleDownloadDoc = async (requestId: string) => {
    const res = await fetch(`/api/role-requests/${requestId}`);
    const payload = (await res.json()) as { url?: string; error?: string };
    if (res.ok && payload.url) {
      window.open(payload.url, "_blank", "noopener,noreferrer");
    } else {
      setAppMsg({ kind: "err", text: payload.error ?? "Document unavailable." });
    }
  };

  const inputCls =
    "w-full rounded-[12px] border border-black/[0.08] bg-[#F5F5F7] px-3 py-2 text-[13px] text-[#1D1D1F] placeholder:text-[#86868B] focus:border-[#007AFF] focus:bg-white focus:outline-none";

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      {/* Editable Profile Settings */}
      <Panel className="flex flex-col gap-4 p-5">
        <PanelHeader
          title="Profile Settings"
          description="Update your display name, home sector, ward, or professional designation. Role & department changes require admin approval."
          icon={<Save className="h-4 w-4" />}
        />

        <form onSubmit={handleSaveProfile} className="flex flex-col gap-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="prof-name" className="text-[12px] font-medium text-[#1D1D1F]">
                Full name
              </label>
              <input
                id="prof-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                maxLength={60}
                className={`mt-1 ${inputCls}`}
              />
            </div>
            <div>
              <label htmlFor="prof-sector" className="text-[12px] font-medium text-[#1D1D1F]">
                Home sector
              </label>
              <select
                id="prof-sector"
                value={sectorId}
                onChange={(e) => setSectorId(e.target.value)}
                className={`mt-1 ${inputCls}`}
              >
                {SECTORS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} — {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="prof-ward" className="text-[12px] font-medium text-[#1D1D1F]">
                Ward
              </label>
              <input
                id="prof-ward"
                value={ward}
                onChange={(e) => setWard(e.target.value)}
                maxLength={60}
                placeholder="e.g. Ward 09"
                className={`mt-1 ${inputCls}`}
              />
            </div>
            <div>
              <label htmlFor="prof-desig" className="text-[12px] font-medium text-[#1D1D1F]">
                Designation / affiliation
              </label>
              <input
                id="prof-desig"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                maxLength={80}
                placeholder="e.g. Resident Volunteer"
                className={`mt-1 ${inputCls}`}
              />
            </div>
          </div>

          {profileMsg ? (
            <p
              className={`flex items-center gap-2 rounded-[12px] px-3 py-2 text-[12.5px] ${
                profileMsg.kind === "ok"
                  ? "bg-[#34C759]/[0.1] text-[#1A7F37]"
                  : "bg-[#FF3B30]/[0.08] text-[#C9241B]"
              }`}
            >
              {profileMsg.kind === "ok" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              {profileMsg.text}
            </p>
          ) : null}

          <button
            type="submit"
            disabled={savingProfile}
            className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[13px] font-semibold text-white shadow-xs hover:bg-[#0066D6] disabled:opacity-60 cursor-pointer"
          >
            {savingProfile ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
            Save profile changes
          </button>
        </form>
      </Panel>

      {/* Role Elevation Application & Status */}
      <Panel className="flex flex-col gap-4 p-5">
        <PanelHeader
          title="Role Elevation & Authority Verification"
          description="Apply to become an accredited Civic Verifier or Government Official. Requires administrator approval."
          icon={<ShieldCheck className="h-4 w-4" />}
        />

        {user.role === "admin" ? (
          <p className="rounded-[14px] bg-[#F5F5F7] p-3.5 text-[13px] text-[#48484A]">
            Your account holds active <span className="font-semibold text-[#1D1D1F]">Administrator</span> authority.
          </p>
        ) : (
          <>
            {!hasPending ? (
              <form onSubmit={handleSubmitRoleRequest} className="flex flex-col gap-3">
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "verifier", title: "Civic Verifier", icon: ShieldCheck },
                      { id: "official", title: "Government Official", icon: Building2 },
                    ] as const
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = requestedRole === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRequestedRole(opt.id)}
                        className={`flex items-center gap-2 rounded-[12px] border px-3 py-2 text-left text-[12.5px] font-semibold transition-all cursor-pointer ${
                          active
                            ? "border-[#007AFF] bg-[#007AFF]/[0.08] text-[#0055CC]"
                            : "border-black/[0.08] bg-[#F5F5F7] text-[#48484A]"
                        }`}
                      >
                        <Icon className="h-4 w-4 shrink-0" />
                        {opt.title}
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {requestedRole === "official" ? (
                    <div>
                      <label htmlFor="req-dept" className="text-[12px] font-medium text-[#1D1D1F]">
                        Municipal department *
                      </label>
                      <select
                        id="req-dept"
                        value={requestedDepartment}
                        onChange={(e) => setRequestedDepartment(e.target.value)}
                        className={`mt-1 ${inputCls}`}
                      >
                        {DEPARTMENTS.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.code} — {d.shortName}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}

                  <div className={requestedRole === "official" ? "" : "sm:col-span-2"}>
                    <label htmlFor="req-desig" className="text-[12px] font-medium text-[#1D1D1F]">
                      Official designation / credentials
                    </label>
                    <input
                      id="req-desig"
                      value={appDesignation}
                      onChange={(e) => setAppDesignation(e.target.value)}
                      maxLength={80}
                      placeholder={
                        requestedRole === "official"
                          ? "e.g. Executive Engineer (Roads)"
                          : "e.g. Independent Field Surveyor"
                      }
                      className={`mt-1 ${inputCls}`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="req-just" className="text-[12px] font-medium text-[#1D1D1F]">
                    Application justification * (min 15 chars)
                  </label>
                  <textarea
                    id="req-just"
                    rows={2}
                    required
                    minLength={15}
                    maxLength={1500}
                    value={justification}
                    onChange={(e) => setJustification(e.target.value)}
                    placeholder="Explain your civic role, jurisdiction, and verification qualifications…"
                    className={`mt-1 ${inputCls}`}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="req-supp" className="text-[12px] font-medium text-[#1D1D1F]">
                      Employee ID / reference (optional)
                    </label>
                    <input
                      id="req-supp"
                      value={supportingInfo}
                      onChange={(e) => setSupportingInfo(e.target.value)}
                      maxLength={600}
                      placeholder="e.g. DNCC-ENG-2041"
                      className={`mt-1 ${inputCls}`}
                    />
                  </div>
                  <div>
                    <label htmlFor="req-doc" className="text-[12px] font-medium text-[#1D1D1F]">
                      Private ID / letter (PDF/Image, max 5MB)
                    </label>
                    <label className="mt-1 flex cursor-pointer items-center gap-2 rounded-[12px] border border-dashed border-black/[0.15] bg-[#F9FAFB] px-3 py-2 text-[12px] text-[#48484A] hover:border-[#007AFF]">
                      <FileUp className="h-3.5 w-3.5 text-[#007AFF]" />
                      <span className="truncate">
                        {docFile ? docFile.name : "Attach private document"}
                      </span>
                      <input
                        id="req-doc"
                        type="file"
                        accept=".pdf,image/jpeg,image/png,image/webp"
                        onChange={(e) => setDocFile(e.target.files?.[0] ?? null)}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submittingApp}
                  className="inline-flex w-fit items-center gap-1.5 rounded-full bg-[#1D1D1F] px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-black disabled:opacity-60 cursor-pointer"
                >
                  {submittingApp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Submit role application
                </button>
              </form>
            ) : null}

            {appMsg ? (
              <p
                className={`flex items-center gap-2 rounded-[12px] px-3 py-2 text-[12.5px] ${
                  appMsg.kind === "ok"
                    ? "bg-[#34C759]/[0.1] text-[#1A7F37]"
                    : "bg-[#FF3B30]/[0.08] text-[#C9241B]"
                }`}
              >
                {appMsg.kind === "ok" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0" />
                )}
                {appMsg.text}
              </p>
            ) : null}

            {requests.length > 0 ? (
              <div className="space-y-2 border-t border-black/[0.06] pt-3">
                <p className="text-[12px] font-semibold text-[#1D1D1F]">
                  Your Application History ({requests.length})
                </p>
                {requests.map((req) => {
                  const meta = STATUS_BADGE[req.status];
                  const dept = req.requestedDepartment ? getDepartment(req.requestedDepartment) : null;
                  return (
                    <div
                      key={req.id}
                      className="rounded-[12px] border border-black/[0.06] bg-[#F9FAFB] p-3 text-[12.5px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-[#1D1D1F]">
                          {USER_ROLE_LABELS[req.requestedRole]}
                          {dept ? ` · ${dept.shortName}` : ""}
                        </span>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </div>
                      <p className="mt-1 text-[#48484A]">{req.justification}</p>
                      {req.decisionNotes ? (
                        <p className="mt-1.5 rounded-lg bg-white px-2.5 py-1.5 text-[12px] text-[#1D1D1F]">
                          Admin decision note: “{req.decisionNotes}”
                        </p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[#6E6E73]">
                        <span>Submitted {req.createdAt.slice(0, 10)}</span>
                        <div className="flex items-center gap-2">
                          {req.supportingDocPath ? (
                            <button
                              type="button"
                              onClick={() => void handleDownloadDoc(req.id)}
                              className="inline-flex items-center gap-1 font-medium text-[#007AFF] hover:underline cursor-pointer"
                            >
                              <Paperclip className="h-3 w-3" /> Private attachment
                            </button>
                          ) : null}
                          {req.status === "pending" ? (
                            <button
                              type="button"
                              disabled={withdrawingId === req.id}
                              onClick={() => void handleWithdraw(req.id)}
                              className="inline-flex items-center gap-1 font-medium text-[#C9241B] hover:underline cursor-pointer"
                            >
                              <XCircle className="h-3 w-3" /> Withdraw
                            </button>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </>
        )}
      </Panel>
    </div>
  );
}
