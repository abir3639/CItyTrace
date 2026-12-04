"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardCheck,
  Database,
  ExternalLink,
  FileDown,
  FileText,
  Filter,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCheck,
  UserX,
  Users,
  X,
  XCircle,
} from "lucide-react";
import type {
  AccountStatus,
  AdminAuditLog,
  Issue,
  IssueModerationStatus,
  PublicUser,
  RoleRequest,
  UserRole,
} from "@/types/citytrace";
import {
  CATEGORY_LABELS,
  ISSUE_STATUS_LABELS,
  USER_ROLE_LABELS,
} from "@/types/citytrace";
import type { SlaSummary } from "@/lib/sla";
import { DEPARTMENTS } from "@/lib/departments";
import SignOutButton from "@/components/auth/SignOutButton";
import { RolePill, UserAvatar } from "@/components/ui/UserAvatar";

type AdminTab = "overview" | "users" | "requests" | "issues" | "audit" | "health";

interface OverviewStats {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  totalCitizens: number;
  totalVerifiers: number;
  totalOfficials: number;
  totalAdmins: number;
  pendingRoleRequests: number;
  totalCivicReports: number;
  pendingCivicReports: number;
  resolvedCivicReports: number;
}

interface AdminUserRow extends PublicUser {
  reportsFiled: number;
  votesCast: number;
}

interface AdminIssueRow extends Issue {
  computedDepartmentId: string;
  sla: SlaSummary;
}

interface HealthProbe {
  name: string;
  ok: boolean;
  latencyMs?: number;
  detail: string;
}

interface HealthResponse {
  status: "healthy" | "degraded";
  checkedAt: string;
  configuration: {
    supabaseUrlConfigured: boolean;
    supabasePublicKeyConfigured: boolean;
    supabaseServiceKeyConfigured: boolean;
  };
  probes: HealthProbe[];
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

const MOD_BADGE_STYLES: Record<IssueModerationStatus, string> = {
  active: "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700",
  flagged: "border-amber-500/30 bg-amber-500/[0.1] text-amber-800",
  spam: "border-[#FF3B30]/30 bg-[#FF3B30]/[0.08] text-[#C9241B]",
  duplicate: "border-[#0071E3]/30 bg-[#0071E3]/[0.08] text-[#0059B8]",
  archived: "border-black/15 bg-black/[0.05] text-[#48484A]",
};

export default function AdminDashboardClient({
  adminUser,
}: {
  adminUser: PublicUser;
}) {
  const [tab, setTab] = useState<AdminTab>("overview");
  const [globalNotice, setGlobalNotice] = useState<{
    tone: "success" | "error";
    text: string;
  } | null>(null);

  /* ------------------------- Overview State ------------------------- */
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [stats, setStats] = useState<OverviewStats | null>(null);
  const [recentActivity, setRecentActivity] = useState<AdminAuditLog[]>([]);

  /* --------------------------- Users State -------------------------- */
  const [usersLoading, setUsersLoading] = useState(false);
  const [usersError, setUsersError] = useState<string | null>(null);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [usersTotal, setUsersTotal] = useState(0);
  const [userPage, setUserPage] = useState(1);
  const [userTotalPages, setUserTotalPages] = useState(1);
  const [userQuery, setUserQuery] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState<string>("all");
  const [userStatusFilter, setUserStatusFilter] = useState<string>("all");
  const [userDeptFilter, setUserDeptFilter] = useState<string>("all");

  // User detail / governance modal
  const [selectedUser, setSelectedUser] = useState<AdminUserRow | null>(null);
  const [selectedUserRequests, setSelectedUserRequests] = useState<RoleRequest[]>([]);
  const [editUserRole, setEditUserRole] = useState<UserRole>("citizen");
  const [editUserDept, setEditUserDept] = useState<string>("");
  const [editUserStatus, setEditUserStatus] = useState<AccountStatus>("active");
  const [editUserReason, setEditUserReason] = useState("");
  const [userModalBusy, setUserModalBusy] = useState(false);
  const [userModalError, setUserModalError] = useState<string | null>(null);

  /* ----------------------- Role Requests State ---------------------- */
  const [reqLoading, setReqLoading] = useState(false);
  const [reqError, setReqError] = useState<string | null>(null);
  const [roleRequests, setRoleRequests] = useState<RoleRequest[]>([]);
  const [reqStatusFilter, setReqStatusFilter] = useState<string>("pending");
  const [selectedRequest, setSelectedRequest] = useState<RoleRequest | null>(null);
  const [decisionChoice, setDecisionChoice] = useState<"approved" | "rejected">("approved");
  const [decisionDept, setDecisionDept] = useState<string>("DEPT-ROADS");
  const [decisionNotes, setDecisionNotes] = useState("");
  const [reqModalBusy, setReqModalBusy] = useState(false);
  const [reqModalError, setReqModalError] = useState<string | null>(null);
  const [docLoadingId, setDocLoadingId] = useState<string | null>(null);

  /* ----------------------- Civic Issues State ----------------------- */
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [issuesError, setIssuesError] = useState<string | null>(null);
  const [issues, setIssues] = useState<AdminIssueRow[]>([]);
  const [issueQuery, setIssueQuery] = useState("");
  const [issueStatusFilter, setIssueStatusFilter] = useState("all");
  const [issueDeptFilter, setIssueDeptFilter] = useState("all");
  const [issueModFilter, setIssueModFilter] = useState("all");
  const [selectedIssue, setSelectedIssue] = useState<AdminIssueRow | null>(null);
  const [editIssueMod, setEditIssueMod] = useState<IssueModerationStatus>("active");
  const [editIssueDept, setEditIssueDept] = useState<string>("DEPT-ROADS");
  const [editIssueDupOf, setEditIssueDupOf] = useState<string>("");
  const [editIssueReason, setEditIssueReason] = useState("");
  const [issueModalBusy, setIssueModalBusy] = useState(false);
  const [issueModalError, setIssueModalError] = useState<string | null>(null);

  /* ------------------------- Audit Logs State ----------------------- */
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditLogs, setAuditLogs] = useState<AdminAuditLog[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditPage, setAuditPage] = useState(1);
  const [auditTotalPages, setAuditTotalPages] = useState(1);
  const [auditActionFilter, setAuditActionFilter] = useState("all");

  /* ------------------------ System Health State --------------------- */
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [healthData, setHealthData] = useState<HealthResponse | null>(null);

  /* -------------------------- Data Loaders -------------------------- */

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    setOverviewError(null);
    try {
      const res = await fetch("/api/admin/overview", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setOverviewError(data.error ?? "Unable to load admin overview.");
        return;
      }
      setStats(data.stats);
      setRecentActivity(data.recentActivity ?? []);
    } catch {
      setOverviewError("Network failure loading admin overview.");
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    setUsersError(null);
    try {
      const params = new URLSearchParams({
        q: userQuery,
        role: userRoleFilter,
        status: userStatusFilter,
        dept: userDeptFilter,
        page: String(userPage),
        pageSize: "12",
      });
      const res = await fetch(`/api/admin/users?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setUsersError(data.error ?? "Failed to load user directory.");
        return;
      }
      setUsers(data.users ?? []);
      setUsersTotal(data.total ?? 0);
      setUserTotalPages(data.totalPages ?? 1);
    } catch {
      setUsersError("Network error while querying users.");
    } finally {
      setUsersLoading(false);
    }
  }, [userQuery, userRoleFilter, userStatusFilter, userDeptFilter, userPage]);

  const loadRoleRequests = useCallback(async () => {
    setReqLoading(true);
    setReqError(null);
    try {
      const params = new URLSearchParams({ status: reqStatusFilter });
      const res = await fetch(`/api/admin/role-requests?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setReqError(data.error ?? "Failed to load role approval queue.");
        return;
      }
      setRoleRequests(data.requests ?? []);
    } catch {
      setReqError("Network error loading role approvals.");
    } finally {
      setReqLoading(false);
    }
  }, [reqStatusFilter]);

  const loadIssues = useCallback(async () => {
    setIssuesLoading(true);
    setIssuesError(null);
    try {
      const params = new URLSearchParams({
        q: issueQuery,
        status: issueStatusFilter,
        dept: issueDeptFilter,
        moderation: issueModFilter,
      });
      const res = await fetch(`/api/admin/issues?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setIssuesError(data.error ?? "Failed to load civic issues.");
        return;
      }
      setIssues(data.issues ?? []);
    } catch {
      setIssuesError("Network error loading civic reports.");
    } finally {
      setIssuesLoading(false);
    }
  }, [issueQuery, issueStatusFilter, issueDeptFilter, issueModFilter]);

  const loadAuditLogs = useCallback(async () => {
    setAuditLoading(true);
    setAuditError(null);
    try {
      const params = new URLSearchParams({
        action: auditActionFilter,
        page: String(auditPage),
        pageSize: "20",
      });
      const res = await fetch(`/api/admin/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) {
        setAuditError(data.error ?? "Failed to read audit log ledger.");
        return;
      }
      setAuditLogs(data.logs ?? []);
      setAuditTotal(data.total ?? 0);
      setAuditTotalPages(data.totalPages ?? 1);
    } catch {
      setAuditError("Network error fetching audit logs.");
    } finally {
      setAuditLoading(false);
    }
  }, [auditActionFilter, auditPage]);

  const loadHealth = useCallback(async () => {
    setHealthLoading(true);
    setHealthError(null);
    try {
      const res = await fetch("/api/admin/health", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) {
        setHealthError(data.error ?? "Health probe returned an error.");
        return;
      }
      setHealthData(data);
    } catch {
      setHealthError("Network error running system probes.");
    } finally {
      setHealthLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (active) void loadOverview();
    });
    return () => {
      active = false;
    };
  }, [loadOverview]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      if (tab === "users") void loadUsers();
      if (tab === "requests") void loadRoleRequests();
      if (tab === "issues") void loadIssues();
      if (tab === "audit") void loadAuditLogs();
      if (tab === "health") void loadHealth();
    });
    return () => {
      active = false;
    };
  }, [tab, loadUsers, loadRoleRequests, loadIssues, loadAuditLogs, loadHealth]);

  /* -------------------------- Modal Actions ------------------------- */

  async function openUserModal(u: AdminUserRow) {
    setSelectedUser(u);
    setEditUserRole(u.role);
    setEditUserDept(u.departmentId ?? "");
    setEditUserStatus(u.accountStatus);
    setEditUserReason("");
    setUserModalError(null);
    setSelectedUserRequests([]);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        setSelectedUserRequests(data.roleRequests ?? []);
      }
    } catch {
      // keep drawer usable even if history query fails
    }
  }

  async function submitUserUpdate() {
    if (!selectedUser) return;
    if (editUserReason.trim().length < 5) {
      setUserModalError("Audit reason (at least 5 characters) is required.");
      return;
    }
    if (editUserRole === "official" && !editUserDept) {
      setUserModalError("Government Official accounts must have an assigned department.");
      return;
    }

    setUserModalBusy(true);
    setUserModalError(null);
    try {
      const res = await fetch(`/api/admin/users/${selectedUser.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: editUserRole,
          departmentId: editUserRole === "official" ? editUserDept : null,
          accountStatus: editUserStatus,
          reason: editUserReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setUserModalError(data.error ?? "Failed to apply user update.");
        return;
      }
      setSelectedUser(null);
      setGlobalNotice({
        tone: "success",
        text: `Updated ${data.user.name} (${USER_ROLE_LABELS[data.user.role as UserRole]}, ${data.user.accountStatus}) and recorded audit entry.`,
      });
      await Promise.all([loadUsers(), loadOverview()]);
    } catch {
      setUserModalError("Network error while saving account governance change.");
    } finally {
      setUserModalBusy(false);
    }
  }

  function openRoleRequestModal(req: RoleRequest, preset: "approved" | "rejected") {
    setSelectedRequest(req);
    setDecisionChoice(preset);
    setDecisionDept(req.requestedDepartment ?? "DEPT-ROADS");
    setDecisionNotes("");
    setReqModalError(null);
  }

  async function submitRoleRequestDecision() {
    if (!selectedRequest) return;
    if (decisionNotes.trim().length < 5) {
      setReqModalError("Decision rationale (at least 5 characters) is required.");
      return;
    }
    if (
      decisionChoice === "approved" &&
      selectedRequest.requestedRole === "official" &&
      !decisionDept
    ) {
      setReqModalError("Please select a department to assign to the official.");
      return;
    }

    setReqModalBusy(true);
    setReqModalError(null);
    try {
      const res = await fetch(`/api/admin/role-requests/${selectedRequest.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: decisionChoice,
          assignedDepartment:
            decisionChoice === "approved" &&
            selectedRequest.requestedRole === "official"
              ? decisionDept
              : undefined,
          decisionNotes: decisionNotes.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setReqModalError(data.error ?? "Failed to record decision.");
        return;
      }
      setSelectedRequest(null);
      setGlobalNotice({
        tone: "success",
        text: `Role application ${decisionChoice} for ${data.request.applicantName ?? "applicant"}. Audit ledger updated.`,
      });
      await Promise.all([loadRoleRequests(), loadOverview()]);
    } catch {
      setReqModalError("Network error submitting role decision.");
    } finally {
      setReqModalBusy(false);
    }
  }

  async function downloadSupportingDocument(requestId: string) {
    setDocLoadingId(requestId);
    try {
      const res = await fetch(`/api/role-requests/${requestId}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok || !data.url) {
        setGlobalNotice({
          tone: "error",
          text: data.error ?? "Could not generate signed credential URL.",
        });
        return;
      }
      window.open(data.url as string, "_blank", "noopener,noreferrer");
    } catch {
      setGlobalNotice({
        tone: "error",
        text: "Failed to request supporting document download.",
      });
    } finally {
      setDocLoadingId(null);
    }
  }

  function openIssueModal(issue: AdminIssueRow) {
    setSelectedIssue(issue);
    setEditIssueMod(issue.moderation?.status ?? "active");
    setEditIssueDept(issue.departmentId ?? issue.computedDepartmentId ?? "DEPT-ROADS");
    setEditIssueDupOf(issue.moderation?.duplicateOfIssueId ?? "");
    setEditIssueReason("");
    setIssueModalError(null);
  }

  async function submitIssueModeration() {
    if (!selectedIssue) return;
    if (editIssueReason.trim().length < 5) {
      setIssueModalError("Moderation rationale (at least 5 characters) is required.");
      return;
    }

    setIssueModalBusy(true);
    setIssueModalError(null);
    try {
      const res = await fetch(`/api/admin/issues/${selectedIssue.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          moderationStatus: editIssueMod,
          departmentId: editIssueDept,
          duplicateOfIssueId:
            editIssueMod === "duplicate" && editIssueDupOf.trim()
              ? editIssueDupOf.trim()
              : undefined,
          reason: editIssueReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setIssueModalError(data.error ?? "Failed to update civic report.");
        return;
      }
      setSelectedIssue(null);
      setGlobalNotice({
        tone: "success",
        text: `Updated moderation state for ${selectedIssue.code} (${editIssueMod}) and logged audit entry.`,
      });
      await Promise.all([loadIssues(), loadOverview()]);
    } catch {
      setIssueModalError("Network error updating issue moderation.");
    } finally {
      setIssueModalBusy(false);
    }
  }

  const tabs: { id: AdminTab; label: string; badge?: number; icon: typeof Shield }[] = [
    { id: "overview", label: "Overview", icon: Shield },
    { id: "users", label: "Users", badge: stats?.totalUsers, icon: Users },
    {
      id: "requests",
      label: "Role Approvals",
      badge: stats?.pendingRoleRequests,
      icon: ClipboardCheck,
    },
    { id: "issues", label: "Civic Reports", icon: SlidersHorizontal },
    { id: "audit", label: "Audit Logs", icon: FileText },
    { id: "health", label: "System Health", icon: Activity },
  ];

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#1D1D1F]">
      {/* Sticky Top Admin Header */}
      <header className="sticky top-0 z-30 border-b border-black/[0.06] bg-white/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3 py-1.5 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-black/[0.04]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Workspace
            </Link>
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-600 text-white shadow-sm">
                <ShieldCheck className="h-4 w-4" />
              </span>
              <div>
                <h1 className="text-[15px] font-semibold leading-tight tracking-[-0.01em] text-[#1D1D1F]">
                  CITYTRACE Admin Console
                </h1>
                <p className="text-[11px] text-[#6E6E73]">
                  MFA Verified · RBAC Governance & Audit Ledger
                </p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="hidden items-center gap-2 rounded-full border border-black/[0.08] bg-white px-2.5 py-1 sm:flex">
              <UserAvatar
                initials={adminUser.initials}
                color={adminUser.avatarColor}
                size="sm"
                title={adminUser.name}
              />
              <div className="pr-1">
                <div className="text-[12px] font-semibold leading-none text-[#1D1D1F]">
                  {adminUser.name}
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#6E6E73]">
                  {adminUser.email}
                </div>
              </div>
              <RolePill role="admin" />
            </div>
            <SignOutButton
              label="Sign out"
              className="rounded-full border border-black/10 bg-white px-3 py-1.5 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-black/[0.04]"
            />
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="mx-auto flex max-w-[1380px] gap-1 overflow-x-auto px-4 pb-2.5 sm:px-6">
          {tabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition ${
                  active
                    ? "bg-[#1D1D1F] text-white shadow-sm"
                    : "text-[#48484A] hover:bg-black/[0.05] hover:text-[#1D1D1F]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
                {typeof item.badge === "number" && item.badge > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                      active
                        ? "bg-white/20 text-white"
                        : item.id === "requests"
                          ? "bg-amber-500/20 text-amber-800"
                          : "bg-black/[0.07] text-[#48484A]"
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-[1380px] space-y-5 px-4 py-6 sm:px-6">
        {globalNotice && (
          <div
            className={`flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-[13px] ${
              globalNotice.tone === "success"
                ? "border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-900"
                : "border-[#FF3B30]/30 bg-[#FF3B30]/[0.08] text-[#B41E16]"
            }`}
          >
            <span className="font-medium">{globalNotice.text}</span>
            <button
              type="button"
              onClick={() => setGlobalNotice(null)}
              className="rounded-lg p-1 hover:bg-black/[0.06]"
              aria-label="Dismiss notification"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* ================= OVERVIEW TAB ================= */}
        {tab === "overview" && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[19px] font-semibold tracking-[-0.02em]">
                  Platform Governance Overview
                </h2>
                <p className="text-[13px] text-[#6E6E73]">
                  Live Supabase counts across registered accounts, pending credential
                  applications, civic reports, and administrative actions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadOverview()}
                disabled={overviewLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#1D1D1F] shadow-sm transition hover:bg-black/[0.03] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${overviewLoading ? "animate-spin" : ""}`}
                />
                Refresh metrics
              </button>
            </div>

            {overviewError ? (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-5 text-[13px] text-[#C9241B]">
                {overviewError}
              </div>
            ) : overviewLoading && !stats ? (
              <div className="flex items-center gap-2 rounded-2xl bg-white p-8 text-[13px] text-[#6E6E73]">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading Supabase governance metrics...
              </div>
            ) : (
              stats && (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    <StatTile label="Total Users" value={stats.totalUsers} sub={`${stats.activeUsers} active · ${stats.suspendedUsers} suspended`} />
                    <StatTile label="Citizens" value={stats.totalCitizens} sub="Standard reporters" />
                    <StatTile label="Civic Verifiers" value={stats.totalVerifiers} sub="Approved inspectors" />
                    <StatTile label="Govt Officials" value={stats.totalOfficials} sub="Department leads" />
                    <StatTile
                      label="Pending Approvals"
                      value={stats.pendingRoleRequests}
                      highlight={stats.pendingRoleRequests > 0 ? "amber" : undefined}
                      sub="Role requests awaiting review"
                    />
                    <StatTile
                      label="Civic Reports"
                      value={stats.totalCivicReports}
                      sub={`${stats.pendingCivicReports} open · ${stats.resolvedCivicReports} resolved`}
                    />
                  </div>

                  {/* Quick links + Recent Audit Feed */}
                  <div className="grid gap-5 lg:grid-cols-3">
                    <div className="ct-glass rounded-[22px] p-5 lg:col-span-2">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-[14.5px] font-semibold">
                          Recent Administrative Actions
                        </h3>
                        <button
                          type="button"
                          onClick={() => setTab("audit")}
                          className="text-[12px] font-medium text-[#0071E3] hover:underline"
                        >
                          View full audit ledger →
                        </button>
                      </div>
                      {recentActivity.length === 0 ? (
                        <p className="py-6 text-center text-[13px] text-[#6E6E73]">
                          No administrative actions have been logged yet.
                        </p>
                      ) : (
                        <div className="divide-y divide-black/[0.06]">
                          {recentActivity.map((log) => (
                            <div
                              key={log.id}
                              className="flex flex-col gap-1 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                                  <span className="rounded-md bg-black/[0.06] px-2 py-0.5 font-mono text-[11px] font-medium text-[#1D1D1F]">
                                    {log.action}
                                  </span>
                                  <span className="font-medium text-[#1D1D1F]">
                                    {log.targetType}:{log.targetId.slice(0, 14)}
                                  </span>
                                  <span className="text-[#6E6E73]">
                                    by {log.adminName ?? "Admin"}
                                  </span>
                                </div>
                                {log.reason && (
                                  <p className="mt-0.5 truncate text-[12px] text-[#6E6E73]">
                                    Reason: {log.reason}
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 text-[11px] tabular-nums text-[#8E8E93]">
                                {formatDateTime(log.createdAt)}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="ct-glass space-y-3 rounded-[22px] p-5">
                      <h3 className="text-[14.5px] font-semibold">Quick Governance Actions</h3>
                      <p className="text-[12.5px] leading-relaxed text-[#6E6E73]">
                        All role promotions, suspensions, and report moderation updates are
                        executed server-side with mandatory reasons and immutable audit logs.
                      </p>
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setTab("requests")}
                          className="flex w-full items-center justify-between rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-left text-[13px] font-medium transition hover:bg-black/[0.03]"
                        >
                          <span>Review Pending Role Requests</span>
                          <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                            {stats.pendingRoleRequests}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab("users")}
                          className="flex w-full items-center justify-between rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-left text-[13px] font-medium transition hover:bg-black/[0.03]"
                        >
                          <span>Manage User Directory & Status</span>
                          <Users className="h-4 w-4 text-[#6E6E73]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setTab("health")}
                          className="flex w-full items-center justify-between rounded-xl border border-black/10 bg-white px-3.5 py-2.5 text-left text-[13px] font-medium transition hover:bg-black/[0.03]"
                        >
                          <span>Run Supabase & Storage Probes</span>
                          <Database className="h-4 w-4 text-[#6E6E73]" />
                        </button>
                      </div>
                    </div>
                  </div>
                </>
              )
            )}
          </section>
        )}

        {/* ================= USERS TAB ================= */}
        {tab === "users" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  User Directory ({usersTotal})
                </h2>
                <p className="text-[12.5px] text-[#6E6E73]">
                  Inspect registered Supabase profiles, modify roles or departmental assignments,
                  or suspend accounts.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadUsers()}
                disabled={usersLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-black/[0.03]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${usersLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            {/* Filters */}
            <div className="ct-glass grid gap-2.5 rounded-[20px] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
                <input
                  type="search"
                  value={userQuery}
                  onChange={(e) => {
                    setUserPage(1);
                    setUserQuery(e.target.value);
                  }}
                  placeholder="Search name, email, designation..."
                  className="w-full rounded-xl border border-black/10 bg-white py-2 pl-9 pr-3 text-[13px] outline-none focus:border-[#0071E3]"
                />
              </div>
              <select
                value={userRoleFilter}
                onChange={(e) => {
                  setUserPage(1);
                  setUserRoleFilter(e.target.value);
                }}
                aria-label="Filter by role"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
              >
                <option value="all">All roles</option>
                <option value="citizen">Citizen</option>
                <option value="verifier">Civic Verifier</option>
                <option value="official">Government Official</option>
                <option value="admin">Administrator</option>
              </select>
              <select
                value={userStatusFilter}
                onChange={(e) => {
                  setUserPage(1);
                  setUserStatusFilter(e.target.value);
                }}
                aria-label="Filter by account status"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
              </select>
              <select
                value={userDeptFilter}
                onChange={(e) => {
                  setUserPage(1);
                  setUserDeptFilter(e.target.value);
                }}
                aria-label="Filter by department"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
              >
                <option value="all">All departments</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.shortName} ({d.code})
                  </option>
                ))}
              </select>
            </div>

            {usersError && (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-4 text-[13px] text-[#C9241B]">
                {usersError}
              </div>
            )}

            <div className="ct-glass overflow-hidden rounded-[22px]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-[13px]">
                  <thead className="border-b border-black/[0.06] bg-black/[0.02] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E6E73]">
                    <tr>
                      <th className="px-4 py-3">User</th>
                      <th className="px-4 py-3">Role & Dept</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Activity</th>
                      <th className="px-4 py-3">Joined</th>
                      <th className="px-4 py-3 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {usersLoading && users.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-[#6E6E73]">
                          Loading user directory...
                        </td>
                      </tr>
                    ) : users.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-8 text-center text-[#6E6E73]">
                          No registered profiles match the selected filters.
                        </td>
                      </tr>
                    ) : (
                      users.map((u) => (
                        <tr key={u.id} className="hover:bg-black/[0.015]">
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2.5">
                              <UserAvatar
                                initials={u.initials}
                                color={u.avatarColor}
                                size="sm"
                                title={u.name}
                              />
                              <div className="min-w-0">
                                <div className="truncate font-semibold text-[#1D1D1F]">
                                  {u.name}
                                </div>
                                <div className="truncate text-[11.5px] text-[#6E6E73]">
                                  {u.email}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <RolePill role={u.role} />
                              {u.departmentId && (
                                <span className="rounded-md bg-black/[0.05] px-2 py-0.5 text-[11px] text-[#48484A]">
                                  {u.departmentId}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {u.accountStatus === "suspended" ? (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#FF3B30]/30 bg-[#FF3B30]/[0.08] px-2 py-0.5 text-[11px] font-semibold text-[#C9241B]">
                                <UserX className="h-3 w-3" /> Suspended
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/[0.08] px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <UserCheck className="h-3 w-3" /> Active
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[12px] tabular-nums text-[#6E6E73]">
                            {u.reportsFiled} reports · {u.votesCast} votes
                          </td>
                          <td className="px-4 py-3 text-[12px] tabular-nums text-[#6E6E73]">
                            {formatDateTime(u.joinedAt)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void openUserModal(u)}
                              className="rounded-full border border-black/10 bg-white px-3 py-1 text-[12px] font-medium text-[#1D1D1F] transition hover:bg-black/[0.04]"
                            >
                              Manage
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              {userTotalPages > 1 && (
                <div className="flex items-center justify-between border-t border-black/[0.06] px-4 py-2.5 text-[12px] text-[#6E6E73]">
                  <span>
                    Page {userPage} of {userTotalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={userPage <= 1}
                      onClick={() => setUserPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-black/10 px-2.5 py-1 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={userPage >= userTotalPages}
                      onClick={() => setUserPage((p) => p + 1)}
                      className="rounded-lg border border-black/10 px-2.5 py-1 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ================= ROLE APPROVALS TAB ================= */}
        {tab === "requests" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Role Elevation Queue
                </h2>
                <p className="text-[12.5px] text-[#6E6E73]">
                  Review applications for Civic Verifier or Government Official privileges
                  and inspect uploaded credentials before approving.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={reqStatusFilter}
                  onChange={(e) => setReqStatusFilter(e.target.value)}
                  aria-label="Filter role requests"
                  className="rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium outline-none"
                >
                  <option value="pending">Pending review</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="all">All requests</option>
                </select>
                <button
                  type="button"
                  onClick={() => void loadRoleRequests()}
                  disabled={reqLoading}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${reqLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </div>

            {reqError && (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-4 text-[13px] text-[#C9241B]">
                {reqError}
              </div>
            )}

            {reqLoading && roleRequests.length === 0 ? (
              <div className="ct-glass rounded-[22px] p-8 text-center text-[13px] text-[#6E6E73]">
                Loading role requests...
              </div>
            ) : roleRequests.length === 0 ? (
              <div className="ct-glass rounded-[22px] p-8 text-center text-[13px] text-[#6E6E73]">
                No {reqStatusFilter === "all" ? "" : reqStatusFilter} role applications found.
              </div>
            ) : (
              <div className="space-y-3">
                {roleRequests.map((req) => (
                  <div
                    key={req.id}
                    className="ct-glass flex flex-col justify-between gap-4 rounded-[22px] p-5 lg:flex-row lg:items-center"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[14.5px] font-semibold text-[#1D1D1F]">
                          {req.applicantName ?? "Applicant"}
                        </span>
                        <span className="text-[12px] text-[#6E6E73]">
                          {req.applicantEmail}
                        </span>
                        <RolePill role={req.requestedRole} />
                        {req.requestedDepartment && (
                          <span className="rounded-md bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#48484A]">
                            Requested dept: {req.requestedDepartment}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                            req.status === "pending"
                              ? "bg-amber-500/15 text-amber-800"
                              : req.status === "approved"
                                ? "bg-emerald-500/15 text-emerald-700"
                                : "bg-black/[0.06] text-[#48484A]"
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>

                      {req.designation && (
                        <div className="text-[12px] font-medium text-[#48484A]">
                          Designation / Title: {req.designation}
                        </div>
                      )}
                      <p className="text-[13px] leading-relaxed text-[#3A3A3C]">
                        {req.justification}
                      </p>
                      {req.supportingInfo && (
                        <p className="text-[12px] text-[#6E6E73]">
                          Reference: {req.supportingInfo}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-3 pt-1 text-[11.5px] text-[#8E8E93]">
                        <span>Submitted {formatDateTime(req.createdAt)}</span>
                        {req.supportingDocPath && (
                          <button
                            type="button"
                            onClick={() => void downloadSupportingDocument(req.id)}
                            disabled={docLoadingId === req.id}
                            className="inline-flex items-center gap-1 font-medium text-[#0071E3] hover:underline"
                          >
                            <FileDown className="h-3.5 w-3.5" />
                            {docLoadingId === req.id
                              ? "Generating link..."
                              : "View supporting document"}
                          </button>
                        )}
                      </div>
                      {req.decisionNotes && (
                        <div className="rounded-xl border border-black/[0.06] bg-black/[0.025] px-3 py-2 text-[12px] text-[#48484A]">
                          Decision note ({formatDateTime(req.reviewedAt)}):{" "}
                          {req.decisionNotes}
                        </div>
                      )}
                    </div>

                    {req.status === "pending" && (
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openRoleRequestModal(req, "approved")}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#1D1D1F] px-4 py-2 text-[12.5px] font-medium text-white transition hover:bg-black/85"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => openRoleRequestModal(req, "rejected")}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[#FF3B30]/35 bg-white px-4 py-2 text-[12.5px] font-medium text-[#C9241B] transition hover:bg-[#FF3B30]/[0.06]"
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* ================= CIVIC ISSUES MODERATION TAB ================= */}
        {tab === "issues" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Civic Report Moderation & Routing ({issues.length})
                </h2>
                <p className="text-[12.5px] text-[#6E6E73]">
                  Flag spam or duplicates, archive stale records, or reassign municipal
                  departments while preserving optimistic concurrency versions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadIssues()}
                disabled={issuesLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${issuesLoading ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>

            <div className="ct-glass grid gap-2.5 rounded-[20px] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
                <input
                  type="search"
                  value={issueQuery}
                  onChange={(e) => setIssueQuery(e.target.value)}
                  placeholder="Search code, title, location..."
                  className="w-full rounded-xl border border-black/10 bg-white py-2 pl-9 pr-3 text-[13px] outline-none focus:border-[#0071E3]"
                />
              </div>
              <select
                value={issueStatusFilter}
                onChange={(e) => setIssueStatusFilter(e.target.value)}
                aria-label="Filter by workflow status"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none"
              >
                <option value="all">All workflow statuses</option>
                {Object.entries(ISSUE_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              <select
                value={issueDeptFilter}
                onChange={(e) => setIssueDeptFilter(e.target.value)}
                aria-label="Filter by assigned department"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none"
              >
                <option value="all">All departments</option>
                {DEPARTMENTS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.shortName}
                  </option>
                ))}
              </select>
              <select
                value={issueModFilter}
                onChange={(e) => setIssueModFilter(e.target.value)}
                aria-label="Filter by moderation state"
                className="rounded-xl border border-black/10 bg-white px-3 py-2 text-[13px] outline-none"
              >
                <option value="all">All moderation states</option>
                <option value="active">Active</option>
                <option value="flagged">Flagged</option>
                <option value="spam">Spam</option>
                <option value="duplicate">Duplicate</option>
                <option value="archived">Archived</option>
              </select>
            </div>

            {issuesError && (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-4 text-[13px] text-[#C9241B]">
                {issuesError}
              </div>
            )}

            <div className="ct-glass overflow-hidden rounded-[22px]">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-[13px]">
                  <thead className="border-b border-black/[0.06] bg-black/[0.02] text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E6E73]">
                    <tr>
                      <th className="px-4 py-3">Report</th>
                      <th className="px-4 py-3">Category & Dept</th>
                      <th className="px-4 py-3">Workflow</th>
                      <th className="px-4 py-3">Moderation</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05]">
                    {issues.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-[#6E6E73]">
                          {issuesLoading ? "Loading reports..." : "No civic issues match the filters."}
                        </td>
                      </tr>
                    ) : (
                      issues.map((issue) => {
                        const modStatus: IssueModerationStatus =
                          issue.moderation?.status ?? "active";
                        return (
                          <tr key={issue.id} className="hover:bg-black/[0.015]">
                            <td className="px-4 py-3">
                              <div className="font-mono text-[11px] font-semibold text-[#0071E3]">
                                {issue.code}
                              </div>
                              <div className="font-medium text-[#1D1D1F]">
                                {issue.title}
                              </div>
                              <div className="text-[11.5px] text-[#6E6E73]">
                                {issue.location}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="text-[12.5px] font-medium">
                                {CATEGORY_LABELS[issue.category]}
                              </div>
                              <div className="text-[11.5px] text-[#6E6E73]">
                                {issue.computedDepartmentId}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <span className="rounded-md bg-black/[0.05] px-2 py-0.5 text-[11.5px] font-medium">
                                {ISSUE_STATUS_LABELS[issue.status]}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold uppercase ${MOD_BADGE_STYLES[modStatus]}`}
                              >
                                {modStatus}
                              </span>
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center gap-2">
                                <Link
                                  href={`/civic-issues/${issue.id}`}
                                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0071E3] hover:underline"
                                >
                                  Open <ExternalLink className="h-3 w-3" />
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => openIssueModal(issue)}
                                  className="rounded-full border border-black/10 bg-white px-3 py-1 text-[12px] font-medium hover:bg-black/[0.04]"
                                >
                                  Moderate
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        )}

        {/* ================= AUDIT LOGS TAB ================= */}
        {tab === "audit" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Immutable Audit Ledger ({auditTotal})
                </h2>
                <p className="text-[12.5px] text-[#6E6E73]">
                  Append-only records of every role transition, account suspension, role
                  request review, and issue moderation action.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex items-center">
                  <Filter className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#8E8E93]" />
                  <select
                    value={auditActionFilter}
                    onChange={(e) => {
                      setAuditPage(1);
                      setAuditActionFilter(e.target.value);
                    }}
                    aria-label="Filter audit logs by action"
                    className="rounded-full border border-black/10 bg-white py-1.5 pl-8 pr-3 text-[12px] font-medium outline-none"
                  >
                    <option value="all">All action types</option>
                    <option value="user_role_updated">user_role_updated</option>
                    <option value="user_suspended">user_suspended</option>
                    <option value="user_reactivated">user_reactivated</option>
                    <option value="role_request_approved">role_request_approved</option>
                    <option value="role_request_rejected">role_request_rejected</option>
                    <option value="issue_moderated">issue_moderated</option>
                    <option value="admin_password_login">admin_password_login</option>
                    <option value="admin_mfa_enrolled">admin_mfa_enrolled</option>
                    <option value="admin_mfa_verified">admin_mfa_verified</option>
                    <option value="admin_bootstrapped">admin_bootstrapped</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs()}
                  disabled={auditLoading}
                  className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? "animate-spin" : ""}`} />
                  Refresh
                </button>
              </div>
            </div>

            {auditError && (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-4 text-[13px] text-[#C9241B]">
                {auditError}
              </div>
            )}

            <div className="ct-glass overflow-hidden rounded-[22px]">
              <div className="divide-y divide-black/[0.06]">
                {auditLogs.length === 0 ? (
                  <div className="p-8 text-center text-[13px] text-[#6E6E73]">
                    {auditLoading ? "Loading audit ledger..." : "No audit entries recorded."}
                  </div>
                ) : (
                  auditLogs.map((entry) => (
                    <div key={entry.id} className="space-y-1.5 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
                          <span className="rounded-md bg-[#1D1D1F] px-2 py-0.5 font-mono text-[11px] font-medium text-white">
                            {entry.action}
                          </span>
                          <span className="font-semibold text-[#1D1D1F]">
                            {entry.adminName ?? entry.adminId}
                          </span>
                          <span className="text-[#6E6E73]">
                            → {entry.targetType} ({entry.targetId})
                          </span>
                        </div>
                        <span className="text-[11.5px] tabular-nums text-[#8E8E93]">
                          {formatDateTime(entry.createdAt)}
                        </span>
                      </div>
                      {entry.reason && (
                        <p className="text-[12.5px] text-[#3A3A3C]">
                          <strong className="font-medium text-[#1D1D1F]">Reason:</strong>{" "}
                          {entry.reason}
                        </p>
                      )}
                      {(entry.previousValues || entry.newValues) && (
                        <div className="grid gap-2 pt-1 text-[11px] font-mono sm:grid-cols-2">
                          <pre className="overflow-x-auto rounded-xl bg-black/[0.03] p-2 text-[#6E6E73]">
                            prev: {JSON.stringify(entry.previousValues ?? {})}
                          </pre>
                          <pre className="overflow-x-auto rounded-xl bg-[#0071E3]/[0.05] p-2 text-[#0059B8]">
                            next: {JSON.stringify(entry.newValues ?? {})}
                          </pre>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              {auditTotalPages > 1 && (
                <div className="flex items-center justify-between border-t border-black/[0.06] px-4 py-2.5 text-[12px] text-[#6E6E73]">
                  <span>
                    Page {auditPage} of {auditTotalPages}
                  </span>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={auditPage <= 1}
                      onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-black/10 px-2.5 py-1 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={auditPage >= auditTotalPages}
                      onClick={() => setAuditPage((p) => p + 1)}
                      className="rounded-lg border border-black/10 px-2.5 py-1 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </div>
          </section>
        )}

        {/* ================= SYSTEM HEALTH TAB ================= */}
        {tab === "health" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-[18px] font-semibold tracking-[-0.02em]">
                  Supabase & Infrastructure Health Probes
                </h2>
                <p className="text-[12.5px] text-[#6E6E73]">
                  Live connectivity checks across Postgres schema tables, Auth service,
                  app_state versions, and Storage buckets.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadHealth()}
                disabled={healthLoading}
                className="inline-flex items-center gap-1.5 rounded-full border border-black/10 bg-white px-3.5 py-1.5 text-[12px] font-medium"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${healthLoading ? "animate-spin" : ""}`} />
                Re-run Probes
              </button>
            </div>

            {healthError && (
              <div className="rounded-2xl border border-[#FF3B30]/25 bg-white p-4 text-[13px] text-[#C9241B]">
                {healthError}
              </div>
            )}

            {healthData && (
              <div className="space-y-4">
                <div className="ct-glass flex flex-wrap items-center justify-between gap-3 rounded-[22px] p-5">
                  <div className="flex items-center gap-3">
                    {healthData.status === "healthy" ? (
                      <CheckCircle2 className="h-6 w-6 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="h-6 w-6 text-amber-600" />
                    )}
                    <div>
                      <div className="text-[15px] font-semibold">
                        Overall status:{" "}
                        <span className="uppercase">{healthData.status}</span>
                      </div>
                      <div className="text-[12px] text-[#6E6E73]">
                        Last probed: {formatDateTime(healthData.checkedAt)}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 text-[11.5px]">
                    <ConfigBadge
                      ok={healthData.configuration.supabaseUrlConfigured}
                      label="SUPABASE_URL"
                    />
                    <ConfigBadge
                      ok={healthData.configuration.supabasePublicKeyConfigured}
                      label="ANON / PUBLISHABLE KEY"
                    />
                    <ConfigBadge
                      ok={healthData.configuration.supabaseServiceKeyConfigured}
                      label="SERVICE ROLE KEY"
                    />
                  </div>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {healthData.probes.map((probe) => (
                    <div
                      key={probe.name}
                      className="ct-glass flex items-start justify-between gap-3 rounded-[20px] p-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-[13.5px] font-semibold">
                          <span
                            className={`h-2 w-2 rounded-full ${
                              probe.ok ? "bg-emerald-500" : "bg-[#FF3B30]"
                            }`}
                          />
                          {probe.name}
                        </div>
                        <p className="text-[12.5px] text-[#6E6E73]">{probe.detail}</p>
                      </div>
                      {typeof probe.latencyMs === "number" && (
                        <span className="shrink-0 rounded-md bg-black/[0.05] px-2 py-0.5 font-mono text-[11px] tabular-nums text-[#48484A]">
                          {probe.latencyMs}ms
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* ================= USER GOVERNANCE MODAL ================= */}
      {selectedUser && (
        <ModalShell
          title={`Manage User: ${selectedUser.name}`}
          subtitle={selectedUser.email}
          onClose={() => setSelectedUser(null)}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Assigned Role</span>
                <select
                  value={editUserRole}
                  onChange={(e) => setEditUserRole(e.target.value as UserRole)}
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] text-[#1D1D1F] outline-none focus:border-[#0071E3]"
                >
                  <option value="citizen">Citizen</option>
                  <option value="verifier">Civic Verifier</option>
                  <option value="official">Government Official</option>
                  <option value="admin" disabled={selectedUser.role !== "admin"}>
                    Administrator (CLI bootstrap only)
                  </option>
                </select>
              </label>

              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Account Status</span>
                <select
                  value={editUserStatus}
                  onChange={(e) =>
                    setEditUserStatus(e.target.value as AccountStatus)
                  }
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] text-[#1D1D1F] outline-none focus:border-[#0071E3]"
                >
                  <option value="active">Active</option>
                  <option value="suspended">Suspended (blocks all mutations)</option>
                </select>
              </label>
            </div>

            {editUserRole === "official" && (
              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Department Assignment</span>
                <select
                  value={editUserDept}
                  onChange={(e) => setEditUserDept(e.target.value)}
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] text-[#1D1D1F] outline-none focus:border-[#0071E3]"
                >
                  <option value="">Select municipal department...</option>
                  {DEPARTMENTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.shortName} ({d.code})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
              <span>Audit Reason (required)</span>
              <textarea
                rows={3}
                value={editUserReason}
                onChange={(e) => setEditUserReason(e.target.value)}
                placeholder="State why this role, department, or status update is being performed..."
                className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] text-[#1D1D1F] outline-none focus:border-[#0071E3]"
              />
            </label>

            {selectedUserRequests.length > 0 && (
              <div className="space-y-1.5 rounded-xl border border-black/[0.07] bg-black/[0.025] p-3">
                <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E6E73]">
                  User Role Request History
                </div>
                {selectedUserRequests.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between text-[12px] text-[#3A3A3C]"
                  >
                    <span>
                      {USER_ROLE_LABELS[r.requestedRole]} ({r.status})
                    </span>
                    <span className="text-[11px] text-[#8E8E93]">
                      {formatDateTime(r.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {editUserStatus === "suspended" && (
              <div className="flex items-start gap-2 rounded-xl border border-[#FF3B30]/30 bg-[#FF3B30]/[0.07] px-3 py-2 text-[12px] text-[#B41E16]">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Suspending an account immediately blocks sign-in privilege checks,
                  report submission, votes, and administrative API access.
                </span>
              </div>
            )}

            {userModalError && (
              <p className="text-[12.5px] font-medium text-[#C9241B]">
                {userModalError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="rounded-full border border-black/10 px-4 py-2 text-[12.5px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={userModalBusy}
                onClick={() => void submitUserUpdate()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1D1D1F] px-5 py-2 text-[12.5px] font-medium text-white disabled:opacity-60"
              >
                {userModalBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Save & Log Action
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ================= ROLE REQUEST DECISION MODAL ================= */}
      {selectedRequest && (
        <ModalShell
          title={`${decisionChoice === "approved" ? "Approve" : "Reject"} Role Application`}
          subtitle={`${selectedRequest.applicantName ?? "Applicant"} → ${USER_ROLE_LABELS[selectedRequest.requestedRole]}`}
          onClose={() => setSelectedRequest(null)}
        >
          <div className="space-y-4">
            {decisionChoice === "approved" &&
              selectedRequest.requestedRole === "official" && (
                <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                  <span>Assign Municipal Department</span>
                  <select
                    value={decisionDept}
                    onChange={(e) => setDecisionDept(e.target.value)}
                    className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
                  >
                    {DEPARTMENTS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.shortName} ({d.code})
                      </option>
                    ))}
                  </select>
                </label>
              )}

            <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
              <span>Decision Rationale (recorded permanently)</span>
              <textarea
                rows={3}
                value={decisionNotes}
                onChange={(e) => setDecisionNotes(e.target.value)}
                placeholder={
                  decisionChoice === "approved"
                    ? "Confirm verification of credentials / department appointment..."
                    : "Explain why verification criteria were not satisfied..."
                }
                className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
              />
            </label>

            {reqModalError && (
              <p className="text-[12.5px] font-medium text-[#C9241B]">
                {reqModalError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedRequest(null)}
                className="rounded-full border border-black/10 px-4 py-2 text-[12.5px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={reqModalBusy}
                onClick={() => void submitRoleRequestDecision()}
                className={`inline-flex items-center gap-1.5 rounded-full px-5 py-2 text-[12.5px] font-medium text-white disabled:opacity-60 ${
                  decisionChoice === "approved" ? "bg-[#1D1D1F]" : "bg-[#C9241B]"
                }`}
              >
                {reqModalBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm {decisionChoice === "approved" ? "Approval" : "Rejection"}
              </button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* ================= ISSUE MODERATION MODAL ================= */}
      {selectedIssue && (
        <ModalShell
          title={`Moderate Report ${selectedIssue.code}`}
          subtitle={selectedIssue.title}
          onClose={() => setSelectedIssue(null)}
        >
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Moderation Status</span>
                <select
                  value={editIssueMod}
                  onChange={(e) =>
                    setEditIssueMod(e.target.value as IssueModerationStatus)
                  }
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
                >
                  <option value="active">Active (public)</option>
                  <option value="flagged">Flagged for inspection</option>
                  <option value="duplicate">Duplicate report</option>
                  <option value="spam">Spam / invalid submission</option>
                  <option value="archived">Archived</option>
                </select>
              </label>

              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Department Routing</span>
                <select
                  value={editIssueDept}
                  onChange={(e) => setEditIssueDept(e.target.value)}
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
                >
                  {DEPARTMENTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.shortName} ({d.code})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {editIssueMod === "duplicate" && (
              <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
                <span>Original / Canonical Issue ID (optional)</span>
                <input
                  type="text"
                  value={editIssueDupOf}
                  onChange={(e) => setEditIssueDupOf(e.target.value)}
                  placeholder="e.g. ISS-004"
                  className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
                />
              </label>
            )}

            <label className="block space-y-1 text-[12px] font-medium text-[#48484A]">
              <span>Moderation Rationale (required)</span>
              <textarea
                rows={3}
                value={editIssueReason}
                onChange={(e) => setEditIssueReason(e.target.value)}
                placeholder="Document reason for flagging, routing, or archiving..."
                className="w-full rounded-xl border border-black/15 bg-white px-3 py-2 text-[13px] outline-none focus:border-[#0071E3]"
              />
            </label>

            {issueModalError && (
              <p className="text-[12.5px] font-medium text-[#C9241B]">
                {issueModalError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSelectedIssue(null)}
                className="rounded-full border border-black/10 px-4 py-2 text-[12.5px] font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={issueModalBusy}
                onClick={() => void submitIssueModeration()}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#1D1D1F] px-5 py-2 text-[12.5px] font-medium text-white disabled:opacity-60"
              >
                {issueModalBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Apply Moderation
              </button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}

function StatTile({
  label,
  value,
  sub,
  highlight,
}: {
  label: string;
  value: number;
  sub: string;
  highlight?: "amber";
}) {
  return (
    <div
      className={`ct-glass rounded-[20px] p-4 ${
        highlight === "amber" ? "ring-1 ring-amber-500/35" : ""
      }`}
    >
      <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#6E6E73]">
        {label}
      </div>
      <div className="mt-1 text-[26px] font-semibold leading-none tracking-[-0.03em] tabular-nums text-[#1D1D1F]">
        {value}
      </div>
      <div className="mt-1.5 text-[11px] text-[#8E8E93]">{sub}</div>
    </div>
  );
}

function ConfigBadge({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10.5px] font-semibold ${
        ok
          ? "border-emerald-500/25 bg-emerald-500/[0.08] text-emerald-700"
          : "border-[#FF3B30]/30 bg-[#FF3B30]/[0.08] text-[#C9241B]"
      }`}
    >
      {ok ? "✓" : "✕"} {label}
    </span>
  );
}

function ModalShell({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: string;
  subtitle: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-[540px] rounded-[26px] border border-black/10 bg-white p-6 shadow-2xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h3 className="text-[16.5px] font-semibold tracking-[-0.015em] text-[#1D1D1F]">
              {title}
            </h3>
            <p className="text-[12.5px] text-[#6E6E73]">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-full p-1.5 text-[#6E6E73] transition hover:bg-black/[0.05] hover:text-[#1D1D1F]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
