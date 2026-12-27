// The text of the notifications Task Panel sends, per device language. Pure.

import { INTL_LOCALE, hasLocale, DEFAULT_LOCALE, type Locale } from "@/i18n/config";
import en from "@/i18n/dictionaries/en";
import tr, { type Dictionary } from "@/i18n/dictionaries/tr";
import { translate, type MessageKey, type Vars } from "@/i18n/translate";
import { parseSystemComment } from "../agent/system-comments";
import type { CommentAuthor, RequestKind, RunStatus } from "../types";
import { excerpt, type PushPayload } from "./shape";

const DICTIONARIES: Record<Locale, Dictionary> = { en, tr };

export function pushLocale(value: string | null | undefined): Locale {
  return hasLocale(value ?? undefined) ? (value as Locale) : DEFAULT_LOCALE;
}

function t(locale: Locale, key: MessageKey, vars?: Vars): string {
  return translate(DICTIONARIES[locale], INTL_LOCALE[locale], key, vars);
}

export type PushMessage = { payload: PushPayload; topic: string | null };

/** The task a notification is about. */
export type NotifiedTask = { id: number; title: string };

/**
 * A notification that opens a page of the app. `subject` names what it is about: news
 * about the same thing replaces the older one on the device, and undelivered news is
 * replaced too instead of piling up while the device is offline.
 */
function message(locale: Locale, subject: string, path: string, title: string, body: string): PushMessage {
  return {
    payload: {
      title: title.length > 120 ? `${title.slice(0, 119)}…` : title,
      body,
      url: `/${locale}${path}`,
      tag: subject,
    },
    topic: subject,
  };
}

/** Run outcomes worth a notification: the agent is done, or it stopped and needs the user. */
export function notifiesRunEnd(status: RunStatus): boolean {
  // Aborted runs were stopped by the user themselves; queued/running haven't ended.
  return status !== "aborted" && status !== "queued" && status !== "running";
}

export type RunEnd = {
  status: RunStatus;
  task: NotifiedTask;
  /** The closing comment the run left: the agent's report or the app's note on why it stopped. */
  comment?: { author: CommentAuthor; body: string } | null;
};

/** The notification for an agent run that ended; null if this outcome doesn't get one. */
export function runEndMessage(end: RunEnd, rawLocale: string): PushMessage | null {
  if (!notifiesRunEnd(end.status)) return null;
  const locale = pushLocale(rawLocale);
  const done = end.status === "done";
  const title = t(locale, done ? "push.runDoneTitle" : "push.runBlockedTitle", { title: end.task.title });

  let detail = "";
  if (end.comment) {
    const system = end.comment.author === "system" ? parseSystemComment(end.comment.body) : null;
    detail = system ? t(locale, system.key, system.vars) : excerpt(end.comment.body);
  }
  const body = detail || t(locale, done ? "push.runDoneBody" : "push.runBlockedBody", { id: end.task.id });
  return message(locale, `task-${end.task.id}`, `?task=${end.task.id}`, title, body);
}

/** For the admins: someone asks to take a task on, or to have it handed to the agent. */
export function requestMessage(
  request: { kind: RequestKind; requester: string; task: NotifiedTask },
  rawLocale: string,
): PushMessage {
  const locale = pushLocale(rawLocale);
  const { kind, requester, task } = request;
  return message(
    locale,
    `request-${task.id}`,
    "/requests",
    t(locale, "push.requestTitle", { title: task.title }),
    t(locale, kind === "claim" ? "push.requestClaimBody" : "push.requestAgentBody", { name: requester }),
  );
}

/** For the person who asked: what the admin decided. */
export function decisionMessage(
  decision: { kind: RequestKind; approved: boolean; task: NotifiedTask },
  rawLocale: string,
): PushMessage {
  const locale = pushLocale(rawLocale);
  const { kind, approved, task } = decision;
  const body: MessageKey = !approved
    ? "push.rejectedBody"
    : kind === "claim"
      ? "push.approvedClaimBody"
      : "push.approvedAgentBody";
  return message(
    locale,
    `decision-${task.id}`,
    `?task=${task.id}`,
    t(locale, approved ? "push.approvedTitle" : "push.rejectedTitle", { title: task.title }),
    t(locale, body),
  );
}

/** For the person an admin gave a task to. */
export function assignedMessage(task: NotifiedTask, rawLocale: string): PushMessage {
  const locale = pushLocale(rawLocale);
  return message(
    locale,
    `decision-${task.id}`,
    `?task=${task.id}`,
    t(locale, "push.assignedTitle", { title: task.title }),
    t(locale, "push.assignedBody"),
  );
}

/** The notification "Send a test" sends. */
export function testMessage(rawLocale: string): PushMessage {
  const locale = pushLocale(rawLocale);
  return {
    payload: { title: t(locale, "push.testTitle"), body: t(locale, "push.testBody"), url: `/${locale}/settings`, tag: "test" },
    topic: null,
  };
}
