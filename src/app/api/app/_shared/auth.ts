import {
  getCurrentUser,
  requireActiveUser,
  requirePostingPermission,
  type AuthResult,
  type CurrentUser,
} from "@/lib/server-auth";
import type { PermissionKey } from "@/lib/permissions";

export type SessionUser = CurrentUser;

export async function getSessionUser(): Promise<SessionUser | null> {
  return getCurrentUser();
}

export async function requireSessionUser(): Promise<AuthResult> {
  return requireActiveUser();
}

/**
 * App 层写操作（发帖 / 评论 / 上传）的守卫：账号有效 + 未禁言 + 具备创作权限。
 *
 * @param key - 创作类权限键
 */
export async function requirePostingSessionUser(key: PermissionKey): Promise<AuthResult> {
  return requirePostingPermission(key);
}
