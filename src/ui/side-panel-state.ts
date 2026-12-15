export type SideTab = "activity" | "library";

const OPEN_KEY = "hermes.sidePanel.open";
const TAB_KEY = "hermes.sidePanel.tab";

type Store = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function browserStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Older builds stored a tab per tool. Those names fold into the two panes. */
const LEGACY: Record<string, SideTab> = {
  activity: "activity",
  library: "library",
  bot: "activity",
  history: "activity",
  tasks: "activity",
  room: "activity",
  files: "library",
};

/** Remember whether the conversation panel was open. Closed when storage is unavailable. */
export function readSidePanelOpen(storage: Store | null = browserStorage()): boolean {
  try {
    return storage?.getItem(OPEN_KEY) === "1";
  } catch {
    return false;
  }
}

/** Last pane the user left open. Activity is the first visit. */
export function readSidePanelTab(storage: Store | null = browserStorage()): SideTab {
  try {
    const value = storage?.getItem(TAB_KEY) ?? "";
    return LEGACY[value] ?? "activity";
  } catch {
    return "activity";
  }
}

export function storeSidePanel(
  open: boolean,
  tab: SideTab,
  storage: Store | null = browserStorage(),
): void {
  try {
    storage?.setItem(OPEN_KEY, open ? "1" : "0");
    storage?.setItem(TAB_KEY, tab);
  } catch {
    // Private mode can reject localStorage. The in-memory choice still applies.
  }
}

/** Both a bot chat and a room use the same two panes. */
export function resolveSideTab(_surface: "bot" | "room", tab: SideTab): SideTab {
  return tab === "library" ? "library" : "activity";
}
