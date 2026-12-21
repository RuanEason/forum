/**
 * RBAC 权限解析内核。
 *
 * 纯函数、无副作用、不依赖 Prisma —— 便于单测，也便于在服务端与
 * 管理后台的「有效权限查看器」里复用同一套判定逻辑。
 *
 * 解析规则（对齐 Windows 的 ACL 语义）：
 * 1. 持有通配权限的组（`UserGroup.wildcard`，仅 root）直接短路为「全部权限」，
 *    且不可被 DENY 覆盖回收。
 * 2. 其余权限来自所有**未过期**的组成员关系之并集。
 * 3. 用户级覆盖最后生效：ALLOW 追加、DENY 移除；DENY 优先。
 * 4. 过期的成员关系与覆盖一律忽略。
 *
 * ## 调用方契约（重要）
 *
 * 本模块是纯函数，不读数据库，因此调用方必须保证：
 *
 * - `wildcard` 来自 `UserGroup.wildcard` 字段，**不要**尝试把 `"*"` 写进
 *   `group_permissions` 表——该表的外键指向 `permissions.key`，`"*"` 无法入库。
 * - 用户的**主组也要作为一条成员关系传入**。`User.primaryGroupId` 本身不参与
 *   权限计算，它只用于「谁是主组」的展示与角色镜像。否则主组权限会凭空丢失。
 */

import { WILDCARD_PERMISSION } from "@/lib/permissions";

/** 解析所需的「组」最小信息。 */
export type RbacGroupRef = {
  id: string;
  slug: string;
  name: string;
  /** 该组是否持有通配权限（即 root 组），对应 `UserGroup.wildcard`。 */
  wildcard: boolean;
  /** 该组被授予的权限键。 */
  permissions: readonly string[];
  /** 组优先级，数值越小越优先；仅用于让权限来源归属保持确定性。 */
  priority?: number;
};

/** 解析所需的「组成员关系」最小信息。 */
export type RbacMembership = {
  group: RbacGroupRef;
  expiresAt: Date | null;
  isOwner?: boolean;
};

/** 解析所需的「用户级权限覆盖」最小信息。 */
export type RbacOverride = {
  permissionKey: string;
  effect: "ALLOW" | "DENY";
  expiresAt: Date | null;
  reason?: string | null;
};

/** 单个权限的来源，用于「有效权限查看器」解释每一项为何生效。 */
export type PermissionSource = {
  key: string;
  kind: "group" | "override" | "wildcard";
  groupId?: string;
  groupSlug?: string;
  groupName?: string;
  /** 覆盖来源时的效果。 */
  effect?: "ALLOW" | "DENY";
  reason?: string | null;
  expiresAt?: Date | null;
};

export type EffectivePermissions = {
  /** 去重并排序后的有效权限键；持有通配时为 `["*"]`。 */
  permissions: string[];
  /** 是否持有通配权限（root）。 */
  wildcard: boolean;
  /** 每一项权限的来源说明。 */
  sources: PermissionSource[];
};

/** 未显式给出优先级时的默认值（越大越靠后）。 */
const DEFAULT_GROUP_PRIORITY = 1000;

/**
 * 判断组成员关系在给定时刻是否有效。
 *
 * @param membership - 成员关系
 * @param now - 判定时刻
 * @returns 未过期时返回 true
 */
export function isActiveMembership(
  membership: Pick<RbacMembership, "expiresAt">,
  now: Date = new Date(),
): boolean {
  return membership.expiresAt === null || membership.expiresAt.getTime() > now.getTime();
}

/**
 * 判断权限覆盖在给定时刻是否有效。
 *
 * @param override - 权限覆盖
 * @param now - 判定时刻
 * @returns 未过期时返回 true
 */
export function isActiveOverride(
  override: Pick<RbacOverride, "expiresAt">,
  now: Date = new Date(),
): boolean {
  return override.expiresAt === null || override.expiresAt.getTime() > now.getTime();
}

/**
 * 按 (优先级, slug) 排序成员关系，使权限来源归属保持确定性。
 *
 * 不排序时 `prisma.findMany` 的返回顺序未定义，会导致「同一权限来自哪个组」
 * 在不同请求间跳变，无法向管理员解释。
 *
 * @param memberships - 成员关系列表
 * @returns 排序后的新数组
 */
function sortMemberships(memberships: readonly RbacMembership[]): RbacMembership[] {
  return [...memberships].sort((left, right) => {
    const leftPriority = left.group.priority ?? DEFAULT_GROUP_PRIORITY;
    const rightPriority = right.group.priority ?? DEFAULT_GROUP_PRIORITY;

    if (leftPriority !== rightPriority) {
      return leftPriority - rightPriority;
    }

    return left.group.slug.localeCompare(right.group.slug);
  });
}

/**
 * 解析用户的最终有效权限。
 *
 * @param input - 组成员关系与用户级覆盖
 * @returns 有效权限集合、是否通配，以及每一项的来源
 * @example
 * resolveEffectivePermissions({
 *   memberships: [{ group: { id: "1", slug: "user", name: "普通用户", wildcard: false, permissions: ["post.create"] }, expiresAt: null }],
 *   overrides: [],
 * }).permissions // ["post.create"]
 */
export function resolveEffectivePermissions(input: {
  memberships: readonly RbacMembership[];
  overrides: readonly RbacOverride[];
  now?: Date;
}): EffectivePermissions {
  const now = input.now ?? new Date();
  const activeMemberships = sortMemberships(
    input.memberships.filter((membership) => isActiveMembership(membership, now)),
  );

  // 1. root 组短路：持有通配权限即拥有全部权限，且不可被覆盖回收。
  const wildcardMembership = activeMemberships.find((membership) => membership.group.wildcard);

  if (wildcardMembership) {
    return {
      permissions: [WILDCARD_PERMISSION],
      wildcard: true,
      sources: [
        {
          key: WILDCARD_PERMISSION,
          kind: "wildcard",
          groupId: wildcardMembership.group.id,
          groupSlug: wildcardMembership.group.slug,
          groupName: wildcardMembership.group.name,
        },
      ],
    };
  }

  // 2. 组成员权限取并集（按优先级顺序，保证来源归属确定）。
  const granted = new Map<string, PermissionSource>();

  for (const membership of activeMemberships) {
    for (const key of membership.group.permissions) {
      if (granted.has(key)) {
        continue;
      }

      granted.set(key, {
        key,
        kind: "group",
        groupId: membership.group.id,
        groupSlug: membership.group.slug,
        groupName: membership.group.name,
      });
    }
  }

  // 3. 用户级覆盖：先应用 ALLOW，再应用 DENY，确保 DENY 优先。
  const activeOverrides = input.overrides.filter((override) => isActiveOverride(override, now));

  for (const override of activeOverrides) {
    if (override.effect !== "ALLOW") {
      continue;
    }

    if (granted.has(override.permissionKey)) {
      continue;
    }

    granted.set(override.permissionKey, {
      key: override.permissionKey,
      kind: "override",
      effect: "ALLOW",
      reason: override.reason ?? null,
      expiresAt: override.expiresAt,
    });
  }

  for (const override of activeOverrides) {
    if (override.effect !== "DENY") {
      continue;
    }

    granted.delete(override.permissionKey);
  }

  const permissions = Array.from(granted.keys()).sort();
  const sources = permissions.map((key) => granted.get(key)!);

  return { permissions, wildcard: false, sources };
}

/**
 * 列出有效成员组的 slug，供会话与后台展示使用。
 *
 * @param memberships - 全部成员关系
 * @param now - 判定时刻
 * @returns 去重后的组 slug 数组
 */
export function collectActiveGroupSlugs(
  memberships: readonly RbacMembership[],
  now: Date = new Date(),
): string[] {
  const slugs = new Set<string>();

  for (const membership of memberships) {
    if (isActiveMembership(membership, now)) {
      slugs.add(membership.group.slug);
    }
  }

  return Array.from(slugs).sort();
}
