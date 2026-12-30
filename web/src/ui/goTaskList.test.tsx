import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errands, garden, inbox, main, renderAt, stubApi, task } from "./testApi";

const row = (title: string) => main().getByText(title).closest("li")!;

function nextView() {
  const tasks = [
    task({ title: "Buy stamps", listId: errands.id, labels: ["next"] }),
    task({ title: "Plant tomatoes", listId: garden.id }),
    task({ title: "Weed the beds", listId: garden.id, labels: ["next"] }),
  ];
  stubApi(tasks);
  return { tasks, ...renderAt("/next") };
}

describe("G: go to the task's list", () => {
  it("opens the highlighted task's list with that task highlighted", async () => {
    const { href } = nextView();
    await main().findByText("Weed the beds");
    await userEvent.keyboard("j");
    expect(document.activeElement).toBe(row("Weed the beds"));
    await userEvent.keyboard("{Shift>}G{/Shift}");
    expect(href()).toBe(`/list/${garden.id}`);
    expect(await main().findByText("Plant tomatoes")).toBeTruthy();
    expect(row("Weed the beds").classList).toContain("highlighted");
    expect(row("Plant tomatoes").classList).not.toContain("highlighted");
    expect(document.activeElement).toBe(row("Weed the beds"));
  });

  it("goes with the panel open, and the task stays open", async () => {
    const { tasks, href } = nextView();
    await main().findByText("Weed the beds");
    await userEvent.keyboard("j{Enter}");
    await screen.findByRole("textbox", { name: "Title" });
    row("Weed the beds").focus();
    await userEvent.keyboard("{Shift>}G{/Shift}");
    expect(href()).toBe(`/list/${garden.id}?task=${tasks[2]!.id}`);
    expect(await main().findByText("Plant tomatoes")).toBeTruthy();
    expect(row("Weed the beds").classList).toContain("highlighted");
  });

  it("does nothing on the task's own list", async () => {
    stubApi([task({ title: "Weed the beds", listId: garden.id })]);
    const { href } = renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    await userEvent.keyboard("{Shift>}G{/Shift}");
    expect(href()).toBe(`/list/${garden.id}`);
  });
});

describe("the panel's Open list button", () => {
  afterEach(() => vi.unstubAllGlobals());
  const button = () => screen.findByRole("button", { name: "Open list" });

  it("opens the task's list with the task highlighted and still open", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id, labels: ["next"] });
    stubApi([weed, task({ title: "Plant tomatoes", listId: garden.id })]);
    const { href } = renderAt(`/next?task=${weed.id}`);
    await userEvent.click(await button());
    expect(href()).toBe(`/list/${garden.id}?task=${weed.id}`);
    expect(await main().findByText("Plant tomatoes")).toBeTruthy();
    expect(row("Weed the beds").classList).toContain("highlighted");
    expect(document.activeElement).toBe(row("Weed the beds"));
  });

  it("closes the panel where it's a sheet over the list", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      media: query, matches: query === "(max-width: 699.98px)" || query === "(pointer: coarse)", addEventListener() {}, removeEventListener() {},
    }));
    const weed = task({ title: "Weed the beds", listId: garden.id, labels: ["next"] });
    stubApi([weed, task({ title: "Plant tomatoes", listId: garden.id })]);
    const { href } = renderAt(`/next?task=${weed.id}`);
    await userEvent.click(await button());
    expect(href()).toBe(`/list/${garden.id}`);
    expect(await main().findByText("Plant tomatoes")).toBeTruthy();
    expect(screen.queryByRole("complementary", { name: "Task details" })).toBeNull();
    expect(row("Weed the beds").classList).toContain("highlighted");
  });

  it("opens the Inbox at its own address", async () => {
    const weed = task({ title: "Weed the beds", listId: inbox.id, labels: ["next"] });
    stubApi([weed]);
    const { href } = renderAt(`/next?task=${weed.id}`);
    await userEvent.click(await button());
    expect(href()).toBe(`/inbox?task=${weed.id}`);
    await waitFor(() => expect(row("Weed the beds").classList).toContain("highlighted"));
  });

  it("isn't there on the task's own list", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    const old = task({ title: "Sort the post", listId: inbox.id });
    stubApi([weed, old]);
    const view = renderAt(`/list/${garden.id}?task=${weed.id}`);
    await screen.findByRole("combobox", { name: "List" });
    expect(screen.queryByRole("button", { name: "Open list" })).toBeNull();
    view.unmount();
    renderAt(`/inbox?task=${old.id}`);
    await screen.findByRole("combobox", { name: "List" });
    expect(screen.queryByRole("button", { name: "Open list" })).toBeNull();
  });
});
