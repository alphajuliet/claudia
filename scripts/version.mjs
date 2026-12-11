// The release version: 1.0.<yyyymmddhhmm>, the UTC time of the HEAD commit (so a git tag made after committing
// matches what the build shows). Falls back to now outside a git checkout. Prints it when run directly.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function version() {
  let date = new Date();
  try {
    const t = Number(execFileSync("git", ["log", "-1", "--format=%ct"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim());
    if (Number.isFinite(t) && t > 0) date = new Date(t * 1000);
  } catch {
    // not a git checkout
  }
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${date.getUTCFullYear()}${p(date.getUTCMonth() + 1)}${p(date.getUTCDate())}${p(date.getUTCHours())}${p(date.getUTCMinutes())}`;
  return `1.0.${stamp}`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(version());
