import { describe, expect, it } from "vitest";
import { activeProvider, parseActionConfig, refusedInBody } from "./toolset-config";

describe("action providers", () => {
  it("reads the provider matrix without any key value", () => {
    const config = parseActionConfig({
      name: "web",
      has_category: true,
      providers: [
        {
          name: "Brave Search",
          tag: "Search only",
          env_vars: [
            { key: "BRAVE_API_KEY", prompt: "API key", url: "https://brave.com/", is_set: false },
            { key: "bad key", is_set: true },
          ],
          is_active: true,
          status: "needs_keys",
          redacted_value: "sk-…",
        },
        { name: "Nous Subscription", managed_nous_feature: "web", status: "needs_auth" },
        { name: "Local", post_setup: "browser", status: "weird" },
        { name: "" },
      ],
    });
    expect(config.hasProviders).toBe(true);
    expect(config.providers.map((row) => row.name)).toEqual([
      "Brave Search",
      "Nous Subscription",
      "Local",
    ]);
    expect(config.providers[0]).toMatchObject({
      active: true,
      status: "needs_keys",
      keys: [{ key: "BRAVE_API_KEY", prompt: "API key", url: "https://brave.com/", set: false }],
    });
    expect(config.providers[1]!.managed).toBe(true);
    expect(config.providers[2]).toMatchObject({ postSetup: true, status: "" });
    expect(activeProvider(config)?.name).toBe("Brave Search");
    expect(JSON.stringify(config)).not.toContain("sk-");
  });

  it("works out readiness on an older gateway and handles an action without providers", () => {
    const old = parseActionConfig({
      providers: [{ name: "A", env_vars: [{ key: "A_KEY", is_set: false }] }],
    });
    expect(old.providers[0]!.status).toBe("needs_keys");
    expect(parseActionConfig({ has_category: false, providers: [] }).hasProviders).toBe(false);
    expect(parseActionConfig(null)).toEqual({ hasProviders: false, providers: [] });
  });

  it("turns an ok: false body into an error and lets anything else through", () => {
    expect(refusedInBody({ ok: false, detail: "Unknown provider" })?.message).toBe(
      "Unknown provider",
    );
    expect(refusedInBody({ ok: false })?.message).toBe("The gateway refused the change.");
    expect(refusedInBody({ ok: true })).toBeNull();
    expect(refusedInBody(null)).toBeNull();
    expect(refusedInBody("done")).toBeNull();
  });
});
