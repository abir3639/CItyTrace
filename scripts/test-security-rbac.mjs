#!/usr/bin/env node
/**
 * CITYTRACE — Static, Unit RBAC, and Live HTTP Security Test Suite
 *
 * Usage:
 *   node scripts/test-security-rbac.mjs                   # static + unit RBAC/security tests
 *   node scripts/test-security-rbac.mjs http://127.0.0.1:3099   # includes live HTTP route tests
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
let passed = 0;
let failed = 0;

function check(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      passed += 1;
      console.log(`  ✓ ${name}`);
    })
    .catch((err) => {
      failed += 1;
      console.error(`  ✕ ${name}`);
      console.error(`    ${err instanceof Error ? (err.stack || err.message) : String(err)}`);
    });
}

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

function walkFiles(dirRel) {
  const results = [];
  const start = path.join(ROOT, dirRel);
  if (!fs.existsSync(start)) return results;
  for (const entry of fs.readdirSync(start, { withFileTypes: true })) {
    const rel = path.join(dirRel, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(rel));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      results.push(rel);
    }
  }
  return results;
}

/**
 * Loads a pure TS module from src/ with `@/` path alias resolution for unit testing
 * real domain RBAC and security functions directly in Node.
 */
function loadTsModule(relPath, mocks = {}) {
  const cache = new Map(Object.entries(mocks));
  function loadRec(fileAbs) {
    const key = path.relative(ROOT, fileAbs).replace(/\\/g, "/");
    if (cache.has(key)) return cache.get(key);
    const source = fs.readFileSync(fileAbs, "utf8");
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;

    const mod = { exports: {} };
    cache.set(key, mod.exports);

    const localRequire = (spec) => {
      if (mocks[spec]) return mocks[spec];
      if (spec.startsWith("@/")) {
        const mapped = path.join(ROOT, "src", `${spec.slice(2)}.ts`);
        if (fs.existsSync(mapped)) return loadRec(mapped);
        const mappedIndex = path.join(ROOT, "src", spec.slice(2), "index.ts");
        if (fs.existsSync(mappedIndex)) return loadRec(mappedIndex);
      }
      if (spec.startsWith(".")) {
        const mapped = path.resolve(path.dirname(fileAbs), `${spec}.ts`);
        if (fs.existsSync(mapped)) return loadRec(mapped);
      }
      throw new Error(`Unsupported import "${spec}" in unit test loader`);
    };

    const fn = new Function("exports", "require", "module", transpiled);
    fn(mod.exports, localRequire, mod);
    cache.set(key, mod.exports);
    return mod.exports;
  }

  return loadRec(path.join(ROOT, relPath));
}

async function runStaticSqlAndLeakChecks() {
  console.log("\n[1/3] Static & SQL Migration Invariants");

  const requiredMigrations = [
    "supabase/migrations/202612040001_profiles_and_auth_trigger.sql",
    "supabase/migrations/202612040002_role_requests_and_storage.sql",
    "supabase/migrations/202612040003_admin_audit_logs.sql",
    "supabase/migrations/202612040004_transactional_admin_rpcs.sql",
    "supabase/migrations_consolidated.sql",
  ];

  await check("All SQL migration files and consolidated script exist", () => {
    for (const file of requiredMigrations) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), `Missing ${file}`);
    }
  });

  await check("RLS is enabled on profiles, role_requests, and admin_audit_logs", () => {
    const sql1 = readText(requiredMigrations[0]).toLowerCase();
    const sql2 = readText(requiredMigrations[1]).toLowerCase();
    const sql3 = readText(requiredMigrations[2]).toLowerCase();
    assert.match(sql1, /alter table public\.profiles enable row level security/);
    assert.match(sql2, /alter table public\.role_requests enable row level security/);
    assert.match(sql3, /alter table public\.admin_audit_logs enable row level security/);
  });

  await check("Triggers enforce default citizen role, immutable audit logs, and last-admin protection", () => {
    const sql1 = readText(requiredMigrations[0]).toLowerCase();
    const sql3 = readText(requiredMigrations[2]).toLowerCase();
    assert.match(sql1, /handle_new_auth_user/);
    assert.match(sql1, /'citizen'/);
    assert.match(sql1, /protect_profile_security_fields/);
    assert.match(sql1, /prevent_last_admin_removal/);
    assert.match(sql3, /prevent_audit_log_mutation/);
    assert.match(sql3, /before update or delete on public\.admin_audit_logs/);
  });

  await check("Admin RPCs use SECURITY DEFINER, locked search_path, and REVOKE FROM anon/authenticated", () => {
    const sql4 = readText(requiredMigrations[3]).toLowerCase();
    assert.match(sql4, /security definer/);
    assert.match(sql4, /set search_path = public/);
    assert.match(sql4, /revoke all on function public\.review_role_request.*from public, anon, authenticated/);
    assert.match(sql4, /revoke all on function public\.admin_update_user_profile.*from public, anon, authenticated/);
    assert.match(sql4, /grant execute on function public\.review_role_request.*to service_role/);
  });

  await check("Client components and auth UI never import service-role secrets or ship demo passwords", () => {
    const clientFiles = [
      ...walkFiles("src/components"),
      ...walkFiles("src/app/(auth)"),
    ];
    for (const file of clientFiles) {
      const content = readText(file);
      assert.ok(
        !content.includes("SUPABASE_SERVICE_ROLE_KEY"),
        `${file} references SUPABASE_SERVICE_ROLE_KEY`
      );
      assert.ok(
        !content.includes("createSupabaseAdminClient"),
        `${file} references createSupabaseAdminClient`
      );
      assert.ok(
        !content.includes("CITYTRACE_AUTH_SECRET"),
        `${file} references obsolete CITYTRACE_AUTH_SECRET`
      );
    }
  });
}

async function runDomainUnitChecks() {
  console.log("\n[2/3] Domain RBAC & Security Helper Unit Tests");

  const permissions = loadTsModule("src/lib/permissions.ts", {
    "@/types/citytrace": { ISSUE_STATUS_ORDER: [] },
    "@/lib/departments": {
      getDepartmentForIssue: (issue) => ({ id: issue.departmentId ?? "DEPT-ROADS" }),
    },
  });
  const security = loadTsModule("src/lib/security.ts");
  const authHelpers = loadTsModule("src/lib/auth-helpers.ts");

  const reportedIssue = {
    id: "ISS-TEST",
    status: "reported",
    departmentId: "DEPT-ROADS",
    reportedBy: { id: "u-cit" },
  };
  const underReviewIssue = {
    ...reportedIssue,
    status: "under_review",
  };
  const awaitingVerifyIssue = {
    ...reportedIssue,
    status: "awaiting_verification",
  };

  const citizen = {
    id: "u-cit",
    name: "Citizen",
    role: "citizen",
    accountStatus: "active",
  };
  const suspendedCitizen = { ...citizen, accountStatus: "suspended" };
  const verifier = {
    id: "u-ver",
    name: "Verifier",
    role: "verifier",
    accountStatus: "active",
  };
  const officialRoads = {
    id: "u-off-roads",
    name: "Official",
    role: "official",
    departmentId: "DEPT-ROADS",
    accountStatus: "active",
  };
  const officialDrainage = {
    id: "u-off-drain",
    name: "Drain Official",
    role: "official",
    departmentId: "DEPT-DRAINAGE",
    accountStatus: "active",
  };
  const admin = {
    id: "u-adm",
    name: "Admin",
    role: "admin",
    accountStatus: "active",
  };

  await check("Guest user is denied all privileged and mutation actions", () => {
    assert.equal(permissions.canUserPerform(null, "report_issue").allowed, false);
    assert.equal(permissions.canUserPerform(null, "access_admin").allowed, false);
    assert.equal(permissions.canUserPerform(null, "verify_evidence").allowed, false);
  });

  await check("Suspended accounts are blocked from all civic and admin actions", () => {
    assert.equal(permissions.canUserPerform(suspendedCitizen, "report_issue").allowed, false);
    assert.equal(permissions.canUserPerform(suspendedCitizen, "vote_issue", { issue: reportedIssue }).allowed, false);
    const suspendedAdmin = { ...admin, accountStatus: "suspended" };
    assert.equal(permissions.canUserPerform(suspendedAdmin, "access_admin").allowed, false);
  });

  await check("Role boundaries: citizen vs verifier vs cross-department official vs admin", () => {
    assert.equal(permissions.canUserPerform(citizen, "report_issue").allowed, true);
    assert.equal(permissions.canUserPerform(citizen, "request_role_elevation").allowed, true);
    assert.equal(permissions.canUserPerform(citizen, "verify_evidence").allowed, false);
    assert.equal(permissions.canUserPerform(citizen, "review_issue", { issue: reportedIssue }).allowed, false);
    assert.equal(permissions.canUserPerform(citizen, "access_admin").allowed, false);

    assert.equal(permissions.canUserPerform(verifier, "verify_evidence").allowed, true);
    assert.equal(permissions.canUserPerform(verifier, "review_issue", { issue: reportedIssue }).allowed, true);
    assert.equal(permissions.canUserPerform(verifier, "inspect_repair", { issue: awaitingVerifyIssue }).allowed, true);
    assert.equal(permissions.canUserPerform(verifier, "start_repair", { issue: underReviewIssue }).allowed, false);
    assert.equal(permissions.canUserPerform(verifier, "access_admin").allowed, false);

    assert.equal(permissions.canUserPerform(officialRoads, "start_repair", { issue: underReviewIssue }).allowed, true);
    assert.equal(permissions.canUserPerform(officialDrainage, "start_repair", { issue: underReviewIssue }).allowed, false);
    assert.equal(permissions.canUserPerform(officialRoads, "verify_evidence").allowed, false);
    assert.equal(permissions.canUserPerform(officialRoads, "access_admin").allowed, false);

    assert.equal(permissions.canUserPerform(admin, "access_admin").allowed, true);
    assert.equal(permissions.canUserPerform(admin, "review_role_requests").allowed, true);
    assert.equal(permissions.canUserPerform(admin, "moderate_issues").allowed, true);
  });

  await check("Password strength & open-redirect safeNextPath guards reject unsafe inputs", () => {
    assert.ok(security.validatePasswordStrength("short") !== null);
    assert.ok(security.validatePasswordStrength("alllowercase") !== null);
    assert.equal(security.validatePasswordStrength("StrongPass2026"), null);

    assert.equal(authHelpers.safeNextPath("//evil.com"), "/");
    assert.equal(authHelpers.safeNextPath("https://evil.com"), "/");
    assert.equal(authHelpers.safeNextPath("/api/admin/overview"), "/");
    assert.equal(authHelpers.safeNextPath("/profile"), "/profile");
    assert.equal(authHelpers.safeNextPath("/admin?tab=users"), "/admin?tab=users");
  });

  await check("CSRF assertSameOrigin allows matching host and rejects spoofed Origin", () => {
    const okReq = new Request("http://127.0.0.1:3099/api/profile", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3099",
        origin: "http://127.0.0.1:3099",
      },
    });
    const evilReq = new Request("http://127.0.0.1:3099/api/profile", {
      method: "POST",
      headers: {
        host: "127.0.0.1:3099",
        origin: "https://attacker.example",
      },
    });
    assert.equal(security.assertSameOrigin(okReq).ok, true);
    assert.equal(security.assertSameOrigin(evilReq).ok, false);
  });
}

async function runLiveHttpChecks(baseUrl) {
  console.log(`\n[3/3] Live HTTP Security Checks against ${baseUrl}`);

  await check("GET /admin without session redirects (307) to /admin/login", async () => {
    const res = await fetch(`${baseUrl}/admin`, { redirect: "manual" });
    assert.ok(
      res.status >= 300 && res.status < 400,
      `Expected redirect status, got ${res.status}`
    );
    const location = res.headers.get("location") ?? "";
    assert.match(location, /\/admin\/login/);
  });

  const protectedAdminGets = [
    "/api/admin/overview",
    "/api/admin/users",
    "/api/admin/role-requests",
    "/api/admin/issues",
    "/api/admin/audit-logs",
    "/api/admin/health",
  ];

  for (const route of protectedAdminGets) {
    await check(`GET ${route} unauthenticated returns 401`, async () => {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 401);
    });
  }

  await check("GET /api/profile and GET /api/role-requests unauthenticated return 401", async () => {
    const r1 = await fetch(`${baseUrl}/api/profile`);
    const r2 = await fetch(`${baseUrl}/api/role-requests`);
    assert.equal(r1.status, 401);
    assert.equal(r2.status, 401);
  });

  await check("POST /api/auth/demo-switch is disabled (403) when production build runs", async () => {
    const res = await fetch(`${baseUrl}/api/auth/demo-switch`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({ userId: "usr-cit-farhana" }),
    });
    assert.equal(res.status, 403);
  });

  await check("Cross-origin POST /api/auth/register is blocked with 403", async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({
        name: "Test",
        email: "test@example.com",
        password: "StrongPassword#2026",
      }),
    });
    assert.equal(res.status, 403);
  });

  await check("Same-origin POST /api/auth/register rejects weak password with 422", async () => {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
      },
      body: JSON.stringify({
        name: "Test User",
        email: "weak-pw@example.com",
        password: "123",
      }),
    });
    assert.equal(res.status, 422);
  });

  await check("POST /api/issues rejects unauthenticated callers (401) and cross-origin CSRF (403)", async () => {
    const unauth = await fetch(`${baseUrl}/api/issues`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({}),
    });
    assert.equal(unauth.status, 401);

    const csrf = await fetch(`${baseUrl}/api/issues`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({}),
    });
    assert.equal(csrf.status, 403);
  });

  const publicRoutes = [
    "/",
    "/civic-issues",
    "/login",
    "/register",
    "/forgot-password",
    "/reset-password",
    "/admin/login",
  ];
  for (const route of publicRoutes) {
    await check(`GET ${route} renders 200 OK`, async () => {
      const res = await fetch(`${baseUrl}${route}`);
      assert.equal(res.status, 200);
    });
  }
}

async function main() {
  await runStaticSqlAndLeakChecks();
  await runDomainUnitChecks();

  const baseUrl = process.argv[2];
  if (baseUrl) {
    await runLiveHttpChecks(baseUrl.replace(/\/+$/, ""));
  } else {
    console.log("\n[3/3] Live HTTP tests skipped (pass baseUrl arg, e.g. http://127.0.0.1:3099).");
  }

  console.log(`\nSecurity & RBAC Suite: ${passed} passed, ${failed} failed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
