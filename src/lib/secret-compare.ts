/**
 * 恒定时间的密钥比较。
 *
 * 直接写 `provided !== expected` 会在第一个不同的字符处提前返回，
 * 攻击者可以据此逐字节猜出密钥（时序侧信道）。
 *
 * 这里先把两侧都做 SHA-256，再 `timingSafeEqual`：
 * 摘要长度恒为 32 字节，因此连「长度是否相等」都不会泄露。
 */

import { createHash, timingSafeEqual } from "crypto";

/**
 * 以恒定时间比较两个密钥是否相等。
 *
 * @param expected - 服务端持有的正确密钥
 * @param provided - 调用方提供的密钥
 * @returns 相等返回 true；任一侧为空返回 false
 * @example
 * isEqualSecret(process.env.CRON_SECRET, request.headers.get("x-cron-secret"))
 */
export function isEqualSecret(
  expected: string | null | undefined,
  provided: string | null | undefined,
): boolean {
  const left = expected?.trim() ?? "";
  const right = provided?.trim() ?? "";

  if (!left || !right) {
    return false;
  }

  const leftDigest = createHash("sha256").update(left, "utf8").digest();
  const rightDigest = createHash("sha256").update(right, "utf8").digest();

  return timingSafeEqual(leftDigest, rightDigest);
}
