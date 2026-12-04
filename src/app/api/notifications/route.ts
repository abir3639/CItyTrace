import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth-store";
import { DatabaseUnavailableError } from "@/lib/db";
import {
  getUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/governance-store";
import { assertSameOrigin } from "@/lib/security";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ notifications: [] });
    }
    return NextResponse.json({ notifications: await getUserNotifications(user.id) });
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

export async function PATCH(request: Request) {
  const csrf = assertSameOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json({ error: csrf.reason }, { status: 403 });
  }

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Sign in required." }, { status: 401 });
  }

  let body: { notificationId?: unknown; all?: unknown };
  try {
    body = (await request.json()) as { notificationId?: unknown; all?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  try {
    if (body.all === true) {
      return NextResponse.json({ notifications: await markAllNotificationsRead(user.id) });
    }

    const notificationId =
      typeof body.notificationId === "string" ? body.notificationId.trim() : "";
    if (!notificationId) {
      return NextResponse.json(
        { error: "Provide notificationId or all: true." },
        { status: 422 }
      );
    }

    return NextResponse.json({
      notifications: await markNotificationRead(user.id, notificationId),
    });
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
