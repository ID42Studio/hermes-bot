import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  peerInviteParams,
  peerMember,
  peerRegisterParams,
  roomContext,
  roomContextParams,
  roomLink,
  roomMember,
  rosterRow,
  type RoomContext,
  type RoomLogEvent,
  type RoomMember,
  type RoomSummary,
} from "../bots/rooms";
import { sideCall } from "../bridge/link";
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

/** Thrown when the other gateway cannot lend a bot; `reason` is its `room_link.reason`. */
export class RoomLinkError extends Error {
  constructor(readonly reason: string) {
    super(reason || "room_link_unavailable");
    this.name = "RoomLinkError";
  }
}

/** A bot another gateway serves, as the invite picker lists it. */
export interface PeerBot {
  name: string;
  label: string;
}

async function roomState(client: HermesClient, id: string) {
  const state = await client.request<{ room?: RoomSummary; context?: unknown }>("groups.state", {
    room_id: id,
  });
  if (!state.room) throw new Error("groups.state returned no room");
  return state;
}

/** Create, rename and disband rooms, edit who is in one, and run a room menu action. */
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

  /** The room's purpose, notes and who answers, as the gateway keeps them now. */
  const loadRoomContext = useCallback(async (id: string): Promise<RoomContext> => {
    const client = clientRef.current;
    if (!client) throw new Error("gateway not connected");
    return roomContext((await roomState(client, id)).context);
  }, []);

  const saveRoomContext = useCallback(
    async (id: string, context: RoomContext) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        await client.request("groups.context", {
          room_id: id,
          ...roomContextParams(context, crypto.randomUUID()),
        });
        setActionError("");
      } catch (error) {
        noteAction("groups.context", error);
        throw error;
      }
    },
    [noteAction],
  );

  /** The room as it is now: the list may be a revision behind the roster edit it fences. */
  const freshRoom = useCallback(async (id: string): Promise<RoomSummary> => {
    const client = clientRef.current;
    if (!client) throw new Error("gateway not connected");
    return (await roomState(client, id)).room!;
  }, []);

  const replaceMembers = useCallback(
    async (client: HermesClient, room: RoomSummary, members: RoomMember[]) => {
      const result = await client.request<{ room?: RoomSummary }>("groups.members.update", {
        room_id: room.room_id,
        event_id: crypto.randomUUID(),
        expected_revision: room.revision ?? 0,
        members: members.map(rosterRow),
      });
      return result.room ?? (await freshRoom(room.room_id));
    },
    [freshRoom],
  );

  /** Save the roster an edit left: the members kept, then the bots added. */
  const updateRoomMembers = useCallback(
    async (id: string, members: RoomMember[]) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        await replaceMembers(client, await freshRoom(id), members);
        await refreshRoomList(client);
        setActionError("");
      } catch (error) {
        noteAction("groups.members.update", error);
        throw error;
      }
    },
    [freshRoom, noteAction, refreshRoomList, replaceMembers],
  );

  /** The bots another gateway of this host serves, asked on a socket of their own. */
  const listPeerBots = useCallback(async (route: string): Promise<PeerBot[]> => {
    const listed = await sideCall<{ profiles?: ProfileRow[] }>(route, "profiles.list", {
      include_sessions: false,
    });
    return (listed.profiles ?? [])
      .filter((row) => typeof row?.name === "string" && row.name)
      .map((row) => ({ name: row.name, label: roomMember(row).display_name }));
  }, []);

  /**
   * Seat a bot of another gateway on this host. Its gateway lends it, this one
   * binds it: pin the seat to the catalog that gateway reports, ask it for a
   * grant scoped to this room and seat, then register that grant here. A grant
   * that never binds leaves no seat behind: the roster goes back as it was.
   */
  const invitePeer = useCallback(
    async (id: string, bot: { route: string; gateway: string; profile: string; label: string }) => {
      const client = clientRef.current;
      if (!client) return;
      let step = "groups.capabilities";
      try {
        const caps = await sideCall<{ methods?: unknown; room_link?: unknown }>(
          bot.route,
          "groups.capabilities",
          { profile: bot.profile },
        );
        const methods = Array.isArray(caps.methods) ? caps.methods : [];
        if (!methods.includes("groups.peer.invite")) throw new RoomLinkError("invite_unsupported");
        const link = roomLink(caps.room_link);
        if (!link.enabled || !link.catalog) throw new RoomLinkError(link.reason);
        const before = await freshRoom(id);
        const member = peerMember(before.members, {
          gateway: bot.gateway,
          profile: bot.profile,
          label: bot.label,
          catalog: link.catalog,
        });
        step = "groups.members.update";
        const seated = await replaceMembers(client, before, [...before.members, member]);
        try {
          step = "groups.peer.invite";
          const invitation = await sideCall(
            bot.route,
            "groups.peer.invite",
            peerInviteParams(seated, member),
          );
          step = "groups.peer.register";
          await client.request("groups.peer.register", peerRegisterParams(id, member, invitation));
        } catch (error) {
          await replaceMembers(
            client,
            await freshRoom(id),
            seated.members.filter((row) => row.member_id !== member.member_id),
          ).catch(() => undefined);
          throw error;
        }
        await refreshRoomList(client);
        setActionError("");
      } catch (error) {
        if (!(error instanceof RoomLinkError)) noteAction(step, error);
        await refreshRoomList(client).catch(() => undefined);
        throw error;
      }
    },
    [freshRoom, noteAction, refreshRoomList, replaceMembers],
  );

  return {
    createRoom,
    renameRoom,
    disbandRoom,
    roomAct,
    loadRoomContext,
    saveRoomContext,
    updateRoomMembers,
    listPeerBots,
    invitePeer,
  };
}
