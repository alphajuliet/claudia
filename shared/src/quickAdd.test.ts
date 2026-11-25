import { describe, expect, it } from "vitest";
import { parseLines, parseQuickAdd } from "./quickAdd";

describe("parseQuickAdd", () => {
  it("takes #labels out of the title", () => {
    expect(parseQuickAdd("Call Sam #next #home-phone")).toEqual({ title: "Call Sam", labels: ["next", "home-phone"] });
    expect(parseQuickAdd("#wip Fix the gate #waiting_on")).toEqual({ title: "Fix the gate", labels: ["wip", "waiting_on"] });
  });

  it("collapses and trims whitespace", () => {
    expect(parseQuickAdd("  Buy   #shop  milk  ")).toEqual({ title: "Buy milk", labels: ["shop"] });
  });

  it("drops repeated labels ignoring case, keeping the first spelling", () => {
    expect(parseQuickAdd("Plan #Next trip #next #NEXT")).toEqual({ title: "Plan trip", labels: ["Next"] });
  });

  it("leaves a lone # and # inside a word in the title", () => {
    expect(parseQuickAdd("Fix bug # in C#")).toEqual({ title: "Fix bug # in C#", labels: [] });
    expect(parseQuickAdd("Ticket a#b")).toEqual({ title: "Ticket a#b", labels: [] });
  });

  it("leaves a # word with other characters in the title", () => {
    expect(parseQuickAdd("Room #4.2 booked")).toEqual({ title: "Room #4.2 booked", labels: [] });
  });

  it("uses the text as is when only labels are left", () => {
    expect(parseQuickAdd(" #next ")).toEqual({ title: "#next", labels: [] });
    expect(parseQuickAdd("#a  #b")).toEqual({ title: "#a  #b", labels: [] });
  });

  it("handles plain text and empty input", () => {
    expect(parseQuickAdd("Water the plants")).toEqual({ title: "Water the plants", labels: [] });
    expect(parseQuickAdd("   ")).toEqual({ title: "", labels: [] });
  });
});

describe("parseLines", () => {
  it("makes a task of each non-blank line, with its #labels", () => {
    expect(parseLines("Passport #travel\n\n  Tickets  \r\nCharger #next #travel\n")).toEqual([
      { title: "Passport", labels: ["travel"] },
      { title: "Tickets", labels: [] },
      { title: "Charger", labels: ["next", "travel"] },
    ]);
  });

  it("drops list markers and checkboxes from the start of a line", () => {
    expect(parseLines("- One\n* Two\n• Three\n+ Four\n1. Five\n2) Six\n- [ ] Seven\n- [x] Eight\n[ ] Nine\n\t-  Ten").map((t) => t.title)).toEqual([
      "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
    ]);
  });

  it("keeps a marker that is the whole line, and one not followed by a space", () => {
    expect(parseLines("-\n-5 degrees\n2026. A year").map((t) => t.title)).toEqual(["-", "-5 degrees", "A year"]);
  });

  it("gives nothing for blank text", () => {
    expect(parseLines(" \n\t\n")).toEqual([]);
  });
});
