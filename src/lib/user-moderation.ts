/**
 * 封禁 / 禁言的写入规划。
 *
 * 把「管理员点了什么」翻译成「数据库要改哪些字段、要记哪些审计动作」，
 * 这部分是纯函数，便于单测；路由只负责鉴权、取数与落库。
 *
 * 设计要点：
 * - 封禁会 `sessionVersion++`，让目标用户已签发的 JWT 立即失效（等价于踢下线）；
 * - 禁言只 `permissionsVersion++`，因为禁言是「只读」而不是「赶走」，
 *   踢下线会让被禁言的人连帖子都看不了；
 * - 解封 / 解除禁言会清空原因与时间，历史记录留在审计表里。
 */

import { PERMISSIONS, type PermissionKey } from "@/lib/permissions";
import { AUDIT_ACTIONS, type AuditAction } from "@/lib/audit";

/** 请求体里允许出现的封禁 / 禁言意图（尚未校验）。 */
export type RawModerationChange = {
  banned?: unknown;
  bannedUntil?: unknown;
  muted?: unknown;
  mutedUntil?: unknown;
  reason?: unknown;
};

/** 校验通过后的封禁 / 禁言意图。 */
export type ModerationChange = {
  banned?: boolean;
  /** 封禁到期时间；null 表示永久封禁。 */
  bannedUntil?: Date | null;
  muted?: boolean;
  /** 禁言到期时间；必须晚于当前时刻。 */
  mutedUntil?: Date | null;
  reason?: string | null;
};

export type ParseResult =
  | { ok: true; value: ModerationChange }
  | { ok: false; error: string };

/** 封禁原因最大长度，与 `User.banReason` 的列宽一致。 */
export const MAX_BAN_REASON_LENGTH = 500;

function parseOptionalBoolean(value: unknown, field: string): boolean | undefined | string {
  if (value === undefined) {
    return undefined;
  }

  if (typeof value !== "boolean") {
    return `${field} must be a boolean`;
  }

  return value;
}

function parseOptionalDate(value: unknown, field: string): Date | null | string {
  if (value === undefined || value === null || value === "") {
    return null;
  }

  if (typeof value !== "string") {
    return `${field} must be an ISO date string or null`;
  }

  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    return `${field} is not a valid date`;
  }

  return parsed;
}

/**
 * 校验并归一化请求体里的封禁 / 禁言意图。
 *
 * @param raw - 原始请求体
 * @param now - 判定时刻，用于拒绝「一设置就已经过期」的时间
 * @returns 校验结果
 * @example
 * parseModerationChange({ banned: true, reason: "刷屏" })
 * // { ok: true, value: { banned: true, reason: "刷屏" } }
 */
export function parseModerationChange(
  raw: RawModerationChange,
  now: Date = new Date(),
): ParseResult {
  const banned = parseOptionalBoolean(raw.banned, "banned");
  if (typeof banned === "string") {
    return { ok: false, error: banned };
  }

  const muted = parseOptionalBoolean(raw.muted, "muted");
  if (typeof muted === "string") {
    return { ok: false, error: muted };
  }

  if (banned === undefined && muted === undefined) {
    return { ok: false, error: "banned or muted is required" };
  }

  const bannedUntil = parseOptionalDate(raw.bannedUntil, "bannedUntil");
  if (typeof bannedUntil === "string") {
    return { ok: false, error: bannedUntil };
  }

  const mutedUntil = parseOptionalDate(raw.mutedUntil, "mutedUntil");
  if (typeof mutedUntil === "string") {
    return { ok: false, error: mutedUntil };
  }

  let reason: string | null | undefined;

  if (raw.reason !== undefined && raw.reason !== null) {
    if (typeof raw.reason !== "string") {
      return { ok: false, error: "reason must be a string" };
    }

    const trimmed = raw.reason.trim();

    if (trimmed.length > MAX_BAN_REASON_LENGTH) {
      return { ok: false, error: `reason must be at most ${MAX_BAN_REASON_LENGTH} characters` };
    }

    reason = trimmed || null;
  }

  // 拒绝「设置成已经过期」的到期时间，否则会出现「刚封禁就自动解封」的迷惑状态。
  if (banned === true && bannedUntil && bannedUntil.getTime() <= now.getTime()) {
    return { ok: false, error: "bannedUntil must be in the future" };
  }

  if (muted === true) {
    if (!mutedUntil) {
      return { ok: false, error: "mutedUntil is required when muting" };
    }

    if (mutedUntil.getTime() <= now.getTime()) {
      return { ok: false, error: "mutedUntil must be in the future" };
    }
  }

  return {
    ok: true,
    value: {
      ...(banned === undefined ? {} : { banned }),
      ...(banned === undefined ? {} : { bannedUntil: banned ? bannedUntil : null }),
      ...(muted === undefined ? {} : { muted }),
      ...(muted === undefined ? {} : { mutedUntil: muted ? mutedUntil : null }),
      ...(reason === undefined ? {} : { reason }),
    },
  };
}

/** 目标用户当前的封禁 / 禁言字段。 */
export type ModerationCurrentState = {
  banned: boolean;
  bannedUntil: Date | null;
  mutedUntil: Date | null;
};

/** Prisma update 的 data 片段（结构化类型，避免引入 Prisma 运行时依赖）。 */
export type ModerationUpdateData = {
  banned?: boolean;
  bannedAt?: Date | null;
  bannedUntil?: Date | null;
  bannedById?: string | null;
  banReason?: string | null;
  mutedUntil?: Date | null;
  sessionVersion?: { increment: number };
  permissionsVersion?: { increment: number };
};

export type ModerationPlan = {
  data: ModerationUpdateData;
  /** 需要写入的审计动作（可能同时包含封禁与禁言）。 */
  actions: AuditAction[];
  /** 状态是否真的发生了变化（没变化就不写审计）。 */
  changed: boolean;
};

/**
 * 由当前状态与目标状态算出 Prisma update 与审计动作。
 *
 * @param current - 目标用户当前的封禁 / 禁言字段
 * @param change - 校验后的意图
 * @param actorId - 执行者 id，写入 `bannedById`
 * @param now - 判定时刻
 * @returns 更新计划
 * @example
 * planModerationUpdate(
 *   { banned: false, bannedUntil: null, mutedUntil: null },
 *   { banned: true, bannedUntil: null, reason: "刷屏" },
 *   "admin-1",
 * )
 */
export function planModerationUpdate(
  current: ModerationCurrentState,
  change: ModerationChange,
  actorId: string,
  now: Date = new Date(),
): ModerationPlan {
  const data: ModerationUpdateData = {};
  const actions: AuditAction[] = [];
  let changed = false;

  if (change.banned !== undefined) {
    if (change.banned) {
      const bannedUntil = change.bannedUntil ?? null;
      // 已经是封禁状态时只延长 / 调整到期时间，保留最初的 bannedAt。
      const bannedAt = current.banned ? undefined : now;

      if (!current.banned) {
        changed = true;
      } else if ((current.bannedUntil?.getTime() ?? null) !== (bannedUntil?.getTime() ?? null)) {
        changed = true;
      }

      data.banned = true;
      data.bannedUntil = bannedUntil;
      data.bannedById = actorId;
      data.banReason = change.reason ?? null;
      if (bannedAt) {
        data.bannedAt = bannedAt;
      }
      actions.push(AUDIT_ACTIONS.USER_BAN);
    } else if (current.banned) {
      changed = true;
      data.banned = false;
      data.bannedAt = null;
      data.bannedUntil = null;
      data.bannedById = null;
      data.banReason = null;
      actions.push(AUDIT_ACTIONS.USER_UNBAN);
    }
  }

  if (change.muted !== undefined) {
    if (change.muted) {
      const mutedUntil = change.mutedUntil ?? null;

      if ((current.mutedUntil?.getTime() ?? null) !== (mutedUntil?.getTime() ?? null)) {
        changed = true;
      }

      data.mutedUntil = mutedUntil;
      actions.push(AUDIT_ACTIONS.USER_MUTE);
    } else if (current.mutedUntil) {
      changed = true;
      data.mutedUntil = null;
      actions.push(AUDIT_ACTIONS.USER_UNMUTE);
    }
  }

  // 会话失效：封禁 / 解封必须让已签发的 JWT 立即失效（踢下线）；
  // 禁言只是「只读」而不是「赶走」，只标记权限快照过期。
  if (changed) {
    data.permissionsVersion = { increment: 1 };

    if (data.banned !== undefined) {
      data.sessionVersion = { increment: 1 };
    }
  }

  return { data, actions, changed };
}

/**
 * 执行封禁 / 禁言所需的权限键。
 *
 * 目标是管理员时，封禁需要 `user.ban.admin`（仅超级管理员持有），
 * 与 `canManageUser` 的「同级别不能互相操作」规则配套。
 *
 * @param change - 校验后的意图
 * @param targetIsAdmin - 目标用户是否为管理员
 * @returns 需要同时具备的权限键
 */
export function requiredModerationPermissions(
  change: ModerationChange,
  targetIsAdmin: boolean,
): PermissionKey[] {
  const keys: PermissionKey[] = [];

  if (change.banned !== undefined) {
    keys.push(targetIsAdmin ? PERMISSIONS.USER_BAN_ADMIN : PERMISSIONS.USER_BAN);
  }

  if (change.muted !== undefined) {
    keys.push(PERMISSIONS.USER_MUTE);
  }

  return keys;
}
