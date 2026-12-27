"use client";

import { Bot, CheckCheck, Inbox, KanbanSquare, Settings, Users } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/i18n/client";

/** `admin`: also show the pages only an admin can open. `waiting`: requests they haven't answered. */
export function NavLinks({ admin = false, waiting = 0 }: { admin?: boolean; waiting?: number }) {
  const { locale, t } = useI18n();
  const pathname = usePathname();
  const links = [
    { href: `/${locale}`, label: t("nav.board"), icon: KanbanSquare },
    { href: `/${locale}/completed`, label: t("nav.completed"), icon: CheckCheck },
    { href: `/${locale}/requests`, label: t("nav.requests"), icon: Inbox, badge: waiting },
    ...(admin
      ? [
          { href: `/${locale}/team`, label: t("nav.team"), icon: Users },
          { href: `/${locale}/agent`, label: t("nav.agent"), icon: Bot },
        ]
      : []),
    { href: `/${locale}/settings`, label: t("nav.settings"), icon: Settings },
  ];

  return (
    <nav className="flex items-center sm:gap-1">
      {links.map(({ href, label, icon: Icon, badge }) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            title={label}
            className={`btn relative px-2 lg:px-3 ${active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2 hover:text-fg"}`}
          >
            <Icon className="size-4" />
            {/* Icons only where the labels don't fit next to the header controls. */}
            <span className="hidden lg:inline">{label}</span>
            {!!badge && (
              <span
                className="absolute -top-0.5 right-0 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-gray-950 tabular-nums lg:static"
                title={t("nav.pendingRequests", { count: badge })}
              >
                {badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
