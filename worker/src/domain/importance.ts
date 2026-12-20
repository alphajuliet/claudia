/**
 * Which tasks matter now. The candidates are the open tasks that are due or started (Today), next or in progress,
 * narrowed to a context. Each is sent, with its details, to the Jev decision model, which answers a yes/no question
 * ("noul": the probability of yes). A score is kept until the task changes or the day does, so a task is sent once
 * a day at most. Without the key, or when a call fails, a fixed rule scores the task instead.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { ContextFilter, Task } from "@claudia/shared";
import { lists, taskImportance } from "../db/schema";
import type { Db } from "../lib/db";
import { now } from "../lib/ids";
import { addDays, daysBetween, todayIn, userTimeZone } from "../lib/recurrence";
import { viewTasks } from "./views";

export const JEV_URL = "https://jevmodel.org/v1/systemone";
export const JEV_MODEL = "jev-latest";
/** Candidates considered, best by the fixed rule first. */
const CANDIDATES = 40;
/** Tasks sent to Jev in one request to the API: the rest keep the fixed rule's score until a later one. */
const MAX_SENT = 20;
const AT_ONCE = 5;

const QUESTION =
  "The task's owner has a personal task list. Should this task be on their dashboard today as something that deserves " +
  "their attention now? Weigh its priority, how close or overdue its due date is, whether work on it can start, whether " +
  "it is already in progress, and whether it is blocked or waiting on someone else (which lowers it). Say no for " +
  "routine or someday tasks with no urgency.";

export type Scorer = (task: Task, ctx: { today: string; listName: string; context: ContextFilter }) => Promise<number>;

/** A failed call to Jev. `stop` is for errors that every other call would meet too (key, credit, rate limit). */
export class JevError extends Error {
  constructor(readonly status: number, readonly stop: boolean) {
    super(`Jev answered ${status || "badly"}`);
  }
}

/** The fixed rule: priority, then how soon it's due, in progress, and whether it's waiting. 0 to 1. */
export function ruleScore(task: Task, today: string, timeZone: string): number {
  let score = task.priority === "high" ? 0.5 : task.priority === "normal" ? 0.2 : 0;
  const due = task.dueDate ?? (task.dueAt ? todayIn(timeZone, new Date(task.dueAt)) : null);
  if (due) {
    const days = daysBetween(today, due);
    score += days < 0 ? 0.4 : days === 0 ? 0.35 : days <= 3 ? 0.15 : 0;
  }
  const names = task.labels.map((l) => l.toLowerCase());
  if (names.includes("wip")) score += 0.1;
  if (names.includes("waitingon") || names.includes("blocked")) score -= 0.15;
  return Math.min(1, Math.max(0, score));
}

/** The scorer that asks Jev. `fetcher` is for tests. */
export function jevScorer(apiKey: string, fetcher: typeof fetch = fetch): Scorer {
  return async (task, { today, listName, context }) => {
    const state = JSON.stringify({
      today,
      title: task.title,
      notes: task.notes?.slice(0, 1000) ?? null,
      list: listName,
      context: context === "all" ? null : context,
      priority: task.priority,
      dueDate: task.dueDate,
      dueAt: task.dueAt,
      startDate: task.startDate,
      labels: task.labels,
      repeats: task.recurRule,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
    });
    const res = await fetcher(JEV_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        // A retry of the same task on the same day isn't charged twice.
        "Idempotency-Key": `${task.id}-${task.updatedAt}-${today}`.slice(0, 100),
      },
      body: JSON.stringify({ model: JEV_MODEL, state, questions: { important: { type: "noul", instructions: QUESTION } } }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => {
      throw new JevError(0, false);
    });
    if (!res.ok) throw new JevError(res.status, [401, 402, 429].includes(res.status));
    const body = (await res.json().catch(() => null)) as { answers?: { important?: { noul?: unknown } } } | null;
    const noul = body?.answers?.important?.noul;
    if (typeof noul !== "number" || !(noul >= 0 && noul <= 1)) throw new JevError(0, false);
    return noul;
  };
}

export interface Important { task: Task; importance: number; source: "jev" | "rule" }
export interface ImportanceResult { tasks: Important[]; jev: "ok" | "not_configured" | "unavailable" }

/** The tasks that matter most in a context, best first. */
export async function importantTasks(db: Db, q: { context: ContextFilter; limit: number }, scorer: Scorer | null): Promise<ImportanceResult> {
  const timeZone = await userTimeZone(db);
  const today = todayIn(timeZone);
  const page = { context: q.context, status: "open" as const, limit: 100, offset: 0 };
  const found = (await Promise.all((["today", "next", "wip"] as const).map((v) => viewTasks(db, v, page)))).flat();
  const unique = [...new Map(found.map((t) => [t.id, t])).values()];
  const ranked = unique
    .map((task) => ({ task, rule: ruleScore(task, today, timeZone) }))
    .sort((a, b) => b.rule - a.rule || a.task.title.localeCompare(b.task.title))
    .slice(0, CANDIDATES);
  if (!ranked.length) return { tasks: [], jev: scorer ? "ok" : "not_configured" };

  const basisOf = (t: Task) => `${t.updatedAt}|${today}|${JEV_MODEL}`;
  const kept = new Map<string, number>();
  const cached = scorer ? await db.select().from(taskImportance).where(inArray(taskImportance.taskId, ranked.map((r) => r.task.id))) : [];
  const byId = new Map(ranked.map((r) => [r.task.id, r.task]));
  for (const c of cached) {
    const t = byId.get(c.taskId);
    if (t && c.basis === basisOf(t)) kept.set(c.taskId, c.score);
  }

  let jev: ImportanceResult["jev"] = scorer ? "ok" : "not_configured";
  if (scorer) {
    const names = new Map((await db.select({ id: lists.id, name: lists.name }).from(lists)).map((l) => [l.id, l.name]));
    const todo = ranked.filter((r) => !kept.has(r.task.id)).slice(0, MAX_SENT);
    let stopped = false;
    const run = async (r: (typeof todo)[number]) => {
      if (stopped) return;
      try {
        const score = await scorer(r.task, { today, listName: names.get(r.task.listId) ?? "", context: q.context });
        kept.set(r.task.id, score);
        const row = { taskId: r.task.id, basis: basisOf(r.task), score, scoredAt: now() };
        await db.insert(taskImportance).values(row).onConflictDoUpdate({ target: taskImportance.taskId, set: row });
      } catch (e) {
        jev = "unavailable";
        if (e instanceof JevError && e.stop) stopped = true;
        else if (!(e instanceof JevError)) console.error(e);
      }
    };
    for (let i = 0; i < todo.length; i += AT_ONCE) await Promise.all(todo.slice(i, i + AT_ONCE).map(run));
  }

  const out: Important[] = ranked.map((r) => {
    const score = kept.get(r.task.id);
    return score === undefined ? { task: r.task, importance: r.rule, source: "rule" } : { task: r.task, importance: score, source: "jev" };
  });
  out.sort((a, b) => b.importance - a.importance || a.task.title.localeCompare(b.task.title));
  return { tasks: out.slice(0, q.limit), jev };
}
