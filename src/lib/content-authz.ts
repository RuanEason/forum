/**
 * 内容域层鉴权。
 *
 * 把「谁能编辑 / 删除 / 置顶谁的内容」收敛到一处，供路由与领域函数共同使用。
 * 之前这套规则在 5 个公告判断点、3 个删除判断点里各写了一遍，
 * 任何新调用方都可能漏掉某一条。
 */

import { hasUserPermission, type CurrentUser } from "@/lib/server-auth";
import { PERMISSIONS } from "@/lib/permissions";

/** 判断用的最小用户形状（便于测试与复用）。 */
export type AuthzUser = Pick<CurrentUser, "id" | "role"> & {
  permissions?: string[] | null;
};

/** 判断用的最小内容形状。 */
type OwnedContent = { authorId: string };

/**
 * 是否可编辑某篇帖子。
 *
 * 作者需要 `post.edit.own`，他人需要 `post.edit.any`。
 *
 * @param user - 当前用户
 * @param post - 目标帖子
 */
export function canEditPost(user: AuthzUser, post: OwnedContent): boolean {
  return user.id === post.authorId
    ? hasUserPermission(user, PERMISSIONS.POST_EDIT_OWN)
    : hasUserPermission(user, PERMISSIONS.POST_EDIT_ANY);
}

/**
 * 是否可删除某篇帖子。
 *
 * @param user - 当前用户
 * @param post - 目标帖子
 */
export function canDeletePost(user: AuthzUser, post: OwnedContent): boolean {
  return user.id === post.authorId
    ? hasUserPermission(user, PERMISSIONS.POST_DELETE_OWN)
    : hasUserPermission(user, PERMISSIONS.POST_DELETE_ANY);
}

/**
 * 是否可恢复某篇被删除的帖子。
 *
 * 作者本人不需要额外权限（相当于撤销自己的删除），他人需要 `post.restore.any`。
 *
 * @param user - 当前用户
 * @param post - 目标帖子
 */
export function canRestorePost(user: AuthzUser, post: OwnedContent): boolean {
  return user.id === post.authorId
    ? true
    : hasUserPermission(user, PERMISSIONS.POST_RESTORE_ANY);
}

/**
 * 是否可删除某条评论。
 *
 * @param user - 当前用户
 * @param comment - 目标评论
 */
export function canDeleteComment(user: AuthzUser, comment: OwnedContent): boolean {
  return user.id === comment.authorId
    ? hasUserPermission(user, PERMISSIONS.COMMENT_DELETE_OWN)
    : hasUserPermission(user, PERMISSIONS.COMMENT_DELETE_ANY);
}

/**
 * 是否可删除某个附件。
 *
 * @param user - 当前用户
 * @param postAuthorId - 附件所在帖子的作者 id
 */
export function canDeleteAttachment(user: AuthzUser, postAuthorId: string): boolean {
  return user.id === postAuthorId
    ? hasUserPermission(user, PERMISSIONS.ATTACHMENT_DELETE_OWN)
    : hasUserPermission(user, PERMISSIONS.ATTACHMENT_DELETE_ANY);
}

/**
 * 是否可置顶评论。
 *
 * 帖子作者对其帖内评论天然拥有该能力；其他人需要 `comment.pin`。
 * （修复了改造前「管理员反而不能置顶他人帖子评论」的不对称问题。）
 *
 * @param user - 当前用户
 * @param postAuthorId - 评论所在帖子的作者 id
 */
export function canPinComment(user: AuthzUser, postAuthorId: string): boolean {
  if (user.id === postAuthorId) {
    return true;
  }

  return hasUserPermission(user, PERMISSIONS.COMMENT_PIN);
}

/**
 * 是否可置顶 / 取消置顶任意帖子。
 *
 * @param user - 当前用户
 */
export function canPinPost(user: AuthzUser): boolean {
  return hasUserPermission(user, PERMISSIONS.POST_PIN);
}

/**
 * 是否可把帖子标记为公告。
 *
 * @param user - 当前用户
 */
export function canSetAnnouncement(user: AuthzUser): boolean {
  return hasUserPermission(user, PERMISSIONS.POST_ANNOUNCEMENT);
}

/**
 * 是否可管理话题。
 *
 * @param user - 当前用户
 */
export function canManageTopic(user: AuthzUser): boolean {
  return hasUserPermission(user, PERMISSIONS.TOPIC_MANAGE);
}
