import { notFound } from "next/navigation";
import DevToolsDashboard from "./DevToolsDashboard";
import { getDevToolboxState, isDevToolboxEnabled } from "@/lib/dev-toolbox";
import { devToolScenarios } from "@/lib/dev-tools/registry";
import { getCurrentUser, hasUserPermission } from "@/lib/server-auth";
import { PERMISSIONS } from "@/lib/permissions";
import { isUserBanned } from "@/lib/ban";

export const dynamic = "force-dynamic";

export default async function DevToolsPage() {
  if (!isDevToolboxEnabled()) {
    notFound();
  }

  const user = await getCurrentUser();
  if (
    !user
    || isUserBanned(user)
    || !hasUserPermission(user, PERMISSIONS.SYSTEM_DEVTOOLS_USE)
  ) {
    notFound();
  }

  const toolboxState = getDevToolboxState();

  return (
    <DevToolsDashboard
      environment={toolboxState.environment}
      scenarios={devToolScenarios}
    />
  );
}
