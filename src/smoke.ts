/**
 * Installed-app smoke test, webview side.
 *
 * CI launches the packaged app with `HERMES_BOT_SMOKE` set. Rust then answers
 * `smoke_plan` with the mock gateway's address and user; on a normal launch it
 * answers `null` and nothing here runs. The steps use the same commands as the
 * sign-in form: save the sign-in, read it back, open the gateway, and wait for
 * `gateway.ready`. `smoke_finish` adds the keychain check, writes the report,
 * and exits the app.
 */

export type SmokePlan = { server_url: string; username: string; password: string };
export type SmokeStep = { name: string; ok: boolean; detail: string };

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
type Listen = (event: string, handler: (event: { payload: string }) => void) => Promise<() => void>;

export type SmokeDeps = {
  invoke: Invoke;
  listen: Listen;
  rendered: () => boolean;
  timeoutMs?: number;
};

function describe(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message;
  return JSON.stringify(error);
}

function isReady(text: string): boolean {
  try {
    const frame = JSON.parse(text) as { method?: string; params?: { type?: string } };
    return frame.method === "event" && frame.params?.type === "gateway.ready";
  } catch {
    return false;
  }
}

async function waitFor(check: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return check();
}

/** Run the steps and return them. Every step runs only if the one before passed. */
export async function runSmokeSteps(plan: SmokePlan, deps: SmokeDeps): Promise<SmokeStep[]> {
  const timeoutMs = deps.timeoutMs ?? 30_000;
  const steps: SmokeStep[] = [];
  const step = async (name: string, body: () => Promise<string>): Promise<boolean> => {
    try {
      steps.push({ name, ok: true, detail: await body() });
      return true;
    } catch (error) {
      steps.push({ name, ok: false, detail: describe(error) });
      return false;
    }
  };

  const window = await step("window", async () => {
    if (!(await waitFor(deps.rendered, timeoutMs))) throw new Error("the app did not render");
    return "the app rendered";
  });
  if (!window) return steps;

  const saved = await step("save", async () => {
    const id = await deps.invoke<string>("credentials_save", {
      serverUrl: plan.server_url,
      username: plan.username,
      password: plan.password,
    });
    return `connection ${id}`;
  });
  if (!saved) return steps;

  const read = await step("read", async () => {
    const status = await deps.invoke<{ has_password?: boolean; username?: string }>(
      "credentials_status",
    );
    if (!status?.has_password) throw new Error("the saved sign-in has no password");
    if (status.username !== plan.username) throw new Error("the saved user name differs");
    return "the saved sign-in reads back";
  });
  if (!read) return steps;

  await step("connect", async () => {
    let ready = false;
    let failure = "";
    const unframe = await deps.listen("gateway://frame", (event) => {
      if (isReady(event.payload)) ready = true;
    });
    const unstate = await deps.listen("gateway://state", (event) => {
      if (event.payload.startsWith("error")) failure = event.payload;
    });
    try {
      await deps.invoke("gateway_connect");
      if (!(await waitFor(() => ready || failure !== "", timeoutMs)) || !ready) {
        throw new Error(failure || "gateway.ready did not arrive");
      }
      return "gateway.ready arrived";
    } finally {
      unframe();
      unstate();
      await deps.invoke("gateway_disconnect").catch(() => undefined);
    }
  });
  return steps;
}

/**
 * The app is past its loading screen. Until then it is still reading the saved
 * sign-in, so one saved by the test could be picked up and dialed by the app
 * itself, and that dial makes the gateway give up the test's own.
 */
export function appSettled(): boolean {
  const root = document.getElementById("root");
  return !!root && root.childElementCount > 0 && !root.querySelector("main.boot");
}

/** Called once at startup. A normal launch costs one `smoke_plan` call. */
export async function runSmokeIfRequested(): Promise<void> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
  const { invoke } = await import("@tauri-apps/api/core");
  let plan: SmokePlan | null;
  try {
    plan = await invoke<SmokePlan | null>("smoke_plan");
  } catch {
    // Android has no smoke command, and a missing one is a normal launch.
    return;
  }
  if (!plan) return;
  const { listen } = await import("@tauri-apps/api/event");
  const steps = await runSmokeSteps(plan, {
    invoke,
    listen,
    rendered: appSettled,
  });
  await invoke("smoke_finish", { steps });
}
