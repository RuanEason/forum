import assert from "node:assert/strict";
import test from "node:test";

import {
  ADMIN_DENIED_PERMISSIONS,
  ADMIN_PERMISSIONS,
  ALL_PERMISSION_KEYS,
  MODERATOR_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_DEFINITIONS,
  PERMISSION_NAMESPACE_LABELS,
  PERMISSION_NAMESPACE_ORDER,
  SYSTEM_GROUP_SEEDS,
  SYSTEM_GROUP_SLUGS,
  USER_BASELINE_PERMISSIONS,
  WILDCARD_PERMISSION,
  getPermissionDefinition,
  groupPermissionsByNamespace,
  hasAnyPermission,
  hasPermission,
  isPermissionKey,
} from "../src/lib/permissions";

test("权限键在注册表内唯一且非空", () => {
  const keys = PERMISSION_DEFINITIONS.map((definition) => definition.key);
  assert.equal(new Set(keys).size, keys.length, "存在重复的权限键");

  for (const key of keys) {
    assert.ok(key.length > 0, "权限键不能为空");
    assert.equal(key, key.trim(), `权限键不能含首尾空白：${key}`);
  }

  assert.deepEqual(keys, [...ALL_PERMISSION_KEYS]);
});

test("权限键严格遵循 namespace.action 且命名空间已登记", () => {
  for (const definition of PERMISSION_DEFINITIONS) {
    assert.equal(
      definition.key,
      `${definition.namespace}.${definition.action}`,
      `权限键与 namespace/action 不一致：${definition.key}`,
    );

    assert.ok(
      PERMISSION_NAMESPACE_ORDER.includes(definition.namespace),
      `未登记的命名空间：${definition.namespace}`,
    );

    assert.ok(
      PERMISSION_NAMESPACE_LABELS[definition.namespace],
      `命名空间缺少中文标题：${definition.namespace}`,
    );

    assert.ok(definition.label.trim().length > 0, `权限缺少中文名称：${definition.key}`);
    assert.ok(definition.description.trim().length > 0, `权限缺少说明：${definition.key}`);
  }
});

test("每个命名空间的中文标题与顺序一一对应", () => {
  assert.equal(
    PERMISSION_NAMESPACE_ORDER.length,
    Object.keys(PERMISSION_NAMESPACE_LABELS).length,
    "命名空间顺序表与标题表数量不一致",
  );

  for (const namespace of PERMISSION_NAMESPACE_ORDER) {
    assert.ok(PERMISSION_NAMESPACE_LABELS[namespace], `缺少标题：${namespace}`);
  }
});

test("按命名空间分组时每个权限恰好出现一次", () => {
  const groups = groupPermissionsByNamespace();
  const collected = groups.flatMap((group) => group.permissions.map((item) => item.key));

  assert.equal(collected.length, PERMISSION_DEFINITIONS.length, "分组后权限数量不一致");
  assert.equal(new Set(collected).size, collected.length, "分组后出现重复权限");

  for (const group of groups) {
    assert.ok(group.permissions.length > 0, `空分组：${group.namespace}`);
    for (const item of group.permissions) {
      assert.equal(item.namespace, group.namespace);
    }
  }
});

test("sortOrder 按声明顺序单调递增", () => {
  PERMISSION_DEFINITIONS.forEach((definition, index) => {
    assert.equal(definition.sortOrder, index);
  });
});

test("isPermissionKey 只接受已注册的权限键", () => {
  assert.equal(isPermissionKey(PERMISSIONS.POST_DELETE_ANY), true);
  assert.equal(isPermissionKey("post.delete"), false);
  assert.equal(isPermissionKey(""), false);
  assert.equal(isPermissionKey(null), false);
  assert.equal(isPermissionKey(42), false);
});

test("getPermissionDefinition 能取到定义且对未知键返回 undefined", () => {
  const definition = getPermissionDefinition(PERMISSIONS.USER_BAN);
  assert.ok(definition);
  assert.equal(definition.namespace, "user");
  assert.equal(definition.action, "ban");
  assert.equal(definition.isDangerous, true);

  assert.equal(getPermissionDefinition("not.a.permission"), undefined);
});

test("系统组种子：slug 与 gid 唯一，且恰好一个默认组", () => {
  const slugs = SYSTEM_GROUP_SEEDS.map((seed) => seed.slug);
  const gids = SYSTEM_GROUP_SEEDS.map((seed) => seed.gid);

  assert.equal(new Set(slugs).size, slugs.length, "系统组 slug 重复");
  assert.equal(new Set(gids).size, gids.length, "系统组 gid 重复");

  const defaults = SYSTEM_GROUP_SEEDS.filter((seed) => seed.isDefault);
  assert.equal(defaults.length, 1, "必须恰好有一个默认组");
  assert.equal(defaults[0].slug, SYSTEM_GROUP_SLUGS.USER);

  const wildcards = SYSTEM_GROUP_SEEDS.filter((seed) => seed.wildcard);
  assert.equal(wildcards.length, 1, "必须恰好有一个通配组");
  assert.equal(wildcards[0].slug, SYSTEM_GROUP_SLUGS.ROOT);
  assert.deepEqual(wildcards[0].permissions, [], "通配组不应重复列出具体权限");

  for (const seed of SYSTEM_GROUP_SEEDS) {
    assert.ok(seed.legacyRole.trim().length > 0, `系统组缺少 legacyRole：${seed.slug}`);
  }
});

test("系统组引用的权限必须全部已注册", () => {
  const registered = new Set<string>(ALL_PERMISSION_KEYS);

  for (const seed of SYSTEM_GROUP_SEEDS) {
    for (const key of seed.permissions) {
      assert.ok(registered.has(key), `组 ${seed.slug} 引用了未注册权限：${key}`);
    }

    assert.equal(
      new Set(seed.permissions).size,
      seed.permissions.length,
      `组 ${seed.slug} 的权限列表存在重复`,
    );
  }
});

test("管理员权限 = 全部权限减去显式拒绝项", () => {
  const adminSet = new Set<string>(ADMIN_PERMISSIONS);
  const deniedSet = new Set<string>(ADMIN_DENIED_PERMISSIONS);

  assert.equal(
    ADMIN_DENIED_PERMISSIONS.length,
    deniedSet.size,
    "管理员拒绝列表存在重复项",
  );

  for (const key of ADMIN_DENIED_PERMISSIONS) {
    assert.ok(ALL_PERMISSION_KEYS.includes(key), `拒绝项不是已注册权限：${key}`);
    assert.equal(adminSet.has(key), false, `管理员不应持有被拒绝的权限：${key}`);
  }

  const union = new Set<string>([...ADMIN_PERMISSIONS, ...ADMIN_DENIED_PERMISSIONS]);
  assert.equal(union.size, ALL_PERMISSION_KEYS.length, "管理员权限与拒绝项未能覆盖全部权限");
});

test("普通用户基线与版主权限均为已注册权限且不含通配", () => {
  const registered = new Set<string>(ALL_PERMISSION_KEYS);

  for (const key of [...USER_BASELINE_PERMISSIONS, ...MODERATOR_PERMISSIONS]) {
    assert.ok(registered.has(key), `未注册权限：${key}`);
    assert.notEqual(key, WILDCARD_PERMISSION);
  }
});

test("管理员不得持有用户组管理与主组变更权限（防止自我提权）", () => {
  const adminSet = new Set<string>(ADMIN_PERMISSIONS);

  // 若管理员同时持有这两项，就能把自己加进 root 组或把主组改成 root，
  // 从而自我提升为超级管理员。
  assert.equal(
    adminSet.has(PERMISSIONS.USER_GROUP_MANAGE),
    false,
    "管理员不应持有 user.group.manage，否则可自我提权",
  );
  assert.equal(
    adminSet.has(PERMISSIONS.USER_ROLE_ASSIGN),
    false,
    "管理员不应持有 user.role.assign，否则可自我提权",
  );

  // 同时确认这两项确实存在于注册表（即是被拒绝而非被遗漏）
  assert.ok(ADMIN_DENIED_PERMISSIONS.includes(PERMISSIONS.USER_GROUP_MANAGE));
  assert.ok(ADMIN_DENIED_PERMISSIONS.includes(PERMISSIONS.USER_ROLE_ASSIGN));
});

test("版主同样不得持有提权相关权限", () => {
  const moderatorSet = new Set<string>(MODERATOR_PERMISSIONS);

  for (const key of [
    PERMISSIONS.USER_GROUP_MANAGE,
    PERMISSIONS.USER_ROLE_ASSIGN,
    PERMISSIONS.USER_BAN_ADMIN,
    PERMISSIONS.USER_IMPERSONATE,
    PERMISSIONS.SYSTEM_MANAGE,
  ]) {
    assert.equal(moderatorSet.has(key), false, `版主不应持有 ${key}`);
  }
});

test("普通用户基线不包含任何管理类权限", () => {
  for (const key of USER_BASELINE_PERMISSIONS) {
    assert.ok(
      !key.includes(".any") && !key.startsWith("user.") && !key.startsWith("system.")
        && !key.startsWith("admin.") && !key.startsWith("media.") && !key.startsWith("push.")
        && key !== PERMISSIONS.TOPIC_MANAGE && key !== PERMISSIONS.EMOJI_MANAGE_GLOBAL
        && key !== PERMISSIONS.POST_ANNOUNCEMENT,
      `普通用户不应持有管理权限：${key}`,
    );
  }
});

test("版主具备内容治理能力但不具备用户管理与系统设置能力", () => {
  const moderatorSet = new Set<string>(MODERATOR_PERMISSIONS);

  assert.equal(moderatorSet.has(PERMISSIONS.ADMIN_ACCESS), true);
  assert.equal(moderatorSet.has(PERMISSIONS.POST_DELETE_ANY), true);
  assert.equal(moderatorSet.has(PERMISSIONS.COMMENT_DELETE_ANY), true);
  assert.equal(moderatorSet.has(PERMISSIONS.USER_MUTE), true);

  assert.equal(moderatorSet.has(PERMISSIONS.USER_BAN), false);
  assert.equal(moderatorSet.has(PERMISSIONS.USER_GROUP_MANAGE), false);
  assert.equal(moderatorSet.has(PERMISSIONS.USER_ROLE_ASSIGN), false);
  assert.equal(moderatorSet.has(PERMISSIONS.SYSTEM_MANAGE), false);
  assert.equal(moderatorSet.has(PERMISSIONS.USER_IMPERSONATE), false);
});

test("hasPermission 支持通配并严格区分相近权限键", () => {
  assert.equal(hasPermission(["post.create"], PERMISSIONS.POST_CREATE), true);
  assert.equal(hasPermission(["post.create"], PERMISSIONS.POST_DELETE_ANY), false);
  assert.equal(hasPermission([WILDCARD_PERMISSION], PERMISSIONS.SYSTEM_MANAGE), true);
  assert.equal(hasPermission([], PERMISSIONS.POST_CREATE), false);
  assert.equal(
    hasPermission(["post.delete.own"], PERMISSIONS.POST_DELETE_OWN),
    true,
  );
  assert.equal(
    hasPermission(["post.delete.own"], PERMISSIONS.POST_DELETE_ANY),
    false,
    "拥有 own 权限不应被判定为拥有 any 权限",
  );
});

test("hasAnyPermission 命中任意一项即为真", () => {
  assert.equal(
    hasAnyPermission(["post.create"], [PERMISSIONS.POST_DELETE_ANY, PERMISSIONS.POST_CREATE]),
    true,
  );
  assert.equal(
    hasAnyPermission(["post.create"], [PERMISSIONS.POST_DELETE_ANY, PERMISSIONS.USER_BAN]),
    false,
  );
  assert.equal(hasAnyPermission([], []), false);
});
