import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { addDays, garden, inbox, json, main, projects, renderAt, stubApi, task, today } from "./testApi";

const section = (name: string) => within(main().getByRole("region", { name }));
const titles = (name: string) => section(name).queryAllByRole("button", { name: /^[A-Z].*/ }).filter((b) => b.classList.contains("task-title")).map((b) => b.textContent);

async function open(tasks: ReturnType<typeof task>[], opts: Parameters<typeof stubApi>[1] = {}) {
  const fetchMock = stubApi(tasks, { lists: [inbox, garden, projects], ...opts });
  const view = renderAt("/dashboard");
  await main().findAllByText(/^Nothing|Weed|Dig/);
  await waitFor(() => expect(main().queryByText("Loading…")).toBeNull());
  return { fetchMock, ...view };
}

describe("the dashboard", () => {
  it("shows the date, and each section's tasks with their list", async () => {
    await open([
      task({ title: "Draft plan", listId: projects.id, labels: ["wip"] }),
      task({ title: "Weed", listId: garden.id, dueDate: today }),
      task({ title: "Dig", listId: garden.id, dueDate: addDays(today, 3) }),
      task({ title: "Sam's reply", listId: projects.id, labels: ["waitingOn"], createdAt: new Date(Date.now() - 12 * 86_400_000).toISOString() }),
      task({ title: "Council permit", listId: garden.id, labels: ["blocked"], createdAt: new Date(Date.now() - 2 * 86_400_000).toISOString() }),
      task({ title: "Far off", listId: garden.id, dueDate: addDays(today, 4) }),
    ]);
    expect(main().getByRole("heading", { level: 1 }).textContent).toMatch(/^[A-Z][a-z]+day \d{1,2} [A-Z][a-z]+$/);
    expect(titles("WIP")).toEqual(["Draft plan"]);
    expect(titles("Overdue and today")).toEqual(["Weed"]);
    expect(titles("Next 3 days")).toEqual(["Dig"]);
    // Blocked tasks wait too, oldest first.
    expect(titles("Waiting")).toEqual(["Sam's reply", "Council permit"]);
    expect(section("WIP").getByText("Projects")).toBeTruthy();
    expect(section("Waiting").getByText("12d · Projects")).toBeTruthy();
    expect(main().queryByText("Far off")).toBeNull();
  });

  it("shows a task in the first section it fits, but counts it for its view", async () => {
    await open([task({ title: "Weed", listId: garden.id, labels: ["wip"], dueDate: today })]);
    expect(titles("WIP")).toEqual(["Weed"]);
    expect(section("Overdue and today").getByText("Nothing overdue")).toBeTruthy();
    expect(main().getByRole("link", { name: "1 WIP" }).getAttribute("href")).toBe("/wip");
    expect(main().getByRole("link", { name: "1 Today" }).getAttribute("href")).toBe("/today");
  });

  it("marks WIP over the limit in each context, and shows all of it", async () => {
    await open([
      ...[1, 2, 3, 4].map((n) => task({ title: `Weed ${n}`, listId: garden.id, labels: ["wip"] })),
      task({ title: "Draft", listId: projects.id, labels: ["wip"] }),
    ]);
    expect(titles("WIP")).toHaveLength(5);
    const aside = section("WIP").getByText(/^Work/).parentElement!;
    expect(aside.textContent).toBe("Work 1/3Personal 4/3Home 0/3");
    expect(section("WIP").getByText("4/3").classList.contains("wip-over")).toBe(true);
    expect(section("WIP").getByText("1/3").classList.contains("wip-over")).toBe(false);
  });

  it("links Waiting's extra tasks to the search for waiting and blocked tasks", async () => {
    await open([1, 2, 3, 4, 5, 6].map((n) => task({ title: `Weed ${n}`, listId: garden.id, labels: [n % 2 ? "waitingOn" : "blocked"] })));
    expect(titles("Waiting")).toHaveLength(5);
    expect(section("Waiting").getByRole("link", { name: "1 more" }).getAttribute("href")).toBe(`/search?q=${encodeURIComponent("#waitingOn OR #blocked")}`);
  });

  it("puts Waiting before Next 3 days", async () => {
    await open([task({ title: "Dig", listId: garden.id, dueDate: addDays(today, 2) })]);
    const headings = main().getAllByRole("region").map((r) => r.getAttribute("aria-label") ?? r.querySelector("h2")?.textContent);
    expect(headings.indexOf("Waiting")).toBeLessThan(headings.indexOf("Next 3 days"));
  });

  it("charts open tasks by status, each bar opening its search", async () => {
    await open([
      task({ title: "Weed", listId: garden.id, labels: ["next"] }),
      task({ title: "Dig", listId: garden.id, labels: ["next"] }),
      task({ title: "Draft", listId: projects.id, labels: ["wip"] }),
      task({ title: "Plain", listId: garden.id }),
    ], { labels: [{ name: "next", color: null, status: true }, { name: "wip", color: null, status: true }, "errand"] });
    const chart = within(await main().findByRole("region", { name: "By status" }));
    expect(chart.getAllByRole("link").map((l) => [l.textContent, l.getAttribute("href")])).toEqual([
      ["next2", "/search?q=%23next"], ["wip1", "/search?q=%23wip"], ["No status1", "/search?q=-has%3Astatus"],
    ]);
  });

  it("has no chart without status labels", async () => {
    await open([task({ title: "Weed", listId: garden.id })]);
    expect(main().queryByRole("region", { name: "By status" })).toBeNull();
  });

  it("caps long sections, with a link to the view", async () => {
    await open([1, 2, 3, 4, 5, 6, 7].map((n) => task({ title: `Weed ${n}`, listId: garden.id, dueDate: today })));
    expect(titles("Overdue and today")).toHaveLength(5);
    expect(section("Overdue and today").getByRole("link", { name: "2 more" }).getAttribute("href")).toBe("/today");
  });

  it("expands Next 3 days in place", async () => {
    await open([1, 2, 3, 4, 5, 6].map((n) => task({ title: `Dig ${n}`, listId: garden.id, dueDate: addDays(today, 2) })));
    expect(titles("Next 3 days")).toHaveLength(5);
    await userEvent.click(section("Next 3 days").getByRole("button", { name: "1 more" }));
    expect(titles("Next 3 days")).toHaveLength(6);
    expect(section("Next 3 days").queryByRole("button", { name: "1 more" })).toBeNull();
  });

  it("shows every context whichever one the sidebar is narrowed to", async () => {
    localStorage.setItem("claudia.context", "work");
    await open([
      task({ title: "Weed", listId: garden.id, labels: ["wip"] }),
      task({ title: "Draft", listId: projects.id, labels: ["wip"] }),
    ]);
    expect(titles("WIP").sort()).toEqual(["Draft", "Weed"]);
    expect(titles("Work")).toEqual(["Draft"]);
    expect(titles("Personal")).toEqual(["Weed"]);
  });

  describe("the focus areas", () => {
    it("has a block each for Work, Personal and Home, with the tasks that matter most", async () => {
      await open([
        task({ title: "Draft plan", listId: projects.id, labels: ["next"] }),
        task({ title: "Urgent report", listId: projects.id, priority: "high", dueDate: today }),
        task({ title: "Weed", listId: garden.id, dueDate: today }),
        task({ title: "Someday idea", listId: garden.id, labels: ["someday"] }),
      ]);
      expect(titles("Work")).toEqual(["Urgent report", "Draft plan"]);
      expect(titles("Personal")).toEqual(["Weed"]);
      expect(section("Home").getByText("Nothing needs attention")).toBeTruthy();
    });

    it("limits each block to five, and still lists everything due under Overdue and today", async () => {
      await open([1, 2, 3, 4, 5, 6, 7].map((n) => task({ title: `Weed ${n}`, listId: garden.id, dueDate: today })));
      expect(titles("Personal")).toHaveLength(5);
      expect(titles("Overdue and today")).toHaveLength(5);
      expect(section("Overdue and today").getByRole("link", { name: "2 more" })).toBeTruthy();
    });

    it("says when the tasks were ranked by the fixed rule, and not when Jev ranked them", async () => {
      await open([task({ title: "Weed", listId: garden.id, dueDate: today })]);
      expect(section("Personal").getByText("by rule").getAttribute("title")).toMatch(/no Jev key/);
    });

    it("says so when Jev couldn't be reached", async () => {
      await open([task({ title: "Weed", listId: garden.id, dueDate: today })], { jev: "unavailable" });
      expect(section("Personal").getByText("by rule").getAttribute("title")).toMatch(/couldn't be reached/);
    });

    it("shows no notice when Jev ranked them", async () => {
      await open([task({ title: "Weed", listId: garden.id, dueDate: today })], { jev: "ok" });
      expect(section("Personal").queryByText("by rule")).toBeNull();
    });

    it("keeps the other sections when one block fails", async () => {
      const fetchMock = stubApi([task({ title: "Weed", listId: garden.id, labels: ["wip"] })], { lists: [inbox, garden, projects] });
      const real = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation((path: string, init?: RequestInit) =>
        String(path).startsWith("/api/important?context=work") ? Promise.resolve(json({ error: { code: "boom", message: "Boom" } }, 500)) : real(path, init));
      renderAt("/dashboard");
      expect(await section("Work").findByRole("alert")).toBeTruthy();
      expect(await section("Personal").findByText("Weed")).toBeTruthy();
      expect(await section("WIP").findByText("Weed")).toBeTruthy();
    });
  });

  describe("quick access", () => {
    it("links to the key views", async () => {
      await open([]);
      const nav = within(main().getByRole("navigation", { name: "Quick access" }));
      expect(nav.getByRole("link", { name: "Today" }).getAttribute("href")).toBe("/today");
      expect(nav.getByRole("link", { name: "Next" }).getAttribute("href")).toBe("/next");
      expect(nav.getByRole("link", { name: "Waiting" }).getAttribute("href")).toBe("/waiting");
    });

    it("opens Today in a focus area", async () => {
      await open([task({ title: "Draft", listId: projects.id, dueDate: today }), task({ title: "Weed", listId: garden.id, dueDate: today })]);
      await userEvent.click(within(main().getByRole("navigation", { name: "Quick access" })).getByRole("link", { name: "Work" }));
      await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Today"));
      expect(main().queryByText("Weed")).toBeNull();
      expect(main().getByText("Draft")).toBeTruthy();
    });
  });

  it("leaves when a task is ticked off", async () => {
    await open([task({ title: "Weed", listId: garden.id, dueDate: today })]);
    await userEvent.click(section("Overdue and today").getByRole("checkbox", { name: "Complete Weed" }));
    await waitFor(() => expect(section("Overdue and today").getByText("Nothing overdue")).toBeTruthy());
    await waitFor(() => expect(section("Personal").getByText("Nothing needs attention")).toBeTruthy());
  });

  it("keeps the other sections when one fails", async () => {
    const fetchMock = stubApi([task({ title: "Weed", listId: garden.id, labels: ["wip"] })], { lists: [inbox, garden, projects] });
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((path: string, init?: RequestInit) =>
      String(path).startsWith("/api/search?") ? Promise.resolve(json({ error: { code: "invalid_query", message: "Boom" } }, 422)) : real(path, init));
    renderAt("/dashboard");
    expect(await section("Waiting").findByRole("alert")).toBeTruthy();
    expect(await section("WIP").findByText("Weed")).toBeTruthy();
  });

  it("doesn't report a failed section as zero", async () => {
    const fetchMock = stubApi([], { lists: [inbox, garden, projects] });
    const real = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((path: string, init?: RequestInit) =>
      String(path).includes("dueBefore") ? Promise.resolve(json({ error: { code: "boom", message: "Boom" } }, 500)) : real(path, init));
    renderAt("/dashboard");
    await section("Overdue and today").findByRole("alert");
    expect(main().getByRole("link", { name: "– Overdue" })).toBeTruthy();
    expect(main().getByRole("link", { name: "– Today" })).toBeTruthy();
  });

  it("moves a repeating task on at once, before the refetch", async () => {
    let release = () => {};
    const holdRefetch = new Promise<void>((resolve) => { release = resolve; });
    const water = task({ title: "Water pots", listId: garden.id, dueDate: today, recurRule: "FREQ=DAILY", recurFrom: "due" });
    stubApi([water], { lists: [inbox, garden, projects], holdRefetch });
    renderAt("/dashboard");
    await userEvent.click(await section("Overdue and today").findByRole("checkbox", { name: "Complete Water pots" }));
    await waitFor(() => expect(titles("Next 3 days")).toEqual(["Water pots"]));
    release();
  });

  it("is reached with g d", async () => {
    stubApi([]);
    const { href } = renderAt("/inbox");
    await userEvent.keyboard("gd");
    await waitFor(() => expect(href()).toBe("/dashboard"));
  });
});
