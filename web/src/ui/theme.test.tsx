import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { applyTheme, savedTheme } from "./theme";
import { renderAt, sentBodies, stubApi } from "./testApi";

afterEach(() => applyTheme("system"));

describe("theme", () => {
  it("points the theme-color metas at the chosen theme, and each back at its own scheme for System", () => {
    const metas = (["light", "dark"] as const).map((scheme) => {
      const meta = document.createElement("meta");
      meta.name = "theme-color";
      meta.media = `(prefers-color-scheme: ${scheme})`;
      document.head.append(meta);
      return meta;
    });
    try {
      applyTheme("dark");
      expect(metas.map((m) => m.content)).toEqual(["#1b1c1f", "#1b1c1f"]);
      applyTheme("light");
      expect(metas.map((m) => m.content)).toEqual(["#ffffff", "#ffffff"]);
      applyTheme("system");
      expect(metas.map((m) => m.content)).toEqual(["#ffffff", "#1b1c1f"]);
    } finally {
      metas.forEach((m) => m.remove());
    }
  });

  it("saves light and dark, and System forgets the choice", () => {
    expect(savedTheme()).toBe("system");
    applyTheme("dark");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("claudia.theme")).toBe("dark");
    expect(savedTheme()).toBe("dark");
    applyTheme("system");
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem("claudia.theme")).toBeNull();
  });

  it("switches in Settings and shows the saved choice", async () => {
    localStorage.setItem("claudia.theme", "light");
    stubApi([]);
    renderAt("/settings");
    const group = within(await screen.findByRole("group", { name: "Theme" }));
    expect(group.getByRole("button", { name: "Light" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(group.getByRole("button", { name: "Dark" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(group.getByRole("button", { name: "Dark" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.click(group.getByRole("button", { name: "System" }));
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem("claudia.theme")).toBeNull();
  });

  it("is gone from the sidebar", async () => {
    stubApi([]);
    renderAt("/inbox");
    await screen.findByRole("link", { name: "Settings" });
    expect(screen.queryByRole("group", { name: "Theme" })).toBeNull();
  });
});

describe("colour presets", () => {
  afterEach(() => { localStorage.removeItem("claudia.colour"); delete document.documentElement.dataset.colour; });

  it("show the saved setting, and choosing one saves it for every device", async () => {
    const fetchMock = stubApi([], { settings: { colourTheme: "green" } });
    renderAt("/settings");
    const group = within(await screen.findByRole("group", { name: "Colour" }));
    await waitFor(() => expect(group.getByRole("button", { name: "Green" }).getAttribute("aria-pressed")).toBe("true"));
    expect(document.documentElement.dataset.colour).toBe("green");
    await userEvent.click(group.getByRole("button", { name: "Purple" }));
    await waitFor(() => expect(sentBodies(fetchMock, "PUT", "/api/settings/colourTheme")).toEqual([{ value: "purple" }]));
    expect(document.documentElement.dataset.colour).toBe("purple");
    expect(localStorage.getItem("claudia.colour")).toBe("purple");
  });

  it("default to blue when nothing is saved", async () => {
    stubApi([]);
    renderAt("/settings");
    const group = within(await screen.findByRole("group", { name: "Colour" }));
    await waitFor(() => expect(group.getByRole("button", { name: "Blue" }).getAttribute("aria-pressed")).toBe("true"));
    expect(document.documentElement.dataset.colour).toBe("blue");
  });
});
