import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { tasks } from "../src/db/schema";
import { ruleScore } from "../src/domain/importance";
import { addDays, todayIn } from "../src/lib/recurrence";
import { app } from "../src";
import { client, db, makeToken, reset } from "./helpers";

const TZ = "Australia/Sydney";
const today = todayIn(TZ);
let api: ReturnType<typeof client>;
let listId: string;

beforeEach(async () => {
  await reset();
  api = client(await makeToken(["write"]));
  await api("PUT", "/api/settings/timeZone", { value: TZ });
  listId = (await api("POST", "/api/lists", { name: "Projects" })).body.id;
  await api("POST", "/api/labels", { name: "next", status: true });
});

const add = (title: string, extra: Record<string, unknown> = {}) => api("POST", "/api/tasks", { listId, title, ...extra }).then((r) => r.body);

const get = (path = "/api/important") => app.request(path, { headers: { Authorization: `Bearer ${secret}` } }, env);
let secret = "";
const ranked = async (query = "") =>
  ((await (await get(`/api/important?${query}`)).json()) as { tasks: { task: { title: string }; importance: number }[] }).tasks;
const order = async () => (await ranked()).map((t) => t.task.title);
/** Sets when a task was created, so age doesn't depend on the clock. */
const createdOn = (id: string, createdAt: string) => db.update(tasks).set({ createdAt }).where(eq(tasks.id, id));

describe("the fixed rule", () => {
  const base = { priority: "normal", dueDate: null, dueAt: null, labels: [] } as never;
  const rule = (t: Record<string, unknown>) => ruleScore({ ...(base as object), ...t } as never, today, TZ);
  it("puts high priority and overdue above the rest, and waiting below", () => {
    expect(rule({ priority: "high" })).toBeGreaterThan(rule({}));
    expect(rule({ dueDate: addDays(today, -2) })).toBeGreaterThan(rule({ dueDate: today }));
    expect(rule({ dueDate: today })).toBeGreaterThan(rule({ dueDate: addDays(today, 3) }));
    expect(rule({ dueDate: addDays(today, 3) })).toBeGreaterThan(rule({ dueDate: addDays(today, 9) }));
    expect(rule({ labels: ["next"] })).toBeGreaterThan(rule({}));
    expect(rule({ labels: ["wip"] })).toBeGreaterThan(rule({ labels: ["next"] }));
    expect(rule({ labels: ["waitingOn"] })).toBeLessThan(rule({}));
    expect(rule({ priority: "high", dueDate: addDays(today, -1), labels: ["wip"] })).toBe(1);
  });
});

describe("GET /api/important", () => {
  beforeEach(async () => { secret = await makeToken(["read"]); });

  it("ranks by the fixed rule", async () => {
    await add("Routine", { labels: ["next"] });
    await add("Overdue", { dueDate: addDays(today, -1) });
    await add("Urgent", { priority: "high", dueDate: today });
    expect(await order()).toEqual(["Urgent", "Overdue", "Routine"]);
  });

  it("breaks a tie by the earliest due date, with undated tasks last", async () => {
    await add("Apple", { labels: ["next"] });
    await add("Mango", { labels: ["next"], dueDate: addDays(today, 20) });
    await add("Zebra", { labels: ["next"], dueDate: addDays(today, 10) });
    expect(await order()).toEqual(["Zebra", "Mango", "Apple"]);
  });

  it("then breaks it by the oldest task, not the title", async () => {
    const apple = await add("Apple", { labels: ["next"] });
    const zebra = await add("Zebra", { labels: ["next"] });
    await createdOn(apple.id, "2026-02-01T00:00:00.000Z");
    await createdOn(zebra.id, "2026-01-01T00:00:00.000Z");
    expect(await order()).toEqual(["Zebra", "Apple"]);
  });

  it("narrows to a context and honours the limit", async () => {
    const work = (await api("POST", "/api/folders", { name: "Work", context: "work" })).body.id;
    const home = (await api("POST", "/api/folders", { name: "Home", context: "home" })).body.id;
    const workList = (await api("POST", "/api/lists", { name: "Office", folderId: work })).body.id;
    const homeList = (await api("POST", "/api/lists", { name: "House", folderId: home })).body.id;
    await api("POST", "/api/tasks", { listId: workList, title: "Email", dueDate: today });
    await api("POST", "/api/tasks", { listId: homeList, title: "Mow", dueDate: today });
    await api("POST", "/api/tasks", { listId: homeList, title: "Rake", dueDate: today });
    const titles = async (q: string) => (await ranked(q)).map((t) => t.task.title).sort();
    expect(await titles("context=work")).toEqual(["Email"]);
    expect(await titles("context=home")).toEqual(["Mow", "Rake"]);
    expect(await titles("context=home&limit=1")).toHaveLength(1);
  });

  it("needs a token", async () => {
    const res = await app.request("/api/important", {}, env);
    expect(res.status).toBe(401);
  });
});
