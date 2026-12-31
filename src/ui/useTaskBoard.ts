import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { RoomSummary } from "../bots/rooms";
import { applyRoster, type WorkingState } from "../chat/working";
import type { HermesClient } from "../protocol/client";
import { coalesce } from "../tasks/coalesce";
import { fetchCronJobs, readTask, type TaskRead } from "../tasks/load";
import {
  assembleWorking,
  cronResponseScoped,
  emptyBoard,
  mergeProcesses,
  mergeSubagents,
  parseProcesses,
  parseRoster,
  parseSubagents,
  sameRoster,
  selectCronJobs,
  sessionIdsOf,
  PANEL_REFRESH_GAP_MS,
  TASK_PANEL_POLL_MS,
  type TaskBoard,
} from "../tasks/model";
import { readSidePanelOpen } from "./side-panel-state";
import type { ProfileRow, Surface } from "./useChat";
import type { Credentials } from "./useConnection";

export interface TaskBoardDeps {
  clientRef: RefObject<HermesClient | null>;
  credentialsRef: RefObject<Credentials | null>;
  profileRef: RefObject<string>;
  profilesRef: RefObject<ProfileRow[]>;
  surfaceRef: RefObject<Surface>;
  roomRef: RefObject<string | null>;
  roomsRef: RefObject<RoomSummary[]>;
  ownersRef: RefObject<Record<string, string>>;
  phase: string;
  profileCount: number;
  serverUrl: string;
  setWorking: Dispatch<SetStateAction<WorkingState>>;
  sessionForProfile: (name: string) => string | null;
}

/**
 * What the Activity panel shows: subagents, processes, scheduled jobs and
 * whose they are. Reads them while the panel is open and keeps the roster of
 * busy bots current.
 */
export function useTaskBoard(deps: TaskBoardDeps) {
  const {
    clientRef,
    credentialsRef,
    profileRef,
    profilesRef,
    surfaceRef,
    roomRef,
    roomsRef,
    ownersRef,
    phase,
    profileCount,
    serverUrl,
    setWorking,
    sessionForProfile,
  } = deps;
  const [tasksOpen, setTasksOpenState] = useState(readSidePanelOpen);
  const tasksOpenRef = useRef(tasksOpen);
  const [ownedSessions, setOwnedSessions] = useState<string[]>([]);
  const [taskProfile, setTaskProfileState] = useState<string | null>(null);
  const taskProfileRef = useRef<string | null>(null);
  const profileSessionsRef = useRef<Set<string>>(new Set());
  const [board, setBoard] = useState<TaskBoard>(emptyBoard);
  /** A subagent or a background process runs somewhere, so the roster is polled. */
  const busyRef = useRef(false);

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
  }, [phase, tasksOpen, taskProfile, profileCount, loadPanel, loadRoster, sessionForProfile]);

  /**
   * Reload the open Activity panel after an event. A reload takes many requests
   * and a working subagent sends events all the time, so a burst shares one. A
   * closed panel loads nothing: it loads when it opens.
   */
  const panelRefresh = useMemo(
    () =>
      coalesce(async () => {
        const client = clientRef.current;
        if (!client || !tasksOpenRef.current) return;
        const name = taskProfileRef.current || profileRef.current;
        await loadPanel(client, name, sessionForProfile(name));
      }, PANEL_REFRESH_GAP_MS),
    [loadPanel, sessionForProfile],
  );
  useEffect(() => () => panelRefresh.cancel(), [panelRefresh]);
  const refreshPanel = useCallback(() => {
    if (tasksOpenRef.current) panelRefresh.request();
  }, [panelRefresh]);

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

  const closeTasks = useCallback(() => {
    tasksOpenRef.current = false;
    setTasksOpenState(false);
  }, []);

  /** An open panel moves along to the bot whose chat opens. */
  const followProfile = useCallback((name: string) => {
    if (!tasksOpenRef.current) return;
    taskProfileRef.current = name;
    setTaskProfileState(name);
  }, []);

  return {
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
  };
}
