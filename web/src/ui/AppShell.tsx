import { useEffect, useRef, useState } from "react";
import { Redirect, Route, Switch, useLocation } from "wouter";
import { useDiscardUntouched } from "../data/queries";
import type { CommandId } from "../lib/commands";
import { ContextFilterProvider } from "./contextFilter";
import { Dashboard } from "./Dashboard";
import { KeyboardProvider, useCommand } from "./keyboard";
import { ListPicker } from "./ListPicker";
import { Logo, MenuIcon } from "./Logo";
import { Home, ListScreen, NotFound, ViewScreen } from "./screens";
import { SearchScreen, SmartViewScreen } from "./SearchScreen";
import { UndoCommands } from "./shakeToUndo";
import { takeMade, useSelectedTask } from "./selection";
import { ColourSync, SettingsScreen } from "./SettingsScreen";
import { Shortcuts } from "./Shortcuts";
import { Sidebar } from "./Sidebar";
import { TaskDetail } from "./TaskDetail";
import { focusTask } from "./TaskList";
import { ToastProvider } from "./Toast";
import { TopBar } from "./TopBar";

const GO: [CommandId, string][] = [
  ["goDashboard", "/dashboard"], ["goInbox", "/inbox"], ["goToday", "/today"], ["goNext", "/next"], ["goWip", "/wip"], ["goWaiting", "/waiting"], ["goSomeday", "/someday"], ["goSettings", "/settings"],
];

/** A `g` chord: go to a view. */
function GoCommand({ id, to }: { id: CommandId; to: string }) {
  const [, navigate] = useLocation();
  useCommand(id, () => navigate(to));
  return null;
}

/**
 * The signed-in app: sidebar on the left, the current route's content beside it, and the selected task's details
 * (`?task=<id>`) on the right. Every key goes through the keyboard commands.
 */
export function AppShell() {
  return (
    <KeyboardProvider>
      <Shell />
    </KeyboardProvider>
  );
}

function Shell() {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { selectedId, select } = useSelectedTask();
  const [location, navigate] = useLocation();
  const menu = useRef<HTMLButtonElement>(null);
  const close = () => setDrawerOpen(false);
  // Leaving the drawer with Escape or the backdrop returns focus to Menu.
  const dismissDrawer = () => {
    setDrawerOpen(false);
    menu.current?.focus();
  };

  // On the search screen, `/` is the screen's own (it focuses the field).
  useCommand("search", () => (location === "/search" ? false : navigate("/search")));
  useCommand("help", () => setHelpOpen(true));
  useCommand("goList", () => setPickerOpen(true));
  // Closing the panel puts focus back on the task's row, so the keyboard carries on from there.
  const closePanel = () => {
    const closed = selectedId;
    select(null);
    if (closed) focusTask(closed);
  };
  useCommand("close", drawerOpen ? dismissDrawer : selectedId ? closePanel : undefined);
  // The open drawer covers the list, so the list's keys wait until it closes. Registered as the drawer opens, these
  // come after the list's own and so are tried first. (Enter stays free for the drawer's links.)
  const covered = drawerOpen ? () => {} : undefined;
  useCommand("next", covered);
  useCommand("collapse", covered);
  useCommand("expand", covered);
  useCommand("previous", covered);
  useCommand("complete", covered);
  useCommand("rename", covered);
  useCommand("toggleLabel1", covered);
  useCommand("toggleLabel2", covered);
  useCommand("toggleLabel3", covered);
  useCommand("toggleLabel4", covered);
  useCommand("delete", covered);
  useCommand("toggleCompleted", covered);
  useCommand("capture", covered);
  useCommand("newTask", covered);
  useCommand("newSubtask", covered);
  useCommand("pasteSubtasks", covered);
  useCommand("duplicate", covered);
  useCommand("reopenSubtasks", covered);

  // However a new task's panel closes (Escape, Done, another task, another screen), a task left as it was made goes.
  const discard = useDiscardUntouched();
  const shownTask = useRef(selectedId);
  useEffect(() => {
    const was = shownTask.current;
    shownTask.current = selectedId;
    const made = was && was !== selectedId ? takeMade(was) : null;
    if (made) void discard(made);
  }, [selectedId]);

  // Going anywhere (a link, a g chord, search) closes the drawer.
  useEffect(() => setDrawerOpen(false), [location]);


  // The drawer is for narrow screens: close it when the window widens to the desktop layout.
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const desktop = window.matchMedia("(min-width: 900px)");
    const onChange = (e: { matches: boolean }) => { if (e.matches) setDrawerOpen(false); };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, []);

  return (
    <ContextFilterProvider>
      <ToastProvider>
        <div className={["shell", drawerOpen && "drawer-open", selectedId && "detail-open"].filter(Boolean).join(" ")}>
          <TopBar>
            <button ref={menu} type="button" className="quiet topbar-menu" aria-label="Menu" aria-expanded={drawerOpen} aria-controls="sidebar" onClick={() => setDrawerOpen((o) => !o)}>
              <MenuIcon />
            </button>
            <span className="topbar-title"><Logo />Claudia</span>
          </TopBar>
          <Sidebar onNavigate={close} drawerOpen={drawerOpen} onCloseDrawer={dismissDrawer} />
          {drawerOpen && <div className="backdrop" aria-hidden="true" onClick={dismissDrawer} />}
          <main className="content">
            <Switch>
              <Route path="/"><Home /></Route>
              <Route path="/list/:id">{(p) => <ListScreen id={p.id} />}</Route>
              <Route path="/filter/:id">{(p) => <SmartViewScreen id={p.id} />}</Route>
              <Route path="/search"><SearchScreen /></Route>
              <Route path="/dashboard"><Dashboard /></Route>
              <Route path="/settings"><SettingsScreen /></Route>
              <Route path="/labels"><Redirect to="/settings" replace /></Route>
              <Route path="/:view">{(p) => <ViewScreen id={p.view} />}</Route>
              <Route><NotFound /></Route>
            </Switch>
          </main>
          {selectedId && <TaskDetail key={selectedId} id={selectedId} onClose={closePanel} />}
          {helpOpen && <Shortcuts onClose={() => setHelpOpen(false)} />}
          {pickerOpen && <ListPicker onClose={() => setPickerOpen(false)} onPick={(c) => { setPickerOpen(false); navigate(c.href); }} />}
          {GO.map(([id, to]) => <GoCommand key={id} id={id} to={to} />)}
          <UndoCommands />
          <ColourSync />
        </div>
      </ToastProvider>
    </ContextFilterProvider>
  );
}
