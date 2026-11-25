import { fireEvent, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { garden, inbox, renderAt, stubApi } from "./testApi";

const topbar = () => document.querySelector(".topbar")!;
const chosen = () => screen.getAllByRole("button", { pressed: true }).map((b) => b.textContent).find((t) => ["All", "Work", "Personal", "Home"].includes(t ?? ""));

/** A finger drag across the title bar by (dx, dy). */
function swipe(dx: number, dy = 0, pointerType = "touch") {
  const base = { pointerType, pointerId: 1, isPrimary: true };
  fireEvent.pointerDown(topbar(), { ...base, clientX: 200, clientY: 20 });
  fireEvent.pointerMove(topbar(), { ...base, clientX: 200 + dx / 2, clientY: 20 + dy / 2 });
  fireEvent.pointerUp(topbar(), { ...base, clientX: 200 + dx, clientY: 20 + dy });
}

describe("swiping the title bar", () => {
  it("moves to the next context on a swipe left and back on a swipe right, naming it", async () => {
    stubApi([], { lists: [inbox, garden] });
    renderAt("/inbox");
    await screen.findByRole("heading", { name: "Inbox" });
    expect(chosen()).toBe("All");
    swipe(-120);
    await waitFor(() => expect(chosen()).toBe("Work"));
    expect((await screen.findByRole("status")).textContent).toContain("Work");
    swipe(-120);
    await waitFor(() => expect(chosen()).toBe("Personal"));
    swipe(120);
    await waitFor(() => expect(chosen()).toBe("Work"));
  });

  it("stops at the ends", async () => {
    stubApi([], { lists: [inbox, garden] });
    renderAt("/inbox");
    await screen.findByRole("heading", { name: "Inbox" });
    swipe(120);
    expect(chosen()).toBe("All");
    for (let i = 0; i < 4; i++) swipe(-120);
    await waitFor(() => expect(chosen()).toBe("Home"));
  });

  it("ignores short or mostly vertical swipes, and the mouse", async () => {
    stubApi([], { lists: [inbox, garden] });
    renderAt("/inbox");
    await screen.findByRole("heading", { name: "Inbox" });
    swipe(-30);
    swipe(-80, 100);
    swipe(-120, 0, "mouse");
    expect(chosen()).toBe("All");
  });
});
