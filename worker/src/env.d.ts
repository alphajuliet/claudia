declare namespace Cloudflare {
  interface Env {
    DB: D1Database;
    OAUTH_KV: KVNamespace;
    /** Nightly SQL backups (bucket `claudia-backups`; a lifecycle rule deletes them after 30 days). */
    BACKUPS: R2Bucket;
    /** Worker secret (`wrangler secret`; `.dev.vars` locally). Gates the OAuth consent page. */
    OWNER_PASSPHRASE: string;
    /** Worker secret, optional. Lets Claude (Haiku) read captured emails into tasks; without it the subject is read as quick add. */
    ANTHROPIC_API_KEY?: string;
    /** Worker secret, optional. Lets the Jev decision model rank which tasks matter (`GET /api/important`); without it a fixed rule does. */
    JEVMODEL_API_KEY?: string;
    /** Injected at runtime by the OAuth provider wrapper. */
    OAUTH_PROVIDER: import("@cloudflare/workers-oauth-provider").OAuthHelpers;
  }
}
