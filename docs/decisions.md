# Decisions that constrain the code

The decisions behind Claudia's design. `docs/architecture.md` describes how the code is put together; this file records what it must stay consistent with. New decisions go in the dated log at the end (see `CLAUDE.md`).

- **Platform:** one Cloudflare Worker serves the REST API (`/api`), the remote MCP server (`/mcp`) and the web app (static assets). Storage is D1. Cron Triggers handle nightly backups to R2; recurrence advances when a task is completed, not on a schedule.
- **Language:** TypeScript end to end.
- **API first:** Hono with `@hono/zod-openapi`. Zod schemas are the single source for the OpenAPI spec, the typed web client and the MCP tool definitions. Every capability the UI has must exist in the API.
- **Data:** Drizzle ORM over D1, with migrations via `wrangler d1 migrations`. IDs are ULIDs. Ordering uses fractional indexes. Deletes are soft (`deleted_at`). Every change writes a row to the append-only `events` table.
- **Domain model:** folders (with `context`: work, personal, home), lists, tasks (with `kind`: task or heading), labels, saved filters (smart views: a search-language query with sort, grouping and display, in a folder), settings, API tokens. Status labels (`next`, `waitingOn`, `wip`, `recurring`, `onHold`, `someday`, flagged and ordered in Settings › Labels) carry state, one to a task.
- **Recurrence:** RRULE plus `recur_from` (`due` or `completion`). Completing a recurring task advances it in place and logs a `completed` event.
- **Keyboard:** every UI action is a registered command. The keymap lives in user settings and is editable in the app. Defaults follow Godspeed.
- **Front-end:** one responsive web app with phone, iPad and desktop layouts, installable to the home screen. Offline is limited to a capture queue and a cached Today view.
- **Auth:** hashed, scoped API tokens for everything, including the web app (it keeps one in the browser). OAuth (`workers-oauth-provider`) for the remote MCP, with an owner passphrase on the consent page. No Cloudflare Access: one user and moderately sensitive data.
- **Importance:** what to do now is decided by the time (work hours, outside them, or away, from the `dashboard` setting) and then a fixed rule (priority, due date, status labels; ties to the earliest due date, then the oldest task). Only started tasks are offered, each with why. No task details are sent to an outside model for this.
- **Out of scope for day one:** timed or push notifications, full offline sync, sharing.
- Never serve from `*.workers.dev`; corporate filters may block it.

## Log

Dated decisions, newest last. One line each: what was decided and why.

- **2026-12-20, Shake to undo is a setting, not a footer switch.** It lives in Settings › Appearance on touch screens that report motion. The app no longer asks iOS for motion access at launch (a web app can only ask from a tap, and a prompt on every launch is worse than none); if access has gone, Settings shows an Allow motion button.
- **2026-12-20, the Dashboard ignores the sidebar's context.** It shows a focus area each for Work, Personal and Home, then WIP, Overdue and today, Waiting and Next 3 days across every context. A task can appear in a focus area and again in Overdue and today, because that section must stay complete and match the view it links to.
- **2026-12-20, the Jev decision model ranks what matters now.** Each candidate task's details go to Jev as one `noul` question, with the score kept for the day; a fixed rule stands in when there is no key or a call fails, and the Dashboard says so. Sending task details to an outside model was chosen by Andrew for this purpose only.
- **2026-12-20, design and decisions are kept in `docs/`.** Not in the Obsidian note.
- **2026-12-20, the Dashboard is one ranked list.** It shows the date, quick add, the 5 tasks that matter most now across every context (Jev, else the fixed rule) and a line of counts linking to overdue, WIP, waiting and the Inbox. The focus areas, sections, status chart and WIP limit display are gone: it was too busy. It still ignores the sidebar's context. This replaces the earlier Dashboard entry above. Design: `docs/plans/2026-12-20-dashboard-simplify-design.md`.
- **2026-12-24, a fixed rule ranks what matters now; Jev is removed.** `next` now adds a little to the score, and ties go to the earliest due date, then the oldest task, not the title. This replaces the 2026-12-20 Jev decision, and the Dashboard no longer says how it ranked.
- **2026-12-24, the Dashboard shows what can be done now.** Work tasks lead in work hours, with room for personal and home tasks labelled `call`, `errand` or `pay`; outside work hours and while away they're only counted. Time off is a manual "away until" date, and labels, not a model, say what fits in a work day: both are simple and predictable. Design: `docs/plans/2026-12-24-dashboard-modes-design.md`.
- **2026-12-27, a label chip is a link to its search.** On task rows and in the task panel, to the Search screen for that label; the search field takes the keyboard only when there is no search yet, so a tap does not raise it.
- **2026-12-27, one chart returns to the Dashboard: the staleness strip.** It shows what has sat unchanged, which the list and counts don't, and sits below them. Age is days since any change, so a bulk edit resets it; counts are search queries so they match what a tap shows.
- **2026-12-27, list names are links.** On task rows and group titles.
- **2026-12-31, the task panel has an Open list button.** It does what `G` does, for touch and mouse. On a phone it also closes the panel, because the full-screen sheet would hide the list it opens; on the task's own list it isn't shown.
