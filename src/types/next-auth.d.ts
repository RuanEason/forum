import "next-auth";
import "next-auth/jwt";

export {};

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email?: string | null;
      name?: string | null;
      role: string;
      banned: boolean;
      sessionVersion: number;
      avatar?: string | null;
      postViewMode?: string;
      showUserData?: boolean;
      coverImage?: string | null;
      experience?: number;
      level?: number;
      /** 有效权限键列表；持有通配时为 ["*"]。仅用于客户端 UX，服务端一律从数据库解析。 */
      permissions?: string[];
      /** 有效成员组的 slug 列表。 */
      groups?: string[];
      /** 主用户组 slug。 */
      primaryGroup?: string | null;
      /** 唯一登录名。 */
      username?: string | null;
      /** 权限快照版本，变更时用于使客户端缓存失效。 */
      permissionsVersion?: number;
    };
  }

  interface User {
    id: string;
    email?: string | null;
    name?: string | null;
    role: string;
    banned: boolean;
    sessionVersion: number;
    avatar?: string | null;
    postViewMode?: string;
    showUserData?: boolean;
    coverImage?: string | null;
    experience?: number;
    level?: number;
    permissions?: string[];
    groups?: string[];
    primaryGroup?: string | null;
    username?: string | null;
    permissionsVersion?: number;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: string;
    banned?: boolean;
    sessionVersion?: number;
    sessionInvalid?: boolean;
    avatar?: string | null;
    postViewMode?: string;
    showUserData?: boolean;
    coverImage?: string | null;
    experience?: number;
    level?: number;
    permissions?: string[];
    groups?: string[];
    primaryGroup?: string | null;
    username?: string | null;
    permissionsVersion?: number;
  }
}
