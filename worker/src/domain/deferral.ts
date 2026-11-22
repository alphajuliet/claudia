/**
 * Deferred tasks: an open task whose start date is still to come, with no other status, carries the `deferred` status
 * label. When its start date arrives (or is cleared), `deferred` becomes `next`. Changing the start date applies this
 * at once (create, update, and a repeating task's start moving on completion); the hourly cron applies it as days pass
 * (`promoteDeferred` in tasks.ts). A task that already has another status keeps it whatever its start date.
 */
import { and, isNotNull, isNull, sql } from "drizzle-orm";
import { generateKeyBetween } from "fractional-indexing";
import { labels } from "../db/schema";
import { runBatch, type Db } from "../lib/db";
import { eventQuery } from "../lib/events";
import { newId, now } from "../lib/ids";
import type { Actor } from "../lib/router";

export const DEFERRED = "deferred";
export const NEXT = "next";

/**
 * A task's labels after its start date became `start`, given the live status label names (lower case). Adds
 * `deferred` to a task with no status and a start after `today`; swaps `deferred` for `next` once the start is today,
 * past or cleared. Does nothing when `deferred` isn't a status label (the owner turned it off).
 */
export function deferralLabels(names: string[], status: ReadonlySet<string>, start: string | null, today: string): string[] {
  if (!status.has(DEFERRED)) return names;
  const current = names.find((n) => status.has(n.toLowerCase()));
  if (start !== null && start > today) return current ? names : [...names, DEFERRED];
  if (current?.toLowerCase() === DEFERRED) return [...names.filter((n) => n !== current), NEXT];
  return names;
}

/** The live status label names, in lower case. */
export async function statusNames(db: Db): Promise<Set<string>> {
  const rows = await db.select({ name: labels.name }).from(labels).where(and(isNotNull(labels.statusPosition), isNull(labels.deletedAt)));
  return new Set(rows.map((r) => r.name.toLowerCase()));
}

/**
 * Makes `deferred` and `next` status labels if no label of that name exists (live or deleted), placed last among the
 * status labels, and gives the status names after. An existing label is left as the owner set it.
 */
export async function ensureDeferralLabels(db: Db, actor: Actor): Promise<Set<string>> {
  for (const name of [NEXT, DEFERRED]) {
    const [found] = await db.select({ id: labels.id }).from(labels).where(sql`lower(${labels.name}) = ${name}`).limit(1);
    if (found) continue;
    const [last] = await db
      .select({ statusPosition: labels.statusPosition })
      .from(labels)
      .where(and(isNotNull(labels.statusPosition), isNull(labels.deletedAt)))
      .orderBy(sql`${labels.statusPosition} desc`)
      .limit(1);
    const id = newId();
    const statusPosition = generateKeyBetween(last?.statusPosition ?? null, null);
    try {
      await runBatch(db, [
        db.insert(labels).values({ id, name, statusPosition, createdAt: now() }),
        eventQuery(db, { entityType: "label", entityId: id, type: "created", after: { name, status: true }, actor }),
      ]);
    } catch (e) {
      // Another request made it first: theirs stands.
      const [again] = await db.select({ id: labels.id }).from(labels).where(sql`lower(${labels.name}) = ${name}`).limit(1);
      if (!again) throw e;
    }
  }
  return statusNames(db);
}
