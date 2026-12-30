import { apiBase } from "../protocol/relay";
import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import { hermesBotMeta } from "../bots/avatar";
import { saveHermesColor, type ColorSaveOutcome } from "../bots/avatar-sync";
import { renameAvatarColor, writeAvatarColor, type ColorBook } from "../bots/colors";
import { RenameError } from "../bots/edit-dialog";
import { createProfile, listProfiles } from "../bots/create";
import { saveBotGroup } from "../bots/groups";
import { profileIdProblem } from "../bots/names";
import { renameProfileOnServer } from "../bridge/link";
import type { PreviewEntry } from "../chat/preview";
import { logRequestFailure } from "../debug";
import type { HermesClient } from "../protocol/client";
import type { NewBotInput, ProfileRow } from "./useChat";

export interface BotActionDeps {
  clientRef: RefObject<HermesClient | null>;
  credentialsRef: RefObject<{ serverUrl: string } | null>;
  profilesRef: RefObject<ProfileRow[]>;
  profileRef: RefObject<string>;
  serverUrl: string;
  setAvatarColors: Dispatch<SetStateAction<ColorBook>>;
  setProfiles: Dispatch<SetStateAction<ProfileRow[]>>;
  setBotPreviews: Dispatch<SetStateAction<Record<string, PreviewEntry>>>;
  setActionError: Dispatch<SetStateAction<string>>;
  setDrawerOpen: Dispatch<SetStateAction<boolean>>;
  noteAction: (method: string, error: unknown) => void;
  openProfileChat: (client: HermesClient, name: string) => Promise<void>;
  onProfileRenamed: (from: string, to: string) => void;
  refreshBotPreviews: (client: HermesClient, rows: ProfileRow[]) => Promise<void>;
  refreshRoomList: (client: HermesClient) => Promise<unknown>;
  loadProfiles: (client: HermesClient) => Promise<unknown>;
}

/** Create, edit and regroup bots: the profile calls behind the bot dialogs. */
export function useBotActions(deps: BotActionDeps) {
  const {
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
  } = deps;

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
        // A lost reply is checked against the profile list (see createProfile), so a
        // bot the gateway did create is shown and opened instead of reported as failed.
        await createProfile<ProfileRow>(client, {
          name,
          description: input.description.trim(),
          ...(input.soul.trim() ? { soul: input.soul } : {}),
          share_auth: true,
        });
      } catch (error) {
        // The dialog shows this error next to its form. Keep it out of the chat banner,
        // which belongs to the open conversation.
        logRequestFailure("profiles.create", error);
        try {
          const rows = await listProfiles<ProfileRow>(client);
          if (rows.length > 0) setProfiles(rows);
        } catch {
          // The list is read again when the window comes back into view.
        }
        throw error;
      }
      try {
        if (/^#[0-9a-f]{6}$/i.test(input.color)) {
          await pushAvatarColor(
            client,
            apiBase(credentialsRef.current?.serverUrl || serverUrl),
            name,
            input.color,
          );
        }
        const rows = await listProfiles<ProfileRow>(client);
        setProfiles(rows);
        void refreshBotPreviews(client, rows);
        await openProfileChat(client, name);
        setDrawerOpen(false);
      } catch (error) {
        // The bot exists. Show it even if opening its chat failed.
        logRequestFailure("profiles.list", error);
        void loadProfiles(client).catch(() => undefined);
      }
    },
    [loadProfiles, openProfileChat, refreshBotPreviews, serverUrl],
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
      // Colors are kept per gateway (see colorFor).
      const server = apiBase(credentialsRef.current?.serverUrl || serverUrl);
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
        deps.onProfileRenamed(name, nextName);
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

  return { createBot, updateBot, moveBotToGroup };
}
