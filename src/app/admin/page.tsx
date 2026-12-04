import { redirect } from "next/navigation";
import { getCurrentAuthSession } from "@/lib/auth-store";
import AdminDashboardClient from "@/components/admin/AdminDashboardClient";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const session = await getCurrentAuthSession();

  // Fail closed server-side: unauthenticated, non-admin, suspended, or AAL1 users never receive dashboard data.
  if (
    !session ||
    session.user.accountStatus !== "active" ||
    session.user.role !== "admin" ||
    session.aal !== "aal2"
  ) {
    redirect("/admin/login?next=/admin");
  }

  return <AdminDashboardClient adminUser={session.user} />;
}
