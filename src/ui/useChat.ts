import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addWaiting, removeWaiting, type Waiting } from "../chat/attention";
import { openBotChat } from "../bots/bot-chat";
import { listProfiles, sameProfileRows } from "../bots/create";
import { readAvatarColors, type ColorBook } from "../bots/colors";
import {
  mergeRoomEvents,
  roomSupport,
  roomSendParams,
  type RoomLogEvent,
  type RoomSummary,
} from "../bots/rooms";
import { disconnectTauri, isTauri, openBrowserGateway, openTauriGateway } from "../bridge/link";
import { planRetry, radioOnline, sleepUnlessStopped } from "../bridge/retry";
import {
  classifySlash,
  declinedValue,
  followUp,
  isVaultRequest,
  redactValue,
  rpcResult,
  sensitiveText,
  slashCommands,
  type SendMode,
  type SlashCommand,
} from "../chat/native";
import { notePolicyEvent, notePolicySnapshot, type PolicyFences } from "../chat/session-policy";
import {
  lastAssistantPreview,
  noteReply,
  previewText,
  roomPreview,
  type PreviewEntry,
  type RoomPreview,
} from "../chat/preview";
import { applyEvent, type TimelineItem } from "../chat/reduce";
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
  type TaskBoard,
} from "../tasks/model";
import { logRequestFailure } from "../debug";
import { readLocale, storeLocale, translate, type Locale } from "../i18n";
import { useBotActions } from "./useBotActions";
import { useBotSettings } from "./useBotSettings";
import { useModels } from "./useModels";
import { useRoomActions } from "./useRoomActions";
import { useSessionHistory } from "./useSessionHistory";
import { useTaskActions } from "./useTaskActions";
import { phoneApp } from "./phone-nav";
import { readSidePanelOpen } from "./side-panel-state";
import { ProtocolError } from "../protocol/auth";
import { HermesClient } from "../protocol/client";
import { explainFailure, FeatureError, type Failure } from "../protocol/failure";
import {
  classifyDialFailure,
  connectFailure,
  dialStatus,
  phaseAfterDialFailure,
  reconnectLoop,
  shouldRedial,
  type AppPhase,
  type LinkStatus,
} from "../chat/connection";
import {
  dequeuePrompt,
  enqueuePrompt,
  removeQueuedPrompt,
  shouldReleaseQueue,
  updateQueueText,
  type QueuedPrompt,
} from "../chat/queue";
import {
  indicatorAfterSnapshot,
  interruptGeneration,
  rosterWithout,
  snapshotGeneration,
  snapshotItems,
  snapshotRunning,
  type SessionSnapshot,
} from "../chat/session";
import {
  clarifyLockParams,
  expirePrompt,
  mergePrompts,
  rememberPrompt,
  settlePrompt,
  upsertPrompt,
  type ShownPrompt,
} from "../chat/clarify";
import { activeConnection, purgeConnection, setActiveConnection } from "../connection-scope";
import {
  botMark,
  changedSince,
  roomMark,
  saveLeftMarks,
  takeLeftMarks,
  type GatewayMarks,
} from "../gateway-news";
import { hostOf as hostOfUrl } from "./app-shared";
import {
  carriedPreviewSignIn,
  carryPreviewSignIn,
  chooseGateway,
  findGateway,
  gatewayColor,
  loadHostGateways,
  previewGateway,
  restartApp,
  type HostGateways,
} from "../gateways";
import { setRelayRoute } from "../protocol/relay";
import {
  EMPTY_BOOK,
  activateConnection,
  disconnectConnection,
  removeConnection,
  updateConnection,
  clearReturnTo,
  loadConnections,
  returnTarget,
  setReturnTo,
  type ConnectionBook,
} from "../connections";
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

export type { LinkStatus };
export type Surface = "bot" | "room";

export type { Failure };

export interface NewBotInput {
  name: string;
  description: string;
  soul: string;
  color: string;
}

const DEBUG_KEY = "hermes-bot.debug";
/** Least time between two quiet re-reads of the bot list (on focus or visibility). */
const PROFILE_SYNC_GAP_MS = 5_000;

function readDebugFlag(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "1";
  } catch {
    return false;
  }
}

function normalizeThrown(error: unknown): unknown {
  if (typeof error === "string") return new Error(error);
  if (error && typeof error === "object" && !(error instanceof Error) && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string") return new Error(message);
  }
  return error;
}

async function readTauriStatus(): Promise<{
  server_url: string;
  username: string;
  has_password: boolean;
  auth?: string;
  has_session?: boolean;
  connection_id?: string;
  route?: string;
  name?: string;
  color?: string;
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
  const [phase, setPhase] = useState<AppPhase>("boot");
  const phaseRef = useRef<AppPhase>("boot");
  phaseRef.current = phase;
  const [status, setStatus] = useState<LinkStatus>("idle");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [actionError, setActionError] = useState("");
  // Empty until the user types a gateway URL, or a saved login is loaded.
  // The example address is a placeholder in the form, not this value.
  const [serverUrl, setServerUrl] = useState("");
  const [username, setUsername] = useState("");
  const [authMode, setAuthMode] = useState<"password" | "oauth">("password");
  /** Gateway on the host this mount works with; empty is the host's own. */
  const [gatewayRoute, setGatewayRoute] = useState("");
  const [hostGateways, setHostGateways] = useState<HostGateways | null>(null);
  /**
   * Point everything kept per gateway at the saved connection and the host
   * gateway in use: browser REST URLs, avatar colors and local preferences.
   */
  const applyScope = (connection: string, route: string) => {
    setRelayRoute(route);
    setGatewayRoute(route);
    const owner = connection || (route ? "preview" : "");
    setActiveConnection(route ? `${owner}@${route}` : owner);
    // Boot and a sign-in both set the scope; only the first finds the marks.
    const left = takeLeftMarks(activeConnection());
    if (left) pendingNews.current = { ...left };
  };
  /** Marks of the gateway as it was left, until the first previews are compared. */
  const pendingNews = useRef<Partial<GatewayMarks> | null>(null);
  /** The latest mark of each bot chat and room, written down when leaving. */
  const liveMarks = useRef<GatewayMarks>({ bots: {}, rooms: {} });
  /** Saved connections of the installed app (independent hosts). */
  const [connectionBook, setConnectionBook] = useState<ConnectionBook>(EMPTY_BOOK);
  /** The connection to go back to from the sign-in form, if any. */
  const [returnConnection, setReturnConnection] = useState("");
  const refreshConnections = useCallback(() => {
    void loadConnections()
      .then(setConnectionBook)
      .catch((error) => logRequestFailure("connections_list", error));
  }, []);
  /** Chats that moved while another gateway was open. */
  const [gatewayNews, setGatewayNews] = useState<{ bots: string[]; rooms: string[] }>({
    bots: [],
    rooms: [],
  });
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
  const [queue, setQueue] = useState<QueuedPrompt[]>([]);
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
      const { next, rest } = dequeuePrompt(queueRef.current);
      queueRef.current = rest;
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
        .request<SessionSnapshot>("session.resume", { profile: profileRef.current, session_id: id })
        .then((snapshot) => {
          const running = snapshotRunning(snapshot);
          if (sessionRef.current !== id) return;
          const generation = snapshotGeneration(snapshot);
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

  const applySnapshot = useCallback((snapshot: SessionSnapshot) => {
    const nextItems = snapshotItems(snapshot);
    setItems(nextItems);
    const owner = profileRef.current;
    const sessionKey = snapshot.session_id || sessionRef.current;
    if (sessionKey) historyCache.current.set(sessionKey, nextItems);
    if (owner) historyCache.current.set(`bot:${owner}`, nextItems);
    const running = snapshotRunning(snapshot);
    const generation = snapshotGeneration(snapshot);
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
    setIndicator((state) => indicatorAfterSnapshot(state, turnRef.current.streaming, Date.now()));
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
    liveMarks.current.rooms[id] = roomMark(events.at(-1)?.seq);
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

  /** Compare the first previews after a switch with the marks left behind. */
  const settleNews = useCallback((kind: "bots" | "rooms") => {
    const before = pendingNews.current?.[kind];
    if (!pendingNews.current || !before) return;
    delete pendingNews.current[kind];
    const ids = changedSince(before, liveMarks.current[kind]);
    if (ids.length === 0) return;
    setGatewayNews((current) => ({ ...current, [kind]: ids }));
    if (kind === "bots") {
      setBotPreviews((current) => {
        const next = { ...current };
        for (const id of ids) {
          const viewing = surfaceRef.current === "bot" && profileRef.current === id;
          if (next[id] && !viewing) next[id] = { ...next[id], unread: true };
        }
        return next;
      });
    } else {
      setRoomPreviews((current) => {
        const next = { ...current };
        for (const id of ids) {
          const viewing = surfaceRef.current === "room" && roomRef.current === id;
          if (next[id] && !viewing) next[id] = { ...next[id], unread: true };
        }
        return next;
      });
    }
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
          liveMarks.current.bots[row.name] = botMark(listed.messageCount ?? null, incoming || "");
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
      let opened: { sessionId: string; snapshot: SessionSnapshot };
      try {
        opened = await openBotChat<SessionSnapshot>(client, name);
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
      void refreshBotPreviews(client, rows).then(() => settleNews("bots"));
      const next =
        rows.find((row) => row.name === profileRef.current)?.name ?? rows[0]?.name ?? "default";
      await openProfileChat(client, next);
    },
    [openProfileChat, refreshBotPreviews, settleNews],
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
          void refreshRoomPreviews(client, listed).then(() => settleNews("rooms"));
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
              .request<SessionSnapshot>("session.resume", {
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
            if (shouldReleaseQueue(wasStreaming, view.streaming, queueRef.current.length)) {
              const { next, rest } = dequeuePrompt(queueRef.current);
              queueRef.current = rest;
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
    async (
      credentials?: {
        serverUrl: string;
        username: string;
        password: string;
      },
      options?: { nested?: boolean },
    ): Promise<Failure | null> => {
      if (connectingRef.current && !options?.nested) return null;
      connectingRef.current = true;
      stoppedRef.current = false;
      setIndicator(freshIndicator());
      if (credentials) {
        credentialsRef.current = credentials;
        setServerUrl(credentials.serverUrl);
        setUsername(credentials.username);
        setAuthMode("password");
      }
      setStatus(dialStatus);
      setFailure(null);
      try {
        if (isTauri() && credentials) {
          const { invoke } = await import("@tauri-apps/api/core");
          const connection = await invoke<string>("credentials_save", {
            serverUrl: credentials.serverUrl,
            username: credentials.username,
            password: credentials.password,
          });
          const status = await readTauriStatus();
          applyScope(status?.connection_id ?? connection, status?.route ?? "");
        }
        const socket = await openSocket(credentials);
        await attachClient(socket);
        return null;
      } catch (error) {
        logRequestFailure("connect", error);
        const outcome = classifyDialFailure(error, "connect");
        if (outcome.kind === "feature") {
          noteAction(outcome.method, error);
          setStatus("open");
          setPhase("chat");
          setFailure(null);
          return outcome.failure;
        }
        setFailure(outcome.failure);
        setStatus("closed");
        setPhase((current) => phaseAfterDialFailure(current, outcome.auth));
        return outcome.failure;
      } finally {
        if (!options?.nested) connectingRef.current = false;
      }
    },
    [attachClient, noteAction, openSocket],
  );

  const connectCloud = useCallback(
    async (serverUrl: string): Promise<"connected" | "cancelled" | Failure> => {
      if (!isTauri()) {
        const failure = { code: "cloud_desktop", detail: "" };
        setFailure(failure);
        setStatus("closed");
        setPhase("onboarding");
        return failure;
      }
      if (connectingRef.current) {
        return { code: "oauth", detail: "Sign-in is already running." };
      }
      connectingRef.current = true;
      stoppedRef.current = false;
      const wasChat = phaseRef.current === "chat";
      setStatus(wasChat ? "reconnecting" : "connecting");
      setFailure(null);
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const saved = await invoke<{ server_url: string; connection_id: string }>("cloud_sign_in", {
          serverUrl,
        });
        const status = await readTauriStatus();
        applyScope(status?.connection_id ?? saved.connection_id ?? "", status?.route ?? "");
        setAuthMode("oauth");
        setServerUrl(saved.server_url);
        setUsername("");
        const failure = await connectWith(undefined, { nested: true });
        if (failure) return failure;
        return "connected";
      } catch (error) {
        const failure = connectFailure(normalizeThrown(error));
        if (failure.code === "cancelled") {
          setFailure(null);
          setStatus(wasChat ? "open" : "closed");
          return "cancelled";
        }
        if (wasChat) {
          setStatus("open");
          return failure;
        }
        setFailure(failure);
        setStatus("closed");
        setPhase("onboarding");
        return failure;
      } finally {
        connectingRef.current = false;
      }
    },
    [connectWith],
  );

  const reconnect = useCallback(async () => {
    if (stoppedRef.current || connectingRef.current) return;
    connectingRef.current = true;
    try {
      const end = await reconnectLoop({
        dial: async () => attachClient(await openSocket()),
        stopped: () => stoppedRef.current,
        // A phone drops the link in a lift, a tunnel, a train. Wait with
        // backoff and jitter instead of dialing without pause, and stay off the
        // radio entirely while it reports no network: `online` will wake the
        // visibility handler and dial for real.
        wait: (attempt) =>
          sleepUnlessStopped(planRetry(attempt, radioOnline()).delayMs, () => stoppedRef.current),
        onError: (error) => logRequestFailure("reconnect", error),
        onRetry: (failure) => {
          setFailure(failure);
          setStatus("reconnecting");
        },
      });
      if (end.kind === "feature") {
        noteAction(end.method, end.error);
        setStatus("open");
        setPhase("chat");
        setFailure(null);
      } else if (end.kind === "auth") {
        setFailure(end.failure);
        setPhase("onboarding");
        setStatus("closed");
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
      applyScope(saved?.connection_id ?? "", isTauri() ? (saved?.route ?? "") : previewGateway());
      if (saved?.server_url) setServerUrl(saved.server_url);
      if (saved?.username) setUsername(saved.username);
      if (saved?.auth === "oauth") setAuthMode("oauth");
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
      refreshConnections();
      const back = returnTarget();
      if (back.id && back.id !== saved?.connection_id) setReturnConnection(back.id);
      else if (back.blankForm && back.id) setReturnConnection(back.id);
      if (back.blankForm) {
        // "New connection": start from an empty form, the active one untouched.
        setServerUrl("");
        setUsername("");
        setAuthMode("password");
        setPhase("onboarding");
        return;
      }
      const carried = isTauri() ? null : carriedPreviewSignIn();
      if (carried) {
        setServerUrl(carried.serverUrl);
        setUsername(carried.username);
        await connectWith(carried);
      } else if (saved?.has_session ?? saved?.has_password) {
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

  const lastProfileSyncRef = useRef(0);
  /**
   * Read the bot list again, quietly. A bot made elsewhere, or one whose create
   * reply was lost, shows up without restarting the app.
   */
  const syncProfileList = useCallback(
    async (client: HermesClient) => {
      const now = Date.now();
      if (now - lastProfileSyncRef.current < PROFILE_SYNC_GAP_MS) return;
      lastProfileSyncRef.current = now;
      let rows: ProfileRow[];
      try {
        rows = await listProfiles<ProfileRow>(client);
      } catch (error) {
        logRequestFailure("profiles.list", error);
        return;
      }
      if (rows.length === 0 || sameProfileRows(profilesRef.current, rows)) return;
      const known = new Set(profilesRef.current.map((row) => row.name));
      setProfiles(rows);
      const added = rows.filter((row) => !known.has(row.name));
      if (added.length > 0) void refreshBotPreviews(client, added);
    },
    [refreshBotPreviews],
  );

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible" || phase !== "chat" || stoppedRef.current) return;
      const client = clientRef.current;
      if (client && status === "open") {
        void refreshBotPreviews(client, profilesRef.current);
        void refreshRoomPreviews(client, roomsRef.current);
        void syncProfileList(client);
      }
      if (shouldRedial({ phase, stopped: stoppedRef.current, status })) void reconnect();
    };
    // A desktop window that regains focus stays "visible" the whole time, so
    // focus is its cue to read the bot list again.
    const onFocus = () => {
      if (phase !== "chat" || stoppedRef.current || status !== "open") return;
      const client = clientRef.current;
      if (client) void syncProfileList(client);
    };
    // The retry loop stops dialing while `navigator.onLine` is false, so the radio
    // coming back is the signal to try again instead of waiting out the offline
    // interval. This fires within a second of the network returning.
    const onOnline = () => {
      if (shouldRedial({ phase, stopped: stoppedRef.current, status })) void reconnect();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
    };
  }, [phase, reconnect, refreshBotPreviews, refreshRoomPreviews, status, syncProfileList]);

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

  const { createBot, updateBot, moveBotToGroup } = useBotActions({
    clientRef,
    credentialsRef,
    profilesRef,
    profileRef,
    serverUrl,
    setAvatarColors,
    setProfiles,
    setBotPreviews,
    setActionError,
    setDrawerOpen,
    noteAction,
    openProfileChat,
    refreshBotPreviews,
    refreshRoomList,
    loadProfiles,
  });

  const { createRoom, renameRoom, disbandRoom, roomAct } = useRoomActions({
    clientRef,
    roomRef,
    surfaceRef,
    profileRef,
    profiles,
    setRoomId,
    setRoomEvents,
    setSurface,
    setActionError,
    noteAction,
    openProfileChat,
    refreshRoomList,
    selectRoom,
  });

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
        queueRef.current = enqueuePrompt(queueRef.current, routed.text, crypto.randomUUID());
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
            const body =
              outgoingText(trimmed, staged.notes) ||
              drafts[0]?.name ||
              translate(locale, "attach.untitled");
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
    [locale, noteAction, sessionForProfile],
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
      const next = rosterWithout(current, sessionId);
      if (next.busy != null) busyRef.current = next.busy;
      return next.board;
    });
  }, []);

  const readGeneration = useCallback(
    async (client: HermesClient, sessionId: string): Promise<number | null> => {
      const snapshot = await client.request<SessionSnapshot>("session.resume", {
        profile: profileRef.current,
        session_id: sessionId,
      });
      const generation = interruptGeneration(snapshot);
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
      const secret = sensitiveText(result);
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
          const cleaned = secret.reduce((line, piece) => redactValue(line, piece), message);
          console.warn(
            `[hermes-bot] request failed method=${follow.method} code=error message=${cleaned === message ? "error" : "[redacted]"}`,
          );
          setActionError("");
          return;
        }
        noteAction(follow.method, error);
      });
    },
    [noteAction],
  );

  // Once a gateway opens, the way back is no longer needed, and the list may
  // hold a connection that was just made.
  useEffect(() => {
    if (status !== "open") return;
    clearReturnTo();
    setReturnConnection("");
    refreshConnections();
  }, [status, refreshConnections]);

  // The host's gateway list, read once the socket is up, or when another
  // gateway of the host failed to open, to name it and offer the way back.
  const listWanted = status === "open" || (status === "closed" && gatewayRoute !== "");
  useEffect(() => {
    if (!listWanted) return;
    let cancelled = false;
    void loadHostGateways(serverUrl, hostOfUrl(serverUrl))
      .then((list) => {
        if (!cancelled) setHostGateways(list);
      })
      .catch((error) => logRequestFailure("gateway-connections", error));
    return () => {
      cancelled = true;
    };
  }, [listWanted, serverUrl]);

  /**
   * Leave this gateway and start the app over on another one of the host.
   * An open vault or secret window is declined so the gateway is not left
   * waiting; a reply in progress goes on on the gateway.
   */
  /** Close everything on this gateway before the app starts over elsewhere. */
  const leaveGateway = useCallback(() => {
    for (const prompt of promptsRef.current) {
      const method = prompt.request.method;
      if (prompt.status === "open" && (isVaultRequest(method) || method === "secret")) {
        try {
          clientRef.current?.answer(prompt.request.id, rpcResult(declinedValue()));
        } catch {
          // The socket is going away anyway.
        }
      }
    }
    stoppedRef.current = true;
    saveLeftMarks(activeConnection(), liveMarks.current);
    if (!isTauri()) carryPreviewSignIn(credentialsRef.current);
    clientRef.current?.close();
    socketRef.current?.close();
  }, []);

  const switchGateway = useCallback(
    async (id: string) => {
      leaveGateway();
      try {
        await disconnectTauri();
        await chooseGateway(id);
      } finally {
        // On failure the app starts over on the gateway that is still chosen.
        restartApp();
      }
    },
    [leaveGateway],
  );

  /**
   * Start the app over on another saved connection: another host, with its
   * own sign-in. A connection without its secret opens the sign-in form,
   * with a way back to this one.
   */
  const switchConnection = useCallback(
    async (id: string) => {
      const from = activeConnection().split("@")[0];
      leaveGateway();
      try {
        await disconnectTauri();
        await activateConnection(id);
        setReturnTo(from);
      } finally {
        restartApp();
      }
    },
    [leaveGateway],
  );

  /** Open an empty sign-in form for another host; the active one stays saved. */
  const startNewConnection = useCallback(async () => {
    const from = activeConnection().split("@")[0];
    leaveGateway();
    try {
      await disconnectTauri();
    } finally {
      setReturnTo(from, { blankForm: true });
      restartApp();
    }
  }, [leaveGateway]);

  /** Leave the sign-in form for the connection the user came from. */
  const backToConnection = useCallback(async () => {
    const target = returnConnection;
    clearReturnTo();
    if (!target) return;
    try {
      await activateConnection(target);
    } finally {
      restartApp();
    }
  }, [returnConnection]);

  /** Rename a saved connection or change its color. */
  const editConnection = useCallback(
    async (id: string, name: string, color: string) => {
      await updateConnection(id, name, color);
      refreshConnections();
    },
    [refreshConnections],
  );

  /** Forget another connection's secret; it stays in the list. */
  const disconnectOther = useCallback(
    async (id: string) => {
      await disconnectConnection(id);
      refreshConnections();
    },
    [refreshConnections],
  );

  /** Remove another connection, its secret and what this device kept for it. */
  const forgetConnection = useCallback(
    async (id: string) => {
      await removeConnection(id);
      purgeConnection(id);
      refreshConnections();
    },
    [refreshConnections],
  );

  const logout = useCallback(async () => {
    stoppedRef.current = true;
    credentialsRef.current = null;
    carryPreviewSignIn(null);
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
      refreshConnections();
    }
  }, [refreshConnections]);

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

  const gatewayBase = useCallback(
    () => credentialsRef.current?.serverUrl || serverUrl,
    [serverUrl],
  );

  const {
    stopSubagent,
    stopProcess,
    toggleJob,
    saveJob,
    deleteJob,
    runJob,
    jobRuns,
    deliveryTargets,
    loadJob,
  } = useTaskActions({
    clientRef,
    profileRef,
    taskProfileRef,
    gatewayBase,
    setBoard,
    noteAction,
    sessionForProfile,
    loadCron,
    loadRoster,
  });

  const editQueue = useCallback((id: string, text: string) => {
    queueRef.current = updateQueueText(queueRef.current, id, text);
    setQueue(queueRef.current);
  }, []);

  const removeQueue = useCallback((id: string) => {
    queueRef.current = removeQueuedPrompt(queueRef.current, id);
    setQueue(queueRef.current);
  }, []);

  const { models, modelId, reasoning, fastMode, loadProfileModels, loadModels, applyModel } =
    useModels({
      clientRef,
      credentialsRef,
      profileRef,
      sessionRef,
      fencesRef,
      turnRef,
      serverUrl,
      locale,
      setActionError,
      noteAction,
    });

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

  const {
    retryChat,
    loadHistory,
    changeSession,
    exportSession,
    openStoredSession,
    startConversation,
    backToBotChat,
  } = useSessionHistory({
    clientRef,
    profileRef,
    surfaceRef,
    sessionRef,
    viewingStoredRef,
    botChatIds,
    gatewayBase,
    setSessionId,
    setHistoryPending,
    setViewingStored,
    setStoredTitle,
    setChatLookupFailed,
    setActionError,
    applySnapshot,
    noteAction,
    openProfileChat,
  });

  const botSettings = useBotSettings({
    clientRef,
    profileRef,
    gatewayBase,
    setProfiles,
    openProfileChat,
  });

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
    ...botSettings,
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
    connectCloud,
    authMode,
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
    gatewayRoute,
    hostGateways,
    activeGateway: hostGateways ? findGateway(hostGateways, gatewayRoute) : null,
    gatewayColor: gatewayColor(gatewayRoute, hostGateways?.others ?? []),
    switchGateway,
    vaultRequest: useCallback(<T>(method: string, params: Record<string, unknown>): Promise<T> => {
      const client = clientRef.current;
      if (!client) return Promise.reject(new Error("offline"));
      // Passwords & Logins and Connectors use this. vault.list can wait on a password
      // manager or the browser profile, connectors.connect on the hosted portal.
      return client.request<T>(method, params, 60000);
    }, []),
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
    gatewayNews,
    connectionBook,
    returnConnection:
      connectionBook.connections.find((item) => item.id === returnConnection) ?? null,
    switchConnection,
    startNewConnection,
    backToConnection,
    refreshConnections,
    editConnection,
    disconnectOther,
    forgetConnection,
    dismissGatewayNews: () => setGatewayNews({ bots: [], rooms: [] }),
    tauri: isTauri(),
  };
}
