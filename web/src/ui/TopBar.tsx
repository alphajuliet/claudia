import { useRef, type PointerEvent, type ReactNode } from "react";
import { CONTEXT_CHOICES, useContextFilter } from "./contextFilter";
import { useToast } from "./Toast";

/** How far a finger has to travel across the title bar, mostly sideways, to change the context. */
const SWIPE_PX = 60;

/**
 * The phone and iPad title bar. A finger swipe across it changes the context: left for the next one (All, Work,
 * Personal, Home), right for the one before, stopping at either end, with a toast naming it.
 */
export function TopBar({ children }: { children: ReactNode }) {
  const { context, setContext } = useContextFilter();
  const toast = useToast();
  const from = useRef<{ x: number; y: number } | null>(null);

  const down = (e: PointerEvent) => {
    from.current = e.pointerType === "touch" ? { x: e.clientX, y: e.clientY } : null;
  };
  const up = (e: PointerEvent) => {
    const start = from.current;
    from.current = null;
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    if (Math.abs(dx) < SWIPE_PX || Math.abs(dx) < 2 * Math.abs(dy)) return;
    const i = CONTEXT_CHOICES.findIndex((c) => c.id === context);
    const next = CONTEXT_CHOICES[i + (dx < 0 ? 1 : -1)];
    if (!next) return;
    setContext(next.id);
    toast.show({ message: `Context: ${next.name}` });
  };

  return (
    <header className="topbar" onPointerDown={down} onPointerUp={up} onPointerCancel={() => { from.current = null; }}>
      {children}
    </header>
  );
}
