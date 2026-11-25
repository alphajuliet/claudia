import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { MAX_SUBTASK_LINES, parseLines, type Task } from "@claudia/shared";
import { plainText } from "./Markdown";

/**
 * Pastes subtasks under a task, one per line (`n v`). The box is filled from the clipboard when the browser allows it
 * (Safari asks first); otherwise ⌘V pastes. List markers and checkboxes are dropped and `#labels` read, as the server
 * does. ⌘Enter (or Ctrl+Enter) adds them; Escape, Cancel or the backdrop closes it, giving focus back.
 */
export function PasteSubtasks({ parent, onAdd, onClose }: { parent: Task; onAdd: (text: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const count = parseLines(text).length;
  const ok = count > 0 && count <= MAX_SUBTASK_LINES;

  useEffect(() => {
    const before = document.activeElement;
    box.current?.focus();
    // Only into an empty box: what was typed or pasted meanwhile stays.
    navigator.clipboard?.readText?.().then((clip) => setText((now) => (now ? now : clip)), () => {});
    return () => { if (before instanceof HTMLElement && before.isConnected) before.focus(); };
  }, []);

  const add = () => { if (ok) onAdd(text); };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Its keys are its own: nothing else runs while it's open.
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Escape") onClose();
    else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      add();
    }
  };

  const title = plainText(parent.title);
  return createPortal(
    <div className="overlay list-picker-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="list-picker paste-subtasks" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onKeyDown={onKeyDown}>
        <h2 id={`${id}-title`}>Subtasks of “{title}”</h2>
        <textarea
          ref={box}
          aria-label="Subtasks, one per line"
          aria-describedby={`${id}-hint`}
          placeholder={"One per line, e.g.\n- Passport #travel\n- Tickets"}
          rows={8}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <p id={`${id}-hint`} className="paste-subtasks-hint">
          {count > MAX_SUBTASK_LINES ? `At most ${MAX_SUBTASK_LINES} at a time.` : count === 1 ? "1 subtask" : `${count} subtasks`}
        </p>
        <div className="paste-subtasks-actions">
          <button type="button" className="quiet" onClick={onClose}>Cancel</button>
          <button type="button" disabled={!ok} onClick={add}>Add</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
