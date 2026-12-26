import type { Staleness } from "@claudia/shared";
/** Fixtures and a stateful fake API for the screen tests. Not a test file itself. */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { vi } from "vitest";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import { VIEWS, parseLines, type Filter, type Folder, type Label, type LabelColour, type List, type Task, type ViewId } from "@claudia/shared";
import { todayIn } from "../lib/dates";
import { folderPosition, type FolderMove } from "../lib/folderMove";
import { listPosition, type ListMove } from "../lib/listMove";
import { SessionProvider } from "../session/SessionProvider";
import { tokenStore } from "../session/store";
import { AppShell } from "./AppShell";

export const me = { name: "laptop", scopes: ["write"], expiresAt: null };
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
export const at = "2026-10-31T00:00:00.000Z";
export const today = todayIn("Australia/Sydney");
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export const work: Folder = { id: "01JC0000000000000000000001", name: "Acme", parentId: null, context: "work", position: "a0", createdAt: at, updatedAt: at };
export const personal: Folder = { id: "01JC0000000000000000000002", name: "Life", parentId: null, context: "personal", position: "a1", createdAt: at, updatedAt: at };
const list = (id: string, name: string, folderId: string | null, position = "a0"): List =>
  ({ id, name, folderId, position, archivedAt: null, inbox: name === "Inbox", createdAt: at, updatedAt: at });
// The Inbox sorts after Errands by position, but views still put it first.
export const inbox = list("01JA0000000000000000000001", "Inbox", null, "a5");
export const errands = list("01JA0000000000000000000004", "Errands", null, "a0");
export const projects = list("01JA0000000000000000000002", "Projects", work.id);
export const garden = list("01JA0000000000000000000003", "Garden", personal.id);

let seq = 0;
let made = 0;
/**
 * A task with a fresh ULID (`01JB…` plus a counter in valid Crockford digits), placed after the ones made before it
 * (a valid fractional index, so moves can place others around it).
 */
export const task = (fields: Partial<Task> & Pick<Task, "title" | "listId">): Task => ({
  id: `01JB00000000000000000${String(++seq).padStart(5, "0")}`, parentId: null, kind: "task", position: `a${String(seq).padStart(5, "0")}V`,
  notes: null, dueDate: null, dueAt: null, startDate: null, snoozedUntil: null, recurRule: null, recurFrom: null, priority: "normal",
  completedAt: null, labels: [], metadata: null, createdAt: at, updatedAt: at, ...fields,
});

/** A query's top-level sort: and group: words moved out, unless `sort` or `group` is given. */
function liftSortGroup(query: string, sort: string | null, group: string | null) {
  const words = query.split(" ").filter(Boolean);
  const typed = (name: string) => words.find((w) => w.startsWith(`${name}:`))?.slice(name.length + 1) ?? null;
  return {
    query: words.filter((w) => !/^(sort|group):/.test(w)).join(" "),
    sort: sort ?? typed("sort"),
    group: group ?? typed("group"),
  };
}

/** A saved smart view, outside any folder unless `folderId` says. */
export const smartView = (fields: Partial<Filter> & Pick<Filter, "id" | "name" | "query">): Filter => ({
  sort: null, group: null, display: {}, folderId: null, position: "a0", createdAt: at, updatedAt: at, ...fields,
});

export interface StubOptions {
  folders?: Folder[];
  /** The candidates for GET /api/important in a context, in place of the Today, Next and WIP views. */
  important?: (context: string) => Task[];
  failComplete?: boolean;
  failCreate?: boolean;
  failUpdate?: boolean;
  failMove?: boolean;
  failRename?: boolean;
  holdComplete?: Promise<void>;
  holdRefetch?: Promise<void>;
  /** Called for each PATCH and move before it is applied: it may hold the request, and a rejection fails it. */
  gate?: (method: string, path: string, body: unknown) => Promise<void> | undefined;
  filters?: Filter[];
  lists?: List[];
  /** Labels served by GET /api/labels: names, or names with a colour and whether it's a status label (in the order given). */
  labels?: (string | { name: string; color?: LabelColour | null; status?: boolean })[];
  failLabel?: boolean;
  /** Settings served by GET /api/settings; PUT /api/settings/{key} changes them. */
  settings?: Record<string, unknown>;
  /** What GET /api/important says about the time of day: work hours, with nothing hidden, unless told. */
  mode?: "work" | "off" | "away";
  hiddenWorkDue?: number;
  /** What GET /api/staleness says: nothing to count, unless told. */
  staleness?: Staleness;
}

/**
 * A small fake of the API: tasks are filtered by listId, parentId, label, dueBefore, activeBy, q (title or notes) and status; complete/uncomplete
 * change them along with their subtasks; POST /api/tasks creates, GET /api/tasks/{id} reads, PATCH updates (a
 * recurRule not starting "FREQ=" is refused with a 422, as is a rule without recurFrom), move places a task as the
 * server does (see `moveIn`) and DELETE removes a task and its subtasks. `holdRefetch`
 * holds task GETs made after the first complete or uncomplete.
 */
export function stubApi(tasks: Task[], opts: StubOptions = {}) {
  const store = new Map(tasks.map((t) => [t.id, t]));
  const bodies: Record<string, unknown> = {
    "/api/me": me,
    "/api/folders": opts.folders ?? [work, personal],
    "/api/lists": opts.lists ?? [inbox, errands, projects, garden],
    "/api/filters": opts.filters ?? [],
    "/api/settings": { ...opts.settings },
    "/api/labels": (opts.labels ?? []).map((l, i) => {
      const { status = false, ...rest } = typeof l === "string" ? { name: l, color: null } : l;
      return { id: `01JD${String(i).padStart(22, "0")}`, color: null, ...rest, status, statusPosition: status ? `a${i}` : null, createdAt: at };
    }),
  };
  const descendants = (id: string): Task[] =>
    [...store.values()].filter((t) => t.parentId === id).flatMap((t) => [t, ...descendants(t.id)]);
  const fail = (message: string) => json({ error: { code: "internal", message } }, 500);
  /** False when the gate fails the request. */
  const pass = async (method: string, path: string, body: unknown) => {
    try { await opts.gate?.(method, path, body); return true; } catch { return false; }
  };
  /** A view's tasks: open and unsnoozed (or completed: for Today, today), not headings, in the context's lists. */
  const viewOf = (id: ViewId, context: string, status: "open" | "completed") => {
    const lists = bodies["/api/lists"] as List[];
    const folders = bodies["/api/folders"] as Folder[];
    const inboxId = lists.find((l) => l.inbox && l.archivedAt === null)?.id;
    const shown = new Set<string>();
    const walk = (parentId: string | null) => {
      for (const f of folders) if (f.parentId === parentId && f.context === context) { shown.add(f.id); walk(f.id); }
    };
    walk(null);
    const inContext = (t: Task) =>
      context === "all" || t.listId === inboxId
      || lists.some((l) => l.id === t.listId && l.archivedAt === null && (l.folderId === null || shown.has(l.folderId)));
    const label = VIEWS.find((v) => v.id === id)?.label?.toLowerCase();
    const rule = (t: Task) =>
      id === "inbox" ? t.listId === inboxId
      : id === "today" ? (t.dueDate !== null && t.dueDate <= today) || (t.startDate !== null && t.startDate <= today)
      : t.labels.some((l) => l.toLowerCase() === label);
    const now = new Date().toISOString();
    const state = (t: Task) =>
      status === "open"
        ? t.completedAt === null && (t.snoozedUntil === null || t.snoozedUntil <= now)
        : t.completedAt !== null && (id !== "today" || todayIn("Australia/Sydney", new Date(t.completedAt)) === today);
    return id === "inbox" && !inboxId ? [] : [...store.values()].filter((t) => t.kind === "task" && state(t) && rule(t) && inContext(t));
  };
  let changed = false;
  const fetchMock = vi.fn(async (path: string, init?: RequestInit) => {
    // Smart views: POST saves one last outside any folder, PATCH changes it (a top-level sort: or group: in the
    // query moves out, roughly as the server does), and move places it as a list.
    const setting = path.match(/^\/api\/settings\/([^/]+)$/)?.[1];
    if (setting && init?.method === "PUT") {
      const { value } = JSON.parse(String(init.body)) as { value: unknown };
      (bodies["/api/settings"] as Record<string, unknown>)[setting] = value;
      return json({ key: setting, value, updatedAt: at });
    }
    if (path === "/api/filters" && init?.method === "POST") {
      const items = bodies[path] as Filter[];
      const body = JSON.parse(String(init.body)) as Partial<Filter> & { name: string; query: string };
      const id = `01JG${String(++made).padStart(22, "0")}`;
      const last = items.filter((f) => f.folderId === null).map((f) => f.position).sort().at(-1) ?? null;
      const item: Filter = {
        id, name: body.name, ...liftSortGroup(body.query, body.sort ?? null, body.group ?? null), display: body.display ?? {},
        folderId: body.folderId ?? null, position: generateKeyBetween(last, null), createdAt: at, updatedAt: at,
      };
      bodies[path] = [...items, item];
      return json(item, 201);
    }
    const savedFilter = path.match(/^\/api\/filters\/(\w+)$/);
    if (savedFilter && init?.method === "PATCH") {
      const items = bodies["/api/filters"] as Filter[];
      const before = items.find((f) => f.id === savedFilter[1])!;
      const body = JSON.parse(String(init.body)) as Partial<Filter>;
      const lifted = body.query === undefined ? {} : liftSortGroup(body.query, body.sort ?? before.sort, body.group ?? before.group);
      const after = { ...before, ...body, ...lifted };
      bodies["/api/filters"] = items.map((f) => (f === before ? after : f));
      return json(after);
    }
    const movedFilter = path.match(/^\/api\/filters\/(\w+)\/move$/);
    if (movedFilter && init?.method === "POST") {
      const items = bodies["/api/filters"] as Filter[];
      const to = JSON.parse(String(init.body)) as ListMove;
      const position = listPosition(items, movedFilter[1]!, to)!;
      bodies["/api/filters"] = items.map((f) => (f.id === movedFilter[1] ? { ...f, folderId: to.folderId, position } : f));
      return json((bodies["/api/filters"] as Filter[]).find((f) => f.id === movedFilter[1]));
    }
    const renamed = path.match(/^\/api\/(lists|folders|filters)\/(\w+)$/);
    if (renamed && init?.method === "PATCH") {
      if (opts.failRename) return fail("Boom");
      const items = bodies[`/api/${renamed[1]}`] as { id: string; name: string }[];
      const { name, archived } = JSON.parse(String(init.body)) as { name?: string; archived?: boolean };
      const change = { ...(name !== undefined ? { name } : {}), ...(archived !== undefined ? { archivedAt: archived ? at : null } : {}) };
      bodies[`/api/${renamed[1]}`] = items.map((x) => (x.id === renamed[2] ? { ...x, ...change } : x));
      return json((bodies[`/api/${renamed[1]}`] as { id: string }[]).find((x) => x.id === renamed[2]));
    }
    // Lists and folders: POST makes one last among its siblings (a subfolder in its parent's context), and DELETE
    // refuses one that isn't empty, as the server does.
    if ((path === "/api/lists" || path === "/api/folders") && init?.method === "POST") {
      const items = bodies[path] as (List | Folder)[];
      const body = JSON.parse(String(init.body)) as { name: string; folderId?: string | null; parentId?: string | null; context?: Folder["context"] };
      const id = `01JF${String(++made).padStart(22, "0")}`;
      const last = (scope: (x: List | Folder) => boolean) => items.filter(scope).map((x) => x.position).sort().at(-1) ?? null;
      const item = path === "/api/lists"
        ? { ...list(id, body.name, body.folderId ?? null), inbox: false, position: generateKeyBetween(last((x) => (x as List).folderId === (body.folderId ?? null)), null) }
        : {
            id, name: body.name, parentId: body.parentId ?? null, createdAt: at, updatedAt: at,
            context: (items as Folder[]).find((f) => f.id === body.parentId)?.context ?? body.context!,
            position: generateKeyBetween(last((x) => (x as Folder).parentId === (body.parentId ?? null)), null),
          };
      bodies[path] = [...items, item];
      return json(item, 201);
    }
    if (renamed && init?.method === "DELETE") {
      const [, kind, id] = renamed;
      const busy = kind === "filters" ? false : kind === "lists"
        ? [...store.values()].some((t) => t.listId === id)
        : (bodies["/api/lists"] as List[]).some((l) => l.folderId === id) || (bodies["/api/folders"] as Folder[]).some((f) => f.parentId === id)
          || (bodies["/api/filters"] as Filter[]).some((f) => f.folderId === id);
      if (busy) return json({ error: { code: "not_empty", message: kind === "lists" ? "Move or delete the list's tasks first" : "Move or delete the folder's contents first" } }, 409);
      bodies[`/api/${kind}`] = (bodies[`/api/${kind}`] as { id: string }[]).filter((x) => x.id !== id);
      return new Response(null, { status: 204 });
    }
    const movedFolder = path.match(/^\/api\/folders\/(\w+)\/move$/);
    if (movedFolder && init?.method === "POST") {
      if (!(await pass("POST", path, init.body))) return fail("Boom");
      const all = bodies["/api/folders"] as Folder[];
      const to = JSON.parse(String(init.body)) as FolderMove;
      const position = folderPosition(all, movedFolder[1]!, to)!;
      const context = all.find((f) => f.id === to.parentId)?.context;
      bodies["/api/folders"] = all.map((f) => (f.id === movedFolder[1] ? { ...f, parentId: to.parentId, position, ...(context ? { context } : {}) } : f));
      return json((bodies["/api/folders"] as Folder[]).find((f) => f.id === movedFolder[1]));
    }
    // Labels: POST creates (a taken name is a 409), PATCH renames or recolours (a rename reaches the tasks) and DELETE
    // takes it off every task.
    if (path === "/api/labels" && init?.method === "POST") {
      if (opts.failLabel) return fail("Boom");
      const items = bodies["/api/labels"] as Label[];
      const body = JSON.parse(String(init.body)) as { name: string; color?: LabelColour | null };
      if (items.some((l) => l.name.toLowerCase() === body.name.toLowerCase()))
        return json({ error: { code: "name_taken", message: `A label named '${body.name}' already exists` } }, 409);
      const made: Label = { id: `01JE${String(items.length).padStart(22, "0")}`, name: body.name, color: body.color ?? null, status: false, statusPosition: null, createdAt: at };
      bodies["/api/labels"] = [...items, made];
      return json(made, 201);
    }
    const movedLabel = path.match(/^\/api\/labels\/(\w+)\/move$/);
    if (movedLabel && init?.method === "POST") {
      const items = bodies["/api/labels"] as Label[];
      const { beforeId, afterId } = JSON.parse(String(init.body)) as { beforeId?: string; afterId?: string };
      const others = items.filter((l) => l.status && l.id !== movedLabel[1]).sort((a, b) => (a.statusPosition! < b.statusPosition! ? -1 : 1));
      const at = others.findIndex((l) => l.id === (afterId ?? beforeId));
      const [low, high] = afterId ? [others[at], others[at + 1]] : [others[at - 1], others[at]];
      const statusPosition = generateKeyBetween(low?.statusPosition ?? null, high?.statusPosition ?? null);
      bodies["/api/labels"] = items.map((l) => (l.id === movedLabel[1] ? { ...l, statusPosition } : l));
      return json((bodies["/api/labels"] as Label[]).find((l) => l.id === movedLabel[1]));
    }
    const label = path.match(/^\/api\/labels\/(\w+)$/);
    if (label && (init?.method === "PATCH" || init?.method === "DELETE")) {
      if (opts.failLabel) return fail("Boom");
      const items = bodies["/api/labels"] as Label[];
      const before = items.find((l) => l.id === label[1]);
      if (!before) return json({ error: { code: "not_found", message: "Label not found" } }, 404);
      const has = (t: Task) => t.labels.some((n) => n.toLowerCase() === before.name.toLowerCase());
      if (init.method === "DELETE") {
        bodies["/api/labels"] = items.filter((l) => l !== before);
        for (const t of store.values()) if (has(t)) store.set(t.id, { ...t, labels: t.labels.filter((n) => n.toLowerCase() !== before.name.toLowerCase()) });
        return new Response(null, { status: 204 });
      }
      const { status, ...change } = JSON.parse(String(init.body)) as { name?: string; color?: LabelColour | null; status?: boolean };
      const lastStatus = items.map((l) => l.statusPosition).filter((p): p is string => p !== null).sort().at(-1) ?? null;
      const after: Label = {
        ...before,
        ...change,
        ...(status === undefined ? {} : { status, statusPosition: status ? (before.statusPosition ?? generateKeyBetween(lastStatus, null)) : null }),
      };
      bodies["/api/labels"] = items.map((l) => (l === before ? after : l));
      if (change.name !== undefined)
        for (const t of store.values()) if (has(t)) store.set(t.id, { ...t, labels: t.labels.map((n) => (n.toLowerCase() === before.name.toLowerCase() ? after.name : n)) });
      return json(after);
    }
    const movedList = path.match(/^\/api\/lists\/(\w+)\/move$/);
    if (movedList && init?.method === "POST") {
      if (!(await pass("POST", path, init.body))) return fail("Boom");
      const lists = bodies["/api/lists"] as List[];
      const to = JSON.parse(String(init.body)) as ListMove;
      const position = listPosition(lists, movedList[1]!, to)!;
      bodies["/api/lists"] = lists.map((l) => (l.id === movedList[1] ? { ...l, folderId: to.folderId, position } : l));
      return json((bodies["/api/lists"] as List[]).find((l) => l.id === movedList[1]));
    }
    if (path in bodies) return json(bodies[path]);
    if (path === "/api/counts") return json(countsOf([...store.values()]));
    const [pathname, search = ""] = path.split("?");
    if (pathname === "/api/tasks" && init?.method === "POST") {
      if (opts.failCreate) return fail("Boom");
      const { atStart, ...body } = JSON.parse(String(init.body)) as Partial<Task> & Pick<Task, "title" | "listId"> & { atStart?: boolean };
      const first = [...store.values()]
        .filter((t) => t.listId === body.listId && t.parentId === (body.parentId ?? null))
        .sort(byPosition)[0];
      const created = task(atStart ? { ...body, position: generateKeyBetween(null, first?.position ?? null) } : body);
      store.set(created.id, created);
      return json(created, 201);
    }
    if (pathname === "/api/tasks") {
      if (changed) await opts.holdRefetch;
      const q = new URLSearchParams(search);
      const out = [...store.values()].filter((t) =>
        (q.get("status") !== "open" || t.completedAt === null)
        && (q.get("status") !== "completed" || t.completedAt !== null)
        && (!q.get("listId") || t.listId === q.get("listId"))
        && (!q.get("parentId") || t.parentId === q.get("parentId"))
        && (!q.get("label") || t.labels.includes(q.get("label")!))
        && (!q.get("dueBefore") || (t.dueDate !== null && t.dueDate <= q.get("dueBefore")!))
        && (!q.get("activeBy") || (t.dueDate !== null && t.dueDate <= q.get("activeBy")!) || (t.startDate !== null && t.startDate <= q.get("activeBy")!))
        && (!q.get("q") || `${t.title}\n${t.notes ?? ""}`.toLowerCase().includes(q.get("q")!.toLowerCase())));
      return json(out);
    }
    // Search, roughly: words match title or notes, #name a label, OR splits, sort: and group: are lifted, and any other
    // field: is a 422 with its column, as the server says it.
    if (pathname === "/api/search") {
      if (changed) await opts.holdRefetch;
      const q = new URLSearchParams(search);
      let sort = { by: "list", desc: false } as { by: string; desc: boolean };
      let group = { by: "list" } as { by: string; labels?: string[] };
      // Each side of a top-level OR is a set of terms that must all match.
      const alternatives: ((t: Task) => boolean)[][] = [[]];
      let tests = alternatives[0]!;
      let column = 1;
      for (const term of (q.get("q") ?? "").split(" ")) {
        if (term === "OR") {
          alternatives.push((tests = []));
          column += 3;
          continue;
        }
        const field = /^(\w+):(.*)$/.exec(term);
        if (field?.[1] === "sort") sort = { by: field[2]!.replace(/-desc$/, ""), desc: field[2]!.endsWith("-desc") };
        else if (field?.[1] === "group") group = field[2]!.startsWith("label:") ? { by: "label", labels: field[2]!.slice(6).split(",") } : { by: field[2]! };
        else if (field) return json({ error: { code: "invalid_query", message: `There's no field "${field[1]}" (column ${column})`, issues: [{ column }] } }, 422);
        else if (term.startsWith("#")) tests.push((t) => t.labels.some((l) => l.toLowerCase() === term.slice(1).toLowerCase()));
        else if (term) tests.push((t) => `${t.title}\n${t.notes ?? ""}`.toLowerCase().includes(term.toLowerCase()));
        column += term.length + 1;
      }
      const sortParam = q.get("sort");
      if (sortParam) sort = { by: sortParam.replace(/-desc$/, ""), desc: sortParam.endsWith("-desc") };
      const groupParam = q.get("group");
      if (groupParam) group = groupParam.startsWith("label:") ? { by: "label", labels: groupParam.slice(6).split(",") } : { by: groupParam };
      const status = q.get("status") ?? "open";
      const out = [...store.values()].filter((t) =>
        t.kind === "task"
        && (status !== "open" || t.completedAt === null)
        && (status !== "completed" || t.completedAt !== null)
        && alternatives.some((all) => all.every((test) => test(t))));
      return json({ tasks: out, sort, group });
    }
    // Views, as worker/src/domain/views.ts decides them (due times aside).
    if (pathname === "/api/views") {
      const context = new URLSearchParams(search).get("context") ?? "all";
      return json(VIEWS.map((v) => ({ id: v.id, name: v.name, label: v.label, query: v.query, count: viewOf(v.id, context, "open").length })));
    }
    // Important tasks, roughly as the server ranks them: priority, then due date. `opts.important` replaces it.
    if (pathname === "/api/staleness") return json(opts.staleness ?? { statuses: [] });
    if (pathname === "/api/important") {
      const q = new URLSearchParams(search);
      const context = q.get("context") ?? "all";
      const found = opts.important?.(context) ?? (["today", "next", "wip"] as const).flatMap((v) => viewOf(v, context, "open"));
      const unique = [...new Map(found.map((t) => [t.id, t])).values()];
      const rank = (t: Task) => ({ high: 2, normal: 1, low: 0 })[t.priority] + (t.dueDate !== null && t.dueDate <= today ? 3 : 0);
      const tasks = unique.sort((a, b) => rank(b) - rank(a) || a.title.localeCompare(b.title)).slice(0, Number(q.get("limit") ?? 10));
      return json({
        mode: opts.mode ?? "work",
        hiddenWorkDue: opts.hiddenWorkDue ?? 0,
        tasks: tasks.map((task) => ({ task, importance: rank(task) / 5, reasons: task.dueDate === today ? ["due today"] : [] })),
      });
    }
    const shownView = pathname!.match(/^\/api\/views\/(\w+)\/tasks$/);
    if (shownView) {
      if (changed) await opts.holdRefetch;
      const q = new URLSearchParams(search);
      return json(viewOf(shownView[1] as ViewId, q.get("context") ?? "all", q.get("status") === "completed" ? "completed" : "open"));
    }
    const one = pathname!.match(/^\/api\/tasks\/(\w+)$/);
    if (one && !store.has(one[1]!)) return json({ error: { code: "not_found", message: "Task not found" } }, 404);
    if (one && (!init?.method || init.method === "GET")) return json(store.get(one[1]!));
    if (one && init?.method === "PATCH") {
      if (opts.failUpdate || !(await pass("PATCH", pathname!, JSON.parse(String(init.body))))) return fail("Boom");
      const saved = { ...store.get(one[1]!)!, ...(JSON.parse(String(init.body)) as Partial<Task>) };
      if ((saved.recurRule === null) !== (saved.recurFrom === null))
        return json({ error: { code: "invalid_recurrence", message: "recurRule and recurFrom must be set together" } }, 422);
      if (saved.recurRule !== null && !saved.recurRule.startsWith("FREQ="))
        return json({ error: { code: "invalid_recurrence", message: "recurRule must be a daily or longer RRULE such as FREQ=WEEKLY;BYDAY=MO" } }, 422);
      store.set(saved.id, saved);
      return json(saved);
    }
    if (one && init?.method === "DELETE") {
      for (const x of [store.get(one[1]!)!, ...descendants(one[1]!)]) store.delete(x.id);
      return new Response(null, { status: 204 });
    }
    const move = pathname!.match(/^\/api\/tasks\/(\w+)\/move$/);
    if (move && init?.method === "POST") {
      if (opts.failMove || !(await pass("POST", pathname!, JSON.parse(String(init.body))))) return fail("Boom");
      const t = store.get(move[1]!);
      if (!t) return json({ error: { code: "not_found", message: "Task not found" } }, 404);
      const saved = moveIn(store, t, JSON.parse(String(init.body)) as MoveBody);
      return saved ? json(saved) : json({ error: { code: "invalid_placement", message: "Sibling not found in this scope" } }, 422);
    }
    // Duplicate: a copy just after it with its open subtasks; subtasks: one per line after the others; reopen-subtasks:
    // every completed subtask open again. As `worker/src/domain/tasks.ts` does them, more simply.
    const copied = pathname!.match(/^\/api\/tasks\/(\w+)\/(duplicate|subtasks|reopen-subtasks)$/);
    if (copied && init?.method === "POST") {
      changed = true;
      const t = store.get(copied[1]!);
      if (!t) return json({ error: { code: "not_found", message: "Task not found" } }, 404);
      const siblings = (parentId: string | null) => [...store.values()].filter((x) => x.listId === t.listId && x.parentId === parentId).sort(byPosition);
      if (copied[2] === "duplicate") {
        const next = siblings(t.parentId).find((x) => x.position > t.position);
        const copyOf = (from: Task, fields: Partial<Task>): Task => {
          const children = [...store.values()].filter((x) => x.parentId === from.id && x.completedAt === null);
          const saved: Task = { ...from, ...fields, id: task({ title: from.title, listId: from.listId }).id, completedAt: null, metadata: null };
          store.set(saved.id, saved);
          for (const child of children) copyOf(child, { parentId: saved.id });
          return saved;
        };
        const root = copyOf(t, { position: generateKeyBetween(t.position, next?.position ?? null) });
        return json({ ...root, subtasks: descendants(root.id).length }, 201);
      }
      if (copied[2] === "subtasks") {
        const lines = parseLines((JSON.parse(String(init.body)) as { text: string }).text);
        if (!lines.length) return json({ error: { code: "no_subtasks", message: "Give at least one line with a title" } }, 422);
        let after = siblings(t.id).at(-1)?.position ?? null;
        const made = lines.map((l) => {
          const sub = task({ listId: t.listId, parentId: t.id, title: l.title, labels: l.labels, position: (after = generateKeyBetween(after, null)) });
          store.set(sub.id, sub);
          return sub;
        });
        return json({ tasks: made }, 201);
      }
      const done = descendants(t.id).filter((d) => d.completedAt !== null);
      for (const x of done) store.set(x.id, { ...x, completedAt: null });
      return json({ ...t, subtasks: done.length });
    }
    const m = pathname!.match(/^\/api\/tasks\/(\w+)\/(complete|uncomplete)$/);
    if (m && init?.method === "POST") {
      changed = true;
      const t = store.get(m[1]!)!;
      if (m[2] === "complete") {
        await opts.holdComplete;
        if (opts.failComplete) return fail("Boom");
        if (t.recurRule) {
          const saved = { ...t, dueDate: addDays(t.dueDate!, t.recurRule.includes("DAILY") ? 1 : 7) };
          store.set(t.id, saved);
          return json({ ...saved, subtasks: 0 });
        }
        const subtasks = descendants(t.id).filter((d) => d.completedAt === null);
        for (const x of [t, ...subtasks]) store.set(x.id, { ...x, completedAt: at });
        return json({ ...store.get(t.id), subtasks: subtasks.length });
      }
      const subtasks = descendants(t.id).filter((d) => d.completedAt !== null && d.completedAt === t.completedAt);
      for (const x of [t, ...subtasks]) store.set(x.id, { ...x, completedAt: null });
      return json({ ...store.get(t.id), subtasks: subtasks.length });
    }
    return json({ error: { code: "not_found", message: "Not found" } }, 404);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

interface MoveBody { listId?: string; parentId?: string | null; afterId?: string; beforeId?: string; atStart?: boolean; withSection?: boolean }

const byPosition = (a: Task, b: Task) => (a.position < b.position ? -1 : a.position > b.position ? 1 : 0);

/**
 * POST /api/tasks/{id}/move, as `worker/src/routes/tasks.ts` does it: the task goes after `afterId`, before
 * `beforeId`, first with `atStart`, or last among its new siblings. Changing list without a parent puts it at the top level there, and
 * its subtasks follow it. With `withSection` a heading's section (the top-level tasks down to the next heading)
 * lands straight after it, in order. Null when the placement isn't a sibling (or is inside the section).
 */
function moveIn(store: Map<string, Task>, t: Task, body: MoveBody): Task | null {
  const all = [...store.values()];
  const listId = body.listId ?? t.listId;
  const parentId = body.parentId !== undefined ? body.parentId : listId === t.listId ? t.parentId : null;
  const section: Task[] = [];
  if (body.withSection) {
    const topLevel = all.filter((x) => x.listId === t.listId && x.parentId === null).sort(byPosition);
    for (const x of topLevel.slice(topLevel.indexOf(t) + 1)) {
      if (x.kind === "heading") break;
      section.push(x);
    }
  }
  const moving = new Set([t.id, ...section.map((x) => x.id)]);
  const siblings = all.filter((x) => x.listId === listId && x.parentId === parentId && !moving.has(x.id)).sort(byPosition);
  const anchor = body.afterId ?? body.beforeId;
  const at = anchor ? siblings.findIndex((x) => x.id === anchor) : body.atStart ? 0 : siblings.length;
  if (at < 0) return null;
  const [low, high] = body.afterId ? [siblings[at], siblings[at + 1]] : [siblings[at - 1], siblings[at]];
  const position = generateKeyBetween(low?.position ?? null, high?.position ?? null);
  const positions = generateNKeysBetween(position, high?.position ?? null, section.length);
  const subtasks = (id: string): Task[] => all.filter((x) => x.parentId === id).flatMap((x) => [x, ...subtasks(x.id)]);
  if (listId !== t.listId)
    for (const top of [t, ...section]) for (const d of subtasks(top.id)) store.set(d.id, { ...d, listId });
  section.forEach((x, i) => store.set(x.id, { ...x, listId, position: positions[i]! }));
  const saved = { ...t, listId, parentId, position };
  store.set(t.id, saved);
  return saved;
}

/** What `GET /api/counts` would say for these tasks (snoozing and due times aside). */
function countsOf(tasks: Task[]) {
  const lists: Record<string, { open: number; today: number; labels: Record<string, number> }> = {};
  for (const t of tasks) {
    if (t.kind !== "task" || t.completedAt !== null) continue;
    const c = (lists[t.listId] ??= { open: 0, today: 0, labels: {} });
    c.open++;
    if ((t.dueDate !== null && t.dueDate <= today) || (t.startDate !== null && t.startDate <= today)) c.today++;
    for (const l of t.labels) c.labels[l.toLowerCase()] = (c.labels[l.toLowerCase()] ?? 0) + 1;
  }
  return { lists };
}

/** The JSON bodies sent with `method` to `path`, in order. */
export const sentBodies = (fetchMock: ReturnType<typeof stubApi>, method: string, path: string) =>
  fetchMock.mock.calls
    .filter(([p, init]) => p === path && init?.method === method)
    .map(([, init]) => JSON.parse(String(init!.body)) as Record<string, unknown>);

export function renderAt(path: string) {
  tokenStore.set("cl_test");
  const location = memoryLocation({ path, record: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <SessionProvider>
        <Router hook={location.hook}>
          <AppShell />
        </Router>
      </SessionProvider>
    </QueryClientProvider>,
  );
  /** The current address, path and search. */
  const href = () => location.history!.at(-1)!;
  return { ...view, location, href };
}

export const main = () => within(screen.getByRole("main"));
