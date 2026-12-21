/**
 * RBAC 目录数据（权限注册表 + 系统用户组）的种子化。
 *
 * 这是**唯一**的种子实现，被两处复用：
 * - `scripts/backfill-rbac.ts`（运维命令行，支持 dry-run）
 * - `src/lib/setup.ts`（首次初始化流程，创建 root 用户时一并灌入）
 *
 * 保持单一实现很重要：否则命令行与初始化页面可能写出不一致的权限矩阵。
 */

import type { Prisma } from "@/generated";
import { prisma } from "@/lib/prisma";
import {
  ALL_PERMISSION_KEYS,
  PERMISSION_DEFINITIONS,
  SYSTEM_GROUP_SEEDS,
} from "@/lib/permissions";

/** 可接受事务客户端或普通客户端。 */
export type SeedDatabase = typeof prisma | Prisma.TransactionClient;

export type SeedCatalogResult = {
  permissionsTotal: number;
  permissionsCreated: number;
  permissionsUpdated: number;
  /** 数据库中已存在、但注册表已移除的权限键（只报告，不删除）。 */
  stalePermissionKeys: string[];
  groupsCreated: string[];
  groupsUpdated: string[];
  /** 待新增 / 待回收的授权条数（dry-run 时即为计划值）。 */
  permissionsToGrant: number;
  permissionsToRevoke: number;
  permissionsGranted: number;
  permissionsRevoked: number;
  /** 组 slug → 组 id（dry-run 且组尚不存在时为占位 id）。 */
  groupIdsBySlug: Map<string, { id: string; pendingCreate: boolean }>;
};

/** dry-run 时用于占位尚未创建的组 id。 */
export function dryRunGroupId(slug: string): string {
  return `dry-run:${slug}`;
}

/**
 * 灌入权限注册表与系统用户组。
 *
 * 幂等：重复执行只会补齐差异，不会重置已有数据。
 *
 * @param db - Prisma 客户端或事务客户端
 * @param options.dryRun - 为 true 时只计算差异，不写入
 * @returns 本次（或计划）的变更摘要
 */
export async function seedRbacCatalog(
  db: SeedDatabase,
  options: { dryRun?: boolean } = {},
): Promise<SeedCatalogResult> {
  const dryRun = options.dryRun ?? false;

  // ── 权限注册表 ────────────────────────────────────────
  const existingPermissions = await db.permission.findMany({
    select: {
      key: true,
      namespace: true,
      action: true,
      label: true,
      description: true,
      isDangerous: true,
      sortOrder: true,
    },
  });
  const existingByKey = new Map(existingPermissions.map((row) => [row.key, row]));

  let permissionsCreated = 0;
  let permissionsUpdated = 0;

  for (const definition of PERMISSION_DEFINITIONS) {
    const current = existingByKey.get(definition.key);

    if (!current) {
      permissionsCreated += 1;
      if (!dryRun) {
        await db.permission.create({
          data: {
            key: definition.key,
            namespace: definition.namespace,
            action: definition.action,
            label: definition.label,
            description: definition.description,
            isDangerous: definition.isDangerous,
            sortOrder: definition.sortOrder,
          },
        });
      }
      continue;
    }

    const drifted =
      current.namespace !== definition.namespace
      || current.action !== definition.action
      || current.label !== definition.label
      || current.description !== definition.description
      || current.isDangerous !== definition.isDangerous
      || current.sortOrder !== definition.sortOrder;

    if (drifted) {
      permissionsUpdated += 1;
      if (!dryRun) {
        await db.permission.update({
          where: { key: definition.key },
          data: {
            namespace: definition.namespace,
            action: definition.action,
            label: definition.label,
            description: definition.description,
            isDangerous: definition.isDangerous,
            sortOrder: definition.sortOrder,
          },
        });
      }
    }
  }

  const registryKeys = new Set<string>(ALL_PERMISSION_KEYS);
  const stalePermissionKeys = existingPermissions
    .map((row) => row.key)
    .filter((key) => !registryKeys.has(key));

  // ── 系统用户组 ────────────────────────────────────────
  const groupsCreated: string[] = [];
  const groupsUpdated: string[] = [];
  let permissionsToGrant = 0;
  let permissionsToRevoke = 0;
  let permissionsGranted = 0;
  let permissionsRevoked = 0;
  const groupIdsBySlug = new Map<string, { id: string; pendingCreate: boolean }>();

  for (const seed of SYSTEM_GROUP_SEEDS) {
    const existing = await db.userGroup.findUnique({ where: { slug: seed.slug } });
    let groupId = existing?.id ?? null;

    if (!existing) {
      groupsCreated.push(seed.slug);
      if (dryRun) {
        groupId = dryRunGroupId(seed.slug);
      } else {
        const created = await db.userGroup.create({
          data: {
            gid: seed.gid,
            slug: seed.slug,
            name: seed.name,
            description: seed.description,
            color: seed.color,
            legacyRole: seed.legacyRole,
            isSystem: true,
            isDefault: seed.isDefault,
            wildcard: seed.wildcard,
            priority: seed.priority,
          },
        });
        groupId = created.id;
      }
    } else {
      const drifted =
        existing.gid !== seed.gid
        || existing.name !== seed.name
        || existing.description !== seed.description
        || existing.color !== seed.color
        || existing.legacyRole !== seed.legacyRole
        || !existing.isSystem
        || existing.isDefault !== seed.isDefault
        || existing.wildcard !== seed.wildcard
        || existing.priority !== seed.priority;

      if (drifted) {
        groupsUpdated.push(seed.slug);
        if (!dryRun) {
          await db.userGroup.update({
            where: { id: existing.id },
            data: {
              gid: seed.gid,
              name: seed.name,
              description: seed.description,
              color: seed.color,
              legacyRole: seed.legacyRole,
              isSystem: true,
              isDefault: seed.isDefault,
              wildcard: seed.wildcard,
              priority: seed.priority,
            },
          });
        }
      }
    }

    groupIdsBySlug.set(seed.slug, {
      id: groupId ?? dryRunGroupId(seed.slug),
      pendingCreate: dryRun && !existing,
    });

    // 通配组（root）不写具体权限行——`group_permissions.permissionKey`
    // 有外键指向 `permissions.key`，`"*"` 无法入库。
    const desiredKeys = seed.wildcard ? [] : Array.from(new Set(seed.permissions));

    const currentRows = existing
      ? await db.groupPermission.findMany({
          where: { groupId: existing.id },
          select: { permissionKey: true },
        })
      : [];
    const currentKeys = new Set(currentRows.map((row) => row.permissionKey));
    const desiredSet = new Set<string>(desiredKeys);

    const toAdd = desiredKeys.filter((key) => !currentKeys.has(key));
    const toRemove = Array.from(currentKeys).filter((key) => !desiredSet.has(key));

    permissionsToGrant += toAdd.length;
    permissionsToRevoke += toRemove.length;

    // 注意：这里必须用 groupId（刚创建出来的组也有 id），不能用 existing ——
    // existing 在「本轮新建的组」上是 null，会导致新建的组永远拿不到授权。
    if (dryRun || !groupId) {
      continue;
    }

    if (toAdd.length > 0) {
      await db.groupPermission.createMany({
        data: toAdd.map((permissionKey) => ({ groupId, permissionKey })),
        skipDuplicates: true,
      });
      permissionsGranted += toAdd.length;
    }

    if (toRemove.length > 0) {
      await db.groupPermission.deleteMany({
        where: { groupId, permissionKey: { in: toRemove } },
      });
      permissionsRevoked += toRemove.length;
    }
  }

  return {
    permissionsTotal: PERMISSION_DEFINITIONS.length,
    permissionsCreated,
    permissionsUpdated,
    stalePermissionKeys,
    groupsCreated,
    groupsUpdated,
    permissionsToGrant,
    permissionsToRevoke,
    permissionsGranted,
    permissionsRevoked,
    groupIdsBySlug,
  };
}
