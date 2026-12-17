import { describe, expect, it } from "vitest";
import { runSmokeSteps, type SmokeDeps, type SmokePlan } from "./smoke";

const plan: SmokePlan = { server_url: "http://127.0.0.1:8787", username: "demo", password: "demo" };
const ready = JSON.stringify({
  jsonrpc: "2.0",
  method: "event",
  params: { type: "gateway.ready" },
});

function fake(options: {
  saveFails?: boolean;
  hasPassword?: boolean;
  frames?: string[];
  state?: string;
}) {
  const calls: string[] = [];
  const handlers = new Map<string, (event: { payload: string }) => void>();
  const deps: SmokeDeps = {
    timeoutMs: 300,
    rendered: () => true,
    listen: async (event, handler) => {
      handlers.set(event, handler);
      return () => handlers.delete(event);
    },
    invoke: (async (command: string) => {
      calls.push(command);
      if (command === "credentials_save") {
        if (options.saveFails) throw "locked|keychain";
        return "c1";
      }
      if (command === "credentials_status") {
        return { has_password: options.hasPassword ?? true, username: "demo" };
      }
      if (command === "gateway_connect") {
        setTimeout(() => {
          if (options.state) handlers.get("gateway://state")?.({ payload: options.state });
          for (const payload of options.frames ?? [])
            handlers.get("gateway://frame")?.({ payload });
        }, 10);
      }
      return undefined;
    }) as SmokeDeps["invoke"],
  };
  return { deps, calls, handlers };
}

describe("installed-app smoke steps", () => {
  it("passes when the sign-in saves, reads back and the gateway says ready", async () => {
    const { deps, calls, handlers } = fake({ frames: ["not json", ready] });
    const steps = await runSmokeSteps(plan, deps);
    expect(steps.map((step) => [step.name, step.ok])).toEqual([
      ["window", true],
      ["save", true],
      ["read", true],
      ["connect", true],
    ]);
    expect(calls).toContain("gateway_disconnect");
    expect(handlers.size).toBe(0);
  });

  it("stops at the first failing step", async () => {
    const { deps, calls } = fake({ saveFails: true });
    const steps = await runSmokeSteps(plan, deps);
    expect(steps.at(-1)).toEqual({ name: "save", ok: false, detail: "locked|keychain" });
    expect(calls).not.toContain("gateway_connect");
  });

  it("fails the read when the secret did not come back", async () => {
    const { deps } = fake({ hasPassword: false });
    const steps = await runSmokeSteps(plan, deps);
    expect(steps.at(-1)?.name).toBe("read");
    expect(steps.at(-1)?.ok).toBe(false);
  });

  it("reports a gateway error instead of waiting out the timeout", async () => {
    const { deps } = fake({ state: "error:unauthorized|bad ticket" });
    const steps = await runSmokeSteps(plan, deps);
    expect(steps.at(-1)).toEqual({
      name: "connect",
      ok: false,
      detail: "error:unauthorized|bad ticket",
    });
  });

  it("fails when gateway.ready never arrives", async () => {
    const { deps } = fake({});
    const steps = await runSmokeSteps(plan, deps);
    expect(steps.at(-1)?.detail).toBe("gateway.ready did not arrive");
  });
});
