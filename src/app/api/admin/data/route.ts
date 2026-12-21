import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getRichTextSummary, parseRichTextDocument } from "@/lib/rich-text/content";
import { getMediaCleanupStats } from "@/lib/media-cleanup";
import { hasUserPermission, requirePermission } from "@/lib/server-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { maskEmail } from "@/lib/email-mask";
import { getPageResult, parseListPageSize, parsePage } from "@/lib/pagination";

/**
 * 管理后台的数据列表。
 *
 * 鉴权：
 * - 需要 `admin.access` 才能进入（与 `admin/layout.tsx` 的门禁一致）
 * - 用户列表需要 `user.view`
 * - 媒体清理统计需要 `media.cleanup.view`
 * - 邮箱只有 `user.email.view` 才返回原文，否则返回脱敏值
 */
export async function GET(request: NextRequest) {
  try {
    const auth = await requirePermission(PERMISSIONS.ADMIN_ACCESS);
    if (!auth.ok) {
      return auth.response;
    }

    const { searchParams } = new URL(request.url);
    const type = searchParams.get("type") === "posts" ? "posts" : "users";
    const page = parsePage(searchParams.get("page"));
    const pageSize = parseListPageSize(searchParams.get("pageSize"));
    const skip = (page - 1) * pageSize;

    const canViewEmail = hasUserPermission(auth.user, PERMISSIONS.USER_EMAIL_VIEW);
    const canViewMediaCleanup = hasUserPermission(auth.user, PERMISSIONS.MEDIA_CLEANUP_VIEW);
    const mediaCleanup = canViewMediaCleanup ? await getMediaCleanupStats() : null;

    if (type === "users") {
      if (!hasUserPermission(auth.user, PERMISSIONS.USER_VIEW)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }

      const [total, users] = await Promise.all([
        prisma.user.count(),
        prisma.user.findMany({
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip,
          take: pageSize,
          select: {
            id: true,
            name: true,
            email: true,
            role: true,
            banned: true,
            bannedUntil: true,
            mutedUntil: true,
            createdAt: true,
          },
        }),
      ]);

      const maskedUsers = users.map((user) => ({
        ...user,
        email: canViewEmail ? user.email : maskEmail(user.email),
        emailMasked: !canViewEmail,
      }));

      const pagination = getPageResult(maskedUsers, page, pageSize, total);
      return NextResponse.json({
        ...pagination,
        users: maskedUsers,
        posts: [],
        mediaCleanup,
        canViewEmail,
      });
    }

    const [total, posts] = await Promise.all([
      prisma.post.count({ where: { deletedAt: null } }),
      prisma.post.findMany({
        where: { deletedAt: null },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip,
        take: pageSize,
        select: {
          id: true,
          content: true,
          contentJson: true,
          contentFormat: true,
          createdAt: true,
          author: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
        },
      }),
    ]);
    const summarizedPosts = posts.map(({ contentJson, contentFormat, author, ...post }) => ({
      ...post,
      author: {
        ...author,
        email: canViewEmail ? author.email : maskEmail(author.email),
      },
      content: contentFormat === "RICH_TEXT"
        ? getRichTextSummary(parseRichTextDocument(contentJson), 300)
        : post.content,
    }));
    const pagination = getPageResult(summarizedPosts, page, pageSize, total);

    return NextResponse.json({
      ...pagination,
      users: [],
      posts: summarizedPosts,
      mediaCleanup,
      canViewEmail,
    });
  } catch (error) {
    console.error("Admin data fetch error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
