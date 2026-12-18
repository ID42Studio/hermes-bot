import { useEffect, useMemo, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import {
  attentionTitle,
  botForSession,
  failedJobs,
  failureKey,
  type Waiting,
} from "../chat/attention";
import type { PreviewEntry } from "../chat/preview";
import type { CronJob } from "../tasks/model";
import { scopedKey, useActiveConnection } from "../connection-scope";
import { Modal } from "./modal";
import { notify, setWindowTitle } from "./notify";

type T = (key: MessageKey) => string;

function readSeen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(scopedKey("failed-seen")) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : []);
  } catch {
    return new Set();
  }
}

function storeSeen(seen: Set<string>): void {
  try {
    localStorage.setItem(scopedKey("failed-seen"), JSON.stringify([...seen].slice(-200)));
  } catch {
    // Dismissals still hold for this session.
  }
}

export interface Attention {
  waiting: (Waiting & { bot: string })[];
  failed: CronJob[];
  dismissFailed: (job: CronJob) => void;
  count: number;
}

/**
 * What needs the user: open approvals, questions and secrets, plus failed
 * schedule runs not dismissed yet. Keeps the window title count and sends a
 * system notification for each new item the user is not looking at.
 */
export function useAttention(input: {
  t: T;
  appName: string;
  waiting: Waiting[];
  previews: Record<string, PreviewEntry>;
  jobs: CronJob[];
  viewingBot: string | null;
  labelFor: (bot: string) => string;
  notifyEnabled: boolean;
}): Attention {
  const [seen, setSeen] = useState(readSeen);
  // Dismissals belong to one gateway: reload them when the connection changes.
  const connection = useActiveConnection();
  const [seenFor, setSeenFor] = useState(connection);
  if (seenFor !== connection) {
    setSeenFor(connection);
    setSeen(readSeen());
  }
  const notified = useRef(new Set<string>());
  const waiting = useMemo(
    () =>
      input.waiting.map((item) => ({
        ...item,
        bot: botForSession(input.previews, item.sessionId),
      })),
    [input.waiting, input.previews],
  );
  const failed = useMemo(
    () => failedJobs(input.jobs).filter((job) => !seen.has(failureKey(job))),
    [input.jobs, seen],
  );
  const count = waiting.length + failed.length;

  useEffect(() => {
    void setWindowTitle(attentionTitle(input.appName, count)).catch(() => undefined);
  }, [count, input.appName]);

  useEffect(() => {
    if (!input.notifyEnabled) return;
    const away = typeof document !== "undefined" && document.hidden;
    for (const item of waiting) {
      if (notified.current.has(item.id)) continue;
      notified.current.add(item.id);
      if (!away && item.bot && item.bot === input.viewingBot) continue;
      const who = item.bot ? input.labelFor(item.bot) : input.appName;
      void notify(who, input.t(`attention.${item.kind}` as MessageKey)).catch(() => undefined);
    }
    for (const job of failed) {
      const key = `cron:${failureKey(job)}`;
      if (notified.current.has(key)) continue;
      notified.current.add(key);
      void notify(input.appName, input.t("attention.failed").replace("{name}", job.name)).catch(
        () => undefined,
      );
    }
  }, [waiting, failed, input]);

  return {
    waiting,
    failed,
    count,
    dismissFailed: (job) =>
      setSeen((current) => {
        const next = new Set(current);
        next.add(failureKey(job));
        storeSeen(next);
        return next;
      }),
  };
}

/** The inbox at the top of the sidebar. Hidden when nothing needs the user. */
export function PendingBox(props: {
  t: T;
  attention: Attention;
  labelFor: (bot: string) => string;
  onOpenBot: (bot: string) => void;
  onOpenTasks: () => void;
}) {
  const { waiting, failed } = props.attention;
  if (waiting.length + failed.length === 0) return null;
  return (
    <section
      className="pending-box"
      data-testid="pending-box"
      aria-label={props.t("attention.title")}
    >
      <h2>
        {props.t("attention.title")} <span className="count">{props.attention.count}</span>
      </h2>
      <ul>
        {waiting.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              data-testid={`pending-${item.id}`}
              disabled={!item.bot}
              onClick={() => props.onOpenBot(item.bot)}
            >
              <strong>
                {item.bot ? props.labelFor(item.bot) : props.t("attention.otherChat")}
              </strong>
              <span>{props.t(`attention.${item.kind}` as MessageKey)}</span>
            </button>
          </li>
        ))}
        {failed.map((job) => (
          <li key={failureKey(job)} className="failed">
            <button
              type="button"
              data-testid={`pending-cron-${job.id}`}
              onClick={props.onOpenTasks}
            >
              <strong>{job.name || job.id}</strong>
              <span>{props.t("attention.failedShort")}</span>
            </button>
            <button
              type="button"
              className="ghost dismiss"
              aria-label={props.t("attention.dismiss")}
              title={props.t("attention.dismiss")}
              onClick={() => props.attention.dismissFailed(job)}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export interface SwitchTarget {
  id: string;
  kind: "bot" | "room";
  label: string;
  hint: string;
}

/** Ctrl+K: type to filter bots and rooms, Enter opens the first match. */
export function QuickSwitcher(props: {
  t: T;
  targets: SwitchTarget[];
  onPick: (target: SwitchTarget) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const needle = query.trim().toLowerCase();
  const matches = props.targets.filter(
    (target) =>
      !needle ||
      target.label.toLowerCase().includes(needle) ||
      target.id.toLowerCase().includes(needle),
  );
  const active = Math.min(index, Math.max(matches.length - 1, 0));
  return (
    <Modal label={props.t("switcher.title")} testId="quick-switcher" onClose={props.onClose}>
      <form
        className="switcher"
        onSubmit={(event) => {
          event.preventDefault();
          const target = matches[active];
          if (target) props.onPick(target);
        }}
      >
        <input
          autoFocus
          data-testid="switcher-input"
          value={query}
          placeholder={props.t("switcher.placeholder")}
          aria-label={props.t("switcher.title")}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setIndex((current) => Math.min(current + 1, matches.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setIndex((current) => Math.max(current - 1, 0));
            }
          }}
        />
        <ul role="listbox" aria-label={props.t("switcher.title")}>
          {matches.map((target, at) => (
            <li key={`${target.kind}:${target.id}`}>
              <button
                type="button"
                role="option"
                aria-selected={at === active}
                className={at === active ? "selected" : undefined}
                data-testid={`switch-${target.kind}-${target.id}`}
                onClick={() => props.onPick(target)}
              >
                <strong>{target.label}</strong>
                <span>{target.hint}</span>
              </button>
            </li>
          ))}
          {matches.length === 0 ? <li className="note">{props.t("switcher.empty")}</li> : null}
        </ul>
        <p className="note">{props.t("switcher.help")}</p>
      </form>
    </Modal>
  );
}

/** App-wide keys. Ignored while a dialog other than the switcher is open. */
export function useShortcuts(handlers: {
  onSwitcher: () => void;
  onBotIndex: (index: number) => void;
  /** Ctrl+Shift+1 to 9: the host's gateways, own first. */
  onGatewayIndex?: (index: number) => void;
  onTasks: () => void;
  onFind: () => void;
  /** Ctrl+N: a new conversation with the open bot. */
  onNewChat?: () => void;
  /** Ctrl+/: the list of shortcuts. */
  onShortcuts?: () => void;
  onEscape: () => boolean;
}) {
  const ref = useRef(handlers);
  ref.current = handlers;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const mod = event.ctrlKey || event.metaKey;
      const dialog = document.querySelector(".modal");
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "k") {
        if (dialog && !dialog.matches("[data-testid=quick-switcher]")) return;
        event.preventDefault();
        ref.current.onSwitcher();
        return;
      }
      if (dialog) return;
      // Ctrl, not Cmd: Cmd+Shift+3 and 4 take screenshots on macOS. The code
      // names the key, because Shift turns event.key into a symbol.
      const gateway = /^Digit([1-9])$/.exec(event.code);
      if (event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey && gateway) {
        if (!ref.current.onGatewayIndex) return;
        event.preventDefault();
        ref.current.onGatewayIndex(Number(gateway[1]) - 1);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && /^[1-9]$/.test(event.key)) {
        event.preventDefault();
        ref.current.onBotIndex(Number(event.key) - 1);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f") {
        event.preventDefault();
        ref.current.onFind();
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "n") {
        if (!ref.current.onNewChat) return;
        event.preventDefault();
        ref.current.onNewChat();
        return;
      }
      // "/" by key, or by code for layouts where Shift is needed to type it.
      if (mod && !event.altKey && (event.key === "/" || event.code === "Slash")) {
        if (!ref.current.onShortcuts) return;
        event.preventDefault();
        ref.current.onShortcuts();
        return;
      }
      if (mod && event.shiftKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        ref.current.onTasks();
        return;
      }
      if (event.key === "Escape" && ref.current.onEscape()) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
