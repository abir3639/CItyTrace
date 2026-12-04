import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-store";
import { DatabaseUnavailableError } from "@/lib/db";
import { getUserWatchlist, toggleWatchlistItem } from "@/lib/governance-store";
import { assertSameOrigin } from "@/lib/security";
import type { WatchlistEntityType } from "@/types/citytrace";

const VALID_TYPES: readonly WatchlistEntityType[] = ["issue", "sector", "project"];

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ watchlist: { issues: [], sectors: [], projects: [] } });
    }
    return NextResponse.json({ watchlist: await getUserWatchlist(user.id) });
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      return NextResponse.json(
        { error: "Database temporarily unavailable." },
        { status: 503 }
      );
    }
    throw err;
  }
}

export async function POST(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.reason }, { status: 403 });
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json(
      { error: "Please sign in to follow civic issues, sectors, or projects." },
      { status: 401 }
    );
  }
  if (user.accountStatus === "suspended") {
    return NextResponse.json(
      { error: "Suspended accounts cannot update watchlists." },
      { status: 403 }
    );
  }

  let body: { entityType?: unknown; entityId?: unknown };
  try {
    body = (await request.json()) as { entityType?: unknown; entityId?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const entityType =
    typeof body.entityType === "string" &&
    VALID_TYPES.includes(body.entityType as WatchlistEntityType)
      ? (body.entityType as WatchlistEntityType)
      : null;
  const entityId = typeof body.entityId === "string" ? body.entityId.trim() : "";

  if (!entityType || !entityId) {
    return NextResponse.json(
      { error: "entityType (issue|sector|project) and entityId are required." },
      { status: 422 }
    );
  }

  try {
    const result = await toggleWatchlistItem(user.id, entityType, entityId);
    return NextResponse.json(result, { status: 200 });
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      return NextResponse.json(
        { error: "Database temporarily unavailable. Please retry." },
        { status: 503 }
      );
    }
    throw err;
  }
}
