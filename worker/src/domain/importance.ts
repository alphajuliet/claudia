/**
 * Which tasks matter now. The candidates are the open tasks that are due or started (Today), next or in progress,
 * narrowed to a context, ranked by a fixed rule.
 */
import type { ContextFilter, Task } from "@claudia/shared";
import type { Db } from "../lib/db";
import { daysBetween, todayIn, userTimeZone } from "../lib/recurrence";
import { viewTasks } from "./views";

/** The task's due day, whether it has a date or a time. */
const dueDay = (task: Task, timeZone: string) => task.dueDate ?? (task.dueAt ? todayIn(timeZone, new Date(task.dueAt)) : null);

/** The fixed rule: priority, how soon it's due, in progress or next, and whether it's waiting. 0 to 1. */
export function ruleScore(task: Task, today: string, timeZone: string): number {
  let score = task.priority === "high" ? 0.5 : task.priority === "normal" ? 0.2 : 0;
  const due = dueDay(task, timeZone);
  if (due) {
    const days = daysBetween(today, due);
    score += days < 0 ? 0.4 : days === 0 ? 0.35 : days <= 3 ? 0.15 : 0;
  }
  const names = task.labels.map((l) => l.toLowerCase());
  if (names.includes("wip")) score += 0.1;
  if (names.includes("next")) score += 0.05;
  if (names.includes("waitingon") || names.includes("blocked")) score -= 0.15;
  // Rounded, so equal scores made of different parts tie.
  return Math.round(Math.min(1, Math.max(0, score)) * 100) / 100;
}

export interface Important { task: Task; importance: number }

/** The tasks that matter most in a context, best first; a tie goes to the earliest due date, then the oldest task. */
export async function importantTasks(db: Db, q: { context: ContextFilter; limit: number }): Promise<{ tasks: Important[] }> {
  const timeZone = await userTimeZone(db);
  const today = todayIn(timeZone);
  const page = { context: q.context, status: "open" as const, limit: 100, offset: 0 };
  const found = (await Promise.all((["today", "next", "wip"] as const).map((v) => viewTasks(db, v, page)))).flat();
  const unique = [...new Map(found.map((t) => [t.id, t])).values()];
  // Undated tasks sort after any date.
  const due = (t: Task) => dueDay(t, timeZone) ?? "9999-99-99";
  const tasks = unique
    .map((task) => ({ task, importance: ruleScore(task, today, timeZone) }))
    .sort((a, b) =>
      b.importance - a.importance
      || due(a.task).localeCompare(due(b.task))
      || a.task.createdAt.localeCompare(b.task.createdAt)
      || a.task.id.localeCompare(b.task.id))
    .slice(0, q.limit);
  return { tasks };
}
