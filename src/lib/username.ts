/**
 * 登录名（username）的校验、归一化与候选派生。
 *
 * 设计目标：给每个用户一个稳定、唯一、可用于登录的标识，
 * 与可自由修改的展示昵称 `name` 分离（Linux 的 `login name` vs `GECOS`）。
 */

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 32;

/**
 * 登录名规则：小写字母或下划线开头，其余为小写字母 / 数字 / 下划线 / 连字符。
 * 与常见 Linux 用户名习惯保持一致，同时避免与 @提及 语法冲突。
 */
export const USERNAME_PATTERN = /^[a-z_][a-z0-9_-]*$/;

/**
 * 保留登录名：避免与站内路由、角色名、系统概念冲突。
 */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  // 角色与系统
  "admin",
  "administrator",
  "root",
  "system",
  "sys",
  "superadmin",
  "super_admin",
  "moderator",
  "mod",
  "staff",
  "official",
  "support",
  "help",
  "owner",
  "guest",
  "anonymous",
  "null",
  "undefined",
  "true",
  "false",
  "self",
  // 站内路由
  "api",
  "www",
  "app",
  "admin_panel",
  "user",
  "users",
  "profile",
  "post",
  "posts",
  "topic",
  "topics",
  "comment",
  "comments",
  "search",
  "settings",
  "notification",
  "notifications",
  "login",
  "logout",
  "signin",
  "signup",
  "register",
  "auth",
  "dashboard",
  "audit",
  "internal",
  "internaltes",
  "internaltest",
  "devtools",
  "dev-tools",
  "release",
  "music",
  "editor",
]);

export type UsernameValidationFailureReason =
  | "EMPTY"
  | "TOO_SHORT"
  | "TOO_LONG"
  | "INVALID_FORMAT"
  | "RESERVED";

export type UsernameValidationResult =
  | { ok: true; username: string }
  | { ok: false; reason: UsernameValidationFailureReason; message: string };

const FAILURE_MESSAGES: Record<UsernameValidationFailureReason, string> = {
  EMPTY: "请输入登录名",
  TOO_SHORT: `登录名至少 ${USERNAME_MIN_LENGTH} 个字符`,
  TOO_LONG: `登录名最多 ${USERNAME_MAX_LENGTH} 个字符`,
  INVALID_FORMAT: "登录名只能包含小写字母、数字、下划线和连字符，且需以字母或下划线开头",
  RESERVED: "该登录名已被系统保留，请换一个",
};

/**
 * 归一化登录名：去除首尾空白并转为小写。
 *
 * 不做字符清洗——非法字符应由校验函数拒绝，而不是静默改写。
 *
 * @param raw - 原始输入
 * @returns 归一化后的字符串
 * @example
 * normalizeUsername("  Alice ") // "alice"
 */
export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * 判断字符串是否为保留登录名。
 *
 * @param value - 已归一化的登录名
 * @returns 命中保留名单时返回 true
 */
export function isReservedUsername(value: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(value));
}

/**
 * 校验登录名（内部会先归一化）。
 *
 * @param raw - 原始输入
 * @returns 校验结果；失败时带上中文提示与机器可读原因
 * @example
 * validateUsername("Alice_01") // { ok: true, username: "alice_01" }
 * validateUsername("admin")    // { ok: false, reason: "RESERVED", ... }
 */
export function validateUsername(raw: unknown): UsernameValidationResult {
  if (typeof raw !== "string") {
    return { ok: false, reason: "EMPTY", message: FAILURE_MESSAGES.EMPTY };
  }

  const username = normalizeUsername(raw);

  if (!username) {
    return { ok: false, reason: "EMPTY", message: FAILURE_MESSAGES.EMPTY };
  }

  if (username.length < USERNAME_MIN_LENGTH) {
    return { ok: false, reason: "TOO_SHORT", message: FAILURE_MESSAGES.TOO_SHORT };
  }

  if (username.length > USERNAME_MAX_LENGTH) {
    return { ok: false, reason: "TOO_LONG", message: FAILURE_MESSAGES.TOO_LONG };
  }

  if (!USERNAME_PATTERN.test(username)) {
    return { ok: false, reason: "INVALID_FORMAT", message: FAILURE_MESSAGES.INVALID_FORMAT };
  }

  if (isReservedUsername(username)) {
    return { ok: false, reason: "RESERVED", message: FAILURE_MESSAGES.RESERVED };
  }

  return { ok: true, username };
}

/**
 * 把任意字符串清洗成合法的登录名候选（用于从邮箱前缀、GitHub 登录名派生）。
 *
 * 与 `validateUsername` 的区别：本函数**会**改写非法字符，因此结果仍需
 * 经过唯一性检查；返回空字符串表示无法派生出可用候选。
 *
 * @param raw - 原始素材，例如邮箱前缀或第三方登录名
 * @returns 清洗后的候选登录名（未校验保留名单与唯一性）
 * @example
 * sanitizeUsernameCandidate("3630987098@qq.com") // "u3630987098"
 * sanitizeUsernameCandidate("Zhang San")          // "zhang_san"
 */
export function sanitizeUsernameCandidate(raw: string): string {
  const lowered = raw.trim().toLowerCase();
  // 非字母数字下划线连字符一律替换为下划线
  const replaced = lowered.replace(/[^a-z0-9_-]+/g, "_").replace(/_{2,}/g, "_");
  // 去掉首尾下划线/连字符
  const trimmed = replaced.replace(/^[_-]+/, "").replace(/[_-]+$/, "");

  if (!trimmed) {
    return "";
  }

  // 必须以下划线或字母开头
  const head = /^[a-z_]/.test(trimmed) ? trimmed : `u${trimmed}`;
  const clipped = head.slice(0, USERNAME_MAX_LENGTH);

  return clipped.length >= USERNAME_MIN_LENGTH ? clipped : "";
}

/**
 * 生成登录名候选序列，用于冲突时依次尝试。
 *
 * 先尝试 `base`、`base2` … `base9`，再尝试 `base_10` 起的后缀，
 * 保证结果始终满足长度与格式约束。
 *
 * @param base - 已清洗的基础候选
 * @param limit - 最多生成多少个候选
 * @returns 候选登录名数组
 */
export function buildUsernameCandidates(base: string, limit = 50): string[] {
  const candidates: string[] = [];
  const seed = base.slice(0, USERNAME_MAX_LENGTH);

  if (!seed) {
    return candidates;
  }

  candidates.push(seed);

  for (let suffix = 2; candidates.length < limit; suffix += 1) {
    const suffixText = suffix < 10 ? String(suffix) : `_${suffix}`;
    const room = USERNAME_MAX_LENGTH - suffixText.length;

    if (room < USERNAME_MIN_LENGTH) {
      break;
    }

    candidates.push(`${seed.slice(0, room)}${suffixText}`);
  }

  return candidates;
}

/**
 * 从邮箱地址派生登录名候选。
 *
 * @param email - 邮箱地址
 * @returns 清洗后的候选，无法派生时返回空字符串
 */
export function deriveUsernameFromEmail(email: string | null | undefined): string {
  if (!email) {
    return "";
  }

  const localPart = email.split("@")[0] ?? "";
  return sanitizeUsernameCandidate(localPart);
}

/**
 * 兜底登录名：当邮箱与第三方登录名都无法派生时使用。
 *
 * @param uid - 用户的数字 uid
 * @returns 形如 `user1001` 的候选
 */
export function deriveFallbackUsername(uid: number): string {
  return `user${uid}`;
}
