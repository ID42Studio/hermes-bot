import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import type { RoomLogEvent, RoomSummary } from "../bots/rooms";
import {
  lastAssistantPreview,
  previewText,
  roomPreview,
  type PreviewEntry,
  type RoomPreview,
} from "../chat/preview";
import { adoptListedSession, type ListedSession, type WorkingState } from "../chat/working";
import { logRequestFailure } from "../debug";
import { botMark, changedSince, roomMark, type GatewayMarks } from "../gateway-news";
import type { HermesClient } from "../protocol/client";
import type { ProfileRow, Surface } from "./useChat";

export interface ChatPreviewDeps {
  profileRef: RefObject<string>;
  surfaceRef: RefObject<Surface>;
  roomRef: RefObject<string | null>;
  pendingNews: RefObject<Partial<GatewayMarks> | null>;
  liveMarks: RefObject<GatewayMarks>;
  setWorking: Dispatch<SetStateAction<WorkingState>>;
}

/**
 * The last line of each bot chat and room in the list, whether it is unread,
 * and which chats moved while another gateway was open.
 */
export function useChatPreviews(deps: ChatPreviewDeps) {
  const { profileRef, surfaceRef, roomRef, pendingNews, liveMarks, setWorking } = deps;
  /** Chats that moved while another gateway was open. */
  const [gatewayNews, setGatewayNews] = useState<{ bots: string[]; rooms: string[] }>({
    bots: [],
    rooms: [],
  });
  const [botPreviews, setBotPreviews] = useState<Record<string, PreviewEntry>>({});
  const previewsRef = useRef(botPreviews);
  previewsRef.current = botPreviews;
  const [roomPreviews, setRoomPreviews] = useState<
    Record<string, RoomPreview & { unread: boolean }>
  >({});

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

  const dismissGatewayNews = useCallback(() => setGatewayNews({ bots: [], rooms: [] }), []);

  const clearPreviews = useCallback(() => {
    setBotPreviews({});
    setRoomPreviews({});
    setGatewayNews({ bots: [], rooms: [] });
  }, []);

  return {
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
  };
}
