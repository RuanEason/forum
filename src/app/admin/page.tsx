"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import Link from "next/link";
import { format } from "date-fns";
import { isAdminRole } from "@/lib/roles";
import { can } from "@/lib/authz-client";
import { PERMISSIONS, hasPermission } from "@/lib/permissions";
import { usePageLoadProgress } from "@/components/PageLoadProgressProvider";

interface User {
  id: string;
  name: string | null;
  email: string;
  role: string;
  banned: boolean;
  createdAt: string;
}

interface Post {
  id: string;
  content: string;
  author: {
    id: string;
    name: string | null;
    email: string;
  };
  createdAt: string;
}

interface MediaCleanupStats {
  pending: number;
  processing: number;
  retrying: number;
  failed: number;
  succeeded: number;
  latestFailure: {
    objectKey: string;
    resourceType: string;
    lastError: string | null;
    updatedAt: string;
  } | null;
}

export default function AdminPanel() {
  const { data: session, status } = useSession();
  const { push: navigatePush } = usePageLoadProgress();
  const [users, setUsers] = useState<User[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [mediaCleanup, setMediaCleanup] = useState<MediaCleanupStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTab, setActiveTab] = useState<"users" | "posts">("users");
  const [listPage, setListPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const fetchData = useCallback(async (
    tab: "users" | "posts" = activeTab,
    page = 1,
    append = false,
  ) => {
    try {
      if (append) setLoadingMore(true);
      else setLoading(true);
      const response = await fetch(`/api/admin/data?type=${tab}&page=${page}&pageSize=20`, {
        cache: "no-store",
      });
      const data = await response.json();
      if (response.ok) {
        if (tab === "users") {
          setUsers((current) => append ? [...current, ...data.users] : data.users);
        } else {
          setPosts((current) => append ? [...current, ...data.posts] : data.posts);
        }
        setListPage(page);
        setHasMore(Boolean(data.hasMore));
        setMediaCleanup(data.mediaCleanup ?? null);
      } else {
        setError(data.error || "Failed to fetch data");
      }
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [activeTab]);

  const checkServerForAdminAccess = useCallback(async () => {
    try {
      const response = await fetch("/api/auth/me");
      if (response.ok) {
        const userData = await response.json();
        // 服务端按数据库重算的有效权限，比 JWT 里的快照更新。
        if (hasPermission(userData.permissions ?? [], PERMISSIONS.ADMIN_ACCESS)) {
          void fetchData(activeTab, 1, false);
          return;
        }
      }
      // 服务端也没有后台权限，回首页
      navigatePush("/");
    } catch (error) {
      console.error("检查管理员权限时出错:", error);
      navigatePush("/");
    }
  }, [activeTab, fetchData, navigatePush]);

  useEffect(() => {
    if (status === "unauthenticated") {
      navigatePush("/auth/signin");
    } else if (status === "authenticated" && session?.user) {
      // 先看会话里的权限快照
      if (can(session, PERMISSIONS.ADMIN_ACCESS)) {
        void fetchData(activeTab, 1, false);
      } else {
        // 快照里没有，再问一次服务端（权限可能刚刚被授予）
        void checkServerForAdminAccess();
      }
    }
  }, [status, session, navigatePush, fetchData, checkServerForAdminAccess, activeTab]);

  const handleBanUser = async (userId: string, banned: boolean) => {
    try {
      const response = await fetch("/api/admin/user/ban", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ userId, banned }),
      });

      if (response.ok) {
        setUsers(users.map((user) => (user.id === userId ? { ...user, banned } : user)));
      } else {
        alert("Failed to update user status");
      }
    } catch {
      alert("Network error");
    }
  };

  const handleDeletePost = async (postId: string) => {
    if (!confirm("Are you sure you want to delete this post?")) return;

    try {
      const response = await fetch("/api/post", {
        method: "DELETE",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ id: postId }),
      });

      if (response.ok) {
        setPosts(posts.filter((post) => post.id !== postId));
      } else {
        alert("Failed to delete post");
      }
    } catch {
      alert("Network error");
    }
  };

  /**
   * 是否可以对目标用户执行封禁 / 解封。
   *
   * 与服务端 `canManageUser` 对齐：需要 `user.ban`；
   * 目标是管理员时还需要 `user.ban.admin`（仅超级管理员持有）。
   */
  const canBanUser = (targetRole: string) =>
    can(session, PERMISSIONS.USER_BAN)
    && (!isAdminRole(targetRole) || can(session, PERMISSIONS.USER_BAN_ADMIN));

  if (status === "loading" || loading) {
    return <div className="min-h-screen flex items-center justify-center">Loading...</div>;
  }

  if (error) {
    return <div className="min-h-screen flex items-center justify-center text-red-500">{error}</div>;
  }

  return (
    <div className="min-h-screen bg-gray-50 py-6">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex justify-between items-center mb-6">
          <h1 className="text-2xl font-bold text-gray-900">管理员面板</h1>
        </div>

        {mediaCleanup && (
          <div className="mb-6 rounded-lg bg-white p-5 shadow">
            <h2 className="text-sm font-semibold text-gray-900">媒体清理状态</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              <div><p className="text-gray-500">待处理</p><p className="mt-1 text-lg font-semibold">{mediaCleanup.pending}</p></div>
              <div><p className="text-gray-500">重试中</p><p className="mt-1 text-lg font-semibold">{mediaCleanup.retrying}</p></div>
              <div><p className="text-gray-500">处理中</p><p className="mt-1 text-lg font-semibold">{mediaCleanup.processing}</p></div>
              <div><p className="text-gray-500">失败</p><p className="mt-1 text-lg font-semibold text-red-600">{mediaCleanup.failed}</p></div>
              <div><p className="text-gray-500">已完成</p><p className="mt-1 text-lg font-semibold text-emerald-600">{mediaCleanup.succeeded}</p></div>
            </div>
            {mediaCleanup.latestFailure && (
              <p className="mt-3 truncate text-xs text-red-600" title={mediaCleanup.latestFailure.lastError || undefined}>
                最近失败：{mediaCleanup.latestFailure.resourceType} / {mediaCleanup.latestFailure.objectKey} · {mediaCleanup.latestFailure.lastError || "未知错误"}
              </p>
            )}
          </div>
        )}

        <div className="bg-white shadow rounded-lg overflow-hidden">
          <div className="border-b border-gray-200">
            <nav className="-mb-px flex">
              <button
                onClick={() => setActiveTab("users")}
                className={`${
                  activeTab === "users"
                    ? "border-indigo-500 text-indigo-600"
                    : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                } w-1/2 py-4 px-1 text-center border-b-2 font-medium text-sm`}
              >
                用户管理
              </button>
              <button
                onClick={() => setActiveTab("posts")}
                className={`${
                  activeTab === "posts"
                    ? "border-indigo-500 text-indigo-600"
                    : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
                } w-1/2 py-4 px-1 text-center border-b-2 font-medium text-sm`}
              >
                帖子管理
              </button>
            </nav>
          </div>

          <div className="p-6">
            {activeTab === "users" ? (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        ID
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        用户
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        角色
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        注册时间
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        状态
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {users.map((user) => (
                      <tr key={user.id}>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{user.id}</td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{user.name || "N/A"}</div>
                          <div className="text-sm text-gray-500">{user.email}</div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{user.role}</td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {format(new Date(user.createdAt), "yyyy-MM-dd")}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <span
                            className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                              user.banned ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800"
                            }`}
                          >
                            {user.banned ? "已封禁" : "正常"}
                          </span>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                          {canBanUser(user.role) && (
                            <button
                              onClick={() => handleBanUser(user.id, !user.banned)}
                              className={`${
                                user.banned ? "text-green-600 hover:text-green-900" : "text-red-600 hover:text-red-900"
                              }`}
                            >
                              {user.banned ? "解封" : "封禁"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-gray-200">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        ID
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        内容摘要
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        作者
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        发布时间
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                        操作
                      </th>
                    </tr>
                  </thead>
                  <tbody className="bg-white divide-y divide-gray-200">
                    {posts.map((post) => (
                      <tr key={post.id}>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">{post.id}</td>
                        <td className="px-6 py-4 text-sm text-gray-500 max-w-xs truncate">
                          {post.content.substring(0, 50)}...
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap">
                          <div className="text-sm font-medium text-gray-900">{post.author.name || "N/A"}</div>
                          <div className="text-sm text-gray-500">{post.author.email}</div>
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm text-gray-500">
                          {format(new Date(post.createdAt), "yyyy-MM-dd HH:mm")}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                          <Link href={`/post/${post.id}`} className="text-indigo-600 hover:text-indigo-900 mr-4">
                            查看
                          </Link>
                          <button
                            onClick={() => handleDeletePost(post.id)}
                            className="text-red-600 hover:text-red-900"
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {hasMore && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => void fetchData(activeTab, listPage + 1, true)}
                  disabled={loadingMore}
                  className="rounded-full border border-gray-200 px-5 py-2 text-sm text-gray-600 hover:border-indigo-300 hover:text-indigo-600 disabled:opacity-60"
                >
                  {loadingMore ? "加载中..." : "加载更多"}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
