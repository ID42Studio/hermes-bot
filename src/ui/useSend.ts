import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import { outgoingText, type ComposerDraft } from "../attach/model";
import { stageBot, stageRoom, stageRoomMembers } from "../attach/stage";
import {
  mergeRoomEvents,
  roomSendParams,
  type RoomLogEvent,
  type RoomSummary,
} from "../bots/rooms";
import { reduceIndicator, type IndicatorHold } from "../chat/indicator";
import { classifySlash, type SendMode } from "../chat/native";
import { withSentMessage, type TimelineItem } from "../chat/reduce";
import { interruptGeneration, rosterWithout, type SessionSnapshot } from "../chat/session";
import { emptyWork, errorActivity, stoppedActivity, thinkingActivity } from "../chat/status";
import {
  interruptParams,
  isStaleGeneration,
  onUserSend,
  onUserStop,
  type TurnView,
} from "../chat/turn";
import { beginTurn, failSession, stopTurn, type WorkingState } from "../chat/working";
import type { ChatFile } from "../files/refs";
import { translate, type Locale } from "../i18n";
import type { HermesClient } from "../protocol/client";
import type { TaskBoard } from "../tasks/model";
import type { Surface } from "./useChat";
import type { usePromptQueue } from "./usePromptQueue";

type SetState<T> = Dispatch<SetStateAction<T>>;
export type SendMessage = (
  text: string,
  drafts?: ComposerDraft[],
  mode?: SendMode,
) => Promise<boolean>;

export interface SendDeps {
  clientRef: RefObject<HermesClient | null>;
  profileRef: RefObject<string>;
  surfaceRef: RefObject<Surface>;
  sessionRef: RefObject<string | null>;
  roomRef: RefObject<string | null>;
  roomsRef: RefObject<RoomSummary[]>;
  turnRef: RefObject<TurnView>;
  lastEventAtRef: RefObject<number>;
  /** The message a retry sends again, and the chat it failed in. */
  lastPromptRef: RefObject<{ sessionId: string; text: string } | null>;
  sendingRef: RefObject<boolean>;
  /** The newest `send`, for the queue, which is made before it. */
  sendRef: RefObject<SendMessage>;
  busyRef: RefObject<boolean>;
  pending: ReturnType<typeof usePromptQueue>;
  locale: Locale;
  setItems: SetState<TimelineItem[]>;
  setRoomEvents: SetState<RoomLogEvent[]>;
  setCards: SetState<Record<string, ChatFile[]>>;
  setBoard: SetState<TaskBoard>;
  setStreaming: SetState<boolean>;
  setWorking: SetState<WorkingState>;
  setIndicator: SetState<IndicatorHold>;
  setActionError: SetState<string>;
  noteAction: (method: string, error: unknown) => void;
  sessionForProfile: (name: string) => string | null;
}

/** Sends a message to the open bot or room, stops the turn, and sends a failed one again. */
export function useSend(deps: SendDeps) {
  const {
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
  } = deps;
  const interruptRef = useRef<() => Promise<void>>(async () => {});

  const send = useCallback(
    async (
      text: string,
      drafts: ComposerDraft[] = [],
      mode: SendMode = "send",
    ): Promise<boolean> => {
      const client = clientRef.current;
      const trimmed = text.trim();
      const routed = mode === "send" ? classifySlash(trimmed) : { mode, text: trimmed };
      // Only a plain send carries attachments. The composer gets them back.
      if (
        surfaceRef.current === "bot" &&
        drafts.length > 0 &&
        routed.mode !== "send" &&
        routed.mode !== "stop-send"
      ) {
        setActionError(translate(locale, "attach.sendOnly"));
        return false;
      }
      // A room has no single turn to wait for, so the message goes out at once.
      if (routed.mode === "queue" && surfaceRef.current === "bot") {
        if (!routed.text) return false;
        pending.enqueue(routed.text);
        return true;
      }
      if (routed.mode === "stop-send") {
        const from = sessionRef.current;
        await interruptRef.current();
        // Another chat opened meanwhile: the message is not for that one.
        if (sessionRef.current !== from) return false;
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
            // Another chat may have opened while the files went up.
            const here = () => surfaceRef.current === "room" && roomRef.current === id;
            const pendingLine = (current: RoomLogEvent[]): RoomLogEvent[] => [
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
            ];
            if (here()) setRoomEvents(pendingLine);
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
            if (sent.event && here())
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
        const owner = profileRef.current;
        // Another chat can open while this one's message is still on its way.
        // The message goes on to its own chat and leaves the open one alone.
        const here = () =>
          surfaceRef.current === "bot" && sessionRef.current === id && profileRef.current === owner;
        lastPromptRef.current = null;
        try {
          const staged = await stageBot(
            (method, params) => client.request(method, params),
            owner,
            id,
            drafts,
          );
          const body = outgoingText(trimmed, staged.notes);
          if (!body) return false;
          setWorking((current) => beginTurn(current, id, owner));
          if (here()) {
            lastPromptRef.current = { sessionId: id, text: body };
            setItems((current) => withSentMessage(current, body, staged.files));
            turnRef.current = onUserSend(turnRef.current);
            lastEventAtRef.current = Date.now();
            setStreaming(true);
            setIndicator((state) =>
              reduceIndicator(state, {
                type: "working",
                activity: thinkingActivity(Date.now(), state.activity.work),
                now: Date.now(),
              }),
            );
          }
          await client.submitPrompt({ profile: owner, session_id: id, text: body });
          setActionError("");
          return true;
        } catch (error) {
          setWorking((current) => failSession(current, id, owner));
          if (here()) {
            setStreaming(false);
            // Nothing to send again when an attachment failed before the message.
            const retry = lastPromptRef.current !== null;
            setIndicator((state) =>
              reduceIndicator(state, {
                type: "terminal",
                end: "error",
                activity: errorActivity(Date.now(), emptyWork(), retry),
                now: Date.now(),
              }),
            );
          }
          noteAction("prompt.submit", error);
          return false;
        }
      } finally {
        sendingRef.current = false;
        pending.sendSettled(turnRef.current.streaming);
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
    const prompt = lastPromptRef.current;
    if (!prompt || prompt.sessionId !== sessionRef.current) return false;
    return sendRef.current(prompt.text, [], "send");
  }, []);

  return { send, interrupt, retryLive };
}
