import { NextRequest, NextResponse } from "next/server";
import { createInitialRoot, getSetupState } from "@/lib/setup";
import { getClientIpFromHeaders } from "@/lib/account-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/setup
 *
 * 返回当前是否仍需要初始化。供客户端与运维脚本探测使用。
 *
 * @returns 初始化状态；`required` 为 true 时表示数据库为空，需要创建 root
 */
export async function GET() {
  try {
    const state = await getSetupState({ forceRefresh: true });

    return NextResponse.json(
      {
        required: state.required,
        reason: state.reason,
        userCount: state.userCount,
        rootCount: state.rootCount,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Setup state error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

/**
 * POST /api/setup
 *
 * 创建初始超级管理员（root）。
 *
 * 仅在数据库完全没有任何用户时可用；一旦存在用户则返回 404，
 * 初始化入口永久关闭。并发请求由 MySQL 命名锁 + 事务串行化。
 *
 * @param request - 含 email / username / password / name 的 JSON 请求体
 * @returns 创建成功时返回 userId 与登录信息
 */
export async function POST(request: NextRequest) {
  try {
    const state = await getSetupState({ forceRefresh: true });

    if (!state.required) {
      return NextResponse.json({ error: "Not Found" }, { status: 404 });
    }

    const body = (await request.json().catch(() => null)) as
      | { email?: unknown; username?: unknown; password?: unknown; name?: unknown }
      | null;

    if (!body) {
      return NextResponse.json({ error: "请求体格式不正确" }, { status: 400 });
    }

    const result = await createInitialRoot({
      email: body.email,
      username: body.username,
      password: body.password,
      name: body.name,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    console.log(
      `[setup] 初始超级管理员已创建：${result.username} <${result.email}> (${result.userId}) from ${getClientIpFromHeaders(request.headers)}`,
    );

    return NextResponse.json(
      {
        message: "初始化完成",
        user: { id: result.userId, email: result.email, username: result.username },
      },
      { status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("Setup error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
