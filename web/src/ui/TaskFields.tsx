import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { PRIORITIES, type Task } from "@claudia/shared";
import { useQueryClient } from "@tanstack/react-query";
import { LabelChip, useLabelColour } from "./LabelChip";
import { usePendingEdit } from "./selection";
import { useFolders, useLabels, useLists, useMoveTask, useUpdateTask, type TaskPatch } from "../data/queries";
import { PRESETS, presetFor, ruleFor, type Preset } from "../lib/repeat";
import { sidebarTree, type FolderNode } from "../lib/sidebar";
import { isStatus, statusLabels, statusOf, withStatus } from "../lib/status";
import { findInbox } from "../lib/views";
import { useCommand } from "./keyboard";
import { LabelPicker } from "./LabelPicker";
import { ListPicker } from "./ListPicker";
import { BlockMarkdown } from "./Markdown";
import { useGoToTaskList } from "./TaskList";
import { useToast, type ToastMessage } from "./Toast";
import { useSheet } from "./useVisualViewport";

/*
 * Fields of the detail panel. Each saves on its own and says how that went beside itself. A failure also shows in the
 * toast, which is still there when the panel has closed.
 */

export type SaveState = { kind: "idle" | "saving" | "saved" } | { kind: "error"; message: string };

const SAVED_MS = 2500;

/** Tracks one field's saves: only the latest one counts, and "Saved" fades after a moment. */
export function useSave() {
  const toast = useToast();
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const latest = useRef(0);
  useEffect(() => {
    if (state.kind !== "saved") return;
    const timer = setTimeout(() => setState((s) => (s.kind === "saved" ? { kind: "idle" } : s)), SAVED_MS);
    return () => clearTimeout(timer);
  }, [state]);
  /**
   * Resolves true when the save worked; a failure shows beside the field and in the toast (with `action`, such as a way
   * to recover what was typed) rather than rejecting.
   */
  const run = (save: Promise<unknown>, action?: ToastMessage["action"]): Promise<boolean> => {
    const mine = ++latest.current;
    setState({ kind: "saving" });
    return save.then(
      () => {
        if (mine === latest.current) setState({ kind: "saved" });
        return true;
      },
      (e: Error) => {
        if (mine === latest.current) setState({ kind: "error", message: e.message });
        toast.show({ message: e.message, error: true, ...(action ? { action } : {}) });
        return false;
      },
    );
  };
  return { state, run };
}

export function FieldStatus({ state }: { state: SaveState }) {
  return (
    <>
      <span className="field-status" aria-live="polite">{state.kind === "saved" ? "Saved" : ""}</span>
      {state.kind === "error" && <span className="field-error" role="alert">{state.message}</span>}
    </>
  );
}

/** Saves a patch to the task, tracked by its own field status. */
export function usePatch(task: Task) {
  const update = useUpdateTask();
  const save = useSave();
  return {
    state: save.state,
    patch: (patch: TaskPatch, action?: ToastMessage["action"]) => save.run(update.mutateAsync({ id: task.id, patch }), action),
  };
}

/** A toast action that copies `text`, where the browser allows it. */
const copyAction = (label: string, text: string): ToastMessage["action"] =>
  navigator.clipboard ? { label, run: () => void navigator.clipboard.writeText(text).catch(() => {}) } : undefined;

/** A labelled row: a small muted label on the left, the value beside it. */
export function Field({ label, htmlFor, children, group = false }: { label: string; htmlFor?: string; children: ReactNode; group?: boolean }) {
  const id = useId();
  if (group) {
    return (
      <div className="detail-field" role="group" aria-labelledby={id}>
        <span id={id} className="detail-label">{label}</span>
        <div className="detail-value">{children}</div>
      </div>
    );
  }
  return (
    <div className="detail-field">
      <label className="detail-label" htmlFor={htmlFor}>{label}</label>
      <div className="detail-value">{children}</div>
    </div>
  );
}

const enterPressed = (e: KeyboardEvent) => e.key === "Enter" && !e.nativeEvent.isComposing;

const coarsePointer = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

/** The title, large. Saves on Enter or leaving the field; an empty title goes back to the saved one. */
export function TitleField({ task, startHere = false }: { task: Task; startHere?: boolean }) {
  const { state, patch } = usePatch(task);
  // Touch keyboards won't open without a tap, and the tap would undo a selection: there the field starts empty instead.
  const [draft, setDraft] = useState<string | null>(startHere && coarsePointer() ? "" : null);
  const input = useRef<HTMLInputElement>(null);
  // A new task's placeholder title, ready to type over.
  useEffect(() => {
    if (!startHere) return;
    input.current?.focus({ preventScroll: true });
    input.current?.select();
  }, []); // when the field appears
  // e t: the cursor to the end of the title.
  useCommand("rename", () => {
    const el = input.current;
    if (!el) return false;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  });
  const finish = () => {
    if (draft === null) return;
    const title = draft.trim();
    if (title && title !== task.title) void patch({ title });
    setDraft(null);
  };
  return (
    <div className="detail-title">
      <input
        ref={input}
        type="text"
        className="detail-title-input"
        aria-label="Title"
        placeholder={task.title}
        autoComplete="off"
        enterKeyHint="done"
        value={draft ?? task.title}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (enterPressed(e)) {
            e.preventDefault();
            // Back to the panel, where the edit keys work again; leaving the field saves it. (On touch the keyboard
            // stays up for the next field, so save here.)
            const panel = coarsePointer() ? null : e.currentTarget.closest<HTMLElement>("aside");
            if (panel) panel.focus({ preventScroll: true });
            else finish();
          }
        }}
        onBlur={finish}
      />
      <FieldStatus state={state} />
    </div>
  );
}

/**
 * Notes: a textarea that grows with its text and saves on leaving it. Empty notes are cleared. ⌘Enter (Ctrl+Enter)
 * leaves it too, for the panel itself, which stays open with the keys working again.
 */
export function NotesField({ task }: { task: Task }) {
  const { state, patch } = usePatch(task);
  const [draft, setDraft] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  const value = draft ?? task.notes ?? "";
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value, editing]);
  const save = () => {
    if (draft === null) return;
    const notes = draft.trim() ? draft : null;
    // A failure may come after the panel has closed, so the toast offers the text back.
    if (notes !== task.notes) void patch({ notes }, notes ? copyAction("Copy notes", notes) : undefined);
    setDraft(null);
  };
  const onBlur = (e: { currentTarget: HTMLTextAreaElement }) => {
    save();
    // The whole window lost focus (another app or tab): the field keeps it, so stay in the editor.
    if (document.activeElement !== e.currentTarget) setEditing(false);
  };
  const edit = () => {
    // Synchronously, inside the click: iOS only brings up the keyboard for a focus made during the tap itself.
    flushSync(() => setEditing(true));
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  };

  // e n: into the editor, formatted notes included.
  const startEditing = () => {
    if (!editing && value.trim() !== "") edit();
    else {
      const el = ref.current;
      if (!el) return false;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    }
  };
  useCommand("editNotes", startEditing);
  // Or e n pressed with the panel closed, which opened it.
  usePendingEdit(task.id, "notes", startEditing);

  // Notes show formatted until clicked (links still open); empty notes are the editor already.
  const formatted = !editing && value.trim() !== "";
  return (
    <div className="detail-notes">
      {formatted ? (
        <div
          className="detail-notes-view"
          role="group"
          tabIndex={0}
          aria-label="Notes (click or press Enter to edit)"
          onClick={(e) => { if (!(e.target as Element).closest("a")) edit(); }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.target === e.currentTarget) {
              e.preventDefault();
              edit();
            }
          }}
        >
          <BlockMarkdown text={value} />
        </div>
      ) : (
        <textarea
          ref={ref}
          className="detail-notes-input"
          aria-label="Notes"
          placeholder="Notes"
          rows={2}
          value={value}
          onChange={(e) => setDraft(e.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={onBlur}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.metaKey || e.ctrlKey) || e.nativeEvent.isComposing) return;
            e.preventDefault();
            // Leaving the field saves it; the panel (or sheet) takes focus, so Enter there goes on to the title.
            const panel = e.currentTarget.closest<HTMLElement>(".detail");
            if (panel) panel.focus({ preventScroll: true });
            else e.currentTarget.blur();
          }}
        />
      )}
      <FieldStatus state={state} />
    </div>
  );
}

/**
 * Label chips with remove buttons, and a field that adds one on Enter or on leaving it (suggesting existing labels).
 * Each change sends the whole set, worked out from the task as cached now, so quick changes build on each other.
 */
export function LabelsField({ task }: { task: Task }) {
  const { state, patch } = usePatch(task);
  const queryClient = useQueryClient();
  const allLabels = useLabels().data ?? [];
  const status = statusLabels(allLabels);
  // Status labels have a field of their own.
  const all = allLabels.filter((l) => !l.status).map((l) => l.name);
  const shown = task.labels.filter((l) => !isStatus(l, status));
  const colourOf = useLabelColour();
  const current = () => queryClient.getQueryData<Task[]>(["tasks", "one", task.id])?.[0]?.labels ?? task.labels;
  const add = (name: string) => {
    const labels = current();
    if (labels.some((l) => l.toLowerCase() === name.toLowerCase())) return Promise.resolve(true);
    // A status label typed here replaces the task's status. A new name becomes a label on the server; the update
    // refreshes the labels afterwards.
    if (isStatus(name, status)) return patch({ labels: withStatus(labels, status.find((s) => s.name.toLowerCase() === name.toLowerCase())!.name, status) });
    return patch({ labels: [...labels, name] });
  };
  return (
    <Field label="Labels" group>
      {shown.length > 0 && (
        <ul className="detail-chips">
          {shown.map((l) => (
            <LabelChip key={l} as="li" name={l} color={colourOf(l)} className="chip-removable" search>
              <button
                type="button"
                className="chip-remove"
                aria-label={`Remove label ${l}`}
                onClick={() => void patch({ labels: current().filter((x) => x !== l) })}
              >
                <span aria-hidden="true">×</span>
              </button>
            </LabelChip>
          ))}
        </ul>
      )}
      <LabelPicker all={all} taken={task.labels} onAdd={add} taskId={task.id} />
      <FieldStatus state={state} />
    </Field>
  );
}

/** Folders depth first, each with its path ("Acme › Clients") for an option group label. */
function flatFolders(nodes: FolderNode[], prefix = ""): { label: string; node: FolderNode }[] {
  return nodes.flatMap((n) => {
    const label = prefix ? `${prefix} › ${n.folder.name}` : n.folder.name;
    return [{ label, node: n }, ...flatFolders(n.folders, label)];
  });
}

/**
 * The task's list, chosen from live lists in sidebar order (the Inbox first), grouped by folder. Moving to another
 * list takes the subtasks along and puts the task at the top level there, as the server does. The button beside it
 * opens the list, as `G` does.
 */
export function ListField({ task }: { task: Task }) {
  const id = useId();
  const lists = useLists().data ?? [];
  const folders = useFolders().data ?? [];
  const move = useMoveTask();
  const save = useSave();
  const [moving, setMoving] = useState<string | null>(null);
  const latestMove = useRef(0);
  const inbox = findInbox(lists);
  const tree = sidebarTree(folders, lists.filter((l) => l.id !== inbox?.id), "all");
  const top = [...(inbox ? [inbox] : []), ...tree.lists];
  const groups = flatFolders(tree.folders).filter((g) => g.node.lists.length > 0);
  const live = new Set([...top, ...groups.flatMap((g) => g.node.lists)].map((l) => l.id));
  // An archived (or not yet loaded) list still needs an option to show as chosen.
  const current = live.has(task.listId) ? null : lists.find((l) => l.id === task.listId);
  // e m: pick the list by name, with the panel open or (opening it) closed.
  const [picking, setPicking] = useState(false);
  useCommand("moveToList", () => setPicking(true));
  usePendingEdit(task.id, "list", () => setPicking(true));
  const goToTaskList = useGoToTaskList(task);
  const sheet = useSheet();
  const onChange = (listId: string) => {
    if (listId === task.listId) return;
    const mine = ++latestMove.current;
    setMoving(listId);
    // Only the latest move settling shows the task's list again, so an earlier one doesn't flash its list.
    void save.run(move.mutateAsync({ id: task.id, listId, atStart: true })).finally(() => { if (mine === latestMove.current) setMoving(null); });
  };
  return (
    <>
    <Field label="List" htmlFor={id}>
      <select id={id} className="detail-select" value={moving ?? task.listId} onChange={(e) => onChange(e.target.value)}>
        {!live.has(task.listId) && <option value={task.listId}>{current?.name ?? "…"}</option>}
        {top.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        {groups.map((g) => (
          <optgroup key={g.node.folder.id} label={g.label}>
            {g.node.lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </optgroup>
        ))}
      </select>
      {/* A sheet would cover the list it opens, so there the panel closes. */}
      {goToTaskList && <button type="button" className="quiet small detail-open-list" onClick={() => goToTaskList(!sheet)}>Open list</button>}
      <FieldStatus state={save.state} />
    </Field>
    {/* Outside the field, whose label would take its clicks. */}
    {picking && (
      <ListPicker title="Move to a list" exclude={task.listId} onClose={() => setPicking(false)}
        onPick={(c) => { setPicking(false); onChange(c.id); }} />
    )}
    </>
  );
}

/**
 * The task's status label (next, wip, waitingOn, ...), or None: choosing one takes off the one it had. The status
 * labels and their order come from the Labels screen.
 */
export function StatusField({ task }: { task: Task }) {
  const id = useId();
  const { state, patch } = usePatch(task);
  const queryClient = useQueryClient();
  const status = statusLabels(useLabels().data ?? []);
  const value = statusOf(task, status);
  const current = () => queryClient.getQueryData<Task[]>(["tasks", "one", task.id])?.[0]?.labels ?? task.labels;
  const known = value === null || isStatus(value, status);
  return (
    <Field label="Status" htmlFor={id}>
      <select
        id={id}
        className="detail-select"
        value={value?.toLowerCase() ?? ""}
        onChange={(e) => {
          const next = status.find((s) => s.name.toLowerCase() === e.target.value)?.name ?? null;
          void patch({ labels: withStatus(current(), next, status) });
        }}
      >
        <option value="">None</option>
        {!known && <option value={value!.toLowerCase()}>{value}</option>}
        {status.map((s) => <option key={s.id} value={s.name.toLowerCase()}>{s.name}</option>)}
      </select>
      <FieldStatus state={state} />
    </Field>
  );
}

const PRIORITY_NAMES: Record<Task["priority"], string> = { low: "Low", normal: "Normal", high: "High" };

/** Low, Normal or High. Views sort by it; a list keeps its manual order. */
export function PriorityField({ task }: { task: Task }) {
  const { state, patch } = usePatch(task);
  return (
    <Field label="Priority" group>
      <div className="segmented priority-field">
        {PRIORITIES.map((priority) => (
          <button key={priority} type="button" aria-pressed={task.priority === priority} onClick={() => { if (task.priority !== priority) void patch({ priority }); }}>
            {PRIORITY_NAMES[priority]}
          </button>
        ))}
      </div>
      <FieldStatus state={state} />
    </Field>
  );
}

/**
 * How the task repeats: a preset, or a custom RRULE typed in, and whether the next one counts from the due date or
 * from completion. The rule and its anchor are always sent together.
 */
export function RepeatField({ task }: { task: Task }) {
  const id = useId();
  const radios = useId();
  const { state, patch } = usePatch(task);
  const preset = presetFor(task.recurRule);
  const [custom, setCustom] = useState(preset === "custom");
  const [rule, setRule] = useState<string | null>(null);
  const ruleInput = useRef<HTMLInputElement>(null);
  const shown: Preset = custom || preset === "custom" ? "custom" : preset;
  const from = task.recurFrom ?? "due";

  // Choosing Custom… puts the cursor in the rule field.
  const focusRule = useRef(false);
  useEffect(() => {
    if (custom && focusRule.current) ruleInput.current?.focus();
    focusRule.current = false;
  }, [custom]);

  const choose = (next: Preset) => {
    if (next === "custom") {
      focusRule.current = true;
      setCustom(true);
      return;
    }
    setCustom(false);
    setRule(null);
    const recurRule = ruleFor(next);
    if (recurRule === task.recurRule) return;
    void patch(recurRule === null ? { recurRule: null, recurFrom: null } : { recurRule, recurFrom: from });
  };
  const saveRule = () => {
    if (rule === null) return;
    const recurRule = rule.trim();
    if (recurRule && recurRule !== task.recurRule) void patch({ recurRule, recurFrom: from });
    else setRule(null);
  };

  return (
    <Field label="Repeat" htmlFor={id}>
      <div className="detail-stack">
        <select id={id} className="detail-select" value={shown} onChange={(e) => choose(e.target.value as Preset)}>
          {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        {shown === "custom" && (
          <input
            ref={ruleInput}
            type="text"
            className="detail-inline-input detail-rule"
            aria-label="Repeat rule"
            placeholder="FREQ=WEEKLY;BYDAY=SA"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            value={rule ?? task.recurRule ?? ""}
            onChange={(e) => setRule(e.target.value)}
            onKeyDown={(e) => {
              if (enterPressed(e)) {
                e.preventDefault();
                saveRule();
              }
            }}
            onBlur={saveRule}
          />
        )}
        {task.recurRule && (
          <div className="detail-radios" role="radiogroup" aria-label="Repeat from">
            {(["due", "completion"] as const).map((value) => (
              <label key={value} className="detail-radio">
                <input
                  type="radio"
                  name={radios}
                  value={value}
                  checked={from === value}
                  onChange={() => void patch({ recurRule: task.recurRule, recurFrom: value })}
                />
                {value === "due" ? "From due date" : "From completion"}
              </label>
            ))}
          </div>
        )}
        <FieldStatus state={state} />
      </div>
    </Field>
  );
}
