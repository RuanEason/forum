/**
 * 特权操作审计。
 *
 * 所有管理动作（封禁、改组、删除内容、执行清理……）都必须留痕，
 * 记录「谁、在什么时候、对谁、做了什么、结果如何、为什么」。
 *
 * 安全约束：写入前会对 before/after 负载做脱敏，
 * 绝不落库密码、令牌、密钥等敏感字段。
 */

import { Prisma, AuditResult } from "@/generated";
import { prisma } from "@/lib/prisma";
import { getClientIpFromHeaders, getUserAgentFromHeaders } from "@/lib/account-security";

/**
 * 审计动作词表。新增动作请在此登记，避免业务代码里散落字符串。
 */
export const AUDIT_ACTIONS = {
  AUTHZ_DENIED: "authz.denied",

  USER_BAN: "user.ban",
  USER_UNBAN: "user.unban",
  USER_MUTE: "user.mute",
  USER_UNMUTE: "user.unmute",
  USER_GROUP_ADD: "user.group.add",
  USER_GROUP_REMOVE: "user.group.remove",
  USER_PRIMARY_GROUP_CHANGE: "user.primary_group.change",
  USER_PERMISSION_OVERRIDE_SET: "user.permission.override.set",
  USER_PERMISSION_OVERRIDE_CLEAR: "user.permission.override.clear",
  USER_SESSION_REVOKE: "user.session.revoke",
  USER_PASSWORD_FORCE_RESET: "user.password.force_reset",
  USER_DELETE: "user.delete",

  GROUP_CREATE: "group.create",
  GROUP_UPDATE: "group.update",
  GROUP_DELETE: "group.delete",

  POST_EDIT: "post.edit",
  POST_DELETE: "post.delete",
  POST_RESTORE: "post.restore",
  POST_PIN: "post.pin",
  POST_UNPIN: "post.unpin",
  POST_ANNOUNCEMENT_ON: "post.announcement.on",
  POST_ANNOUNCEMENT_OFF: "post.announcement.off",

  COMMENT_DELETE: "comment.delete",
  COMMENT_PIN: "comment.pin",
  COMMENT_UNPIN: "comment.unpin",

  ATTACHMENT_DELETE: "attachment.delete",

  TOPIC_UPDATE: "topic.update",
  TOPIC_DELETE: "topic.delete",

  MEDIA_CLEANUP_RUN: "media.cleanup.run",
  PUSH_RETRY: "push.retry",
} as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

/** 负载脱敏时一律丢弃的键（小写比较，命中即整棵子树丢弃）。 */
const SENSITIVE_KEY_PATTERN = /(pass|secret|token|credential|authorization|cookie|apikey|api_key|private|hash|csrf|session)/i;

/** 单个字符串字段的最大长度，超出即截断，避免审计表被大文本撑爆。 */
const MAX_STRING_LENGTH = 500;

/** 负载最大深度，防止恶意深嵌套。 */
const MAX_DEPTH = 6;

/**
 * 递归脱敏任意审计负载。
 *
 * - 键名命中敏感模式 → 整棵子树替换为 `"[已脱敏]"`
 * - 字符串超长 → 截断
 * - 只保留 JSON 可序列化的值
 *
 * @param value - 原始负载
 * @param depth - 当前深度（内部递归使用）
 * @returns 可安全落库的值
 */
export function sanitizeAuditPayload(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) {
    return null;
  }

  if (depth >= MAX_DEPTH) {
    return "[层级过深已省略]";
  }

  if (typeof value === "string") {
    return value.length > MAX_STRING_LENGTH
      ? `${value.slice(0, MAX_STRING_LENGTH)}…[已截断]`
      : value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeAuditPayload(item, depth + 1));
  }

  if (typeof value === "object") {
    const result: Record<string, unknown> = {};

    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        result[key] = "[已脱敏]";
        continue;
      }

      result[key] = sanitizeAuditPayload(nested, depth + 1);
    }

    return result;
  }

  return String(value);
}

export type AuditInput = {
  actorId?: string | null;
  actorName?: string | null;
  actorGroups?: readonly string[] | null;
  action: AuditAction | string;
  targetType?: string | null;
  targetId?: string | null;
  targetLabel?: string | null;
  result?: AuditResult;
  reason?: string | null;
  before?: unknown;
  after?: unknown;
  headers?: Headers | Record<string, unknown> | undefined;
  metadata?: unknown;
};

/**
 * 组装审计写入所需的 data（脱敏 + 提取 ip / ua）。
 *
 * @param input - 审计输入
 * @returns Prisma create 所需的 data
 */
export function buildAuditData(input: AuditInput): Prisma.AuditLogCreateInput {
  const sanitizedBefore = sanitizeAuditPayload(input.before);
  const sanitizedAfter = sanitizeAuditPayload(input.after);
  const sanitizedMetadata = sanitizeAuditPayload(input.metadata);

  return {
    actorId: input.actorId ?? null,
    actorName: input.actorName?.slice(0, 64) ?? null,
    actorGroups: input.actorGroups?.length
      ? Array.from(input.actorGroups).sort().join(",").slice(0, 255)
      : null,
    action: input.action,
    targetType: input.targetType?.slice(0, 32) ?? null,
    targetId: input.targetId?.slice(0, 64) ?? null,
    targetLabel: input.targetLabel?.slice(0, 191) ?? null,
    result: input.result ?? AuditResult.SUCCESS,
    reason: input.reason?.slice(0, 500) ?? null,
    before: (sanitizedBefore ?? undefined) as Prisma.InputJsonValue | undefined,
    after: (sanitizedAfter ?? undefined) as Prisma.InputJsonValue | undefined,
    ipAddress: input.headers ? getClientIpFromHeaders(input.headers).slice(0, 64) : null,
    userAgent: input.headers ? getUserAgentFromHeaders(input.headers) : null,
    metadata: (sanitizedMetadata ?? undefined) as Prisma.InputJsonValue | undefined,
  };
}

/**
 * 写入一条审计日志。
 *
 * @param input - 审计输入
 * @param db - 可选的 Prisma 事务客户端，便于与业务写入同事务
 * @returns 创建出的审计记录
 */
export async function recordAudit(
  input: AuditInput,
  db: typeof prisma | Prisma.TransactionClient = prisma,
) {
  return db.auditLog.create({ data: buildAuditData(input) });
}

/**
 * 安全写入审计日志：失败只记录日志，不打断业务流程。
 *
 * 审计写入不应让用户的正常操作失败；但失败必须可见。
 *
 * @param input - 审计输入
 */
export async function recordAuditSafely(input: AuditInput): Promise<void> {
  try {
    await recordAudit(input);
  } catch (error) {
    console.error("Record audit log failed:", error, { action: input.action });
  }
}
