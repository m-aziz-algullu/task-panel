// Client-safe types and constants shared by the server and the browser.

import type { JSONContent } from "@tiptap/core";
import type { AgentMethod } from "./agent/connection-shape";
import type { Role } from "./permissions";
import type { RoutineSchedule } from "./routine-schedule";

export const STATUSES = ["backlog", "in_progress", "pending", "done"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_META: Record<Status, { label: string; dot: string }> = {
  backlog: { label: "Backlog", dot: "#94a3b8" },
  in_progress: { label: "In Progress", dot: "#3b82f6" },
  pending: { label: "Pending", dot: "#f59e0b" },
  done: { label: "Done", dot: "#22c55e" },
};

export const STORY_POINTS = [1, 2, 3, 5, 8, 13, 21] as const;

export type Tag = {
  id: number;
  name: string;
  color: string;
};

export type Task = {
  id: number;
  title: string;
  /** Plain text of the description (card preview, search). */
  description: string;
  /** Rich text description as editor JSON; null for none or for tasks saved before the editor. */
  descriptionDoc: JSONContent | null;
  status: Status;
  storyPoints: number | null;
  /** The day the task belongs to, as YYYY-MM-DD. */
  day: string;
  /** Deadline, as YYYY-MM-DD. */
  dueDate: string;
  position: number;
  tagIds: number[];
  createdAt: string;
  completedAt: string | null;
  /** Day (YYYY-MM-DD, app time zone) the task was completed on. */
  completedDay: string | null;
  /** The agent run currently queued or running for this task, if any. */
  agentRun: RunStatus | null;
  /** The person who carries it out, if anyone. */
  assigneeId: number | null;
  /** Requests waiting for an admin: all of them for an admin, only their own for an employee. */
  requests: PendingRequest[];
};

export type TaskInput = {
  title: string;
  /** Editor JSON; the server validates it and derives the plain text. */
  descriptionDoc: JSONContent | null;
  status: Status;
  storyPoints: number | null;
  day: string;
  dueDate: string;
  /** Day (YYYY-MM-DD) to record the completion on; only used while the status is done. */
  completedDay?: string;
  tagIds: number[];
  assigneeId: number | null;
};

/** Someone with an account, as the others see them. */
export type Person = {
  id: number;
  name: string;
  username: string;
  role: Role;
  /** False once an admin closed the account. */
  active: boolean;
};

/** What an employee can ask an admin for: to take the task on, or to have it handed to the agent. */
export const REQUEST_KINDS = ["claim", "agent"] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];

export type RequestStatus = "pending" | "approved" | "rejected" | "cancelled";

/** A request that waits for an admin's decision. */
export type PendingRequest = {
  id: number;
  kind: RequestKind;
  /** The person who asks. */
  userId: number;
  createdAt: string;
};

/** A request as the requests page lists it, decided or not. */
export type TaskRequest = PendingRequest & {
  status: RequestStatus;
  task: { id: number; title: string; status: Status };
  decidedAt: string | null;
  /** The admin who decided; null while it waits, or when it was closed without a decision. */
  decidedBy: number | null;
};

/** Who wrote a comment: a person, the agent working on the task, or the app reporting on a run. */
export const COMMENT_AUTHORS = ["user", "agent", "system"] as const;
export type CommentAuthor = (typeof COMMENT_AUTHORS)[number];

export const MAX_COMMENT_LENGTH = 10_000;

export type TaskComment = {
  id: number;
  taskId: number;
  author: CommentAuthor;
  /** The person behind a 'user' comment. */
  userId: number | null;
  userName: string | null;
  body: string;
  /** The agent run that wrote it (agent and system comments). */
  runId: number | null;
  createdAt: string;
};

/** OpenClaw session keys of agent runs; the bundled Gateway only accepts caller keys with this prefix. */
export const AGENT_SESSION_KEY_PREFIX = "taskpanel:";

export const RUN_STATUSES = [
  "queued",
  "running",
  "done",
  "blocked",
  "failed",
  "timed_out",
  "budget_exceeded",
  "aborted",
] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];
export const ACTIVE_RUN_STATUSES = ["queued", "running"] as const satisfies readonly RunStatus[];

/** Soft: the agent is told the budget and keeps to it. Hard: Task Panel also stops the run when it's spent. */
export const LIMIT_MODES = ["soft", "hard"] as const;
export type LimitMode = (typeof LIMIT_MODES)[number];

export const TOKEN_PRESETS = ["simple", "medium", "hard"] as const;
export type TokenPreset = (typeof TOKEN_PRESETS)[number];

export type AgentRun = {
  id: number;
  taskId: number;
  status: RunStatus;
  /** What started it: the run panel, the agent tag, a comment continuing the conversation, a routine, or an approved request. */
  trigger: "manual" | "tag" | "comment" | "routine" | "request";
  agentId: string | null;
  /** The model asked for; null for the connection's own. */
  model: string | null;
  /** What it ran on, once started. */
  method: AgentMethod | null;
  usedModel: string | null;
  thinking: string | null;
  timeoutSeconds: number;
  tokenLimit: number;
  limitMode: LimitMode;
  tokensUsed: number;
  error: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
};

/** What the run panel sends when handing a task to the agent. */
export type AgentRunInput = {
  agentId: string | null;
  model: string | null;
  thinking: string | null;
  timeoutSeconds: number;
  tokenLimit: number;
  limitMode: LimitMode;
};

export const MAX_ROUTINE_BODY_LENGTH = 10_000;

/**
 * A recurring chore kept on the board; not a task, so it has no status or day.
 * With a schedule, each time it comes due a task is created from it.
 */
export type Routine = {
  id: number;
  title: string;
  /** Markdown notes; they become the created task's description. */
  body: string;
  /** null: kept as notes only, nothing is created. */
  schedule: RoutineSchedule | null;
  /** Queue an agent run with the default settings for every task the schedule creates. */
  handToAgent: boolean;
  /** When the schedule next creates a task (ISO). */
  nextRunAt: string | null;
  /** When it last did (ISO). */
  lastRunAt: string | null;
};

export type RoutineInput = {
  title: string;
  body: string;
  schedule: RoutineSchedule | null;
  handToAgent: boolean;
};

export type TagInput = {
  name: string;
  color: string;
};

/** Values the server computes per request so every client agrees on "today". */
export type Clock = {
  today: string;
  timeZone: string;
  /** Epoch ms at which the next day starts in the app time zone. */
  nextDayAt: number;
};
