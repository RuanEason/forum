import assert from "node:assert/strict";
import test from "node:test";

import {
  can,
  canAccessAdmin,
  canAny,
  canUser,
  canUserAny,
} from "../src/lib/authz-client";
import { PERMISSIONS } from "../src/lib/permissions";

/** 构造一个只带判定所需字段的会话对象（`can` 的类型只要求 `{ user }`）。 */
function session(user: Record<string, unknown> | null | undefined) {
  return { user } as unknown as Parameters<typeof can>[0];
}

const adminUser = {
  id: "admin-1",
  role: "admin",
  banned: false,
  sessionVersion: 0,
  permissions: ["admin.access", "post.pin", "user.view"],
};

test("没有会话时一律拒绝", () => {
  assert.equal(can(null, PERMISSIONS.POST_PIN), false);
  assert.equal(can(undefined, PERMISSIONS.POST_PIN), false);
  assert.equal(can(session(null), PERMISSIONS.POST_PIN), false);
  assert.equal(canAny(session(null), [PERMISSIONS.POST_PIN]), false);
  assert.equal(canAccessAdmin(null), false);
});

test("会话带 permissions 时以权限数组为准", () => {
  const s = session(adminUser);

  assert.equal(can(s, PERMISSIONS.POST_PIN), true);
  assert.equal(can(s, PERMISSIONS.SYSTEM_MANAGE), false);
  assert.equal(can(s, PERMISSIONS.USER_BAN_ADMIN), false);
});

test("权限数组存在但为空时不会回退到 role", () => {
  // 这一点很关键：被移除权限的管理员必须真的失去能力，
  // 不能因为 permissions 为空就又被 role === "admin" 放行。
  const demoted = session({
    id: "admin-1",
    role: "admin",
    banned: false,
    sessionVersion: 0,
    permissions: [],
  });

  assert.equal(can(demoted, PERMISSIONS.POST_PIN), false);
  assert.equal(canAccessAdmin(demoted), false);
});

test("旧会话（没有 permissions 字段）退回按 role 判断", () => {
  const legacyAdmin = session({
    id: "admin-1",
    role: "admin",
    banned: false,
    sessionVersion: 0,
  });
  const legacyUser = session({
    id: "user-1",
    role: "user",
    banned: false,
    sessionVersion: 0,
  });

  assert.equal(can(legacyAdmin, PERMISSIONS.POST_PIN), true);
  assert.equal(canAccessAdmin(legacyAdmin), true);
  assert.equal(can(legacyUser, PERMISSIONS.POST_PIN), false);
  assert.equal(canAccessAdmin(legacyUser), false);
});

test("通配权限代表全部权限", () => {
  const root = {
    id: "root-1",
    role: "super_admin",
    banned: false,
    sessionVersion: 0,
    permissions: ["*"],
  };

  assert.equal(can(session(root), PERMISSIONS.SYSTEM_MANAGE), true);
  assert.equal(canAccessAdmin(session(root)), true);
});

test("canAny 命中任意一项即为 true", () => {
  const s = session(adminUser);

  assert.equal(canAny(s, [PERMISSIONS.SYSTEM_MANAGE, PERMISSIONS.POST_PIN]), true);
  assert.equal(canAny(s, [PERMISSIONS.SYSTEM_MANAGE, PERMISSIONS.USER_IMPERSONATE]), false);
  assert.equal(canAny(s, []), false);
});

test("canUser 接受只有 id / role / permissions 的窄对象", () => {
  const narrow = { id: "u1", role: "moderator", permissions: ["comment.pin"] };

  assert.equal(canUser(narrow, PERMISSIONS.COMMENT_PIN), true);
  assert.equal(canUser(narrow, PERMISSIONS.POST_PIN), false);
  assert.equal(canUser(null, PERMISSIONS.COMMENT_PIN), false);
  assert.equal(canUser(undefined, PERMISSIONS.COMMENT_PIN), false);
  assert.equal(canUserAny(narrow, [PERMISSIONS.POST_PIN, PERMISSIONS.COMMENT_PIN]), true);
});
