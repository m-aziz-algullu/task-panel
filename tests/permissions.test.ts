import { describe, expect, it } from "vitest";
import { canRequest, canWorkOn, isAdmin, lacksWork } from "@/lib/permissions";
import { STATUSES, type Task } from "@/lib/types";

const admin = { id: 1, role: "admin" as const };
const employee = { id: 2, role: "employee" as const };

const task = (values: Partial<Pick<Task, "assigneeId" | "status" | "agentRun">> = {}) => ({
  assigneeId: null,
  status: "backlog" as const,
  agentRun: null,
  ...values,
});

describe("canWorkOn", () => {
  it("lets an admin work on every task and an employee only on their own", () => {
    expect(isAdmin(admin)).toBe(true);
    expect(isAdmin(employee)).toBe(false);
    for (const assigneeId of [null, 1, 2, 3]) expect(canWorkOn(admin, { assigneeId })).toBe(true);
    expect(canWorkOn(employee, { assigneeId: 2 })).toBe(true);
    expect(canWorkOn(employee, { assigneeId: 3 })).toBe(false);
    expect(canWorkOn(employee, { assigneeId: null })).toBe(false);
  });
});

describe("canRequest", () => {
  it("lets an employee ask for a task nobody has", () => {
    expect(canRequest(employee, task(), "claim")).toBe(true);
    expect(canRequest(employee, task({ assigneeId: 2 }), "claim")).toBe(false);
    expect(canRequest(employee, task({ assigneeId: 3 }), "claim")).toBe(false);
  });

  it("lets an employee ask for the agent on a free task or their own, unless it is already on it", () => {
    expect(canRequest(employee, task(), "agent")).toBe(true);
    expect(canRequest(employee, task({ assigneeId: 2 }), "agent")).toBe(true);
    expect(canRequest(employee, task({ assigneeId: 3 }), "agent")).toBe(false);
    expect(canRequest(employee, task({ agentRun: "queued" }), "agent")).toBe(false);
    expect(canRequest(employee, task({ agentRun: "running" }), "agent")).toBe(false);
  });

  it("ends with the task, whatever is asked", () => {
    for (const status of STATUSES) {
      expect(canRequest(employee, task({ status }), "claim"), status).toBe(status !== "done");
      expect(canRequest(employee, task({ status }), "agent"), status).toBe(status !== "done");
    }
  });

  it("has nothing for an admin to ask for", () => {
    expect(canRequest(admin, task(), "claim")).toBe(false);
    expect(canRequest(admin, task(), "agent")).toBe(false);
  });
});

describe("lacksWork", () => {
  it("is true for an employee without a task of their own that is still open", () => {
    expect(lacksWork(employee, [])).toBe(true);
    expect(lacksWork(employee, [task(), task({ assigneeId: 3 })])).toBe(true);
    expect(lacksWork(employee, [task({ assigneeId: 2, status: "done" })])).toBe(true);
    expect(lacksWork(employee, [task({ assigneeId: 2, status: "done" }), task({ assigneeId: 2, status: "pending" })])).toBe(false);
  });

  it("is never true for the admin, who gives the tasks out", () => {
    expect(lacksWork(admin, [])).toBe(false);
  });
});
