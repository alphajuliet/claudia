import { DASHBOARD_SETTING, dashboardSettings, type DashboardSettings as Values } from "@claudia/shared";
import { useLabels, useSetSetting, useSettings } from "../data/queries";
import { useToast } from "./Toast";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** What decides the Dashboard's tasks: work days and hours, time off, and the labels that can be done in work hours. */
export function DashboardSettings() {
  const settings = useSettings().data;
  const labels = useLabels().data ?? [];
  const set = useSetSetting();
  const toast = useToast();
  const value = dashboardSettings(settings?.[DASHBOARD_SETTING]);
  const save = (change: Partial<Values>) =>
    set.mutate({ key: DASHBOARD_SETTING, value: { ...value, ...change } }, { onError: () => toast.show({ message: "Couldn't save the setting.", error: true }) });
  const toggle = <T,>(list: T[], item: T) => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item]);
  const anytime = value.anytimeLabels.map((l) => l.toLowerCase());
  // A time field being cleared or half typed has no value: keep the saved one.
  const time = (key: "workStart" | "workEnd", next: string) => { if (next) save({ [key]: next }); };

  return (
    <section className="settings-section" aria-labelledby="settings-dashboard">
      <h2 id="settings-dashboard">Dashboard</h2>
      <div className="settings-row">
        <span className="settings-name">Work days</span>
        <div className="settings-choices" role="group" aria-label="Work days">
          {DAYS.map((day, i) => (
            <button key={day} type="button" className="quiet small" aria-label={day} aria-pressed={value.workDays.includes(i + 1)}
              onClick={() => save({ workDays: toggle(value.workDays, i + 1).sort() })}>
              {day.slice(0, 3)}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span className="settings-name">Work hours</span>
        <input type="time" aria-label="Work starts" value={value.workStart} onChange={(e) => time("workStart", e.target.value)} />
        <span className="muted">to</span>
        <input type="time" aria-label="Work ends" value={value.workEnd} onChange={(e) => time("workEnd", e.target.value)} />
      </div>
      <div className="settings-row">
        <label className="settings-name" htmlFor="away-until">Away until</label>
        <input id="away-until" type="date" value={value.awayUntil ?? ""} onChange={(e) => save({ awayUntil: e.target.value || null })} />
        {value.awayUntil && <button type="button" className="quiet small" onClick={() => save({ awayUntil: null })}>Clear</button>}
      </div>
      <div className="settings-row">
        <span className="settings-name">Fine in work hours</span>
        <div className="settings-choices" role="group" aria-label="Fine in work hours">
          {labels.filter((l) => !l.status).map((l) => (
            <button key={l.id} type="button" className="quiet small" aria-pressed={anytime.includes(l.name.toLowerCase())}
              onClick={() => save({ anytimeLabels: toggle(anytime, l.name.toLowerCase()) })}>
              {l.name}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
