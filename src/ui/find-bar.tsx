import { useEffect, useRef, useState } from "react";
import type { MessageKey } from "../i18n";
import { findMatches, stepMatch } from "../chat/find";
import { useOverlay } from "./overlays";

const ROWS = ".chat [data-message-id]";

function clearMarks() {
  for (const node of document.querySelectorAll(".search-hit, .search-current")) {
    node.classList.remove("search-hit", "search-current");
  }
}

/** Search inside the open conversation. Enter goes to the previous hit, Shift+Enter forward. */
export function FindBar(props: {
  t: (key: MessageKey) => string;
  revision: unknown;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<HTMLElement[]>([]);
  const [current, setCurrent] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  useOverlay("find", true, () => props.onClose());

  useEffect(() => {
    input.current?.focus();
    return clearMarks;
  }, []);

  useEffect(() => {
    clearMarks();
    const rows = [...document.querySelectorAll<HTMLElement>(ROWS)];
    const found = findMatches(
      rows.map((row) => row.innerText),
      query,
    ).map((index) => rows[index]);
    for (const row of found) row.classList.add("search-hit");
    setHits(found);
    setCurrent(found.length ? found.length - 1 : -1);
  }, [query, props.revision]);

  useEffect(() => {
    for (const node of document.querySelectorAll(".search-current")) {
      node.classList.remove("search-current");
    }
    const row = hits[current];
    if (!row) return;
    row.classList.add("search-current");
    row.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [hits, current]);

  const go = (step: 1 | -1) => setCurrent((at) => stepMatch(at, hits.length, step));

  return (
    <div className="find-bar" role="search" data-testid="find-bar">
      <input
        ref={input}
        value={query}
        data-testid="find-input"
        placeholder={props.t("find.placeholder")}
        aria-label={props.t("find.placeholder")}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            go(event.shiftKey ? 1 : -1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            props.onClose();
          }
        }}
      />
      <span className="find-count" aria-live="polite" data-testid="find-count">
        {query.trim() ? (hits.length ? `${current + 1}/${hits.length}` : props.t("find.none")) : ""}
      </span>
      <button
        type="button"
        className="ghost"
        aria-label={props.t("find.previous")}
        title={props.t("find.previous")}
        disabled={!hits.length}
        onClick={() => go(-1)}
      >
        ↑
      </button>
      <button
        type="button"
        className="ghost"
        aria-label={props.t("find.next")}
        title={props.t("find.next")}
        disabled={!hits.length}
        onClick={() => go(1)}
      >
        ↓
      </button>
      <button
        type="button"
        className="ghost"
        aria-label={props.t("nav.close")}
        title={props.t("nav.close")}
        data-testid="find-close"
        onClick={props.onClose}
      >
        ×
      </button>
    </div>
  );
}
