import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { createPortal } from "react-dom";
import type { ModelOption } from "../chat/native";
import type { MessageKey } from "../i18n";
import { SearchIcon } from "./icons";
import {
  arrangeModelMenu,
  placeModelMenu,
  providerLabel,
  revealScrollDelta,
  readRecentModelIds,
  reasoningChoices,
  rememberRecentModel,
  type MenuPlacement,
} from "./model-menu";
import { useOverlay } from "./overlays";
import { anchoredMenuOpen, useOutsideOverlay } from "./popovers";

function reasoningLabel(t: (key: MessageKey) => string, level: string): string {
  const key = `model.level.${level}` as MessageKey;
  const label = t(key);
  return label === key ? level : label;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function useSheet(): boolean {
  const [sheet, setSheet] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 800px)");
    const apply = () => setSheet(query.matches);
    apply();
    query.addEventListener("change", apply);
    return () => query.removeEventListener("change", apply);
  }, []);
  return sheet;
}

export function ModelPicker(props: {
  t: (key: MessageKey) => string;
  label: string;
  reasoning: string;
  fast: boolean;
  models: ModelOption[];
  onOpen: () => void;
  onApply: (patch: { model?: string; reasoning?: string; fast?: boolean }) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [place, setPlace] = useState<MenuPlacement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const covered = useOutsideOverlay(root);
  const shown = anchoredMenuOpen(open, covered);
  const sheet = useSheet();
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  useOverlay("model", shown, close);

  const selected = props.models.find((model) => model.id === props.label);
  const levels = reasoningChoices(
    selected?.reasoning ?? ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
  );
  const showFast = selected ? selected.supportsFast !== false : true;
  const menu = arrangeModelMenu({
    models: props.models,
    currentId: props.label,
    query,
    recentIds: recent,
    labels: { current: props.t("model.current"), recent: props.t("model.recent") },
  });
  const index = Math.min(active, Math.max(menu.options.length - 1, 0));
  const levelKey = levels.join(",");
  const activeId = menu.options.length > 0 ? `model-opt-${index}` : undefined;

  useEffect(() => {
    if (covered) setOpen(false);
  }, [covered]);

  useEffect(() => {
    if (!shown) return;
    setQuery("");
    setActive(0);
    setRecent(readRecentModelIds(browserStorage()));
    const frame = window.requestAnimationFrame(() => search.current?.focus());
    const onFocus = (event: FocusEvent) => {
      const next = event.target;
      if (!(next instanceof Node)) return;
      if (root.current?.contains(next) || layer.current?.contains(next)) return;
      setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      const next = event.target;
      if (!(next instanceof Node)) return;
      if (root.current?.contains(next) || layer.current?.contains(next)) return;
      setOpen(false);
    };
    document.addEventListener("focusin", onFocus);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("focusin", onFocus);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [shown]);

  useLayoutEffect(() => {
    if (!shown || sheet) return;
    const measure = () => {
      const rect = trigger.current?.getBoundingClientRect();
      if (!rect) return;
      const viewport = window.visualViewport;
      const offsetLeft = viewport?.offsetLeft ?? 0;
      const offsetTop = viewport?.offsetTop ?? 0;
      setPlace(
        placeModelMenu({
          anchor: {
            top: rect.top - offsetTop,
            right: rect.right - offsetLeft,
            bottom: rect.bottom - offsetTop,
            left: rect.left - offsetLeft,
          },
          viewport: {
            width: viewport?.width ?? window.innerWidth,
            height: viewport?.height ?? window.innerHeight,
          },
        }),
      );
    };
    measure();
    window.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("resize", measure);
    window.visualViewport?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("resize", measure);
      window.visualViewport?.removeEventListener("scroll", measure);
    };
  }, [shown, sheet]);

  useEffect(() => {
    if (!shown) return;
    layer.current
      ?.querySelector<HTMLElement>("[data-active=true]")
      ?.scrollIntoView({ block: "nearest" });
  }, [shown, index, query, menu.options.length]);

  useEffect(() => {
    if (!shown) return;
    const selected = layer.current?.querySelector<HTMLElement>(
      ".model-levels [aria-checked=true]",
    );
    const scroller = selected?.closest<HTMLElement>(".model-levels");
    if (!selected || !scroller) return;
    // Scroll only the chip row. scrollIntoView would also scroll the menu,
    // and centering the selection clips the start of the row.
    scroller.scrollLeft += revealScrollDelta(
      scroller.getBoundingClientRect(),
      selected.getBoundingClientRect(),
    );
  }, [shown, props.reasoning, levelKey]);

  const pickModel = (id: string) => {
    const storage = browserStorage();
    if (props.label && props.label !== id) rememberRecentModel(storage, props.label);
    setRecent(rememberRecentModel(storage, id));
    props.onApply({ model: id });
  };

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    const last = Math.max(menu.options.length - 1, 0);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive(Math.min(index + 1, last));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive(Math.max(index - 1, 0));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActive(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActive(last);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const choice = menu.options[index];
      if (choice) pickModel(choice.id);
    }
  };

  const chip = props.models.find((model) => model.id === props.label)?.label ?? props.label;
  let optionAt = -1;

  const menuStyle: CSSProperties = sheet
    ? {}
    : {
        top: place?.top,
        bottom: place?.bottom,
        left: place?.left,
        width: place?.width,
        maxHeight: place?.maxHeight,
      };

  const surface = shown ? (
    <div className={sheet ? "model-layer sheet" : "model-layer"} ref={layer}>
      {sheet ? (
        <button
          type="button"
          className="model-scrim"
          aria-label={props.t("nav.close")}
          onClick={close}
        />
      ) : null}
      <div
        className="model-menu"
        data-testid="model-menu"
        role="dialog"
        aria-label={props.t("model.open")}
        style={menuStyle}
      >
        {sheet ? <div className="model-grabber" aria-hidden="true" /> : null}
        <label className="model-search">
          <SearchIcon />
          <input
            ref={search}
            data-testid="model-search"
            value={query}
            placeholder={props.t("model.search")}
            aria-label={props.t("model.search")}
            aria-autocomplete="list"
            aria-controls="model-listbox"
            aria-activedescendant={activeId}
            role="combobox"
            aria-expanded="true"
            spellCheck={false}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onSearchKey}
          />
        </label>
        <div
          className="model-scroll"
          id="model-listbox"
          role="listbox"
          aria-label={props.t("model.open")}
        >
          {menu.rows.map((row) => {
            if (row.kind === "heading") {
              return (
                <p key={row.id} className="model-heading">
                  {row.label}
                </p>
              );
            }
            optionAt += 1;
            const at = optionAt;
            const current = row.model.id === props.label;
            return (
              <button
                key={row.key}
                type="button"
                id={`model-opt-${at}`}
                role="option"
                aria-selected={at === index}
                data-active={at === index ? "true" : "false"}
                data-testid={row.pinned ? `model-pin-${row.model.id}` : `model-${row.model.id}`}
                className={current ? "model-option picked" : "model-option"}
                onMouseEnter={() => setActive(at)}
                onClick={() => pickModel(row.model.id)}
              >
                <span>{row.model.label}</span>
                {current ? (
                  <span className="model-check" aria-hidden="true">
                    ✓
                  </span>
                ) : row.key.startsWith("recent:") ? (
                  <span className="model-option-meta">{providerLabel(row.model.provider)}</span>
                ) : null}
              </button>
            );
          })}
          {menu.options.length === 0 ? (
            <p className="model-empty">{props.t("model.empty")}</p>
          ) : null}
        </div>
        {levels.length > 0 || showFast ? (
          <div className="model-foot">
            {levels.length > 0 ? (
              <div>
                <p className="model-foot-label" id="model-reasoning-label">
                  {props.t("model.reasoning")}
                </p>
                <div
                  className="model-levels"
                  role="radiogroup"
                  aria-labelledby="model-reasoning-label"
                >
                  {levels.map((level) => (
                    <button
                      key={level}
                      type="button"
                      role="radio"
                      aria-checked={props.reasoning === level}
                      data-level={level}
                      onClick={() => props.onApply({ reasoning: level })}
                    >
                      {reasoningLabel(props.t, level)}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {showFast ? (
              <div className="model-fast">
                <div>
                  <p className="model-foot-label">{props.t("model.fast")}</p>
                  <p>{props.t("model.fastHint")}</p>
                </div>
                <button
                  type="button"
                  className="model-switch"
                  role="switch"
                  aria-checked={props.fast}
                  aria-label={props.t("model.fast")}
                  data-testid="model-fast"
                  onClick={() => props.onApply({ fast: !props.fast })}
                >
                  <span />
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  ) : null;

  return (
    <div className="model-picker" ref={root}>
      <button
        ref={trigger}
        type="button"
        className="text-btn model-chip"
        data-testid="model-open"
        aria-expanded={shown}
        aria-haspopup="dialog"
        onClick={() => {
          setOpen((value) => !value);
          props.onOpen();
        }}
      >
        <span className="model-chip-label">
          {chip}
          {props.fast ? ` · ${props.t("model.fastShort")}` : ""}
        </span>
        <span className="model-chip-caret" aria-hidden="true">
          ▾
        </span>
      </button>
      {surface && typeof document !== "undefined" ? createPortal(surface, document.body) : null}
    </div>
  );
}
