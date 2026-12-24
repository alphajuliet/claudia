import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { tasks } from "../src/db/schema";
import { dashboardMode, ruleScore } from "../src/domain/importance";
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
  await outOfHours();
});

/** No work days, so it's always outside work hours; every day round the clock, so it never is. */
const outOfHours = (extra: Record<string, unknown> = {}) => api("PUT", "/api/settings/dashboard", { value: { workDays: [], ...extra } });
const inHours = () => api("PUT", "/api/settings/dashboard", { value: { workDays: [1, 2, 3, 4, 5, 6, 7], workStart: "00:00", workEnd: "24:00" } });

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
    expect(rule({ dueDate: addDays(today, 3) })).toBeGreaterThan(rule({ dueDate: addDays(today, 7) }));
    expect(rule({ dueDate: addDays(today, 7) })).toBeGreaterThan(rule({ dueDate: addDays(today, 14) }));
    expect(rule({ dueDate: addDays(today, 14) })).toBeGreaterThan(rule({ dueDate: addDays(today, 15) }));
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

describe("the dashboard's mode", () => {
  const defaults = {};
  // 2026-12-21 is a Monday; Sydney is UTC+11 in December.
  const at = (iso: string, setting: Record<string, unknown> = defaults) => dashboardMode(setting, new Date(iso), TZ);
  it("is work from 8:00 to 18:00, Monday to Friday, in the user's time zone", () => {
    expect(at("2026-12-20T20:59:00Z")).toBe("off"); // Monday 07:59
    expect(at("2026-12-20T21:00:00Z")).toBe("work"); // Monday 08:00
    expect(at("2026-12-21T06:59:00Z")).toBe("work"); // Monday 17:59
    expect(at("2026-12-21T07:00:00Z")).toBe("off"); // Monday 18:00
    expect(at("2026-12-26T01:00:00Z")).toBe("off"); // Saturday 12:00
  });
  it("is away up to and including the away-until date", () => {
    expect(at("2026-12-21T01:00:00Z", { awayUntil: "2026-12-21" })).toBe("away");
    expect(at("2026-12-22T01:00:00Z", { awayUntil: "2026-12-21" })).toBe("work");
  });
  it("takes the default for a malformed field", () => {
    expect(at("2026-12-21T01:00:00Z", { workDays: "weekdays", workStart: 9, awayUntil: "soon" })).toBe("work");
  });
});

describe("what can be done now", () => {
  let workList: string;
  beforeEach(async () => {
    secret = await makeToken(["read"]);
    const folder = (await api("POST", "/api/folders", { name: "Work", context: "work" })).body.id;
    workList = (await api("POST", "/api/lists", { name: "Office", folderId: folder })).body.id;
  });
  const work = (title: string, extra: Record<string, unknown> = {}) => add(title, { listId: workList, labels: ["next"], ...extra });
  const body = async (q = "") => (await (await get(`/api/important?${q}`)).json()) as
    { mode: string; hiddenWorkDue: number; tasks: { task: { title: string }; reasons: string[] }[] };
  const titles = async (q = "") => (await body(q)).tasks.map((t) => t.task.title);

  it("leaves out a task that doesn't start until later", async () => {
    await add("Later", { labels: ["next"], startDate: addDays(today, 2) });
    await add("Now", { labels: ["next"], startDate: today });
    expect(await titles()).toEqual(["Now"]);
  });

  it("in work hours lists three work tasks, then two others that can be done then", async () => {
    await inHours();
    for (const n of [1, 2, 3, 4]) await work(`Work ${n}`);
    await add("Ring the bank", { labels: ["call"], dueDate: today });
    await add("Pay rates", { labels: ["pay"], dueDate: today });
    await add("Buy milk", { labels: ["errand"], dueDate: today });
    await add("Mow", { dueDate: today });
    expect(await titles("limit=5")).toEqual(["Work 1", "Work 2", "Work 3", "Ring the bank", "Pay rates"]);
    expect((await body()).mode).toBe("work");
  });

  it("fills unused places from the other group", async () => {
    await inHours();
    await work("Work 1");
    for (const n of [1, 2, 3, 4, 5]) await add(`Call ${n}`, { labels: ["call"], dueDate: today });
    expect(await titles("limit=5")).toEqual(["Work 1", "Call 1", "Call 2", "Call 3", "Call 4"]);
  });

  it("outside work hours hides work tasks and counts the ones due", async () => {
    await work("Report", { dueDate: today });
    await work("Someday report");
    await add("Mow", { dueDate: today });
    const res = await body();
    expect([res.mode, res.hiddenWorkDue, res.tasks.map((t) => t.task.title)]).toEqual(["off", 1, ["Mow"]]);
    expect(await titles("context=work")).toEqual(["Report", "Mow", "Someday report"]);
  });

  it("keeps vacation tasks out of work hours, and puts them first when away", async () => {
    await add("Sort photos", { labels: ["vacation", "call", "next"] });
    await add("Ring Sam", { labels: ["call", "next"], priority: "high" });
    await inHours();
    expect(await titles()).toEqual(["Ring Sam"]);
    await outOfHours();
    expect(await titles()).toEqual(["Ring Sam", "Sort photos"]);
    await outOfHours({ awayUntil: today });
    await add("Sleep in", { labels: ["vacation", "next"] });
    await api("PATCH", `/api/tasks/${(await add("Paint", { labels: ["next"] })).id}`, { priority: "low" });
    expect((await body()).mode).toBe("away");
    expect((await titles()).indexOf("Sleep in")).toBeLessThan((await titles()).indexOf("Paint"));
  });

  it("says why each task is there", async () => {
    await add("Late", { dueDate: addDays(today, -2), priority: "high", labels: ["wip"] });
    await add("Soon", { dueDate: addDays(today, 1), labels: ["next"] });
    expect((await body()).tasks.map((t) => t.reasons)).toEqual([["overdue 2 days", "high priority", "in progress"], ["due tomorrow", "next"]]);
  });
});
