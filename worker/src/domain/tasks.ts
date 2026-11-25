/**
 * Tasks: the rules for creating, reading, changing, moving, completing and deleting them. Plain functions over the
 * database, so the HTTP routes (and anything else, such as a future bulk operation) share one set of rules. Each
 * change writes its rows and its events in one batch. Errors are ApiErrors, which the routes turn into responses.
 */
import type { z } from "@hono/zod-openapi";
import type { BatchItem } from "drizzle-orm/batch";
import { generateNKeysBetween } from "fractional-indexing";
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, not, or, sql, type SQL } from "drizzle-orm";
import { MAX_SUBTASK_LINES, parseLines, type TaskCreateSchema, type TaskMoveSchema, type TaskQuerySchema, type TaskUpdateSchema } from "@claudia/shared";
import { labels, lists, taskLabels, tasks } from "../db/schema";
import { retryOnConflict, runBatch, type Db } from "../lib/db";
import { ApiError, notFound } from "../lib/errors";
import { eventQuery } from "../lib/events";
import { newId, now } from "../lib/ids";
import { chunk, oneStatus, resolveLabelIds } from "../lib/labels";
import { positionFor } from "../lib/position";
import { addDays, daysBetween, isValidRule, nextDueDate, startOfDayIn, todayIn, userTimeZone } from "../lib/recurrence";
import type { Actor } from "../lib/router";
import { DEFERRED, NEXT, deferralLabels, ensureDeferralLabels } from "./deferral";

export type TaskCreate = z.infer<typeof TaskCreateSchema>;
export type TaskUpdate = z.infer<typeof TaskUpdateSchema>;
export type TaskMove = z.infer<typeof TaskMoveSchema>;
export type TaskQuery = z.infer<typeof TaskQuerySchema>;

type Row = typeof tasks.$inferSelect;

const live = isNull(tasks.deletedAt);
const inScope = (listId: string, parentId: string | null) =>
  and(eq(tasks.listId, listId), parentId === null ? isNull(tasks.parentId) : eq(tasks.parentId, parentId));

const toTask = (r: Row, labelNames: string[]) => ({
  id: r.id,
  listId: r.listId,
  parentId: r.parentId,
  kind: r.kind,
  position: r.position,
  title: r.title,
  notes: r.notes,
  dueDate: r.dueDate,
  dueAt: r.dueAt,
  startDate: r.startDate,
  snoozedUntil: r.snoozedUntil,
  recurRule: r.recurRule,
  recurFrom: r.recurFrom,
  priority: r.priority,
  completedAt: r.completedAt,
  labels: labelNames,
  metadata: r.metadata ?? null,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

async function labelNamesFor(db: Db, ids: string[]): Promise<Map<string, string[]>> {
  const byTask = new Map<string, string[]>();
  for (const part of chunk(ids)) {
    const rows = await db
      .select({ taskId: taskLabels.taskId, name: labels.name })
      .from(taskLabels)
      .innerJoin(labels, eq(labels.id, taskLabels.labelId))
      .where(inArray(taskLabels.taskId, part))
      .orderBy(asc(labels.name));
    for (const r of rows) byTask.set(r.taskId, [...(byTask.get(r.taskId) ?? []), r.name]);
  }
  return byTask;
}

async function present(db: Db, rows: Row[]) {
  const names = await labelNamesFor(db, rows.map((r) => r.id));
  return rows.map((r) => toTask(r, names.get(r.id) ?? []));
}

async function getRow(db: Db, id: string): Promise<Row> {
  const [row] = await db.select().from(tasks).where(and(eq(tasks.id, id), live));
  if (!row) throw notFound("Task");
  return row;
}

const respond = async (db: Db, row: Row) => (await present(db, [row]))[0]!;

async function assertList(db: Db, id: string) {
  const [row] = await db.select({ id: lists.id }).from(lists).where(and(eq(lists.id, id), isNull(lists.deletedAt)));
  if (!row) throw notFound("List");
}

/** A task and everything nested under it. */
async function subtreeIds(db: Db, id: string): Promise<string[]> {
  const rows = await db.all<{ id: string }>(sql`
    WITH RECURSIVE s(id) AS (
      SELECT ${id}
      UNION ALL
      SELECT t.id FROM tasks t JOIN s ON t.parent_id = s.id WHERE t.deleted_at IS NULL
    ) SELECT id FROM s`);
  return rows.map((r) => r.id);
}

/** Validate where a task will sit: a parent must be a plain task in the same list. */
async function checkParent(db: Db, task: { id?: string; kind: Row["kind"] }, listId: string, parentId: string | null) {
  if (!parentId) return;
  if (task.kind === "heading") throw new ApiError(422, "invalid_parent", "A heading can't be nested under a task");
  const parent = await getRow(db, parentId);
  if (parent.kind === "heading") throw new ApiError(422, "invalid_parent", "Tasks can't be nested under a heading");
  if (parent.listId !== listId) throw new ApiError(422, "invalid_parent", "The parent must be in the same list");
  if (task.id && (await subtreeIds(db, task.id)).includes(parentId)) {
    throw new ApiError(422, "invalid_parent", "A task can't be moved inside itself");
  }
}

/** `checkRule` is false for patches that leave the rule alone, so an old stored rule never blocks unrelated edits. */
function checkRecurrence(r: { recurRule: string | null; recurFrom: string | null }, checkRule = true) {
  if ((r.recurRule === null) !== (r.recurFrom === null)) {
    throw new ApiError(422, "invalid_recurrence", "recurRule and recurFrom must be set together");
  }
  if (checkRule && r.recurRule !== null && !isValidRule(r.recurRule)) {
    throw new ApiError(422, "invalid_recurrence", "recurRule must be a daily or longer RRULE such as FREQ=WEEKLY;BYDAY=MO");
  }
}

const setLabels = (db: Db, taskId: string, ids: string[]): BatchItem<"sqlite">[] => [
  db.delete(taskLabels).where(eq(taskLabels.taskId, taskId)),
  ...(ids.length ? [db.insert(taskLabels).values(ids.map((labelId) => ({ taskId, labelId })))] : []),
];

const snapshot = (r: Row, names: string[]) => toTask(r, names);

/**
 * Move a heading and its section (the top-level tasks after it down to the next
 * heading, open or not) in one batch. The section lands straight after the heading,
 * in the same order, taking its subtasks along to another list.
 */
async function moveWithSection(db: Db, actor: Actor, before: Row, input: TaskMove) {
  if (before.kind !== "heading") throw new ApiError(422, "invalid_section", "Only a heading can be moved with its section");
  if (input.parentId) throw new ApiError(422, "invalid_parent", "A heading can't be nested under a task");
  const listId = input.listId ?? before.listId;
  if (listId !== before.listId) await assertList(db, listId);

  const topLevel = and(live, inScope(before.listId, null));
  const [next] = await db
    .select({ position: tasks.position })
    .from(tasks)
    .where(and(topLevel, eq(tasks.kind, "heading"), gt(tasks.position, before.position)))
    .orderBy(asc(tasks.position))
    .limit(1);
  // The heading and its section, as a range of positions in the old list.
  const range = and(gte(tasks.position, before.position), next ? lt(tasks.position, next.position) : undefined);
  const section = await db
    .select()
    .from(tasks)
    .where(and(topLevel, range, ne(tasks.id, before.id)))
    .orderBy(asc(tasks.position));
  const sectionIds = new Set(section.map((r) => r.id));
  if ((input.afterId && sectionIds.has(input.afterId)) || (input.beforeId && sectionIds.has(input.beforeId))) {
    throw new ApiError(422, "invalid_placement", "A heading can't be placed inside its own section");
  }

  // Neighbours in the target list, leaving out what is moving.
  const scope = and(live, inScope(listId, null), listId === before.listId ? not(range!) : undefined);
  const position = await positionFor(db, tasks, scope, input);
  const [after] = await db
    .select({ position: tasks.position })
    .from(tasks)
    .where(and(scope, gt(tasks.position, position)))
    .orderBy(asc(tasks.position))
    .limit(1);
  const positions = generateNKeysBetween(position, after?.position ?? null, section.length);

  const at = now();
  const names = await labelNamesFor(db, [before.id, ...sectionIds]);
  const statements: BatchItem<"sqlite">[] = [];
  const moved: Row = { ...before, listId, parentId: null, position, updatedAt: at };
  for (const [old, row] of [[before, moved] as const, ...section.map((r, i) => [r, { ...r, listId, position: positions[i]!, updatedAt: at }] as const)]) {
    const labelNames = names.get(old.id) ?? [];
    statements.push(
      db.update(tasks).set({ listId, parentId: null, position: row.position, updatedAt: at }).where(eq(tasks.id, old.id)),
      eventQuery(db, { entityType: "task", entityId: old.id, type: "moved", before: snapshot(old, labelNames), after: snapshot(row, labelNames), actor }),
    );
  }
  if (listId !== before.listId) {
    for (const r of section) {
      for (const childId of (await subtreeIds(db, r.id)).filter((x) => x !== r.id)) {
        statements.push(
          db.update(tasks).set({ listId, updatedAt: at }).where(eq(tasks.id, childId)),
          eventQuery(db, { entityType: "task", entityId: childId, type: "moved", before: { listId: before.listId }, after: { listId }, actor }),
        );
      }
    }
  }
  await runBatch(db, statements);
  return toTask(moved, names.get(before.id) ?? []);
}

/**
 * Tasks matching a query, in list order. Shared by `GET /api/tasks` and saved filters.
 * Due ranges match a due date, or a due time by its day in the user's time zone.
 */
export async function findTasks(db: Db, q: TaskQuery) {
  const timeZone = q.dueBefore || q.dueAfter || q.activeBy ? await userTimeZone(db) : null;
  const where = and(
    q.listId ? eq(tasks.listId, q.listId) : undefined,
    q.parentId ? eq(tasks.parentId, q.parentId) : undefined,
    q.priority ? eq(tasks.priority, q.priority) : undefined,
    q.status === "open" ? isNull(tasks.completedAt) : q.status === "completed" ? isNotNull(tasks.completedAt) : undefined,
    q.dueBefore ? dueBy(q.dueBefore, timeZone!) : undefined,
    q.activeBy ? activeBy(q.activeBy, timeZone!) : undefined,
    q.dueAfter ? or(gte(tasks.dueDate, q.dueAfter), gte(tasks.dueAt, dayStartIn(q.dueAfter, timeZone!))) : undefined,
    q.q ? sql`(instr(lower(${tasks.title}), lower(${q.q})) > 0 OR instr(lower(coalesce(${tasks.notes}, '')), lower(${q.q})) > 0)` : undefined,
    q.label ? hasLabel(q.label) : undefined,
  );
  return fetchTasks(db, where, q);
}

// ---- Conditions shared by queries, views and counts, so each rule is written once.

const dayStartIn = (date: string, timeZone: string) => startOfDayIn(date, timeZone).toISOString();
/** Due on or before `date`: a due date, or a due time before the next day starts in `timeZone`. */
export const dueBy = (date: string, timeZone: string) => or(lte(tasks.dueDate, date), lt(tasks.dueAt, dayStartIn(addDays(date, 1), timeZone)));
/** Due or started on or before `date`: what Today shows for today. */
export const activeBy = (date: string, timeZone: string) => or(dueBy(date, timeZone), lte(tasks.startDate, date));
/** Carries the label, in any case. */
export const hasLabel = (name: string) =>
  sql`EXISTS (SELECT 1 FROM ${taskLabels} tl JOIN ${labels} l ON l.id = tl.label_id WHERE tl.task_id = ${tasks.id} AND lower(l.name) = lower(${name}))`;
/** Not snoozed past `at` (an ISO timestamp). */
export const notSnoozed = (at: string) => or(isNull(tasks.snoozedUntil), lte(tasks.snoozedUntil, at));
/** What views and counts call open: an open, unsnoozed task (not a heading), subtasks included. */
export const openTask = (at: string) => and(live, isNull(tasks.completedAt), eq(tasks.kind, "task"), notSnoozed(at));

/** Live tasks matching `where`, in list order (or `order`), with their labels. */
export async function fetchTasks(db: Db, where: SQL | undefined, page: { limit: number; offset: number }, order: SQL[] = [asc(tasks.listId), asc(tasks.position)]) {
  const rows = await db.select().from(tasks).where(and(live, where)).orderBy(...order).limit(page.limit).offset(page.offset);
  return present(db, rows);
}

/**
 * Creates a task or heading (checking its list and parent) with its labels, and logs it. Used by POST /api/tasks and
 * /api/capture. Tried again if another request took its position or made one of its new labels first.
 */
export function createTask(db: Db, actor: Actor, input: TaskCreate) {
  return retryOnConflict(() => insertTask(db, actor, input));
}

async function insertTask(db: Db, actor: Actor, input: TaskCreate) {
  const kind = input.kind ?? "task";
  const parentId = input.parentId ?? null;
  await assertList(db, input.listId);
  await checkParent(db, { kind }, input.listId, parentId);

  const at = now();
  const row: Row = {
    id: newId(),
    listId: input.listId,
    parentId,
    kind,
    position: await positionFor(db, tasks, and(live, inScope(input.listId, parentId)), input),
    title: input.title,
    notes: input.notes ?? null,
    dueDate: input.dueDate ?? null,
    dueAt: input.dueAt ?? null,
    startDate: input.startDate ?? null,
    snoozedUntil: input.snoozedUntil ?? null,
    recurRule: input.recurRule ?? null,
    recurFrom: input.recurFrom ?? null,
    priority: input.priority ?? "normal",
    completedAt: null,
    metadata: input.metadata ?? null,
    createdAt: at,
    updatedAt: at,
    deletedAt: null,
  };
  checkRecurrence(row);

  let given = await oneStatus(db, input.labels ?? []);
  if (kind === "task" && row.startDate) given = await withDeferral(db, actor, given, row.startDate);
  const { ids, names, pending } = await resolveLabelIds(db, given, actor);
  await runBatch(db, [
    ...pending,
    db.insert(tasks).values(row),
    ...(ids.length ? [db.insert(taskLabels).values(ids.map((labelId) => ({ taskId: row.id, labelId })))] : []),
    eventQuery(db, { entityType: "task", entityId: row.id, type: "created", after: snapshot(row, names), actor }),
  ]);
  return toTask(row, names);
}


/** One live task, as the API shows it. */
export async function getTask(db: Db, id: string) {
  return respond(db, await getRow(db, id));
}

/**
 * Changes the fields given (undefined leaves one alone, null clears it) and, when `labels` is given, replaces the
 * labels. Tried again if another request made one of its new labels first.
 */
export function updateTask(db: Db, actor: Actor, id: string, input: TaskUpdate) {
  return retryOnConflict(async () => {
    const { labels: newLabels, ...fields } = input;
    const before = await getRow(db, id);
    const beforeNames = (await labelNamesFor(db, [id])).get(id) ?? [];

    const defined = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const after: Row = { ...before, ...defined, updatedAt: now() };
    checkRecurrence(after, defined.recurRule !== undefined);

    const statements: BatchItem<"sqlite">[] = [];
    let afterNames = beforeNames;
    let given = newLabels ? await oneStatus(db, newLabels, beforeNames) : undefined;
    // A new start date can defer the task, or end its deferral.
    if (after.kind === "task" && !after.completedAt && after.startDate !== before.startDate) {
      const deferred = await withDeferral(db, actor, given ?? beforeNames, after.startDate);
      if (given || !sameNames(deferred, beforeNames)) given = deferred;
    }
    if (given) {
      const { ids, names, pending } = await resolveLabelIds(db, given, actor);
      statements.push(...pending, ...setLabels(db, id, ids));
      afterNames = names;
    }
    await runBatch(db, [
      ...statements,
      db.update(tasks).set({ ...defined, updatedAt: after.updatedAt }).where(eq(tasks.id, id)),
      eventQuery(db, { entityType: "task", entityId: id, type: "updated", before: snapshot(before, beforeNames), after: snapshot(after, afterNames), actor }),
    ]);
    return toTask(after, afterNames);
  });
}

/**
 * Moves a task to another list or parent and/or reorders it; its subtasks go along. With `withSection`, a heading
 * moves with its section. Tried again if another request took the position first.
 */
export function moveTask(db: Db, actor: Actor, id: string, input: TaskMove) {
  return retryOnConflict(async () => {
    const before = await getRow(db, id);
    if (input.withSection) return moveWithSection(db, actor, before, input);

    const listId = input.listId ?? before.listId;
    // Changing list without naming a parent puts the task at the top level of the new list.
    const parentId = input.parentId !== undefined ? input.parentId : listId === before.listId ? before.parentId : null;
    if (listId !== before.listId) await assertList(db, listId);
    await checkParent(db, before, listId, parentId);

    const after: Row = {
      ...before,
      listId,
      parentId,
      position: await positionFor(db, tasks, and(live, inScope(listId, parentId)), input),
      updatedAt: now(),
    };
    const names = (await labelNamesFor(db, [id])).get(id) ?? [];
    const statements: BatchItem<"sqlite">[] = [
      db.update(tasks).set({ listId, parentId, position: after.position, updatedAt: after.updatedAt }).where(eq(tasks.id, id)),
      eventQuery(db, { entityType: "task", entityId: id, type: "moved", before: snapshot(before, names), after: snapshot(after, names), actor }),
    ];
    if (listId !== before.listId) {
      for (const childId of (await subtreeIds(db, id)).filter((x) => x !== id)) {
        statements.push(
          db.update(tasks).set({ listId, updatedAt: after.updatedAt }).where(eq(tasks.id, childId)),
          eventQuery(db, { entityType: "task", entityId: childId, type: "moved", before: { listId: before.listId }, after: { listId }, actor }),
        );
      }
    }
    await runBatch(db, statements);
    return toTask(after, names);
  });
}

/** Soft-deletes a task and everything nested under it. */
export async function deleteTask(db: Db, actor: Actor, id: string): Promise<void> {
  const root = await getRow(db, id);
  const at = now();
  const statements: BatchItem<"sqlite">[] = [];
  for (const taskId of await subtreeIds(db, id)) {
    statements.push(
      db.update(tasks).set({ deletedAt: at, updatedAt: at }).where(eq(tasks.id, taskId)),
      eventQuery(db, {
        entityType: "task",
        entityId: taskId,
        type: "deleted",
        before: taskId === id ? snapshot(root, (await labelNamesFor(db, [id])).get(id) ?? []) : { via: id },
        actor,
      }),
    );
  }
  await runBatch(db, statements);
}

/**
 * Completes or reopens a task. Completing also closes its open subtasks at every level, with the same time;
 * reopening reopens the subtasks completed with it. `subtasks` counts them.
 */
export async function setCompleted(db: Db, actor: Actor, id: string, done: boolean) {
  const before = await getRow(db, id);
  if (Boolean(before.completedAt) === done) return { ...(await respond(db, before)), subtasks: 0 };
  const at = now();
  const names = (await labelNamesFor(db, [id])).get(id) ?? [];

  // A repeating task moves to its next due date and stays open (tasks with a due time aren't advanced yet).
  if (done && before.kind === "task" && before.recurRule && before.recurFrom && !before.dueAt && isValidRule(before.recurRule)) {
    const next = nextDueDate(before.recurRule, before.recurFrom, before.dueDate, todayIn(await userTimeZone(db)));
    if (next) {
      const startDate = before.startDate && before.dueDate ? addDays(before.startDate, daysBetween(before.dueDate, next)) : before.startDate;
      const advanced: Row = { ...before, dueDate: next, startDate, snoozedUntil: null, updatedAt: at };
      const dates = (r: Row) => ({ dueDate: r.dueDate, startDate: r.startDate, snoozedUntil: r.snoozedUntil });
      // Its start moving on can defer it (a task with a status, such as recurring, keeps it).
      const deferred = startDate !== before.startDate ? await withDeferral(db, actor, names, startDate) : names;
      const relabel = sameNames(deferred, names) ? null : await resolveLabelIds(db, deferred, actor);
      await runBatch(db, [
        ...(relabel ? [...relabel.pending, ...setLabels(db, id, relabel.ids)] : []),
        db.update(tasks).set({ ...dates(advanced), updatedAt: at }).where(eq(tasks.id, id)),
        eventQuery(db, {
          entityType: "task", entityId: id, type: "completed",
          before: relabel ? { ...dates(before), labels: names } : dates(before),
          after: relabel ? { ...dates(advanced), labels: relabel.names } : dates(advanced),
          actor,
        }),
      ]);
      return { ...toTask(advanced, relabel?.names ?? names), subtasks: 0 };
    }
  }

  // Subtasks that go with it: open ones when completing, those completed at the same moment when reopening.
  const descendants = (await subtreeIds(db, id)).filter((x) => x !== id);
  const subtasks: { id: string; completedAt: string | null }[] = [];
  for (const part of chunk(descendants)) {
    subtasks.push(
      ...(await db
        .select({ id: tasks.id, completedAt: tasks.completedAt })
        .from(tasks)
        .where(and(inArray(tasks.id, part), live, done ? isNull(tasks.completedAt) : eq(tasks.completedAt, before.completedAt!)))),
    );
  }

  const after: Row = { ...before, completedAt: done ? at : null, updatedAt: at };
  const statements: BatchItem<"sqlite">[] = [];
  for (const t of [{ id, completedAt: before.completedAt }, ...subtasks]) {
    statements.push(
      db.update(tasks).set({ completedAt: after.completedAt, updatedAt: at }).where(eq(tasks.id, t.id)),
      eventQuery(db, {
        entityType: "task",
        entityId: t.id,
        type: done ? "completed" : "uncompleted",
        before: { completedAt: t.completedAt },
        after: { completedAt: after.completedAt },
        actor,
      }),
    );
  }
  await runBatch(db, statements);
  return { ...toTask(after, names), subtasks: subtasks.length };
}

const sameNames = (a: string[], b: string[]) =>
  a.length === b.length && a.every((n) => b.some((m) => m.toLowerCase() === n.toLowerCase()));

/**
 * The labels after a task's start date became `start` (see deferral.ts). Makes the deferred and next labels first if
 * they're needed and missing.
 */
async function withDeferral(db: Db, actor: Actor, names: string[], start: string | null): Promise<string[]> {
  const today = todayIn(await userTimeZone(db));
  const deferring = start !== null && start > today;
  const ending = names.some((n) => n.toLowerCase() === DEFERRED);
  if (!deferring && !ending) return names;
  return deferralLabels(names, await ensureDeferralLabels(db, actor), start, today);
}

/**
 * Deferred tasks whose start date has come (in the user's time zone) become next: run by the hourly cron, logged as
 * `system`. Returns how many changed.
 */
export async function promoteDeferred(db: Db, at = new Date()): Promise<number> {
  const today = todayIn(await userTimeZone(db), at);
  const due = await db
    .select({ id: tasks.id })
    .from(tasks)
    .innerJoin(taskLabels, eq(taskLabels.taskId, tasks.id))
    .innerJoin(labels, eq(labels.id, taskLabels.labelId))
    .where(and(live, isNull(tasks.completedAt), eq(tasks.kind, "task"), isNotNull(tasks.startDate), lte(tasks.startDate, today), sql`lower(${labels.name}) = ${DEFERRED}`));
  if (due.length) await ensureDeferralLabels(db, "system");
  for (const { id } of due) {
    const names = (await labelNamesFor(db, [id])).get(id) ?? [];
    await updateTask(db, "system", id, { labels: [...names.filter((n) => n.toLowerCase() !== DEFERRED), NEXT] });
  }
  return due.length;
}

/** Live tasks under `id` that are still open, at every level, in tree order: under a completed one, none are. */
async function openSubtree(db: Db, id: string): Promise<Row[]> {
  const found: Row[] = [];
  let parents = [id];
  while (parents.length) {
    const children: Row[] = [];
    for (const part of chunk(parents)) {
      children.push(...(await db.select().from(tasks).where(and(live, isNull(tasks.completedAt), inArray(tasks.parentId, part)))));
    }
    found.push(...children);
    parents = children.map((c) => c.id);
  }
  return found;
}

/**
 * Copies a task just below itself, under the same parent, with its fields and labels and its open subtasks at every
 * level (in their order). The copy is open, even of a completed task, and leaves `metadata` behind, since that
 * describes where the original came from. Each copy is logged as created, naming what it was duplicated from.
 */
export function duplicateTask(db: Db, actor: Actor, id: string) {
  return retryOnConflict(async () => {
    const original = await getRow(db, id);
    const subtree = await openSubtree(db, id);
    const at = now();
    const copyOf = new Map<string, string>(); // original ID -> its copy's ID
    const copy = (r: Row, fields: Partial<Row>): Row => {
      const row: Row = { ...r, id: newId(), completedAt: null, metadata: null, createdAt: at, updatedAt: at, deletedAt: null, ...fields };
      copyOf.set(r.id, row.id);
      return row;
    };
    const root = copy(original, { position: await positionFor(db, tasks, and(live, inScope(original.listId, original.parentId)), { afterId: id }) });
    // Subtasks keep their positions: they sit among their copied siblings only.
    const rows = [root, ...subtree.map((r) => copy(r, { parentId: copyOf.get(r.parentId!)! }))];

    const names = await labelNamesFor(db, [id, ...subtree.map((r) => r.id)]);
    const labelIds = new Map<string, string[]>();
    for (const part of chunk([id, ...subtree.map((r) => r.id)])) {
      for (const l of await db.select().from(taskLabels).where(inArray(taskLabels.taskId, part))) {
        labelIds.set(l.taskId, [...(labelIds.get(l.taskId) ?? []), l.labelId]);
      }
    }
    const originalOf = new Map([...copyOf].map(([from, to]) => [to, from]));
    const statements: BatchItem<"sqlite">[] = [];
    for (const row of rows) {
      const from = originalOf.get(row.id)!;
      const ids = labelIds.get(from) ?? [];
      statements.push(
        db.insert(tasks).values(row),
        ...(ids.length ? [db.insert(taskLabels).values(ids.map((labelId) => ({ taskId: row.id, labelId })))] : []),
        eventQuery(db, { entityType: "task", entityId: row.id, type: "created", after: { ...snapshot(row, names.get(from) ?? []), duplicatedFrom: from }, actor }),
      );
    }
    await runBatch(db, statements);
    return { ...toTask(root, names.get(id) ?? []), subtasks: subtree.length };
  });
}

/**
 * Adds subtasks under a task from text, one per line (see `parseLines`), after the subtasks it has, in the order
 * given. Tried again if another request took a position or made one of the new labels first.
 */
export function addSubtasks(db: Db, actor: Actor, parentId: string, text: string) {
  const lines = parseLines(text);
  if (!lines.length) throw new ApiError(422, "no_subtasks", "Give at least one line with a title");
  if (lines.length > MAX_SUBTASK_LINES) throw new ApiError(422, "too_many_subtasks", `At most ${MAX_SUBTASK_LINES} lines at a time`);
  return retryOnConflict(async () => {
    const parent = await getRow(db, parentId);
    await checkParent(db, { kind: "task" }, parent.listId, parentId);

    const scope = and(live, inScope(parent.listId, parentId));
    const [last] = await db.select({ position: tasks.position }).from(tasks).where(scope).orderBy(desc(tasks.position)).limit(1);
    const positions = generateNKeysBetween(last?.position ?? null, null, lines.length);
    // Labels are made once for every line that names them.
    const given = await Promise.all(lines.map((l) => oneStatus(db, l.labels)));
    const { pending, byName } = await resolveLabelIds(db, given.flat(), actor);

    const at = now();
    const statements: BatchItem<"sqlite">[] = [...pending];
    const made = lines.map((line, i) => {
      const row: Row = {
        id: newId(), listId: parent.listId, parentId, kind: "task", position: positions[i]!, title: line.title, notes: null,
        dueDate: null, dueAt: null, startDate: null, snoozedUntil: null, recurRule: null, recurFrom: null, priority: "normal",
        completedAt: null, metadata: null, createdAt: at, updatedAt: at, deletedAt: null,
      };
      const own = [...new Set(given[i]!.map((g) => g.toLowerCase()))].map((g) => byName.get(g)!);
      const labelNames = own.map((l) => l.name).sort((a, b) => a.localeCompare(b));
      const labelIds = own.map((l) => l.id);
      statements.push(
        db.insert(tasks).values(row),
        ...(labelIds.length ? [db.insert(taskLabels).values(labelIds.map((labelId) => ({ taskId: row.id, labelId })))] : []),
        eventQuery(db, { entityType: "task", entityId: row.id, type: "created", after: snapshot(row, labelNames), actor }),
      );
      return toTask(row, labelNames);
    });
    await runBatch(db, statements);
    return { tasks: made };
  });
}

/**
 * Reopens a task's completed subtasks at every level, leaving the task itself as it is: for a checklist used again,
 * such as under a repeating task (whose completion leaves its subtasks alone). `subtasks` counts them.
 */
export async function reopenSubtasks(db: Db, actor: Actor, id: string) {
  const task = await getRow(db, id);
  const descendants = (await subtreeIds(db, id)).filter((x) => x !== id);
  const done: { id: string; completedAt: string | null }[] = [];
  for (const part of chunk(descendants)) {
    done.push(...(await db.select({ id: tasks.id, completedAt: tasks.completedAt }).from(tasks).where(and(inArray(tasks.id, part), live, isNotNull(tasks.completedAt)))));
  }
  if (done.length) {
    const at = now();
    const statements: BatchItem<"sqlite">[] = [];
    for (const t of done) {
      statements.push(
        db.update(tasks).set({ completedAt: null, updatedAt: at }).where(eq(tasks.id, t.id)),
        eventQuery(db, { entityType: "task", entityId: t.id, type: "uncompleted", before: { completedAt: t.completedAt }, after: { completedAt: null, via: id }, actor }),
      );
    }
    await runBatch(db, statements);
  }
  return { ...(await respond(db, task)), subtasks: done.length };
}
