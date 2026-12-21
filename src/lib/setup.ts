/**
 * 首次初始化（bootstrap）流程。
 *
 * 背景：新部署的数据库是空的——既没有用户，也没有权限注册表和用户组。
 * 此时站点必须先引导出一个超级管理员（root），否则没有任何人能管理它。
 *
 * 安全模型（很重要）：
 * - 初始化页面**只在数据库完全没有任何用户时**可用。
 * - 一旦存在任何用户，初始化页面与初始化接口都返回 404，永久禁用。
 * - 这样避免「库里已有真实用户，却被路人抢先占走 root」的提权风险。
 *
 * 如果数据库有用户但没有 root（例如历史数据未回填），本模块**不会**开放
 * 初始化页面，而是要求运维使用 `scripts/backfill-rbac.ts --root-email=...`。
 */

import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { SYSTEM_GROUP_SLUGS } from "@/lib/permissions";
import { seedRbacCatalog } from "@/lib/rbac-seed";
import {
  isValidAccountEmail,
  isValidAccountPassword,
  normalizeEmail,
} from "@/lib/account-security";
import { validateUsername } from "@/lib/username";

/** 创建 root 用户时使用的 MySQL 命名锁，避免并发初始化产生两个 root。 */
const SETUP_LOCK_NAME = "forum_setup_root";

export type SetupReason =
  /** 数据库完全没有用户——需要初始化。 */
  | "EMPTY_DATABASE"
  /** 已有 root，站点正常。 */
  | "READY"
  /** 有用户但没有 root——需要运维用命令行处理，不开放初始化页面。 */
  | "MISSING_ROOT"
  /** 无法判断（数据库不可用等）——不重定向，避免把整站导向初始化页。 */
  | "UNKNOWN";

export type SetupState = {
  /** 是否应该把用户重定向到 /setup。 */
  required: boolean;
  reason: SetupReason;
  userCount: number;
  rootCount: number;
};

const NOT_REQUIRED: SetupState = {
  required: false,
  reason: "UNKNOWN",
  userCount: 0,
  rootCount: 0,
};

/**
 * 进程内缓存。
 *
 * 「初始化已完成」是单向状态，一旦为真就永久缓存，后续请求零数据库开销。
 * 「需要初始化」只缓存很短时间，以便初始化完成后立刻生效。
 */
let cachedReady: SetupState | null = null;
let cachedRequired: { state: SetupState; expiresAt: number } | null = null;

const REQUIRED_CACHE_TTL_MS = 3_000;

/** 清空进程内缓存（供测试与初始化完成后调用）。 */
export function resetSetupCache(): void {
  cachedReady = null;
  cachedRequired = null;
}

/** 判断某状态是否代表「初始化已完成」。 */
function isReadyState(state: SetupState): boolean {
  return state.reason === "READY";
}

/**
 * 检测初始化状态。
 *
 * @param options.forceRefresh - 跳过缓存，强制查库（初始化接口内部使用）
 * @returns 初始化状态
 */
export async function getSetupState(
  options: { forceRefresh?: boolean } = {},
): Promise<SetupState> {
  if (!options.forceRefresh) {
    if (cachedReady) {
      return cachedReady;
    }

    if (cachedRequired && cachedRequired.expiresAt > Date.now()) {
      return cachedRequired.state;
    }
  }

  // 构建期不查库：CI 里的 DATABASE_URL 是占位值，连不上。
  // 初始化检测只在运行时（middleware / 页面）有意义。
  if (process.env.NEXT_PHASE === "phase-production-build") {
    return NOT_REQUIRED;
  }

  try {
    const [userCount, rootCount] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({
        where: {
          OR: [
            { role: "super_admin" },
            { primaryGroup: { wildcard: true } },
          ],
        },
      }),
    ]);

    let state: SetupState;

    if (userCount === 0) {
      state = { required: true, reason: "EMPTY_DATABASE", userCount, rootCount };
    } else if (rootCount === 0) {
      state = { required: false, reason: "MISSING_ROOT", userCount, rootCount };
    } else {
      state = { required: false, reason: "READY", userCount, rootCount };
    }

    if (isReadyState(state)) {
      cachedReady = state;
      cachedRequired = null;
    } else if (state.required) {
      cachedRequired = { state, expiresAt: Date.now() + REQUIRED_CACHE_TTL_MS };
    } else {
      // MISSING_ROOT 不是单向状态（运维可能随后回填），短暂缓存即可。
      cachedRequired = { state, expiresAt: Date.now() + REQUIRED_CACHE_TTL_MS };
    }

    return state;
  } catch (error) {
    console.error("Setup state detection failed:", error);
    // 数据库不可用时不重定向：初始化页面同样连不上库，
    // 把整站导向它只会让故障更严重。
    return NOT_REQUIRED;
  }
}

/** 是否应当开放初始化页面 / 接口。 */
export async function isSetupRequired(): Promise<boolean> {
  const state = await getSetupState();
  return state.required;
}

export type CreateRootInput = {
  email: unknown;
  username: unknown;
  password: unknown;
  name?: unknown;
};

export type CreateRootResult =
  | { ok: true; userId: string; email: string; username: string }
  | { ok: false; status: 400 | 403 | 409 | 500; error: string };

const MAX_NAME_LENGTH = 50;

/**
 * 创建初始超级管理员（root）。
 *
 * 全过程在单个事务 + MySQL 命名锁内完成，保证并发请求下只会产生一个 root。
 *
 * @param input - 表单输入
 * @returns 创建结果
 */
export async function createInitialRoot(
  input: CreateRootInput,
): Promise<CreateRootResult> {
  const rawEmail = typeof input.email === "string" ? normalizeEmail(input.email) : "";
  const rawPassword = typeof input.password === "string" ? input.password : "";
  const rawName = typeof input.name === "string" ? input.name.trim() : "";

  if (!rawEmail || !isValidAccountEmail(rawEmail)) {
    return { ok: false, status: 400, error: "请输入有效的邮箱地址" };
  }

  const usernameResult = validateUsername(input.username);
  if (!usernameResult.ok) {
    return { ok: false, status: 400, error: usernameResult.message };
  }

  if (!isValidAccountPassword(rawPassword)) {
    return { ok: false, status: 400, error: "密码长度需在 6 到 128 个字符之间" };
  }

  if (rawName.length > MAX_NAME_LENGTH) {
    return { ok: false, status: 400, error: `昵称最多 ${MAX_NAME_LENGTH} 个字符` };
  }

  const username = usernameResult.username;
  const displayName = rawName || username;
  const passwordHash = await bcrypt.hash(rawPassword, 10);

  try {
    const result = await prisma.$transaction(async (tx) => {
      // 命名锁：并发初始化时只允许一个请求进入临界区。
      const lockRows = await tx.$queryRaw<Array<{ acquired: number | bigint | null }>>`
        SELECT GET_LOCK(${SETUP_LOCK_NAME}, 10) AS acquired
      `;

      if (Number(lockRows[0]?.acquired ?? 0) !== 1) {
        return { ok: false as const, status: 409 as const, error: "初始化正在进行中，请稍后重试" };
      }

      try {
        // 临界区内重新校验：库中必须仍然没有任何用户。
        const userCount = await tx.user.count();
        if (userCount > 0) {
          return {
            ok: false as const,
            status: 403 as const,
            error: "站点已完成初始化，无法再次创建超级管理员",
          };
        }

        const existingEmail = await tx.user.findUnique({
          where: { email: rawEmail },
          select: { id: true },
        });
        if (existingEmail) {
          return { ok: false as const, status: 409 as const, error: "该邮箱已被使用" };
        }

        const existingUsername = await tx.user.findUnique({
          where: { username },
          select: { id: true },
        });
        if (existingUsername) {
          return { ok: false as const, status: 409 as const, error: "该登录名已被使用" };
        }

        // 一并灌入权限注册表与系统用户组（新库中它们是空的）。
        const seedResult = await seedRbacCatalog(tx);
        const rootGroupId = seedResult.groupIdsBySlug.get(SYSTEM_GROUP_SLUGS.ROOT)?.id;

        if (!rootGroupId) {
          return { ok: false as const, status: 500 as const, error: "root 用户组创建失败" };
        }

        const created = await tx.user.create({
          data: {
            email: rawEmail,
            username,
            name: displayName,
            password: passwordHash,
            role: "super_admin",
            uid: 1000,
            primaryGroupId: rootGroupId,
            permissionsVersion: 1,
          },
          select: { id: true, email: true, username: true },
        });

        await tx.userGroupMember.create({
          data: { userId: created.id, groupId: rootGroupId },
        });

        return {
          ok: true as const,
          userId: created.id,
          email: created.email ?? rawEmail,
          username: created.username ?? username,
        };
      } finally {
        await tx.$queryRaw`SELECT RELEASE_LOCK(${SETUP_LOCK_NAME})`;
      }
    });

    if (result.ok) {
      // 初始化完成 → 立即让缓存反映「已就绪」，避免后续请求仍被重定向。
      resetSetupCache();
      cachedReady = {
        required: false,
        reason: "READY",
        userCount: 1,
        rootCount: 1,
      };
    }

    return result;
  } catch (error) {
    console.error("Create initial root failed:", error);
    return { ok: false, status: 500, error: "初始化失败，请稍后重试" };
  }
}
