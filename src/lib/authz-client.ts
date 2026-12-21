/**
 * 客户端权限判定。
 *
 * 客户端拿到的 `session.user.permissions` 是服务端每次请求按数据库重算后
 * 写进 JWT 的，因此比旧的 `role` 判断更准确（例如版主、临时授权都能生效）。
 *
 * 注意：这只用于**界面显隐**。真正的授权一律在服务端完成，客户端判定
 * 被绕过不会造成越权。
 */

import type { Session } from "next-auth";
import { hasPermission, hasAnyPermission, type PermissionKey } from "@/lib/permissions";

/**
 * 判定所需的最小用户形状。
 *
 * 之所以不直接用 `Session["user"]`：有些组件（如 `VideoPostDetail`）拿到的是
 * 从服务端传入的窄对象，只带 `id` / `role` / `permissions` 三个字段。
 */
export type PermissionUserLike = {
  permissions?: string[] | null;
  role?: string | null;
} | null | undefined;

type SessionLike = Pick<Session, "user"> | null | undefined;

/**
 * 判断某个用户形状是否具备某项权限。
 *
 * 老会话（没有 permissions 字段）会退回按 `role` 判断，避免升级瞬间功能失灵。
 *
 * @param user - 带 role / permissions 的用户对象
 * @param key - 权限键
 * @returns 是否允许
 * @example
 * canUser(session?.user, PERMISSIONS.POST_PIN)
 */
export function canUser(user: PermissionUserLike, key: PermissionKey): boolean {
  if (!user) {
    return false;
  }

  if (Array.isArray(user.permissions)) {
    return hasPermission(user.permissions, key);
  }

  // 兼容升级前签发的会话
  return user.role === "admin" || user.role === "super_admin";
}

/**
 * 判断当前会话是否具备某项权限。
 *
 * @param session - next-auth 会话
 * @param key - 权限键
 * @returns 是否允许
 * @example
 * can(session, PERMISSIONS.POST_PIN) // 是否显示置顶按钮
 */
export function can(session: SessionLike, key: PermissionKey): boolean {
  return canUser(session?.user, key);
}

/**
 * 判断某个用户形状是否具备任意一项权限。
 *
 * @param user - 带 role / permissions 的用户对象
 * @param keys - 权限键列表
 */
export function canUserAny(
  user: PermissionUserLike,
  keys: readonly PermissionKey[],
): boolean {
  if (!user) {
    return false;
  }

  if (Array.isArray(user.permissions)) {
    return hasAnyPermission(user.permissions, keys);
  }

  return user.role === "admin" || user.role === "super_admin";
}

/**
 * 判断当前会话是否具备任意一项权限。
 *
 * @param session - next-auth 会话
 * @param keys - 权限键列表
 * @returns 命中任意一个即为 true
 */
export function canAny(session: SessionLike, keys: readonly PermissionKey[]): boolean {
  return canUserAny(session?.user, keys);
}

/**
 * 是否可进入管理后台。
 *
 * @param session - next-auth 会话
 */
export function canAccessAdmin(session: SessionLike): boolean {
  return can(session, "admin.access");
}
