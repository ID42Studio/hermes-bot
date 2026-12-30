import { useCallback, useMemo, type RefObject } from "react";
import { promptSession, promptsOnScreen, type ShownPrompt } from "../chat/clarify";
import { botSessionIds, type PreviewEntry } from "../chat/preview";
import type { HermesClient } from "../protocol/client";
import type { Surface } from "./useChat";

export interface PromptScopeDeps {
  clientRef: RefObject<HermesClient | null>;
  surfaceRef: RefObject<Surface>;
  sessionRef: RefObject<string | null>;
  roomRef: RefObject<string | null>;
  previewsRef: RefObject<Record<string, PreviewEntry>>;
  promptsRef: RefObject<ShownPrompt[]>;
  prompts: ShownPrompt[];
  surface: Surface;
  sessionId: string | null;
  previews: Record<string, PreviewEntry>;
}

/**
 * Which conversation a server request belongs to. Requests of every open
 * session arrive on one connection, and each chat shows only its own.
 */
export function usePromptScope(deps: PromptScopeDeps) {
  const { clientRef, surfaceRef, sessionRef, roomRef, previewsRef, promptsRef } = deps;
  const { prompts, surface, sessionId, previews } = deps;

  const shownPrompts = useMemo(
    () => promptsOnScreen(prompts, { surface, sessionId, botSessions: botSessionIds(previews) }),
    [prompts, surface, sessionId, previews],
  );

  /** Whether a request belongs to the conversation on screen, read when it arrives. */
  const promptHere = useCallback((prompt: ShownPrompt) => {
    const screen = {
      surface: surfaceRef.current,
      sessionId: sessionRef.current,
      botSessions: botSessionIds(previewsRef.current),
    };
    return promptsOnScreen([prompt], screen).length > 0;
  }, []);

  /** Where a settled card is kept: with its own chat, or with the room it was answered in. */
  const promptKey = useCallback((prompt: ShownPrompt | undefined): string => {
    if (surfaceRef.current === "room") return roomRef.current ?? "";
    return (prompt && promptSession(prompt)) || sessionRef.current || "";
  }, []);

  /** Tell the gateway an approval card reached the screen. */
  const ackPrompt = useCallback((id: string | number) => {
    const prompt = promptsRef.current.find((item) => String(item.request.id) === String(id));
    const client = clientRef.current;
    if (!prompt || !client || prompt.request.method !== "approval") return;
    const { request_id: requestId, profile } = prompt.request.params;
    void client
      .request("approval.received", {
        session_id: promptSession(prompt) || sessionRef.current,
        request_id: typeof requestId === "string" ? requestId : String(prompt.request.id),
        ...(typeof profile === "string" ? { profile } : {}),
      })
      .catch(() => undefined);
  }, []);

  return { shownPrompts, promptHere, promptKey, ackPrompt };
}
