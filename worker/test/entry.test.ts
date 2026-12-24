import { describe, expect, it } from "vitest";
import * as entry from "../src";

describe("the Worker's entry module", () => {
  // workerd reads each export as a handler and won't start otherwise, which stops `wrangler dev`.
  it("exports only handlers", () => {
    const others = Object.entries(entry).filter(([, value]) => typeof value !== "function" && (typeof value !== "object" || value === null));
    expect(others.map(([name]) => name)).toEqual([]);
  });
});
