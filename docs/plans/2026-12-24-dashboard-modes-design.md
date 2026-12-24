# Dashboard: show what can be done now

Approved 2026-12-24.

"Do next" shows only tasks that can be started now, chosen by the time of day and time off, and says why each is there.

## Modes

Worked out on the server, in the user's time zone.

| Mode | When | "Do next" |
|---|---|---|
| `work` | a work day, within work hours (default Mon–Fri 08:00–18:00) | 3 work tasks, then 2 other tasks with an anytime label (`call`, `errand`, `pay`); either group fills the other's unused places |
| `off` | any other time | tasks outside Work, and a count of work tasks due |
| `away` | up to and including the "away until" date | as `off` |

- A task is work when its list's folder has the `work` context. The Inbox and lists with no folder are not work.
- `vacation` means "do while on leave": hidden in `work`, +0.2 in `away`.
- A request for one context (`?context=work`) is explicit, so the mode doesn't filter it.

## Ranking

- A task with a future start date is left out.
- The rule gains +0.1 for due within 7 days and +0.05 within 14.
- Each result carries `reasons`, such as "due today", "high priority", "in progress".

## Settings

One `dashboard` setting: `workDays` (1 Monday to 7 Sunday), `workStart`, `workEnd`, `awayUntil`, `anytimeLabels`. A missing or malformed field takes its default. Settings has a Dashboard section for it.

## Web

The mode shows beside the date. The list refetches every 5 minutes and when the setting is saved.
