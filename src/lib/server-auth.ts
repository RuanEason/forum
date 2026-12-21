import { getServerSession } from "next-auth/next";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isAdminRole, isSuperAdminRole } from "@/lib/roles";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { isUserBanned, isUserMuted } from "@/lib/ban";
import { hasPermission, type PermissionKey, PERMISSIONS, ADMIN_DENIED_PERMISSIONS } from "@/lib/permissions";
import { resolveRbacFromSelection, rbacUserSelect } from "@/lib/rbac-server";

export { isAdminRole, isSuperAdminRole } from "@/lib/roles";

const authUserSelect = {
  id: true,
  name: true,
  role: true,
  banned: true,
  bannedUntil: true,
  mutedUntil: true,
  passwordChangeRequired: true,
  sessionVersion: true,
  deletionRequestedAt: true,
  deletionScheduledAt: true,
  ...rbacUserSelect,
} as const;

export type CurrentUser = {
  id: string;
  name: string | null;
  username?: string | null;
  role: string;
  banned: boolean;
  bannedUntil?: Date | null;
  mutedUntil?: Date | null;
  passwordChangeRequired?: boolean;
  sessionVersion: number;
  permissionsVersion?: number;
  deletionRequestedAt?: Date | null;
  deletionScheduledAt?: Date | null;
  /** 有效权限键（已按用户组 + 用户级覆盖解析，root 为 ["*"]）。 */
  permissions?: string[];
  /** 有效成员组 slug。 */
  groups?: string[];
  /** 主用户组 slug。 */
  primaryGroup?: string | null;
};

type SessionShape = {
  user?: {
    id?: unknown;
    sessionVersion?: unknown;
  };
} | null;

export type AuthSuccess = {
  ok: true;
  user: CurrentUser;
};

export type AuthFailure = {
  ok: false;
  response: NextResponse;
};

export type AuthResult = AuthSuccess | AuthFailure;

function createAuthResponse(error: string, status: 401 | 403) {
  const response = NextResponse.json({ error }, { status });

  if (status === 401) {
    response.cookies.delete("next-auth.session-token");
    response.cookies.delete("__Secure-next-auth.session-token");
  }

  return response;
}

export function unauthorizedResponse() {
  return createAuthResponse("Unauthorized", 401);
}

export function forbiddenResponse(error = "Forbidden") {
  return createAuthResponse(error, 403);
}

/**
 * 判断 actor 能否管理（封禁 / 删除 / 改组……）目标用户。
 *
 * 规则：
 * 1. 不能操作自己 —— 防止管理员自我封禁 / 自我降权后失联；
 * 2. 目标是管理员时，需要 `user.ban.admin`（仅超级管理员持有），
 *    等价于 Linux 里普通 sudo 用户不能动其他 sudo 用户。
 *
 * 注意：这里只回答「目标在不在我的权限范围内」，
 * 「我这个动作本身有没有权限」由调用方的 `requirePermission` 负责。
 *
 * @param actor - 执行者
 * @param target - 目标用户
 * @returns 允许管理时返回 true
 */
export function canManageUser(actor: CurrentUser, target: Pick<CurrentUser, "id" | "role">) {
  if (actor.id === target.id) {
    return false;
  }

  if (isAdminRole(target.role)) {
    return hasUserPermission(actor, PERMISSIONS.USER_BAN_ADMIN);
  }

  return true;
}

export function isSessionVersionValid(
  sessionVersion: unknown,
  currentSessionVersion: number,
) {
  return sessionVersion === undefined
    || sessionVersion === currentSessionVersion;
}

export async function getCurrentUser(): Promise<CurrentUser | null> {
  const session = (await getServerSession(authOptions)) as SessionShape;
  const userId = typeof session?.user?.id === "string" ? session.user.id : null;

  if (!userId) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: authUserSelect,
  });

  if (!user || !isSessionVersionValid(session?.user?.sessionVersion, user.sessionVersion)) {
    return null;
  }

  const rbac = resolveRbacFromSelection(user);

  // 显式构造，避免把 groupMemberships / permissionOverrides 这类内部行带出给调用方。
  return {
    id: user.id,
    name: user.name,
    username: rbac.username,
    role: user.role,
    banned: user.banned,
    bannedUntil: user.bannedUntil,
    mutedUntil: user.mutedUntil,
    passwordChangeRequired: user.passwordChangeRequired,
    sessionVersion: user.sessionVersion,
    permissionsVersion: rbac.permissionsVersion,
    deletionRequestedAt: user.deletionRequestedAt,
    deletionScheduledAt: user.deletionScheduledAt,
    permissions: rbac.permissions,
    groups: rbac.groups,
    primaryGroup: rbac.primaryGroup,
  };
}

export async function requireCurrentUser(): Promise<AuthResult> {
  const user = await getCurrentUser();

  if (!user) {
    return { ok: false, response: unauthorizedResponse() };
  }

  return { ok: true, user };
}

export async function requireActiveUser(): Promise<AuthResult> {
  const result = await requireCurrentUser();

  if (!result.ok) {
    return result;
  }

  // 支持限时封禁：`bannedUntil` 到期后自动解封（无到期时间 = 永久封禁）。
  if (isUserBanned(result.user)) {
    return { ok: false, response: forbiddenResponse("Account is banned") };
  }

  if (result.user.deletionRequestedAt) {
    return { ok: false, response: forbiddenResponse("Account deletion is pending") };
  }

  return result;
}

/**
 * 写操作的前置校验：既要账号有效，也不能处于禁言状态。
 *
 * 发帖、评论、上传、点赞等写操作在阶段 2 接入；阅读与删除自有内容不受禁言影响。
 */
export async function requirePostingUser(): Promise<AuthResult> {
  const result = await requireActiveUser();

  if (!result.ok) {
    return result;
  }

  if (isUserMuted(result.user)) {
    return { ok: false, response: forbiddenResponse("Account is muted") };
  }

  return result;
}

export async function requireAdminUser(): Promise<AuthResult> {
  const result = await requireActiveUser();

  if (!result.ok) {
    return result;
  }

  if (!isAdminRole(result.user.role)) {
    return { ok: false, response: forbiddenResponse() };
  }

  return result;
}

/**
 * 在 `FEATURE_PERMISSION_DB_AUTHORIZATION` 关闭时，按旧语义回答「这个角色有没有这个权限」。
 *
 * 旧语义：任何有效用户都能做「创作 / 操作自己的内容」这类事；
 * 其余（管理类）动作需要管理员角色。
 */
const LEGACY_OPEN_PERMISSIONS: ReadonlySet<PermissionKey> = new Set<PermissionKey>([
  PERMISSIONS.POST_CREATE,
  PERMISSIONS.POST_EDIT_OWN,
  PERMISSIONS.POST_DELETE_OWN,
  PERMISSIONS.COMMENT_CREATE,
  PERMISSIONS.COMMENT_DELETE_OWN,
  PERMISSIONS.ATTACHMENT_DELETE_OWN,
  PERMISSIONS.INTERACTION_CREATE,
  PERMISSIONS.UPLOAD_CREATE,
]);

/**
 * 兼容旧行为的权限判定（特性开关关闭时使用）。
 *
 * 旧语义只有两档：普通用户能做「创作 / 操作自己的内容」，
 * 管理员能做管理动作；而 `ADMIN_DENIED_PERMISSIONS` 里那几项
 * （模拟登录、封禁管理员、改组、分配主组、系统设置）连管理员也没有，
 * 历史上只有 `super_admin` 能做 —— 这里必须保持一致，
 * 否则回滚开关一关，普通管理员就能封禁其他管理员或给自己提权。
 *
 * @param role - 角色的镜像字符串
 * @param key - 权限键
 * @returns 旧语义下是否允许
 */
export function legacyPermissionAllowed(role: string, key: PermissionKey): boolean {
  if (LEGACY_OPEN_PERMISSIONS.has(key)) {
    return true;
  }

  if (ADMIN_DENIED_PERMISSIONS.includes(key)) {
    return isSuperAdminRole(role);
  }

  return isAdminRole(role);
}

/**
 * 判断用户是否有某项权限。
 *
 * `FEATURE_PERMISSION_DB_AUTHORIZATION` 为 true 时使用数据库解析出的用户组/覆盖结果，
 * 为 false 时退回旧的 `role` 判断（便于线上出问题时一键回滚）。
 *
 * @param user - 当前用户
 * @param key - 权限键
 * @returns 是否允许
 */
export function hasUserPermission(
  user: Pick<CurrentUser, "id" | "role"> & { permissions?: string[] | null },
  key: PermissionKey,
): boolean {
  if (isFeatureEnabled("permissionDbAuthorization")) {
    return hasPermission(user.permissions ?? [], key);
  }

  return legacyPermissionAllowed(user.role, key);
}

/**
 * 要求当前用户具备指定权限；否则 403。
 *
 * @param key - 权限键
 * @returns 通过时返回用户
 */
export async function requirePermission(key: PermissionKey): Promise<AuthResult> {
  const result = await requireActiveUser();

  if (!result.ok) {
    return result;
  }

  if (!hasUserPermission(result.user, key)) {
    return { ok: false, response: forbiddenResponse() };
  }

  return result;
}

/**
 * 写操作（发帖 / 评论 / 上传）的前置校验：账号有效 + 未禁言 + 具备指定权限。
 *
 * 单独一个函数是因为「创作类」写操作同时受两套规则约束：
 * 禁言是临时性的（不看权限，只看 `mutedUntil`），而权限是长期性的（用户组决定）。
 *
 * 特性开关关闭时 `hasUserPermission` 会退回旧语义，
 * 其中创作类权限对所有人开放，因此翻转开关前这里等价于单纯的 `requirePostingUser`。
 *
 * @param key - 创作类权限键（post.create / comment.create / upload.create）
 * @returns 通过时返回用户
 * @example
 * const auth = await requirePostingPermission(PERMISSIONS.POST_CREATE);
 */
export async function requirePostingPermission(key: PermissionKey): Promise<AuthResult> {
  const result = await requirePostingUser();

  if (!result.ok) {
    return result;
  }

  if (!hasUserPermission(result.user, key)) {
    return { ok: false, response: forbiddenResponse() };
  }

  return result;
}

/**
 * 要求当前用户具备任意一个指定权限；否则 403。
 *
 * @param keys - 权限键列表
 */
export async function requireAnyPermission(keys: readonly PermissionKey[]): Promise<AuthResult> {
  const result = await requireActiveUser();

  if (!result.ok) {
    return result;
  }

  if (!keys.some((key) => hasUserPermission(result.user, key))) {
    return { ok: false, response: forbiddenResponse() };
  }

  return result;
}

export async function incrementSessionVersion(userId: string) {
  return prisma.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true },
  });
}
