import assert from "node:assert/strict";
import test from "node:test";

import { buildAuditData, sanitizeAuditPayload, AUDIT_ACTIONS } from "../src/lib/audit";

test("敏感字段被整体脱敏", () => {
  const sanitized = sanitizeAuditPayload({
    email: "alice@example.com",
    password: "hunter2",
    passwordHash: "$2a$10$abcdef",
    tokenHash: "deadbeef",
    resetToken: "opaque",
    authorization: "Bearer abc",
    cookie: "next-auth.session-token=xyz",
    apiKey: "sk-live-123",
    csrf: "csrf-token",
    sessionToken: "jwt",
    secretValue: "s3cr3t",
    nested: { newPassword: "another", safe: "ok" },
  }) as Record<string, unknown>;

  assert.equal(sanitized.email, "alice@example.com");
  assert.equal(sanitized.password, "[已脱敏]");
  assert.equal(sanitized.passwordHash, "[已脱敏]");
  assert.equal(sanitized.tokenHash, "[已脱敏]");
  assert.equal(sanitized.resetToken, "[已脱敏]");
  assert.equal(sanitized.authorization, "[已脱敏]");
  assert.equal(sanitized.cookie, "[已脱敏]");
  assert.equal(sanitized.apiKey, "[已脱敏]");
  assert.equal(sanitized.csrf, "[已脱敏]");
  assert.equal(sanitized.sessionToken, "[已脱敏]");
  assert.equal(sanitized.secretValue, "[已脱敏]");

  const nested = sanitized.nested as Record<string, unknown>;
  assert.equal(nested.newPassword, "[已脱敏]");
  assert.equal(nested.safe, "ok");
});

test("超长字符串被截断并标记", () => {
  const long = "x".repeat(2000);
  const sanitized = sanitizeAuditPayload({ note: long }) as Record<string, unknown>;
  const note = sanitized.note as string;

  assert.ok(note.length < long.length);
  assert.ok(note.endsWith("…[已截断]"));
  assert.ok(note.startsWith("x".repeat(100)));
});

test("数组、日期与原始类型被正确处理", () => {
  const sanitized = sanitizeAuditPayload({
    list: [1, "two", true, null],
    at: new Date("2026-12-21T00:00:00.000Z"),
    count: 7,
    flag: false,
    nothing: null,
  }) as Record<string, unknown>;

  assert.deepEqual(sanitized.list, [1, "two", true, null]);
  assert.equal(sanitized.at, "2026-12-21T00:00:00.000Z");
  assert.equal(sanitized.count, 7);
  assert.equal(sanitized.flag, false);
  assert.equal(sanitized.nothing, null);
});

test("超长数组被截断，深度过深被省略", () => {
  const sanitized = sanitizeAuditPayload({
    many: Array.from({ length: 500 }, (_, index) => index),
  }) as Record<string, unknown>;

  assert.equal((sanitized.many as number[]).length, 100);

  let deep: unknown = "leaf";
  for (let index = 0; index < 12; index += 1) {
    deep = { nested: deep };
  }

  const deepResult = sanitizeAuditPayload(deep) as Record<string, unknown>;
  const serialized = JSON.stringify(deepResult);
  assert.ok(serialized.includes("[层级过深已省略]"));
});

test("undefined 被规范化为 null", () => {
  assert.equal(sanitizeAuditPayload(undefined), null);
  assert.equal(sanitizeAuditPayload(null), null);
});

test("buildAuditData 组装完整字段并从请求头提取 ip / ua", () => {
  const data = buildAuditData({
    actorId: "actor-1",
    actorName: "管理员",
    actorGroups: ["user", "admin", "moderator"],
    action: AUDIT_ACTIONS.USER_BAN,
    targetType: "user",
    targetId: "target-1",
    targetLabel: "someone@example.com",
    reason: "刷屏",
    before: { banned: false },
    after: { banned: true, password: "should-be-redacted" },
    headers: {
      "x-forwarded-for": "203.0.113.9, 10.0.0.1",
      "user-agent": "Mozilla/5.0 test",
    },
  });

  assert.equal(data.actorId, "actor-1");
  assert.equal(data.actorName, "管理员");
  assert.equal(data.actorGroups, "admin,moderator,user");
  assert.equal(data.action, "user.ban");
  assert.equal(data.targetType, "user");
  assert.equal(data.targetId, "target-1");
  assert.equal(data.targetLabel, "someone@example.com");
  assert.equal(data.reason, "刷屏");
  assert.equal(data.ipAddress, "203.0.113.9");
  assert.equal(data.userAgent, "Mozilla/5.0 test");

  assert.deepEqual(data.before, { banned: false });
  assert.deepEqual(data.after, { banned: true, password: "[已脱敏]" });
});

test("buildAuditData 在缺少请求头时写入 null 而非崩溃", () => {
  const data = buildAuditData({ action: AUDIT_ACTIONS.MEDIA_CLEANUP_RUN });

  assert.equal(data.actorId, null);
  assert.equal(data.actorName, null);
  assert.equal(data.actorGroups, null);
  assert.equal(data.ipAddress, null);
  assert.equal(data.userAgent, null);
  assert.equal(data.reason, null);
  assert.equal(data.before, undefined);
  assert.equal(data.after, undefined);
});

test("buildAuditData 截断超长字段以匹配数据库列宽", () => {
  const data = buildAuditData({
    action: AUDIT_ACTIONS.GROUP_UPDATE,
    actorName: "n".repeat(200),
    targetLabel: "t".repeat(400),
    reason: "r".repeat(900),
    targetType: "x".repeat(100),
    targetId: "y".repeat(200),
  });

  assert.equal(data.actorName?.length, 64);
  assert.equal(data.targetLabel?.length, 191);
  assert.equal(data.reason?.length, 500);
  assert.equal(data.targetType?.length, 32);
  assert.equal(data.targetId?.length, 64);
});

test("审计动作词表不含重复值", () => {
  const actions = Object.values(AUDIT_ACTIONS);
  assert.equal(new Set(actions).size, actions.length);
  assert.ok(actions.every((action) => action.includes(".")));
});
