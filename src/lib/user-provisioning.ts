/**
 * 新用户的初始化配置（provisioning）。
 *
 * 注册（邮箱注册 / GitHub 注册）时，除了写入账号本身，还必须完成：
 * - 分配数字 `uid`
 * - 分配唯一 `username`
 * - 把用户加入「默认用户组」（`isDefault`），写入主组与成员关系
 * - 把 `permissionsVersion` 置为 1
 *
 * 如果不做这一步，用户将没有任何组成员关系，接入权限校验后连发帖都会被拒。
 */

import type { Prisma } from "@/generated";
import { prisma } from "@/lib/prisma";
import {
  buildUsernameCandidates,
  deriveUsernameFromEmail,
  isReservedUsername,
  sanitizeUsernameCandidate,
  validateUsername,
} from "@/lib/username";

type Db = typeof prisma | Prisma.TransactionClient;

/** 新用户 uid 的起始值（与 setup 初始化的 1000 保持同一区间）。 */
const FIRST_REGULAR_UID = 1000;

/** 尝试次数上限，防止死循环。 */
const MAX_RANDOM_ATTEMPTS = 20;

export type ProvisionInput = {
  userId: string;
  email: string | null;
  name?: string | null;
  /** 用户显式选择的登录名；不合法时会被忽略并走自动派生。 */
  preferredUsername?: string | null;
};

export type ProvisionResult = {
  username: string;
  uid: number;
  primaryGroupId: string | null;
};

/**
 * 分配下一个可用的 uid。
 *
 * 读取当前最大 uid 后 +1；并发冲突由 `User.uid` 唯一索引兜底。
 */
export async function allocateUid(db: Db): Promise<number> {
  const row = await db.user.aggregate({ _max: { uid: true } });
  return Math.max((row._max.uid ?? 0) + 1, FIRST_REGULAR_UID);
}

function isTaken(db: Db, username: string) {
  return db.user.findUnique({ where: { username }, select: { id: true } });
}

/**
 * 选一个尚未被占用的登录名。
 *
 * 依次尝试：用户指定的 → 邮箱前缀 → 昵称 → `user`，再递增后缀；
 * 都失败时退化为随机后缀。保留名会被跳过。
 *
 * @param db - Prisma 客户端或事务客户端
 * @param input - 邮箱 / 昵称 / 首选登录名
 * @returns 可用的登录名
 */
export async function pickAvailableUsername(
  db: Db,
  input: Pick<ProvisionInput, "email" | "name" | "preferredUsername">,
): Promise<string> {
  let base = "";

  if (input.preferredUsername) {
    const validated = validateUsername(input.preferredUsername);
    if (validated.ok) {
      base = validated.username;
    }
  }

  if (!base) {
    base =
      deriveUsernameFromEmail(input.email)
      || sanitizeUsernameCandidate(input.name ?? "")
      || "user";
  }

  for (const candidate of buildUsernameCandidates(base, 50)) {
    if (isReservedUsername(candidate)) {
      continue;
    }

    if (!(await isTaken(db, candidate))) {
      return candidate;
    }
  }

  // 极端兜底：附加随机数字后缀
  for (let attempt = 0; attempt < MAX_RANDOM_ATTEMPTS; attempt += 1) {
    const suffix = Math.floor(Math.random() * 9000) + 1000;
    const candidate = `${base.slice(0, 24)}_${suffix}`;

    if (isReservedUsername(candidate)) {
      continue;
    }

    if (!(await isTaken(db, candidate))) {
      return candidate;
    }
  }

  throw new Error("无法为新用户分配唯一登录名");
}

/**
 * 为新创建的用户补齐身份与默认用户组。
 *
 * 必须在创建用户之后、同一事务内调用。
 *
 * @param db - 事务客户端
 * @param input - 用户 id 与派生登录名所需的信息
 * @returns 分配到的 username / uid / 主组
 */
export async function provisionNewUser(
  db: Db,
  input: ProvisionInput,
): Promise<ProvisionResult> {
  const username = await pickAvailableUsername(db, input);
  const uid = await allocateUid(db);

  const defaultGroup = await db.userGroup.findFirst({
    where: { isDefault: true },
    select: { id: true, legacyRole: true },
  });

  if (!defaultGroup) {
    console.warn(
      "[provisioning] 未找到默认用户组（isDefault=true）。请确认已执行 scripts/backfill-rbac.ts 或 /setup 初始化。",
    );
  }

  await db.user.update({
    where: { id: input.userId },
    data: {
      username,
      uid,
      permissionsVersion: 1,
      ...(defaultGroup
        ? { primaryGroupId: defaultGroup.id, role: defaultGroup.legacyRole ?? "user" }
        : {}),
    },
  });

  if (defaultGroup) {
    await db.userGroupMember.create({
      data: { userId: input.userId, groupId: defaultGroup.id },
    });
  }

  return { username, uid, primaryGroupId: defaultGroup?.id ?? null };
}
