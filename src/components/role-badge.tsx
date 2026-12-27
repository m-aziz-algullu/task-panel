"use client";

import { useI18n } from "@/i18n/client";
import type { Role } from "@/lib/permissions";

export function RoleBadge({ role }: { role: Role }) {
  const { t } = useI18n();
  return (
    <span
      className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${
        role === "admin" ? "bg-accent/15 text-accent" : "bg-surface-2 text-muted"
      }`}
    >
      {t(role === "admin" ? "team.roleAdmin" : "team.roleEmployee")}
    </span>
  );
}
