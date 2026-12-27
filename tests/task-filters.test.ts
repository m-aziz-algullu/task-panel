import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS, isFiltering, matchesFilters } from "@/lib/task-filters";
import type { Task } from "@/lib/types";

const task = (values: Partial<Task> = {}): Task => ({
  id: 7,
  title: "İlk Rapor",
  description: "ayrıntılar",
  descriptionDoc: null,
  status: "backlog",
  storyPoints: null,
  day: "2026-12-27",
  dueDate: "2026-12-27",
  position: 0,
  tagIds: [3],
  createdAt: "2026-12-27T08:00:00.000Z",
  completedAt: null,
  completedDay: null,
  agentRun: null,
  assigneeId: 2,
  requests: [],
  ...values,
});

const matches = (filters: Partial<typeof EMPTY_FILTERS>, values?: Partial<Task>) =>
  matchesFilters(task(values), { ...EMPTY_FILTERS, ...filters }, "tr-TR");

describe("task filters", () => {
  it("show everything when empty", () => {
    expect(isFiltering(EMPTY_FILTERS)).toBe(false);
    expect(matches({})).toBe(true);
  });

  it("find text in the title, description and number, folding case the Turkish way", () => {
    expect(matches({ query: " ilk " })).toBe(true);
    expect(matches({ query: "AYRINTI" })).toBe(true);
    expect(matches({ query: "#7" })).toBe(true);
    expect(matches({ query: "başka" })).toBe(false);
  });

  it("show tasks with any of the picked tags", () => {
    expect(matches({ tagIds: [9, 3] })).toBe(true);
    expect(matches({ tagIds: [9] })).toBe(false);
  });

  it("show one person's tasks, or the ones nobody has", () => {
    expect(isFiltering({ ...EMPTY_FILTERS, person: "nobody" })).toBe(true);
    expect(matches({ person: 2 })).toBe(true);
    expect(matches({ person: 4 })).toBe(false);
    expect(matches({ person: "nobody" })).toBe(false);
    expect(matches({ person: "nobody" }, { assigneeId: null })).toBe(true);
  });
});
