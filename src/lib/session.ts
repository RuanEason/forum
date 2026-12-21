import { getSession, signIn } from "next-auth/react";
import { hasPermission, PERMISSIONS, type PermissionKey } from "@/lib/permissions";

/**
 * 强制刷新用户会话以获取最新的用户信息
 * 当用户角色或权限在数据库中被更改时使用
 */
export async function refreshUserSession() {
  // 获取当前会话
  const session = await getSession();
  
  if (session?.user?.email) {
    // 强制重新登录以刷新会话
    // 这将触发 NextAuth 的 authorize 函数重新从数据库获取用户信息
    await signIn("credentials", {
      email: session.user.email,
      password: "", // 注意：这种方法要求 authorize 函数支持空密码刷新
      redirect: false,
    });
  }
}

/**
 * 从服务端读取当前用户的有效权限（不依赖可能过期的 JWT 快照）。
 *
 * @returns 有效权限键列表；未登录或请求失败时返回空数组
 */
export async function fetchServerPermissions(): Promise<string[]> {
  try {
    const response = await fetch("/api/auth/me", { cache: "no-store" });

    if (!response.ok) {
      return [];
    }

    const userData = await response.json();

    return Array.isArray(userData.permissions) ? userData.permissions : [];
  } catch (error) {
    console.error("获取用户权限时出错:", error);
    return [];
  }
}

/**
 * 检查当前用户是否具备某项权限。
 *
 * 与 `checkAdminPermission` 的区别：这里问的是具体权限，
 * 而不是「是不是管理员」，因此版主与临时授权都能正确命中。
 *
 * @param key - 权限键
 * @returns 具备该权限时返回 true
 * @example
 * await checkPermission(PERMISSIONS.ADMIN_ACCESS) // 能否进入后台
 */
export async function checkPermission(key: PermissionKey): Promise<boolean> {
  return hasPermission(await fetchServerPermissions(), key);
}

/**
 * 检查用户是否有进入管理后台的权限。
 *
 * 这个函数会从服务器获取最新信息而不是依赖缓存的 JWT。
 */
export async function checkAdminPermission(): Promise<boolean> {
  return checkPermission(PERMISSIONS.ADMIN_ACCESS);
}
