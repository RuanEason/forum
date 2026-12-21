import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  canManageUser,
  forbiddenResponse,
  hasUserPermission,
  requireActiveUser,
} from "@/lib/server-auth";
import { AUDIT_ACTIONS, recordAuditSafely } from "@/lib/audit";
import { isAdminRole } from "@/lib/roles";
import {
  parseModerationChange,
  planModerationUpdate,
  requiredModerationPermissions,
  type RawModerationChange,
} from "@/lib/user-moderation";

/**
 * 封禁 / 解封 / 禁言 / 解除禁言用户。
 *
 * 请求体：
 * - `userId`（必填）
 * - `banned`：true = 封禁，false = 解封
 * - `bannedUntil`：ISO 时间；省略或 null 表示永久封禁
 * - `muted`：true = 禁言，false = 解除禁言
 * - `mutedUntil`：ISO 时间；`muted: true` 时必填
 * - `reason`：封禁 / 禁言原因，最长 500 字
 *
 * 权限：
 * - 封禁普通用户需要 `user.ban`
 * - 封禁管理员需要 `user.ban.admin`（仅超级管理员持有）
 * - 禁言需要 `user.mute`
 * - 任何人不能对自己执行这些操作
 */
export async function POST(request: NextRequest) {
  try {
    const auth = await requireActiveUser();
    if (!auth.ok) {
      return auth.response;
    }

    const rawBody = await request.json().catch(() => null);

    if (!rawBody || typeof rawBody !== "object") {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const body = rawBody as RawModerationChange & { userId?: unknown };
    const userId = typeof body.userId === "string" ? body.userId.trim() : "";

    if (!userId) {
      return NextResponse.json({ error: "User ID is required" }, { status: 400 });
    }

    const now = new Date();
    const parsed = parseModerationChange(body, now);

    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }

    const target = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        banned: true,
        bannedUntil: true,
        mutedUntil: true,
      },
    });

    if (!target) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const auditContext = {
      actorId: auth.user.id,
      actorName: auth.user.name,
      actorGroups: auth.user.groups,
      targetType: "user",
      targetId: target.id,
      targetLabel: target.name ?? target.email ?? target.id,
      reason: parsed.value.reason ?? null,
      headers: request.headers,
    };

    if (!canManageUser(auth.user, target)) {
      await recordAuditSafely({
        ...auditContext,
        action: AUDIT_ACTIONS.AUTHZ_DENIED,
        after: { attempted: parsed.value, targetRole: target.role },
      });

      return NextResponse.json({ error: "You cannot manage this user" }, { status: 403 });
    }

    const required = requiredModerationPermissions(parsed.value, isAdminRole(target.role));
    const missing = required.filter((key) => !hasUserPermission(auth.user, key));

    if (missing.length > 0) {
      await recordAuditSafely({
        ...auditContext,
        action: AUDIT_ACTIONS.AUTHZ_DENIED,
        after: { attempted: parsed.value, missingPermissions: missing },
      });

      return forbiddenResponse();
    }

    const plan = planModerationUpdate(target, parsed.value, auth.user.id, now);

    const user = await prisma.user.update({
      where: { id: userId },
      data: plan.data,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        banned: true,
        bannedAt: true,
        bannedUntil: true,
        banReason: true,
        mutedUntil: true,
      },
    });

    if (plan.changed) {
      for (const action of plan.actions) {
        await recordAuditSafely({
          ...auditContext,
          action,
          before: {
            banned: target.banned,
            bannedUntil: target.bannedUntil,
            mutedUntil: target.mutedUntil,
          },
          after: {
            banned: user.banned,
            bannedUntil: user.bannedUntil,
            mutedUntil: user.mutedUntil,
          },
        });
      }
    }

    return NextResponse.json(
      {
        message: plan.changed ? "User moderation updated successfully" : "No changes applied",
        user,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Ban user error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
