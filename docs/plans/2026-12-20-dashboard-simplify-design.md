# Dashboard simplification: design

2026-12-20. Status: built.

## Problem

The Dashboard stacks a date header, a summary strip, a quick-links row, quick add, three focus areas (5 tasks each), WIP, Overdue and today, Waiting, Next 3 days and a status chart. That is up to about 35 task rows, with duplicates between sections, and the strip and links repeat the sidebar.

## Decision

Option A: one ranked list, with a counts line under it.

- **Header:** the date.
- **Quick add:** unchanged (captures to the Inbox).
- **Do next:** one list of the 5 tasks that matter most now, across every context, from `GET /api/important?context=all&limit=5`. The "by rule" note stays when Jev did not rank them.
- **Counts line:** one line of links under the list: overdue, in progress (WIP), waiting and inbox, each with its count and opening its view. A count of zero is left out; if all are zero the line is hidden.
- **Ignores the sidebar context**, as before.

## Removed

Per-context focus areas, the WIP, Overdue and today, Waiting and Next 3 days sections, the summary strip, the quick-links row, the status chart, and the WIP limit display. The views are still in the sidebar. The WIP limit is no longer shown on the Dashboard (the `WIP_LIMIT` constant and `wipByContext` go if nothing else uses them).

## Code changes

- `web/src/ui/Dashboard.tsx`: reduce to header, QuickAdd, one `TaskList` section, the counts line.
- `web/src/lib/dashboard.ts`: keep only what the counts line needs (overdue count from the due query, WIP and waiting counts); remove the rest and its tests.
- Counts: reuse `useViews("all")` counts where they exist; otherwise the existing WIP, waiting and due queries, used for counts only.
- CSS: remove the unused dashboard and status-chart styles.
- Docs: update `docs/architecture.md` (Dashboard paragraph) and the decisions log.
- Tests: update `dashboard.test.tsx` and `dashboard.test.ts`.

## As built

All four counts come from `GET /api/views` ("due" is the Today view: overdue and due today), so the Dashboard makes no other queries. `lib/dashboard.ts` and its tests were removed outright.
