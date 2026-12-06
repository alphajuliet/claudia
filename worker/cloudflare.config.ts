import { bindings, defineConfig, triggers } from "cf/config";

/**
 * This migration needs manual work. Resolve every TODO in this file, then remove the error below.
 */
/**
 * TODO(@cloudflare): cf migrate: d1_databases.0: The options `migrations_dir` at `d1_databases.0` require manual migration.
 */
throw new Error("Migration incomplete. Resolve every cf migrate TODO in `cloudflare.config.ts`.");

export default defineConfig({
	worker: {
		name: "claudia",
		compatibilityDate: "2026-10-01",
		compatibilityFlags: [
			"global_fetch_strictly_public",
		],
		entrypoint: "src/index.ts",
		workersDev: false,
		previewUrls: false,
		observability: {
			enabled: true,
		},
		assets: {
			notFoundHandling: "single-page-application",
			runWorkerFirst: [
				"/api/*",
				"/mcp",
				"/mcp/*",
				"/authorize",
				"/token",
				"/register",
				"/.well-known/*",
			],
		},
		domains: [
			"claudia.alphajuliet.com",
		],
		triggers: [
			triggers.scheduled({
				schedule: "0 16 * * *",
			}),
			triggers.scheduled({
				schedule: "0 * * * *",
			}),
		],
		env: {
			DB: bindings.d1({
				name: "claudia",
				id: "30611b16-fa8f-44d7-8ade-5ad2bf09f499",
			}),
			OAUTH_KV: bindings.kv({
				id: "c552af60bd2a4323b8bab3bf60628033",
			}),
			BACKUPS: bindings.r2({
				name: "claudia-backups",
			}),
			ASSETS: bindings.assets(),
		},
		/**
		 * TODO(@cloudflare): cf migrate: The options `migrations_dir` at `d1_databases.0` require manual migration.
		 */
	},
});
