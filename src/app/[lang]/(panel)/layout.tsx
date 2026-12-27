import { Suspense } from "react";
import { LiveSync } from "@/components/live-sync";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { LogoutButton } from "@/components/logout-button";
import { NavLinks } from "@/components/nav-links";
import { PushSync } from "@/components/push-sync";
import { RoleBadge } from "@/components/role-badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { getI18n } from "@/i18n/server";
import { getDb } from "@/lib/db";
import { panelVersion } from "@/lib/live";
import { isAdmin } from "@/lib/permissions";
import { pendingRequestCount } from "@/lib/requests";
import { getCurrentUser } from "@/lib/session";

/** The links this account can use, with the number of requests an admin still has to answer. */
async function Navigation() {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return <NavLinks />;
  await panelVersion();
  return <NavLinks admin waiting={await pendingRequestCount(await getDb())} />;
}

async function UserMenu() {
  const user = await getCurrentUser();
  if (!user) return null;
  return (
    <>
      <span className="hidden items-center gap-2 px-2 text-sm sm:flex" title={user.username}>
        <span className="max-w-32 truncate text-muted">{user.name}</span>
        <RoleBadge role={user.role} />
      </span>
      <LogoutButton />
    </>
  );
}

async function Live() {
  return (await getCurrentUser()) && <LiveSync version={await panelVersion()} />;
}

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  const { t } = await getI18n();
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-surface/90 backdrop-blur">
        <div className="flex h-14 items-center gap-2 px-2 sm:gap-4 sm:px-4">
          <span className="hidden items-center gap-2 font-semibold sm:flex">
            <span className="inline-flex size-7 items-center justify-center rounded-md bg-accent text-xs font-bold text-accent-fg">
              TP
            </span>
            <span className="hidden whitespace-nowrap xl:inline">{t("meta.appName")}</span>
          </span>
          <Suspense fallback={<NavLinks />}>
            <Navigation />
          </Suspense>
          <div className="ml-auto flex items-center gap-1">
            <LocaleSwitcher />
            <ThemeToggle />
            <Suspense fallback={null}>
              <UserMenu />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      <PushSync />
      <Suspense fallback={null}>
        <Live />
      </Suspense>
    </>
  );
}
