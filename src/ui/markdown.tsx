import DOMPurify from "dompurify";
import { marked } from "marked";
import { useEffect, useMemo, useRef } from "react";
import { openExternal } from "./open-external";

marked.use({ gfm: true, breaks: true });

/**
 * Keep each table in its own scroller. Cell text sits in a div so a column can
 * wrap at a readable width; the scroller, not the bubble, takes the extra width.
 */
export function wrapTables(html: string): string {
  return html.replace(/<table\b[\s\S]*?<\/table>/gi, (table) => {
    const fitted = table.replace(
      /<(th|td)\b([^>]*)>([\s\S]*?)<\/\1>/gi,
      (_all, tag: string, attrs: string, inner: string) =>
        `<${tag}${attrs}><div class="cell">${inner}</div></${tag}>`,
    );
    return `<div class="table-frame"><div class="table-scroll">${fitted}</div></div>`;
  });
}

/** A message is text from a bot, and a bot repeats what it reads: no field in it may ask for anything. */
const FORBIDDEN_TAGS = [
  "form",
  "button",
  "textarea",
  "select",
  "option",
  "optgroup",
  "datalist",
  "fieldset",
  "legend",
  "style",
  "map",
  "area",
  "dialog",
];

/** Message HTML that is safe to put on the page. Task list checkboxes stay, disabled. */
export function messageHtml(text: string): string {
  const parsed = marked.parse(text, { async: false });
  const holder = document.createElement("template");
  holder.innerHTML = DOMPurify.sanitize(parsed, { FORBID_TAGS: FORBIDDEN_TAGS });
  for (const input of holder.content.querySelectorAll("input")) {
    if (input.getAttribute("type")?.toLowerCase() === "checkbox")
      input.setAttribute("disabled", "");
    else input.remove();
  }
  return wrapTables(holder.innerHTML);
}

/** Which horizontal edges of a table still have columns out of view. */
export function tableOverflow(
  scrollLeft: number,
  scrollWidth: number,
  clientWidth: number,
): string {
  const max = scrollWidth - clientWidth;
  if (max <= 2) return "none";
  const start = scrollLeft > 2;
  const end = max - scrollLeft > 2;
  if (start && end) return "both";
  if (start) return "start";
  if (end) return "end";
  return "none";
}

export function Markdown({ text }: { text: string }) {
  const root = useRef<HTMLDivElement>(null);
  const html = useMemo(() => messageHtml(text), [text]);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const frames = [...node.querySelectorAll<HTMLElement>(".table-frame")];
    const cleanups: Array<() => void> = [];
    for (const frame of frames) {
      const scroller = frame.querySelector<HTMLElement>(".table-scroll");
      if (!scroller) continue;
      const update = () => {
        const header = scroller.querySelector("tr");
        const count = header ? header.children.length : 1;
        const width = scroller.clientWidth;
        const fit = Math.max(1, Math.min(count, Math.floor(width / 148) || 1));
        const col = Math.max(96, Math.floor((width - fit) / fit));
        const sized = `${col}px`;
        if (frame.style.getPropertyValue("--col") !== sized)
          frame.style.setProperty("--col", sized);
        const state = tableOverflow(
          scroller.scrollLeft,
          scroller.scrollWidth,
          scroller.clientWidth,
        );
        if (frame.getAttribute("data-overflow") !== state)
          frame.setAttribute("data-overflow", state);
      };
      update();
      scroller.addEventListener("scroll", update, { passive: true });
      const observer = new ResizeObserver(update);
      observer.observe(scroller);
      const table = scroller.querySelector("table");
      if (table) observer.observe(table);
      cleanups.push(() => {
        scroller.removeEventListener("scroll", update);
        observer.disconnect();
      });
    }
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [html]);

  return (
    <div
      ref={root}
      className="markdown"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const anchor = (event.target as HTMLElement).closest("a");
        if (!anchor) return;
        // A link inside an SVG can carry its address in xlink:href.
        const href = anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href");
        if (href?.startsWith("#")) return;
        event.preventDefault();
        if (href) void openExternal(href);
      }}
    />
  );
}
