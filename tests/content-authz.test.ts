import assert from "node:assert/strict";
import test from "node:test";

import {
  canDeleteAttachment,
  canDeleteComment,
  canDeletePost,
  canEditPost,
  canManageTopic,
  canPinComment,
  canPinPost,
  canRestorePost,
  canSetAnnouncement,
} from "../src/lib/content-authz";
import { PERMISSIONS, WILDCARD_PERMISSION } from "../src/lib/permissions";

/**
 * 内容域鉴权读的是 `hasUserPermission`，它受特性开关控制。
 * 这些用例验证「开关打开」后的权限语义 —— 也就是阶段 2 上线后的实际行为。
 */
function withDbAuthorization<T>(run: () => T): T {
  const previous = process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
  process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = "true";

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

const actor = (id: string, permissions: string[], role = "user") => ({
  id,
  role,
  permissions,
});

const post = { authorId: "owner-1" };
const comment = { authorId: "owner-1" };

test("canEditPost：作者看 post.edit.own，他人看 post.edit.any", () => {
  withDbAuthorization(() => {
    const author = actor("owner-1", [PERMISSIONS.POST_EDIT_OWN]);
    const strangerWithOwnOnly = actor("other-1", [PERMISSIONS.POST_EDIT_OWN]);
    const moderator = actor("mod-1", [PERMISSIONS.POST_EDIT_ANY], "moderator");

    assert.equal(canEditPost(author, post), true);
    assert.equal(canEditPost(strangerWithOwnOnly, post), false);
    assert.equal(canEditPost(moderator, post), true);

    // 没有对应权限的作者也不能编辑
    assert.equal(canEditPost(actor("owner-1", []), post), false);
    // 他人只有 own 权限不算
    assert.equal(canEditPost(actor("other-1", []), post), false);
  });
});

test("canDeletePost：作者看 post.delete.own，他人看 post.delete.any", () => {
  withDbAuthorization(() => {
    assert.equal(
      canDeletePost(actor("owner-1", [PERMISSIONS.POST_DELETE_OWN]), post),
      true,
    );
    assert.equal(canDeletePost(actor("owner-1", []), post), false);
    assert.equal(
      canDeletePost(actor("other-1", [PERMISSIONS.POST_DELETE_ANY]), post),
      true,
    );
    assert.equal(canDeletePost(actor("other-1", []), post), false);
  });
});

test("canRestorePost：作者本人无需额外权限，他人需要 post.restore.any", () => {
  withDbAuthorization(() => {
    assert.equal(canRestorePost(actor("owner-1", []), post), true);
    assert.equal(canRestorePost(actor("other-1", []), post), false);
    assert.equal(
      canRestorePost(actor("other-1", [PERMISSIONS.POST_RESTORE_ANY]), post),
      true,
    );
  });
});

test("canDeleteComment / canDeleteAttachment 区分 own 与 any", () => {
  withDbAuthorization(() => {
    assert.equal(
      canDeleteComment(actor("owner-1", [PERMISSIONS.COMMENT_DELETE_OWN]), comment),
      true,
    );
    assert.equal(canDeleteComment(actor("other-1", []), comment), false);
    assert.equal(
      canDeleteComment(actor("other-1", [PERMISSIONS.COMMENT_DELETE_ANY]), comment),
      true,
    );

    assert.equal(
      canDeleteAttachment(actor("owner-1", [PERMISSIONS.ATTACHMENT_DELETE_OWN]), "owner-1"),
      true,
    );
    assert.equal(canDeleteAttachment(actor("other-1", []), "owner-1"), false);
    assert.equal(
      canDeleteAttachment(actor("other-1", [PERMISSIONS.ATTACHMENT_DELETE_ANY]), "owner-1"),
      true,
    );
  });
});

test("canPinComment：帖子作者天然可以置顶自己帖内的评论", () => {
  withDbAuthorization(() => {
    // 帖子作者即便没有 comment.pin 也可以
    assert.equal(canPinComment(actor("owner-1", []), "owner-1"), true);

    // 非帖子作者必须持有 comment.pin（修复了改造前管理员反而不能置顶的不对称）
    assert.equal(canPinComment(actor("other-1", []), "owner-1"), false);
    assert.equal(
      canPinComment(actor("other-1", [PERMISSIONS.COMMENT_PIN]), "owner-1"),
      true,
    );
  });
});

test("canPinPost / canSetAnnouncement / canManageTopic 只看对应权限", () => {
  withDbAuthorization(() => {
    assert.equal(canPinPost(actor("u1", [PERMISSIONS.POST_PIN])), true);
    assert.equal(canPinPost(actor("u1", [])), false);
    assert.equal(canSetAnnouncement(actor("u1", [PERMISSIONS.POST_ANNOUNCEMENT])), true);
    assert.equal(canSetAnnouncement(actor("u1", [])), false);
    assert.equal(canManageTopic(actor("u1", [PERMISSIONS.TOPIC_MANAGE])), true);
    assert.equal(canManageTopic(actor("u1", [])), false);
  });
});

test("通配权限（root）具备全部内容域能力", () => {
  withDbAuthorization(() => {
    const root = actor("root-1", [WILDCARD_PERMISSION], "super_admin");

    assert.equal(canEditPost(root, post), true);
    assert.equal(canDeletePost(root, post), true);
    assert.equal(canDeleteComment(root, comment), true);
    assert.equal(canDeleteAttachment(root, "owner-1"), true);
    assert.equal(canPinComment(root, "owner-1"), true);
    assert.equal(canPinPost(root), true);
    assert.equal(canSetAnnouncement(root), true);
    assert.equal(canManageTopic(root), true);
  });
});

test("开关关闭时退回旧语义：作者可编辑，管理员可管理他人内容", () => {
  const previous = process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
  delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;

  try {
    // 旧语义不看 permissions 数组
    const author = actor("owner-1", []);
    const admin = actor("admin-1", [], "admin");
    const plain = actor("other-1", []);

    assert.equal(canEditPost(author, post), true);
    assert.equal(canEditPost(plain, post), false);
    assert.equal(canEditPost(admin, post), true);

    assert.equal(canPinPost(admin), true);
    assert.equal(canPinPost(plain), false);
  } finally {
    if (previous === undefined) {
      delete process.env.FEATURE_PERMISSION_DB_AUTHORIZATION;
    } else {
      process.env.FEATURE_PERMISSION_DB_AUTHORIZATION = previous;
    }
  }
});
