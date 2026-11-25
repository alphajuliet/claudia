import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "@claudia/shared";
import { garden, main, renderAt, sentBodies, stubApi, task } from "./testApi";

// n d (duplicate), n v (paste subtasks) and e c (reopen subtasks) on the highlighted task.

const posts = (fetchMock: ReturnType<typeof stubApi>, end: string) =>
  fetchMock.mock.calls.filter(([p, init]) => init?.method === "POST" && String(p).endsWith(end)).map(([p]) => String(p));
const deletes = (fetchMock: ReturnType<typeof stubApi>) => fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE").map(([p]) => String(p));
const titles = () => main().getAllByRole("listitem").map((li) => li.querySelector(".task-title")?.textContent);

async function list(tasks: Task[]) {
  const fetchMock = stubApi(tasks);
  const view = renderAt(`/list/${garden.id}`);
  await main().findByText(tasks[0]!.title);
  return { fetchMock, ...view };
}

afterEach(() => vi.unstubAllGlobals());

describe("n d", () => {
  it("duplicates the highlighted task with its open subtasks, just below it, with Undo", async () => {
    const pack = task({ title: "Pack", listId: garden.id });
    const bag = task({ title: "Bag", listId: garden.id, parentId: pack.id });
    const after = task({ title: "After", listId: garden.id });
    const { fetchMock } = await list([pack, bag, after]);
    await userEvent.keyboard("nd");
    expect(await screen.findByText("Duplicated “Pack” with 1 subtask")).toBeTruthy();
    expect(posts(fetchMock, "/duplicate")).toEqual([`/api/tasks/${pack.id}/duplicate`]);
    await waitFor(() => expect(titles()).toEqual(["Pack", "Bag", "Pack", "Bag", "After"]));

    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(deletes(fetchMock)).toHaveLength(1));
    await waitFor(() => expect(titles()).toEqual(["Pack", "Bag", "After"]));
  });

  it("leaves a heading alone", async () => {
    const heading = task({ title: "Section", listId: garden.id, kind: "heading" });
    const { fetchMock } = await list([heading, task({ title: "Under", listId: garden.id })]);
    await userEvent.keyboard("nd");
    await new Promise((r) => setTimeout(r, 20));
    expect(posts(fetchMock, "/duplicate")).toEqual([]);
  });
});

describe("n v", () => {
  it("adds the lines typed into the box as subtasks with ⌘Enter, and says how many", async () => {
    const parent = task({ title: "Trip", listId: garden.id });
    const { fetchMock } = await list([parent]);
    await userEvent.keyboard("nv");
    const dialog = await screen.findByRole("dialog", { name: "Subtasks of “Trip”" });
    const box = within(dialog).getByRole("textbox", { name: "Subtasks, one per line" });
    await waitFor(() => expect(document.activeElement).toBe(box));
    await userEvent.type(box, "- Passport #travel{Enter}{Enter}- Tickets");
    expect(within(dialog).getByText("2 subtasks")).toBeTruthy();
    await userEvent.keyboard("{Meta>}{Enter}{/Meta}");

    expect(sentBodies(fetchMock, "POST", `/api/tasks/${parent.id}/subtasks`)).toEqual([{ text: "- Passport #travel\n\n- Tickets" }]);
    expect(await screen.findByText("Added 2 subtasks to “Trip”")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(titles()).toEqual(["Trip", "Passport", "Tickets"]));
  });

  it("fills the box from the clipboard when it can, and Escape closes it without adding", async () => {
    vi.stubGlobal("navigator", Object.assign(Object.create(navigator), { clipboard: { readText: () => Promise.resolve("One\nTwo\nThree") } }));
    const parent = task({ title: "Trip", listId: garden.id });
    const { fetchMock } = await list([parent]);
    await userEvent.keyboard("nv");
    const box = await screen.findByRole("textbox", { name: "Subtasks, one per line" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe("One\nTwo\nThree"));
    expect(screen.getByText("3 subtasks")).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(sentBodies(fetchMock, "POST", `/api/tasks/${parent.id}/subtasks`)).toEqual([]);
  });

  it("can't add nothing", async () => {
    await list([task({ title: "Trip", listId: garden.id })]);
    await userEvent.keyboard("nv");
    const dialog = await screen.findByRole("dialog");
    expect((within(dialog).getByRole("button", { name: "Add" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("e c", () => {
  it("marks the highlighted task's completed subtasks not completed", async () => {
    const parent = task({ title: "Checklist", listId: garden.id });
    const done = "2026-11-01T00:00:00.000Z";
    const { fetchMock } = await list([
      parent,
      task({ title: "A", listId: garden.id, parentId: parent.id, completedAt: done }),
      task({ title: "B", listId: garden.id, parentId: parent.id, completedAt: done }),
    ]);
    await userEvent.keyboard("ec");
    expect(await screen.findByText("Marked 2 subtasks not completed")).toBeTruthy();
    expect(posts(fetchMock, "/reopen-subtasks")).toEqual([`/api/tasks/${parent.id}/reopen-subtasks`]);
    await waitFor(() => expect(titles()).toEqual(["Checklist", "A", "B"]));
  });

  it("says so when there are none", async () => {
    await list([task({ title: "Checklist", listId: garden.id })]);
    await userEvent.keyboard("ec");
    expect(await screen.findByText("No completed subtasks")).toBeTruthy();
  });
});
