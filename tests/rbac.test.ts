import assert from "node:assert/strict";
import test from "node:test";

import {
  collectActiveGroupSlugs,
  isActiveMembership,
  isActiveOverride,
  resolveEffectivePermissions,
  type RbacGroupRef,
  type RbacMembership,
  type RbacOverride,
} from "../src/lib/rbac";
import { WILDCARD_PERMISSION } from "../src/lib/permissions";

const NOW = new Date("2026-12-21T00:00:00.000Z");
const PAST = new Date("2026-01-01T00:00:00.000Z");
const FUTURE = new Date("2027-01-01T00:00:00.000Z");

const USER_GROUP: RbacGroupRef = {
  id: "group-user",
  slug: "user",
  name: "普通用户",
  wildcard: false,
  permissions: ["post.create", "post.edit.own", "comment.create"],
  priority: 1000,
};

const MODERATOR_GROUP: RbacGroupRef = {
  id: "group-moderator",
  slug: "moderator",
  name: "版主",
  wildcard: false,
  permissions: ["post.create", "post.delete.any", "comment.delete.any"],
  priority: 20,
};

const ROOT_GROUP: RbacGroupRef = {
  id: "group-root",
  slug: "root",
  name: "超级管理员",
  wildcard: true,
  permissions: [],
};

function membership(
  group: RbacGroupRef,
  expiresAt: Date | null = null,
): RbacMembership {
  return { group, expiresAt };
}

function override(
  permissionKey: string,
  effect: "ALLOW" | "DENY",
  expiresAt: Date | null = null,
  reason: string | null = null,
): RbacOverride {
  return { permissionKey, effect, expiresAt, reason };
}

test("单个组的权限被完整解析并排序去重", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP)],
    overrides: [],
    now: NOW,
  });

  assert.deepEqual(result.permissions, ["comment.create", "post.create", "post.edit.own"]);
  assert.equal(result.wildcard, false);
  assert.equal(result.sources.length, 3);
  assert.ok(result.sources.every((source) => source.kind === "group"));
  assert.ok(result.sources.every((source) => source.groupSlug === "user"));
});

test("多组的权限取并集且不重复", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP), membership(MODERATOR_GROUP)],
    overrides: [],
    now: NOW,
  });

  assert.deepEqual(result.permissions, [
    "comment.create",
    "comment.delete.any",
    "post.create",
    "post.delete.any",
    "post.edit.own",
  ]);

  // post.create 同时被两个组授予，来源应记录优先级更高的组（版主 priority 20 < 普通用户 1000）
  const postCreate = result.sources.find((source) => source.key === "post.create");
  assert.equal(postCreate?.groupSlug, "moderator");
});

test("root 组短路为通配权限且不可被 DENY 回收", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(ROOT_GROUP), membership(USER_GROUP)],
    overrides: [
      override(WILDCARD_PERMISSION, "DENY"),
      override("post.delete.any", "DENY"),
    ],
    now: NOW,
  });

  assert.deepEqual(result.permissions, [WILDCARD_PERMISSION]);
  assert.equal(result.wildcard, true);
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].kind, "wildcard");
  assert.equal(result.sources[0].groupSlug, "root");
});

test("root 组的通配来自 wildcard 字段，而非权限列表", () => {
  // 这是 root 组在数据库中的真实形态：wildcard = true，且没有任何权限行
  // （group_permissions.permissionKey 有外键约束，"*" 无法入库）。
  const databaseShapedRoot: RbacGroupRef = {
    id: "group-root",
    slug: "root",
    name: "超级管理员",
    wildcard: true,
    permissions: [],
  };

  const result = resolveEffectivePermissions({
    memberships: [membership(databaseShapedRoot)],
    overrides: [],
    now: NOW,
  });

  assert.equal(result.wildcard, true, "wildcard 字段为 true 时必须短路为全部权限");
  assert.deepEqual(result.permissions, [WILDCARD_PERMISSION]);
});

test("wildcard 为 false 的组即使权限列表为空也不会获得通配", () => {
  const emptyGroup: RbacGroupRef = {
    id: "group-empty",
    slug: "custom",
    name: "空组",
    wildcard: false,
    permissions: [],
  };

  const result = resolveEffectivePermissions({
    memberships: [membership(emptyGroup)],
    overrides: [],
    now: NOW,
  });

  assert.equal(result.wildcard, false);
  assert.deepEqual(result.permissions, []);
});

test("权限来源归属按组优先级确定，与传入顺序无关", () => {
  const highPriorityGroup: RbacGroupRef = {
    id: "group-mod",
    slug: "moderator",
    name: "版主",
    wildcard: false,
    permissions: ["post.create"],
    priority: 20,
  };

  const lowPriorityGroup: RbacGroupRef = {
    id: "group-user",
    slug: "user",
    name: "普通用户",
    wildcard: false,
    permissions: ["post.create"],
    priority: 1000,
  };

  const forward = resolveEffectivePermissions({
    memberships: [membership(lowPriorityGroup), membership(highPriorityGroup)],
    overrides: [],
    now: NOW,
  });

  const reversed = resolveEffectivePermissions({
    memberships: [membership(highPriorityGroup), membership(lowPriorityGroup)],
    overrides: [],
    now: NOW,
  });

  assert.equal(forward.sources[0].groupSlug, "moderator");
  assert.equal(reversed.sources[0].groupSlug, "moderator");
  assert.deepEqual(forward.sources, reversed.sources, "来源归属不应依赖传入顺序");
});

test("用户级 DENY 覆盖可以回收组授予的权限", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP)],
    overrides: [override("post.create", "DENY", null, "违规发帖")],
    now: NOW,
  });

  assert.deepEqual(result.permissions, ["comment.create", "post.edit.own"]);
  assert.equal(
    result.sources.some((source) => source.key === "post.create"),
    false,
    "被 DENY 的权限不应出现在来源里",
  );
});

test("用户级 ALLOW 覆盖可以追加组未授予的权限", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP)],
    overrides: [override("post.pin", "ALLOW", FUTURE, "临时授权")],
    now: NOW,
  });

  assert.ok(result.permissions.includes("post.pin"));

  const source = result.sources.find((item) => item.key === "post.pin");
  assert.equal(source?.kind, "override");
  assert.equal(source?.effect, "ALLOW");
  assert.equal(source?.reason, "临时授权");
});

test("同一权限同时存在 ALLOW 与 DENY 时 DENY 优先", () => {
  const result = resolveEffectivePermissions({
    memberships: [],
    overrides: [
      override("post.pin", "ALLOW"),
      override("post.pin", "DENY"),
    ],
    now: NOW,
  });

  assert.deepEqual(result.permissions, []);
});

test("已过期的组成员关系被忽略", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP), membership(MODERATOR_GROUP, PAST)],
    overrides: [],
    now: NOW,
  });

  assert.ok(!result.permissions.includes("post.delete.any"));
  assert.deepEqual(result.permissions, ["comment.create", "post.create", "post.edit.own"]);
});

test("已过期的权限覆盖被忽略", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP)],
    overrides: [
      override("post.create", "DENY", PAST),
      override("post.pin", "ALLOW", PAST),
    ],
    now: NOW,
  });

  assert.ok(result.permissions.includes("post.create"), "过期的 DENY 不应生效");
  assert.ok(!result.permissions.includes("post.pin"), "过期的 ALLOW 不应生效");
});

test("恰好在到期时刻的成员关系与覆盖视为失效", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP, NOW)],
    overrides: [override("post.create", "DENY", NOW)],
    now: NOW,
  });

  assert.deepEqual(result.permissions, []);
});

test("没有任何组与覆盖时返回空权限", () => {
  const result = resolveEffectivePermissions({
    memberships: [],
    overrides: [],
    now: NOW,
  });

  assert.deepEqual(result.permissions, []);
  assert.deepEqual(result.sources, []);
  assert.equal(result.wildcard, false);
});

test("来源与权限键一一对应", () => {
  const result = resolveEffectivePermissions({
    memberships: [membership(USER_GROUP), membership(MODERATOR_GROUP)],
    overrides: [override("post.pin", "ALLOW")],
    now: NOW,
  });

  assert.deepEqual(
    result.sources.map((source) => source.key),
    result.permissions,
  );
});

test("isActiveMembership / isActiveOverride 对 null 到期时间视为长期有效", () => {
  assert.equal(isActiveMembership({ expiresAt: null }, NOW), true);
  assert.equal(isActiveMembership({ expiresAt: FUTURE }, NOW), true);
  assert.equal(isActiveMembership({ expiresAt: PAST }, NOW), false);

  assert.equal(isActiveOverride({ expiresAt: null }, NOW), true);
  assert.equal(isActiveOverride({ expiresAt: FUTURE }, NOW), true);
  assert.equal(isActiveOverride({ expiresAt: PAST }, NOW), false);
});

test("collectActiveGroupSlugs 只收集有效组并排序去重", () => {
  const slugs = collectActiveGroupSlugs(
    [membership(USER_GROUP), membership(MODERATOR_GROUP), membership(ROOT_GROUP, PAST)],
    NOW,
  );

  assert.deepEqual(slugs, ["moderator", "user"]);
});
