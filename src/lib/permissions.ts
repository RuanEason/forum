/**
 * 权限注册表（RBAC 的唯一事实来源）。
 *
 * 设计参考 Windows 的「特权 / 用户权限」模型：每个权限是一个显式注册的
 * `namespace.action` 标识，不允许在业务代码里临时拼字符串。
 *
 * 本文件同时是数据库 `Permission` 表的种子数据源，以及管理后台
 * 「权限矩阵」界面的渲染依据。新增权限时只需在此处登记，
 * 回填脚本 `scripts/backfill-rbac.ts` 会自动 upsert 到数据库。
 */

/** 通配权限：仅授予 root 组，代表「全部权限」。 */
export const WILDCARD_PERMISSION = "*";

/**
 * 全部权限键。
 *
 * 命名规则：`namespace.action`，其中 action 允许包含点号以表达层级
 * （例如 `media.cleanup.view` 的 namespace 是 `media`、action 是 `cleanup.view`）。
 */
export const PERMISSIONS = {
  // ── 系统 ──────────────────────────────────────────────
  ADMIN_ACCESS: "admin.access",
  ADMIN_AUDIT_VIEW: "admin.audit.view",
  SYSTEM_MANAGE: "system.manage",
  SYSTEM_DEVTOOLS_USE: "system.devtools.use",

  // ── 用户管理 ──────────────────────────────────────────
  USER_VIEW: "user.view",
  USER_EMAIL_VIEW: "user.email.view",
  USER_BAN: "user.ban",
  USER_BAN_ADMIN: "user.ban.admin",
  USER_MUTE: "user.mute",
  USER_DELETE: "user.delete",
  USER_ROLE_ASSIGN: "user.role.assign",
  USER_GROUP_MANAGE: "user.group.manage",
  USER_SESSION_REVOKE: "user.session.revoke",
  USER_PASSWORD_FORCE_RESET: "user.password.force_reset",
  USER_IMPERSONATE: "user.impersonate",

  // ── 帖子 ──────────────────────────────────────────────
  POST_CREATE: "post.create",
  POST_EDIT_OWN: "post.edit.own",
  POST_EDIT_ANY: "post.edit.any",
  POST_DELETE_OWN: "post.delete.own",
  POST_DELETE_ANY: "post.delete.any",
  POST_RESTORE_ANY: "post.restore.any",
  POST_PIN: "post.pin",
  POST_ANNOUNCEMENT: "post.announcement",

  // ── 评论 ──────────────────────────────────────────────
  COMMENT_CREATE: "comment.create",
  COMMENT_DELETE_OWN: "comment.delete.own",
  COMMENT_DELETE_ANY: "comment.delete.any",
  COMMENT_PIN: "comment.pin",

  // ── 附件 ──────────────────────────────────────────────
  ATTACHMENT_DELETE_OWN: "attachment.delete.own",
  ATTACHMENT_DELETE_ANY: "attachment.delete.any",

  // ── 互动 / 上传 ───────────────────────────────────────
  INTERACTION_CREATE: "interaction.create",
  UPLOAD_CREATE: "upload.create",

  // ── 话题 / 表情 ───────────────────────────────────────
  TOPIC_MANAGE: "topic.manage",
  EMOJI_MANAGE_GLOBAL: "emoji.manage.global",

  // ── 运维 ──────────────────────────────────────────────
  MEDIA_CLEANUP_VIEW: "media.cleanup.view",
  MEDIA_CLEANUP_RUN: "media.cleanup.run",
  PUSH_MANAGE: "push.manage",
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/** 权限命名空间，决定后台权限矩阵的分组与排序。 */
export type PermissionNamespace =
  | "admin"
  | "system"
  | "user"
  | "post"
  | "comment"
  | "attachment"
  | "interaction"
  | "upload"
  | "topic"
  | "emoji"
  | "media"
  | "push";

type RawPermissionDefinition = {
  key: PermissionKey;
  namespace: PermissionNamespace;
  action: string;
  label: string;
  description: string;
  isDangerous: boolean;
};

const RAW_PERMISSION_DEFINITIONS: readonly RawPermissionDefinition[] = [
  {
    key: PERMISSIONS.ADMIN_ACCESS,
    namespace: "admin",
    action: "access",
    label: "进入管理后台",
    description: "允许访问 /admin 管理后台。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.ADMIN_AUDIT_VIEW,
    namespace: "admin",
    action: "audit.view",
    label: "查看审计日志",
    description: "允许查看管理操作的审计日志。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.SYSTEM_MANAGE,
    namespace: "system",
    action: "manage",
    label: "系统设置管理",
    description: "允许修改站点级系统设置。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.SYSTEM_DEVTOOLS_USE,
    namespace: "system",
    action: "devtools.use",
    label: "使用开发者工具",
    description: "允许在非生产环境使用开发者工具箱（含会话模拟）。",
    isDangerous: true,
  },

  {
    key: PERMISSIONS.USER_VIEW,
    namespace: "user",
    action: "view",
    label: "查看用户列表",
    description: "允许查看用户列表与用户详情。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.USER_EMAIL_VIEW,
    namespace: "user",
    action: "email.view",
    label: "查看用户邮箱",
    description: "允许在后台看到用户的邮箱地址。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.USER_BAN,
    namespace: "user",
    action: "ban",
    label: "封禁 / 解封用户",
    description: "允许封禁普通用户。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_BAN_ADMIN,
    namespace: "user",
    action: "ban.admin",
    label: "封禁管理员",
    description: "允许封禁管理员 / 超级管理员，仅超级管理员持有。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_MUTE,
    namespace: "user",
    action: "mute",
    label: "禁言用户",
    description: "允许将用户设为只读（到期自动解除）。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_DELETE,
    namespace: "user",
    action: "delete",
    label: "删除用户",
    description: "允许删除用户账号。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_ROLE_ASSIGN,
    namespace: "user",
    action: "role.assign",
    label: "变更用户主组",
    description: "允许变更用户的主用户组（等价于变更角色）。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_GROUP_MANAGE,
    namespace: "user",
    action: "group.manage",
    label: "管理用户组与成员",
    description: "允许创建 / 修改用户组，以及增删组成员。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_SESSION_REVOKE,
    namespace: "user",
    action: "session.revoke",
    label: "强制用户下线",
    description: "允许强制指定用户的所有会话失效。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_PASSWORD_FORCE_RESET,
    namespace: "user",
    action: "password.force_reset",
    label: "强制用户改密",
    description: "允许要求用户在下次登录时修改密码。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.USER_IMPERSONATE,
    namespace: "user",
    action: "impersonate",
    label: "模拟登录用户",
    description: "允许以任意用户身份创建会话，仅超级管理员持有。",
    isDangerous: true,
  },

  {
    key: PERMISSIONS.POST_CREATE,
    namespace: "post",
    action: "create",
    label: "发布帖子",
    description: "允许发布新帖子。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.POST_EDIT_OWN,
    namespace: "post",
    action: "edit.own",
    label: "编辑自己的帖子",
    description: "允许编辑自己发布的帖子。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.POST_EDIT_ANY,
    namespace: "post",
    action: "edit.any",
    label: "编辑任意帖子",
    description: "允许编辑他人发布的帖子（会在编辑历史中留痕）。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.POST_DELETE_OWN,
    namespace: "post",
    action: "delete.own",
    label: "删除自己的帖子",
    description: "允许删除自己发布的帖子。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.POST_DELETE_ANY,
    namespace: "post",
    action: "delete.any",
    label: "删除任意帖子",
    description: "允许删除他人发布的帖子。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.POST_RESTORE_ANY,
    namespace: "post",
    action: "restore.any",
    label: "恢复已删除帖子",
    description: "允许在回收窗口内恢复被删除的帖子。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.POST_PIN,
    namespace: "post",
    action: "pin",
    label: "置顶帖子",
    description: "允许置顶 / 取消置顶任意帖子。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.POST_ANNOUNCEMENT,
    namespace: "post",
    action: "announcement",
    label: "发布公告",
    description: "允许把帖子标记为站点公告。",
    isDangerous: true,
  },

  {
    key: PERMISSIONS.COMMENT_CREATE,
    namespace: "comment",
    action: "create",
    label: "发表评论",
    description: "允许发表评论与回复。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.COMMENT_DELETE_OWN,
    namespace: "comment",
    action: "delete.own",
    label: "删除自己的评论",
    description: "允许删除自己发表的评论。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.COMMENT_DELETE_ANY,
    namespace: "comment",
    action: "delete.any",
    label: "删除任意评论",
    description: "允许删除他人发表的评论。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.COMMENT_PIN,
    namespace: "comment",
    action: "pin",
    label: "置顶评论",
    description: "允许置顶评论。帖子作者对其帖内评论天然拥有该能力。",
    isDangerous: false,
  },

  {
    key: PERMISSIONS.ATTACHMENT_DELETE_OWN,
    namespace: "attachment",
    action: "delete.own",
    label: "删除自己的附件",
    description: "允许删除自己帖子上的附件。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.ATTACHMENT_DELETE_ANY,
    namespace: "attachment",
    action: "delete.any",
    label: "删除任意附件",
    description: "允许删除他人帖子上的附件。",
    isDangerous: true,
  },

  {
    key: PERMISSIONS.INTERACTION_CREATE,
    namespace: "interaction",
    action: "create",
    label: "互动（点赞 / 转发 / 关注 / 弹幕）",
    description: "允许点赞、转发、关注与发送弹幕。被禁言时该权限不受影响。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.UPLOAD_CREATE,
    namespace: "upload",
    action: "create",
    label: "上传文件",
    description: "允许上传图片、附件与视频。",
    isDangerous: false,
  },

  {
    key: PERMISSIONS.TOPIC_MANAGE,
    namespace: "topic",
    action: "manage",
    label: "管理话题",
    description: "允许修改 / 删除任意话题。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.EMOJI_MANAGE_GLOBAL,
    namespace: "emoji",
    action: "manage.global",
    label: "管理全局表情",
    description: "允许管理站点级的自定义表情。",
    isDangerous: true,
  },

  {
    key: PERMISSIONS.MEDIA_CLEANUP_VIEW,
    namespace: "media",
    action: "cleanup.view",
    label: "查看媒体清理状态",
    description: "允许查看对象存储清理任务的状态与失败详情。",
    isDangerous: false,
  },
  {
    key: PERMISSIONS.MEDIA_CLEANUP_RUN,
    namespace: "media",
    action: "cleanup.run",
    label: "执行媒体清理",
    description: "允许手动触发媒体清理任务。",
    isDangerous: true,
  },
  {
    key: PERMISSIONS.PUSH_MANAGE,
    namespace: "push",
    action: "manage",
    label: "管理推送",
    description: "允许重试失败的消息推送。",
    isDangerous: false,
  },
];

/**
 * 全部权限定义（`sortOrder` 按声明顺序自动生成）。
 */
export const PERMISSION_DEFINITIONS: readonly PermissionDefinition[] =
  RAW_PERMISSION_DEFINITIONS.map((definition, index) => ({
    ...definition,
    sortOrder: index,
  }));

export type PermissionDefinition = RawPermissionDefinition & { sortOrder: number };

/** 全部权限键（去重后的字面量集合）。 */
export const ALL_PERMISSION_KEYS: readonly PermissionKey[] = RAW_PERMISSION_DEFINITIONS.map(
  (definition) => definition.key,
);

/** 命名空间的中文标题，用于后台权限矩阵分组。 */
export const PERMISSION_NAMESPACE_LABELS: Record<PermissionNamespace, string> = {
  admin: "管理后台",
  system: "系统",
  user: "用户管理",
  post: "帖子",
  comment: "评论",
  attachment: "附件",
  interaction: "互动",
  upload: "上传",
  topic: "话题",
  emoji: "表情",
  media: "媒体运维",
  push: "推送",
};

/** 命名空间的展示顺序。 */
export const PERMISSION_NAMESPACE_ORDER: readonly PermissionNamespace[] = [
  "admin",
  "system",
  "user",
  "post",
  "comment",
  "attachment",
  "interaction",
  "upload",
  "topic",
  "emoji",
  "media",
  "push",
];

const PERMISSION_DEFINITION_BY_KEY = new Map<string, PermissionDefinition>(
  PERMISSION_DEFINITIONS.map((definition) => [definition.key, definition]),
);

const PERMISSION_KEY_SET = new Set<string>(ALL_PERMISSION_KEYS);

/**
 * 判断一个任意值是否为已注册的权限键。
 *
 * @param value - 待判断的值
 * @returns 是已注册权限键时返回 true
 * @example
 * isPermissionKey("post.delete.any") // true
 * isPermissionKey("post.delete")     // false
 */
export function isPermissionKey(value: unknown): value is PermissionKey {
  return typeof value === "string" && PERMISSION_KEY_SET.has(value);
}

/**
 * 读取权限定义。
 *
 * @param key - 权限键
 * @returns 对应的权限定义，未注册时返回 undefined
 */
export function getPermissionDefinition(key: string): PermissionDefinition | undefined {
  return PERMISSION_DEFINITION_BY_KEY.get(key);
}

/**
 * 按命名空间对权限定义分组，用于后台权限矩阵渲染。
 *
 * @returns 按 `PERMISSION_NAMESPACE_ORDER` 排序的分组数组
 */
export function groupPermissionsByNamespace(): Array<{
  namespace: PermissionNamespace;
  label: string;
  permissions: PermissionDefinition[];
}> {
  return PERMISSION_NAMESPACE_ORDER.map((namespace) => ({
    namespace,
    label: PERMISSION_NAMESPACE_LABELS[namespace],
    permissions: PERMISSION_DEFINITIONS.filter(
      (definition) => definition.namespace === namespace,
    ),
  })).filter((group) => group.permissions.length > 0);
}

/**
 * 普通用户的基线权限：注册后即可完成发帖、评论、互动与上传。
 */
export const USER_BASELINE_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.POST_CREATE,
  PERMISSIONS.POST_EDIT_OWN,
  PERMISSIONS.POST_DELETE_OWN,
  PERMISSIONS.COMMENT_CREATE,
  PERMISSIONS.COMMENT_DELETE_OWN,
  PERMISSIONS.ATTACHMENT_DELETE_OWN,
  PERMISSIONS.INTERACTION_CREATE,
  PERMISSIONS.UPLOAD_CREATE,
];

/**
 * 管理员组被显式排除的权限。
 *
 * 管理员默认获得「除以下权限外的全部权限」，这样新增权限会自动下发给管理员，
 * 而这几项敏感能力必须由超级管理员单独持有。
 *
 * 其中 `user.group.manage` 与 `user.role.assign` 的排除是**提权防护**：
 * 若管理员同时持有这两项，就能把自己加进 root 组（或把主组改成 root），
 * 从而自我提升为超级管理员。排除它们之后，只有 root 能变更用户组与主组，
 * 等价于 Linux 中只有 root 能编辑 /etc/group 或把用户加入 wheel/sudo 组。
 */
export const ADMIN_DENIED_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.USER_IMPERSONATE,
  PERMISSIONS.USER_BAN_ADMIN,
  PERMISSIONS.USER_GROUP_MANAGE,
  PERMISSIONS.USER_ROLE_ASSIGN,
  PERMISSIONS.SYSTEM_MANAGE,
];

/** 版主权限：内容治理 + 用户基线，不含用户管理与系统设置。 */
export const MODERATOR_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.ADMIN_ACCESS,
  PERMISSIONS.USER_VIEW,
  PERMISSIONS.USER_MUTE,
  PERMISSIONS.POST_EDIT_ANY,
  PERMISSIONS.POST_DELETE_ANY,
  PERMISSIONS.POST_RESTORE_ANY,
  PERMISSIONS.POST_PIN,
  PERMISSIONS.COMMENT_DELETE_ANY,
  PERMISSIONS.COMMENT_PIN,
  PERMISSIONS.ATTACHMENT_DELETE_ANY,
  PERMISSIONS.MEDIA_CLEANUP_VIEW,
  ...USER_BASELINE_PERMISSIONS,
];

/** 管理员权限：全部权限减去 `ADMIN_DENIED_PERMISSIONS`。 */
export const ADMIN_PERMISSIONS: readonly PermissionKey[] = ALL_PERMISSION_KEYS.filter(
  (key) => !ADMIN_DENIED_PERMISSIONS.includes(key),
);

/**
 * 系统用户组种子定义。
 *
 * `legacyRole` 用于把主组镜像回 `User.role` 字符串，保证改造期间旧代码继续可用。
 * `wildcard` 为 true 的组直接获得全部权限（仅 root）。
 */
export type SystemGroupSeed = {
  gid: number;
  slug: string;
  name: string;
  description: string;
  color: string;
  legacyRole: string;
  priority: number;
  isDefault: boolean;
  wildcard: boolean;
  permissions: readonly PermissionKey[];
};

export const SYSTEM_GROUP_SEEDS: readonly SystemGroupSeed[] = [
  {
    gid: 0,
    slug: "root",
    name: "超级管理员",
    description: "站点最高权限，拥有全部权限。系统组，不可删除、不可移除成员。",
    color: "#dc2626",
    legacyRole: "super_admin",
    priority: 0,
    isDefault: false,
    wildcard: true,
    permissions: [],
  },
  {
    gid: 1,
    slug: "admin",
    name: "管理员",
    description: "站点管理人员，可管理用户与内容，但不具备超级管理员专属能力。",
    color: "#d97706",
    legacyRole: "admin",
    priority: 10,
    isDefault: false,
    wildcard: false,
    permissions: ADMIN_PERMISSIONS,
  },
  {
    gid: 2,
    slug: "moderator",
    name: "版主",
    description: "内容治理人员，可管理帖子与评论，不能变更用户组或封禁用户。",
    color: "#0d9488",
    legacyRole: "moderator",
    priority: 20,
    isDefault: false,
    wildcard: false,
    permissions: MODERATOR_PERMISSIONS,
  },
  {
    gid: 100,
    slug: "user",
    name: "普通用户",
    description: "注册后的默认用户组。",
    color: "#4f46e5",
    legacyRole: "user",
    priority: 1000,
    isDefault: true,
    wildcard: false,
    permissions: USER_BASELINE_PERMISSIONS,
  },
];

/** 系统组的 slug 常量，避免业务代码里散落字符串。 */
export const SYSTEM_GROUP_SLUGS = {
  ROOT: "root",
  ADMIN: "admin",
  MODERATOR: "moderator",
  USER: "user",
} as const;

/**
 * 判断权限集合是否包含指定权限（支持通配）。
 *
 * @param permissions - 已解析的有效权限集合
 * @param key - 待检查的权限键
 * @returns 具备该权限时返回 true
 * @example
 * hasPermission(["post.create"], "post.create") // true
 * hasPermission(["*"], "system.manage")          // true
 */
export function hasPermission(
  permissions: readonly string[],
  key: PermissionKey,
): boolean {
  return permissions.includes(WILDCARD_PERMISSION) || permissions.includes(key);
}

/**
 * 判断权限集合是否包含任意一个指定权限。
 *
 * @param permissions - 已解析的有效权限集合
 * @param keys - 待检查的权限键列表
 * @returns 命中任意一个时返回 true
 */
export function hasAnyPermission(
  permissions: readonly string[],
  keys: readonly PermissionKey[],
): boolean {
  return keys.some((key) => hasPermission(permissions, key));
}
