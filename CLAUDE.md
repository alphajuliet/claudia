# CLAUDE.md

Guidance for Claude when working in this repository.

## What this is

**Claudia** is Andrew's personal task manager: a replacement for Godspeed with a complete API, tailored web UIs for desktop, iPad and mobile, and a remote MCP server for AI assistants. It is served at `https://claudia.alphajuliet.com/`.

Outcomes:

1. A personal task management system, similar to Godspeed, Todoist or TickTick, for tasks across work, home and personal contexts.
2. A fully featured API for tailored web UIs and MCP access.
3. Support for Andrew's own task workflows and productivity system.

## Where things are written down

- **Design and decisions:** in `docs/`, not in Obsidian. Read `docs/decisions.md` and `docs/architecture.md` before starting any feature. Record each new design decision as a dated line in the log at the end of `docs/decisions.md` (and update the standing list above it if a rule changed), and keep `docs/architecture.md` describing the code as it is. If the code and the docs disagree, ask which one is right, then update the other. Background on the task-management principles (labels, review cadence, why Godspeed fell short) is in the Obsidian note `2026/202610142030 task-management-reboot.md`; it is context only.
- `docs/architecture.md`: how the code is put together (request flow, data model, auth, MCP, the web app's layers). Keep it current when the structure changes.
- `docs/decisions.md`: the decisions that constrain the code (platform, data, auth, front-end, scope). Read it before changing any of those.
- `docs/development.md`: all commands, database migrations, the OpenAPI spec and how tests run.
- `docs/project-tracking.md`: the Workflowy board, its columns and limits.
- `docs/backups.md`, `docs/email-capture.md`, `docs/shortcut-capture.md`: operations and capture channels. `docs/plans/`: dated design and implementation plans.
- `.claude/skills/claudia-ops/SKILL.md`: operations (backups, token minting, connecting MCP clients, iPhone capture, web sign-in).

## Project tracking

Work is tracked on the Workflowy **Claudia** board (node `c5cebc351211`), not in this repo. Before starting work, move the card from `NEXT` to `WIP` (limits: 3 each); when it is finished and committed, move it to `DONE`. Add newly discovered work to `BACKLOG`, and don't reorder or delete Andrew's cards without asking. Details in `docs/project-tracking.md`.

## Rules to keep in mind

The full list is in `docs/decisions.md`. The ones that are easy to break:

- **API first:** Zod schemas (via `@hono/zod-openapi`) are the single source for the OpenAPI spec, the typed web client and the MCP tools. Every capability the UI has must exist in the API.
- **Data:** IDs are ULIDs, ordering uses fractional indexes, deletes are soft (`deleted_at`), and every change writes a row to the append-only `events` table.
- **Keyboard:** every UI action is a registered command; the keymap is user-editable.
- **Auth:** hashed, scoped API tokens; OAuth for the remote MCP. No Cloudflare Access.
- Never serve from `*.workers.dev`; corporate filters may block it.

## Conventions

- Australian English in UI copy and docs. Dates are stored in UTC, and date-only fields as `YYYY-MM-DD`. The default time zone is `Australia/Sydney`.
- Small, focused commits with imperative messages.
- Never commit secrets. Use `wrangler secret` and `.dev.vars` (git-ignored).
- Domain rules live in `worker/src/domain/` as plain functions over the database (tasks, the search language in `search.ts`, smart views in `filters.ts`, and the built-in views in `views.ts`, which are search queries); routes in `worker/src/routes/` only parse the request and call them.
- Tests come with features: unit tests for the domain logic (recurrence, ordering, filters) and API tests against a local D1.

## Commands

Run from the repo root (more in `docs/development.md`):

- `npm run dev`: build the web app, then `wrangler dev` on http://localhost:8787
- `npm run typecheck`, `npm test`, `npm run build`
- `npm run deploy`: CI does this on push to `main`
- `npm run db:generate -w @claudia/worker` / `db:migrate:local`: migrations
