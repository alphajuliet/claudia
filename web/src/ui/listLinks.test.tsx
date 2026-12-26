import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { garden, inbox, main, renderAt, stubApi, task, today } from "./testApi";

describe("List names", () => {
  it("go to the list from a view's group title", async () => {
    stubApi([task({ title: "Weed", listId: garden.id, dueDate: today })]);
    const { href } = renderAt("/today");
    await userEvent.click(await main().findByRole("link", { name: "Garden" }));
    expect(href()).toBe(`/list/${garden.id}`);
  });

  it("go to the list from a task's row, without opening the task", async () => {
    stubApi([task({ title: "Weed", listId: garden.id })]);
    const { href } = renderAt("/search?q=weed&group=none");
    await userEvent.click(await main().findByRole("link", { name: "Garden" }));
    expect(href()).toBe(`/list/${garden.id}`);
  });

  it("go to the Inbox at its own address", async () => {
    stubApi([task({ title: "Weed", listId: inbox.id })]);
    const { href } = renderAt("/search?q=weed");
    await userEvent.click(await main().findByRole("link", { name: inbox.name }));
    expect(href()).toBe("/inbox");
  });
});
