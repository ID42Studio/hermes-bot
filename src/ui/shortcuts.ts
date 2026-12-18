import type { MessageKey } from "../i18n";

/**
 * The app's keyboard shortcuts, for the sheet in Settings > General and
 * Ctrl+/. `mod` is Ctrl, or Cmd on macOS; `ctrl` stays Ctrl everywhere,
 * because Cmd+Shift+3 and 4 take screenshots on macOS. Keep this list in step
 * with useShortcuts in attention-ui.tsx.
 */
export interface Shortcut {
  keys: string[];
  label: MessageKey;
}

export const SHORTCUTS: { group: MessageKey; items: Shortcut[] }[] = [
  {
    group: "shortcuts.groupMove",
    items: [
      { keys: ["mod", "K"], label: "shortcuts.switcher" },
      { keys: ["mod", "1…9"], label: "shortcuts.botIndex" },
      { keys: ["ctrl", "shift", "1…9"], label: "shortcuts.gatewayIndex" },
      { keys: ["Esc"], label: "shortcuts.escape" },
    ],
  },
  {
    group: "shortcuts.groupChat",
    items: [
      { keys: ["mod", "N"], label: "shortcuts.newChat" },
      { keys: ["Enter"], label: "shortcuts.send" },
      { keys: ["shift", "Enter"], label: "shortcuts.newLine" },
      { keys: ["mod", "F"], label: "shortcuts.find" },
    ],
  },
  {
    group: "shortcuts.groupPanels",
    items: [
      { keys: ["mod", "shift", "T"], label: "shortcuts.activity" },
      { keys: ["mod", "/"], label: "shortcuts.sheet" },
    ],
  },
];

/** The keys as the keyboard prints them: ⌘ and ⇧ on a Mac, words elsewhere. */
export function keyLabels(keys: string[], mac: boolean): string[] {
  return keys.map((key) => {
    if (key === "mod") return mac ? "⌘" : "Ctrl";
    if (key === "ctrl") return mac ? "⌃" : "Ctrl";
    if (key === "shift") return mac ? "⇧" : "Shift";
    return key;
  });
}
