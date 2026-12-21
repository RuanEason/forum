import { notFound } from "next/navigation";
import type { Metadata } from "next";
import SetupForm from "./SetupForm";
import { getSetupState } from "@/lib/setup";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "站点初始化",
  robots: { index: false, follow: false },
};

/**
 * 首次初始化页面。
 *
 * 只有数据库完全为空时才可访问；一旦存在任何用户，
 * 本页面返回 404（永久禁用），避免被路人抢先占用 root。
 */
export default async function SetupPage() {
  const state = await getSetupState({ forceRefresh: true });

  if (!state.required) {
    notFound();
  }

  return <SetupForm />;
}
