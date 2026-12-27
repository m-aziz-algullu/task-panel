// Which tasks the board and the completed page show. Pure.

import type { Task } from "./types";

/** `person`: tasks of one person (their id), tasks nobody has, or everyone's (null). */
export type Filters = { query: string; tagIds: number[]; person: number | "nobody" | null };

export const EMPTY_FILTERS: Filters = { query: "", tagIds: [], person: null };

export function isFiltering(filters: Filters): boolean {
  return filters.query.trim() !== "" || filters.tagIds.length > 0 || filters.person !== null;
}

/**
 * Text matches title, description or #id; tags match when the task has any selected tag.
 * `intlLocale` drives case folding (Turkish İ/ı lowercase differently).
 */
export function matchesFilters(task: Task, filters: Filters, intlLocale: string): boolean {
  if (filters.person !== null && task.assigneeId !== (filters.person === "nobody" ? null : filters.person)) return false;
  const query = filters.query.trim().toLocaleLowerCase(intlLocale);
  if (query) {
    const haystack = `${task.title}\n${task.description}\n#${task.id}`.toLocaleLowerCase(intlLocale);
    if (!haystack.includes(query)) return false;
  }
  return filters.tagIds.length === 0 || task.tagIds.some((id) => filters.tagIds.includes(id));
}
