import { useState } from "react";

export type Theme = "system" | "light" | "dark";

export const THEME_CHOICES: { id: Theme; name: string }[] = [
  { id: "system", name: "System" },
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
];

const KEY = "claudia.theme";

/** The page background of each theme (`--bg` in styles.css), for the browser's and the status bar's colour. */
export const THEME_COLOURS = { light: "#ffffff", dark: "#1b1c1f" } as const;

/** Points the `theme-color` metas at the theme: both at its colour, or for System each at its own scheme's. */
function applyThemeColour(theme: Theme) {
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const own = meta.media.includes("dark") ? THEME_COLOURS.dark : THEME_COLOURS.light;
    meta.content = theme === "system" ? own : THEME_COLOURS[theme];
  }
}

/** The theme saved in this browser; System when none is saved or storage is blocked. */
export function savedTheme(): Theme {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : "system";
  } catch { return "system"; }
}

/**
 * Shows the theme at once (light or dark as `data-theme` on <html>; System removes it, so the stylesheet follows
 * the system) and saves it in this browser. `index.html` applies the saved one before the first paint.
 */
export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") delete root.dataset.theme;
  else root.dataset.theme = theme;
  applyThemeColour(theme);
  try {
    if (theme === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, theme);
  } catch { /* shown, but only until the page reloads */ }
}

export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState(savedTheme);
  return [theme, (next) => {
    applyTheme(next);
    setTheme(next);
  }];
}

/** The colour presets: pastel backgrounds with a stronger colour for headings, outlines and accents (`--h` in styles.css). */
export type Colour = "purple" | "blue" | "green" | "yellow";

export const COLOUR_CHOICES: { id: Colour; name: string; swatch: string }[] = [
  { id: "purple", name: "Purple", swatch: "hsl(265 60% 52%)" },
  { id: "blue", name: "Blue", swatch: "hsl(218 68% 51%)" },
  { id: "green", name: "Green", swatch: "hsl(145 55% 36%)" },
  { id: "yellow", name: "Yellow", swatch: "hsl(42 88% 44%)" },
];

export const DEFAULT_COLOUR: Colour = "blue";
/** The setting that holds the choice, so every device shows the same one. */
export const COLOUR_SETTING = "colourTheme";
const COLOUR_KEY = "claudia.colour";

export const isColour = (v: unknown): v is Colour => COLOUR_CHOICES.some((c) => c.id === v);

/** The colour last shown in this browser (index.html applies it before the first paint); the default when none. */
export function savedColour(): Colour {
  try {
    const value = localStorage.getItem(COLOUR_KEY);
    return isColour(value) ? value : DEFAULT_COLOUR;
  } catch { return DEFAULT_COLOUR; }
}

/** Shows the colour (as `data-colour` on <html>) and remembers it in this browser for the next first paint. */
export function applyColour(colour: Colour) {
  document.documentElement.dataset.colour = colour;
  try { localStorage.setItem(COLOUR_KEY, colour); } catch { /* shown, but only until the page reloads */ }
}
