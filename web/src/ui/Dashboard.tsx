import type { ReactNode } from "react";
import type { Task, ViewId } from "@claudia/shared";
import { Link } from "wouter";
import { useImportant, useLists, useTimeZone, useViews } from "../data/queries";
import { todayIn } from "../lib/dates";
import { findInbox } from "../lib/views";
import { QuickAdd } from "./QuickAdd";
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

/** Says when the tasks weren't ranked by the decision model. */
const RANKED_BY: Record<"not_configured" | "unavailable", string> = {
  not_configured: "Ranked by priority and due date: no Jev key is set",
  unavailable: "Jev couldn't be reached, so tasks are ranked by priority and due date",
};

/**
 * The daily start: the date, quick add, the few tasks that matter most now across every context (ranked by the Jev
 * decision model, or without it by priority and due date, whatever context the sidebar is narrowed to), and a line
 * of counts linking to the views behind them.
 */
export function Dashboard() {
  const timeZone = useTimeZone();
  const today = todayIn(timeZone);
  const listsQuery = useLists();
  const inbox = findInbox(listsQuery.data ?? []);
  const views = useViews("all").data;
  const important = useImportant("all", DO_NEXT_LIMIT);

  const tasks: Task[] = (important.data?.tasks ?? []).map((i) => i.task);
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
    aside: important.data && important.data.jev !== "ok" && <span className="muted" title={RANKED_BY[important.data.jev]}>by rule</span>,
    placeholder,
  }];
  const rowNote = (task: Task) => lists.find((l) => l.id === task.listId)?.name;

  const counts = COUNTS.map((c) => ({ ...c, count: views?.find((v) => v.id === c.id)?.count ?? 0 })).filter((c) => c.count > 0);

  return (
    <>
      <header className="screen-header"><h1>{longDate(today)}</h1></header>
      <QuickAdd target={inbox && { listId: inbox.id, listName: inbox.name }} announce />
      <TaskList query={READY} sections={sections} empty="" rowNote={rowNote} />
      {counts.length > 0 && (
        <nav className="dashboard-counts" aria-label="Counts">
          {counts.map((c) => <Link key={c.id} href={c.href}>{c.text(c.count)}</Link>)}
        </nav>
      )}
    </>
  );
}
