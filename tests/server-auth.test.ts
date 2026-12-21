import assert from "node:assert/strict";
import test from "node:test";

import {
  canManageUser,
  isAdminRole,
  isSessionVersionValid,
  isSuperAdminRole,
  legacyPermissionAllowed,
} from "../src/lib/server-auth";
import {
  ADMIN_DENIED_PERMISSIONS,
  PERMISSIONS,
  WILDCARD_PERMISSION,
} from "../src/lib/permissions";

const user = {
  id: "user-1",
  name: "User",
  role: "user",
  banned: false,
  sessionVersion: 0,
};

/**
 * 在指定的特性开关取值下执行断言，结束后恢复原值。
 *
 * `hasUserPermission` 每次调用都读 `process.env`，所以测试里可以直接切换。
 */
function withDbAuthorization<T>(enabled: boolean, run: () => T): T {
  const previous = process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;

  if (enabled) {
    process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = "true";
  } else {
    delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
  }

  try {
    return run();
  } finally {
    if (previous === undefined) {
      delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
    } else {
      process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = previous;
    }
  }
}

test("session version compatibility accepts legacy tokens and rejects stale tokens", () => {
  assert.equal(isSessionVersionValid(undefined, 0), true);
  assert.equal(isSessionVersionValid(0, 0), true);
  assert.equal(isSessionVersionValid(1, 0), false);
});

test("administrator policy prevents self-ban and peer administrator changes", () => {
  withDbAuthorization(false, () => {
    const admin = { ...user, id: "admin-1", role: "admin" };
    const peerAdmin = { ...user, id: "admin-2", role: "admin" };
    const target = { ...user, id: "user-2" };

    assert.equal(isAdminRole(admin.role), true);
    assert.equal(isSuperAdminRole(admin.role), false);
    assert.equal(canManageUser(admin, target), true);
    assert.equal(canManageUser(admin, admin), false);
    assert.equal(canManageUser(admin, peerAdmin), false);
  });
});

test("super administrators can manage another administrator but not themselves", () => {
  withDbAuthorization(false, () => {
    const superAdmin = { ...user, id: "root-1", role: "super_admin" };
    const peerAdmin = { ...user, id: "admin-2", role: "admin" };

    assert.equal(isAdminRole(superAdmin.role), true);
    assert.equal(isSuperAdminRole(superAdmin.role), true);
    assert.equal(canManageUser(superAdmin, peerAdmin), true);
    assert.equal(canManageUser(superAdmin, superAdmin), false);
  });
});

test("开关打开：能否管理管理员取决于 user.ban.admin，而不是 role 字符串", () => {
  withDbAuthorization(true, () => {
    const adminActor = {
      ...user,
      id: "admin-1",
      role: "admin",
      // 管理员组被显式排除了 user.ban.admin，这里只给它普通管理权限
      permissions: ["admin.access", "user.ban"],
    };
    const rootActor = {
      ...user,
      id: "root-1",
      role: "super_admin",
      permissions: [WILDCARD_PERMISSION],
    };
    const peerAdmin = { ...user, id: "admin-2", role: "admin" };
    const plainUser = { ...user, id: "user-2" };

    // 普通管理员能管普通用户，但管不了管理员（也不管自己）
    assert.equal(canManageUser(adminActor, plainUser), true);
    assert.equal(canManageUser(adminActor, peerAdmin), false);
    assert.equal(canManageUser(adminActor, adminActor), false);

    // 持有通配的 root 可以管管理员，但仍然不能管自己
    assert.equal(canManageUser(rootActor, peerAdmin), true);
    assert.equal(canManageUser(rootActor, rootActor), false);
  });
});

test("开关打开：role 是 admin 但没带权限数组时不能管理管理员", () => {
  withDbAuthorization(true, () => {
    const legacyShapeAdmin = { ...user, id: "admin-1", role: "admin" };
    const peerAdmin = { ...user, id: "admin-2", role: "admin" };

    assert.equal(canManageUser(legacyShapeAdmin, peerAdmin), false);
  });
});

test("旧语义回退：被管理员组排除的权限只有超级管理员才有", () => {
  // 这几项如果回退成「管理员也有」，普通管理员就能封禁其他管理员或给自己提权。
  for (const key of ADMIN_DENIED_PERMISSIONS) {
    assert.equal(legacyPermissionAllowed("admin", key), false, `${key} 不该给 admin`);
    assert.equal(legacyPermissionAllowed("super_admin", key), true, `${key} 应给 super_admin`);
    assert.equal(legacyPermissionAllowed("user", key), false, `${key} 不该给 user`);
  }

  assert.equal(legacyPermissionAllowed("admin", PERMISSIONS.POST_PIN), true);
  assert.equal(legacyPermissionAllowed("user", PERMISSIONS.POST_CREATE), true);
  assert.equal(legacyPermissionAllowed("user", PERMISSIONS.POST_PIN), false);
});
