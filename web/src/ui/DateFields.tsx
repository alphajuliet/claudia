import { useEffect, useId, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { flushSync } from "react-dom";
import type { Task } from "@claudia/shared";
import { useQueryClient } from "@tanstack/react-query";
import { cachedTask, useUpdateTask } from "../data/queries";
import { formatWhen, nowIn, splitIn, type When } from "../lib/dates";
import { dueFields, quickDates } from "../lib/when";
import { Field, FieldStatus, usePatch, type SaveState } from "./TaskFields";
import { plainText } from "./Markdown";
import { useToast } from "./Toast";
import { useCommand } from "./keyboard";
import { usePendingEdit, type PendingField } from "./selection";
import type { CommandId } from "../lib/commands";

/*
 * The panel's date fields. Each is a WhenField: what is set now, quick choices, and native date and time inputs, so
 * iOS and iPad show their own pickers.
 */

const DATE = /^(\d{4})-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

const DATE_IDLE_MS = 600;

/** A date whose year is all typed; a browser's date field shows 0002, 0020, 0202 on the way to 2026. */
const wholeDate = (date: string) => Number(DATE.exec(date)?.[1] ?? 0) >= 1900;
const wholeTime = (time: string) => TIME.test(time);

/**
 * A native date or time input. A complete value saves after a moment without changes, or on leaving the field, so
 * retyping a day sends one save. One still being typed (a year on its way to 2026) waits until leaving the field.
 */
function IdleInput({ type, label, value, complete, disabled = false, describedBy, inputRef, onSave }: {
  type: "date" | "time";
  inputRef?: Ref<HTMLInputElement>;
  label: string;
  describedBy?: string;
  value: string | null;
  complete: (value: string) => boolean;
  disabled?: boolean;
  onSave: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // The waiting save, bound to the task it was typed for.
  const pending = useRef<(() => void) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancel = () => {
    clearTimeout(timer.current);
    pending.current = null;
  };
  const flush = () => {
    const run = pending.current;
    cancel();
    run?.();
  };
  const save = (typed: string) => {
    const next = typed === "" ? null : typed;
    if (next !== value) onSave(next);
  };
  const later = (typed: string) => {
    cancel();
    pending.current = () => {
      save(typed);
      setDraft(null);
    };
    timer.current = setTimeout(flush, DATE_IDLE_MS);
  };
  // Closing the panel doesn't drop a value waiting to save.
  useEffect(() => flush, []);
  const shown = draft ?? value ?? "";
  return (
    // iOS draws an empty date or time input as a blank box: the wrapper shows a hint there instead (styles.css).
    <span className="when-input" data-hint={shown === "" ? (type === "date" ? "Date" : "Time") : undefined}>
      <input
        ref={inputRef}
        type={type}
        className="detail-date"
        aria-label={label}
        disabled={disabled}
        aria-describedby={describedBy}
        value={shown}
        onChange={(e) => {
          const typed = e.target.value;
          setDraft(typed);
          if (complete(typed)) later(typed);
          else cancel();
        }}
        onBlur={() => {
          cancel();
          // Only a whole value or none: a year left at 0202 isn't saved.
          if (draft !== null && (draft === "" || complete(draft))) save(draft);
          setDraft(null);
        }}
      />
    </span>
  );
}

/** A quick choice: a day, and a time that replaces the current one (otherwise the current time is kept). */
export interface WhenChoice { label: string; date: string; time?: string }

/**
 * A day with an optional time: what is set now (overdue in red when `showOverdue`) with Clear, quick choices, and date
 * and time inputs. A time needs a day, so a time typed with none set is today. `dateOnly` leaves out the time.
 * With `collapsible` (the panel's fields, on every device) it shows only what is set: clicking or tapping it shows the
 * rest, and a quick choice folds it again. Escape inside folds it too, back to the toggle.
 * `shortcut` (the panel's fields) is the command (and an optional second, `also`) and pending edit that unfold it and
 * put the cursor in its date.
 */
export function WhenField({ label, name, value, choices, today, nowTime, timeDisabled = false, dateOnly = false, showOverdue = false, collapsible = false, numbered = false, shortcut, status, onSave }: {
  label: string;
  name: string;
  value: When | null;
  choices: WhenChoice[];
  today: string;
  nowTime: string;
  timeDisabled?: boolean;
  dateOnly?: boolean;
  showOverdue?: boolean;
  collapsible?: boolean;
  /** The choices show 1, 2, ... and those keys pick them while focus is on one (Due: the same as d 1 to d 4). */
  numbered?: boolean;
  shortcut?: { command: CommandId; also?: CommandId; taskId: string; field: PendingField };
  status: SaveState;
  /** `quick` is true for a quick choice, false for Clear or a typed date or time. */
  onSave: (when: When | null, quick: boolean) => void;
}) {
  const shown = value && formatWhen(value, today, nowTime);
  const noteId = useId();
  // Without times, a new day drops the one already set (such as an imported due time on a repeating task).
  const noTime = timeDisabled || dateOnly;
  const keptTime = noTime ? null : value?.time ?? null;
  const [unfolded, setUnfolded] = useState(false);
  const foldable = collapsible;
  const toggle = useRef<HTMLButtonElement>(null);
  const dateInput = useRef<HTMLInputElement>(null);
  // e d, e s or e z: unfold and into the date, from which Shift+Tab reaches the quick choices.
  const startEditing = () => {
    flushSync(() => setUnfolded(true));
    const el = dateInput.current;
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.scrollIntoView?.({ block: "nearest" });
  };
  useCommand(shortcut?.command ?? "editDue", shortcut ? startEditing : undefined);
  useCommand(shortcut?.also ?? "editDue", shortcut?.also ? startEditing : undefined);
  usePendingEdit(shortcut?.taskId ?? "", shortcut?.field ?? "due", () => { if (shortcut) startEditing(); });
  // Escape in an unfolded field folds it, saving what is being typed first, and the panel stays open.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Escape" || !foldable || !unfolded) return;
    e.stopPropagation();
    if (document.activeElement instanceof HTMLElement && e.currentTarget.contains(document.activeElement)) document.activeElement.blur();
    setUnfolded(false);
    toggle.current?.focus();
  };
  const choose = (c: WhenChoice) => {
    setUnfolded(false);
    onSave({ date: c.date, time: noTime ? null : c.time ?? keptTime }, true);
  };
  const current = shown ? (
    <span className={showOverdue && shown.overdue ? "due overdue" : undefined}>{shown.text}</span>
  ) : (
    <span className="muted">None</span>
  );
  return (
    <Field label={label} group>
      <div className="when" onKeyDown={onKeyDown}>
        <div className="when-current">
          {foldable ? (
            <button ref={toggle} type="button" className="when-toggle" aria-label={`Change ${name}`} aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>
              {current}
            </button>
          ) : current}
          {value && (
            <button type="button" className="quiet small" aria-label={`Clear ${name}`} onClick={() => onSave(null, false)}>
              Clear
            </button>
          )}
          <FieldStatus state={status} />
        </div>
        {(!foldable || unfolded) && (
          <>
            <div className="when-choices" onKeyDown={numbered ? (e) => {
              // With focus on a choice, 1 to 4 pick one, as d 1 to d 4 do from the list.
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              const c = /^[1-9]$/.test(e.key) ? choices[Number(e.key) - 1] : undefined;
              if (!c) return;
              e.preventDefault();
              e.stopPropagation();
              choose(c);
            } : undefined}>
              {choices.map((c, i) => (
                <button
                  key={c.label}
                  type="button"
                  className="quiet small"
                  aria-label={`${label}: ${c.label}`}
                  aria-keyshortcuts={numbered ? String(i + 1) : undefined}
                  onClick={() => choose(c)}
                >
                  {numbered && <kbd className="when-key" aria-hidden="true">{i + 1}</kbd>}
                  {c.label}
                </button>
              ))}
            </div>
            <div className="when-inputs">
              <IdleInput
                inputRef={dateInput}
                type="date"
                label={`${label} date`}
                value={value?.date ?? null}
                complete={wholeDate}
                onSave={(date) => onSave(date ? { date, time: keptTime } : null, false)}
              />
              {!dateOnly && (
                <IdleInput
                  type="time"
                  label={`${label} time`}
                  value={value?.time ?? null}
                  complete={wholeTime}
                  disabled={timeDisabled}
                  describedBy={timeDisabled ? noteId : undefined}
                  onSave={(time) => onSave(time ? { date: value?.date ?? today, time } : value && { date: value.date, time: null }, false)}
                />
              )}
            </div>
            {timeDisabled && <p id={noteId} className="when-note muted">Times on repeating tasks are coming</p>}
          </>
        )}
      </div>
    </Field>
  );
}

/**
 * Due: a date alone or a date with a time, never both. Repeating tasks can't take a time yet: recurrence ignores
 * `dueAt`, so the next completion would be the last. `onQuick` runs once a quick choice's save has started (a sheet
 * closes then; the panel stays open).
 */
export function DueField({ task, timeZone, onQuick, collapsible }: { task: Task; timeZone: string; onQuick?: () => void; collapsible?: boolean }) {
  const { state, patch } = usePatch(task);
  const { date: today, time: nowTime } = nowIn(timeZone);
  const quick = quickDates(today);
  const value: When | null = task.dueAt ? splitIn(task.dueAt, timeZone) : task.dueDate ? { date: task.dueDate, time: null } : null;
  return (
    <WhenField
      label="Due"
      name="due date"
      value={value}
      choices={[
        { label: "Today", date: quick.today },
        { label: "Tomorrow", date: quick.tomorrow },
        { label: "This weekend", date: quick.weekend },
        { label: "Next week", date: quick.nextWeek },
      ]}
      today={today}
      nowTime={nowTime}
      timeDisabled={Boolean(task.recurRule)}
      showOverdue
      numbered
      collapsible={collapsible}
      shortcut={collapsible ? { command: "editDue", taskId: task.id, field: "due" } : undefined}
      status={state}
      onSave={(when, quick) => {
        void patch(dueFields(when, timeZone));
        if (quick) onQuick?.();
      }}
    />
  );
}

/**
 * Snooze, from a row's swipe: it sets the start date, so a task with no status becomes deferred until then (the
 * server does that) and leaves Today and Next. Quick choices close the sheet; the toast says until when, with Undo,
 * which puts back the start date and the labels.
 */
export function SnoozeField({ task, timeZone, onClose }: { task: Task; timeZone: string; onClose: () => void }) {
  const { state, patch } = usePatch(task);
  const update = useUpdateTask();
  const queryClient = useQueryClient();
  const toast = useToast();
  const { date: today, time: nowTime } = nowIn(timeZone);
  const quick = quickDates(today);
  const choices: WhenChoice[] = [
    { label: "Tomorrow", date: quick.tomorrow },
    { label: "This weekend", date: quick.weekend },
    { label: "Next week", date: quick.nextWeek },
  ].filter((c) => c.date !== today);
  const onSave = (when: When | null, quick: boolean) => {
    if (!when) {
      void patch({ startDate: null });
      return;
    }
    if (when.date <= today) {
      toast.show({ message: "Snooze to a later day" });
      return;
    }
    const previous = { startDate: task.startDate, labels: task.labels };
    if (quick) onClose();
    void patch({ startDate: when.date }).then((saved) => {
      if (!saved) return;
      const current = nowIn(timeZone);
      toast.show({
        message: `Snoozed “${plainText(task.title)}” until ${formatWhen({ date: when.date, time: null }, current.date, current.time).text}`,
        undo: () => {
          // Only while the task still starts then: a later change wins.
          if (cachedTask(queryClient, task.id)?.startDate !== when.date) return;
          update.mutateAsync({ id: task.id, patch: previous }).catch((e: Error) => toast.show({ message: e.message, error: true }));
        },
      });
    });
  };
  return (
    <WhenField
      label="Snooze"
      name="snooze"
      value={task.startDate && task.startDate > today ? { date: task.startDate, time: null } : null}
      choices={choices}
      today={today}
      nowTime={nowTime}
      dateOnly
      status={state}
      onSave={onSave}
    />
  );
}

/**
 * The day work on the task can begin, with no time. One still to come defers a task with no status (the server adds
 * `deferred`, and makes it `next` when the day comes); it moves with a repeating task. `e s` and `e z` land here.
 */
function StartField({ task, timeZone }: { task: Task; timeZone: string }) {
  const { state, patch } = usePatch(task);
  const { date: today, time: nowTime } = nowIn(timeZone);
  const quick = quickDates(today);
  return (
    <WhenField
      label="Start"
      name="start date"
      value={task.startDate ? { date: task.startDate, time: null } : null}
      choices={[
        { label: "Today", date: quick.today },
        { label: "Tomorrow", date: quick.tomorrow },
        { label: "This weekend", date: quick.weekend },
        { label: "Next week", date: quick.nextWeek },
      ]}
      today={today}
      nowTime={nowTime}
      dateOnly
      collapsible
      shortcut={{ command: "editStart", also: "editSnooze", taskId: task.id, field: "start" }}
      status={state}
      onSave={(when) => void patch({ startDate: when?.date ?? null })}
    />
  );
}

/** The task's dates: Due, then Start (which is where snoozing goes). */
export function DateFields({ task, timeZone }: { task: Task; timeZone: string }) {
  return (
    <>
      <DueField task={task} timeZone={timeZone} collapsible />
      <StartField task={task} timeZone={timeZone} />
    </>
  );
}
