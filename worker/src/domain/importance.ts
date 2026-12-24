/**
 * Which tasks can be done now, and which of them matter most. The candidates are the open, started tasks that are due
 * (Today), next or in progress. The mode (work hours, outside them, or time off) decides which to show, and a fixed
 * rule ranks them.
 */
import { eq, isNull } from "drizzle-orm";
import { DASHBOARD_SETTING, dashboardSettings, type ContextFilter, type DashboardMode, type Task } from "@claudia/shared";
import { folders, lists, settings } from "../db/schema";
import type { Db } from "../lib/db";
import { daysBetween, todayIn, userTimeZone } from "../lib/recurrence";
import { viewTasks } from "./views";

/** The task's due day, whether it has a date or a time. */
const dueDay = (task: Task, timeZone: string) => task.dueDate ?? (task.dueAt ? todayIn(timeZone, new Date(task.dueAt)) : null);
const labelled = (task: Task) => new Set(task.labels.map((l) => l.toLowerCase()));

/** Work within work hours, unless away. */
export function dashboardMode(setting: unknown, at: Date, timeZone: string): DashboardMode {
  const { workDays, workStart, workEnd, awayUntil } = dashboardSettings(setting);
  const today = todayIn(timeZone, at);
  if (awayUntil && today <= awayUntil) return "away";
  const time = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay() || 7;
  return workDays.includes(weekday) && time >= workStart && time < workEnd ? "work" : "off";
}

/** The fixed rule, 0 to 1, with why: how soon it's due, priority, in progress or next, and whether it's waiting. */
function rate(task: Task, today: string, timeZone: string): { score: number; reasons: string[] } {
  let score = task.priority === "high" ? 0.5 : task.priority === "normal" ? 0.2 : 0;
  const reasons: string[] = [];
  const due = dueDay(task, timeZone);
  if (due) {
    const days = daysBetween(today, due);
    score += days < 0 ? 0.4 : days === 0 ? 0.35 : days <= 3 ? 0.15 : days <= 7 ? 0.1 : days <= 14 ? 0.05 : 0;
    if (days < 0) reasons.push(days === -1 ? "overdue 1 day" : `overdue ${-days} days`);
    else if (days <= 14) reasons.push(days === 0 ? "due today" : days === 1 ? "due tomorrow" : `due in ${days} days`);
  }
  if (task.priority === "high") reasons.push("high priority");
  const names = labelled(task);
  if (names.has("wip")) { score += 0.1; reasons.push("in progress"); }
  if (names.has("next")) { score += 0.05; reasons.push("next"); }
  if (names.has("waitingon") || names.has("blocked")) { score -= 0.15; reasons.push(names.has("blocked") ? "blocked" : "waiting"); }
  // Rounded, so equal scores made of different parts tie.
  return { score: Math.round(Math.min(1, Math.max(0, score)) * 100) / 100, reasons };
}

export const ruleScore = (task: Task, today: string, timeZone: string) => rate(task, today, timeZone).score;

/** The lists in a folder with the work context. */
async function workListIds(db: Db): Promise<Set<string>> {
  const rows = await db.select({ id: lists.id, context: folders.context }).from(lists)
    .innerJoin(folders, eq(lists.folderId, folders.id)).where(isNull(lists.deletedAt));
  return new Set(rows.filter((r) => r.context === "work").map((r) => r.id));
}

export interface Important { task: Task; importance: number; reasons: string[] }

/**
 * The tasks to do now, best first; a tie goes to the earliest due date, then the oldest task. In work hours, work
 * tasks come first, with two places in five for other tasks that can be done then; otherwise work is left out. Asking
 * for one context is explicit, so the mode leaves it alone.
 */
export async function importantTasks(db: Db, q: { context: ContextFilter; limit: number }, at = new Date()) {
  const timeZone = await userTimeZone(db);
  const today = todayIn(timeZone, at);
  const [stored] = await db.select({ value: settings.value }).from(settings).where(eq(settings.key, DASHBOARD_SETTING));
  const mode = dashboardMode(stored?.value, at, timeZone);
  const anytime = dashboardSettings(stored?.value).anytimeLabels.map((l) => l.toLowerCase());
  const work = await workListIds(db);

  const page = { context: q.context, status: "open" as const, limit: 100, offset: 0 };
  const found = (await Promise.all((["today", "next", "wip"] as const).map((v) => viewTasks(db, v, page)))).flat();
  const started = [...new Map(found.map((t) => [t.id, t])).values()].filter((t) => !t.startDate || t.startDate <= today);

  // Undated tasks sort after any date.
  const due = (t: Task) => dueDay(t, timeZone) ?? "9999-99-99";
  const ranked = started
    .map((task) => {
      const { score, reasons } = rate(task, today, timeZone);
      const timeOff = mode === "away" && labelled(task).has("vacation");
      return {
        task,
        importance: timeOff ? Math.round(Math.min(1, score + 0.2) * 100) / 100 : score,
        reasons: timeOff ? [...reasons, "for time off"] : reasons,
      };
    })
    .sort((a, b) =>
      b.importance - a.importance
      || due(a.task).localeCompare(due(b.task))
      || a.task.createdAt.localeCompare(b.task.createdAt)
      || a.task.id.localeCompare(b.task.id));

  if (q.context !== "all") return { mode, hiddenWorkDue: 0, tasks: ranked.slice(0, q.limit) };
  if (mode !== "work") {
    const hiddenWorkDue = ranked.filter((r) => work.has(r.task.listId) && due(r.task) <= today).length;
    return { mode, hiddenWorkDue, tasks: ranked.filter((r) => !work.has(r.task.listId)).slice(0, q.limit) };
  }
  const possible = ranked.filter((r) => !labelled(r.task).has("vacation"));
  const atWork = possible.filter((r) => work.has(r.task.listId));
  const other = possible.filter((r) => !work.has(r.task.listId) && anytime.some((l) => labelled(r.task).has(l)));
  const kept = Math.min(Math.floor(q.limit * 0.4), other.length);
  const first = atWork.slice(0, q.limit - kept);
  return { mode, hiddenWorkDue: 0, tasks: [...first, ...other.slice(0, q.limit - first.length)] };
}
