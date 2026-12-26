import type { ReactNode } from "react";
import { DASHBOARD_SETTING, dashboardSettings, type DashboardMode, type Task, type ViewId } from "@claudia/shared";
import { Link } from "wouter";
import { useImportant, useLists, useSettings, useTimeZone, useViews } from "../data/queries";
import { todayIn } from "../lib/dates";
import { findInbox } from "../lib/views";
import { ListLink } from "./ListLink";
import { QuickAdd } from "./QuickAdd";
import { StalenessStrip } from "./StalenessStrip";
import { TaskList, type Section } from "./TaskList";

/** The list is loaded and fails on its own, so the list itself is always ready. */
const READY = { isPending: false, error: null, refetch: () => undefined };

/** Tasks in "Do next". */
const DO_NEXT_LIMIT = 5;

/** The counts line: each links to the view it counts, and is left out when it's zero. */
const COUNTS: { id: ViewId; href: string; text: (n: number) => string }[] = [
  { id: "today", href: "/today", text: (n) => `${n} due` },
  { id: "wip", href: "/wip", text: (n) => `${n} in progress` },
  { id: "waiting", href: "/waiting", text: (n) => `${n} waiting` },
  { id: "inbox", href: "/inbox", text: (n) => `${n} in Inbox` },
];

/** "Sunday 1 November", for a day (YYYY-MM-DD). */
function longDate(date: string) {
  const parts = new Intl.DateTimeFormat("en-AU", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).formatToParts(new Date(`${date}T00:00:00Z`));
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part("weekday")} ${part("day")} ${part("month")}`;
}

/** Which tasks the list is choosing from. */
function modeName(mode: DashboardMode, awayUntil: string | null) {
  if (mode === "work") return "Work hours";
  if (mode === "off") return "Outside work hours";
  if (!awayUntil) return "Time off";
  const until = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${awayUntil}T00:00:00Z`));
  return `Time off until ${until}`;
}

/** The work tasks due that the mode leaves out of the list. */
const WORK_DUE_HREF = `/search?q=${encodeURIComponent("context:work due:<=today")}`;

/**
 * The daily start: the date and whether it's work time, quick add, the few tasks to do now across every context
 * (whatever the sidebar is narrowed to), each with why, a line of counts linking to the views behind them, and how long
 * the live tasks have sat unchanged.
 */
export function Dashboard() {
  const timeZone = useTimeZone();
  const today = todayIn(timeZone);
  const listsQuery = useLists();
  const inbox = findInbox(listsQuery.data ?? []);
  const views = useViews("all").data;
  const important = useImportant("all", DO_NEXT_LIMIT);

  const awayUntil = dashboardSettings(useSettings().data?.[DASHBOARD_SETTING]).awayUntil;
  const picked = important.data?.tasks ?? [];
  const tasks: Task[] = picked.map((i) => i.task);
  const failed = important.error && !important.data;
  let placeholder: ReactNode;
  if (failed) {
    placeholder = (
      <div className="section-empty" role="alert">
        <p>{important.error!.message}</p>
        <button type="button" className="quiet small" onClick={() => void important.refetch()}>Try again</button>
      </div>
    );
  } else {
    placeholder = <p className="section-empty muted">{important.isPending ? "Loading…" : "Nothing needs attention"}</p>;
  }
  const lists = listsQuery.data ?? [];
  const sections: Section[] = [{
    key: "do-next",
    title: "Do next",
    rows: tasks.map((task) => ({ task, depth: 0 })),
    placeholder,
  }];
  const rowNote = (task: Task) => {
    const reasons = (picked.find((i) => i.task.id === task.id)?.reasons ?? []).join(" · ");
    const list = lists.find((l) => l.id === task.listId);
    return <>{reasons}{reasons && list && " · "}{list && <ListLink list={list} />}</>;
  };
  const hiddenWork = important.data?.hiddenWorkDue ?? 0;

  const counts = COUNTS.map((c) => ({ ...c, count: views?.find((v) => v.id === c.id)?.count ?? 0 })).filter((c) => c.count > 0);

  return (
    <>
      <header className="screen-header">
        <h1>{longDate(today)}</h1>
        {important.data && <span className="muted">{modeName(important.data.mode, awayUntil)}</span>}
      </header>
      <QuickAdd target={inbox && { listId: inbox.id, listName: inbox.name }} announce />
      <div className="dashboard-list">
        <TaskList query={READY} sections={sections} empty="" rowNote={rowNote} />
      </div>
      {(counts.length > 0 || hiddenWork > 0) && (
        <nav className="dashboard-counts" aria-label="Counts">
          {hiddenWork > 0 && <Link href={WORK_DUE_HREF}>{hiddenWork} work {hiddenWork === 1 ? "task" : "tasks"} due</Link>}
          {counts.map((c) => <Link key={c.id} href={c.href}>{c.text(c.count)}</Link>)}
        </nav>
      )}
      <StalenessStrip />
    </>
  );
}
