import { RpcError } from "../protocol/frames";
import { FeatureError } from "../protocol/failure";
import type { GatewayEvent } from "../protocol/frames";

export type TodoStatus = "pending" | "in_progress" | "completed" | "cancelled";

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  parent?: string;
}

export interface SubagentRow {
  id: string;
  goal: string;
  status: string;
  delegationId: string;
  parentId: string;
  startedAt: number | null;
  /** Live session the Webapp can watch. Absent on rows built before this field existed. */
  childSessionId?: string;
  /** Session the row belongs to, when it is not the open chat. */
  sessionId?: string;
}

export interface ProcessRow {
  id: string;
  command: string;
  status: string;
  startedAt: number | null;
  uptimeSeconds: number;
  childSessionId?: string;
  sessionId?: string;
}

export interface CronJob {
  id: string;
  name: string;
  schedule: string;
  nextRunAt: string | number | null;
  lastRunAt: string | number | null;
  lastStatus: string;
  enabled: boolean;
  running?: boolean;
  sessionId?: string;
  startedAt?: number | null;
}

export interface RosterCounts {
  subagents: number;
  background: number;
}

export interface TaskBoard {
  subagents: SubagentRow[];
  processes: ProcessRow[];
  jobs: CronJob[];
  todosBySession: Record<string, TodoItem[]>;
  hidden: { subagents: boolean; processes: boolean; cron: boolean };
  roster: Record<string, RosterCounts>;
}

const TODO_STATUSES: readonly TodoStatus[] = ["pending", "in_progress", "completed", "cancelled"];

export const TASK_PANEL_POLL_MS = 15_000;
/** Least time between two panel reloads asked by events. */
export const PANEL_REFRESH_GAP_MS = 1500;

export function emptyBoard(): TaskBoard {
  return {
    subagents: [],
    processes: [],
    jobs: [],
    todosBySession: {},
    hidden: { subagents: false, processes: false, cron: false },
    roster: {},
  };
}

export function isUnavailableFeature(error: unknown): boolean {
  const code =
    error instanceof RpcError
      ? error.code
      : error instanceof FeatureError
        ? Number(error.rpcCode)
        : NaN;
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  // This gateway reports a missing method as 4001 not_found. The same code
  // with invalid_params is a real request bug and must stay visible.
  if (code === 4001 && message.includes("not_found")) return true;
  if (code === -32601 || code === 403 || code === 4003) return true;
  return (
    message.includes("method not found") ||
    message.includes("method not implemented") ||
    message.includes("forbidden")
  );
}

/** Permission denials are still logged. A missing method is not. */
export function shouldReportTaskFailure(error: unknown): boolean {
  if (!isUnavailableFeature(error)) return true;
  const code =
    error instanceof RpcError
      ? error.code
      : error instanceof FeatureError
        ? Number(error.rpcCode)
        : NaN;
  if (code === 403 || code === 4003) return true;
  const message = error instanceof Error ? error.message.toLowerCase() : "";
  return message.includes("forbidden");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isTodoStatus(value: unknown): value is TodoStatus {
  return typeof value === "string" && (TODO_STATUSES as readonly string[]).includes(value);
}

export function parseTodos(value: unknown): TodoItem[] {
  const list = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.todos)
      ? value.todos
      : [];
  return list.flatMap((item) => {
    if (!isRecord(item) || !isTodoStatus(item.status)) return [];
    const id = String(item.id ?? "").trim();
    const content = String(item.content ?? item.text ?? "").trim();
    const parent = String(item.parent ?? "").trim();
    if (!id || !content) return [];
    return [{ id, content, status: item.status, ...(parent && parent !== id ? { parent } : {}) }];
  });
}

/**
 * `process.list` sends `started_at` as a local ISO string (`2026-12-08T14:12:00`)
 * plus a frozen `uptime_seconds`. Subagent rows use a unix float, and some events
 * omit the field. A missing clock used to stay at 0s because the panel ignored `now`.
 */
export function startedAtMs(value: unknown, uptimeSeconds = 0, now = Date.now()): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    if (value > 1e12) return value;
    if (value > 1e9) return Math.round(value * 1000);
    if (value > 0 && value < 1e7) return now - value * 1000;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value.trim());
    if (!Number.isNaN(parsed)) return parsed;
  }
  if (uptimeSeconds > 0) return now - uptimeSeconds * 1000;
  return now;
}

/** First sentence of a goal, short enough for two lines. Raw proc/deleg ids are dropped. */
export function taskTitle(text: string): string {
  let flat = text.replace(/\s+/g, " ").trim();
  flat = flat
    .replace(/\b(?:proc|deleg|sub)_[A-Za-z0-9]+\b/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  flat = flat.replace(/^background process started:?\s*/i, "").trim();
  if (!flat) return "";
  const sentence = flat.split(/(?<=[.!?])\s+/)[0] ?? flat;
  if (sentence.length <= 96) return sentence;
  return `${sentence.slice(0, 95).trimEnd()}…`;
}

export function isProcessDoneNotice(text: string): boolean {
  return /(?:\bfinished\b|\bexited\b|\bcompleted\b|conclu|encerrou)/i.test(text);
}

export function processFromStatus(text: string, now = Date.now()): ProcessRow | null {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || isProcessDoneNotice(clean)) return null;
  const id =
    clean.match(/\b(proc_[A-Za-z0-9_-]+)\b/)?.[1] ??
    `status:${taskTitle(clean) || clean.slice(0, 80)}`;
  const command = taskTitle(clean);
  return {
    id,
    command,
    status: "running",
    startedAt: now,
    uptimeSeconds: 0,
  };
}

export function groupDelegations(rows: SubagentRow[]): {
  groups: { children: SubagentRow[] }[];
  lone: SubagentRow[];
} {
  const grouped = new Map<string, SubagentRow[]>();
  const lone: SubagentRow[] = [];
  for (const row of rows) {
    if (!row.delegationId) {
      lone.push(row);
      continue;
    }
    const list = grouped.get(row.delegationId) ?? [];
    list.push(row);
    grouped.set(row.delegationId, list);
  }
  return { groups: [...grouped.values()].map((children) => ({ children })), lone };
}

export function mergeProcesses(
  listed: ProcessRow[],
  current: ProcessRow[],
  listedSessions?: ReadonlySet<string>,
): ProcessRow[] {
  const live = listed.filter((row) => isLiveStatus(row.status));
  const extras = current.filter((row) => {
    if (!isLiveStatus(row.status)) return false;
    if (
      live.some(
        (item) => item.id === row.id || (row.command !== "" && item.command === row.command),
      )
    )
      return false;
    if (row.id.startsWith("status:")) return true;
    return Boolean(listedSessions && row.sessionId && !listedSessions.has(row.sessionId));
  });
  return [...live, ...extras];
}

/** Keep a live row whose session could not be listed, and do not reset a clock the list omitted. */
export function mergeSubagents(
  listed: SubagentRow[],
  current: SubagentRow[],
  listedSessions: ReadonlySet<string>,
): SubagentRow[] {
  const live = listed
    .filter((row) => isLiveStatus(row.status))
    .map((row) => {
      const prev = current.find((item) => item.id === row.id);
      return {
        ...row,
        startedAt: row.startedAt ?? prev?.startedAt ?? null,
        childSessionId: row.childSessionId || prev?.childSessionId || "",
      };
    });
  const extras = current.filter(
    (row) =>
      isLiveStatus(row.status) &&
      Boolean(row.sessionId) &&
      !listedSessions.has(row.sessionId ?? "") &&
      !live.some((item) => item.id === row.id),
  );
  return [...live, ...extras];
}

export function parseSubagents(value: unknown): SubagentRow[] {
  const list = isRecord(value) && Array.isArray(value.subagents) ? value.subagents : [];
  return list.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = String(item.subagent_id ?? "").trim();
    if (!id) return [];
    const status = String(item.status ?? "running");
    return [
      {
        id,
        goal: String(item.goal ?? "").trim() || id,
        status,
        delegationId: String(item.delegation_id ?? "").trim(),
        parentId: String(item.parent_id ?? "").trim(),
        startedAt:
          item.started_at == null || item.started_at === ""
            ? null
            : startedAtMs(item.started_at, 0),
        childSessionId: childSessionOf(item),
      },
    ];
  });
}

export function parseProcesses(value: unknown): ProcessRow[] {
  const list = isRecord(value) && Array.isArray(value.processes) ? value.processes : [];
  return list.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = String(item.session_id ?? item.process_id ?? "").trim();
    if (!id) return [];
    const command =
      String(item.command ?? "")
        .split("\n")[0]
        ?.trim() || id;
    const uptime = typeof item.uptime_seconds === "number" ? item.uptime_seconds : 0;
    return [
      {
        id,
        command,
        status: String(item.status ?? "running"),
        startedAt:
          item.started_at == null && item.started_epoch == null
            ? uptime > 0
              ? startedAtMs(undefined, uptime)
              : null
            : startedAtMs(item.started_at ?? item.started_epoch, uptime),
        uptimeSeconds: uptime,
        childSessionId: childSessionOf(item),
      },
    ];
  });
}

function scheduleOf(item: Record<string, unknown>): string {
  if (typeof item.schedule_display === "string" && item.schedule_display.trim())
    return item.schedule_display;
  const schedule = item.schedule;
  if (typeof schedule === "string") return schedule;
  if (isRecord(schedule)) {
    if (typeof schedule.display === "string" && schedule.display.trim()) return schedule.display;
    if (typeof schedule.expr === "string") return schedule.expr;
  }
  return "";
}

function executionOf(item: Record<string, unknown>): Record<string, unknown> | null {
  if (isRecord(item.live_execution)) return item.live_execution;
  if (isRecord(item.latest_execution)) return item.latest_execution;
  return null;
}

function jobIsRunning(item: Record<string, unknown>): boolean {
  const live = executionOf(item);
  const status = String(live?.status ?? item.state ?? "").toLowerCase();
  return status === "running" || status === "claimed";
}

function jobSessionOf(item: Record<string, unknown>): string {
  const live = executionOf(item) ?? {};
  const raw = item.session_id ?? item.cron_session_id ?? live.session_id ?? live.cron_session_id;
  return typeof raw === "string" ? raw.trim() : "";
}

function executionClock(item: Record<string, unknown>): number | null {
  const live = isRecord(item.live_execution) ? item.live_execution : null;
  const raw = live?.started_at ?? live?.startedAt;
  if (raw == null || raw === "") return null;
  return startedAtMs(raw, 0);
}

export function childSessionOf(item: Record<string, unknown>): string {
  const raw = item.child_session_id ?? item.childSessionId ?? item.cron_session_id;
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value || value.startsWith("proc_")) return "";
  return value;
}

export function sessionIdsOf(value: unknown): string[] {
  const list = isRecord(value) && Array.isArray(value.sessions) ? value.sessions : [];
  return list.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = String(item.session_id ?? item.id ?? "").trim();
    return id ? [id] : [];
  });
}

export function cronResponseScoped(value: unknown): boolean {
  return isRecord(value) && typeof value.scoped === "string" && value.scoped.length > 0;
}

function overlayRunning(jobs: CronJob[], rest: CronJob[]): CronJob[] {
  if (rest.length === 0) return jobs;
  const byId = new Map(rest.map((job) => [job.id, job]));
  return jobs.map((job) => {
    const extra = byId.get(job.id);
    if (!extra) return job;
    return {
      ...job,
      running: job.running || extra.running,
      sessionId: job.sessionId || extra.sessionId,
      startedAt: job.startedAt ?? extra.startedAt ?? null,
      nextRunAt: job.nextRunAt ?? extra.nextRunAt,
    };
  });
}

/**
 * Prefer a profile-scoped cron.manage list. An older gateway that ignores
 * `profile` omits `scoped`; for any profile other than default, that list is
 * the launch store and is discarded in favor of GET /api/cron/jobs?profile=.
 */
export function selectCronJobs(
  rpc: unknown | null,
  rest: unknown | null,
  profile: string,
): { jobs: CronJob[]; trusted: boolean } {
  const rpcJobs = isRecord(rpc) ? parseJobs(rpc) : [];
  const restJobs = isRecord(rest) ? parseJobs(rest) : [];
  if (cronResponseScoped(rpc)) return { jobs: overlayRunning(rpcJobs, restJobs), trusted: true };
  if (profile && profile !== "default") {
    if (rest) return { jobs: restJobs, trusted: true };
    return { jobs: [], trusted: false };
  }
  if (rpc) return { jobs: overlayRunning(rpcJobs, restJobs), trusted: true };
  if (rest) return { jobs: restJobs, trusted: true };
  return { jobs: [], trusted: false };
}

const FINISHED = new Set([
  "completed",
  "complete",
  "error",
  "failed",
  "interrupted",
  "cancelled",
  "canceled",
  "done",
  "summary",
]);

function delegationIdOf(payload: Record<string, unknown>): string {
  const raw = payload.delegation_id ?? payload.delegationId ?? payload.id;
  return typeof raw === "string" ? raw.trim() : "";
}

function delegationFinished(payload: Record<string, unknown>): boolean {
  if (payload.done === true || payload.completed === true) return true;
  if (typeof payload.summary === "string" && payload.summary.trim()) return true;
  const status = String(payload.status ?? payload.state ?? "").toLowerCase();
  return FINISHED.has(status);
}

export function parseJobs(value: unknown): CronJob[] {
  const list = isRecord(value) && Array.isArray(value.jobs) ? value.jobs : [];
  return list.flatMap((item) => {
    if (!isRecord(item)) return [];
    const id = String(item.job_id ?? item.id ?? "").trim();
    const name = String(item.name ?? id).trim();
    if (!id && !name) return [];
    const enabled = item.enabled !== false && item.state !== "paused";
    const running = jobIsRunning(item);
    const started = executionClock(item);
    return [
      {
        id: id || name,
        name: name || id,
        schedule: scheduleOf(item),
        nextRunAt:
          typeof item.next_run_at === "string" || typeof item.next_run_at === "number"
            ? item.next_run_at
            : null,
        lastRunAt:
          typeof item.last_run_at === "string" || typeof item.last_run_at === "number"
            ? item.last_run_at
            : null,
        lastStatus: String(item.last_status ?? ""),
        enabled,
        running,
        sessionId: jobSessionOf(item),
        startedAt: started,
      },
    ];
  });
}

export function parseRoster(value: unknown): Record<string, RosterCounts> {
  const list = isRecord(value) && Array.isArray(value.sessions) ? value.sessions : [];
  const roster: Record<string, RosterCounts> = {};
  for (const item of list) {
    if (!isRecord(item)) continue;
    const id = String(item.session_id ?? "").trim();
    if (!id) continue;
    roster[id] = {
      subagents: typeof item.subagents === "number" ? item.subagents : 0,
      background: typeof item.background === "number" ? item.background : 0,
    };
  }
  return roster;
}

export function rosterBusy(
  roster: Record<string, RosterCounts>,
  sessionId: string | undefined,
): boolean {
  if (!sessionId) return false;
  const row = roster[sessionId];
  return Boolean(row && (row.subagents > 0 || row.background > 0));
}

const RUNNING = new Set(["queued", "running", "starting", "pending"]);

export function isLiveStatus(status: string): boolean {
  return RUNNING.has(status);
}

/**
 * Keep rows for the open chat and for sessions that belong to the profile
 * the panel is showing. A live row tagged with another profile's session
 * stays on the board for tracking, but the panel does not list it.
 */
export function visibleForProfile<T extends { sessionId?: string }>(
  rows: T[],
  openSession: string | null | undefined,
  profileSessions: ReadonlySet<string>,
): T[] {
  return rows.filter((row) => {
    const id = row.sessionId?.trim() ?? "";
    if (!id) return true;
    if (openSession && id === openSession) return true;
    return profileSessions.has(id);
  });
}

function upsertSubagent(rows: SubagentRow[], row: SubagentRow): SubagentRow[] {
  const index = rows.findIndex((item) => item.id === row.id);
  if (index < 0) return [...rows, row];
  const next = [...rows];
  next[index] = {
    ...rows[index],
    ...row,
    startedAt: row.startedAt ?? rows[index]?.startedAt ?? null,
  };
  return next;
}

/** Fold a live gateway event into the open panel. Unknown events leave the board alone. */
export function applyTaskEvent(
  board: TaskBoard,
  event: GatewayEvent,
  sessionId: string | null,
  profileSessions?: ReadonlySet<string> | null,
  now = Date.now(),
): TaskBoard {
  const payload = event.payload ?? {};
  const inProfile = Boolean(event.session_id && profileSessions?.has(event.session_id));
  if (event.session_id && sessionId && event.session_id !== sessionId && !inProfile) return board;

  if (event.type === "todo.updated") {
    const key = event.session_id || sessionId;
    if (!key) return board;
    return { ...board, todosBySession: { ...board.todosBySession, [key]: parseTodos(payload) } };
  }

  if (event.type.startsWith("subagent.")) {
    const id = typeof payload.subagent_id === "string" ? payload.subagent_id : "";
    if (!id) return board;
    if (event.type === "subagent.complete") {
      return { ...board, subagents: board.subagents.filter((row) => row.id !== id) };
    }
    const status = typeof payload.status === "string" ? payload.status : "running";
    if (
      !isLiveStatus(status) &&
      event.type !== "subagent.spawn_requested" &&
      event.type !== "subagent.start"
    ) {
      return { ...board, subagents: board.subagents.filter((row) => row.id !== id) };
    }
    const previous = board.subagents.find((row) => row.id === id);
    const startedAt =
      typeof payload.started_at === "number" || typeof payload.started_at === "string"
        ? startedAtMs(payload.started_at, 0, now)
        : (previous?.startedAt ?? now);
    return {
      ...board,
      subagents: upsertSubagent(board.subagents, {
        id,
        goal:
          typeof payload.goal === "string" && payload.goal.trim()
            ? payload.goal.trim()
            : previous?.goal || id,
        status: event.type === "subagent.spawn_requested" ? "queued" : status,
        delegationId:
          typeof payload.delegation_id === "string"
            ? payload.delegation_id
            : (previous?.delegationId ?? ""),
        parentId:
          typeof payload.parent_id === "string" ? payload.parent_id : (previous?.parentId ?? ""),
        startedAt,
        childSessionId: childSessionOf(payload) || previous?.childSessionId || "",
        sessionId: event.session_id || previous?.sessionId || "",
      }),
    };
  }

  if (
    event.type === "async_delegation" ||
    event.type === "delegation" ||
    event.type.startsWith("delegation.")
  ) {
    const id = delegationIdOf(payload);
    if (!id) return board;
    if (delegationFinished(payload)) {
      return {
        ...board,
        subagents: board.subagents.filter((row) => row.id !== id && row.delegationId !== id),
      };
    }
    const previous = board.subagents.find((row) => row.id === id);
    const goal =
      typeof payload.goal === "string" && payload.goal.trim()
        ? payload.goal.trim()
        : typeof payload.note === "string" && payload.note.trim()
          ? payload.note.trim()
          : previous?.goal || id;
    return {
      ...board,
      subagents: upsertSubagent(board.subagents, {
        id,
        goal,
        status: "running",
        delegationId: id,
        parentId: "",
        startedAt: previous?.startedAt ?? now,
        childSessionId: childSessionOf(payload) || previous?.childSessionId || "",
        sessionId: event.session_id || previous?.sessionId || "",
      }),
    };
  }

  if (event.type === "status.update" && payload.kind === "process") {
    const text = typeof payload.text === "string" ? payload.text : "";
    if (!text.trim()) return board;
    if (isProcessDoneNotice(text)) {
      const id = text.match(/\b(proc_[A-Za-z0-9_-]+)\b/)?.[1];
      return {
        ...board,
        processes: id
          ? board.processes.filter((row) => row.id !== id)
          : board.processes.filter((row) => !row.id.startsWith("status:")),
      };
    }
    const row = processFromStatus(text);
    if (!row) return board;
    return {
      ...board,
      processes: upsertProcess(board.processes, {
        ...row,
        sessionId: event.session_id || "",
      }),
    };
  }

  if (event.type === "background.complete") {
    const id =
      typeof payload.process_id === "string"
        ? payload.process_id
        : typeof payload.task_id === "string"
          ? payload.task_id
          : "";
    if (!id) return board;
    return { ...board, processes: board.processes.filter((row) => row.id !== id) };
  }

  return board;
}

function upsertProcess(rows: ProcessRow[], row: ProcessRow): ProcessRow[] {
  const index = rows.findIndex((item) => item.id === row.id);
  if (index < 0) return [...rows, row];
  const next = [...rows];
  const previous = rows[index];
  next[index] = { ...previous, ...row, startedAt: previous?.startedAt ?? row.startedAt };
  return next;
}

/** Roster sessions we could not list, plus a cron job that is executing, become working rows. */
export function assembleWorking(
  subagents: SubagentRow[],
  jobs: CronJob[],
  roster: Record<string, RosterCounts>,
  listedSessions: ReadonlySet<string>,
  now = Date.now(),
): SubagentRow[] {
  const next = [...subagents];
  for (const [id, counts] of Object.entries(roster)) {
    if (listedSessions.has(id)) continue;
    if (counts.subagents + counts.background <= 0) continue;
    if (next.some((row) => row.sessionId === id || row.childSessionId === id)) continue;
    next.push({
      id: `busy:${id}`,
      goal: "",
      status: "running",
      delegationId: "",
      parentId: "",
      startedAt: now,
      childSessionId: id,
      sessionId: id,
    });
  }
  for (const job of jobs) {
    if (!job.running) continue;
    if (
      next.some((row) => row.id === `cron:${job.id}` || (job.name !== "" && row.goal === job.name))
    )
      continue;
    next.push({
      id: `cron:${job.id}`,
      goal: job.name,
      status: "running",
      delegationId: "",
      parentId: "",
      startedAt: job.startedAt ?? now,
      childSessionId: job.sessionId || "",
      sessionId: job.sessionId || "",
    });
  }
  return next;
}

export function sameRoster(
  left: Record<string, RosterCounts>,
  right: Record<string, RosterCounts>,
): boolean {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  for (const key of keys) {
    if (
      left[key]?.subagents !== right[key]?.subagents ||
      left[key]?.background !== right[key]?.background
    )
      return false;
  }
  return true;
}
