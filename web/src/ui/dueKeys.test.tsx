import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { quickDates } from "../lib/when";
import { splitIn, zonedToUtc } from "../lib/dates";
import { addDays, garden, main, renderAt, sentBodies, stubApi, task, today } from "./testApi";

const tz = "Australia/Sydney";
const quick = quickDates(today);

describe("d 1 to d 4 and d 0", () => {
  it("set the highlighted task's due date to a quick choice, or clear it, with Undo", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    const sent = () => sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`);

    await userEvent.keyboard("jd2");
    await waitFor(() => expect(sent()).toEqual([{ dueDate: quick.tomorrow, dueAt: null }]));
    const toast = screen.getByRole("status");
    await waitFor(() => expect(toast.textContent).toContain("Due “Weed the beds” Tomorrow"));
    await userEvent.click(within(toast).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(sent().at(-1)).toEqual({ dueDate: null, dueAt: null }));

    for (const [key, date] of [["1", quick.today], ["3", quick.weekend], ["4", quick.nextWeek]] as const) {
      await userEvent.keyboard(`d${key}`);
      await waitFor(() => expect(sent().at(-1)).toEqual({ dueDate: date, dueAt: null }));
    }
    await userEvent.keyboard("d0");
    await waitFor(() => expect(sent().at(-1)).toEqual({ dueDate: null, dueAt: null }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Cleared the due date of “Weed the beds”"));
  });

  it("keep a due time", async () => {
    const dueAt = zonedToUtc(today, "09:30", tz);
    const call = task({ title: "Call Sam", listId: garden.id, dueAt });
    const fetchMock = stubApi([call]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Call Sam");
    await userEvent.keyboard("jd2");
    await waitFor(() => expect(sentBodies(fetchMock, "PATCH", `/api/tasks/${call.id}`)).toEqual([{ dueDate: null, dueAt: zonedToUtc(quick.tomorrow, splitIn(dueAt, tz).time!, tz) }]));
  });

  it("send nothing when the due date is already that day", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id, dueDate: quick.tomorrow });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    await userEvent.keyboard("jd2");
    await new Promise((r) => setTimeout(r, 50));
    expect(sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`)).toEqual([]);
  });
});

describe("the Due field's numbered choices", () => {
  it("show 1 to 4, and those keys pick one while focus is on a choice", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id, dueDate: addDays(today, 20) });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}?task=${weed.id}`);
    const p = within(await screen.findByRole("complementary", { name: "Task details" }));
    await userEvent.click(await p.findByRole("button", { name: "Change due date" }));
    const due = within(p.getByRole("group", { name: "Due" }));
    const todayButton = due.getByRole("button", { name: "Due: Today" });
    expect(todayButton.getAttribute("aria-keyshortcuts")).toBe("1");
    expect(todayButton.textContent).toBe("1Today");
    todayButton.focus();
    await userEvent.keyboard("3");
    await waitFor(() => expect(sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`)).toEqual([{ dueDate: quick.weekend, dueAt: null }]));
  });
});

describe("the hint after d or s", () => {
  it("shows the options after a pause, and Escape cancels the chord", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");

    await userEvent.keyboard("jd");
    expect(screen.queryByRole("group", { name: "Due date keys" })).toBeNull();
    const hint = await screen.findByRole("group", { name: "Due date keys" }, { timeout: 2000 });
    expect(hint.textContent).toContain("Due tomorrow");

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("group", { name: "Due date keys" })).toBeNull());
    await userEvent.keyboard("2");
    expect(sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`)).toEqual([]);
  });

  it("still completes the chord while it shows", async () => {
    const weed = task({ title: "Weed the beds", listId: garden.id });
    const fetchMock = stubApi([weed]);
    renderAt(`/list/${garden.id}`);
    await main().findByText("Weed the beds");
    await userEvent.keyboard("js");
    await screen.findByRole("group", { name: "Start date keys" }, { timeout: 2000 });
    await userEvent.keyboard("1");
    await waitFor(() => expect(sentBodies(fetchMock, "PATCH", `/api/tasks/${weed.id}`)).toHaveLength(1));
    expect(screen.queryByRole("group", { name: "Start date keys" })).toBeNull();
  });
});
