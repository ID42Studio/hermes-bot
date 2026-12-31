import { useCallback, type RefObject } from "react";
import { slashCommands, type SlashCommand } from "../chat/native";
import { logRequestFailure } from "../debug";
import type { HermesClient } from "../protocol/client";

export interface CompletionDeps {
  clientRef: RefObject<HermesClient | null>;
  profileRef: RefObject<string>;
  sessionRef: RefObject<string | null>;
}

/** The composer's suggestions: slash commands and file paths. */
export function useCompletion(deps: CompletionDeps) {
  const { clientRef, profileRef, sessionRef } = deps;

  const completeSlash = useCallback(async (query: string): Promise<SlashCommand[]> => {
    const client = clientRef.current;
    if (!client) return [];
    try {
      const result = await client.request("complete.slash", {
        query,
        prefix: query,
        session_id: sessionRef.current ?? "",
        profile: profileRef.current,
      });
      return slashCommands(result);
    } catch {
      try {
        const result = await client.request("commands.catalog", { profile: profileRef.current });
        return slashCommands(result).filter((command) => command.name.slice(1).startsWith(query));
      } catch (error) {
        logRequestFailure("complete.slash", error);
        return [];
      }
    }
  }, []);

  const completePath = useCallback(async (word: string) => {
    const client = clientRef.current;
    if (!client || !word) return [];
    try {
      const result = await client.request<{ items?: { text?: string; display?: string }[] }>(
        "complete.path",
        {
          word,
          session_id: sessionRef.current ?? "",
          profile: profileRef.current,
        },
      );
      return (result.items ?? []).flatMap((item) =>
        typeof item.text === "string" && item.text
          ? [{ text: item.text, display: item.display || item.text }]
          : [],
      );
    } catch (error) {
      logRequestFailure("complete.path", error);
      return [];
    }
  }, []);

  return { completeSlash, completePath };
}
