import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { version } from "../scripts/version.mjs";

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version()) },
  server: { proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787" } },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    // Node 25+ ships its own localStorage, which shadows jsdom's unless disabled.
    execArgv: ["--no-experimental-webstorage"],
  },
});
