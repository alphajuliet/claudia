import { fireEvent, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { garden, inbox, json, main, projects, renderAt, sentBodies, stubApi, task, today } from "./testApi";

const section = () => within(main().getByRole("region", { name: "Do next" }));
const titles = () => section().queryAllByRole("button", { name: /^[A-Z].*/ }).filter((b) => b.classList.contains("task-title")).map((b) => b.textContent);

async function open(tasks: ReturnType<typeof task>[], opts: Parameters<typeof stubApi>[1] = {}) {
  const fetchMock = stubApi(tasks, { lists: [inbox, garden, projects], ...opts });
  const view = renderAt("/dashboard");
  await main().findAllByText(/^Nothing|Weed|Draft|Urgent/);
  await waitFor(() => expect(main().queryByText("Loading…")).toBeNull());
  return { fetchMock, ...view };
}

describe("the dashboard", () => {
  it("shows the date and one ranked list across every context, with each task's list", async () => {
    await open([
      task({ title: "Draft plan", listId: projects.id, labels: ["next"] }),
      task({ title: "Urgent report", listId: projects.id, priority: "high", dueDate: today }),
      task({ title: "Weed", listId: garden.id, dueDate: today }),
      task({ title: "Someday idea", listId: garden.id, labels: ["someday"] }),
    ]);
    expect(main().getByRole("heading", { level: 1 }).textContent).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+$/);
    expect(titles()).toEqual(["Urgent report", "Weed", "Draft plan"]);
    expect([...section().getAllByRole("link", { name: "Projects" })].map((a) => a.closest(".task-note")!.textContent)).toEqual(["due today · Projects", "Projects"]);
    expect(main().getAllByRole("region")).toHaveLength(1);
  });

  it("limits the list to five", async () => {
    await open([1, 2, 3, 4, 5, 6, 7].map((n) => task({ title: `Weed ${n}`, listId: garden.id, dueDate: today })));
    expect(titles()).toHaveLength(5);
  });

  it("shows every context whichever one the sidebar is narrowed to", async () => {
    localStorage.setItem("claudia.context", "work");
    await open([task({ title: "Draft", listId: projects.id, dueDate: today }), task({ title: "Weed", listId: garden.id, dueDate: today })]);
    expect(titles().sort()).toEqual(["Draft", "Weed"]);
  });

  it("puts no note about the ranking on the list", async () => {
    await open([task({ title: "Weed", listId: garden.id, dueDate: today })]);
    expect(section().queryByText("by rule")).toBeNull();
  });

  it("says which mode the list is for", async () => {
    await open([], { mode: "off" });
    expect(main().getByText("Outside work hours")).toBeTruthy();
  });

  it("says how long time off lasts", async () => {
    await open([], { mode: "away", settings: { dashboard: { awayUntil: "2027-01-05" } } });
    expect(await main().findByText("Time off until 5 January")).toBeTruthy();
  });

  it("links to the work tasks due that the mode leaves out", async () => {
    await open([], { mode: "off", hiddenWorkDue: 2 });
    const link = main().getByRole("link", { name: "2 work tasks due" });
    expect(link.getAttribute("href")).toBe("/search?q=context%3Awork%20due%3A%3C%3Dtoday");
  });

  it("says when nothing needs attention", async () => {
    await open([]);
    expect(section().getByText("Nothing needs attention")).toBeTruthy();
  });

  it("shows an error with a way to retry, if the list fails", async () => {
    const fetchMock = stubApi([], { lists: [inbox, garden, projects] });
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((path: string, init?: RequestInit) =>
      String(path).startsWith("/api/important") ? Promise.resolve(json({ error: { code: "boom", message: "Boom" } }, 500)) : real(path, init));
    renderAt("/dashboard");
    const alert = await section().findByRole("alert");
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("has no other sections, summary or chart", async () => {
    await open([task({ title: "Draft", listId: projects.id, labels: ["wip"], dueDate: today })]);
    for (const name of ["WIP", "Waiting", "Overdue and today", "Next 3 days", "Work", "By status"]) {
      expect(main().queryByRole("region", { name })).toBeNull();
    }
    expect(main().queryByRole("navigation", { name: "Quick access" })).toBeNull();
    expect(main().queryByRole("navigation", { name: "Summary" })).toBeNull();
  });

  describe("the counts line", () => {
    it("links each count to its view", async () => {
      await open([
        task({ title: "Weed", listId: garden.id, dueDate: today }),
        task({ title: "Draft", listId: projects.id, labels: ["wip"] }),
        task({ title: "Sam's reply", listId: projects.id, labels: ["waitingOn"] }),
        task({ title: "Captured", listId: inbox.id }),
      ]);
      const nav = within(await main().findByRole("navigation", { name: "Counts" }));
      expect(nav.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
        ["1 due", "/today"], ["1 in progress", "/wip"], ["1 waiting", "/waiting"], ["1 in Inbox", "/inbox"],
      ]);
    });

    it("leaves out counts of zero, and the line when all are", async () => {
      await open([task({ title: "Draft", listId: projects.id, labels: ["wip"] })]);
      const nav = within(await main().findByRole("navigation", { name: "Counts" }));
      expect(nav.getAllByRole("link").map((l) => l.textContent)).toEqual(["1 in progress"]);
    });

    it("is hidden when everything is zero", async () => {
      await open([]);
      expect(main().queryByRole("navigation", { name: "Counts" })).toBeNull();
    });
  });

  it("shows how long the live tasks have sat, each part linking to its search", async () => {
    const ages = (fresh: number, stale: number, status: string) => [
      { age: "fresh" as const, count: fresh, query: `#${status} updated:>today-7d` },
      { age: "ageing" as const, count: 0, query: `#${status} updated:<=today-7d updated:>today-28d` },
      { age: "stale" as const, count: stale, query: `#${status} updated:<=today-28d` },
    ];
    await open([], { staleness: { statuses: [{ status: "next", ages: ages(3, 0, "next") }, { status: "waitingOn", ages: ages(0, 1, "waitingOn") }] } });
    const strip = within(await main().findByRole("region", { name: "Since last change" }));
    expect(strip.getAllByRole("link").map((l) => [l.getAttribute("aria-label"), l.getAttribute("href")])).toEqual([
      ["Next, under 1 week: 3 tasks", `/search?q=${encodeURIComponent("#next updated:>today-7d")}`],
      ["Waiting, over 4 weeks: 1 task", `/search?q=${encodeURIComponent("#waitingOn updated:<=today-28d")}`],
    ]);
  });

  it("leaves when a task is ticked off", async () => {
    await open([task({ title: "Weed", listId: garden.id, dueDate: today })]);
    await userEvent.click(section().getByRole("checkbox", { name: "Complete Weed" }));
    await waitFor(() => expect(section().getByText("Nothing needs attention")).toBeTruthy());
  });

  it("is reached with g d", async () => {
    stubApi([]);
    const { href } = renderAt("/inbox");
    await userEvent.keyboard("gd");
    await waitFor(() => expect(href()).toBe("/dashboard"));
  });
});

describe("the dashboard settings", () => {
  const saved = (fetchMock: ReturnType<typeof stubApi>) => sentBodies(fetchMock, "PUT", "/api/settings/dashboard").at(-1);

  it("saves the work days, hours, time off and labels, keeping the rest", async () => {
    const fetchMock = stubApi([], { settings: { dashboard: { anytimeLabels: ["call"] } } });
    renderAt("/settings");
    const part = within(await main().findByRole("region", { name: "Dashboard" }));
    await userEvent.click(part.getByRole("button", { name: "Saturday" }));
    await waitFor(() => expect(saved(fetchMock)).toMatchObject({ value: { workDays: [1, 2, 3, 4, 5, 6], anytimeLabels: ["call"] } }));
    fireEvent.change(part.getByLabelText("Away until"), { target: { value: "2027-01-05" } });
    await waitFor(() => expect(saved(fetchMock)).toMatchObject({ value: { awayUntil: "2027-01-05", workDays: [1, 2, 3, 4, 5, 6] } }));
    fireEvent.change(part.getByLabelText("Work starts"), { target: { value: "09:00" } });
    await waitFor(() => expect(saved(fetchMock)).toMatchObject({ value: { workStart: "09:00", workEnd: "18:00" } }));
  });
});
