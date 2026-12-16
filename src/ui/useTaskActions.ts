import { useCallback, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  deleteCronJob,
  loadCronDraft,
  loadCronRuns,
  loadDeliveryTargets,
  saveCronJob,
  setCronPaused,
  triggerCronJob,
  type CronDraft,
} from "../tasks/cron-edit";
import { readTask } from "../tasks/load";
import type { CronJob, TaskBoard } from "../tasks/model";
import type { HermesClient } from "../protocol/client";

export interface TaskActionDeps {
  clientRef: RefObject<HermesClient | null>;
  profileRef: RefObject<string>;
  taskProfileRef: RefObject<string | null>;
  gatewayBase: () => string;
  setBoard: Dispatch<SetStateAction<TaskBoard>>;
  noteAction: (method: string, error: unknown) => void;
  sessionForProfile: (name: string) => string | null;
  loadCron: (client: HermesClient, profileName: string) => Promise<void>;
  loadRoster: (client: HermesClient) => Promise<void>;
}

/** The Activity panel's actions: stop subagents and processes, and manage scheduled jobs. */
export function useTaskActions(deps: TaskActionDeps) {
  const {
    clientRef,
    profileRef,
    taskProfileRef,
    gatewayBase,
    setBoard,
    noteAction,
    sessionForProfile,
    loadCron,
    loadRoster,
  } = deps;

  const stopSubagent = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      const session = sessionForProfile(name);
      if (!client || !session) return;
      const read = await readTask(client, "subagent.interrupt", {
        session_id: session,
        subagent_id: id,
        profile: name,
      });
      if (!read.ok) return;
      setBoard((current) => ({
        ...current,
        subagents: current.subagents.filter((row) => row.id !== id),
      }));
      void loadRoster(client);
    },
    [loadRoster, sessionForProfile],
  );

  const stopProcess = useCallback(
    async (id: string) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      const session = sessionForProfile(name);
      if (!client || !session) return;
      const read = await readTask(client, "process.kill", { session_id: session, process_id: id });
      if (!read.ok) return;
      setBoard((current) => ({
        ...current,
        processes: current.processes.filter((row) => row.id !== id),
      }));
      void loadRoster(client);
    },
    [loadRoster, sessionForProfile],
  );

  const toggleJob = useCallback(
    async (job: CronJob) => {
      const client = clientRef.current;
      const name = taskProfileRef.current || profileRef.current;
      if (!client) return;
      try {
        await setCronPaused(gatewayBase(), name, job.id, !job.enabled);
      } catch (error) {
        const read = await readTask(client, "cron.manage", {
          action: job.enabled ? "pause" : "resume",
          name: job.id,
          profile: name,
        });
        if (!read.ok) {
          noteAction("cron.manage", error);
          return;
        }
      }
      await loadCron(client, name);
    },
    [gatewayBase, loadCron, noteAction],
  );

  const saveJob = useCallback(
    async (draft: CronDraft) => {
      const name = taskProfileRef.current || profileRef.current;
      await saveCronJob(gatewayBase(), name, draft);
      const client = clientRef.current;
      if (client) await loadCron(client, name);
    },
    [gatewayBase, loadCron],
  );

  const deleteJob = useCallback(
    async (id: string) => {
      const name = taskProfileRef.current || profileRef.current;
      await deleteCronJob(gatewayBase(), name, id);
      const client = clientRef.current;
      if (client) await loadCron(client, name);
    },
    [gatewayBase, loadCron],
  );

  const runJob = useCallback(
    async (id: string) => {
      await triggerCronJob(gatewayBase(), taskProfileRef.current || profileRef.current, id);
    },
    [gatewayBase],
  );

  const jobRuns = useCallback(
    async (id: string) => {
      return loadCronRuns(gatewayBase(), taskProfileRef.current || profileRef.current, id);
    },
    [gatewayBase],
  );

  const deliveryTargets = useCallback(
    async () => loadDeliveryTargets(gatewayBase()),
    [gatewayBase],
  );

  const loadJob = useCallback(
    async (draft: CronDraft) => {
      return loadCronDraft(gatewayBase(), taskProfileRef.current || profileRef.current, draft);
    },
    [gatewayBase],
  );

  return {
    stopSubagent,
    stopProcess,
    toggleJob,
    saveJob,
    deleteJob,
    runJob,
    jobRuns,
    deliveryTargets,
    loadJob,
  };
}
