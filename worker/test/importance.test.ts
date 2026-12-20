import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { taskImportance } from "../src/db/schema";
import { JEV_URL, ruleScore } from "../src/domain/importance";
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
afterEach(() => vi.unstubAllGlobals());

const add = (title: string, extra: Record<string, unknown> = {}) => api("POST", "/api/tasks", { listId, title, ...extra }).then((r) => r.body);

/** Stands in for Jev: answers each task by its title from `scores` (a status code makes it fail). */
function stubJev(scores: Record<string, number | number>, status = 200) {
  const calls: { headers: Headers; body: { state: string; questions: unknown; model: string } }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    expect(url).toBe(JEV_URL);
    const body = JSON.parse(init.body as string);
    calls.push({ headers: new Headers(init.headers), body });
    if (status !== 200) return new Response(JSON.stringify({ error: { type: "x", message: "no" } }), { status });
    const title = JSON.parse(body.state).title as string;
    return Response.json({ model: "jev-1.14.0", answers: { important: { type: "noul", noul: scores[title] ?? 0.5 } }, usage: {} });
  });
  return calls;
}

const get = (path = "/api/important", key?: string) =>
  app.request(path, { headers: { Authorization: `Bearer ${tokenOf()}` } }, { ...env, JEVMODEL_API_KEY: key });
let secret = "";
const tokenOf = () => secret;

describe("the fixed rule", () => {
  const base = { priority: "normal", dueDate: null, dueAt: null, labels: [] } as never;
  const rule = (t: Record<string, unknown>) => ruleScore({ ...(base as object), ...t } as never, today, TZ);
  it("puts high priority and overdue above the rest, and waiting below", () => {
    expect(rule({ priority: "high" })).toBeGreaterThan(rule({}));
    expect(rule({ dueDate: addDays(today, -2) })).toBeGreaterThan(rule({ dueDate: today }));
    expect(rule({ dueDate: today })).toBeGreaterThan(rule({ dueDate: addDays(today, 3) }));
    expect(rule({ dueDate: addDays(today, 3) })).toBeGreaterThan(rule({ dueDate: addDays(today, 9) }));
    expect(rule({ labels: ["waitingOn"] })).toBeLessThan(rule({}));
    expect(rule({ priority: "high", dueDate: addDays(today, -1), labels: ["wip"] })).toBe(1);
  });
});

describe("GET /api/important", () => {
  beforeEach(async () => { secret = await makeToken(["read"]); });

  it("falls back to the fixed rule when there's no key, and says so", async () => {
    await add("Routine", { labels: ["next"] });
    await add("Overdue", { dueDate: addDays(today, -1) });
    await add("Urgent", { priority: "high", dueDate: today });
    const calls = stubJev({});
    const res = await get();
    const body = await res.json() as { jev: string; tasks: { task: { title: string }; source: string }[] };
    expect(body.jev).toBe("not_configured");
    expect(body.tasks.map((t) => t.task.title)).toEqual(["Urgent", "Overdue", "Routine"]);
    expect(new Set(body.tasks.map((t) => t.source))).toEqual(new Set(["rule"]));
    expect(calls).toHaveLength(0);
  });

  it("asks Jev a noul question about each task, with its details, and ranks by the answer", async () => {
    await add("Dull but dated", { dueDate: today, notes: "Quarterly returns" });
    await add("Quiet but vital", { labels: ["next"], priority: "high" });
    const calls = stubJev({ "Dull but dated": 0.2, "Quiet but vital": 0.9 });
    const res = await get("/api/important", "sk-test");
    const body = await res.json() as { jev: string; tasks: { task: { title: string }; importance: number; source: string }[] };
    expect(body.jev).toBe("ok");
    expect(body.tasks.map((t) => [t.task.title, t.importance, t.source])).toEqual([["Quiet but vital", 0.9, "jev"], ["Dull but dated", 0.2, "jev"]]);
    expect(calls).toHaveLength(2);
    const call = calls.find((c) => JSON.parse(c.body.state).title === "Dull but dated")!;
    expect(call.headers.get("Authorization")).toBe("Bearer sk-test");
    expect(Object.values(call.body.questions as object)[0]).toMatchObject({ type: "noul" });
    expect(JSON.parse(call.body.state)).toMatchObject({ today, notes: "Quarterly returns", list: "Projects", dueDate: today, priority: "normal" });
  });

  it("keeps a score for the day instead of asking again, and asks again when the task changes", async () => {
    const t = await add("Report", { dueDate: today });
    const calls = stubJev({ Report: 0.7 });
    await get("/api/important", "sk-test");
    await get("/api/important", "sk-test");
    expect(calls).toHaveLength(1);
    await api("PATCH", `/api/tasks/${t.id}`, { priority: "high" });
    await get("/api/important", "sk-test");
    expect(calls).toHaveLength(2);
    expect(await db.select().from(taskImportance)).toHaveLength(1);
  });

  it("uses the fixed rule for what Jev couldn't score, and keeps nothing from a failure", async () => {
    await add("Report", { dueDate: today });
    stubJev({}, 502);
    const body = await (await get("/api/important", "sk-test")).json() as { jev: string; tasks: { source: string }[] };
    expect(body.jev).toBe("unavailable");
    expect(body.tasks.map((t) => t.source)).toEqual(["rule"]);
    expect(await db.select().from(taskImportance)).toHaveLength(0);
  });

  it("stops asking after a refused key", async () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7]) await add(`Task ${n}`, { dueDate: today });
    const calls = stubJev({}, 401);
    const body = await (await get("/api/important", "sk-bad")).json() as { jev: string; tasks: unknown[] };
    expect(body.jev).toBe("unavailable");
    expect(body.tasks).toHaveLength(7);
    // The first batch is sent together; none after it.
    expect(calls.length).toBeLessThanOrEqual(5);
  });

  it("narrows to a context and honours the limit", async () => {
    const work = (await api("POST", "/api/folders", { name: "Work", context: "work" })).body.id;
    const home = (await api("POST", "/api/folders", { name: "Home", context: "home" })).body.id;
    const workList = (await api("POST", "/api/lists", { name: "Office", folderId: work })).body.id;
    const homeList = (await api("POST", "/api/lists", { name: "House", folderId: home })).body.id;
    await api("POST", "/api/tasks", { listId: workList, title: "Email", dueDate: today });
    await api("POST", "/api/tasks", { listId: homeList, title: "Mow", dueDate: today });
    await api("POST", "/api/tasks", { listId: homeList, title: "Rake", dueDate: today });
    const titles = async (q: string) => ((await (await get(`/api/important?${q}`)).json()) as { tasks: { task: { title: string } }[] }).tasks.map((t) => t.task.title).sort();
    expect(await titles("context=work")).toEqual(["Email"]);
    expect(await titles("context=home")).toEqual(["Mow", "Rake"]);
    expect(await titles("context=home&limit=1")).toHaveLength(1);
  });

  it("needs a token", async () => {
    const res = await app.request("/api/important", {}, env);
    expect(res.status).toBe(401);
  });
});
