import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { roomMember, type RoomLogEvent } from "../bots/rooms";
import type { HermesClient } from "../protocol/client";
import type { ProfileRow, Surface } from "./useChat";

export interface RoomActionDeps {
  clientRef: RefObject<HermesClient | null>;
  roomRef: RefObject<string | null>;
  surfaceRef: RefObject<Surface>;
  profileRef: RefObject<string>;
  profiles: ProfileRow[];
  setRoomId: Dispatch<SetStateAction<string | null>>;
  setRoomEvents: Dispatch<SetStateAction<RoomLogEvent[]>>;
  setSurface: Dispatch<SetStateAction<Surface>>;
  setActionError: Dispatch<SetStateAction<string>>;
  noteAction: (method: string, error: unknown) => void;
  openProfileChat: (client: HermesClient, name: string) => Promise<void>;
  refreshRoomList: (client: HermesClient) => Promise<unknown>;
  selectRoom: (id: string) => Promise<void>;
}

/** Create, rename and disband rooms, and run a room menu action. */
export function useRoomActions(deps: RoomActionDeps) {
  const {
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
  } = deps;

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

  return { createRoom, renameRoom, disbandRoom, roomAct };
}
