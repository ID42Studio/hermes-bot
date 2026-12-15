import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { hermesBotMeta } from "../bots/avatar";
import { saveHermesColor, type ColorSaveOutcome } from "../bots/avatar-sync";
import { addWaiting, removeWaiting, type Waiting } from "../chat/attention";
import { openBotChat } from "../bots/bot-chat";
import {
  exportSessionText,
  loadProfileSessions,
  runSessionChange,
  type SessionChange,
  type StoredSession,
} from "../bots/history";
import {
  deleteProfile,
  loadBotSettings,
  saveProfileModel,
  saveSoul,
  setMcpEnabled,
  setSkillEnabled,
  setToolsetEnabled,
  testMcpServer,
} from "../bots/settings";
import {
  readAvatarColors,
  renameAvatarColor,
  writeAvatarColor,
  type ColorBook,
} from "../bots/colors";
import { RenameError } from "../bots/edit-dialog";
import { saveBotGroup } from "../bots/groups";
import { profileIdProblem } from "../bots/names";
import {
  mergeRoomEvents,
  roomSupport,
  roomMember,
  roomSendParams,
  type RoomLogEvent,
  type RoomSummary,
} from "../bots/rooms";
import {
  disconnectTauri,
  isTauri,
  openBrowserGateway,
  openTauriGateway,
  renameProfileOnServer,
} from "../bridge/link";
import { planRetry, radioOnline, sleepUnlessStopped } from "../bridge/retry";
import {
  classifySlash,
  followUp,
  modelOptions,
  redactValue,
  rpcResult,
  secretText,
  slashCommands,
  updateQueueText,
  type ModelOption,
  type SendMode,
  type SlashCommand,
} from "../chat/native";
import {
  changeSessionPolicy,
  notePolicyEvent,
  notePolicySnapshot,
  selectionAfter,
  type PolicyFences,
} from "../chat/session-policy";
import {
  lastAssistantPreview,
  noteReply,
  previewText,
  roomPreview,
  type PreviewEntry,
  type RoomPreview,
} from "../chat/preview";
import {
  applyEvent,
  applyInflight,
  timelineFromTranscript,
  type TimelineItem,
  type TranscriptRow,
} from "../chat/reduce";
import {
  INDICATOR_GRACE_MS,
  afterRequest,
  freshIndicator,
  nextIndicator,
  reduceIndicator,
  classifyRunEvent,
  type IndicatorHold,
} from "../chat/indicator";
import {
  applyRequest,
  clearRequest,
  emptyWork,
  errorActivity,
  expireStopped,
  idleActivity,
  stoppedActivity,
  thinkingActivity,
} from "../chat/status";
import {
  idleTurn,
  interruptParams,
  isStaleGeneration,
  onGatewayEvent,
  onSnapshot,
  onUserSend,
  onUserStop,
  TURN_QUIET_MS,
  type TurnView,
} from "../chat/turn";
import {
  adoptListedSession,
  applyRoster,
  applyWorkingEvent,
  beginTurn,
  bindOwners,
  emptyWorking,
  failSession,
  forceSessionIdle,
  noteSessionRunning,
  sessionOwners,
  stopTurn,
  workingBotNames,
  type ListedSession,
  type WorkingState,
} from "../chat/working";
import { stageBot, stageRoom, stageRoomMembers } from "../attach/stage";
import { outgoingText, type ComposerDraft } from "../attach/model";
import type { ChatFile } from "../files/refs";
import { fetchCronJobs, readTask, type TaskRead } from "../tasks/load";
import {
  loadCronDraft,
  loadCronRuns,
  loadDeliveryTargets,
  saveCronJob,
  deleteCronJob,
  setCronPaused,
  triggerCronJob,
  type CronDraft,
} from "../tasks/cron-edit";
import {
  applyTaskEvent,
  assembleWorking,
  cronResponseScoped,
  emptyBoard,
  mergeProcesses,
  mergeSubagents,
  parseProcesses,
  parseRoster,
  parseSubagents,
  parseTodos,
  sameRoster,
  selectCronJobs,
  sessionIdsOf,
  TASK_PANEL_POLL_MS,
  type CronJob,
  type TaskBoard,
} from "../tasks/model";
import { logRequestFailure } from "../debug";
import { readLocale, storeLocale, translate, type Locale } from "../i18n";
import { phoneApp } from "./phone-nav";
import { readSidePanelOpen } from "./side-panel-state";
import { ProtocolError } from "../protocol/auth";
import { HermesClient } from "../protocol/client";
import {
  explainFailure,
  FeatureError,
  isAuthFailure,
  isTransportFailure,
  parseFailure,
  type Failure,
} from "../protocol/failure";
import {
  clarifyLockParams,
  expirePrompt,
  mergePrompts,
  rememberPrompt,
  settlePrompt,
  upsertPrompt,
  type ShownPrompt,
} from "../chat/clarify";
import { openEventStore } from "../chat/store";
import type { FrameSocket } from "../protocol/socket";

export interface ProfileRow {
  name: string;
  display_name?: string;
  description?: string;
  model?: string;
  provider?: string;
  ui_meta?: Record<string, unknown> & { color?: string };
  ui_meta_revisions?: Record<string, number>;
  soul?: string;
  canonical_session?: {
    session_id?: string;
    id?: string;
    preview?: string | null;
    running?: boolean;
    status?: string | null;
    message_count?: number | null;
  } | null;
}

export interface SessionRow {
  session_id: string;
  title?: string;
  preview?: string;
  running?: boolean;
}

export type LinkStatus = "idle" | "connecting" | "open" | "reconnecting" | "closed";
export type Surface = "bot" | "room";

export type { Failure };

export interface NewBotInput {
  name: string;
  description: string;
  soul: string;
  color: string;
}

interface Snapshot {
  session_id?: string;
  messages?: TranscriptRow[];
  inflight?: { user?: string; assistant?: string; streaming?: boolean } | null;
  running?: boolean;
  execution_generation?: number;
  todo_state?: unknown;
}

function connectFailure(error: unknown): Failure {
  if (error instanceof ProtocolError) return { code: error.code, detail: error.message };
  return parseFailure(error);
}

const DEBUG_KEY = "hermes-bot.debug";

function readDebugFlag(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

async function readTauriStatus(): Promise<{
  server_url: string;
  username: string;
  has_password: boolean;
} | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke("credentials_status");
}

export function useChat() {
  const clientRef = useRef<HermesClient | null>(null);
  const socketRef = useRef<FrameSocket | null>(null);
  const credentialsRef = useRef<{ serverUrl: string; username: string; password: string } | null>(
    null,
  );
  const profileRef = useRef("default");
  const sessionRef = useRef<string | null>(null);
  const surfaceRef = useRef<Surface>("bot");
  const roomRef = useRef<string | null>(null);
  const roomCursorRef = useRef(0);
  const sendingRef = useRef(false);
  const turnRef = useRef<TurnView>(idleTurn());
  const fencesRef = useRef(new Map<string, PolicyFences>());
  const lastEventAtRef = useRef(0);
  /** A session.info idle may release a queued send once the grace window holds. */
  const releaseQueueRef = useRef(false);
  const transcriptOwner = useRef<string | null>(null);
  const stoppedRef = useRef(false);
  const connectingRef = useRef(false);
  const reconnectRef = useRef<() => Promise<void>>(async () => undefined);
  const [locale, setLocaleState] = useState<Locale>(() => readLocale());
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const [phase, setPhase] = useState<"boot" | "onboarding" | "chat">("boot");
  const [status, setStatus] = useState<LinkStatus>("idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [actionError, setActionError] = useState("");
  // Empty until the user types a gateway URL, or a saved login is loaded.
  // The example address is a placeholder in the form, not this value.
  const [serverUrl, setServerUrl] = useState("");
  const [username, setUsername] = useState("");
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [avatarColors, setAvatarColors] = useState<ColorBook>(() => readAvatarColors());
  const [profile, setProfile] = useState("default");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [surface, setSurface] = useState<Surface>("bot");
  const [roomsEnabledFlag, setRoomsEnabledFlag] = useState(false);
  const [roomsSupport, setRoomsSupport] = useState(() => roomSupport([]));
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [roomEvents, setRoomEvents] = useState<RoomLogEvent[]>([]);
  const [items, setItems] = useState<TimelineItem[]>([]);
  const [historyPending, setHistoryPending] = useState(false);
  const [prompts, setPrompts] = useState<ShownPrompt[]>([]);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const settledRef = useRef<Map<string, ShownPrompt[]>>(new Map());
  const [queue, setQueue] = useState<{ id: string; text: string }[]>([]);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelId, setModelId] = useState("");
  const [reasoning, setReasoning] = useState("medium");
  const [fastMode, setFastMode] = useState(false);
  const queueRef = useRef(queue);
  const promptsRef = useRef(prompts);
  const sendRef = useRef<
    (text: string, drafts?: ComposerDraft[], mode?: SendMode) => Promise<boolean>
  >(async () => false);
  const interruptRef = useRef<() => Promise<void>>(async () => {});
  queueRef.current = queue;
  promptsRef.current = prompts;
  const [streaming, setStreaming] = useState(false);
  const [working, setWorking] = useState<WorkingState>(emptyWorking);
  // A new page on the phone opens on the bots list. That page exists only after
  // a cold start: the app had been closed, so this context did not. Returning
  // to a page that is still alive keeps whatever screen was showing. Resume and
  // visibility do not read this again, and it is not stored.
  const [drawerOpen, setDrawerOpen] = useState(() => phoneApp());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(readDebugFlag);
  const [debugPath, setDebugPath] = useState("");
  const [indicator, setIndicator] = useState<IndicatorHold>(() => freshIndicator());
  const live = indicator.activity;
  const lastPromptRef = useRef("");
  const [tasksOpen, setTasksOpenState] = useState(readSidePanelOpen);
  const tasksOpenRef = useRef(tasksOpen);
  const [ownedSessions, setOwnedSessions] = useState<string[]>([]);
  const [taskProfile, setTaskProfileState] = useState<string | null>(null);
  const taskProfileRef = useRef<string | null>(null);
  const profileSessionsRef = useRef<Set<string>>(new Set());
  const [board, setBoard] = useState<TaskBoard>(emptyBoard);
  const [chatLookupFailed, setChatLookupFailed] = useState(false);
  const [viewingStored, setViewingStored] = useState(false);
  const [storedTitle, setStoredTitle] = useState("");
  const viewingStoredRef = useRef(false);
  const botChatIds = useRef<Record<string, string>>({});
  const [cards, setCards] = useState<Record<string, ChatFile[]>>({});
  const busyRef = useRef(false);
  const [botPreviews, setBotPreviews] = useState<Record<string, PreviewEntry>>({});
  const previewsRef = useRef(botPreviews);
  previewsRef.current = botPreviews;
  const owners = useMemo(
    () =>
      sessionOwners(
        botPreviews,
        surface === "bot" && sessionId ? { bot: profile, sessionId } : null,
      ),
    [botPreviews, profile, sessionId, surface],
  );
  const ownersRef = useRef(owners);
  ownersRef.current = owners;
  useEffect(() => {
    setWorking((current) => bindOwners(current, owners));
  }, [owners]);
  const [roomPreviews, setRoomPreviews] = useState<
    Record<string, RoomPreview & { unread: boolean }>
  >({});
  const profilesRef = useRef<ProfileRow[]>([]);
  const roomsRef = useRef<RoomSummary[]>([]);
  const historyCache = useRef(new Map<string, TimelineItem[]>());
  const roomCache = useRef(new Map<string, RoomLogEvent[]>());
  const switchGen = useRef(0);
  profilesRef.current = profiles;
  roomsRef.current = rooms;

  useEffect(() => {
    if (live.slots.length === 0) return;
    const timer = setInterval(() => {
      setIndicator((state) => {
        const activity = expireStopped(state.activity, Date.now());
        if (activity === state.activity) return state;
        return { ...state, activity };
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [live.slots.length]);

  useEffect(() => {
    if (indicator.working || indicator.ended || indicator.idleSince == null) return;
    const wait = Math.max(0, INDICATOR_GRACE_MS - (Date.now() - indicator.idleSince));
    const timer = window.setTimeout(() => {
      setIndicator((state) => {
        if (state.working || state.ended || state.idleSince == null) return state;
        return reduceIndicator(state, { type: "tick", now: Date.now() });
      });
      const idleId = sessionRef.current;
      if (idleId) setWorking((current) => forceSessionIdle(current, idleId));
      if (turnRef.current.held != null || !turnRef.current.streaming) return;
      turnRef.current = { ...turnRef.current, streaming: false };
      setStreaming(false);
      const release = releaseQueueRef.current;
      releaseQueueRef.current = false;
      if (!release || queueRef.current.length === 0) return;
      const next = queueRef.current[0];
      queueRef.current = queueRef.current.slice(1);
      setQueue(queueRef.current);
      void sendRef.current(next?.text ?? "", [], "send");
    }, wait);
    return () => window.clearTimeout(timer);
  }, [indicator.ended, indicator.idleSince, indicator.working]);

  useEffect(() => {
    if (!streaming || status !== "open") return;
    const timer = window.setInterval(() => {
      if (Date.now() - lastEventAtRef.current < TURN_QUIET_MS) return;
      const client = clientRef.current;
      const id = sessionRef.current;
      if (!client || !id || surfaceRef.current !== "bot") return;
      void client
        .request<Snapshot>("session.resume", { profile: profileRef.current, session_id: id })
        .then((snapshot) => {
          const running = snapshot.running === true || snapshot.inflight?.streaming === true;
          if (sessionRef.current !== id) return;
          const generation =
            typeof snapshot.execution_generation === "number"
              ? snapshot.execution_generation
              : null;
          if (generation) turnRef.current = { ...turnRef.current, generation };
          if (running) return;
          setIndicator((state) => reduceIndicator(state, { type: "idle", now: Date.now() }));
        })
        .catch((error) => logRequestFailure("session.resume", error));
    }, 4_000);
    return () => window.clearInterval(timer);
  }, [status, streaming]);

  const setLocale = useCallback((next: Locale) => {
    storeLocale(next);
    setLocaleState(next);
  }, []);

  const applySnapshot = useCallback((snapshot: Snapshot) => {
    const rows = Array.isArray(snapshot.messages) ? snapshot.messages : [];
    const nextItems = applyInflight(timelineFromTranscript(rows), snapshot.inflight);
    setItems(nextItems);
    const owner = profileRef.current;
    const sessionKey = snapshot.session_id || sessionRef.current;
    if (sessionKey) historyCache.current.set(sessionKey, nextItems);
    if (owner) historyCache.current.set(`bot:${owner}`, nextItems);
    const running = snapshot.running === true || snapshot.inflight?.streaming === true;
    const generation =
      typeof snapshot.execution_generation === "number" ? snapshot.execution_generation : null;
    turnRef.current = onSnapshot(
      turnRef.current,
      snapshot.session_id || sessionRef.current || "",
      running,
      generation,
    );
    setStreaming(turnRef.current.streaming);
    setWorking((current) =>
      noteSessionRunning(
        current,
        snapshot.session_id || sessionRef.current || "",
        profileRef.current,
        running,
        generation,
      ),
    );
    setIndicator((state) => {
      const now = Date.now();
      if (turnRef.current.streaming) {
        if (state.working && state.activity.slots.length > 0) return state;
        return reduceIndicator(state, {
          type: "working",
          activity: thinkingActivity(now, state.activity.work),
          now,
        });
      }
      if (state.working || state.idleSince != null) {
        return reduceIndicator(state, { type: "idle", now });
      }
      return reduceIndicator(state, {
        type: "terminal",
        end: "done",
        activity: { ...idleActivity(), work: state.activity.work },
        now,
      });
    });
    const id = snapshot.session_id || sessionRef.current;
    if (id) fencesRef.current.set(id, notePolicySnapshot(fencesRef.current.get(id), snapshot));
    if (id && snapshot.todo_state) {
      const todos = parseTodos(snapshot.todo_state);
      setBoard((current) => ({
        ...current,
        todosBySession: { ...current.todosBySession, [id]: todos },
      }));
    }
  }, []);

  const refreshRoomList = useCallback(async (client: HermesClient) => {
    const listed = await client.request<{ rooms?: RoomSummary[] }>("groups.list", {
      include_disbanded: false,
    });
    const rows = (listed.rooms ?? []).filter((room) => room.disbanded_at == null);
    setRooms(rows);
    return rows;
  }, []);

  const loadRoomLog = useCallback(async (client: HermesClient, id: string, since: number) => {
    const page = await client.request<{ events?: RoomLogEvent[]; latest_seq?: number }>(
      "groups.log",
      {
        room_id: id,
        since_seq: since,
        limit: 200,
      },
    );
    const incoming = page.events ?? [];
    if (roomRef.current !== id || surfaceRef.current !== "room") return;
    setRoomEvents((current) => {
      const base = since === 0 ? current.filter((event) => event.pending) : current;
      return mergeRoomEvents(base, incoming);
    });
    const latest =
      typeof page.latest_seq === "number" ? page.latest_seq : (incoming.at(-1)?.seq ?? since);
    roomCursorRef.current = latest;
  }, []);

  const noteAction = useCallback((method: string, error: unknown) => {
    logRequestFailure(method, error);
    setActionError(error instanceof FeatureError ? error.message : explainFailure(method, error));
  }, []);

  const sessionForProfile = useCallback((name: string): string | null => {
    if (name === profileRef.current && surfaceRef.current === "bot") return sessionRef.current;
    return (
      previewsRef.current[name]?.sessionId ||
      (name === profileRef.current ? sessionRef.current : null)
    );
  }, []);

  const loadCron = useCallback(
    async (client: HermesClient, profileName: string) => {
      let read = await readTask<unknown>(client, "cron.manage", {
        action: "list",
        profile: profileName,
        include_disabled: true,
      });
      if (!read.ok && !read.hide) {
        read = await readTask<unknown>(client, "cron.manage", {
          action: "list",
          profile: profileName,
        });
      }
      const rest =
        !read.ok || !cronResponseScoped(read.ok ? read.value : null)
          ? await fetchCronJobs(credentialsRef.current?.serverUrl || serverUrl, profileName)
          : null;
      const selected = selectCronJobs(read.ok ? read.value : null, rest, profileName);
      setBoard((current) => ({
        ...current,
        jobs: selected.trusted ? selected.jobs : current.jobs,
        hidden: {
          ...current.hidden,
          cron: read.ok || selected.trusted ? false : read.hide ? true : current.hidden.cron,
        },
      }));
    },
    [serverUrl],
  );

  const loadRoster = useCallback(async (client: HermesClient) => {
    const names = profilesRef.current.map((row) => row.name);
    const targets = names.length > 0 ? names : [profileRef.current];
    const pages = await Promise.all(
      targets.map((name) => readTask<unknown>(client, "subagent.roster", { profile: name })),
    );
    if (pages.every((page) => !page.ok)) return;
    const roster: TaskBoard["roster"] = {};
    for (const page of pages) {
      if (page.ok) Object.assign(roster, parseRoster(page.value));
    }
    busyRef.current = Object.values(roster).some((row) => row.subagents > 0 || row.background > 0);
    setBoard((current) => (sameRoster(current.roster, roster) ? current : { ...current, roster }));
    setWorking((current) => applyRoster(current, roster, ownersRef.current));
  }, []);

  const loadPanel = useCallback(
    async (client: HermesClient, profileName: string, session: string | null) => {
      let jobRead = await readTask<unknown>(client, "cron.manage", {
        action: "list",
        profile: profileName,
        include_disabled: true,
      });
      if (!jobRead.ok && !jobRead.hide) {
        jobRead = await readTask<unknown>(client, "cron.manage", {
          action: "list",
          profile: profileName,
        });
      }
      const rest =
        !jobRead.ok || !cronResponseScoped(jobRead.ok ? jobRead.value : null)
          ? await fetchCronJobs(credentialsRef.current?.serverUrl || serverUrl, profileName)
          : null;
      const selected = selectCronJobs(jobRead.ok ? jobRead.value : null, rest, profileName);
      const rosterRead = await readTask<unknown>(client, "subagent.roster", {
        profile: profileName,
      });
      const roster = rosterRead.ok ? parseRoster(rosterRead.value) : {};
      const listed = await readTask<unknown>(client, "session.list", {
        profile: profileName,
        scope: "stored",
        include_hidden: true,
        limit: 20,
      });
      const ids = new Set<string>();
      if (session) ids.add(session);
      for (const id of Object.keys(roster)) ids.add(id);
      if (listed.ok) for (const id of sessionIdsOf(listed.value)) ids.add(id);
      profileSessionsRef.current = ids;
      const owned = [...ids].sort();
      setOwnedSessions((current) =>
        current.length === owned.length && current.every((value, index) => value === owned[index])
          ? current
          : owned,
      );
      const ordered = session ? [session, ...[...ids].filter((id) => id !== session)] : [...ids];
      const targets = ordered.slice(0, 8);
      const subPages = await Promise.all(
        targets.map(async (id) => ({
          id,
          read: await readTask<unknown>(client, "subagent.list", {
            session_id: id,
            profile: profileName,
          }),
        })),
      );
      const procPages = await Promise.all(
        targets.map(async (id) => ({
          id,
          read: await readTask<unknown>(client, "process.list", {
            session_id: id,
            profile: profileName,
          }),
        })),
      );
      const listedSubSessions = new Set(
        subPages.filter((page) => page.read.ok).map((page) => page.id),
      );
      const listedProcSessions = new Set(
        procPages.filter((page) => page.read.ok).map((page) => page.id),
      );
      const flag = (read: TaskRead<unknown>, previous: boolean) =>
        read.ok ? false : read.hide ? true : previous;
      const chatSub = subPages.find((page) => page.id === session)?.read;
      const chatProc = procPages.find((page) => page.id === session)?.read;
      setBoard((current) => {
        const jobs = selected.trusted ? selected.jobs : current.jobs;
        const parsed = subPages.flatMap((page) =>
          page.read.ok
            ? parseSubagents(page.read.value).map((row) => ({
                ...row,
                sessionId: row.sessionId || page.id,
              }))
            : [],
        );
        const subagents = assembleWorking(
          mergeSubagents(parsed, current.subagents, listedSubSessions),
          jobs,
          roster,
          listedSubSessions,
        );
        const parsedProcs = procPages.flatMap((page) =>
          page.read.ok
            ? parseProcesses(page.read.value).map((row) => ({
                ...row,
                sessionId: row.sessionId || page.id,
              }))
            : [],
        );
        return {
          ...current,
          jobs,
          subagents,
          processes: mergeProcesses(parsedProcs, current.processes, listedProcSessions),
          hidden: {
            subagents:
              session && chatSub
                ? flag(chatSub, current.hidden.subagents)
                : current.hidden.subagents,
            processes:
              session && chatProc
                ? flag(chatProc, current.hidden.processes)
                : current.hidden.processes,
            cron:
              jobRead.ok || selected.trusted ? false : jobRead.hide ? true : current.hidden.cron,
          },
        };
      });
    },
    [serverUrl],
  );

  useEffect(() => {
    if (phase !== "chat") return;
    let timer = 0;
    let stopped = false;
    const loop = async () => {
      const client = clientRef.current;
      if (!client || stopped) return;
      await loadRoster(client);
      if (tasksOpenRef.current) {
        const name = taskProfileRef.current || profileRef.current;
        await loadPanel(client, name, sessionForProfile(name));
      }
      if (stopped) return;
      if (tasksOpenRef.current || busyRef.current) {
        timer = window.setTimeout(
          () => void loop(),
          tasksOpenRef.current ? TASK_PANEL_POLL_MS : 10_000,
        );
      }
    };
    void loop();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [phase, tasksOpen, taskProfile, profiles.length, loadPanel, loadRoster, sessionForProfile]);

  const rememberRoomLine = useCallback((id: string, events: RoomLogEvent[]) => {
    const line = roomPreview(events);
    if (!line) return;
    const viewing = surfaceRef.current === "room" && roomRef.current === id;
    setRoomPreviews((current) => {
      const prev = current[id];
      const changed = !prev || prev.speaker !== line.speaker || prev.text !== line.text;
      const unread = !prev || viewing ? false : changed ? true : prev.unread;
      if (prev && !changed && prev.unread === unread) return current;
      return { ...current, [id]: { ...line, unread } };
    });
  }, []);

  const refreshBotPreviews = useCallback(async (client: HermesClient, rows: ProfileRow[]) => {
    await Promise.all(
      rows.map(async (row) => {
        try {
          const canonical = row.canonical_session;
          let sessionId = String(canonical?.session_id || canonical?.id || "");
          let incoming = previewText(canonical?.preview);
          let listed: ListedSession = {
            running: typeof canonical?.running === "boolean" ? canonical.running : null,
            status: typeof canonical?.status === "string" ? canonical.status : null,
            messageCount:
              typeof canonical?.message_count === "number" ? canonical.message_count : null,
            hasDialogue: Boolean(incoming),
          };
          if (!incoming) {
            const params = { profile: row.name, title: "Bot Chat", include_hidden: true, limit: 5 };
            const page = await client.request<{
              sessions?: {
                id?: string;
                session_id?: string;
                title?: string;
                running?: boolean;
                status?: string | null;
                message_count?: number | null;
                last_reply?: string | null;
                last_message?: string | null;
                snippet?: string | null;
                preview?: string | null;
              }[];
            }>("session.list", params);
            const match =
              (page.sessions ?? []).find((session) => session.title === "Bot Chat") ??
              page.sessions?.[0];
            if (match) {
              sessionId = String(match.session_id || match.id || sessionId);
              incoming = previewText(
                match.last_reply,
                match.last_message,
                match.snippet,
                match.preview,
              );
              listed = {
                running: typeof match.running === "boolean" ? match.running : listed.running,
                status: typeof match.status === "string" ? match.status : listed.status,
                messageCount:
                  typeof match.message_count === "number"
                    ? match.message_count
                    : listed.messageCount,
                hasDialogue: Boolean(incoming),
              };
            }
          }
          if (!incoming && sessionId) {
            const transcript = await client.request<{
              messages?: { role?: string; text?: string | null }[];
            }>("session.transcript", {
              session_id: sessionId,
              profile: row.name,
              order: "latest",
              limit: 8,
            });
            incoming = lastAssistantPreview(transcript.messages ?? []);
            if (!incoming) {
              listed = {
                ...listed,
                hasDialogue: false,
                messageCount: listed.messageCount ?? 0,
              };
            }
          }
          if (!sessionId && !incoming) return;
          setBotPreviews((current) => {
            const prev = current[row.name];
            const viewing = surfaceRef.current === "bot" && profileRef.current === row.name;
            const text = viewing && prev?.text ? prev.text : incoming || prev?.text || "";
            const unread = viewing ? false : (prev?.unread ?? false);
            if (
              prev &&
              prev.text === text &&
              prev.sessionId === sessionId &&
              prev.unread === unread
            )
              return current;
            return { ...current, [row.name]: { text, sessionId, unread } };
          });
          if (sessionId) {
            const rowForBook: ListedSession = {
              ...listed,
              hasDialogue: Boolean(incoming),
            };
            setWorking((current) => adoptListedSession(current, sessionId, row.name, rowForBook));
          }
        } catch (error) {
          logRequestFailure("session.list", error);
        }
      }),
    );
  }, []);

  const refreshRoomPreviews = useCallback(
    async (client: HermesClient, listed: RoomSummary[]) => {
      await Promise.all(
        listed.map(async (room) => {
          try {
            const page = await client.request<{
              events?: RoomLogEvent[];
              latest_seq?: number;
              has_more?: boolean;
            }>("groups.log", {
              room_id: room.room_id,
              since_seq: 0,
              limit: 50,
            });
            let events = page.events ?? [];
            const lastSeq = events.at(-1)?.seq ?? 0;
            const latest = typeof page.latest_seq === "number" ? page.latest_seq : lastSeq;
            if (page.has_more || latest > lastSeq) {
              const tail = await client.request<{ events?: RoomLogEvent[] }>("groups.log", {
                room_id: room.room_id,
                since_seq: Math.max(0, latest - 40),
                limit: 50,
              });
              if (tail.events?.length) events = tail.events;
            }
            rememberRoomLine(room.room_id, events);
          } catch (error) {
            logRequestFailure("groups.log", error);
          }
        }),
      );
    },
    [rememberRoomLine],
  );

  const openProfileChat = useCallback(
    async (client: HermesClient, name: string) => {
      const generation = ++switchGen.current;
      surfaceRef.current = "bot";
      setSurface("bot");
      roomRef.current = null;
      setRoomId(null);
      profileRef.current = name;
      setProfile(name);
      transcriptOwner.current = null;
      setPrompts([]);
      setStreaming(false);
      setIndicator(freshIndicator());
      setBoard((current) => ({ ...current, jobs: [], subagents: [], processes: [] }));
      setOwnedSessions([]);
      if (tasksOpenRef.current) {
        taskProfileRef.current = name;
        setTaskProfileState(name);
      }
      const known = previewsRef.current[name]?.sessionId ?? null;
      sessionRef.current = known;
      setSessionId(known);
      const cached = historyCache.current.get(`bot:${name}`);
      if (cached) {
        setItems(cached);
        setHistoryPending(false);
      } else {
        setItems([]);
        setHistoryPending(true);
      }
      let opened: { sessionId: string; snapshot: Snapshot };
      try {
        opened = await openBotChat<Snapshot>(client, name);
      } catch (error) {
        if (switchGen.current === generation) {
          setHistoryPending(false);
          setChatLookupFailed(true);
        }
        throw error;
      }
      if (
        switchGen.current !== generation ||
        profileRef.current !== name ||
        surfaceRef.current !== "bot"
      )
        return;
      sessionRef.current = opened.sessionId;
      botChatIds.current[name] = opened.sessionId;
      viewingStoredRef.current = false;
      setViewingStored(false);
      setStoredTitle("");
      setChatLookupFailed(false);
      setSessionId(opened.sessionId);
      setPrompts((current) =>
        mergePrompts(current, settledRef.current.get(opened.sessionId) ?? []),
      );
      applySnapshot(opened.snapshot);
      setHistoryPending(false);
      transcriptOwner.current = name;
      setBotPreviews((current) => {
        const prev = current[name] ?? { text: "", sessionId: opened.sessionId, unread: false };
        if (prev.sessionId === opened.sessionId && !prev.unread) return current;
        return { ...current, [name]: { ...prev, sessionId: opened.sessionId, unread: false } };
      });
      setActionError("");
    },
    [applySnapshot],
  );

  const loadProfiles = useCallback(
    async (client: HermesClient) => {
      let result: { profiles: ProfileRow[] };
      try {
        result = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {});
      } catch (error) {
        logRequestFailure("profiles.list", error);
        result = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {
          include_sessions: false,
        });
      }
      const rows = result.profiles ?? [];
      setProfiles(rows);
      void refreshBotPreviews(client, rows);
      const next =
        rows.find((row) => row.name === profileRef.current)?.name ?? rows[0]?.name ?? "default";
      await openProfileChat(client, next);
    },
    [openProfileChat, refreshBotPreviews],
  );

  const loadRoomsCapability = useCallback(
    async (client: HermesClient) => {
      try {
        const caps = await client.request<{ methods?: string[] }>("groups.capabilities", {});
        const support = roomSupport(caps.methods);
        setRoomsSupport(support);
        const enabled = support.enabled;
        setRoomsEnabledFlag(enabled);
        if (enabled) {
          const listed = await refreshRoomList(client);
          void refreshRoomPreviews(client, listed);
        } else setRooms([]);
      } catch (error) {
        logRequestFailure("groups.capabilities", error);
        setRoomsSupport(roomSupport([]));
        setRoomsEnabledFlag(false);
        setRooms([]);
      }
    },
    [refreshRoomList, refreshRoomPreviews],
  );

  const attachClient = useCallback(
    async (socket: FrameSocket) => {
      let client = clientRef.current;
      if (!client) {
        client = new HermesClient();
        openEventStore(client, {
          context: () => ({
            surface: surfaceRef.current,
            sessionId: sessionRef.current,
            roomId: roomRef.current,
          }),
          notePolicy: (event) => {
            const previous = fencesRef.current.get(event.session_id ?? "") ?? {
              revision: 0,
              generation: 0,
            };
            fencesRef.current.set(event.session_id ?? "", notePolicyEvent(previous, event));
          },
          noteWork: (event) => {
            setWorking((current) => applyWorkingEvent(current, event, ownersRef.current));
          },
          cronChanged: () => {
            const active = clientRef.current;
            const owner = taskProfileRef.current || profileRef.current;
            if (active && tasksOpenRef.current)
              void loadPanel(active, owner, sessionForProfile(owner));
          },
          task: (event) => {
            busyRef.current = true;
            setBoard((current) =>
              applyTaskEvent(current, event, sessionRef.current, profileSessionsRef.current),
            );
            const active = clientRef.current;
            if (
              active &&
              (tasksOpenRef.current ||
                event.payload?.kind === "process" ||
                event.type.startsWith("subagent."))
            ) {
              void loadPanel(
                active,
                taskProfileRef.current || profileRef.current,
                sessionForProfile(taskProfileRef.current || profileRef.current),
              );
            }
          },
          roomsChanged: (_ids, relevant) => {
            const active = clientRef.current;
            const currentRoom = roomRef.current;
            if (!active) return;
            void refreshRoomList(active)
              .then((listed) => refreshRoomPreviews(active, listed))
              .catch((error) => logRequestFailure("groups.list", error));
            if (relevant && currentRoom && surfaceRef.current === "room") {
              void loadRoomLog(active, currentRoom, roomCursorRef.current).catch((error) =>
                logRequestFailure("groups.log", error),
              );
            }
          },
          turnComplete: (sessionId, reply) => {
            setBotPreviews((current) =>
              noteReply(
                current,
                sessionId,
                reply,
                surfaceRef.current === "bot" ? profileRef.current : null,
              ),
            );
          },
          requestCancelled: (id) => {
            setWaiting((current) => removeWaiting(current, id));
            setPrompts((current) => {
              const next = expirePrompt(current, id);
              rememberPrompt(
                settledRef.current,
                sessionRef.current || roomRef.current || "",
                next.find((prompt) => String(prompt.request.id) === String(id)),
              );
              return next;
            });
            setIndicator((state) => afterRequest(state, clearRequest(state.activity), Date.now()));
          },
          replayGap: () => {
            const active = clientRef.current;
            if (!active) return;
            void active
              .request<Snapshot>("session.resume", {
                profile: profileRef.current,
                session_id: sessionRef.current,
              })
              .then((snapshot) => applySnapshot(snapshot))
              .catch((error) => logRequestFailure("session.resume", error));
          },
          gatewayEvent: (event) => {
            lastEventAtRef.current = Date.now();
            const wasStreaming = turnRef.current.streaming;
            const decision = onGatewayEvent(turnRef.current, event);
            const kind = classifyRunEvent(event);
            const keepStreaming = kind === "idle" && wasStreaming && decision.view.held == null;
            const view = keepStreaming ? { ...decision.view, streaming: true } : decision.view;
            if (kind === "idle") releaseQueueRef.current = keepStreaming;
            else if (kind !== "ignore") releaseQueueRef.current = false;
            turnRef.current = view;
            if (wasStreaming && !view.streaming && queueRef.current.length > 0) {
              const next = queueRef.current[0];
              queueRef.current = queueRef.current.slice(1);
              setQueue(queueRef.current);
              void sendRef.current(next?.text ?? "", [], "send");
            }
            setStreaming(view.streaming);
            const showLive =
              view.held == null &&
              (decision.showLive || (kind === "working" && (wasStreaming || view.streaming)));
            setIndicator((state) => nextIndicator(state, event, showLive, Date.now()));
            setItems((current) => applyEvent(current, event));
          },
        });
        client.onServerRequest((request) => {
          setPrompts((current) => upsertPrompt(current, request));
          setWaiting((current) => addWaiting(current, request, Date.now()));
          setIndicator((state) =>
            reduceIndicator(state, {
              type: "working",
              activity: applyRequest(state.activity, request.method, Date.now()),
              now: Date.now(),
            }),
          );
        });
        client.onClose(() => {
          if (stoppedRef.current) return;
          releaseQueueRef.current = false;
          // Keep the last visual. The gateway is gone, so the rows stay frozen
          // until the link returns instead of dropping to idle or a stuck timer.
          setStatus("reconnecting");
          void reconnectRef.current();
        });
        clientRef.current = client;
      }
      socketRef.current?.close();
      socketRef.current = socket;
      await client.attach(socket);
      setStatus("open");
      setFailure(null);
      setPhase("chat");
      try {
        await loadProfiles(client);
      } catch (error) {
        noteAction(error instanceof FeatureError ? error.method : "profiles.list", error);
      }
      await loadRoomsCapability(client);
    },
    [
      applySnapshot,
      loadCron,
      loadPanel,
      loadProfiles,
      loadRoomLog,
      loadRoomsCapability,
      noteAction,
      refreshRoomList,
      refreshRoomPreviews,
    ],
  );

  const openSocket = useCallback(
    async (credentials?: { serverUrl: string; username: string; password: string }) => {
      if (isTauri()) return openTauriGateway();
      const remembered = credentials ?? credentialsRef.current;
      if (!remembered) throw new ProtocolError("needs_login", "Sign in first.");
      return openBrowserGateway(remembered.serverUrl, remembered.username, remembered.password);
    },
    [],
  );

  const connectWith = useCallback(
    async (credentials?: {
      serverUrl: string;
      username: string;
      password: string;
    }): Promise<Failure | null> => {
      if (connectingRef.current) return null;
      connectingRef.current = true;
      stoppedRef.current = false;
      setIndicator(freshIndicator());
      if (credentials) {
        credentialsRef.current = credentials;
        setServerUrl(credentials.serverUrl);
        setUsername(credentials.username);
      }
      setStatus((current) => (current === "open" ? "reconnecting" : "connecting"));
      setFailure(null);
      try {
        if (isTauri() && credentials) {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("credentials_save", {
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
          });
        }
        const socket = await openSocket(credentials);
        await attachClient(socket);
        return null;
      } catch (error) {
        logRequestFailure("connect", error);
        if (!isTransportFailure(error)) {
          noteAction(error instanceof FeatureError ? error.method : "connect", error);
          setStatus("open");
          setPhase("chat");
          setFailure(null);
          return {
            code: "rpc",
            detail: error instanceof Error ? error.message : explainFailure("connect", error),
          };
        }
        const parsed = connectFailure(error);
        setFailure(parsed);
        setStatus("closed");
        if (isAuthFailure(parsed)) setPhase("onboarding");
        else setPhase((current) => (current === "chat" ? current : "onboarding"));
        return parsed;
      } finally {
        connectingRef.current = false;
      }
    },
    [attachClient, noteAction, openSocket],
  );

  const reconnect = useCallback(async () => {
    if (stoppedRef.current || connectingRef.current) return;
    connectingRef.current = true;
    let attempt = 0;
    try {
      while (!stoppedRef.current) {
        try {
          const socket = await openSocket();
          await attachClient(socket);
          return;
        } catch (error) {
          logRequestFailure("reconnect", error);
          if (!isTransportFailure(error)) {
            noteAction(error instanceof FeatureError ? error.method : "reconnect", error);
            setStatus("open");
            setPhase("chat");
            setFailure(null);
            return;
          }
          const parsed = connectFailure(error);
          setFailure(parsed);
          if (isAuthFailure(parsed)) {
            setPhase("onboarding");
            setStatus("closed");
            return;
          }
          setStatus("reconnecting");
          // A phone drops the link in a lift, a tunnel, a train. Wait with
          // backoff and jitter instead of dialing without pause, and stay off the
          // radio entirely while it reports no network: `online` will wake the
          // visibility handler and dial for real.
          const plan = planRetry(attempt, radioOnline());
          attempt += 1;
          if (!(await sleepUnlessStopped(plan.delayMs, () => stoppedRef.current))) return;
        }
      }
    } finally {
      connectingRef.current = false;
    }
  }, [attachClient, noteAction, openSocket]);

  reconnectRef.current = reconnect;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const saved = await readTauriStatus();
      if (cancelled) return;
      if (saved?.server_url) setServerUrl(saved.server_url);
      if (saved?.username) setUsername(saved.username);
      if (isTauri()) {
        try {
          const { invoke } = await import("@tauri-apps/api/core");
          if (readDebugFlag()) await invoke("debug_set", { enabled: true });
          const status = await invoke<{ enabled: boolean; path: string }>("debug_status");
          if (!cancelled) {
            setDebugPath(status.path);
            if (status.enabled) setDebugEnabled(true);
          }
        } catch (error) {
          logRequestFailure("debug_status", error);
        }
      }
      if (cancelled) return;
      if (saved?.has_password) {
        await connectWith();
      } else {
        setPhase("onboarding");
      }
    })();
    return () => {
      cancelled = true;
    };
    // Boot once. connectWith identity changes must not loop the effect.
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || phase !== "chat" || stoppedRef.current) return;
      const client = clientRef.current;
      if (client && status === "open") {
        void refreshBotPreviews(client, profilesRef.current);
        void refreshRoomPreviews(client, roomsRef.current);
      }
      if (status !== "open") void reconnect();
    };
    // The retry loop stops dialing while `navigator.onLine` is false, so the radio
    // coming back is the signal to try again instead of waiting out the offline
    // interval. This fires within a second of the network returning.
    const onOnline = () => {
      if (phase !== "chat" || stoppedRef.current) return;
      if (status !== "open") void reconnect();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [phase, reconnect, refreshBotPreviews, refreshRoomPreviews, status]);

  useEffect(() => {
    if (viewingStoredRef.current) return;
    if (surface !== "bot" || transcriptOwner.current !== profile || !sessionId) return;
    const text = lastAssistantPreview(items);
    if (!text) return;
    setBotPreviews((current) => {
      const prev = current[profile] ?? { text: "", sessionId, unread: false };
      if (prev.text === text && prev.sessionId === sessionId && !prev.unread) return current;
      return { ...current, [profile]: { ...prev, text, sessionId, unread: false } };
    });
  }, [items, profile, sessionId, surface]);

  useEffect(() => {
    if (!roomId) return;
    rememberRoomLine(roomId, roomEvents);
    roomCache.current.set(roomId, roomEvents);
  }, [rememberRoomLine, roomEvents, roomId]);

  useEffect(() => {
    if (surface !== "bot" || !profile || historyPending) return;
    if (!viewingStoredRef.current) historyCache.current.set(`bot:${profile}`, items);
    if (sessionId) historyCache.current.set(sessionId, items);
  }, [historyPending, items, profile, sessionId, surface]);

  const selectProfile = useCallback(
    async (name: string) => {
      const client = clientRef.current;
      if (!client) return;
      setDrawerOpen(false);
      try {
        await openProfileChat(client, name);
      } catch (error) {
        noteAction("session.resume", error);
      }
    },
    [noteAction, openProfileChat],
  );

  const selectRoom = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      if (!client) return;
      const generation = ++switchGen.current;
      surfaceRef.current = "room";
      setSurface("room");
      roomRef.current = id;
      setRoomId(id);
      roomCursorRef.current = 0;
      sessionRef.current = null;
      setSessionId(null);
      setPrompts(settledRef.current.get(id) ?? []);
      setStreaming(false);
      setIndicator(freshIndicator());
      const cached = roomCache.current.get(id);
      if (cached) {
        setRoomEvents(cached);
        setHistoryPending(false);
      } else {
        setRoomEvents([]);
        setHistoryPending(true);
      }
      setDrawerOpen(false);
      setRoomPreviews((current) => {
        const prev = current[id];
        if (!prev?.unread) return current;
        return { ...current, [id]: { ...prev, unread: false } };
      });
      try {
        await client.request("groups.state", { room_id: id });
        if (switchGen.current !== generation || roomRef.current !== id) return;
        await loadRoomLog(client, id, 0);
        if (switchGen.current === generation && roomRef.current === id) setHistoryPending(false);
        setActionError("");
      } catch (error) {
        if (switchGen.current === generation) setHistoryPending(false);
        noteAction("groups.log", error);
      }
    },
    [loadRoomLog, noteAction],
  );

  const pushAvatarColor = useCallback(
    async (client: HermesClient, server: string, name: string, color: string) => {
      const current = profilesRef.current.find((row) => row.name === name);
      if (current && hermesBotMeta(current).meta.color === color) {
        setAvatarColors(writeAvatarColor(server, name, ""));
        return;
      }
      let outcome: ColorSaveOutcome = "failed";
      try {
        outcome = await saveHermesColor(client, name, color);
      } catch (error) {
        logRequestFailure("profiles.configure", error);
      }
      if (outcome !== "saved") {
        setAvatarColors(writeAvatarColor(server, name, color));
        return;
      }
      setAvatarColors(writeAvatarColor(server, name, ""));
      setProfiles((rows) =>
        rows.map((row) => {
          if (row.name !== name) return row;
          const { meta } = hermesBotMeta(row);
          return { ...row, ui_meta: { ...row.ui_meta, "hermes-bots": { ...meta, color } } };
        }),
      );
    },
    [],
  );

  const createBot = useCallback(
    async (input: NewBotInput) => {
      const client = clientRef.current;
      if (!client) return;
      const name =
        input.name.trim().toLowerCase() === "default" ? "default" : input.name.trim().toLowerCase();
      try {
        await client.request("profiles.create", {
          name,
          description: input.description.trim(),
          ...(input.soul.trim() ? { soul: input.soul } : {}),
          share_auth: true,
        });
        if (/^#[0-9a-f]{6}$/i.test(input.color)) {
          await pushAvatarColor(
            client,
            credentialsRef.current?.serverUrl || serverUrl,
            name,
            input.color,
          );
        }
        const listed = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {
          include_sessions: false,
        });
        const rows = listed.profiles ?? [];
        setProfiles(rows);
        void refreshBotPreviews(client, rows);
        await openProfileChat(client, name);
        setDrawerOpen(false);
      } catch (error) {
        noteAction("profiles.create", error);
        throw error;
      }
    },
    [noteAction, openProfileChat, refreshBotPreviews, serverUrl],
  );

  const updateBot = useCallback(
    async (
      name: string,
      input: { name: string; description: string; color: string },
    ): Promise<ProfileRow | null> => {
      const client = clientRef.current;
      if (!client) return null;
      const description = input.description.trim();
      const current = profilesRef.current.find((row) => row.name === name);
      const requested = input.name.trim();
      const server = credentialsRef.current?.serverUrl || serverUrl;
      const shown = (current?.display_name || current?.name || name).trim();
      const renaming = name === "default" ? requested !== shown : requested !== name;
      if (renaming && name !== "default" && profileIdProblem(requested)) {
        throw new Error("invalid_profile|Refused profile");
      }
      // The color goes to Hermes (ui_meta "hermes-bots"), before the rename so a failed
      // PATCH does not drop it. Only a gateway that refuses it leaves a copy on this device.
      if (/^#[0-9a-f]{6}$/i.test(input.color)) {
        await pushAvatarColor(client, server, name, input.color);
      }
      if (!current || (current.description ?? "") !== description) {
        await client.request("profiles.configure", { name, description });
        setProfiles((rows) =>
          rows.map((row) => (row.name === name ? { ...row, description } : row)),
        );
      }
      if (!renaming) {
        setActionError("");
        return { ...(current ?? { name }), name, description };
      }
      try {
        const renamed = await renameProfileOnServer(name, requested);
        if (name === "default") {
          const display = renamed.display_name || requested;
          setProfiles((rows) =>
            rows.map((row) =>
              row.name === name ? { ...row, display_name: display, description } : row,
            ),
          );
          setActionError("");
          return { ...(current ?? { name }), name, display_name: display, description };
        }
        const nextName = renamed.name || requested;
        setAvatarColors(renameAvatarColor(server, name, nextName));
        setBotPreviews((currentPreviews) => {
          if (!currentPreviews[name]) return currentPreviews;
          const next = { ...currentPreviews, [nextName]: currentPreviews[name] };
          delete next[name];
          return next;
        });
        let rows = profilesRef.current.map((row) =>
          row.name === name ? { ...row, name: nextName, display_name: nextName, description } : row,
        );
        try {
          const listed = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {
            include_sessions: false,
          });
          if (listed.profiles?.length) rows = listed.profiles;
        } catch {
          // The profile directory move can pause the gateway. Keep the local row.
        }
        setProfiles(rows);
        if (profileRef.current === name) {
          try {
            await openProfileChat(client, nextName);
          } catch {
            // The renamed profile's gateway may still be restarting.
          }
        }
        try {
          await refreshRoomList(client);
        } catch {
          // Rooms can be listed again on the next poll.
        }
        setActionError("");
        return (
          rows.find((row) => row.name === nextName) ?? {
            name: nextName,
            display_name: nextName,
            description,
          }
        );
      } catch (error) {
        const raw = error instanceof Error ? error.message : String(error);
        throw new RenameError(raw);
      }
    },
    [openProfileChat, refreshRoomList, serverUrl],
  );

  /** Move a bot to a roster section, or out of one when `group` is null. */
  const moveBotToGroup = useCallback(
    async (name: string, group: string | null) => {
      const client = clientRef.current;
      if (!client) return;
      let outcome: Awaited<ReturnType<typeof saveBotGroup>>;
      try {
        outcome = await saveBotGroup(client, name, group);
      } catch (error) {
        noteAction("profiles.configure", error);
        throw error;
      }
      if (outcome === "saved") {
        await loadProfiles(client);
        setActionError("");
        return;
      }
      noteAction(
        "profiles.configure",
        new Error(
          outcome === "unsupported"
            ? "This gateway cannot store roster groups."
            : "The group was not saved.",
        ),
      );
      throw new Error(outcome === "unsupported" ? "group_unsupported" : "group_failed");
    },
    [loadProfiles, noteAction],
  );

  const createRoom = useCallback(
    async (name: string, memberNames: string[]) => {
      const client = clientRef.current;
      if (!client) return;
      const members = memberNames.map((memberName) => {
        const row = profiles.find((profileRow) => profileRow.name === memberName);
        return roomMember(row ?? { name: memberName });
      });
      const id = `room-${crypto.randomUUID()}`;
      try {
        await client.request("groups.create", { room_id: id, name: name.trim(), members });
        await refreshRoomList(client);
        await selectRoom(id);
      } catch (error) {
        noteAction("groups.create", error);
        throw error;
      }
    },
    [noteAction, profiles, refreshRoomList, selectRoom],
  );

  const renameRoom = useCallback(
    async (id: string, name: string) => {
      const client = clientRef.current;
      if (!client || !name.trim()) return;
      try {
        await client.request("groups.rename", {
          room_id: id,
          event_id: crypto.randomUUID(),
          name: name.trim(),
        });
        await refreshRoomList(client);
        setActionError("");
      } catch (error) {
        noteAction("groups.rename", error);
        throw error;
      }
    },
    [noteAction, refreshRoomList],
  );

  const disbandRoom = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        await client.request("groups.disband", { room_id: id });
        if (roomRef.current === id) {
          roomRef.current = null;
          setRoomId(null);
          setRoomEvents([]);
          surfaceRef.current = "bot";
          setSurface("bot");
          await openProfileChat(client, profileRef.current);
        }
        await refreshRoomList(client);
      } catch (error) {
        noteAction("groups.disband", error);
        throw error;
      }
    },
    [noteAction, openProfileChat, refreshRoomList],
  );

  const send = useCallback(
    async (
      text: string,
      drafts: ComposerDraft[] = [],
      mode: SendMode = "send",
    ): Promise<boolean> => {
      const client = clientRef.current;
      const trimmed = text.trim();
      const routed = mode === "send" ? classifySlash(trimmed) : { mode, text: trimmed };
      if (routed.mode === "queue") {
        if (!routed.text) return false;
        queueRef.current = [...queueRef.current, { id: crypto.randomUUID(), text: routed.text }];
        setQueue(queueRef.current);
        return true;
      }
      if (routed.mode === "stop-send") {
        await interruptRef.current();
        return sendRef.current(routed.text, drafts, "send");
      }
      if (!client || sendingRef.current) return false;
      if (!trimmed && drafts.length === 0 && routed.mode === "send") return false;
      sendingRef.current = true;
      try {
        if (surfaceRef.current === "bot" && routed.mode !== "send") {
          const id = sessionRef.current;
          if (!id || !routed.text) return false;
          const params = {
            session_id: id,
            profile: profileRef.current,
            text: routed.text,
            command: routed.text,
          };
          const method =
            routed.mode === "steer"
              ? "session.steer"
              : routed.mode === "btw"
                ? "prompt.btw"
                : routed.mode === "background"
                  ? "prompt.background"
                  : "slash.exec";
          try {
            await client.request(method, params);
            setActionError("");
            return true;
          } catch (error) {
            if (method === "slash.exec") {
              try {
                await client.request("command.dispatch", params);
                setActionError("");
                return true;
              } catch (retryError) {
                noteAction("command.dispatch", retryError);
                return false;
              }
            }
            noteAction(method, error);
            return false;
          }
        }
        if (surfaceRef.current === "room") {
          const id = roomRef.current;
          if (!id) return false;
          const eventId = crypto.randomUUID();
          try {
            const staged = await stageRoom(
              (method, params) => client.request(method, params),
              id,
              drafts,
            );
            const body = outgoingText(trimmed, staged.notes) || drafts[0]?.name || "Anexo";
            setCards((current) => ({ ...current, [eventId]: staged.files }));
            setRoomEvents((current) => [
              ...current,
              {
                seq: (current.at(-1)?.seq ?? 0) + 1,
                event_id: eventId,
                kind: "message.user",
                actor: { kind: "user", id: "local" },
                payload: { text: body, thread_id: eventId },
                created_at: Date.now() / 1000,
                pending: true,
              },
            ]);
            const room = roomsRef.current.find((item) => item.room_id === id);
            void stageRoomMembers(
              (method, params) => client.request(method, params),
              (room?.members ?? []).map((member) => ({
                profile: member.profile,
                sessionId: sessionForProfile(member.profile),
              })),
              drafts,
            );
            const sent = await client.request<{ event?: RoomLogEvent }>(
              "groups.send",
              roomSendParams(id, body, eventId, staged.manifest),
            );
            if (sent.event)
              setRoomEvents((current) => mergeRoomEvents(current, [sent.event as RoomLogEvent]));
            setActionError("");
            return true;
          } catch (error) {
            noteAction("groups.send", error);
            return false;
          }
        }
        const id = sessionRef.current;
        if (!id) return false;
        try {
          const staged = await stageBot(
            (method, params) => client.request(method, params),
            profileRef.current,
            id,
            drafts,
          );
          const body = outgoingText(trimmed, staged.notes);
          if (!body) return false;
          lastPromptRef.current = body;
          setItems((current) => {
            const last = current.at(-1);
            if (
              last?.kind === "message" &&
              last.role === "user" &&
              last.text === body &&
              last.id.startsWith("local-")
            )
              return current;
            return [
              ...current,
              {
                kind: "message",
                id: `local-${crypto.randomUUID()}`,
                role: "user",
                text: body,
                files: staged.files,
              },
            ];
          });
          turnRef.current = onUserSend(turnRef.current);
          lastEventAtRef.current = Date.now();
          setStreaming(true);
          setWorking((current) => beginTurn(current, id, profileRef.current));
          setIndicator((state) =>
            reduceIndicator(state, {
              type: "working",
              activity: thinkingActivity(Date.now(), state.activity.work),
              now: Date.now(),
            }),
          );
          await client.submitPrompt({ profile: profileRef.current, session_id: id, text: body });
          setActionError("");
          return true;
        } catch (error) {
          setStreaming(false);
          setWorking((current) => failSession(current, id, profileRef.current));
          setIndicator((state) =>
            reduceIndicator(state, {
              type: "terminal",
              end: "error",
              activity: errorActivity(Date.now(), emptyWork(), true),
              now: Date.now(),
            }),
          );
          noteAction("prompt.submit", error);
          return false;
        }
      } finally {
        sendingRef.current = false;
      }
    },
    [noteAction, sessionForProfile],
  );
  sendRef.current = send;

  const releaseTurn = useCallback((sessionId: string) => {
    turnRef.current = onUserStop(turnRef.current, sessionId);
    setStreaming(false);
    setWorking((current) => stopTurn(current, sessionId));
    setIndicator((state) =>
      reduceIndicator(state, {
        type: "terminal",
        end: "cancel",
        activity: stoppedActivity(Date.now(), state.activity.work),
        now: Date.now(),
      }),
    );
    setBoard((current) => {
      if (!current.roster[sessionId]) return current;
      const roster = { ...current.roster };
      delete roster[sessionId];
      busyRef.current = Object.values(roster).some(
        (row) => row.subagents > 0 || row.background > 0,
      );
      return { ...current, roster };
    });
  }, []);

  const readGeneration = useCallback(
    async (client: HermesClient, sessionId: string): Promise<number | null> => {
      const snapshot = await client.request<Snapshot>("session.resume", {
        profile: profileRef.current,
        session_id: sessionId,
      });
      const generation =
        typeof snapshot.execution_generation === "number" && snapshot.execution_generation > 0
          ? snapshot.execution_generation
          : null;
      if (generation) turnRef.current = { ...turnRef.current, generation };
      return generation;
    },
    [],
  );

  const interrupt = useCallback(async () => {
    const client = clientRef.current;
    const id = sessionRef.current;
    if (!client || !id || surfaceRef.current !== "bot") return;
    releaseTurn(id);
    let generation = turnRef.current.generation;
    try {
      if (!generation) generation = await readGeneration(client, id);
      await client.request(
        "session.interrupt",
        interruptParams(id, profileRef.current, generation),
      );
      setActionError("");
    } catch (error) {
      if (!isStaleGeneration(error)) {
        noteAction("session.interrupt", error);
        return;
      }
      try {
        generation = await readGeneration(client, id);
        await client.request(
          "session.interrupt",
          interruptParams(id, profileRef.current, generation),
        );
        setActionError("");
      } catch (retryError) {
        noteAction("session.interrupt", retryError);
      }
    }
  }, [noteAction, readGeneration, releaseTurn]);
  interruptRef.current = interrupt;

  const retryLive = useCallback(async () => {
    const text = lastPromptRef.current;
    if (!text) return false;
    return sendRef.current(text, [], "send");
  }, []);

  const lockClarify = useCallback((id: string | number, qid: string, answerText: string | null) => {
    const prompt = promptsRef.current.find((item) => String(item.request.id) === String(id));
    const client = clientRef.current;
    if (!prompt || !client || prompt.request.method !== "clarify") return;
    const requestId =
      typeof prompt.request.params.request_id === "string"
        ? prompt.request.params.request_id
        : String(prompt.request.id);
    void client
      .request("clarify.lock", clarifyLockParams(requestId, qid, answerText))
      .catch(() => undefined);
  }, []);

  const ackPrompt = useCallback((id: string | number) => {
    const prompt = promptsRef.current.find((item) => String(item.request.id) === String(id));
    const client = clientRef.current;
    if (!prompt || !client || prompt.request.method !== "approval") return;
    const sessionId =
      typeof prompt.request.params.session_id === "string"
        ? prompt.request.params.session_id
        : sessionRef.current;
    const requestId =
      typeof prompt.request.params.request_id === "string"
        ? prompt.request.params.request_id
        : String(prompt.request.id);
    void client
      .request("approval.received", { session_id: sessionId, request_id: requestId })
      .catch(() => undefined);
  }, []);

  const answer = useCallback(
    (id: string | number, result: unknown) => {
      const prompt = promptsRef.current.find((item) => String(item.request.id) === String(id));
      const secret = secretText(result);
      clientRef.current?.answer(id, rpcResult(result));
      setWaiting((current) => removeWaiting(current, id));
      setIndicator((state) => afterRequest(state, clearRequest(state.activity), Date.now()));
      setPrompts((current) => {
        const next = settlePrompt(current, id, result);
        rememberPrompt(
          settledRef.current,
          sessionRef.current || roomRef.current || "",
          next.find((item) => String(item.request.id) === String(id)),
        );
        return next;
      });
      if (!prompt || !clientRef.current) return;
      const follow = followUp(prompt.request.method, prompt.request.params, result);
      if (!follow) return;
      void clientRef.current.request(follow.method, follow.params).catch((error) => {
        if (follow.quiet) {
          const message = error instanceof Error ? error.message : String(error);
          console.warn(
            `[hermes-bot] request failed method=${follow.method} code=error message=${redactValue(message, secret) === message ? "error" : "[redacted]"}`,
          );
          setActionError("");
          return;
        }
        noteAction(follow.method, error);
      });
    },
    [noteAction],
  );

  const logout = useCallback(async () => {
    stoppedRef.current = true;
    credentialsRef.current = null;
    setStatus("closed");
    setPhase("onboarding");
    setProfiles([]);
    setRooms([]);
    setItems([]);
    setRoomEvents([]);
    setPrompts([]);
    setWaiting([]);
    setBoard(emptyBoard());
    setOwnedSessions([]);
    setWorking(emptyWorking());
    setStreaming(false);
    tasksOpenRef.current = false;
    setTasksOpenState(false);
    sessionRef.current = null;
    setSessionId(null);
    roomRef.current = null;
    setRoomId(null);
    clientRef.current?.close();
    socketRef.current?.close();
    if (isTauri()) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("credentials_clear");
      await disconnectTauri();
    }
  }, []);

  const setDebug = useCallback(async (enabled: boolean) => {
    setDebugEnabled(enabled);
    try {
      localStorage.setItem(DEBUG_KEY, enabled ? "1" : "0");
    } catch {
      // The in-memory flag still applies for this page.
    }
    if (!isTauri()) return;
    const { invoke } = await import("@tauri-apps/api/core");
    const status = await invoke<{ enabled: boolean; path: string }>("debug_set", { enabled });
    setDebugEnabled(status.enabled);
    setDebugPath(status.path);
  }, []);

  const activeRoom = rooms.find((room) => room.room_id === roomId) ?? null;

  const setTasksOpen = useCallback((open: boolean) => {
    tasksOpenRef.current = open;
    if (open) {
      const next =
        surfaceRef.current === "room"
          ? (roomsRef.current.find((room) => room.room_id === roomRef.current)?.members[0]
              ?.profile ?? profileRef.current)
          : profileRef.current;
      if (taskProfileRef.current !== next) setOwnedSessions([]);
      taskProfileRef.current = next;
      setTaskProfileState(next);
    }
    setTasksOpenState(open);
  }, []);

  const focusTaskProfile = useCallback((name: string) => {
    const changed = taskProfileRef.current !== name;
    taskProfileRef.current = name;
    setTaskProfileState(name);
    if (changed) setOwnedSessions([]);
  }, []);

  const stopSubagent = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      const session = sessionForProfile(name);
      if (!client || !session) return;
      const read = await readTask(client, "subagent.interrupt", {
        session_id: session,
        subagent_id: id,
        profile: name,
      });
      if (!read.ok) return;
      setBoard((current) => ({
        ...current,
        subagents: current.subagents.filter((row) => row.id !== id),
      }));
      void loadRoster(client);
    },
    [loadRoster, sessionForProfile],
  );

  const stopProcess = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      const session = sessionForProfile(name);
      if (!client || !session) return;
      const read = await readTask(client, "process.kill", { session_id: session, process_id: id });
      if (!read.ok) return;
      setBoard((current) => ({
        ...current,
        processes: current.processes.filter((row) => row.id !== id),
      }));
      void loadRoster(client);
    },
    [loadRoster, sessionForProfile],
  );

  const gatewayBase = useCallback(
    () => credentialsRef.current?.serverUrl || serverUrl,
    [serverUrl],
  );

  const toggleJob = useCallback(
    async (job: CronJob) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      if (!client) return;
      try {
        await setCronPaused(gatewayBase(), name, job.id, !job.enabled);
      } catch (error) {
        const read = await readTask(client, "cron.manage", {
          action: job.enabled ? "pause" : "resume",
          name: job.id,
          profile: name,
        });
        if (!read.ok) {
          noteAction("cron.manage", error);
          return;
        }
      }
      await loadCron(client, name);
    },
    [gatewayBase, loadCron, noteAction],
  );

  const editQueue = useCallback((id: string, text: string) => {
    queueRef.current = updateQueueText(queueRef.current, id, text);
    setQueue(queueRef.current);
  }, []);

  const removeQueue = useCallback((id: string) => {
    queueRef.current = queueRef.current.filter((item) => item.id !== id);
    setQueue(queueRef.current);
  }, []);

  const loadProfileModels = useCallback(
    async (profileName: string) => {
      const client = clientRef.current;
      const read = async (payload: unknown) => modelOptions(payload);
      if (client) {
        try {
          return read(
            await client.request("model.options", { profile: profileName, session_id: "" }),
          );
        } catch {
          // The REST catalog is the same payload the Webapp reads.
        }
      }
      const base = credentialsRef.current?.serverUrl || serverUrl;
      const url = new URL("/api/model/options", base.endsWith("/") ? base : `${base}/`);
      url.searchParams.set("profile", profileName);
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) throw new Error(`http|HTTP ${response.status}`);
      return read(await response.json());
    },
    [serverUrl],
  );

  const loadModels = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      const result = await client.request("model.options", {
        profile: profileRef.current,
        session_id: sessionRef.current ?? "",
      });
      const parsed = modelOptions(result);
      setModels(parsed.models);
      setModelId(parsed.current);
      setReasoning(parsed.reasoning);
      setFastMode(parsed.fast);
    } catch (error) {
      try {
        const base = credentialsRef.current?.serverUrl || serverUrl;
        const url = new URL("/api/model/options", base.endsWith("/") ? base : `${base}/`);
        url.searchParams.set("profile", profileRef.current);
        const response = await fetch(url, { credentials: "include" });
        if (!response.ok) throw error;
        const parsed = modelOptions(await response.json());
        setModels(parsed.models);
        setModelId(parsed.current);
        setReasoning(parsed.reasoning);
        setFastMode(parsed.fast);
      } catch {
        noteAction("model.options", error);
      }
    }
  }, [noteAction, serverUrl]);

  const applyModel = useCallback(
    async (patch: { model?: string; reasoning?: string; fast?: boolean }) => {
      const client = clientRef.current;
      const sessionId = sessionRef.current ?? "";
      const previous = { model: modelId, reasoning, fast: fastMode };
      const picked = selectionAfter(previous, patch, true);
      setModelId(picked.model);
      setReasoning(picked.reasoning);
      setFastMode(picked.fast);
      const restore = () => {
        const back = selectionAfter(previous, patch, false);
        setModelId(back.model);
        setReasoning(back.reasoning);
        setFastMode(back.fast);
        setActionError(translate(locale, "model.failed"));
      };
      if (!client || !sessionId) {
        restore();
        return;
      }
      const stored = fencesRef.current.get(sessionId) ?? { revision: 0, generation: 0 };
      const live = turnRef.current.generation;
      const fences = {
        revision: stored.revision,
        generation: live != null && live > stored.generation ? live : stored.generation,
      };
      const option = patch.model ? models.find((model) => model.id === patch.model) : undefined;
      try {
        const updated = await changeSessionPolicy(client, {
          sessionId,
          profile: profileRef.current,
          fences,
          change: patch.model
            ? { kind: "model", model: patch.model, provider: option?.provider || "" }
            : patch.reasoning
              ? { kind: "reasoning", effort: patch.reasoning }
              : { kind: "fast", enabled: patch.fast === true },
        });
        fencesRef.current.set(sessionId, updated);
        if (updated.generation > (turnRef.current.generation ?? 0)) {
          turnRef.current = { ...turnRef.current, generation: updated.generation };
        }
        setActionError("");
      } catch (error) {
        logRequestFailure(patch.model || patch.reasoning ? "session.mutate" : "config.set", error);
        restore();
      }
    },
    [fastMode, locale, modelId, models, reasoning],
  );

  const completeSlash = useCallback(async (query: string): Promise<SlashCommand[]> => {
    const client = clientRef.current;
    if (!client) return [];
    try {
      const result = await client.request("complete.slash", {
        query,
        prefix: query,
        session_id: sessionRef.current ?? "",
        profile: profileRef.current,
      });
      return slashCommands(result);
    } catch {
      try {
        const result = await client.request("commands.catalog", { profile: profileRef.current });
        return slashCommands(result).filter((command) => command.name.slice(1).startsWith(query));
      } catch (error) {
        logRequestFailure("complete.slash", error);
        return [];
      }
    }
  }, []);

  const roomAct = useCallback(
    async (method: string, params: Record<string, unknown> = {}): Promise<string> => {
      const client = clientRef.current;
      const id = roomRef.current;
      if (!client || !id) return "";
      try {
        await client.request(method, { room_id: id, ...params });
        setActionError("");
        return "";
      } catch (error) {
        noteAction(method, error);
        return error instanceof Error && error.message ? error.message : "error";
      }
    },
    [noteAction],
  );

  const retryChat = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;
    try {
      await openProfileChat(client, profileRef.current);
    } catch (error) {
      noteAction("session.list", error);
    }
  }, [noteAction, openProfileChat]);

  const loadHistory = useCallback(
    async (query: string) => {
      return loadProfileSessions(clientRef.current, gatewayBase(), profileRef.current, query);
    },
    [gatewayBase],
  );

  const changeSession = useCallback(
    async (sessionId: string, change: SessionChange) => {
      const client = clientRef.current;
      if (!client) return;
      await runSessionChange(client, profileRef.current, sessionId, change, gatewayBase());
    },
    [gatewayBase],
  );

  const exportSession = useCallback(
    async (sessionId: string) => {
      return exportSessionText(gatewayBase(), profileRef.current, sessionId);
    },
    [gatewayBase],
  );

  const openStoredSession = useCallback(
    async (row: StoredSession) => {
      const client = clientRef.current;
      if (!client) return;
      const name = profileRef.current;
      setHistoryPending(true);
      viewingStoredRef.current = !row.botChat;
      try {
        const snapshot = await client.request<Snapshot>("session.resume", {
          profile: name,
          session_id: row.id,
        });
        if (profileRef.current !== name || surfaceRef.current !== "bot") return;
        sessionRef.current = row.id;
        setSessionId(row.id);
        if (row.botChat) botChatIds.current[name] = row.id;
        applySnapshot(snapshot);
        setViewingStored(!row.botChat);
        setStoredTitle(row.botChat ? "" : row.title);
        setHistoryPending(false);
        setChatLookupFailed(false);
        setActionError("");
      } catch (error) {
        viewingStoredRef.current = false;
        setHistoryPending(false);
        noteAction("session.resume", error);
      }
    },
    [applySnapshot, noteAction],
  );

  const startConversation = useCallback(
    async (title: string) => {
      const client = clientRef.current;
      if (!client) throw new Error("offline");
      const name = profileRef.current;
      const label = title.trim();
      const created = await client.request<Snapshot & { stored_session_id?: string }>(
        "session.create",
        {
          profile: name,
          title: label,
          source: "gui",
        },
      );
      if (profileRef.current !== name || surfaceRef.current !== "bot") return;
      const id = created.session_id || created.stored_session_id || "";
      if (!id) throw new FeatureError("session.create", new Error("no session id"));
      sessionRef.current = id;
      setSessionId(id);
      viewingStoredRef.current = true;
      applySnapshot(created);
      setViewingStored(true);
      setStoredTitle(label);
      setHistoryPending(false);
      setChatLookupFailed(false);
      setActionError("");
    },
    [applySnapshot],
  );

  const backToBotChat = useCallback(async () => {
    const client = clientRef.current;
    const name = profileRef.current;
    const id = botChatIds.current[name];
    if (client && id) {
      await openStoredSession({
        id,
        title: "Bot Chat",
        preview: "",
        pinned: false,
        archived: false,
        botChat: true,
      });
      return;
    }
    if (!client) return;
    try {
      await openProfileChat(client, name);
    } catch (error) {
      noteAction("session.list", error);
    }
  }, [noteAction, openProfileChat, openStoredSession]);

  const saveJob = useCallback(
    async (draft: CronDraft) => {
      const name = taskProfileRef.current || profileRef.current;
      await saveCronJob(gatewayBase(), name, draft);
      const client = clientRef.current;
      if (client) await loadCron(client, name);
    },
    [gatewayBase, loadCron],
  );

  const deleteJob = useCallback(
    async (id: string) => {
      const name = taskProfileRef.current || profileRef.current;
      await deleteCronJob(gatewayBase(), name, id);
      const client = clientRef.current;
      if (client) await loadCron(client, name);
    },
    [gatewayBase, loadCron],
  );

  const runJob = useCallback(
    async (id: string) => {
      await triggerCronJob(gatewayBase(), taskProfileRef.current || profileRef.current, id);
    },
    [gatewayBase],
  );

  const jobRuns = useCallback(
    async (id: string) => {
      return loadCronRuns(gatewayBase(), taskProfileRef.current || profileRef.current, id);
    },
    [gatewayBase],
  );

  const deliveryTargets = useCallback(
    async () => loadDeliveryTargets(gatewayBase()),
    [gatewayBase],
  );

  const loadJob = useCallback(
    async (draft: CronDraft) => {
      return loadCronDraft(gatewayBase(), taskProfileRef.current || profileRef.current, draft);
    },
    [gatewayBase],
  );

  return {
    locale,
    setLocale,
    phase,
    status,
    failure,
    actionError,
    chatLookupFailed,
    viewingStored,
    storedTitle,
    retryChat,
    loadHistory,
    changeSession,
    exportSession,
    openStoredSession,
    startConversation,
    backToBotChat,
    loadBotSettings: useCallback(
      (name: string) => loadBotSettings(gatewayBase(), name),
      [gatewayBase],
    ),
    setSkill: useCallback(
      (name: string, skill: string, enabled: boolean) =>
        setSkillEnabled(gatewayBase(), name, skill, enabled),
      [gatewayBase],
    ),
    setToolset: useCallback(
      (name: string, toolset: string, enabled: boolean) =>
        setToolsetEnabled(gatewayBase(), name, toolset, enabled),
      [gatewayBase],
    ),
    setMcp: useCallback(
      (name: string, server: string, enabled: boolean) =>
        setMcpEnabled(gatewayBase(), name, server, enabled),
      [gatewayBase],
    ),
    testMcp: useCallback(
      (name: string, server: string) => testMcpServer(gatewayBase(), name, server),
      [gatewayBase],
    ),
    saveSoul: useCallback(
      (name: string, content: string) => saveSoul(gatewayBase(), name, content),
      [gatewayBase],
    ),
    saveProfileModel: useCallback(
      (name: string, assignment: { provider: string; model: string }) =>
        saveProfileModel(gatewayBase(), name, assignment),
      [gatewayBase],
    ),
    duplicateBot: useCallback(
      async (source: string, name: string) => {
        const client = clientRef.current;
        if (!client) return;
        await client.request("profiles.create", {
          name: name.trim().toLowerCase(),
          clone_from: source,
          share_auth: true,
        });
        const listed = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {
          include_sessions: false,
        });
        setProfiles(listed.profiles ?? []);
        await openProfileChat(client, name.trim().toLowerCase());
      },
      [openProfileChat],
    ),
    deleteBot: useCallback(
      async (name: string) => {
        await deleteProfile(gatewayBase(), name);
        const client = clientRef.current;
        if (!client) return;
        const listed = await client.request<{ profiles: ProfileRow[] }>("profiles.list", {
          include_sessions: false,
        });
        setProfiles(listed.profiles ?? []);
        if (profileRef.current === name) await openProfileChat(client, "default");
      },
      [gatewayBase, openProfileChat],
    ),
    saveJob,
    deleteJob,
    runJob,
    jobRuns,
    deliveryTargets,
    loadJob,
    serverUrl,
    setServerUrl,
    username,
    setUsername,
    profiles,
    avatarColors,
    profile,
    sessionId,
    surface,
    roomsEnabled: roomsEnabledFlag,
    roomsSupport,
    rooms,
    roomId,
    activeRoom,
    roomEvents,
    items,
    historyPending,
    prompts,
    waiting,
    queue,
    editQueue,
    removeQueue,
    models,
    modelId,
    reasoning,
    fastMode,
    loadModels,
    loadProfileModels,
    applyModel,
    completeSlash,
    roomAct,
    streaming,
    working,
    workingBots: workingBotNames(working),
    drawerOpen,
    setDrawerOpen,
    settingsOpen,
    setSettingsOpen,
    connectWith,
    selectProfile,
    selectRoom,
    createBot,
    updateBot,
    createRoom,
    moveBotToGroup,
    renameRoom,
    disbandRoom,
    send,
    interrupt,
    retryLive,
    answer,
    lockClarify,
    ackPrompt,
    logout,
    debugEnabled,
    debugPath,
    setDebug,
    live,
    tasksOpen,
    setTasksOpen,
    taskProfile,
    focusTaskProfile,
    ownedSessions,
    board,
    cards,
    stopSubagent,
    stopProcess,
    toggleJob,
    completePath: useCallback(async (word: string) => {
      const client = clientRef.current;
      if (!client || !word) return [];
      try {
        const result = await client.request<{ items?: { text?: string; display?: string }[] }>(
          "complete.path",
          {
            word,
            session_id: sessionRef.current ?? "",
            profile: profileRef.current,
          },
        );
        return (result.items ?? []).flatMap((item) =>
          typeof item.text === "string" && item.text
            ? [{ text: item.text, display: item.display || item.text }]
            : [],
        );
      } catch (error) {
        logRequestFailure("complete.path", error);
        return [];
      }
    }, []),
    botPreviews,
    roomPreviews,
    tauri: isTauri(),
  };
}
