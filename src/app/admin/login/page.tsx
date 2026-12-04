import { redirect } from "next/navigation";
import { safeNextPath } from "@/lib/auth-helpers";
import { getCurrentAuthSession } from "@/lib/auth-store";
import AdminLoginClient from "@/components/admin/AdminLoginClient";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const nextHref = safeNextPath(
    typeof params.next === "string" ? params.next : undefined,
    "/admin"
  );

  const session = await getCurrentAuthSession();

  if (
    session &&
    session.user.role === "admin" &&
    session.user.accountStatus === "active" &&
    session.aal === "aal2"
  ) {
    redirect(nextHref);
  }

  const initialMfaState =
    session && session.user.role === "admin" && session.user.accountStatus === "active"
      ? session.mfaEnrolled
        ? "challenge_required"
        : "enroll_required"
      : null;

  return (
    <div className="mx-auto max-w-[520px] py-6">
      <AdminLoginClient
        nextHref={nextHref}
        existingUser={session?.user ?? null}
        initialMfaState={initialMfaState}
        initialFactorId={session?.totpFactorId ?? null}
      />
    </div>
  );
}
