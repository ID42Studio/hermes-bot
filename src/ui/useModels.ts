import { apiBase } from "../protocol/relay";
import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import { modelOptions, type ModelOption } from "../chat/native";
import { changeSessionPolicy, selectionAfter, type PolicyFences } from "../chat/session-policy";
import type { TurnView } from "../chat/turn";
import { logRequestFailure } from "../debug";
import { translate, type Locale } from "../i18n";
import type { HermesClient } from "../protocol/client";

export interface ModelDeps {
  clientRef: RefObject<HermesClient | null>;
  credentialsRef: RefObject<{ serverUrl: string } | null>;
  profileRef: RefObject<string>;
  sessionRef: RefObject<string | null>;
  fencesRef: RefObject<Map<string, PolicyFences>>;
  turnRef: RefObject<TurnView>;
  serverUrl: string;
  locale: Locale;
  setActionError: Dispatch<SetStateAction<string>>;
  noteAction: (method: string, error: unknown) => void;
}

/** The model menu: the catalog, the session's model, reasoning and fast mode. */
export function useModels(deps: ModelDeps) {
  const {
    clientRef,
    credentialsRef,
    profileRef,
    sessionRef,
    fencesRef,
    turnRef,
    serverUrl,
    locale,
    setActionError,
    noteAction,
  } = deps;
  const [models, setModels] = useState<ModelOption[]>([]);
  const [modelId, setModelId] = useState("");
  const [reasoning, setReasoning] = useState("medium");
  const [fastMode, setFastMode] = useState(false);

  const loadProfileModels = useCallback(
    async (profileName: string) => {
      const client = clientRef.current;
      const read = async (payload: unknown) => modelOptions(payload);
      if (client) {
        try {
          return read(
            await client.request("model.options", { profile: profileName, session_id: "" }),
          );
        } catch {
          // The REST catalog is the same payload the Webapp reads.
        }
      }
      const base = credentialsRef.current?.serverUrl || serverUrl;
      const root = apiBase(base);
      const url = new URL("api/model/options", root.endsWith("/") ? root : `${root}/`);
      url.searchParams.set("profile", profileName);
      const response = await fetch(url, { credentials: "include" });
      if (!response.ok) throw new Error(`http|HTTP ${response.status}`);
      return read(await response.json());
    },
    [serverUrl],
  );

  /** Quiet loads run in the background and leave a failure for the menu to report. */
  const loadModels = useCallback(
    async (options?: { quiet?: boolean }) => {
      const client = clientRef.current;
      if (!client) return;
      try {
        const result = await client.request("model.options", {
          profile: profileRef.current,
          session_id: sessionRef.current ?? "",
        });
        const parsed = modelOptions(result);
        setModels(parsed.models);
        setModelId(parsed.current);
        setReasoning(parsed.reasoning);
        setFastMode(parsed.fast);
      } catch (error) {
        try {
          const base = credentialsRef.current?.serverUrl || serverUrl;
          const root = apiBase(base);
          const url = new URL("api/model/options", root.endsWith("/") ? root : `${root}/`);
          url.searchParams.set("profile", profileRef.current);
          const response = await fetch(url, { credentials: "include" });
          if (!response.ok) throw error;
          const parsed = modelOptions(await response.json());
          setModels(parsed.models);
          setModelId(parsed.current);
          setReasoning(parsed.reasoning);
          setFastMode(parsed.fast);
        } catch {
          if (!options?.quiet) noteAction("model.options", error);
        }
      }
    },
    [noteAction, serverUrl],
  );

  const applyModel = useCallback(
    async (patch: { model?: string; reasoning?: string; fast?: boolean }) => {
      const client = clientRef.current;
      const sessionId = sessionRef.current ?? "";
      const previous = { model: modelId, reasoning, fast: fastMode };
      const picked = selectionAfter(previous, patch, true);
      setModelId(picked.model);
      setReasoning(picked.reasoning);
      setFastMode(picked.fast);
      const restore = () => {
        const back = selectionAfter(previous, patch, false);
        setModelId(back.model);
        setReasoning(back.reasoning);
        setFastMode(back.fast);
        setActionError(translate(locale, "model.failed"));
      };
      if (!client || !sessionId) {
        restore();
        return;
      }
      const stored = fencesRef.current.get(sessionId) ?? { revision: 0, generation: 0 };
      const live = turnRef.current.generation;
      const fences = {
        revision: stored.revision,
        generation: live != null && live > stored.generation ? live : stored.generation,
      };
      const option = patch.model ? models.find((model) => model.id === patch.model) : undefined;
      try {
        const updated = await changeSessionPolicy(client, {
          sessionId,
          profile: profileRef.current,
          fences,
          change: patch.model
            ? { kind: "model", model: patch.model, provider: option?.provider || "" }
            : patch.reasoning
              ? { kind: "reasoning", effort: patch.reasoning }
              : { kind: "fast", enabled: patch.fast === true },
        });
        fencesRef.current.set(sessionId, updated);
        if (updated.generation > (turnRef.current.generation ?? 0)) {
          turnRef.current = { ...turnRef.current, generation: updated.generation };
        }
        setActionError("");
      } catch (error) {
        logRequestFailure(patch.model || patch.reasoning ? "session.mutate" : "config.set", error);
        restore();
      }
    },
    [fastMode, locale, modelId, models, reasoning],
  );

  return { models, modelId, reasoning, fastMode, loadProfileModels, loadModels, applyModel };
}
