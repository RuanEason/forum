"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { ShieldCheck } from "lucide-react";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import { usePageLoadProgress } from "@/components/PageLoadProgressProvider";

/**
 * 首次初始化表单：创建站点的第一个用户（超级管理员 / root）。
 *
 * 只在数据库为空时可用；创建成功后自动用邮箱 + 密码登录并跳转到管理后台。
 */
export default function SetupForm() {
  const { push: navigatePush } = usePageLoadProgress();

  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError("");

    if (!email.trim()) {
      setError("请输入邮箱地址");
      return;
    }

    if (!username.trim()) {
      setError("请输入登录名");
      return;
    }

    if (password.length < 6) {
      setError("密码至少需要 6 个字符");
      return;
    }

    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }

    setSubmitting(true);

    try {
      const response = await fetch("/api/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: email.trim().toLowerCase(),
          username: username.trim().toLowerCase(),
          password,
          name: name.trim(),
        }),
      });

      const data = (await response.json()) as { error?: string };

      if (!response.ok) {
        setError(data.error || "初始化失败，请稍后重试");
        return;
      }

      // 创建成功 → 用刚设置的凭证登录，然后进入管理后台。
      const signInResult = await signIn("credentials", {
        email: email.trim().toLowerCase(),
        password,
        redirect: false,
      });

      if (signInResult?.error) {
        setError("账号已创建，但自动登录失败，请前往登录页手动登录。");
        return;
      }

      navigatePush("/admin");
    } catch {
      setError("网络错误，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md space-y-8 rounded-2xl bg-white p-8 shadow-lg">
        <div className="text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-indigo-50">
            <ShieldCheck className="h-7 w-7 text-indigo-600" aria-hidden="true" />
          </div>
          <h1 className="mt-4 text-2xl font-bold text-gray-900">站点初始化</h1>
          <p className="mt-2 text-sm text-gray-500">
            数据库里还没有任何用户。请创建第一个账号，它将成为站点的
            <span className="font-semibold text-gray-700"> 超级管理员（root）</span>，
            拥有全部权限。
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <Input
            id="setup-email"
            name="email"
            type="email"
            label="邮箱地址"
            autoComplete="email"
            required
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={submitting}
          />

          <Input
            id="setup-username"
            name="username"
            type="text"
            label="登录名"
            autoComplete="username"
            required
            placeholder="小写字母、数字、下划线，3-32 位"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={submitting}
          />

          <Input
            id="setup-name"
            name="name"
            type="text"
            label="显示昵称（可选）"
            autoComplete="nickname"
            placeholder="留空则使用登录名"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={submitting}
          />

          <Input
            id="setup-password"
            name="password"
            type="password"
            label="密码"
            autoComplete="new-password"
            required
            placeholder="至少 6 个字符"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={submitting}
          />

          <Input
            id="setup-confirm-password"
            name="confirmPassword"
            type="password"
            label="确认密码"
            autoComplete="new-password"
            required
            placeholder="请再次输入密码"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            disabled={submitting}
          />

          {error && (
            <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
              {error}
            </div>
          )}

          <Button type="submit" variant="primary" fullWidth disabled={submitting}>
            {submitting ? "正在初始化..." : "创建超级管理员并完成初始化"}
          </Button>
        </form>

        <p className="text-center text-xs text-gray-400">
          初始化完成后，本页面会自动关闭，后续访问将返回 404。
        </p>
      </div>
    </div>
  );
}
