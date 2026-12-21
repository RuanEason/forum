import assert from "node:assert/strict";
import test from "node:test";

import { AUDIT_ACTIONS } from "../src/lib/audit";
import { PERMISSIONS } from "../src/lib/permissions";
import {
  MAX_BAN_REASON_LENGTH,
  parseModerationChange,
  planModerationUpdate,
  requiredModerationPermissions,
  type ModerationCurrentState,
} from "../src/lib/user-moderation";

const NOW = new Date("2026-12-21T10:00:00.000Z");
const FUTURE = new Date("2026-12-22T10:00:00.000Z");
const PAST = new Date("2026-12-20T10:00:00.000Z");

const cleanState: ModerationCurrentState = {
  banned: false,
  bannedUntil: null,
  mutedUntil: null,
};

test("parseModerationChange：接受封禁与解封", () => {
  const ban = parseModerationChange({ banned: true, reason: "  刷屏  " }, NOW);

  assert.equal(ban.ok, true);
  if (ban.ok) {
    assert.equal(ban.value.banned, true);
    assert.equal(ban.value.bannedUntil, null);
    assert.equal(ban.value.reason, "刷屏");
  }

  const unban = parseModerationChange({ banned: false }, NOW);
  assert.equal(unban.ok, true);
  if (unban.ok) {
    assert.equal(unban.value.banned, false);
    assert.equal(unban.value.bannedUntil, null);
  }
});

test("parseModerationChange：带到期时间的封禁用 ISO 字符串", () => {
  const result = parseModerationChange(
    { banned: true, bannedUntil: FUTURE.toISOString() },
    NOW,
  );

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.bannedUntil?.getTime(), FUTURE.getTime());
  }
});

test("parseModerationChange：拒绝空的 / 非布尔的意图", () => {
  assert.equal(parseModerationChange({}, NOW).ok, false);
  assert.equal(parseModerationChange({ banned: "yes" }, NOW).ok, false);
  assert.equal(parseModerationChange({ muted: 1 }, NOW).ok, false);
  assert.equal(parseModerationChange({ banned: true, bannedUntil: "not-a-date" }, NOW).ok, false);
});

test("parseModerationChange：拒绝已经过期的到期时间", () => {
  assert.equal(
    parseModerationChange({ banned: true, bannedUntil: PAST.toISOString() }, NOW).ok,
    false,
  );

  assert.equal(
    parseModerationChange(
      { muted: true, mutedUntil: PAST.toISOString() },
      NOW,
    ).ok,
    false,
  );
});

test("parseModerationChange：禁言必须给到期时间", () => {
  assert.equal(parseModerationChange({ muted: true }, NOW).ok, false);

  const ok = parseModerationChange(
    { muted: true, mutedUntil: FUTURE.toISOString() },
    NOW,
  );
  assert.equal(ok.ok, true);
});

test("parseModerationChange：原因超长被拒绝，空白原因归一化为 null", () => {
  assert.equal(
    parseModerationChange(
      { banned: true, reason: "x".repeat(MAX_BAN_REASON_LENGTH + 1) },
      NOW,
    ).ok,
    false,
  );

  const blank = parseModerationChange({ banned: true, reason: "   " }, NOW);
  assert.equal(blank.ok, true);
  if (blank.ok) {
    assert.equal(blank.value.reason, null);
  }
});

test("planModerationUpdate：首次封禁保留原因、执行者与时间", () => {
  const plan = planModerationUpdate(
    cleanState,
    { banned: true, bannedUntil: FUTURE, reason: "刷屏" },
    "root-1",
    NOW,
  );

  assert.equal(plan.changed, true);
  assert.deepEqual(plan.actions, [AUDIT_ACTIONS.USER_BAN]);
  assert.equal(plan.data.banned, true);
  assert.equal(plan.data.bannedAt?.getTime(), NOW.getTime());
  assert.equal(plan.data.bannedUntil?.getTime(), FUTURE.getTime());
  assert.equal(plan.data.bannedById, "root-1");
  assert.equal(plan.data.banReason, "刷屏");
  // 封禁必须让 JWT 立刻失效
  assert.deepEqual(plan.data.sessionVersion, { increment: 1 });
  assert.deepEqual(plan.data.permissionsVersion, { increment: 1 });
});

test("planModerationUpdate：永久封禁的 bannedUntil 为 null", () => {
  const plan = planModerationUpdate(
    cleanState,
    { banned: true, bannedUntil: null },
    "root-1",
    NOW,
  );

  assert.equal(plan.data.banned, true);
  assert.equal(plan.data.bannedUntil, null);
});

test("planModerationUpdate：已封禁时调整到期时间不重置 bannedAt", () => {
  const alreadyBanned: ModerationCurrentState = {
    banned: true,
    bannedUntil: null,
    mutedUntil: null,
  };
  const plan = planModerationUpdate(
    alreadyBanned,
    { banned: true, bannedUntil: FUTURE },
    "root-1",
    NOW,
  );

  assert.equal(plan.changed, true);
  assert.equal(plan.data.bannedAt, undefined, "应保留最初的 bannedAt");
  assert.equal(plan.data.bannedUntil?.getTime(), FUTURE.getTime());
});

test("planModerationUpdate：解封会清空原因与时间并踢下线", () => {
  const banned: ModerationCurrentState = {
    banned: true,
    bannedUntil: FUTURE,
    mutedUntil: null,
  };
  const plan = planModerationUpdate(banned, { banned: false }, "root-1", NOW);

  assert.equal(plan.changed, true);
  assert.deepEqual(plan.actions, [AUDIT_ACTIONS.USER_UNBAN]);
  assert.equal(plan.data.banned, false);
  assert.equal(plan.data.bannedAt, null);
  assert.equal(plan.data.bannedUntil, null);
  assert.equal(plan.data.bannedById, null);
  assert.equal(plan.data.banReason, null);
  assert.deepEqual(plan.data.sessionVersion, { increment: 1 });
});

test("planModerationUpdate：禁言不动 sessionVersion（只读而不是赶走）", () => {
  const plan = planModerationUpdate(
    cleanState,
    { muted: true, mutedUntil: FUTURE },
    "root-1",
    NOW,
  );

  assert.equal(plan.changed, true);
  assert.deepEqual(plan.actions, [AUDIT_ACTIONS.USER_MUTE]);
  assert.equal(plan.data.mutedUntil?.getTime(), FUTURE.getTime());
  assert.equal(plan.data.sessionVersion, undefined);
  assert.deepEqual(plan.data.permissionsVersion, { increment: 1 });
});

test("planModerationUpdate：解除禁言清空 mutedUntil", () => {
  const muted: ModerationCurrentState = {
    banned: false,
    bannedUntil: null,
    mutedUntil: FUTURE,
  };
  const plan = planModerationUpdate(muted, { muted: false }, "root-1", NOW);

  assert.equal(plan.changed, true);
  assert.deepEqual(plan.actions, [AUDIT_ACTIONS.USER_UNMUTE]);
  assert.equal(plan.data.mutedUntil, null);
  assert.equal(plan.data.sessionVersion, undefined);
});

test("planModerationUpdate：状态没变就不写审计、不涨版本号", () => {
  const plan = planModerationUpdate(cleanState, { banned: false }, "root-1", NOW);

  assert.equal(plan.changed, false);
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.data.sessionVersion, undefined);
  assert.equal(plan.data.permissionsVersion, undefined);
});

test("planModerationUpdate：封禁与禁言可以一次完成", () => {
  const plan = planModerationUpdate(
    cleanState,
    { banned: true, bannedUntil: FUTURE, muted: true, mutedUntil: FUTURE },
    "root-1",
    NOW,
  );

  assert.equal(plan.changed, true);
  assert.deepEqual(plan.actions, [AUDIT_ACTIONS.USER_BAN, AUDIT_ACTIONS.USER_MUTE]);
  assert.equal(plan.data.banned, true);
  assert.equal(plan.data.mutedUntil?.getTime(), FUTURE.getTime());
  assert.deepEqual(plan.data.sessionVersion, { increment: 1 });
});

test("requiredModerationPermissions：封禁管理员需要额外的 user.ban.admin", () => {
  assert.deepEqual(
    requiredModerationPermissions({ banned: true }, false),
    [PERMISSIONS.USER_BAN],
  );
  assert.deepEqual(
    requiredModerationPermissions({ banned: true }, true),
    [PERMISSIONS.USER_BAN_ADMIN],
  );
  assert.deepEqual(
    requiredModerationPermissions({ muted: true, mutedUntil: FUTURE }, true),
    [PERMISSIONS.USER_MUTE],
  );
  assert.deepEqual(
    requiredModerationPermissions({ banned: true, muted: true, mutedUntil: FUTURE }, false),
    [PERMISSIONS.USER_BAN, PERMISSIONS.USER_MUTE],
  );
});
