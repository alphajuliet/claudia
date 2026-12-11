import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { COMMANDS, type CommandId } from "../lib/commands";
import { createMatcher, ignoresKeys, keyName } from "../lib/keymap";

/** Runs a command; returning false means "not mine here", and the key keeps its usual effect. */
export type CommandHandler = (e: KeyboardEvent) => boolean | void;

/** Commands that may run again while their key is held down; the rest run once per press. */
const REPEATS = new Set<CommandId>(["next", "previous", "moveUp", "moveDown", "nextList", "previousList"]);

/** Chord starters that show their options after a pause, and what they set. */
const HINTS: Record<string, string> = { d: "Due date", s: "Start date" };
/** How long a chord waits before its hint shows, and how long it then waits for the second key. */
const HINT_DELAY_MS = 500;
const HINT_HOLD_MS = 8000;

type Registry = Map<CommandId, CommandHandler[]>;

const KeyboardContext = createContext<Registry | null>(null);

/**
 * One window `keydown` listener for every command. The handler registered last for a command runs it. Keys typed
 * in fields, with Ctrl or ⌘ (or Alt, unless bound with it), or already handled further in (`preventDefault`, or stopped) are left alone.
 */
export function KeyboardProvider({ children }: { children: ReactNode }) {
  const registry = useRef<Registry>(new Map()).current;
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    const matcher = createMatcher(COMMANDS);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const clearHint = () => {
      clearTimeout(timer);
      setHint(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || ignoresKeys(e)) {
        matcher.reset();
        clearHint();
        return;
      }
      const name = keyName(e);
      const waiting = matcher.pendingKey() !== null;
      const id = matcher.match(name, Date.now());
      clearHint();
      // Escape in the middle of a chord cancels just the chord: it doesn't also close the panel.
      if (waiting && name === "Escape") {
        matcher.reset();
        e.preventDefault();
        return;
      }
      if (id === "pending") {
        e.preventDefault();
        if (HINTS[name]) {
          timer = setTimeout(() => {
            if (matcher.pendingKey() !== name) return;
            matcher.hold(Date.now(), HINT_HOLD_MS);
            setHint(name);
            timer = setTimeout(() => {
              matcher.reset();
              setHint(null);
            }, HINT_HOLD_MS);
          }, HINT_DELAY_MS);
        }
        return;
      }
      if (!id) return;
      // Holding x mustn't complete a run of tasks.
      if (e.repeat && !REPEATS.has(id)) {
        e.preventDefault();
        return;
      }
      const handlers = registry.get(id) ?? [];
      for (let i = handlers.length - 1; i >= 0; i--) {
        if (handlers[i]!(e) !== false) {
          e.preventDefault();
          return;
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [registry]);

  return (
    <KeyboardContext.Provider value={registry}>
      {children}
      {hint && <ChordHint prefix={hint} />}
    </KeyboardContext.Provider>
  );
}

/**
 * Handles a command while the component is mounted (and `handler` is set). The latest `handler` is always the
 * one called, so it may close over fresh state. Handlers registered later are tried first.
 */
export function useCommand(id: CommandId, handler: CommandHandler | undefined) {
  const registry = useContext(KeyboardContext);
  const latest = useRef(handler);
  latest.current = handler;
  const enabled = handler !== undefined;
  useEffect(() => {
    if (!registry || !enabled) return;
    const run: CommandHandler = (e) => (latest.current ? latest.current(e) : false);
    const list = registry.get(id) ?? [];
    registry.set(id, [...list, run]);
    return () => {
      registry.set(id, (registry.get(id) ?? []).filter((h) => h !== run));
    };
  }, [registry, id, enabled]);
}

/** Runs a command from a button rather than a key: the same handlers, in the same order. */
export function useRunCommand() {
  const registry = useContext(KeyboardContext);
  return (id: CommandId) => {
    const handlers = registry?.get(id) ?? [];
    const e = new KeyboardEvent("keydown");
    for (let i = handlers.length - 1; i >= 0; i--) {
      if (handlers[i]!(e) !== false) return;
    }
  };
}

/** The options a waiting chord offers, e.g. "1 Today" for `d`: the command labels without their lead word. */
function ChordHint({ prefix }: { prefix: string }) {
  const options = COMMANDS.flatMap((c) => c.keys.filter((k) => k.startsWith(`${prefix} `)).map((k) => ({ key: k.slice(2), label: c.label })));
  return (
    <div className="chord-hint" role="group" aria-label={`${HINTS[prefix]} keys`}>
      <strong>{HINTS[prefix]}</strong>
      <dl>
        {options.map((o) => (
          <div key={o.key}>
            <dt><kbd>{o.key}</kbd></dt>
            <dd>{o.label}</dd>
          </div>
        ))}
      </dl>
      <span className="muted">Esc cancels</span>
    </div>
  );
}
