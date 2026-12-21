import CredentialsProvider from "next-auth/providers/credentials";
import type { Session } from "next-auth";
import type { JWT } from "next-auth/jwt";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { getUserLevel, rewardDailyLoginExperience } from "@/lib/experience";
import { findGitHubLinkedLoginUser } from "@/lib/github-auth";
import { isUserBanned } from "@/lib/ban";
import type { GitHubIdentity } from "@/lib/github";
import {
  loadRbacForUser,
  resolveRbacFromSelection,
  rbacUserSelect,
  type RbacSelection,
} from "@/lib/rbac-server";
import {
  clearLoginFailureCounters,
  getClientIpFromHeaders,
  getLoginRateLimitState,
  normalizeEmail,
  recordLoginFailure,
} from "@/lib/account-security";

type AuthUserPayload = {
  id?: string;
  email?: string | null;
  role: string;
  banned: boolean;
  sessionVersion: number;
  avatar?: string | null;
  postViewMode?: string;
  showUserData?: boolean;
  coverImage?: string | null;
  experience?: number;
  level?: number;
};

type JwtCallbackParams = {
  token: JWT;
  user?: AuthUserPayload;
  trigger?: "signIn" | "signUp" | "update";
  session?: Session;
};

type SessionCallbackParams = {
  session: Session;
  token: JWT;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const authOptions: any = {
  providers: [
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials, request) {
        // 登录标识可以是邮箱，也可以是登录名（username）。
        // 含 "@" 的一律按邮箱处理，否则按登录名查（登录名本身不允许含 @）。
        const identifier = typeof credentials?.email === "string"
          ? credentials.email.trim().toLowerCase()
          : "";
        const password = typeof credentials?.password === "string"
          ? credentials.password
          : "";
        const ip = getClientIpFromHeaders(request.headers);

        if (!identifier || !password) {
          return null;
        }

        const user = identifier.includes("@")
          ? await prisma.user.findUnique({ where: { email: normalizeEmail(identifier) } })
          : await prisma.user.findUnique({ where: { username: identifier } });

        const rateLimit = await getLoginRateLimitState({
          email: identifier,
          userId: user?.id,
          ip,
        });
        if (!rateLimit.allowed) {
          return null;
        }

        if (!user || !user.password) {
          try {
            await recordLoginFailure({ email: identifier, userId: user?.id, ip });
          } catch (error) {
            console.error("Record login failure failed:", error);
          }
          return null;
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
          try {
            await recordLoginFailure({ email: identifier, userId: user.id, ip });
          } catch (error) {
            console.error("Record login failure failed:", error);
          }
          return null;
        }

        // 限时封禁到期后应能重新登录，因此按「有效封禁」判断而不是裸 `banned`。
        if (isUserBanned(user) || user.deletionRequestedAt) {
          // Use generic error message to avoid revealing user existence
          throw new Error("Invalid credentials");
        }

        try {
          await clearLoginFailureCounters({ email: identifier, userId: user.id, ip });
        } catch (error) {
          console.error("Clear login failure counters failed:", error);
        }

        let currentExperience = user.experience;

        try {
          const loginRewardResult = await rewardDailyLoginExperience(user.id);
          if (loginRewardResult.awarded && typeof loginRewardResult.experience === "number") {
            currentExperience = loginRewardResult.experience;
          }
        } catch (error) {
          console.error("Failed to reward daily login experience:", error);
        }

        return {
          id: user.id.toString(),
          email: user.email ?? null,
          name: user.name,
          role: user.role,
          banned: isUserBanned(user),
          sessionVersion: user.sessionVersion,
          avatar: user.avatar,
          postViewMode: user.postViewMode,
          showUserData: user.showUserData,
          coverImage: user.coverImage,
          experience: currentExperience,
          level: getUserLevel(currentExperience),
        };
      }
    }),
    CredentialsProvider({
      id: "github",
      name: "GitHub",
      credentials: {
        identity: { label: "Identity", type: "text" },
      },
      async authorize(credentials) {
        const rawIdentity = credentials?.identity;

        if (typeof rawIdentity !== "string" || !rawIdentity.trim()) {
          return null;
        }

        let identity: GitHubIdentity;

        try {
          identity = JSON.parse(rawIdentity) as GitHubIdentity;
        } catch {
          throw new Error("Invalid GitHub identity payload");
        }

        const user = await findGitHubLinkedLoginUser(identity);

        if (!user) {
          return null;
        }

        return {
          id: user.id,
          email: user.email ?? null,
          name: user.name,
          role: user.role,
          banned: isUserBanned(user),
          sessionVersion: user.sessionVersion,
          avatar: user.avatar,
          postViewMode: user.postViewMode,
          showUserData: user.showUserData,
          coverImage: user.coverImage,
          experience: user.experience,
          level: user.level,
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60,
  },
    
  callbacks: {
    async jwt({ token, user, trigger }: JwtCallbackParams) {
      if (user) {
        token.role = user.role;
        token.banned = user.banned;
        token.sessionVersion = user.sessionVersion;
        token.sessionInvalid = false;
        token.avatar = user.avatar;
        token.postViewMode = user.postViewMode;
        token.showUserData = user.showUserData;
        token.coverImage = user.coverImage;
        token.experience = user.experience;
        token.level = user.level;

        // 登录时解析一次有效权限（用户组并集 + 用户级覆盖）。
        try {
          const rbac = user.id ? await loadRbacForUser(user.id) : null;
          if (rbac) {
            token.permissions = rbac.permissions;
            token.groups = rbac.groups;
            token.primaryGroup = rbac.primaryGroup;
            token.username = rbac.username;
            token.permissionsVersion = rbac.permissionsVersion;
          }
        } catch (error) {
          console.error("Resolve RBAC on sign-in failed:", error);
        }
      }

      if (!user && token.sub) {
        const existingUser = await prisma.user.findUnique({
          where: { id: token.sub },
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            banned: true,
            bannedUntil: true,
            sessionVersion: true,
            deletionRequestedAt: true,
            deletionScheduledAt: true,
            avatar: true,
            postViewMode: true,
            showUserData: true,
            coverImage: true,
            experience: true,
            ...rbacUserSelect,
          },
        });

        if (!existingUser) {
          token.sessionInvalid = true;
        } else {
          if (trigger === "update") {
            token.sessionVersion = existingUser.sessionVersion;
            token.sessionInvalid = false;
          } else if (token.sessionVersion === undefined) {
            token.sessionVersion = existingUser.sessionVersion;
          } else if (token.sessionVersion !== existingUser.sessionVersion) {
            token.sessionInvalid = true;
          }

          token.email = existingUser.email ?? undefined;
          token.name = existingUser.name ?? undefined;
          token.role = existingUser.role;
          token.banned = isUserBanned(existingUser);
          token.avatar = existingUser.avatar;
          token.postViewMode = existingUser.postViewMode;
          token.showUserData = existingUser.showUserData;
          token.coverImage = existingUser.coverImage;
          token.experience = existingUser.experience;
          token.level = getUserLevel(existingUser.experience);

          // 每次请求都按数据库里的最新组/覆盖重算权限（与 role 的刷新方式一致）。
          try {
            const rbac = resolveRbacFromSelection(existingUser as RbacSelection);
            token.permissions = rbac.permissions;
            token.groups = rbac.groups;
            token.primaryGroup = rbac.primaryGroup;
            token.username = rbac.username;
            token.permissionsVersion = rbac.permissionsVersion;
          } catch (error) {
            console.error("Resolve RBAC on refresh failed:", error);
          }
        }
      }

      return token;
    },
    async session({ session, token }: SessionCallbackParams) {
      if (token?.sessionInvalid || !token?.sub) {
        return null;
      }

      if (token) {
        session.user.id = token.sub!;
        session.user.role = token.role as string;
        session.user.banned = token.banned as boolean;
        session.user.sessionVersion = token.sessionVersion as number;
        session.user.avatar = token.avatar as string;
        session.user.postViewMode = token.postViewMode as string;
        session.user.showUserData = token.showUserData as boolean;
        session.user.coverImage = token.coverImage as string;
        session.user.experience = token.experience as number;
        session.user.level = token.level as number;
        session.user.permissions = (token.permissions as string[] | undefined) ?? [];
        session.user.groups = (token.groups as string[] | undefined) ?? [];
        session.user.primaryGroup = (token.primaryGroup as string | null | undefined) ?? null;
        session.user.username = (token.username as string | null | undefined) ?? null;
        session.user.permissionsVersion = (token.permissionsVersion as number | undefined) ?? 0;
      }
      return session;
    }
  },
  pages: {
    signIn: "/auth/signin",
    newUser: "/auth/signup", // Redirect new users to signup if needed, or just remove signUp if not used by NextAuth logic directly
  }
};
