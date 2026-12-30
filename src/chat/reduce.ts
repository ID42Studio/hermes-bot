import type { ChatFile } from "../files/refs";
import type { GatewayEvent } from "../protocol/frames";
import { presentStoredText } from "./notice";

export interface TranscriptRow {
  role?: string;
  text?: string | null;
  content?: unknown;
  name?: string | null;
  tool_call_id?: string | null;
  row_id?: number | null;
  display_kind?: string | null;
  args?: Record<string, unknown> | null;
  reasoning?: string | null;
  duration_s?: number | null;
}

export interface TimelineItem {
  kind: "message" | "status" | "error";
  id: string;
  role?: "user" | "assistant";
  text: string;
  streaming?: boolean;
  /** Room speaker, when this row belongs to one bot. */
  actor?: string;
  /** Room member handle used when a reply should @mention that bot. */
  handle?: string;
  /** Client thread id, so a room echo can keep the local attachment cards. */
  threadId?: string;
  files?: ChatFile[];
  /** Collapsed gateway or delivery notice, not a chat bubble. */
  notice?: boolean;
}

function textOf(row: TranscriptRow): string {
  if (typeof row.text === "string") return row.text;
  if (typeof row.content === "string") return row.content;
  return "";
}

/** History shows the conversation only. Tool rows and reasoning sidecars stay off the transcript. */
export function timelineFromTranscript(rows: TranscriptRow[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  rows.forEach((row, index) => {
    if (row.display_kind === "hidden") return;
    const role = (row.role ?? "").toLowerCase();
    if (role !== "user" && role !== "assistant") return;
    const presented = presentStoredText(textOf(row), row.display_kind);
    if (!presented) return;
    const id = row.row_id != null ? `row-${row.row_id}` : `row-${index}`;
    items.push({
      kind: "message",
      id,
      role,
      text: presented.text,
      ...(presented.notice ? { notice: true } : {}),
    });
  });
  return items;
}

/** A reply born in this run. The working line and the answer share its row. */
export function isRunDraft(item: TimelineItem): boolean {
  return (
    item.kind === "message" &&
    item.role === "assistant" &&
    (item.id.startsWith("live-") || item.id === "inflight-assistant")
  );
}

// Hermes emits a sorted set of rejected fields without a diagnostic code.
function isReasoningRetry(text: string): boolean {
  if (/[\r\n\u2028\u2029]/.test(text)) return false;
  const line = text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^\u26a0\ufe0f? ?/, "");
  const match = /^\S+ rejected replayed (.+) — retrying without it for this model\.$/.exec(line);
  if (!match) return false;
  const fields = match[1].split(", ");
  return fields.every(
    (key, i) => /^reasoning(?:_content|_details)?$/.test(key) && (i === 0 || fields[i - 1] < key),
  );
}

export function applyEvent(items: TimelineItem[], event: GatewayEvent): TimelineItem[] {
  const next = items.map((item) => ({ ...item }));
  const payload = event.payload ?? {};

  if (event.type === "message.start") {
    next.push({
      kind: "message",
      id: `live-${event.seq ?? next.length}`,
      role: "assistant",
      text: "",
      streaming: true,
    });
    return next;
  }

  if (event.type === "message.delta" || event.type === "message.interim") {
    const chunk = typeof payload.text === "string" ? payload.text : "";
    if (!chunk) return next;
    const live = [...next]
      .reverse()
      .find((item) => item.kind === "message" && item.role === "assistant" && item.streaming);
    if (live) {
      live.text += chunk;
      return next;
    }
    next.push({
      kind: "message",
      id: `live-${event.seq ?? next.length}`,
      role: "assistant",
      text: chunk,
      streaming: true,
    });
    return next;
  }

  if (event.type === "message.complete") {
    const live = [...next]
      .reverse()
      .find((item) => item.kind === "message" && item.role === "assistant" && item.streaming);
    const full = typeof payload.text === "string" ? payload.text : "";
    const presented = full ? presentStoredText(full) : null;
    if (live) {
      live.streaming = false;
      if (presented && payload.response_reused !== true) {
        live.text = presented.text;
        if (presented.notice) live.notice = true;
      }
      if (!live.text) {
        const index = next.indexOf(live);
        if (index >= 0) next.splice(index, 1);
      }
      return next;
    }
    if (presented) {
      next.push({
        kind: "message",
        id: `done-${event.seq ?? next.length}`,
        role: "assistant",
        text: presented.text,
        ...(presented.notice ? { notice: true } : {}),
      });
    }
    return next;
  }

  if (event.type === "status.update" && (payload.kind === "process" || payload.kind === "goal"))
    return items;
  if (
    event.type.startsWith("subagent.") ||
    event.type === "todo.updated" ||
    event.type === "cron.changed" ||
    event.type === "background.complete" ||
    event.type === "prompt.background"
  ) {
    return items;
  }

  if (event.type === "status.update" || event.type === "agent.print") {
    const text = typeof payload.text === "string" ? payload.text : "";
    if (isReasoningRetry(text)) return items;
    if (text) next.push({ kind: "status", id: `status-${event.seq ?? next.length}`, text });
    return next;
  }

  if (event.type === "error") {
    const text = typeof payload.message === "string" ? payload.message : "error";
    next.push({ kind: "error", id: `error-${event.seq ?? next.length}`, text });
  }

  return next;
}

export interface RoomActivityEvent {
  kind: string;
  event_id: string;
  seq: number;
  actor?: { display_name?: string | null; profile?: string | null };
  payload?: Record<string, unknown>;
}

/** Project a room log into user and member messages. Tool and reasoning events are not transcript rows. */
export function timelineFromRoom(events: RoomActivityEvent[]): TimelineItem[] {
  const items: TimelineItem[] = [];
  for (const event of events) {
    const actor = event.actor?.display_name || event.actor?.profile || "";
    const handle = event.actor?.profile || "";
    const raw = typeof event.payload?.text === "string" ? event.payload.text : "";
    const presented = raw ? presentStoredText(raw) : null;
    if (event.kind === "message.user") {
      if (raw && !presented) continue;
      const thread = typeof event.payload?.thread_id === "string" ? event.payload.thread_id : "";
      items.push({
        kind: "message",
        id: event.event_id,
        role: "user",
        text: presented?.text ?? "",
        ...(presented?.notice ? { notice: true } : {}),
        ...(thread ? { threadId: thread } : {}),
      });
      continue;
    }
    if (event.kind === "message.member" && presented) {
      items.push({
        kind: "message",
        id: event.event_id,
        role: "assistant",
        text: presented.text,
        actor,
        handle,
        ...(presented.notice ? { notice: true } : {}),
      });
    }
  }
  return items;
}

export function applyInflight(
  items: TimelineItem[],
  inflight: { user?: string; assistant?: string; streaming?: boolean } | null | undefined,
): TimelineItem[] {
  if (!inflight) return items;
  const next = items.map((item) => ({ ...item }));
  if (inflight.user) {
    const last = next.at(-1);
    const already = last?.kind === "message" && last.role === "user" && last.text === inflight.user;
    if (!already)
      next.push({ kind: "message", id: "inflight-user", role: "user", text: inflight.user });
  }
  if (inflight.assistant || inflight.streaming) {
    next.push({
      kind: "message",
      id: "inflight-assistant",
      role: "assistant",
      text: inflight.assistant ?? "",
      streaming: inflight.streaming === true,
    });
  }
  return next;
}

/** The user's own message, shown before the gateway confirms it. A retry shows it once. */
export function withSentMessage(
  items: TimelineItem[],
  text: string,
  files: ChatFile[],
): TimelineItem[] {
  const last = items.at(-1);
  if (
    last?.kind === "message" &&
    last.role === "user" &&
    last.text === text &&
    last.id.startsWith("local-")
  )
    return items;
  return [
    ...items,
    { kind: "message", id: `local-${crypto.randomUUID()}`, role: "user", text, files },
  ];
}
