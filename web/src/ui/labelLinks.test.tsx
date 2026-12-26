import { waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { labelSearchHref } from "../lib/labelSearch";
import { garden, main, renderAt, stubApi, task } from "./testApi";

describe("Label chips", () => {
  it("open the search for the label, from a list, without opening the task", async () => {
    stubApi([
      task({ title: "Buy stamps", listId: garden.id, labels: ["errand"] }),
      task({ title: "Water the beans", listId: garden.id }),
    ]);
    const { href } = renderAt(`/list/${garden.id}`);
    await userEvent.click(await main().findByRole("link", { name: "errand" }));
    expect(href()).toBe("/search?q=%23errand");
    const field = await main().findByRole("searchbox", { name: "Search" });
    expect((field as HTMLInputElement).value).toBe("#errand");
    expect(document.activeElement).not.toBe(field);
    await waitFor(() => expect(main().queryByText("Water the beans")).toBeNull());
    expect(main().getByText("Buy stamps")).toBeTruthy();
  });

  it("open the search from the task panel", async () => {
    const stamps = task({ title: "Buy stamps", listId: garden.id, labels: ["errand"] });
    stubApi([stamps]);
    const { href } = renderAt(`/list/${garden.id}?task=${stamps.id}`);
    const remove = await within(document.body).findByRole("button", { name: "Remove label errand" });
    await userEvent.click(within(remove.closest("li")!).getByRole("link", { name: "errand" }));
    expect(href()).toBe("/search?q=%23errand");
  });

  it("quotes a name the query can't take bare", () => {
    const query = (name: string) => decodeURIComponent(labelSearchHref(name).split("q=")[1]!);
    expect(query("waitingOn")).toBe("#waitingOn");
    expect(query("deep work")).toBe('label:"deep work"');
    expect(query("a*b")).toBe('label:"a*b"');
    expect(query('6" pipe')).toBe(`label:'6" pipe'`);
  });
});
