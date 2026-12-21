/**
 * 封禁 / 禁言的纯函数语义。
 *
 * 从 server-auth 中抽出来，一是便于单测，二是让「到期自动解封」
 * 这类时间相关判定只有一个实现。
 */

/** 判定封禁状态所需的最小用户信息。 */
export type BanStateInput = {
  banned: boolean;
  bannedUntil?: Date | null;
  mutedUntil?: Date | null;
  banReason?: string | null;
};

/** 封禁状态的完整描述，供管理后台与个人页展示。 */
export type BanState = {
  /** 当前是否处于封禁中。 */
  banned: boolean;
  /** 当前是否处于禁言中。 */
  muted: boolean;
  /** 封禁是否已过期（历史上被封禁但已自动解除）。 */
  banExpired: boolean;
  /** 禁言是否已过期。 */
  muteExpired: boolean;
  /** 是否为永久封禁。 */
  permanent: boolean;
  /** 封禁到期时间；永久封禁为 null。 */
  bannedUntil: Date | null;
  /** 禁言到期时间。 */
  mutedUntil: Date | null;
  /** 封禁原因。 */
  reason: string | null;
};

/**
 * 判断封禁是否仍然生效。
 *
 * `bannedUntil` 为空表示永久封禁；否则到期即自动失效。
 *
 * @param user - 用户封禁字段
 * @param now - 判定时刻
 * @returns 仍在封禁中返回 true
 * @example
 * isUserBanned({ banned: true, bannedUntil: null })                       // true
 * isUserBanned({ banned: true, bannedUntil: new Date("2020-01-01") })     // false（已过期）
 */
export function isUserBanned(user: BanStateInput, now: Date = new Date()): boolean {
  if (!user.banned) {
    return false;
  }

  if (!user.bannedUntil) {
    return true;
  }

  return user.bannedUntil.getTime() > now.getTime();
}

/**
 * 判断禁言是否仍然生效。
 *
 * 禁言只影响写操作（发帖 / 评论 / 上传 / 互动），不影响阅读。
 *
 * @param user - 用户封禁字段
 * @param now - 判定时刻
 * @returns 仍在禁言中返回 true
 */
export function isUserMuted(user: BanStateInput, now: Date = new Date()): boolean {
  if (!user.mutedUntil) {
    return false;
  }

  return user.mutedUntil.getTime() > now.getTime();
}

/**
 * 汇总封禁 / 禁言状态，供界面直接渲染。
 *
 * @param user - 用户封禁字段
 * @param now - 判定时刻
 * @returns 状态描述
 */
export function describeBanState(user: BanStateInput, now: Date = new Date()): BanState {
  const banned = isUserBanned(user, now);
  const muted = isUserMuted(user, now);

  return {
    banned,
    muted,
    banExpired: user.banned && !banned,
    muteExpired: Boolean(user.mutedUntil) && !muted,
    permanent: banned && !user.bannedUntil,
    bannedUntil: user.bannedUntil ?? null,
    mutedUntil: user.mutedUntil ?? null,
    reason: user.banReason ?? null,
  };
}

/**
 * 判断用户当前是否被允许执行写操作。
 *
 * @param user - 用户封禁字段
 * @param now - 判定时刻
 * @returns 可写入时返回 true
 */
export function canUserWrite(user: BanStateInput, now: Date = new Date()): boolean {
  return !isUserBanned(user, now) && !isUserMuted(user, now);
}
