import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isProductionRuntime } from "./supabase/config";
import { createSupabaseAdminClient } from "./supabase/server";

/**
 * Runtime state persistence.
 *
 * Authoritative runtime stores (`issues`, `governance`) live in the Supabase
 * `app_state` table with optimistic version locking (`version = version + 1`).
 *
 * Production hardening:
 * - Never silently falls back to OS temp JSON files in production (`NODE_ENV=production` or `VERCEL=1`).
 * - If Supabase credentials are missing or unreachable in production, throws
 *   `DatabaseUnavailableError` so API routes return a clear HTTP 503 retryable error
 *   and never pretend a write succeeded.
 * - Offline temp files remain available only during explicit local non-Supabase development.
 */

export class DatabaseUnavailableError extends Error {
  readonly status = 503;
  constructor(message = "Database service is temporarily unavailable. Please try again.") {
    super(message);
    this.name = "DatabaseUnavailableError";
  }
}

export const supabase: SupabaseClient | null = createSupabaseAdminClient();

const MAX_SAVE_ATTEMPTS = 10;

function backoff(attempt: number): Promise<void> {
  const ms = Math.min(400, 15 * 2 ** attempt) * (0.5 + Math.random());
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function localFile(key: string): string {
  return path.join(os.tmpdir(), `citytrace-runtime-${key}.json`);
}

function allowLocalFileFallback(): boolean {
  return !isProductionRuntime();
}

export interface Loaded<T> {
  data: T;
  version: number;
  updatedAt?: string;
}

function requireClientOrDevFallback(): SupabaseClient | null {
  const client = createSupabaseAdminClient();
  if (client) return client;
  if (!allowLocalFileFallback()) {
    throw new DatabaseUnavailableError(
      "Persistent database storage is not configured on this server."
    );
  }
  return null;
}

async function load<T>(key: string, empty: T): Promise<Loaded<T>> {
  const client = requireClientOrDevFallback();
  if (!client) {
    try {
      const raw = fs.readFileSync(localFile(key), "utf8");
      return { data: JSON.parse(raw) as T, version: 0 };
    } catch {
      return { data: empty, version: 0 };
    }
  }

  const { data, error } = await client
    .from("app_state")
    .select("data, version, updated_at")
    .eq("key", key)
    .maybeSingle();

  if (error) {
    console.error(`[db] Failed to read app_state.${key}:`, error.code, error.message);
    throw new DatabaseUnavailableError(
      "Could not reach persistent database storage. Please retry shortly."
    );
  }

  if (!data) {
    throw new DatabaseUnavailableError(
      `Missing app_state row "${key}" — run the Supabase SQL migration first.`
    );
  }

  const value = data.data as T | null;
  const isEmpty =
    !value || (typeof value === "object" && Object.keys(value).length === 0);
  return {
    data: isEmpty ? empty : value,
    version: data.version ?? 0,
    updatedAt: typeof data.updated_at === "string" ? data.updated_at : undefined,
  };
}

/** Read a store. Returns `empty` if nothing has been saved yet. */
export async function readState<T>(key: string, empty: T): Promise<T> {
  return (await load(key, empty)).data;
}

/** Read a store alongside version & timestamp metadata for health inspection. */
export async function readStateWithMeta<T>(key: string, empty: T): Promise<Loaded<T>> {
  return load(key, empty);
}

/**
 * Read a store, change it with `mutate`, and save it atomically using optimistic concurrency.
 */
export async function updateState<T, R>(
  key: string,
  empty: T,
  mutate: (store: T) => R
): Promise<R> {
  const client = requireClientOrDevFallback();

  for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
    if (attempt > 0) await backoff(attempt);
    const { data, version } = await load(key, empty);
    const before = JSON.stringify(data);
    const result = mutate(data);

    // Nothing changed (e.g. forbidden or not-found): skip DB write.
    if (JSON.stringify(data) === before) return result;

    if (!client) {
      fs.writeFileSync(localFile(key), JSON.stringify(data, null, 2), "utf8");
      return result;
    }

    const { data: saved, error } = await client
      .from("app_state")
      .update({
        data,
        version: version + 1,
        updated_at: new Date().toISOString(),
      })
      .eq("key", key)
      .eq("version", version)
      .select("key");

    if (error) {
      console.error(`[db] Failed to update app_state.${key}:`, error.code, error.message);
      throw new DatabaseUnavailableError(
        "Database write failed cleanly; your changes were not saved. Please retry."
      );
    }

    if (saved && saved.length > 0) {
      return result;
    }
  }

  throw new Error(
    `Could not save "${key}" due to concurrent updates. Please refresh and try again.`
  );
}
