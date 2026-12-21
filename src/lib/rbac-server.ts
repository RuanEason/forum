/**
 * 服务端的 RBAC 解析：把 Prisma 查询结果（组、成员关系、权限覆盖）
 * 交给 `src/lib/rbac.ts` 的纯函数，得到「有效权限」。
 *
 * 之所以单独一个模块：`rbac.ts` 是纯函数、可单测、无依赖；
 * 这里负责和数据库打交道，以及提供可复用的 Prisma `select`。
 */

import { prisma } from "@/lib/prisma";
import {
  collectActiveGroupSlugs,
  resolveEffectivePermissions,
  type PermissionSource,
  type RbacGroupRef,
  type RbacMembership,
  type RbacOverride,
} from "@/lib/rbac";

type GroupPermissionRow = { permissionKey: string };

export type RbacGroupRow = {
  id: string;
  slug: string;
  name: string;
  wildcard: boolean;
  priority: number;
  permissions: GroupPermissionRow[];
};

export type RbacPrimaryGroupRow = RbacGroupRow | null;

export type RbacMembershipRow = {
  expiresAt: Date | null;
  isOwner: boolean;
  group: RbacGroupRow;
};

export type RbacOverrideRow = {
  permissionKey: string;
  effect: "ALLOW" | "DENY";
  expiresAt: Date | null;
  reason: string | null;
};

/** 解析权限所需的全部数据库行。 */
export type RbacSelection = {
  username: string | null;
  permissionsVersion: number;
  primaryGroup: RbacPrimaryGroupRow;
  groupMemberships: RbacMembershipRow[];
  permissionOverrides: RbacOverrideRow[];
};

const groupSelect = {
  id: true,
  slug: true,
  name: true,
  wildcard: true,
  priority: true,
  permissions: { select: { permissionKey: true } },
} as const;

/**
 * 可复用的 Prisma `select` 片段。
 *
 * 用法：`prisma.user.findUnique({ where: { id }, select: { ...rbacUserSelect, id: true } })`
 */
export const rbacUserSelect = {
  username: true,
  permissionsVersion: true,
  primaryGroup: { select: groupSelect },
  groupMemberships: {
    select: {
      expiresAt: true,
      isOwner: true,
      group: { select: groupSelect },
    },
  },
  permissionOverrides: {
    select: {
      permissionKey: true,
      effect: true,
      expiresAt: true,
      reason: true,
    },
  },
} as const satisfies Record<string, unknown>;

/** 解析结果。 */
export type ResolvedRbac = {
  permissions: string[];
  wildcard: boolean;
  groups: string[];
  primaryGroup: string | null;
  username: string | null;
  permissionsVersion: number;
  sources: PermissionSource[];
};

function toGroupRef(group: RbacGroupRow): RbacGroupRef {
  return {
    id: group.id,
    slug: group.slug,
    name: group.name,
    wildcard: group.wildcard,
    priority: group.priority,
    permissions: group.permissions.map((item) => item.permissionKey),
  };
}

/**
 * 把数据库行转成成员关系列表。
 *
 * 关键契约：**主组必须作为一条成员关系参与解析**（见 rbac.ts 的「调用方契约」）。
 * 正常回填/注册都会同时写入主组成员行；若缺失（历史数据、手工改库），
 * 这里按「永不过期」的成员关系补齐，避免主组权限凭空丢失。
 */
export function toRbacMemberships(selection: RbacSelection): RbacMembership[] {
  const memberships: RbacMembership[] = selection.groupMemberships.map((row) => ({
    group: toGroupRef(row.group),
    expiresAt: row.expiresAt,
    isOwner: row.isOwner,
  }));

  if (selection.primaryGroup) {
    const primary = selection.primaryGroup;
    const alreadyIncluded = selection.groupMemberships.some(
      (row) => row.group.id === primary.id,
    );

    if (!alreadyIncluded) {
      memberships.push({
        group: toGroupRef(primary),
        expiresAt: null,
      });
    }
  }

  return memberships;
}

/**
 * 纯解析：把查询结果（或等价形状的对象）解析为有效权限。
 *
 * @param selection - 用户、组、成员关系、覆盖
 * @param now - 判定时刻
 * @returns 有效权限与来源
 */
export function resolveRbacFromSelection(
  selection: RbacSelection,
  now: Date = new Date(),
): ResolvedRbac {
  const memberships = toRbacMemberships(selection);

  const overrides: RbacOverride[] = selection.permissionOverrides.map((row) => ({
    permissionKey: row.permissionKey,
    effect: row.effect,
    expiresAt: row.expiresAt,
    reason: row.reason,
  }));

  const effective = resolveEffectivePermissions({ memberships, overrides, now });

  return {
    permissions: effective.permissions,
    wildcard: effective.wildcard,
    groups: collectActiveGroupSlugs(memberships, now),
    primaryGroup: selection.primaryGroup?.slug ?? null,
    username: selection.username ?? null,
    permissionsVersion: selection.permissionsVersion,
    sources: effective.sources,
  };
}

/**
 * 从数据库读取并解析某个用户的权限。
 *
 * @param userId - 用户 id
 * @param now - 判定时刻
 * @returns 解析结果；用户不存在时返回 null
 */
export async function loadRbacForUser(
  userId: string,
  now: Date = new Date(),
): Promise<ResolvedRbac | null> {
  const row = await prisma.user.findUnique({
    where: { id: userId },
    select: rbacUserSelect,
  });

  if (!row) {
    return null;
  }

  return resolveRbacFromSelection(row, now);
}
