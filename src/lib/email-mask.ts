/**
 * 邮箱脱敏。
 *
 * 管理后台默认展示脱敏后的邮箱；只有持有 `user.email.view` 的角色
 * （超级管理员、以及被显式授权的人）才能看到完整地址。
 *
 * 目的不是「防止数据泄露」而是「最小权限」：多数管理动作（封禁、删帖）
 * 根本不需要看到用户的真实邮箱，后台就不该默认把它铺在列表里。
 */

/**
 * 把邮箱脱敏成 `a***@example.com` 形式。
 *
 * @param email - 原始邮箱；允许 null / undefined
 * @returns 脱敏结果；输入为空时返回 null
 * @example
 * maskEmail("zhangsan@qq.com") // "z***@qq.com"
 * maskEmail("a@b.com")         // "a***@b.com"
 * maskEmail(null)              // null
 */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) {
    return null;
  }

  const atIndex = email.lastIndexOf("@");

  // 不含 @ 的脏数据：只保留首字符，其余全部遮住。
  if (atIndex <= 0) {
    return email.length <= 1 ? "***" : `${email.slice(0, 1)}***`;
  }

  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex);

  return `${local.slice(0, 1)}***${domain}`;
}
