import { useCallback, useEffect, useRef, useState } from "react";
import {
  findUpdate,
  installBundle,
  restartApp,
  updaterEnabled,
  type FoundUpdate,
} from "../updater/client";
import {
  checkDue,
  classifyFailure,
  errorDetail,
  FIRST_CHECK_DELAY_MS,
  installClosesApp,
  installPackage,
  installsByHand,
  readSnooze,
  showUpdateCard,
  SNOOZE_MS,
  storeSnooze,
  type InstallPackage,
  type Snooze,
  type UpdatePhase,
} from "../updater/policy";

export interface UpdaterClient {
  enabled(): Promise<boolean>;
  find(): Promise<FoundUpdate | null>;
  restart(): Promise<void>;
  /** How the app was installed ("deb", "nsis"…). Missing or null when unknown. */
  bundle?(): Promise<string | null>;
}

export const tauriUpdater: UpdaterClient = {
  enabled: updaterEnabled,
  find: findUpdate,
  restart: restartApp,
  bundle: installBundle,
};

/** A step that closes the app, held until the person confirms it. */
export type UpdateConfirm = "install" | "restart";

export interface Updater {
  phase: UpdatePhase;
  /** The sidebar card is up. */
  showCard: boolean;
  checkNow(): void;
  install(): void;
  restart(): void;
  /** Hides a found version for a day, or clears a failed install. */
  later(): void;
  /** How this copy was installed, once known. */
  package: InstallPackage;
  /** Install or restart waits here while a bot is still working. */
  confirm: UpdateConfirm | null;
  /** Runs the held step. */
  proceed(): Promise<void>;
  cancelConfirm(): void;
}

export interface UpdaterOptions {
  /**
   * True while a reply, a subagent or a question is still open. Restart, and
   * an install that closes the app, ask first instead of cutting it off.
   */
  isBusy?: () => boolean;
}

/** How often a sleeping laptop gets to notice that a check is due. */
const WAKE_MS = 15 * 60 * 1000;

export function useUpdater(
  client: UpdaterClient = tauriUpdater,
  options: UpdaterOptions = {},
): Updater {
  const [phase, setPhase] = useState<UpdatePhase>({ kind: "idle" });
  const [pkg, setPkg] = useState<InstallPackage>("other");
  const [confirm, setConfirm] = useState<UpdateConfirm | null>(null);
  const isBusy = useRef(options.isBusy);
  isBusy.current = options.isBusy;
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
      if (!on) {
        setPhase({ kind: "unsupported" });
        return;
      }
      void (client.bundle?.() ?? Promise.resolve(null)).then((bundle) => {
        if (!cancelled) setPkg(installPackage(bundle));
      });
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
    } catch (error) {
      // Offline or GitHub unreachable. The next scheduled check tries again.
      lastCheck.current = Date.now();
      const detail = errorDetail(error);
      console.warn(`[hermes-bot] update check failed: ${detail}`);
      setPhase({ kind: "failed", step: "check", version: null, detail });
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

  const runInstall = useCallback(() => {
    const update = found.current;
    if (!update || busy.current) return;
    busy.current = true;
    // The browser downloads an APK, so there is no progress to show here, and
    // the version stays on offer until the new app is installed.
    const byHand = installsByHand(pkg);
    if (!byHand)
      setPhase({ kind: "downloading", version: update.version, received: 0, total: null });
    update
      .install((received, total) =>
        setPhase({ kind: "downloading", version: update.version, received, total }),
      )
      .then(() => setPhase({ kind: byHand ? "available" : "ready", version: update.version }))
      .catch((error: unknown) => {
        const detail = errorDetail(error);
        console.warn(`[hermes-bot] update install failed: ${detail}`);
        setPhase({
          kind: "failed",
          step: "install",
          version: update.version,
          reason: classifyFailure(detail),
          detail,
        });
      })
      .finally(() => {
        busy.current = false;
      });
  }, [pkg]);

  const install = useCallback(() => {
    if (installClosesApp(pkg) && (isBusy.current?.() ?? false)) setConfirm("install");
    else runInstall();
  }, [pkg, runInstall]);

  const restart = useCallback(() => {
    if (isBusy.current?.() ?? false) setConfirm("restart");
    else void client.restart();
  }, [client]);

  const proceed = useCallback(async () => {
    const step = confirm;
    if (step === "install") {
      setConfirm(null);
      runInstall();
    } else if (step === "restart") {
      // Stays open on a failure, so the dialog can say so.
      await client.restart();
      setConfirm(null);
    }
  }, [client, confirm, runInstall]);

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
    restart,
    later,
    package: pkg,
    confirm,
    proceed,
    cancelConfirm: () => setConfirm(null),
  };
}
