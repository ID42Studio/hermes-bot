import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { addWaiting, removeWaiting, type Waiting } from "../chat/attention";
import { openBotChat } from "../bots/bot-chat";
import { listProfiles, sameProfileRows } from "../bots/create";
import { readAvatarColors, type ColorBook } from "../bots/colors";
import {
  mergeRoomEvents,
  readRoomLog,
  roomSupport,
  type RoomLogEvent,
  type RoomSummary,
} from "../bots/rooms";
import { isTauri } from "../bridge/link";
import {
  declinedValue,
  followUp,
  isVaultRequest,
  redactValue,
  rpcResult,
  sensitiveText,
} from "../chat/native";
import { notePolicyEvent, notePolicySnapshot, type PolicyFences } from "../chat/session-policy";
import { lastAssistantPreview, noteReply } from "../chat/preview";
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
import { applyRequest, clearRequest, expireStopped } from "../chat/status";
import { idleTurn, onGatewayEvent, onSnapshot, TURN_QUIET_MS, type TurnView } from "../chat/turn";
import {
  applyWorkingEvent,
  bindOwners,
  emptyWorking,
  forceSessionIdle,
  noteSessionRunning,
  sessionOwners,
  workingBotNames,
  type WorkingState,
} from "../chat/working";
import type { ChatFile } from "../files/refs";
import { applyTaskEvent, emptyBoard, parseTodos } from "../tasks/model";
import { logRequestFailure } from "../debug";
import { loadLocale, localeReady, readLocale, storeLocale, type Locale } from "../i18n";
import { useBotActions } from "./useBotActions";
import { useBotSettings } from "./useBotSettings";
import { useDebugLog } from "./useDebugLog";
import { useModels } from "./useModels";
import { botQueueKey, usePromptQueue } from "./usePromptQueue";
import { usePromptScope } from "./usePromptScope";
import { useRoomActions } from "./useRoomActions";
import { useSessionHistory, type OpenStoredRow } from "./useSessionHistory";
import { useTaskActions } from "./useTaskActions";
import { phoneApp } from "./phone-nav";
import { HermesClient } from "../protocol/client";
import { explainFailure, FeatureError, type Failure } from "../protocol/failure";
import { shouldRedial, type LinkStatus } from "../chat/connection";
import { shouldReleaseQueue } from "../chat/queue";
import {
  indicatorAfterSnapshot,
  snapshotGeneration,
  snapshotItems,
  snapshotRunning,
  type SessionSnapshot,
} from "../chat/session";
import {
  expirePrompt,
  mergePrompts,
  rememberPrompt,
  settlePrompt,
  upsertPrompt,
  type ShownPrompt,
} from "../chat/clarify";
import { openEventStore, sessionListAffects } from "../chat/store";
import { useChatPreviews } from "./useChatPreviews";
import { useCompletion } from "./useCompletion";
import { useConnection } from "./useConnection";
import { useSend, type SendMessage } from "./useSend";
import { useTaskBoard } from "./useTaskBoard";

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

/** Least time between two quiet re-reads of the bot list (on focus or visibility). */
const PROFILE_SYNC_GAP_MS = 5_000;

/** Everything `useChat` gives the screens. */
export type Chat = ReturnType<typeof useChat>;

export function useChat() {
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
  const [locale, setLocaleState] = useState<Locale>(() => readLocale());
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  const [actionError, setActionError] = useState("");
  const { debugEnabled, debugPath, setDebug, prepareBoot } = useDebugLog();
  // The callbacks below are declared further down; the link calls them after this render.
  const link = useConnection({
    createClient: () => createClient(),
    afterAttach: (client) => afterAttach(client),
    onLinkLost: () => {
      releaseQueueRef.current = false;
      pending.park(turnRef.current.streaming);
    },
    onDial: () => setIndicator(freshIndicator()),
    beforeLeave: () => declineOpenSecrets(),
    onLogout: () => clearGatewayState(),
    prepareBoot,
    noteAction: (method, error) => noteAction(method, error),
  });
  const {
    clientRef,
    credentialsRef,
    stoppedRef,
    pendingNews,
    liveMarks,
    reconnect,
    ...connection
  } = link;
  const { phase, status, serverUrl } = connection;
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
  const promptsRef = useRef(prompts);
  const sendRef = useRef<SendMessage>(async () => false);
  const pending = usePromptQueue(sendRef, sendingRef);
  /** Open another conversation's queue. The one being left keeps its own. */
  const switchQueue = useCallback((key: string) => {
    releaseQueueRef.current = false;
    pending.park(turnRef.current.streaming);
    pending.select(key);
  }, []);
  promptsRef.current = prompts;
  const [streaming, setStreaming] = useState(false);
  const [working, setWorking] = useState<WorkingState>(emptyWorking);
  // A new page on the phone opens on the bots list. That page exists only after
  // a cold start: the app had been closed, so this context did not. Returning
  // to a page that is still alive keeps whatever screen was showing. Resume and
  // visibility do not read this again, and it is not stored.
  const [drawerOpen, setDrawerOpen] = useState(() => phoneApp());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [indicator, setIndicator] = useState<IndicatorHold>(() => freshIndicator());
  const live = indicator.activity;
  /** The message a retry sends again, and the chat it failed in. */
  const lastPromptRef = useRef<{ sessionId: string; text: string } | null>(null);
  const [sessionListEpoch, setSessionListEpoch] = useState(0);
  const [chatLookupFailed, setChatLookupFailed] = useState(false);
  const [viewingStored, setViewingStored] = useState(false);
  const [storedTitle, setStoredTitle] = useState("");
  const viewingStoredRef = useRef(false);
  const storedRowRef = useRef<OpenStoredRow | null>(null);
  const reopenStoredRef = useRef<(client: HermesClient) => Promise<boolean>>(async () => false);
  const botChatIds = useRef<Record<string, string>>({});
  const [cards, setCards] = useState<Record<string, ChatFile[]>>({});
  const {
    botPreviews,
    setBotPreviews,
    previewsRef,
    roomPreviews,
    setRoomPreviews,
    gatewayNews,
    dismissGatewayNews,
    clearPreviews,
    rememberRoomLine,
    settleNews,
    refreshBotPreviews,
    refreshRoomPreviews,
  } = useChatPreviews({
    profileRef,
    surfaceRef,
    roomRef,
    pendingNews,
    liveMarks,
    setWorking,
  });
  const { shownPrompts, promptHere, promptKey, ackPrompt } = usePromptScope({
    clientRef,
    surfaceRef,
    sessionRef,
    roomRef,
    previewsRef,
    promptsRef,
    prompts,
    surface,
    sessionId,
    previews: botPreviews,
  });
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
      if (release) pending.releaseNext();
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

  /** The last language picked. A slower load of an earlier pick must not replace it. */
  const pickedLocaleRef = useRef<Locale | null>(null);
  const setLocale = useCallback((next: Locale) => {
    pickedLocaleRef.current = next;
    const apply = () => {
      if (pickedLocaleRef.current !== next) return;
      storeLocale(next);
      setLocaleState(next);
    };
    if (localeReady(next)) apply();
    // A catalog that cannot load leaves the app in the language it is in.
    else void loadLocale(next).then(apply, () => undefined);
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
    pending.resume(running);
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
    const gone = () => roomRef.current !== id || surfaceRef.current !== "room";
    const log = await readRoomLog(
      (params) => client.request("groups.log", params),
      id,
      since,
      gone,
    );
    if (gone()) return;
    setRoomEvents((current) => {
      const base = since === 0 ? current.filter((event) => event.pending) : current;
      return mergeRoomEvents(base, log.events);
    });
    roomCursorRef.current = Math.max(roomCursorRef.current, log.cursor);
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

  const {
    board,
    setBoard,
    ownedSessions,
    setOwnedSessions,
    tasksOpen,
    setTasksOpen,
    closeTasks,
    taskProfile,
    taskProfileRef,
    followProfile,
    focusTaskProfile,
    profileSessionsRef,
    busyRef,
    loadCron,
    loadRoster,
    refreshPanel,
  } = useTaskBoard({
    clientRef,
    credentialsRef,
    profileRef,
    profilesRef,
    surfaceRef,
    roomRef,
    roomsRef,
    ownersRef,
    phase,
    profileCount: profiles.length,
    serverUrl,
    setWorking,
    sessionForProfile,
  });

  const openProfileChat = useCallback(
    async (client: HermesClient, name: string) => {
      const generation = ++switchGen.current;
      switchQueue(botQueueKey(name));
      surfaceRef.current = "bot";
      setSurface("bot");
      roomRef.current = null;
      setRoomId(null);
      profileRef.current = name;
      setProfile(name);
      transcriptOwner.current = null;
      // An open request of another chat waits there: coming back shows it again.
      setPrompts((current) => current.filter((prompt) => prompt.status === "open"));
      setStreaming(false);
      setIndicator(freshIndicator());
      setBoard((current) => ({ ...current, jobs: [], subagents: [], processes: [] }));
      setOwnedSessions([]);
      followProfile(name);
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
      storedRowRef.current = null;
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

  /** `keepOpen` is a reconnect: what is on screen stays open. */
  const loadProfiles = useCallback(
    async (client: HermesClient, keepOpen = false) => {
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
      const same = rows.find((row) => row.name === profileRef.current)?.name;
      if (keepOpen && surfaceRef.current === "room" && roomRef.current) return;
      if (keepOpen && same && (await reopenStoredRef.current(client))) return;
      await openProfileChat(client, same ?? rows[0]?.name ?? "default");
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
          return listed;
        }
        setRooms([]);
      } catch (error) {
        logRequestFailure("groups.capabilities", error);
        setRoomsSupport(roomSupport([]));
        setRoomsEnabledFlag(false);
        setRooms([]);
      }
      return [];
    },
    [refreshRoomList, refreshRoomPreviews],
  );

  /** The client with the chat's event handlers on it; useConnection makes it once. */
  const createClient = useCallback(() => {
    const client = new HermesClient();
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
      cronChanged: refreshPanel,
      sessionsChanged: (event) => {
        if (sessionListAffects(event, profileRef.current)) setSessionListEpoch((n) => n + 1);
      },
      task: (event) => {
        busyRef.current = true;
        setBoard((current) =>
          applyTaskEvent(current, event, sessionRef.current, profileSessionsRef.current),
        );
        refreshPanel();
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
        const cancelled = promptsRef.current.find((item) => String(item.request.id) === String(id));
        setWaiting((current) => removeWaiting(current, id));
        setPrompts((current) => {
          const next = expirePrompt(current, id);
          const prompt = next.find((item) => String(item.request.id) === String(id));
          rememberPrompt(settledRef.current, promptKey(prompt), prompt);
          return next;
        });
        if (cancelled && !promptHere(cancelled)) return;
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
        if (shouldReleaseQueue(wasStreaming, view.streaming, pending.size())) {
          pending.releaseNext();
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
      if (!promptHere({ request, status: "open", locked: {} })) return;
      setIndicator((state) =>
        reduceIndicator(state, {
          type: "working",
          activity: applyRequest(state.activity, request.method, Date.now()),
          now: Date.now(),
        }),
      );
    });
    return client;
  }, [applySnapshot, loadRoomLog, refreshPanel, refreshRoomList, refreshRoomPreviews]);

  const afterAttach = useCallback(
    async (client: HermesClient) => {
      try {
        await loadProfiles(client, true);
      } catch (error) {
        noteAction(error instanceof FeatureError ? error.method : "profiles.list", error);
      }
      const listed = await loadRoomsCapability(client);
      const open = roomRef.current;
      if (surfaceRef.current !== "room" || !open) return;
      try {
        if (listed.some((room) => room.room_id === open))
          await loadRoomLog(client, open, roomCursorRef.current);
        else await openProfileChat(client, profileRef.current);
      } catch (error) {
        noteAction("groups.log", error);
      }
    },
    [loadProfiles, loadRoomLog, loadRoomsCapability, noteAction, openProfileChat],
  );

  const lastProfileSyncRef = useRef(0);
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
    if (surface !== "bot" || !profile || historyPending || !sessionId) return;
    if (!viewingStoredRef.current) historyCache.current.set(`bot:${profile}`, items);
    historyCache.current.set(sessionId, items);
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
      switchQueue("");
      surfaceRef.current = "room";
      setSurface("room");
      roomRef.current = id;
      setRoomId(id);
      roomCursorRef.current = 0;
      sessionRef.current = null;
      setSessionId(null);
      setPrompts((current) =>
        mergePrompts(
          current.filter((prompt) => prompt.status === "open"),
          settledRef.current.get(id) ?? [],
        ),
      );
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
    onProfileRenamed: pending.renameBot,
    refreshBotPreviews,
    refreshRoomList,
    loadProfiles,
  });

  const {
    createRoom,
    renameRoom,
    disbandRoom,
    roomAct,
    loadRoomContext,
    saveRoomContext,
    updateRoomMembers,
    listPeerBots,
    invitePeer,
  } = useRoomActions({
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

  const { send, interrupt, retryLive } = useSend({
    clientRef,
    profileRef,
    surfaceRef,
    sessionRef,
    roomRef,
    roomsRef,
    turnRef,
    lastEventAtRef,
    lastPromptRef,
    sendingRef,
    sendRef,
    busyRef,
    pending,
    locale,
    setItems,
    setRoomEvents,
    setCards,
    setBoard,
    setStreaming,
    setWorking,
    setIndicator,
    setActionError,
    noteAction,
    sessionForProfile,
  });

  const answer = useCallback(
    (id: string | number, result: unknown) => {
      const prompt = promptsRef.current.find((item) => String(item.request.id) === String(id));
      const secret = sensitiveText(result);
      const sent = clientRef.current?.answer(id, rpcResult(result));
      setWaiting((current) => removeWaiting(current, id));
      setIndicator((state) => afterRequest(state, clearRequest(state.activity), Date.now()));
      setPrompts((current) => {
        const next = settlePrompt(current, id, result);
        const settled = next.find((item) => String(item.request.id) === String(id));
        rememberPrompt(settledRef.current, promptKey(settled), settled);
        return next;
      });
      if (sent) {
        void sent.catch((error) =>
          noteAction(`${prompt?.request.method ?? "prompt"}.respond`, error),
        );
        return;
      }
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

  /** Decline an open vault or secret window so the gateway left behind is not kept waiting. */
  const declineOpenSecrets = useCallback(() => {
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
  }, []);

  /** What the chat holds of the gateway, dropped on sign-out or for another account. */
  const clearGatewayState = useCallback(() => {
    pending.clear();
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
    closeTasks();
    sessionRef.current = null;
    setSessionId(null);
    roomRef.current = null;
    setRoomId(null);
    // An opening still on its way belongs to the account that left.
    switchGen.current += 1;
    profileRef.current = "default";
    setProfile("default");
    turnRef.current = idleTurn();
    releaseQueueRef.current = false;
    transcriptOwner.current = null;
    viewingStoredRef.current = false;
    storedRowRef.current = null;
    setViewingStored(false);
    setStoredTitle("");
    setChatLookupFailed(false);
    setHistoryPending(false);
    setActionError("");
    setCards({});
    clearPreviews();
    lastPromptRef.current = null;
    botChatIds.current = {};
    historyCache.current.clear();
    roomCache.current.clear();
    settledRef.current.clear();
    fencesRef.current.clear();
  }, []);

  const activeRoom = rooms.find((room) => room.room_id === roomId) ?? null;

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

  const { completeSlash, completePath } = useCompletion({ clientRef, profileRef, sessionRef });

  const {
    retryChat,
    loadHistory,
    changeSession,
    exportSession,
    openStoredSession,
    reopenStored,
    startConversation,
    backToBotChat,
  } = useSessionHistory({
    clientRef,
    profileRef,
    surfaceRef,
    sessionRef,
    viewingStoredRef,
    storedRowRef,
    botChatIds,
    gatewayBase,
    setSessionId,
    setHistoryPending,
    setViewingStored,
    setStoredTitle,
    setChatLookupFailed,
    setActionError,
    applySnapshot,
    switchQueue,
    noteAction,
    openProfileChat,
  });

  reopenStoredRef.current = reopenStored;

  const botSettings = useBotSettings({
    clientRef,
    profileRef,
    gatewayBase,
    setProfiles,
    openProfileChat,
  });

  return {
    ...connection,
    locale,
    setLocale,
    actionError,
    /** Shows a failed action in the conversation's error line. */
    noteAction,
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
    profiles,
    avatarColors,
    profile,
    sessionId,
    sessionListEpoch,
    surface,
    roomsEnabled: roomsEnabledFlag,
    roomsSupport,
    rooms,
    roomId,
    activeRoom,
    roomEvents,
    items,
    historyPending,
    prompts: shownPrompts,
    waiting,
    queue: pending.queue,
    editQueue: pending.edit,
    removeQueue: pending.remove,
    models,
    modelId,
    reasoning,
    fastMode,
    loadModels,
    loadProfileModels,
    applyModel,
    completeSlash,
    roomAct,
    loadRoomContext,
    saveRoomContext,
    updateRoomMembers,
    listPeerBots,
    invitePeer,
    streaming,
    working,
    workingBots: workingBotNames(working),
    drawerOpen,
    setDrawerOpen,
    settingsOpen,
    setSettingsOpen,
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
    ackPrompt,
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
    completePath,
    botPreviews,
    roomPreviews,
    gatewayNews,
    dismissGatewayNews,
    tauri: isTauri(),
  };
}
