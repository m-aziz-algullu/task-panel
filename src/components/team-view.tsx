"use client";

import { UserCheck, UserX } from "lucide-react";
import { useState, useTransition } from "react";
import { setPersonActive } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { formatDateTime } from "@/lib/dates";
import type { TeamMember } from "@/lib/team";
import { CopyButton } from "./copy-button";
import { PersonAvatar } from "./person-avatar";
import { RoleBadge } from "./role-badge";

/** Closes an employee's account, or opens it again. */
function AccountButton({ member }: { member: TeamMember }) {
  const { t } = useI18n();
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();

  const toggle = () => {
    if (member.active && !confirm(t("team.closeConfirm", { name: member.name }))) return;
    startTransition(async () => {
      const result = await setPersonActive(member.id, !member.active);
      setError(result.ok ? null : result.error);
    });
  };

  return (
    <div className="flex flex-col items-start sm:items-end gap-1">
      <button
        type="button"
        className={`btn px-2.5 py-1 text-xs ${member.active ? "btn-danger" : "btn-outline"}`}
        disabled={pending}
        onClick={toggle}
      >
        {member.active ? <UserX className="size-3.5" /> : <UserCheck className="size-3.5" />}
        {t(member.active ? "team.close" : "team.reopen")}
      </button>
      {error && <p className="text-xs text-red-600 dark:text-red-400">{t(error)}</p>}
    </div>
  );
}

function MemberRow({ member, own, timeZone }: { member: TeamMember; own: boolean; timeZone: string }) {
  const { t, intlLocale } = useI18n();
  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:gap-4">
      <div className={`flex min-w-0 items-center gap-3 sm:flex-1 ${member.active ? "" : "opacity-60"}`}>
        <PersonAvatar id={member.id} name={member.name} size="md" />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
            <span className="break-words">{member.name}</span>
            <RoleBadge role={member.role} />
            {own && <span className="text-xs font-normal text-muted">({t("team.you")})</span>}
            {!member.active && (
              <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-red-400">
                {t("team.closed")}
              </span>
            )}
          </p>
          <p className="text-xs text-muted">
            {member.username} · {t("team.joined", { when: formatDateTime(member.createdAt, timeZone, intlLocale) })}
          </p>
          <p className="text-xs text-muted">
            {t("team.openTasks", { count: member.openTasks })} · {t("team.doneTasks", { count: member.doneTasks })}
          </p>
        </div>
      </div>
      {member.role === "employee" && (
        // On a phone it goes under the text, in line with it.
        <div className="pl-7.5 sm:pl-0">
          <AccountButton member={member} />
        </div>
      )}
    </li>
  );
}

/** Everyone with an account, what they have on their plate, and the address others sign up at. */
export function TeamView({ members, viewerId, timeZone }: { members: TeamMember[]; viewerId: number; timeZone: string }) {
  const { t, locale } = useI18n();
  return (
    <>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {members.map((member) => (
          <MemberRow key={member.id} member={member} own={member.id === viewerId} timeZone={timeZone} />
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border px-4 py-3">
        <p className="min-w-0 flex-1 basis-64 text-sm text-muted">
          {members.length === 1 && <>{t("team.empty")} </>}
          {t("team.invite")}
        </p>
        <CopyButton value={() => `${window.location.origin}/${locale}/register`} label={t("team.copyInvite")} />
      </div>
    </>
  );
}
