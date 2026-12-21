import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission } from "@/lib/server-auth";
import { PERMISSIONS } from "@/lib/permissions";

/**
 * POST /api/pin
 * 设置/取消设置帖子置顶
 *
 * 请求体:
 * - postId: string - 帖子 ID
 * - pinned: boolean - 是否置顶
 *
 * 权限: 需要 post.pin 权限。
 */
export async function POST(request: Request) {
  try {
    const auth = await requirePermission(PERMISSIONS.POST_PIN);
    if (!auth.ok) {
      return auth.response;
    }

    const body = await request.json();
    const { postId, pinned } = body;

    if (!postId || typeof postId !== "string") {
      return NextResponse.json({ error: "缺少帖子 ID" }, { status: 400 });
    }

    if (typeof pinned !== "boolean") {
      return NextResponse.json(
        { error: "pinned 必须是布尔值" },
        { status: 400 },
      );
    }

    // 已删除的帖子不允许再置顶
    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: { id: true, deletedAt: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "帖子不存在" }, { status: 404 });
    }

    if (existing.deletedAt) {
      return NextResponse.json({ error: "已删除的帖子无法置顶" }, { status: 400 });
    }

    const post = await prisma.post.update({
      where: { id: postId },
      data: {
        pinned,
        pinnedAt: pinned ? new Date() : null,
      },
      select: { id: true, pinned: true, pinnedAt: true },
    });

    return NextResponse.json({
      success: true,
      post: {
        id: post.id,
        pinned: post.pinned,
        pinnedAt: post.pinnedAt,
      },
    });
  } catch (error) {
    console.error("置顶帖子失败:", error);
    return NextResponse.json({ error: "置顶帖子失败" }, { status: 500 });
  }
}
