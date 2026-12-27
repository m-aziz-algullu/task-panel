"use client";

import Link from "next/link";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { formatDateTime } from "@/lib/dates";
import { isAdmin } from "@/lib/permissions";
import type { RequestStatus, TaskRequest } from "@/lib/types";
import { PersonAvatar } from "./person-avatar";
import { DecisionButtons, RequestKindIcon, WithdrawButton } from "./task-requests";
import { useTeam } from "./team-context";

const STATUS: Record<RequestStatus, { label: MessageKey; className: string }> = {
  pending: { label: "requests.statusPending", className: "bg-amber-500/15 text-amber-700 dark:text-amber-400" },
  approved: { label: "requests.statusApproved", className: "bg-green-500/15 text-green-700 dark:text-green-400" },
  rejected: { label: "requests.statusRejected", className: "bg-red-500/15 text-red-700 dark:text-red-400" },
  cancelled: { label: "requests.statusCancelled", className: "bg-surface-2 text-muted" },
};

/** Opens the task on the board; one that is done may have left it, so only its name is shown. */
function TaskLink({ task }: { task: TaskRequest["task"] }) {
  const { locale } = useI18n();
  const name = `#${task.id} ${task.title}`;
  if (task.status === "done") return <span className="font-medium break-words">{name}</span>;
  return (
    <Link href={`/${locale}?task=${task.id}`} className="font-medium break-words underline-offset-2 hover:underline">
      {name}
    </Link>
  );
}

function RequestRow({ request, timeZone }: { request: TaskRequest; timeZone: string }) {
  const { t, intlLocale } = useI18n();
  const { user, personById } = useTeam();
  const admin = isAdmin(user);
  const requester = personById.get(request.userId)?.name ?? t("team.formerMember");
  const claim = request.kind === "claim";
  const when = (iso: string) => formatDateTime(iso, timeZone, intlLocale);
  const decider = request.decidedBy === null ? undefined : personById.get(request.decidedBy);

  return (
    <li className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
      <div className="flex min-w-0 gap-3 sm:flex-1">
        {admin ? (
          <PersonAvatar id={request.userId} name={requester} size="md" />
        ) : (
          <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-2 text-muted">
            <RequestKindIcon kind={request.kind} />
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-0.5 text-sm">
          <TaskLink task={request.task} />
          <p className="text-muted">
            {admin
              ? t(claim ? "requests.wantsTask" : "requests.wantsAgent", { name: requester })
              : t(claim ? "requests.youWantTask" : "requests.youWantAgent")}
          </p>
          <time className="text-xs text-muted" dateTime={request.createdAt}>
            {when(request.createdAt)}
          </time>
        </div>
      </div>
      {/* On a phone it goes under the text, in line with it. */}
      <div className="flex flex-col items-start gap-1 pl-10 text-xs text-muted sm:items-end sm:pl-0">
        {request.status === "pending" ? (
          admin ? (
            <DecisionButtons requestId={request.id} />
          ) : (
            <WithdrawButton requestId={request.id} />
          )
        ) : (
          <>
            <span className={`rounded-full px-2 py-0.5 font-semibold ${STATUS[request.status].className}`}>
              {t(STATUS[request.status].label)}
            </span>
            {request.decidedAt && (
              <span>
                {decider
                  ? t("requests.decidedBy", { name: decider.name, when: when(request.decidedAt) })
                  : when(request.decidedAt)}
              </span>
            )}
          </>
        )}
      </div>
    </li>
  );
}

function RequestList({ title, requests, timeZone }: { title: string; requests: TaskRequest[]; timeZone: string }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="flex flex-col divide-y divide-border rounded-lg border border-border bg-surface">
        {requests.map((request) => (
          <RequestRow key={request.id} request={request} timeZone={timeZone} />
        ))}
      </ul>
    </section>
  );
}

/** An admin sees everyone's requests and answers them; an employee follows their own. */
export function RequestsView({
  pending,
  decided,
  timeZone,
}: {
  pending: TaskRequest[];
  decided: TaskRequest[];
  timeZone: string;
}) {
  const { t } = useI18n();
  const { user } = useTeam();
  return (
    <>
      {pending.length > 0 ? (
        <RequestList title={t("requests.pending")} requests={pending} timeZone={timeZone} />
      ) : (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted">
          {t(isAdmin(user) ? "requests.noPending" : "requests.noPendingEmployee")}
        </p>
      )}
      {decided.length > 0 && <RequestList title={t("requests.decided")} requests={decided} timeZone={timeZone} />}
    </>
  );
}
