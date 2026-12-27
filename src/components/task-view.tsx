"use client";

import { Bot } from "lucide-react";
import { useOptimistic, useState, useTransition } from "react";
import { setTaskStatus } from "@/app/actions";
import { useI18n } from "@/i18n/client";
import type { MessageKey } from "@/i18n/translate";
import { formatDateTime, formatDay } from "@/lib/dates";
import { canWorkOn } from "@/lib/permissions";
import { plainTextToDocument } from "@/lib/rich-text/document";
import { STATUSES, STATUS_META, type Status, type Task } from "@/lib/types";
import { RunStatusBadge } from "./agent-run-panel";
import { Modal } from "./modal";
import { TASK_DIALOG_DISMISSAL } from "./modal-dismiss";
import type { OpenTaskProps } from "./open-task";
import { PersonAvatar } from "./person-avatar";
import { RichTextViewer } from "./rich-text/viewer";
import { TagPill } from "./tag-pill";
import { TaskComments } from "./task-comments";
import { TaskRequestPanel } from "./task-requests";
import { useTeam } from "./team-context";
import { useTaskActivity } from "./use-task-activity";

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <dt className="text-xs font-semibold text-muted">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

/** The one thing an employee changes on a task, and only on their own; saved as soon as it is picked. */
function StatusDetail({ task, canChange }: { task: Task; canChange: boolean }) {
  const { t } = useI18n();
  const [status, setStatus] = useOptimistic(task.status);
  const [error, setError] = useState<MessageKey | null>(null);
  const [pending, startTransition] = useTransition();

  const change = (next: Status) =>
    startTransition(async () => {
      setStatus(next);
      const result = await setTaskStatus(task.id, next);
      setError(result.ok ? null : result.error);
    });

  if (!canChange) {
    return (
      <span className="inline-flex items-center gap-2" title={t("task.statusLocked")}>
        <span className="size-2.5 rounded-full" style={{ backgroundColor: STATUS_META[status].dot }} />
        {STATUS_META[status].label}
      </span>
    );
  }
  return (
    <>
      <select
        className="input"
        aria-label={t("task.status")}
        value={status}
        disabled={pending}
        onChange={(event) => change(event.target.value as Status)}
      >
        {STATUSES.map((option) => (
          <option key={option} value={option}>
            {STATUS_META[option].label}
          </option>
        ))}
      </select>
      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{t(error)}</p>}
    </>
  );
}

/**
 * A task as an employee sees it: everything to read, requests to take it on or have
 * the agent do it, and on their own tasks the status and comments.
 */
export function TaskView({ task, tags, clock, agent, onClose }: OpenTaskProps) {
  const { t, intlLocale } = useI18n();
  const { user, personById } = useTeam();
  const { comments, setComments, run, failed, reload } = useTaskActivity(task.id);
  const own = canWorkOn(user, task);
  const assignee = task.assigneeId === null ? undefined : personById.get(task.assigneeId);
  // Tasks saved before the editor existed only have plain text.
  const description = task.descriptionDoc ?? plainTextToDocument(task.description);
  const taskTags = tags.filter((tag) => task.tagIds.includes(tag.id));
  const dayLabels = { today: t("days.today"), tomorrow: t("days.tomorrow"), yesterday: t("days.yesterday") };
  const day = (value: string) => formatDay(value, clock.today, dayLabels, intlLocale);

  return (
    <Modal title={t("task.heading", { id: task.id })} onClose={onClose} size="lg" dismissal={TASK_DIALOG_DISMISSAL}>
      <div className="grid gap-6 p-5 md:grid-cols-[1fr_16.5rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <h3 className="text-lg leading-snug font-semibold break-words">{task.title}</h3>
          <TaskRequestPanel task={task} agent={agent} />
          {description ? (
            <RichTextViewer content={description} />
          ) : (
            <p className="text-sm text-muted">{t("task.noDescription")}</p>
          )}
          {run && (
            <p className="flex items-center gap-2 text-xs text-muted">
              <Bot className="size-4 text-agent" /> {t("agentRun.title")} <RunStatusBadge status={run.status} />
            </p>
          )}
          <TaskComments
            taskId={task.id}
            timeZone={clock.timeZone}
            comments={comments}
            setComments={setComments}
            loadFailed={failed}
            onAdded={() => void reload()}
            canWrite={own}
          />
        </div>

        <dl className="flex flex-col gap-5">
          <Detail label={t("task.status")}>
            <StatusDetail task={task} canChange={own} />
          </Detail>
          <Detail label={t("task.assignee")}>
            {assignee ? (
              <span className="inline-flex items-center gap-2">
                <PersonAvatar id={assignee.id} name={assignee.name} />
                {assignee.id === user.id ? t("team.you") : assignee.name}
              </span>
            ) : (
              <span className="text-muted">{t("task.unassigned")}</span>
            )}
          </Detail>
          <Detail label={t("task.day")}>{day(task.day)}</Detail>
          <Detail label={t("task.dueDate")}>{day(task.dueDate)}</Detail>
          {task.completedDay && <Detail label={t("task.completedDay")}>{day(task.completedDay)}</Detail>}
          {task.storyPoints != null && <Detail label={t("task.storyPoints")}>{task.storyPoints}</Detail>}
          {taskTags.length > 0 && (
            <Detail label={t("task.tags")}>
              <span className="flex flex-wrap gap-1.5">
                {taskTags.map((tag) => (
                  <TagPill key={tag.id} tag={tag} size="md" />
                ))}
              </span>
            </Detail>
          )}
          <Detail label={t("task.created")}>{formatDateTime(task.createdAt, clock.timeZone, intlLocale)}</Detail>
        </dl>
      </div>
    </Modal>
  );
}
