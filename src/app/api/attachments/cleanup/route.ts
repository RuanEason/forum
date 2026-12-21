import { NextResponse } from "next/server";
import { runMediaCleanup } from "@/lib/media-cleanup";
import { isEqualSecret } from "@/lib/secret-compare";

export async function POST(request: Request) {
  // 恒定时间比较，避免通过响应耗时逐字节猜出 CRON_SECRET。
  if (!isEqualSecret(process.env.CRON_SECRET, request.headers.get("x-cron-secret"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const result = await runMediaCleanup({ batchSize: 100 });
    return NextResponse.json({
      ok: result.featureEnabled,
      cleaned: result.queuedExpiredMedia + result.succeeded,
      result,
    });
  } catch (error) {
    console.error("Attachment cleanup error:", error);
    return NextResponse.json({ error: "Failed to clean stale attachments" }, { status: 500 });
  }
}
