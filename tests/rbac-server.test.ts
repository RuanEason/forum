import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveRbacFromSelection,
  toRbacMemberships,
  type RbacSelection,
} from "../src/lib/rbac-server";
import { hasUserPermission } from "../src/lib/server-auth";
import { PERMISSIONS, WILDCARD_PERMISSION } from "../src/lib/permissions";

const NOW = new Date("2026-12-21T00:00:00.000Z");
const FUTURE = new Date("2027-01-01T00:00:00.000Z");
const PAST = new Date("2026-01-01T00:00:00.000Z");

function group(overrides: Partial<RbacSelection["primaryGroup"]> = {}) {
  return {
    id: "g-user",
    slug: "user",
    name: "普通用户",
    wildcard: false,
    priority: 1000,
    permissions: [{ permissionKey: "post.create" }],
    ...overrides,
  };
}

function selection(overrides: Partial<RbacSelection> = {}): RbacSelection {
  return {
    username: "alice",
    permissionsVersion: 1,
    primaryGroup: group(),
    groupMemberships: [],
    permissionOverrides: [],
    ...overrides,
  };
}

test("主组即使没有成员关系行，也参与权限解析", () => {
  const result = resolveRbacFromSelection(selection(), NOW);

  assert.deepEqual(result.permissions, ["post.create"]);
  assert.equal(result.wildcard, false);
  assert.equal(result.primaryGroup, "user");
  assert.deepEqual(result.groups, ["user"]);
  assert.equal(result.username, "alice");
  assert.equal(result.permissionsVersion, 1);
});

test("toRbacMemberships 会为主组补一条成员关系；已有则不重复", () => {
  const synthesized = toRbacMemberships(selection());
  assert.equal(synthesized.length, 1);
  assert.equal(synthesized[0].group.slug, "user");
  assert.equal(synthesized[0].expiresAt, null);

  const already = toRbacMemberships(
    selection({
      groupMemberships: [{ expiresAt: null, isOwner: false, group: group() }],
    }),
  );
  assert.equal(already.length, 1, "主组已在成员关系中时不应重复添加");
});

test("持有 wildcard 的组短路为全部权限", () => {
  const result = resolveRbacFromSelection(
    selection({
      primaryGroup: group({ id: "g-root", slug: "root", name: "超级管理员", wildcard: true, priority: 0, permissions: [] }),
    }),
    NOW,
  );

  assert.equal(result.wildcard, true);
  assert.deepEqual(result.permissions, [WILDCARD_PERMISSION]);
  assert.equal(result.primaryGroup, "root");
});

test("附加组的权限并入有效权限，过期的成员关系被忽略", () => {
  const result = resolveRbacFromSelection(
    selection({
      groupMemberships: [
        {
          expiresAt: null,
          isOwner: false,
          group: group({ id: "g-mod", slug: "moderator", name: "版主", priority: 20, permissions: [{ permissionKey: "post.delete.any" }] }),
        },
        {
          expiresAt: PAST,
          isOwner: false,
          group: group({ id: "g-old", slug: "legacy", name: "过期组", priority: 30, permissions: [{ permissionKey: "user.ban" }] }),
        },
      ],
    }),
    NOW,
  );

  assert.ok(result.permissions.includes("post.create"));
  assert.ok(result.permissions.includes("post.delete.any"));
  assert.ok(!result.permissions.includes("user.ban"), "过期组不应授予权限");
  assert.deepEqual(result.groups, ["moderator", "user"]);
});

test("用户级覆盖：DENY 回收、ALLOW 追加", () => {
  const result = resolveRbacFromSelection(
    selection({
      permissionOverrides: [
        { permissionKey: "post.create", effect: "DENY", expiresAt: null, reason: "违规" },
        { permissionKey: "post.pin", effect: "ALLOW", expiresAt: FUTURE, reason: "临时授权" },
      ],
    }),
    NOW,
  );

  assert.ok(!result.permissions.includes("post.create"));
  assert.ok(result.permissions.includes("post.pin"));
});

test("过期的用户级覆盖不生效", () => {
  const result = resolveRbacFromSelection(
    selection({
      permissionOverrides: [
        { permissionKey: "post.create", effect: "DENY", expiresAt: PAST, reason: "过期" },
      ],
    }),
    NOW,
  );

  assert.ok(result.permissions.includes("post.create"));
});

test("hasUserPermission：开关关闭时退回旧的按角色判断", () => {
  const previous = process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
  delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;

  try {
    const user = { id: "u1", name: null, role: "user", banned: false, sessionVersion: 0, permissions: ["post.pin"] };
    const admin = { ...user, role: "admin", permissions: [] };

    // 开关关闭：不看 permissions 数组，看 role
    assert.equal(hasUserPermission(user, PERMISSIONS.POST_PIN), false);
    assert.equal(hasUserPermission(user, PERMISSIONS.POST_CREATE), true);
    assert.equal(hasUserPermission(admin, PERMISSIONS.POST_PIN), true);
    assert.equal(hasUserPermission(admin, PERMISSIONS.POST_CREATE), true);
  } finally {
    if (previous === undefined) delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
    else process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = previous;
  }
});

test("hasUserPermission：开关打开时使用解析出的权限数组", () => {
  const previous = process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
  process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = "true";

  try {
    const user = { id: "u1", name: null, role: "user", banned: false, sessionVersion: 0, permissions: ["post.pin"] };

    assert.equal(hasUserPermission(user, PERMISSIONS.POST_PIN), true);
    assert.equal(hasUserPermission(user, PERMISSIONS.POST_DELETE_ANY), false);

    const root = { ...user, role: "user", permissions: [WILDCARD_PERMISSION] };
    assert.equal(hasUserPermission(root, PERMISSIONS.SYSTEM_MANAGE), true);
  } finally {
    if (previous === undefined) delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
    else process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = previous;
  }
});
