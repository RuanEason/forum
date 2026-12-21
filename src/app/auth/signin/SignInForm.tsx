"use client";

import { useCallback, useState } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Card from "@/components/ui/Card";
import SignInModal from "@/components/SignInModal";
import { getAuthPageRedirectPath } from "@/lib/auth-redirect";

type SignInFormProps = {
  redirectPath: string;
  presentation?: "page" | "modal";
};

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      xmlns="http://www.w3.org/2000/svg"
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
    >
      <path d="M0 0h24v24H0z" fill="none" />
      <path
        fill="currentColor"
        d="M12 2A10 10 0 0 0 2 12c0 4.42 2.87 8.17 6.84 9.5c.5.08.66-.23.66-.5v-1.69c-2.77.6-3.36-1.34-3.36-1.34c-.46-1.16-1.11-1.47-1.11-1.47c-.91-.62.07-.6.07-.6c1 .07 1.53 1.03 1.53 1.03c.87 1.52 2.34 1.07 2.91.83c.09-.65.35-1.09.63-1.34c-2.22-.25-4.55-1.11-4.55-4.92c0-1.11.38-2 1.03-2.71c-.1-.25-.45-1.29.1-2.64c0 0 .84-.27 2.75 1.02c.79-.22 1.65-.33 2.5-.33s1.71.11 2.5.33c1.91-1.29 2.75-1.02 2.75-1.02c.55 1.35.2 2.39.1 2.64c.65.71 1.03 1.6 1.03 2.71c0 3.82-2.34 4.66-4.57 4.91c.36.31.69.92.69 1.85V21c0 .27.16.59.67.5C19.14 20.16 22 16.42 22 12A10 10 0 0 0 12 2"
      />
    </svg>
  );
}

export default function SignInForm({ redirectPath, presentation = "page" }: SignInFormProps) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const isModal = presentation === "modal";

  const handleClose = useCallback(() => {
    router.back();
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const result = await signIn("credentials", {
        email: email.trim().toLowerCase(),
        password,
        redirect: false,
      });

      if (result?.error) {
        setError("登录失败，请检查邮箱/登录名和密码");
        return;
      }

      if (isModal) {
        router.replace(redirectPath);
      } else {
        router.push(redirectPath);
      }
      router.refresh();
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setLoading(false);
    }
  };

  const signupPath =
    redirectPath === "/"
      ? "/auth/signup"
      : `/auth/signup?redirect=${encodeURIComponent(redirectPath)}`;
  const resetPasswordPath = "/auth/reset-password";
  const thirdPartyLoginPath = `/api/auth/github/login?redirect=${encodeURIComponent(
    getAuthPageRedirectPath(redirectPath),
  )}`;

  const formContent = (
    <>
      <div>
        <h2 className={isModal ? "text-center text-2xl font-bold text-gray-900" : "mt-2 text-center text-3xl font-extrabold text-gray-900"}>
          登录到 Slept 论坛
        </h2>
        <p className="mt-2 text-center text-sm text-gray-600">
          欢迎回来，请登录您的账号
        </p>
      </div>
      <form className="mt-8 space-y-6" onSubmit={handleSubmit}>
        <div className="space-y-4">
          <Input
            id={isModal ? "modal-email" : "email"}
            name="email"
            label="邮箱或登录名"
            type="text"
            autoComplete="username"
            required
            placeholder="请输入邮箱或登录名"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Input
            id={isModal ? "modal-password" : "password"}
            name="password"
            label="密码"
            type="password"
            autoComplete="current-password"
            required
            placeholder="请输入您的密码"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="-mt-2 text-right text-sm">
            {isModal ? (
              <a href={resetPasswordPath} className="font-medium text-indigo-600 hover:text-indigo-500">
                忘记密码？
              </a>
            ) : (
              <Link href={resetPasswordPath} className="font-medium text-indigo-600 hover:text-indigo-500">
                忘记密码？
              </Link>
            )}
          </div>
        </div>

        {error && <div className="text-center text-sm text-red-600">{error}</div>}

        <div>
          <Button type="submit" variant="primary" fullWidth disabled={loading}>
            {loading ? "登录中..." : "登录"}
          </Button>
        </div>

        <div className="space-y-3">
          <div className="relative">
            <div className="absolute inset-0 flex items-center">
              <span className="w-full border-t border-gray-200" />
            </div>
            <div className="relative flex justify-center text-xs uppercase">
              <span className="bg-white px-2 text-gray-500">或使用 GitHub 登录</span>
            </div>
          </div>
          <a href={thirdPartyLoginPath} className="flex justify-center">
            <Button
              type="button"
              variant="secondary"
              aria-label="使用 GitHub 登录"
              className="border-0 bg-transparent p-0 text-gray-900 shadow-none hover:bg-transparent hover:shadow-none focus:ring-0 focus:ring-offset-0"
            >
              <GitHubIcon className="h-9 w-9" />
            </Button>
          </a>
        </div>

        <div className="text-center">
          {isModal ? (
            <a href={signupPath} className="font-medium text-indigo-600 hover:text-indigo-500">
              还没有账号？注册
            </a>
          ) : (
            <Link href={signupPath} className="font-medium text-indigo-600 hover:text-indigo-500">
              还没有账号？注册
            </Link>
          )}
        </div>
      </form>
    </>
  );

  if (isModal) {
    return (
      <SignInModal onRequestClose={handleClose}>
        <div className="space-y-8 px-6 pb-7 pt-12 sm:px-8 sm:pb-8">
          {formContent}
        </div>
      </SignInModal>
    );
  }

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-gray-50 px-4 py-12 sm:px-6 lg:px-8">
      <Card className="w-full max-w-md space-y-8 p-8">
        {formContent}
      </Card>
    </div>
  );
}
