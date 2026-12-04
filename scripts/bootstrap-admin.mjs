#!/usr/bin/env node
/**
 * CITYTRACE — Secure First-Admin Bootstrap CLI
 *
 * Promotes an existing, email-verified Supabase Auth user into the first
 * Administrator account and records an immutable entry in `admin_audit_logs`.
 *
 * Usage:
 *   node scripts/bootstrap-admin.mjs --email admin@example.com --reason "Initial administrator assignment"
 *   node scripts/bootstrap-admin.mjs --email admin@example.com --create --password "<StrongPass>"
 *
 * Requirements:
 *   - `SUPABASE_URL` (or `NEXT_PUBLIC_SUPABASE_URL`)
 *   - `SUPABASE_SERVICE_ROLE_KEY`
 *   - Migrations `202612040001` through `202612040004` must already be applied.
 *   - Never hardcodes credentials or ships default admin passwords.
 */

import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

function loadDotEnvIfPresent(filename) {
  const full = path.join(process.cwd(), filename);
  if (!fs.existsSync(full)) return;
  const content = fs.readFileSync(full, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

function parseArgs(argv) {
  const args = {
    email: "",
    name: "",
    password: "",
    create: false,
    reason: "Initial production administrator bootstrap via CLI",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--email") args.email = (argv[++i] ?? "").trim().toLowerCase();
    else if (token === "--name") args.name = (argv[++i] ?? "").trim();
    else if (token === "--password") args.password = argv[++i] ?? "";
    else if (token === "--reason") args.reason = (argv[++i] ?? "").trim();
    else if (token === "--create") args.create = true;
  }
  return args;
}

async function findAuthUserByEmail(supabase, email) {
  let page = 1;
  while (page <= 20) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: 100,
    });
    if (error) throw new Error(`listUsers failed: ${error.message}`);
    const match = (data?.users ?? []).find(
      (u) => (u.email ?? "").toLowerCase() === email
    );
    if (match) return match;
    if (!data?.users || data.users.length < 100) break;
    page += 1;
  }
  return null;
}

async function main() {
  loadDotEnvIfPresent(".env.local");
  loadDotEnvIfPresent(".env");

  const args = parseArgs(process.argv.slice(2));
  if (!args.email || !args.email.includes("@")) {
    console.error(
      "Usage: node scripts/bootstrap-admin.mjs --email <verified-user@domain> [--reason <text>] [--create --password <strong-password>]"
    );
    process.exit(1);
  }

  const supabaseUrl =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";

  if (!supabaseUrl || !serviceRoleKey) {
    console.error(
      "Missing SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) or SUPABASE_SERVICE_ROLE_KEY in environment."
    );
    process.exit(1);
  }

  const admin = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Ensure profiles table exists before promoting
  const { error: schemaCheckErr } = await admin
    .from("profiles")
    .select("id", { count: "exact", head: true });
  if (schemaCheckErr) {
    console.error(
      `Schema check failed (${schemaCheckErr.message}). Apply supabase/migrations_consolidated.sql first.`
    );
    process.exit(1);
  }

  let authUser = await findAuthUserByEmail(admin, args.email);

  if (!authUser) {
    if (!args.create) {
      console.error(
        `No Supabase Auth user found for "${args.email}". Register through /register (and verify email) or pass --create --password "<StrongPass>" to create one explicitly.`
      );
      process.exit(1);
    }
    if (args.password.length < 12) {
      console.error(
        "Password passed with --create must be at least 12 characters long."
      );
      process.exit(1);
    }
    const { data, error } = await admin.auth.admin.createUser({
      email: args.email,
      password: args.password,
      email_confirm: true,
      user_metadata: {
        full_name: args.name || args.email.split("@")[0],
        sector_id: "SEC-01",
      },
    });
    if (error || !data?.user) {
      console.error(`Failed to create auth user: ${error?.message ?? "unknown"}`);
      process.exit(1);
    }
    authUser = data.user;
    console.log(`Created verified auth user ${authUser.id} (${args.email}).`);
  }

  if (!authUser.email_confirmed_at) {
    console.error(
      `Refusing to promote "${args.email}" because their email address is not yet verified in Supabase Auth.`
    );
    process.exit(1);
  }

  const fullName =
    args.name ||
    (typeof authUser.user_metadata?.full_name === "string" &&
    authUser.user_metadata.full_name.trim()
      ? authUser.user_metadata.full_name.trim()
      : args.email.split("@")[0]);

  const { data: existingProfile } = await admin
    .from("profiles")
    .select("role, account_status, department")
    .eq("id", authUser.id)
    .maybeSingle();

  const { error: upsertErr } = await admin.from("profiles").upsert(
    {
      id: authUser.id,
      email: args.email,
      full_name: fullName,
      role: "admin",
      department: null,
      account_status: "active",
      sector_id:
        typeof authUser.user_metadata?.sector_id === "string"
          ? authUser.user_metadata.sector_id
          : "SEC-01",
    },
    { onConflict: "id" }
  );

  if (upsertErr) {
    console.error(`Failed to update profile row: ${upsertErr.message}`);
    process.exit(1);
  }

  const { error: logErr } = await admin.from("admin_audit_logs").insert({
    admin_id: authUser.id,
    action: "admin_bootstrapped",
    target_type: "profile",
    target_id: authUser.id,
    previous_values: existingProfile ?? {},
    new_values: { role: "admin", account_status: "active" },
    reason: args.reason,
  });

  if (logErr) {
    console.warn(`Profile promoted, but audit log insert warned: ${logErr.message}`);
  }

  console.log("------------------------------------------------------------");
  console.log(`Promoted "${args.email}" (${authUser.id}) to role: admin`);
  console.log("Next step: Sign in at /admin/login and enroll TOTP MFA.");
  console.log("------------------------------------------------------------");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
