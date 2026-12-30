import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  exportSessionText,
  loadProfileSessions,
  runSessionChange,
  type SessionChange,
  type StoredSession,
} from "../bots/history";
import { botChatRow, createdSessionId, storedView, type SessionSnapshot } from "../chat/session";
import type { HermesClient } from "../protocol/client";
import { FeatureError } from "../protocol/failure";
import { RpcError } from "../protocol/frames";
import type { Surface } from "./useChat";
import { botQueueKey, storedQueueKey } from "./usePromptQueue";

/** The stored conversation on screen and the bot it belongs to. */
export interface OpenStoredRow {
  profile: string;
  row: StoredSession;
}

export interface SessionHistoryDeps {
  clientRef: RefObject<HermesClient | null>;
  profileRef: RefObject<string>;
  surfaceRef: RefObject<Surface>;
  sessionRef: RefObject<string | null>;
  viewingStoredRef: RefObject<boolean>;
  storedRowRef: RefObject<OpenStoredRow | null>;
  botChatIds: RefObject<Record<string, string>>;
  gatewayBase: () => string;
  setSessionId: Dispatch<SetStateAction<string | null>>;
  setHistoryPending: Dispatch<SetStateAction<boolean>>;
  setViewingStored: Dispatch<SetStateAction<boolean>>;
  setStoredTitle: Dispatch<SetStateAction<string>>;
  setChatLookupFailed: Dispatch<SetStateAction<boolean>>;
  setActionError: Dispatch<SetStateAction<string>>;
  applySnapshot: (snapshot: SessionSnapshot) => void;
  switchQueue: (key: string) => void;
  noteAction: (method: string, error: unknown) => void;
  openProfileChat: (client: HermesClient, name: string) => Promise<void>;
}

/**
 * A bot's stored conversations: list, rename, pin, export, open one, start a
 * new one, and return to the bot's own chat.
 */
export function useSessionHistory(deps: SessionHistoryDeps) {
  const {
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
  } = deps;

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
    async (query: string, profile?: string) => {
      return loadProfileSessions(
        clientRef.current,
        gatewayBase(),
        profile ?? profileRef.current,
        query,
      );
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

  const resumeStored = useCallback(
    async (client: HermesClient, row: StoredSession) => {
      const name = profileRef.current;
      const snapshot = await client.request<SessionSnapshot>("session.resume", {
        profile: name,
        session_id: row.id,
      });
      if (profileRef.current !== name || surfaceRef.current !== "bot") return;
      switchQueue(row.botChat ? botQueueKey(name) : storedQueueKey(row.id));
      sessionRef.current = row.id;
      setSessionId(row.id);
      if (row.botChat) botChatIds.current[name] = row.id;
      storedRowRef.current = row.botChat ? null : { profile: name, row };
      applySnapshot(snapshot);
      const view = storedView(row);
      setViewingStored(view.viewingStored);
      setStoredTitle(view.title);
      setHistoryPending(false);
      setChatLookupFailed(false);
      setActionError("");
    },
    [applySnapshot],
  );

  const openStoredSession = useCallback(
    async (row: StoredSession) => {
      const client = clientRef.current;
      if (!client) return;
      setHistoryPending(true);
      viewingStoredRef.current = !row.botChat;
      try {
        await resumeStored(client, row);
      } catch (error) {
        viewingStoredRef.current = false;
        setHistoryPending(false);
        noteAction("session.resume", error);
      }
    },
    [noteAction, resumeStored],
  );

  /**
   * After a reconnect: resume the stored conversation that was on screen. False
   * means there is none, or the gateway no longer has it.
   */
  const reopenStored = useCallback(
    async (client: HermesClient): Promise<boolean> => {
      const open = storedRowRef.current;
      if (surfaceRef.current !== "bot" || !viewingStoredRef.current) return false;
      if (!open || open.profile !== profileRef.current) return false;
      try {
        await resumeStored(client, open.row);
        return true;
      } catch (error) {
        // Only the gateway's own answer rules the chat out. A link that drops
        // again keeps it for the next attempt.
        if (!(error instanceof RpcError)) throw error;
        return false;
      }
    },
    [resumeStored],
  );

  const startConversation = useCallback(
    async (title: string) => {
      const client = clientRef.current;
      if (!client) throw new Error("offline");
      const name = profileRef.current;
      const label = title.trim();
      const created = await client.request<SessionSnapshot & { stored_session_id?: string }>(
        "session.create",
        {
          profile: name,
          title: label,
          source: "gui",
        },
      );
      if (profileRef.current !== name || surfaceRef.current !== "bot") return;
      const id = createdSessionId(created);
      if (!id) throw new FeatureError("session.create", new Error("no session id"));
      const storedId = created.stored_session_id || id;
      switchQueue(storedQueueKey(storedId));
      storedRowRef.current = {
        profile: name,
        row: {
          id: storedId,
          title: label,
          preview: "",
          pinned: false,
          archived: false,
          botChat: false,
        },
      };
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
      await openStoredSession(botChatRow(id));
      return;
    }
    if (!client) return;
    try {
      await openProfileChat(client, name);
    } catch (error) {
      noteAction("session.list", error);
    }
  }, [noteAction, openProfileChat, openStoredSession]);

  return {
    retryChat,
    loadHistory,
    changeSession,
    exportSession,
    openStoredSession,
    reopenStored,
    startConversation,
    backToBotChat,
  };
}
