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
import {
  addMcpServer,
  cancelMcpOAuth,
  listMcpServers,
  readMcpOAuth,
  removeMcpServer,
  startMcpOAuth,
} from "../bots/mcp";
import type { McpApi } from "./mcp-servers";
import type { KeysApi } from "./keys-section";
import { listKeys, removeKey, saveKey } from "../keys/keys";
import type { ActionProvidersApi } from "./action-providers";
import { loadActionConfig, saveActionKeys, selectActionProvider } from "../bots/toolset-config";
import { createProfile, listProfiles } from "../bots/create";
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
    /** One bot's MCP calls for the Edit bot dialog. */
    mcpApi: useCallback(
      (profile: string): McpApi => ({
        list: () => listMcpServers(gatewayBase(), profile),
        toggle: (server, enabled) => setMcpEnabled(gatewayBase(), profile, server, enabled),
        test: (server) => testMcpServer(gatewayBase(), profile, server),
        add: (body) => addMcpServer(gatewayBase(), profile, body),
        remove: (server) => removeMcpServer(gatewayBase(), profile, server),
        startAuth: (server) => startMcpOAuth(gatewayBase(), profile, server),
        readAuth: (flowId) => readMcpOAuth(gatewayBase(), profile, flowId),
        cancelAuth: (flowId) => cancelMcpOAuth(gatewayBase(), profile, flowId),
      }),
      [gatewayBase],
    ),
    /** One bot's key calls for Edit bot > Access > Keys. */
    keysApi: useCallback(
      (profile: string): KeysApi => ({
        list: () => listKeys(gatewayBase(), profile),
        save: (key, value) => saveKey(gatewayBase(), profile, key, value),
        remove: (key) => removeKey(gatewayBase(), profile, key),
      }),
      [gatewayBase],
    ),
    /** One bot's action providers for Edit bot > Tools. */
    providersApi: useCallback(
      (profile: string): ActionProvidersApi => ({
        load: (toolset) => loadActionConfig(gatewayBase(), profile, toolset),
        select: (toolset, provider) =>
          selectActionProvider(gatewayBase(), profile, toolset, provider),
        saveKeys: (toolset, values) => saveActionKeys(gatewayBase(), profile, toolset, values),
      }),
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
        const target = name.trim().toLowerCase();
        try {
          await createProfile<ProfileRow>(client, {
            name: target,
            clone_from: source,
            share_auth: true,
          });
        } catch (error) {
          try {
            setProfiles(await listProfiles<ProfileRow>(client));
          } catch {
            // The list is read again when the window comes back into view.
          }
          throw error;
        }
        setProfiles(await listProfiles<ProfileRow>(client));
        await openProfileChat(client, target);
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
