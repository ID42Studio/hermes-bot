import { useCallback, useEffect, useRef, useState } from "react";
import { findUpdate, restartApp, updaterEnabled, type FoundUpdate } from "../updater/client";
import {
  checkDue,
  FIRST_CHECK_DELAY_MS,
  readSnooze,
  showUpdateCard,
  SNOOZE_MS,
  storeSnooze,
  type Snooze,
  type UpdatePhase,
} from "../updater/policy";

export interface UpdaterClient {
  enabled(): Promise<boolean>;
  find(): Promise<FoundUpdate | null>;
  restart(): Promise<void>;
}

export const tauriUpdater: UpdaterClient = {
  enabled: updaterEnabled,
  find: findUpdate,
  restart: restartApp,
};

export interface Updater {
  phase: UpdatePhase;
  /** The sidebar card is up. */
  showCard: boolean;
  checkNow(): void;
  install(): void;
  restart(): void;
  /** Hides a found version for a day, or clears a failed install. */
  later(): void;
}

/** How often a sleeping laptop gets to notice that a check is due. */
const WAKE_MS = 15 * 60 * 1000;

export function useUpdater(client: UpdaterClient = tauriUpdater): Updater {
  const [phase, setPhase] = useState<UpdatePhase>({ kind: "idle" });
  const [enabled, setEnabled] = useState(false);
  const [snooze, setSnooze] = useState<Snooze | null>(() => readSnooze());
  const found = useRef<FoundUpdate | null>(null);
  const lastCheck = useRef<number | null>(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const busy = useRef(false);

  useEffect(() => {
    let cancelled = false;
    void client.enabled().then((on) => {
      if (cancelled) return;
      setEnabled(on);
      if (!on) setPhase({ kind: "unsupported" });
    });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const runCheck = useCallback(async () => {
    const current = phaseRef.current.kind;
    // A download or an installed update is already on its way.
    if (busy.current || current === "downloading" || current === "ready") return;
    busy.current = true;
    setPhase({ kind: "checking" });
    try {
      const update = await client.find();
      const now = Date.now();
      lastCheck.current = now;
      found.current = update;
      setPhase(
        update
          ? { kind: "available", version: update.version }
          : { kind: "current", checkedAt: now },
      );
    } catch {
      // Offline or GitHub unreachable. The next scheduled check tries again.
      lastCheck.current = Date.now();
      setPhase({ kind: "failed", step: "check", version: null });
    } finally {
      busy.current = false;
    }
  }, [client]);

  useEffect(() => {
    if (!enabled) return;
    const first = setTimeout(() => void runCheck(), FIRST_CHECK_DELAY_MS);
    const wake = setInterval(() => {
      if (checkDue(lastCheck.current, Date.now())) void runCheck();
    }, WAKE_MS);
    return () => {
      clearTimeout(first);
      clearInterval(wake);
    };
  }, [enabled, runCheck]);

  const install = useCallback(() => {
    const update = found.current;
    if (!update || busy.current) return;
    busy.current = true;
    setPhase({ kind: "downloading", version: update.version, received: 0, total: null });
    update
      .install((received, total) =>
        setPhase({ kind: "downloading", version: update.version, received, total }),
      )
      .then(() => setPhase({ kind: "ready", version: update.version }))
      .catch(() => setPhase({ kind: "failed", step: "install", version: update.version }))
      .finally(() => {
        busy.current = false;
      });
  }, []);

  const later = useCallback(() => {
    const current = phaseRef.current;
    const version =
      current.kind === "available" || current.kind === "failed" ? current.version : null;
    if (!version) return;
    const next = { version, until: Date.now() + SNOOZE_MS };
    storeSnooze(next);
    setSnooze(next);
    if (current.kind === "failed") setPhase({ kind: "available", version });
  }, []);

  return {
    phase,
    showCard: enabled && showUpdateCard(phase, snooze, Date.now()),
    checkNow: () => void runCheck(),
    install,
    restart: () => void client.restart(),
    later,
  };
}
