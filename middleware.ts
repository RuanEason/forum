import { withAuth } from "next-auth/middleware";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getAuthPageRedirectPath, toSignInPath } from "@/lib/auth-redirect";

const AUTH_PAGES = new Set(["/auth/signin", "/auth/signup"]);
const COMPLETE_PROFILE_PATH = "/auth/complete-profile";

/** 首次初始化页面：空库时全站重定向到这里。 */
const SETUP_PATH = "/setup";

/**
 * 初始化状态缓存。
 *
 * middleware 运行在 Edge 运行时，无法直接使用 Prisma 查库，
 * 因此通过同源 fetch 调用 `/api/setup`（该路由被 matcher 排除，不会递归）。
 *
 * 「已初始化完成」是单向状态，一旦为真就永久缓存，之后每个页面请求
 * 只做一次布尔判断，不产生任何网络或数据库开销。
 *
 * 「仍需初始化」**不缓存**：该状态只存在于首次部署后的很短窗口内，
 * 且必须在 root 创建成功后**立即**放开全站——否则用户刚点完「初始化」，
 * 跳到 /admin 时还会被弹回已经 404 的 /setup。
 */
let setupCompleted = false;

async function isSetupRequired(request: NextRequest): Promise<boolean> {
  if (setupCompleted) {
    return false;
  }

  try {
    const response = await fetch(new URL("/api/setup", request.url), {
      cache: "no-store",
      headers: { "x-setup-probe": "1" },
    });

    if (!response.ok) {
      // 探测失败时不做重定向，避免把整站导向初始化页。
      return false;
    }

    const data = (await response.json()) as { required?: unknown };
    const required = Boolean(data.required);

    if (!required) {
      setupCompleted = true;
    }

    return required;
  } catch (error) {
    console.error("Setup probe failed in middleware:", error);
    return false;
  }
}

const SESSION_COOKIE_PREFIXES = [
  "next-auth.session-token",
  "__Secure-next-auth.session-token",
  "authjs.session-token",
  "__Secure-authjs.session-token",
];

const NEXT_AUTH_COOKIE_PREFIXES = [
  ...SESSION_COOKIE_PREFIXES,
  "next-auth.csrf-token",
  "__Host-next-auth.csrf-token",
  "authjs.csrf-token",
  "__Host-authjs.csrf-token",
  "next-auth.callback-url",
  "__Secure-next-auth.callback-url",
  "authjs.callback-url",
  "__Secure-authjs.callback-url",
];

function getAuthCookieNames(request: NextRequest): string[] {
  return request.cookies
    .getAll()
    .map(({ name }) => name)
    .filter((cookieName) =>
      NEXT_AUTH_COOKIE_PREFIXES.some(
        (prefix) => cookieName === prefix || cookieName.startsWith(`${prefix}.`)
      )
    );
}

function hasSessionCookies(cookieNames: string[]): boolean {
  return cookieNames.some((cookieName) =>
    SESSION_COOKIE_PREFIXES.some(
      (prefix) => cookieName === prefix || cookieName.startsWith(`${prefix}.`)
    )
  );
}

function clearAuthCookies(response: NextResponse, cookieNames: string[]) {
  for (const name of new Set(cookieNames)) {
    response.cookies.delete(name);
  }
}

function redirectToSignIn(request: NextRequest): NextResponse {
  const redirectPath = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  const signInUrl = new URL(toSignInPath(redirectPath), request.url);
  return NextResponse.redirect(signInUrl);
}

export default withAuth(
  async function middleware(request) {
    const { pathname, searchParams } = request.nextUrl;

    // ── 首次初始化闸门 ──────────────────────────────────
    // 数据库为空（没有任何用户）时，除 /setup 外的所有页面都重定向到初始化页。
    if (pathname !== SETUP_PATH && (await isSetupRequired(request))) {
      return NextResponse.redirect(new URL(SETUP_PATH, request.url));
    }

    const isAuthPage = AUTH_PAGES.has(pathname);
    const isCompleteProfilePage = pathname === COMPLETE_PROFILE_PATH;
    const token = request.nextauth.token;
    const isAuthenticated = Boolean(token);
    const authCookieNames = getAuthCookieNames(request);
    const hasInvalidSession =
      !isAuthenticated && authCookieNames.length > 0 && hasSessionCookies(authCookieNames);

    if (hasInvalidSession) {
      const response = isAuthPage ? NextResponse.next() : redirectToSignIn(request);
      clearAuthCookies(response, authCookieNames);
      return response;
    }

    if (isAuthenticated && isAuthPage) {
      const fallbackRedirect = searchParams.get("redirect");
      const safeRedirect = getAuthPageRedirectPath(fallbackRedirect, COMPLETE_PROFILE_PATH);
      return NextResponse.redirect(new URL(safeRedirect, request.url));
    }

    if (!isAuthenticated && isCompleteProfilePage) {
      return redirectToSignIn(request);
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: () => true,
    },
  }
);

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)"],
};
