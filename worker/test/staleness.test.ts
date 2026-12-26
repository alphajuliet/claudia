import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { tasks } from "../src/db/schema";
import { addDays, startOfDayIn, todayIn } from "../src/lib/recurrence";
import { client, db, makeToken, reset } from "./helpers";

const TZ = "Australia/Sydney";
let api: ReturnType<typeof client>;
let listId: string;

beforeEach(async () => {
  await reset();
  api = client(await makeToken(["write"]));
  await api("PUT", "/api/settings/timeZone", { value: TZ });
  listId = (await api("POST", "/api/lists", { name: "Projects" })).body.id;
});

/** A task with these labels, last changed this many days ago (at midday). */
async function add(title: string, labels: string[], daysAgo: number) {
  const task = (await api("POST", "/api/tasks", { listId, title, labels })).body;
  const noon = new Date(startOfDayIn(addDays(todayIn(TZ), -daysAgo), TZ).getTime() + 12 * 3_600_000);
  await db.update(tasks).set({ updatedAt: noon.toISOString() }).where(eq(tasks.id, task.id));
  return task;
}

type Body = { statuses: { status: string; ages: { age: string; count: number; query: string }[] }[] };

describe("GET /api/staleness", () => {
  it("counts each status by the days since its tasks last changed", async () => {
    await add("Today", ["next"], 0);
    await add("Six days", ["next"], 6);
    await add("A week", ["next"], 7);
    await add("Twenty-seven days", ["next"], 27);
    await add("Four weeks", ["next"], 28);
    await add("Old reply", ["waitingOn"], 90);
    await add("Unlabelled", [], 90);
    const done = await add("Done", ["wip"], 40);
    await api("POST", `/api/tasks/${done.id}/complete`);
    const res = await api("GET", "/api/staleness");
    expect(res.status).toBe(200);
    const body = res.body as Body;
    expect(body.statuses.map((s) => [s.status, ...s.ages.map((a) => a.count)])).toEqual([
      ["next", 2, 2, 1],
      ["wip", 0, 0, 0],
      ["waitingOn", 0, 0, 1],
    ]);
  });

  it("gives each count the search that lists its tasks", async () => {
    await add("Today", ["next"], 0);
    await add("A week", ["next"], 7);
    await add("Four weeks", ["next"], 28);
    const body = (await api("GET", "/api/staleness")).body as Body;
    for (const a of body.statuses[0]!.ages) {
      const found = (await api("GET", `/api/search?q=${encodeURIComponent(a.query)}`)).body as { tasks: unknown[] };
      expect(found.tasks).toHaveLength(a.count);
    }
  });
});
