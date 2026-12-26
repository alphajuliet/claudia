import type { ReactNode } from "react";
import type { List, Task } from "@claudia/shared";
import { Link, Redirect } from "wouter";
import { useFolders, useLists, useTasks, useTimeZone, useViewTasks } from "../data/queries";
import { todayIn } from "../lib/dates";
import { listOrder, sidebarTree } from "../lib/sidebar";
import { groupByDue, groupByList, groupByPriority, isSnoozed, treeRows, type Row } from "../lib/tasks";
import { findInbox, viewLabel, VIEWS, type ViewId } from "../lib/views";
import { useContextFilter } from "./contextFilter";
import { InlineRename, useRenameReported } from "./InlineRename";
import { useCommand, useRunCommand } from "./keyboard";
import { listHref, ListLink } from "./ListLink";
import { QuickAdd, type QuickAddTarget } from "./QuickAdd";
import { nextGrouping, useGrouping, type Grouping } from "./grouping";
import { useShowCompleted } from "./showCompleted";
import { TaskList, type Section } from "./TaskList";

export function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p className="muted">There's nothing at this address.</p>
      <p><Link href="/inbox">Go to Inbox</Link></p>
    </>
  );
}

/** The home address: the Dashboard. */
export function Home() {
  return <Redirect to="/dashboard" replace />;
}

/** Open tasks first, then completed ones not already among them. */
function merge(open: Task[], done: Task[]): Task[] {
  const ids = new Set(open.map((t) => t.id));
  return [...open, ...done.filter((t) => !ids.has(t.id))];
}

/** A query string with its status replaced. */
const withStatus = (query: string, status: string) => {
  const q = new URLSearchParams(query);
  q.set("status", status);
  return q.toString();
};

export interface Loaded { data: Task[] | undefined; isPending: boolean; error: Error | null; refetch: () => unknown }

/**
 * Combines a screen's open tasks with its completed ones (when shown). Completed tasks come from a query of their own,
 * so they never crowd open ones out of the limit, and the screen shows its open tasks without waiting for them.
 */
export function combine(open: Loaded, done: Loaded, show: boolean, include: (t: Task) => boolean = () => true): Loaded {
  return {
    data: open.data && (show ? merge(open.data, (done.data ?? []).filter((t) => t.completedAt !== null && include(t))) : open.data),
    isPending: open.isPending,
    error: open.error ?? (show ? done.error : null),
    refetch: () => {
      void open.refetch();
      if (show) void done.refetch();
    },
  };
}

/** Whether completed tasks show, and setting it: the browser's choice, or a smart view's own. */
export type CompletedToggle = [boolean, (value: boolean) => void];

/** The Show completed toggle for a screen's header, with Shift+C. */
function ShowCompletedButton({ toggle }: { toggle?: CompletedToggle | undefined }) {
  const remembered = useShowCompleted();
  const [show, setShow] = toggle ?? remembered;
  useCommand("toggleCompleted", () => setShow(!show));
  return (
    <button type="button" className="quiet small" aria-pressed={show} onClick={() => setShow(!show)}>
      {show ? "Hide completed" : "Show completed"}
    </button>
  );
}

const GROUPING_NAMES: Record<Grouping, string> = { list: "List", due: "Due date", priority: "Priority" };

/** The Group toggle for a view's header (by list, due date or priority), with Shift+D. */
function GroupButton({ grouping, onChange }: { grouping: Grouping; onChange: (g: Grouping) => void }) {
  const flip = () => onChange(nextGrouping(grouping));
  useCommand("toggleGrouping", flip);
  return (
    <button type="button" className="quiet small" title="Group by list, due date or priority (Shift+D)" onClick={flip}>
      Group: {GROUPING_NAMES[grouping]}
    </button>
  );
}

/**
 * A screen's title (click to rename, when `onRename` is given), any actions of its own and its Show completed toggle
 * (`completed` for one other than the browser's).
 */
export function ScreenHeader({ title, onRename, renameLabel = "List name", completed, children }: {
  title: string;
  onRename?: ((name: string) => void) | undefined;
  renameLabel?: string;
  completed?: CompletedToggle | undefined;
  children?: ReactNode;
}) {
  return (
    <header className="screen-header">
      {onRename ? (
        <InlineRename name={title} label={renameLabel} className="screen-title-input" onRename={onRename}>
          {(start) => (
            <h1>
              <button type="button" className="screen-title-button" title="Click to rename" onClick={start}>{title}</button>
            </h1>
          )}
        </InlineRename>
      ) : (
        <h1>{title}</h1>
      )}
      <div className="screen-actions">
        {children}
        <ShowCompletedButton toggle={completed} />
      </div>
    </header>
  );
}

/**
 * Sections for a view or filter: open, unsnoozed tasks (headings left out) grouped by list in sidebar order,
 * narrowed to the current context. The Inbox list is not in the sidebar tree, so it is put first.
 */
export function useListOrder() {
  const { context } = useContextFilter();
  const folders = useFolders().data ?? [];
  const lists = useLists().data ?? [];
  const inboxId = findInbox(lists)?.id;
  return { context, lists, order: [...(inboxId ? [inboxId] : []), ...listOrder(sidebarTree(folders, lists.filter((l) => l.id !== inboxId), context))] };
}

/** What a view shows: tasks, not headings, that aren't snoozed and are in the context's lists. */
export function useTaskFilter(): (t: Task) => boolean {
  const { context, order } = useListOrder();
  const inContext = new Set(order);
  return (t) => t.kind === "task" && !isSnoozed(t) && (context === "all" || inContext.has(t.listId));
}

/**
 * Tasks grouped by list, in sidebar order. Filters and search are narrowed here (`useTaskFilter`); a view's tasks
 * come narrowed by the server (`narrowed`), and only a task snoozed since loading is taken out at once.
 */
export function useGroupedSections(tasks: Task[] | undefined, narrowed = false): Section[] {
  const { lists, order } = useListOrder();
  const filter = useTaskFilter();
  const shown = (tasks ?? []).filter(narrowed ? (t) => !isSnoozed(t) : filter);
  return groupByList(shown, lists, order).map((g) => ({ key: g.listId, title: g.list?.name ?? "Other list", href: listHref(g.list), rows: g.rows }));
}

/** A view's tasks grouped by due date (Overdue, Today, Tomorrow, …): from the server, so only newly snoozed ones go. */
function useDueSections(tasks: Task[] | undefined): Section[] {
  const { order } = useListOrder();
  const timeZone = useTimeZone();
  const shown = (tasks ?? []).filter((t) => !isSnoozed(t));
  return groupByDue(shown, todayIn(timeZone), timeZone, order).map((g) => ({ key: `due:${g.bucket}`, title: g.title, rows: g.rows }));
}

/** A view's tasks grouped by priority (High, Normal, Low), each task a row of its own. */
function usePrioritySections(tasks: Task[] | undefined): Section[] {
  const { order } = useListOrder();
  const shown = (tasks ?? []).filter((t) => !isSnoozed(t));
  return groupByPriority(shown, order).map((g) => ({ key: `priority:${g.priority}`, title: g.title, rows: g.rows }));
}

/** The views that can be grouped by due date or priority as well as by list. */
const GROUPABLE: ReadonlySet<ViewId> = new Set(["today", "next", "wip", "waiting"]);

export function ViewScreen({ id }: { id: string }) {
  const view = VIEWS.find((v) => v.id === id);
  if (!view) return <NotFound />;
  return <BuiltInView id={view.id} name={view.name} />;
}

function BuiltInView({ id, name }: { id: ViewId; name: string }) {
  const lists = useLists();
  const inbox = findInbox(lists.data ?? []);
  const { context } = useContextFilter();
  // The Inbox view waits for the lists, and shows nothing without an Inbox.
  const viewId = id === "inbox" && !inbox ? null : id;
  // Views add to the Inbox, with the view's label, or due today in Today.
  const label = viewLabel(id);
  const target: QuickAddTarget | undefined = inbox && {
    listId: inbox.id,
    listName: inbox.name,
    ...(label ? { labels: [label] } : {}),
    ...(id === "today" ? { dueToday: true } : {}),
  };
  const [show] = useShowCompleted();
  const open = useViewTasks(viewId, context, { keepPrevious: true, keepsCompleted: show });
  // For Today, the server gives what was completed today, not every task ever due before it.
  const done = useViewTasks(show ? viewId : null, context, { status: "completed", keepPrevious: true });
  const tasks = combine(open, done, show);
  const [grouping, setGrouping] = useGrouping(id);
  const how = GROUPABLE.has(id) ? grouping : "list";
  const byList = useGroupedSections(tasks.data, true);
  const byDate = useDueSections(tasks.data);
  const byPriority = usePrioritySections(tasks.data);
  const sections = how === "due" ? byDate : how === "priority" ? byPriority : byList;
  // Grouped other than by list, each row says which list it's in.
  const listName = (t: Task) => {
    const list = lists.data?.find((l) => l.id === t.listId);
    return list && <ListLink list={list} />;
  };
  const noInbox = id === "inbox" && lists.isSuccess && !inbox;
  return (
    <>
      <ScreenHeader title={name}>
        {GROUPABLE.has(id) && <GroupButton grouping={grouping} onChange={setGrouping} />}
      </ScreenHeader>
      <QuickAdd target={target} announce />
      {noInbox ? (
        <p className="list-state muted">No list is the Inbox.</p>
      ) : (
        <TaskList
          query={viewId === null ? { isPending: true, error: lists.error, refetch: lists.refetch } : tasks}
          // The Inbox is a single list, so its group title would only repeat the heading.
          sections={id === "inbox" ? sections.map((s) => ({ ...s, title: undefined })) : sections}
          empty={id === "inbox" ? "Inbox zero." : "Nothing here."}
          rowNote={how === "list" ? undefined : listName}
        />
      )}
    </>
  );
}

/** Outline rows without snoozed tasks or anything under them. */
function visibleRows(tasks: Task[]): Row[] {
  const out: Row[] = [];
  let hiddenDepth = Infinity;
  for (const row of treeRows(tasks)) {
    if (row.depth > hiddenDepth) continue;
    hiddenDepth = Infinity;
    if (isSnoozed(row.task)) hiddenDepth = row.depth;
    else out.push(row);
  }
  return out;
}

/** List rows split into sections at each heading. */
function listSections(rows: Row[]): Section[] {
  const sections: Section[] = [{ key: "top", rows: [] }];
  for (const row of rows) {
    if (row.task.kind === "heading") sections.push({ key: row.task.id, title: row.task.title, heading: row.task, rows: [] });
    else sections.at(-1)!.rows.push(row);
  }
  return sections;
}

export function ListScreen({ id }: { id: string }) {
  const lists = useLists();
  const list: List | undefined = lists.data?.find((l) => l.id === id);
  const [show] = useShowCompleted();
  const rename = useRenameReported("lists");
  const runCommand = useRunCommand();
  const query = new URLSearchParams({ listId: id, status: "open", limit: "500" }).toString();
  const open = useTasks(query, { keepPrevious: true, keepsCompleted: show });
  const done = useTasks(show ? withStatus(query, "completed") : null, { keepPrevious: true });
  const tasks = combine(open, done, show);
  if (lists.isSuccess && !list) return <NotFound />;
  return (
    <>
      <ScreenHeader title={list?.name ?? "List"} onRename={list ? (name) => rename(list.id, name) : undefined}>
        <button type="button" className="quiet small" onClick={() => runCommand("newHeading")}>Add heading</button>
      </ScreenHeader>
      <QuickAdd target={list && { listId: list.id, listName: list.name }} />
      <TaskList query={tasks} sections={listSections(visibleRows(tasks.data ?? []))} empty="Nothing here." reorder={{ listId: id }} />
    </>
  );
}

