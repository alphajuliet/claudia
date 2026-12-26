/**
 * How long since the tasks in each live status were last changed. Each count is a search query run through the search
 * engine, so a segment and the search it links to can't disagree.
 */
import { sql } from "drizzle-orm";
import { AGES, STALENESS_STATUSES, type Age, type ContextFilter, type Staleness } from "@claudia/shared";
import { tasks } from "../db/schema";
import type { Db } from "../lib/db";
import { parseSearch, searchCondition, searchScope } from "./search";

const UPDATED: Record<Age, string> = {
  fresh: "updated:>today-7d",
  ageing: "updated:<=today-7d updated:>today-28d",
  stale: "updated:<=today-28d",
};

export async function staleness(db: Db, context: ContextFilter): Promise<Staleness> {
  const scope = await searchScope(db);
  const count = async (query: string) => {
    const where = await searchCondition(db, parseSearch(query).ast, { context }, scope);
    const [row] = await db.select({ n: sql<number>`count(*)` }).from(tasks).where(where);
    return Number(row?.n ?? 0);
  };
  const statuses = await Promise.all(STALENESS_STATUSES.map(async (status) => ({
    status,
    ages: await Promise.all(AGES.map(async (age) => {
      const query = `#${status} ${UPDATED[age]}`;
      return { age, query, count: await count(query) };
    })),
  })));
  return { statuses };
}
