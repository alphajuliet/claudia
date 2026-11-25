import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { events } from "../src/db/schema";
import { client, db, makeToken, reset } from "./helpers";

// Duplicating a task, pasting subtasks under one, and reopening its subtasks.

let api: ReturnType<typeof client>;
let inbox: { id: string };

beforeEach(async () => {
  await reset();
  api = client(await makeToken(["write"]), { "X-Claudia-Client": "web" });
  inbox = (await api("POST", "/api/lists", { name: "Inbox" })).body;
});

const task = async (title: string, extra: object = {}) =>
  (await api("POST", "/api/tasks", { listId: inbox.id, title, ...extra })).body;
const get = async (id: string) => (await api("GET", `/api/tasks/${id}`)).body;
const all = async () => (await api("GET", `/api/tasks?listId=${inbox.id}&status=all&limit=500`)).body as Task[];
const under = (rows: Task[], parentId: string | null) => rows.filter((t) => t.parentId === parentId).map((t) => t.title);
const typesFor = async (id: string) => (await db.select().from(events).where(eq(events.entityId, id))).map((e) => e.type).sort();

interface Task { id: string; title: string; parentId: string | null; completedAt: string | null; labels: string[]; [k: string]: unknown }

describe("duplicate", () => {
  it("copies the task just below it, with its fields, labels and open subtasks in order", async () => {
    const original = await task("Pack", {
      notes: "For the trip", dueDate: "2026-12-01", startDate: "2026-11-20", priority: "high",
      recurRule: "FREQ=WEEKLY", recurFrom: "due", labels: ["travel", "wip"], metadata: { godspeedId: "g1" },
    });
    const after = await task("After");
    const a = await task("A", { parentId: original.id, labels: ["bag"] });
    const b = await task("B", { parentId: original.id });
    await task("A1", { parentId: a.id });
    const done = await task("Done", { parentId: original.id });
    await task("Under done", { parentId: done.id });
    await api("POST", `/api/tasks/${done.id}/complete`);
    const gone = await task("Gone", { parentId: b.id });
    await api("DELETE", `/api/tasks/${gone.id}`);

    const res = await api("POST", `/api/tasks/${original.id}/duplicate`);
    expect(res.status).toBe(201);
    const copy = res.body;
    expect(copy).toMatchObject({
      title: "Pack", notes: "For the trip", dueDate: "2026-12-01", startDate: "2026-11-20", priority: "high",
      recurRule: "FREQ=WEEKLY", recurFrom: "due", labels: ["travel", "wip"], parentId: null, completedAt: null,
      metadata: null, subtasks: 3,
    });
    expect(copy.id).not.toBe(original.id);

    const rows = await all();
    expect(rows.filter((t) => t.parentId === null).map((t) => t.id)).toEqual([original.id, copy.id, after.id]);
    expect(under(rows, copy.id)).toEqual(["A", "B"]);
    const copyA = rows.find((t) => t.parentId === copy.id && t.title === "A")!;
    expect(copyA.labels).toEqual(["bag"]);
    expect(under(rows, copyA.id)).toEqual(["A1"]);
    // The original is untouched.
    expect(under(rows, original.id)).toEqual(["A", "B", "Done"]);

    const [created] = await db.select().from(events).where(eq(events.entityId, copy.id));
    expect(created).toMatchObject({ type: "created", actor: "web" });
    expect(created!.after).toMatchObject({ duplicatedFrom: original.id });
  });

  it("makes an open copy of a completed task, and copies a subtask beside it under the same parent", async () => {
    const parent = await task("Parent");
    const child = await task("Child", { parentId: parent.id });
    const next = await task("Next", { parentId: parent.id });
    const copy = (await api("POST", `/api/tasks/${child.id}/duplicate`)).body;
    expect(copy).toMatchObject({ parentId: parent.id, subtasks: 0 });
    expect(under(await all(), parent.id)).toEqual(["Child", "Child", "Next"]);
    expect((await all()).filter((t) => t.parentId === parent.id).map((t) => t.id)).toEqual([child.id, copy.id, next.id]);

    await api("POST", `/api/tasks/${parent.id}/complete`);
    const reopened = (await api("POST", `/api/tasks/${parent.id}/duplicate`)).body;
    expect(reopened).toMatchObject({ completedAt: null, subtasks: 0 });
  });

  it("refuses a missing task", async () => {
    expect((await api("POST", "/api/tasks/01ARZ3NDEKTSV4RRFFQ69G5FAV/duplicate")).status).toBe(404);
  });
});

describe("paste subtasks", () => {
  it("adds one subtask per line after the existing ones, reading #labels", async () => {
    const parent = await task("Parent");
    await task("Existing", { parentId: parent.id });
    const res = await api("POST", `/api/tasks/${parent.id}/subtasks`, { text: "- Passport #travel\n\n- [ ] Tickets #Travel #next\n3. Charger\n" });
    expect(res.status).toBe(201);
    expect(res.body.tasks.map((t: Task) => [t.title, t.labels])).toEqual([
      ["Passport", ["travel"]], ["Tickets", ["next", "travel"]], ["Charger", []],
    ]);
    expect(under(await all(), parent.id)).toEqual(["Existing", "Passport", "Tickets", "Charger"]);
    const labels = (await api("GET", "/api/labels")).body.map((l: { name: string }) => l.name);
    expect(labels.filter((n: string) => n.toLowerCase() === "travel")).toEqual(["travel"]);
    for (const t of res.body.tasks) expect(await typesFor(t.id)).toEqual(["created"]);
  });

  it("keeps one status label per line", async () => {
    await api("POST", "/api/labels", { name: "next" }).then((r) => api("PATCH", `/api/labels/${r.body.id}`, { status: true }));
    await api("POST", "/api/labels", { name: "wip" }).then((r) => api("PATCH", `/api/labels/${r.body.id}`, { status: true }));
    const parent = await task("Parent");
    const res = await api("POST", `/api/tasks/${parent.id}/subtasks`, { text: "Both #next #wip" });
    expect(res.body.tasks[0].labels).toEqual(["wip"]);
  });

  it("refuses blank text, too many lines, and a heading as the parent", async () => {
    const parent = await task("Parent");
    expect((await api("POST", `/api/tasks/${parent.id}/subtasks`, { text: " \n \n" })).status).toBe(422);
    expect((await api("POST", `/api/tasks/${parent.id}/subtasks`, { text: "x\n".repeat(201) })).status).toBe(422);
    const heading = await task("Heading", { kind: "heading" });
    expect((await api("POST", `/api/tasks/${heading.id}/subtasks`, { text: "x" })).body.error.code).toBe("invalid_parent");
  });
});

describe("reopen subtasks", () => {
  it("reopens completed subtasks at every level, leaving the task itself alone", async () => {
    const parent = await task("Checklist", { recurRule: "FREQ=DAILY", recurFrom: "due", dueDate: "2026-11-01" });
    const a = await task("A", { parentId: parent.id });
    const a1 = await task("A1", { parentId: a.id });
    const b = await task("B", { parentId: parent.id });
    const open = await task("Open", { parentId: parent.id });
    const gone = await task("Gone", { parentId: parent.id });
    await api("POST", `/api/tasks/${a.id}/complete`);
    await api("POST", `/api/tasks/${b.id}/complete`);
    await api("POST", `/api/tasks/${gone.id}/complete`);
    await api("DELETE", `/api/tasks/${gone.id}`);

    const res = await api("POST", `/api/tasks/${parent.id}/reopen-subtasks`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: parent.id, completedAt: null, subtasks: 3 });
    for (const id of [a.id, a1.id, b.id, open.id]) expect((await get(id)).completedAt).toBeNull();
    expect(await typesFor(a1.id)).toEqual(["completed", "created", "uncompleted"]);
    expect(await typesFor(open.id)).toEqual(["created"]);
    expect(await typesFor(gone.id)).toEqual(["completed", "created", "deleted"]);

    expect((await api("POST", `/api/tasks/${parent.id}/reopen-subtasks`)).body.subtasks).toBe(0);
  });

  it("leaves a completed task completed", async () => {
    const parent = await task("Parent");
    await task("Child", { parentId: parent.id });
    const done = (await api("POST", `/api/tasks/${parent.id}/complete`)).body;
    const res = (await api("POST", `/api/tasks/${parent.id}/reopen-subtasks`)).body;
    expect(res).toMatchObject({ completedAt: done.completedAt, subtasks: 1 });
  });
});
