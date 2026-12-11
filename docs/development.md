# Development commands

Run from the repo root:

- `npm install`
- `npm run dev`: build the web app, then `wrangler dev` on http://localhost:8787 (`npm run dev:web` for Vite with HMR, proxying `/api` to the Worker)
- `npm run typecheck`, `npm test`, `npm run build`
- `npm run deploy`: build and `wrangler deploy` (CI does this on push to `main`; it needs the `CLOUDFLARE_API_TOKEN` repo secret; the account ID is in the workflow file)

Database:

- `npm run db:generate -w @claudia/worker`: generate a migration from `worker/src/db/schema.ts` (add `--custom` for hand-written SQL such as triggers)
- `npm run db:migrate:local -w @claudia/worker`: apply migrations to the local D1 (`db:migrate:remote` for production)

Operations (backups, token minting, connecting MCP clients, iPhone capture, web sign-in): the `claudia-ops` skill in `.claude/skills/claudia-ops/SKILL.md`.

## API and tests

The OpenAPI spec is served at `/api/openapi.json`. Clients send `X-Claudia-Client` (`web`, `mcp`, `shortcut`, `cli`, `import`) so events record who made a change.

Worker tests run inside workerd with `@cloudflare/vitest-plugin` against a local D1. Test storage is shared across tests, so reset tables in `beforeEach`.

## Versions and releases

The version is `1.0.<yyyymmddhhmm>`, the UTC time of the HEAD commit (`scripts/version.mjs`). The web build embeds it (`__APP_VERSION__`) and the sidebar shows it beside Sign out. After committing to `main`, run `npm run tag` to tag that commit `v<version>`; push it with `git push origin v<version>`. Bump the leading `1.0` by hand for minor or major changes under semantic versioning.
