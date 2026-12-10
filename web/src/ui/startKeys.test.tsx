import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { quickDates } from "../lib/when";
import { garden, main, renderAt, sentBodies, stubApi, task, today } from "./testApi";

const quick = quickDates(today);

describe("s 1 to s 4 and s 0", () => {
  it("set the highlighted task's start date to a quick choice, or clear it, with Undo", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    const sent = () => sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`);

    await userEvent.keyboard("js2");
    await waitFor(() => expect(sent()).toEqual([{ startDate: quick.tomorrow }]));
    const toast = screen.getByRole("status");
    await waitFor(() => expect(toast.textContent).toContain("Start “Weed the beds”"));
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent().at(-1)).toEqual({ startDate: null }));

    for (const [key, date] of [["1", quick.today], ["3", quick.weekend], ["4", quick.nextWeek]] as const) {
      await userEvent.keyboard(`s${key}`);
      await waitFor(() => expect(sent().at(-1)).toEqual({ startDate: date }));
    }
    await userEvent.keyboard("s0");
    await waitFor(() => expect(sent().at(-1)).toEqual({ startDate: null }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Cleared the start date of “Weed the beds”"));
  });
});

describe("o with the panel open", () => {
  it("closes it, and opens it again", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    await userEvent.keyboard("jo");
    await screen.findByRole("complementary", { name: "Task details" });
    await userEvent.keyboard("o");
    await waitFor(() => expect(screen.queryByRole("complementary", { name: "Task details" })).toBeNull());
    await userEvent.keyboard("o");
    await screen.findByRole("complementary", { name: "Task details" });
  });
});
