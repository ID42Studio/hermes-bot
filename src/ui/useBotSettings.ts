import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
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
import type { HermesClient } from "../protocol/client";
import type { ProfileRow } from "./useChat";

export interface BotSettingsDeps {
  clientRef: RefObject<HermesClient | null>;
  profileRef: RefObject<string>;
  gatewayBase: () => string;
  setProfiles: Dispatch<SetStateAction<ProfileRow[]>>;
  openProfileChat: (client: HermesClient, name: string) => Promise<void>;
}

/** The Edit bot dialog's calls: skills, tools, MCP, soul, model, duplicate and delete. */
export function useBotSettings(deps: BotSettingsDeps) {
  const { clientRef, profileRef, gatewayBase, setProfiles, openProfileChat } = deps;
  return {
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
  };
}
