import assert from "node:assert/strict";
import test from "node:test";

import { encode } from "next-auth/jwt";

import { ALL_PERMISSION_KEYS, WILDCARD_PERMISSION } from "../src/lib/permissions";

/**
 * NextAuth 的会话 cookie 有 4096 字节上限。把权限数组放进 JWT 之前，
 * 必须先证明「最坏情况」仍然放得下，否则最特权用户的登录会静默失败。
 *
 * 这里直接对 JWE 编码结果做体积预算断言，不依赖数据库。
 */
const SECRET = "session-token-size-budget-test-secret";
const MAX_AGE = 30 * 24 * 60 * 60;
const COOKIE_LIMIT_BYTES = 4096;
/** 预留安全边界：cookie 名、属性与分块开销。 */
const SAFETY_BUDGET_BYTES = 3200;

async function encodeToken(token: Record<string, unknown>): Promise<number> {
  const encoded = await encode({
    secret: SECRET,
    maxAge: MAX_AGE,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    token: token as any,
  });

  return Buffer.byteLength(encoded, "utf8");
}

test("持有全部权限的用户会话 token 仍在 cookie 预算内", async () => {
  const bytes = await encodeToken({
    sub: "clx0000000000000000000000",
    email: "someone.with.a.long.address@example.com",
    name: "一个占用不少字节的中文昵称示例",
    picture: "https://cdn.zyg2024.top/images/avatars/2026/12/abcdef0123456789.webp",
    role: "admin",
    banned: false,
    sessionVersion: 7,
    permissionsVersion: 3,
    permissions: [...ALL_PERMISSION_KEYS],
    groups: ["admin", "moderator", "user"],
    primaryGroup: "admin",
    username: "some_username",
  });

  assert.ok(
    bytes < SAFETY_BUDGET_BYTES,
    `全权限 token 体积 ${bytes} 字节，超过安全预算 ${SAFETY_BUDGET_BYTES}`,
  );
  assert.ok(bytes < COOKIE_LIMIT_BYTES, `全权限 token 超过 cookie 上限：${bytes} 字节`);
});

test("通配权限的 token 远小于全量列举", async () => {
  const base = {
    sub: "clx0000000000000000000000",
    email: "root@example.com",
    role: "super_admin",
    banned: false,
    sessionVersion: 1,
    permissionsVersion: 1,
  };

  const wildcardBytes = await encodeToken({
    ...base,
    permissions: [WILDCARD_PERMISSION],
    groups: ["root"],
  });

  const enumeratedBytes = await encodeToken({
    ...base,
    permissions: [...ALL_PERMISSION_KEYS],
    groups: ["root"],
  });

  assert.ok(
    wildcardBytes < enumeratedBytes,
    "通配表示应当比全量列举更省空间",
  );
});

test("权限键总长度本身留有余量，不会逼近 cookie 上限", () => {
  const totalChars = ALL_PERMISSION_KEYS.reduce((sum, key) => sum + key.length + 3, 0);
  assert.ok(
    totalChars < 1500,
    `全部权限键序列化后约 ${totalChars} 字节，已接近 cookie 上限，需要重新评估存储策略`,
  );
});
