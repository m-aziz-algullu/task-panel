"use client";

import { isAdmin } from "@/lib/permissions";
import type { Clock, Tag, Task } from "@/lib/types";
import { TaskDialog } from "./task-dialog";
import { TaskView } from "./task-view";
import { useTeam } from "./team-context";

export type OpenTaskProps = {
  task: Task;
  tags: Tag[];
  clock: Clock;
  /** The bundled OpenClaw agent is set up, so tasks can be handed to it. */
  agent: boolean;
  onClose: () => void;
};

/** The dialog of an existing task: an admin edits it, an employee reads it and works on their own. */
export function OpenTask(props: OpenTaskProps) {
  const { user } = useTeam();
  return isAdmin(user) ? <TaskDialog {...props} /> : <TaskView {...props} />;
}
