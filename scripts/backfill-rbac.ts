/**
 * RBAC 数据回填脚本（幂等，可重复执行）。
 *
 * 职责：
 * 1. 把 src/lib/permissions.ts 的权限注册表 upsert 进 `permissions` 表。
 * 2. 把系统用户组种子 upsert 进 `user_groups`，并同步其权限映射。
 * 3. 为每个用户补齐：uid、username、primaryGroupId、主组成员关系，
 *    并把 `role` 同步为主组的 legacyRole（镜像列）。
 * 4. 确保至少存在一个 root（超级管理员）用户，并为角色变更留审计痕迹。
 *
 * 用法：
 *   npx tsx scripts/backfill-rbac.ts                      # dry-run（默认，不写库）
 *   npx tsx scripts/backfill-rbac.ts --apply
 *   npx tsx scripts/backfill-rbac.ts --apply --root-email=you@example.com
 *   npx tsx scripts/backfill-rbac.ts --apply --root-email=you@example.com --force-root
 *
 * 执行顺序要求：必须先 `prisma migrate deploy` 建表，再运行本脚本。
 * 由于 `group_permissions` 对 `permissions.key` 有外键约束，
 * 任何授权都必须在本脚本写入权限注册表之后才能建立。
 *
 * 默认（不加 --apply）为 dry-run，不会写入任何数据。
 */

import { loadEnvConfig } from "@next/env";
import type { Prisma } from "../src/generated";
import {
  SYSTEM_GROUP_SEEDS,
  SYSTEM_GROUP_SLUGS,
  ALL_PERMISSION_KEYS,
} from "../src/lib/permissions";
import { seedRbacCatalog, type SeedCatalogResult } from "../src/lib/rbac-seed";
import { AUDIT_ACTIONS, recordAudit } from "../src/lib/audit";
import {
  buildUsernameCandidates,
  deriveFallbackUsername,
  deriveUsernameFromEmail,
  isReservedUsername,
  sanitizeUsernameCandidate,
} from "../src/lib/username";

type PrismaInstance = typeof import("../src/lib/prisma")["prisma"];

const KNOWN_LEGACY_ROLES = new Set(SYSTEM_GROUP_SEEDS.map((seed) => seed.legacyRole));

/** 新分配的数字 UID 起始值（与 Linux 的常规用户 uid 区间一致）。 */
const FIRST_REGULAR_UID = 1000;

const BATCH_SIZE = 200;

/** 回填期间持有的 MySQL 命名锁，避免并发运行或与注册流程抢 uid/username。 */
const ADVISORY_LOCK_NAME = "forum_rbac_backfill";

type CliOptions = {
  apply: boolean;
  rootEmail: string | null;
  forceRoot: boolean;
};

function parseArgs(argv: readonly string[]): CliOptions {
  const apply = argv.includes("--apply");
  const forceRoot = argv.includes("--force-root");
  const rootEmailArg = argv.find((arg) => arg.startsWith("--root-email="));

  return {
    apply,
    forceRoot,
    rootEmail: rootEmailArg
      ? rootEmailArg.slice("--root-email=".length).trim().toLowerCase()
      : null,
  };
}

function printHeader(options: CliOptions) {
  console.log("═".repeat(72));
  console.log("RBAC 回填脚本");
  console.log(`模式      ：${options.apply ? "APPLY（会写入数据库）" : "DRY-RUN（只读，不写入）"}`);
  console.log(`指定 root ：${options.rootEmail ?? "（未指定）"}${options.forceRoot ? "  [--force-root]" : ""}`);
  console.log("═".repeat(72));
}

/** 数据库中的组视图；dry-run 时缺失的系统组用占位 id 补上，保证可预览。 */
type GroupView = {
  id: string;
  slug: string;
  legacyRole: string | null;
  isPendingCreate: boolean;
};

/** 1-2. 灌入权限注册表与系统用户组（与初始化页面共用同一实现）。 */
async function seedCatalog(prisma: PrismaInstance, dryRun: boolean) {
  return seedRbacCatalog(prisma, { dryRun });
}

/** 3. 构建组视图；dry-run 时缺失的系统组带占位 id，保证可预览。 */
function buildGroupViewFromSeed(
  seedResult: SeedCatalogResult,
): Map<string, GroupView> {
  const view = new Map<string, GroupView>();

  for (const [slug, info] of seedResult.groupIdsBySlug) {
    const seed = SYSTEM_GROUP_SEEDS.find((item) => item.slug === slug);
    view.set(slug, {
      id: info.id,
      slug,
      legacyRole: seed?.legacyRole ?? null,
      isPendingCreate: info.pendingCreate,
    });
  }

  return view;
}
type UserRow = {
  id: string;
  email: string | null;
  name: string | null;
  role: string;
  uid: number | null;
  username: string | null;
  primaryGroupId: string | null;
  permissionsVersion: number;
  createdAt: Date;
};

type UserPlan = {
  id: string;
  email: string | null;
  uid: number;
  username: string;
  primaryGroupSlug: string;
  currentRole: string;
  nextRole: string;
  /** 需要写入的字段；为空表示该用户已是最新状态。 */
  changes: {
    uid?: number;
    username?: string;
    primaryGroupId?: string;
    role?: string;
    permissionsVersion?: number;
  };
  needsMembership: boolean;
  needsUpdate: boolean;
  warnings: string[];
};

/** 4. 为所有用户规划 uid / username / 主组，并算出最小变更集。 */
async function planUsers(
  prisma: PrismaInstance,
  groupsBySlug: Map<string, GroupView>,
): Promise<{ plans: UserPlan[]; warnings: string[] }> {
  const users: UserRow[] = await prisma.user.findMany({
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      uid: true,
      username: true,
      primaryGroupId: true,
      permissionsVersion: true,
      createdAt: true,
    },
  });

  const takenUsernames = new Set<string>(
    users.map((user) => user.username).filter((value): value is string => Boolean(value)),
  );

  const existingMemberships = await prisma.userGroupMember.findMany({
    select: { userId: true, groupId: true },
  });
  const membershipKeys = new Set(
    existingMemberships.map((row) => `${row.userId}:${row.groupId}`),
  );

  const maxUid = users.reduce((max, user) => Math.max(max, user.uid ?? 0), 0);
  let nextUid = Math.max(maxUid + 1, FIRST_REGULAR_UID);

  const groupSlugByLegacyRole = new Map<string, string>();
  for (const group of groupsBySlug.values()) {
    if (group.legacyRole) {
      groupSlugByLegacyRole.set(group.legacyRole, group.slug);
    }
  }

  const defaultGroupSlug = SYSTEM_GROUP_SLUGS.USER;
  const plans: UserPlan[] = [];
  const warnings: string[] = [];

  for (const user of users) {
    const userWarnings: string[] = [];

    const uid = user.uid ?? nextUid;
    if (user.uid === null) {
      nextUid = Math.max(nextUid, uid + 1);
    }

    let username = user.username ?? "";
    let usernameAssigned = false;

    if (!username) {
      const base =
        deriveUsernameFromEmail(user.email)
        || sanitizeUsernameCandidate(user.name ?? "")
        || deriveFallbackUsername(uid);

      const chosen = buildUsernameCandidates(base).find(
        (candidate) => !takenUsernames.has(candidate) && !isReservedUsername(candidate),
      );

      if (chosen) {
        username = chosen;
      } else {
        let fallback = deriveFallbackUsername(uid);
        let suffix = 0;
        while (takenUsernames.has(fallback) || isReservedUsername(fallback)) {
          suffix += 1;
          fallback = deriveFallbackUsername(uid + suffix * 100000);
        }
        username = fallback;
        userWarnings.push(`无法从邮箱/昵称派生登录名，已使用兜底值 ${username}`);
      }

      takenUsernames.add(username);
      usernameAssigned = true;
    }

    let primaryGroupSlug = groupSlugByLegacyRole.get(user.role) ?? null;
    if (!primaryGroupSlug) {
      primaryGroupSlug = defaultGroupSlug;
      if (!KNOWN_LEGACY_ROLES.has(user.role)) {
        userWarnings.push(`未知角色 "${user.role}"，已归入默认组 ${defaultGroupSlug}`);
      }
    }

    const primaryGroup = groupsBySlug.get(primaryGroupSlug);
    if (!primaryGroup) {
      throw new Error(`主组 ${primaryGroupSlug} 既不在数据库中也不在种子定义里`);
    }

    const nextRole = primaryGroup.legacyRole ?? defaultGroupSlug;

    const changes: UserPlan["changes"] = {};
    if (user.uid === null) {
      changes.uid = uid;
    }
    if (usernameAssigned) {
      changes.username = username;
    }
    if (user.primaryGroupId !== primaryGroup.id && !primaryGroup.isPendingCreate) {
      changes.primaryGroupId = primaryGroup.id;
    }
    if (user.role !== nextRole) {
      changes.role = nextRole;
    }
    // permissionsVersion 只做「从 0 提升到 1」，绝不重置已有值，
    // 否则会把已经失效的旧 JWT 重新变成有效。
    if (user.permissionsVersion === 0) {
      changes.permissionsVersion = 1;
    }

    const needsMembership = !membershipKeys.has(`${user.id}:${primaryGroup.id}`);
    const needsUpdate = Object.keys(changes).length > 0;

    plans.push({
      id: user.id,
      email: user.email,
      uid,
      username,
      primaryGroupSlug,
      currentRole: user.role,
      nextRole,
      changes,
      needsMembership,
      needsUpdate,
      warnings: userWarnings,
    });

    warnings.push(...userWarnings.map((warning) => `${user.id}: ${warning}`));
  }

  return { plans, warnings };
}

/** 5. 执行用户回填（分批事务，仅写实际变化的字段）。 */
async function applyUserPlans(
  prisma: PrismaInstance,
  plans: readonly UserPlan[],
  groupsBySlug: Map<string, GroupView>,
): Promise<{ usersUpdated: number; usersSkipped: number; membershipsCreated: number; audited: number }> {
  let usersUpdated = 0;
  let usersSkipped = 0;
  let membershipsCreated = 0;
  let audited = 0;

  for (let offset = 0; offset < plans.length; offset += BATCH_SIZE) {
    const batch = plans.slice(offset, offset + BATCH_SIZE);

    await prisma.$transaction(async (tx) => {
      for (const plan of batch) {
        const group = groupsBySlug.get(plan.primaryGroupSlug);
        if (!group) {
          throw new Error(`主组 ${plan.primaryGroupSlug} 不存在，无法回填用户 ${plan.id}`);
        }

        if (plan.needsUpdate) {
          await tx.user.update({ where: { id: plan.id }, data: plan.changes });
          usersUpdated += 1;
        } else {
          usersSkipped += 1;
        }

        if (plan.needsMembership && !group.isPendingCreate) {
          await tx.userGroupMember.upsert({
            where: { userId_groupId: { userId: plan.id, groupId: group.id } },
            create: { userId: plan.id, groupId: group.id },
            update: {},
          });
          membershipsCreated += 1;
        }

        // 角色被改写时留审计痕迹，保留改写前的值。
        if (plan.changes.role) {
          await recordAudit(
            {
              actorId: null,
              actorName: "system:backfill-rbac",
              action: AUDIT_ACTIONS.USER_PRIMARY_GROUP_CHANGE,
              targetType: "user",
              targetId: plan.id,
              targetLabel: plan.email ?? plan.username,
              reason: "RBAC 回填：按主用户组同步角色镜像列",
              before: { role: plan.currentRole },
              after: { role: plan.nextRole, primaryGroup: plan.primaryGroupSlug },
              metadata: { source: "scripts/backfill-rbac.ts" },
            },
            tx,
          );
          audited += 1;
        }
      }
    });
  }

  return { usersUpdated, usersSkipped, membershipsCreated, audited };
}

async function main(prisma: PrismaInstance, options: CliOptions) {
  printHeader(options);

  const apply = options.apply;

  // 命名锁：防止并发运行，也避免与注册流程同时分配 uid/username。
  const lockRow = await prisma.$queryRaw<Array<{ acquired: number | bigint }>>`
    SELECT GET_LOCK(${ADVISORY_LOCK_NAME}, 30) AS acquired
  `;
  const acquired = Number(lockRow[0]?.acquired ?? 0);

  if (acquired !== 1) {
    throw new Error("无法获取回填锁（另一实例正在运行？），请稍后重试。");
  }

  try {
    // ── 1-2. 权限注册表 + 系统用户组（与初始化页面共用同一实现）──
    const seedResult: SeedCatalogResult = await seedCatalog(prisma, !apply);
    console.log(
      `\n[1/4] 权限注册表：共 ${seedResult.permissionsTotal} 项，`
      + `新增 ${seedResult.permissionsCreated}，更新 ${seedResult.permissionsUpdated}`,
    );
    if (seedResult.stalePermissionKeys.length > 0) {
      console.log(
        `      ⚠ 数据库中有 ${seedResult.stalePermissionKeys.length} 个权限已从注册表移除（未删除，请人工确认）：`,
        seedResult.stalePermissionKeys.join(", "),
      );
    }
    console.log(
      `[2/4] 系统用户组：新增 ${seedResult.groupsCreated.length} 个`
      + `${seedResult.groupsCreated.length ? ` (${seedResult.groupsCreated.join(", ")})` : ""}，`
      + `更新 ${seedResult.groupsUpdated.length} 个，`
      + `授权 ${seedResult.permissionsToGrant} 条，回收 ${seedResult.permissionsToRevoke} 条`,
    );

    const groupsBySlug = buildGroupViewFromSeed(seedResult);

    // ── 空库：只灌目录数据，用户相关步骤全部跳过 ──────────
    // 空库的 root 由首次初始化页面（/setup）创建，命令行不猜也不造。
    if ((await prisma.user.count()) === 0) {
      console.log(
        "\nℹ 数据库里还没有任何用户，已跳过 root 归属与用户回填。\n"
        + "  请部署后访问站点，初始化页面（/setup）会引导创建第一个超级管理员。",
      );
      return;
    }

    // ── 3. root 归属检查 ────────────────────────────────
    const rootGroup = groupsBySlug.get(SYSTEM_GROUP_SLUGS.ROOT);
    if (!rootGroup) {
      throw new Error("root 用户组缺失（既不在数据库也不在种子中）。");
    }

    const existingRootUsers = await prisma.user.findMany({
      where: { role: "super_admin" },
      select: { id: true, email: true, name: true, role: true },
    });

    const rootMembers = new Map<string, { id: string; email: string | null; name: string | null }>();
    for (const user of existingRootUsers) {
      rootMembers.set(user.id, user);
    }

    if (options.rootEmail) {
      const target = await prisma.user.findUnique({
        where: { email: options.rootEmail },
        select: { id: true, email: true, name: true, role: true },
      });

      if (!target) {
        throw new Error(
          `--root-email=${options.rootEmail} 在数据库中不存在，请检查邮箱是否正确。`,
        );
      }

      const isAlreadyPrivileged = target.role === "admin" || target.role === "super_admin";

      if (!isAlreadyPrivileged && !options.forceRoot) {
        throw new Error(
          `--root-email=${options.rootEmail} 当前角色是 "${target.role}"，不是管理员。\n`
          + "把普通用户提升为超级管理员是高风险操作，需要显式确认：\n"
          + `  npx tsx scripts/backfill-rbac.ts --apply --root-email=${options.rootEmail} --force-root`,
        );
      }

      rootMembers.set(target.id, target);
    }

    if (rootMembers.size === 0) {
      throw new Error(
        "数据库中没有任何 super_admin，且未通过 --root-email 指定超级管理员。\n"
        + "请先决定由谁担任 root（超级管理员），例如：\n"
        + "  npx tsx scripts/backfill-rbac.ts --apply --root-email=you@example.com\n"
        + "本脚本不会自动猜测，以免把 root 权限授予错误的账号。",
      );
    }

    console.log(
      `[3/4] root 归属：${rootMembers.size} 个账号 `
      + `(${Array.from(rootMembers.values()).map((member) => member.email ?? member.id).join(", ")})`,
    );

    // ── 4. 用户回填 ─────────────────────────────────────
    const { plans, warnings } = await planUsers(prisma, groupsBySlug);

    // root 成员的主组强制为 root
    for (const plan of plans) {
      if (rootMembers.has(plan.id)) {
        plan.primaryGroupSlug = SYSTEM_GROUP_SLUGS.ROOT;
        plan.nextRole = rootGroup.legacyRole ?? "super_admin";

        if (!rootGroup.isPendingCreate && plan.changes.primaryGroupId !== undefined) {
          plan.changes.primaryGroupId = rootGroup.id;
        }
        if (plan.currentRole !== plan.nextRole) {
          plan.changes.role = plan.nextRole;
        }
        plan.needsUpdate = Object.keys(plan.changes).length > 0;
      }
    }

    const pendingChanges = plans.filter((plan) => plan.needsUpdate).length;
    const pendingMemberships = plans.filter((plan) => plan.needsMembership).length;

    let usersUpdated = pendingChanges;
    let usersSkipped = plans.length - pendingChanges;
    let membershipsCreated = pendingMemberships;
    let audited = plans.filter((plan) => plan.changes.role).length;

    if (apply) {
      const result = await applyUserPlans(prisma, plans, groupsBySlug);
      usersUpdated = result.usersUpdated;
      usersSkipped = result.usersSkipped;
      membershipsCreated = result.membershipsCreated;
      audited = result.audited;
    }

    console.log(
      `[4/4] 用户回填：扫描 ${plans.length} 个用户，`
      + `${apply ? "写入" : "待写入"} ${usersUpdated} 个，`
      + `已是最新 ${usersSkipped} 个，`
      + `主组成员关系 +${membershipsCreated} 条，`
      + `角色变更审计 ${audited} 条`,
    );

    if (warnings.length > 0) {
      console.log(`\n⚠ 警告 ${warnings.length} 条：`);
      for (const warning of warnings.slice(0, 50)) {
        console.log(`  - ${warning}`);
      }
      if (warnings.length > 50) {
        console.log(`  … 其余 ${warnings.length - 50} 条已省略`);
      }
    }

    console.log("\n用户回填抽样（前 10 条）：");
    console.table(
      plans.slice(0, 10).map((plan) => ({
        id: plan.id.slice(0, 8),
        email: plan.email ?? "-",
        uid: plan.uid,
        username: plan.username,
        role: `${plan.currentRole} → ${plan.nextRole}`,
        group: plan.primaryGroupSlug,
        action: plan.needsUpdate ? "update" : "unchanged",
      })),
    );

    console.log(`\n权限注册表键总数：${ALL_PERMISSION_KEYS.length}`);
    console.log(
      apply
        ? "\n✅ APPLY 完成。再次运行本脚本应当显示「待写入 0 个」，以此验证幂等。"
        : "\nℹ DRY-RUN 完成，未写入任何数据。确认无误后加 --apply 执行。",
    );
  } finally {
    await prisma.$queryRaw`SELECT RELEASE_LOCK(${ADVISORY_LOCK_NAME})`;
  }
}

async function run() {
  loadEnvConfig(process.cwd());

  const options = parseArgs(process.argv.slice(2));
  const { prisma } = await import("../src/lib/prisma");

  try {
    await main(prisma, options);
  } finally {
    await prisma.$disconnect();
  }
}

run().catch((error: unknown) => {
  console.error("\n❌ 回填失败：");
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

export type { Prisma };
