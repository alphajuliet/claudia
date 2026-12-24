import { useEffect } from "react";
import { useSetSetting, useSettings } from "../data/queries";
import { DashboardSettings } from "./DashboardSettings";
import { LabelsScreen } from "./LabelsScreen";
import { COLOUR_CHOICES, COLOUR_SETTING, DEFAULT_COLOUR, THEME_CHOICES, applyColour, isColour, savedColour, useTheme, type Colour } from "./theme";
import { ShakeToUndoSetting } from "./shakeToUndo";
import { useToast } from "./Toast";

/** The colour preset: the saved setting once it loads (what every device shows), else the one last shown here. */
export function useColour(): [Colour, (colour: Colour) => void] {
  const settings = useSettings().data;
  const set = useSetSetting();
  const toast = useToast();
  const stored = settings?.[COLOUR_SETTING];
  const colour = isColour(stored) ? stored : settings ? DEFAULT_COLOUR : savedColour();
  return [colour, (next) => set.mutate({ key: COLOUR_SETTING, value: next }, { onError: () => toast.show({ message: "Couldn't save the colour.", error: true }) })];
}

/** Shows the saved colour on the page, whichever screen is open. */
export function ColourSync() {
  const [colour] = useColour();
  useEffect(() => applyColour(colour), [colour]);
  return null;
}

/** Settings, in sections on one page: Appearance (light or dark, and the colour preset), Dashboard, then Labels. */
export function SettingsScreen() {
  const [theme, setTheme] = useTheme();
  const [colour, setColour] = useColour();
  return (
    <div className="settings-screen">
      <header className="screen-header">
        <h1>Settings</h1>
      </header>
      <section className="settings-section" aria-labelledby="settings-appearance">
        <h2 id="settings-appearance">Appearance</h2>
        <div className="settings-row">
          <span className="settings-name">Theme</span>
          <div className="segmented theme-switch" role="group" aria-label="Theme">
            {THEME_CHOICES.map((t) => (
              <button key={t.id} type="button" aria-pressed={theme === t.id} onClick={() => setTheme(t.id)}>
                {t.name}
              </button>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <span className="settings-name">Colour</span>
          <div className="segmented colour-switch" role="group" aria-label="Colour">
            {COLOUR_CHOICES.map((c) => (
              <button key={c.id} type="button" aria-pressed={colour === c.id} onClick={() => setColour(c.id)}>
                <span className="colour-swatch" style={{ background: c.swatch }} aria-hidden="true" />
                {c.name}
              </button>
            ))}
          </div>
        </div>
        <ShakeToUndoSetting />
      </section>
      <DashboardSettings />
      <LabelsScreen />
    </div>
  );
}
