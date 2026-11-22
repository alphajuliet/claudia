import { beforeEach, describe, expect, it } from "vitest";
import { deferralLabels } from "../src/domain/deferral";
import { promoteDeferred } from "../src/domain/tasks";
import { todayIn } from "../src/lib/recurrence";
import { addDays } from "@claudia/shared";
import { client, db, makeToken, reset } from "./helpers";

describe("deferralLabels", () => {
  const status = new Set(["next", "wip", "deferred"]);
  it("defers a task with no status and a start to come", () => {
    expect(deferralLabels(["call"], status, "2026-12-01", "2026-11-23")).toEqual(["call", "deferred"]);
  });
  it("leaves a task with another status alone", () => {
    expect(deferralLabels(["wip"], status, "2026-12-01", "2026-11-23")).toEqual(["wip"]);
  });
  it("makes a deferred task next when its start is today, past or cleared", () => {
    for (const start of ["2026-11-23", "2026-11-01", null]) {
      expect(deferralLabels(["call", "Deferred"], status, start, "2026-11-23")).toEqual(["call", "next"]);
    }
  });
  it("leaves a task with no status and no start to come alone", () => {
    expect(deferralLabels([], status, "2026-11-23", "2026-11-23")).toEqual([]);
  });
  it("does nothing when deferred isn't a status label", () => {
    expect(deferralLabels([], new Set(["next"]), "2026-12-01", "2026-11-23")).toEqual([]);
  });
});

describe("deferred tasks", () => {
  let api: ReturnType<typeof client>;
  let listId: string;
  const today = () => todayIn("Australia/Sydney");
  const later = () => addDays(today(), 7);

  beforeEach(async () => {
    await reset();
    api = client(await makeToken(["write"]), { "X-Claudia-Client": "web" });
    listId = (await api("POST", "/api/lists", { name: "Inbox" })).body.id;
    for (const name of ["next", "wip"]) await api("POST", "/api/labels", { name, status: true });
  });

  it("a future start date defers a new task, and the deferred label is made a status label", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Advent of Code", startDate: later(), labels: ["fun"] })).body;
    expect(t.labels).toEqual(["deferred", "fun"]);
    const labels = (await api("GET", "/api/labels")).body as { name: string; status: boolean }[];
    expect(labels.find((l) => l.name === "deferred")).toMatchObject({ status: true });
  });

  it("a task with a status keeps it", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Meet", startDate: later(), labels: ["next"] })).body;
    expect(t.labels).toEqual(["next"]);
  });

  it("changing the start defers a task, and bringing it back makes it next", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Plan" })).body;
    expect((await api("PATCH", `/api/tasks/${t.id}`, { startDate: later() })).body.labels).toEqual(["deferred"]);
    // Other changes leave it be.
    expect((await api("PATCH", `/api/tasks/${t.id}`, { title: "Plan it" })).body.labels).toEqual(["deferred"]);
    expect((await api("PATCH", `/api/tasks/${t.id}`, { startDate: today() })).body.labels).toEqual(["next"]);
  });

  it("clearing the start of a deferred task makes it next", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Plan", startDate: later() })).body;
    expect((await api("PATCH", `/api/tasks/${t.id}`, { startDate: null })).body.labels).toEqual(["next"]);
  });

  it("labels given with the start date are respected (as undo sends them)", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Plan" })).body;
    await api("PATCH", `/api/tasks/${t.id}`, { startDate: later() });
    expect((await api("PATCH", `/api/tasks/${t.id}`, { startDate: null, labels: [] })).body.labels).toEqual([]);
  });

  it("removing deferred by hand sticks until the start changes", async () => {
    const t = (await api("POST", "/api/tasks", { listId, title: "Plan", startDate: later() })).body;
    expect((await api("PATCH", `/api/tasks/${t.id}`, { labels: [] })).body.labels).toEqual([]);
    expect((await api("PATCH", `/api/tasks/${t.id}`, { notes: "x" })).body.labels).toEqual([]);
  });

  it("the cron makes deferred tasks next once their start date comes", async () => {
    const soon = (await api("POST", "/api/tasks", { listId, title: "Soon", startDate: addDays(today(), 1) })).body;
    const far = (await api("POST", "/api/tasks", { listId, title: "Far", startDate: later() })).body;
    expect(await promoteDeferred(db)).toBe(0);
    // Two days on.
    expect(await promoteDeferred(db, new Date(Date.now() + 2 * 86_400_000))).toBe(1);
    expect((await api("GET", `/api/tasks/${soon.id}`)).body.labels).toEqual(["next"]);
    expect((await api("GET", `/api/tasks/${far.id}`)).body.labels).toEqual(["deferred"]);
  });

  it("a repeating task with no status is deferred when its start moves on", async () => {
    const t = (await api("POST", "/api/tasks", {
      listId, title: "Weekly", dueDate: today(), startDate: today(), recurRule: "FREQ=WEEKLY", recurFrom: "due",
    })).body;
    expect(t.labels).toEqual([]);
    const done = (await api("POST", `/api/tasks/${t.id}/complete`)).body;
    expect(done.startDate > today()).toBe(true);
    expect(done.labels).toEqual(["deferred"]);
  });
});
