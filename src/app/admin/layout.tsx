import { redirect } from "next/navigation";
import { getCurrentUser, hasUserPermission } from "@/lib/server-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { isUserBanned } from "@/lib/ban";

export const dynamic = "force-dynamic";

/**
 * 管理后台的服务端门禁。
 *
 * 改造前只有 `admin/page.tsx` 里的客户端重定向，未登录用户仍能拿到整页 HTML 骨架，
 * 且新增子路由时容易忘记加判断。这里在服务端统一拦截：
 * 未登录 → 登录页；已封禁 / 注销中 / 无 `admin.access` → 回首页。
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/auth/signin");
  }

  if (isUserBanned(user) || user.deletionRequestedAt) {
    redirect("/");
  }

  if (!hasUserPermission(user, PERMISSIONS.ADMIN_ACCESS)) {
    redirect("/");
  }

  return <>{children}</>;
}
