import { afterEach, describe, expect, it, vi } from "vitest";
import {
  acceptsApiKey,
  CUSTOM_ENDPOINT,
  parseEnvCatalog,
  parseProviderCatalog,
  planProviderSave,
  ProviderPlanError,
  ProviderSaveError,
  providerKeyState,
  saveProviderConnection,
  type ProviderCatalog,
} from "./connection";

const SECRET = "fixture-key";
const REPLACEMENT = "fixture-key-next";

const catalog: ProviderCatalog = {
  provider: "mock",
  model: "mock-model",
  providers: [
    {
      slug: "openai-api",
      label: "OpenAI API",
      models: [],
      aliases: ["openai"],
      authenticated: false,
      authType: "api_key",
      keyEnv: "OPENAI_API_KEY",
      baseUrl: "",
      endpoint: false,
    },
    {
      slug: "example-local",
      label: "Example local",
      models: [{ id: "example-model", label: "Example model" }],
      aliases: [],
      authenticated: false,
      authType: "api_key",
      keyEnv: "",
      baseUrl: "http://127.0.0.1:11434/v1",
      endpoint: true,
    },
  ],
};

describe("provider catalog parsers", () => {
  it("drops a redacted credential even when the gateway sends the full key", () => {
    const parsed = parseEnvCatalog({
      OPENAI_API_KEY: {
        is_set: true,
        redacted_value: SECRET,
        provider: "openai-api",
        provider_primary: true,
        is_password: true,
      },
      notes: { is_set: true, redacted_value: SECRET },
    });
    expect(parsed).toEqual([
      {
        key: "OPENAI_API_KEY",
        provider: "openai-api",
        set: true,
        password: true,
        primary: true,
      },
    ]);
    expect(JSON.stringify(parsed)).not.toContain(SECRET);

    const options = parseProviderCatalog({
      provider: "openai-api",
      model: "example-small",
      providers: [
        {
          slug: "openai-api",
          name: "OpenAI API",
          key_env: "OPENAI_API_KEY",
          auth_type: "api_key",
          authenticated: false,
          redacted_value: SECRET,
          models: [{ id: "example-small", name: "Example small" }],
        },
      ],
    });
    expect(options.providers[0]?.keyEnv).toBe("OPENAI_API_KEY");
    expect(options.providers[0]?.models).toEqual([{ id: "example-small", label: "Example small" }]);
    expect(JSON.stringify(options)).not.toContain(SECRET);
  });

  it("treats an authenticated row that omitted auth fields as an API-key provider", () => {
    const options = parseProviderCatalog({
      provider: "example-cloud",
      model: "example-flash",
      providers: [
        {
          slug: "example-cloud",
          name: "Example cloud",
          authenticated: true,
          models: [{ id: "example-flash", name: "Example flash" }],
        },
      ],
    });
    const row = options.providers[0];
    expect(row?.authType).toBe("api_key");
    expect(row?.keyEnv).toBe("");
    expect(acceptsApiKey(row ?? null, false)).toBe(true);
  });

  it("keeps a declared sign-in type even when the row is authenticated", () => {
    const options = parseProviderCatalog({
      provider: "example-oauth",
      model: "",
      providers: [
        {
          slug: "example-oauth",
          name: "Example OAuth",
          authenticated: true,
          auth_type: "oauth_device_code",
          models: [{ id: "example-flash", name: "Example flash" }],
        },
      ],
    });
    const row = options.providers[0];
    expect(row?.authType).toBe("none");
    expect(acceptsApiKey(row ?? null, false)).toBe(false);
  });
});

const listedCatalog: ProviderCatalog = {
  ...catalog,
  providers: catalog.providers.map((provider) =>
    provider.slug === "openai-api"
      ? { ...provider, models: [{ id: "example-small", label: "Example small" }] }
      : provider,
  ),
};

describe("provider save plan", () => {
  it("stores only the key when the provider has no models yet", () => {
    const plan = planProviderSave(catalog, [], {
      providerSlug: "openai-api",
      model: "example-small",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    expect(plan).toEqual({ envKey: "OPENAI_API_KEY", envValue: SECRET });
    expect(plan.assignment).toBeUndefined();
  });

  it("stores a catalog key with PUT /api/env and leaves it off model/set", () => {
    const plan = planProviderSave(listedCatalog, [], {
      providerSlug: "openai-api",
      model: "example-small",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    expect(plan.envKey).toBe("OPENAI_API_KEY");
    expect(plan.envValue).toBe(SECRET);
    expect(plan.assignment).toEqual({
      scope: "main",
      provider: "openai-api",
      model: "example-small",
    });
    expect(plan.assignment).not.toHaveProperty("api_key");
  });

  it("sends a custom endpoint key only on model/set", () => {
    const plan = planProviderSave(catalog, [], {
      providerSlug: CUSTOM_ENDPOINT,
      model: "example-model",
      baseUrl: "http://127.0.0.1:11434/v1/",
      apiKey: SECRET,
      confirmExpensive: true,
    });
    expect(plan.envKey).toBeUndefined();
    expect(plan.assignment).toEqual({
      scope: "main",
      provider: "custom",
      model: "example-model",
      base_url: "http://127.0.0.1:11434/v1",
      api_key: SECRET,
      confirm_expensive_model: true,
    });
  });

  it("sends an endpoint key on model/set when the row has no env name", () => {
    const plan = planProviderSave(catalog, [], {
      providerSlug: "example-local",
      model: "example-model",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    expect(plan.envKey).toBeUndefined();
    expect(plan.assignment?.base_url).toBe("http://127.0.0.1:11434/v1");
    expect(plan.assignment?.api_key).toBe(SECRET);
  });

  it("stores an endpoint key with PUT /api/env when the row names one", () => {
    const named = {
      ...catalog,
      providers: catalog.providers.map((provider) =>
        provider.slug === "example-local" ? { ...provider, keyEnv: "EXAMPLE_API_KEY" } : provider,
      ),
    };
    const plan = planProviderSave(named, [], {
      providerSlug: "example-local",
      model: "example-model",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    expect(plan.envKey).toBe("EXAMPLE_API_KEY");
    expect(plan.assignment).not.toHaveProperty("api_key");
    expect(plan.assignment?.base_url).toBe("http://127.0.0.1:11434/v1");
  });

  it("rejects a credential inside the endpoint address and a masked key", () => {
    expect(() =>
      planProviderSave(catalog, [], {
        providerSlug: CUSTOM_ENDPOINT,
        model: "example-model",
        baseUrl: "http://user:secret@127.0.0.1:11434/v1",
        apiKey: "",
        confirmExpensive: false,
      }),
    ).toThrow(ProviderPlanError);
    expect(() =>
      planProviderSave(catalog, [], {
        providerSlug: "openai-api",
        model: "example-small",
        baseUrl: "",
        apiKey: "••••••••",
        confirmExpensive: false,
      }),
    ).toThrow(ProviderPlanError);
  });

  it("still requires a model when the empty list has no new key", () => {
    expect(() =>
      planProviderSave(catalog, [], {
        providerSlug: "openai-api",
        model: "",
        baseUrl: "",
        apiKey: "",
        confirmExpensive: false,
      }),
    ).toThrow(ProviderPlanError);
  });
});

/** Authenticated options row with the key name omitted, as the gateway sends it after a save. */
function savedCloudCatalog(): ProviderCatalog {
  return parseProviderCatalog({
    provider: "example-cloud",
    model: "example-flash",
    providers: [
      {
        slug: "example-cloud",
        name: "Example cloud",
        authenticated: true,
        aliases: ["example_cloud"],
        models: [{ id: "example-flash", name: "Example flash" }],
      },
    ],
  });
}

function cloudDraft(apiKey: string) {
  return {
    providerSlug: "example-cloud",
    model: "example-flash",
    baseUrl: "",
    apiKey,
    confirmExpensive: false,
  };
}

describe("replacing a saved provider key", () => {
  it("writes the new key when the env listing names the provider", () => {
    const saved = savedCloudCatalog();
    const row = saved.providers[0] ?? null;
    expect(row?.keyEnv).toBe("");
    expect(row?.authType).toBe("api_key");
    const env = parseEnvCatalog({
      EXAMPLE_CLOUD_API_KEY: {
        is_set: true,
        provider: "example-cloud",
        provider_primary: true,
        is_password: true,
        redacted_value: "••••",
      },
      OTHER_API_KEY: {
        is_set: true,
        provider: "other",
        provider_primary: true,
        is_password: true,
      },
    });
    const plan = planProviderSave(saved, env, cloudDraft(REPLACEMENT));
    expect(plan.envKey).toBe("EXAMPLE_CLOUD_API_KEY");
    expect(plan.envValue).toBe(REPLACEMENT);
    expect(plan.assignment).toEqual({
      scope: "main",
      provider: "example-cloud",
      model: "example-flash",
    });
    expect(plan.assignment).not.toHaveProperty("api_key");
    expect(providerKeyState(row, env)).toEqual({ key: "EXAMPLE_CLOUD_API_KEY", set: true });

    const kept = planProviderSave(saved, env, cloudDraft(""));
    expect(kept.envKey).toBeUndefined();
    expect(kept.envValue).toBeUndefined();
    expect(kept.assignment).toEqual({
      scope: "main",
      provider: "example-cloud",
      model: "example-flash",
    });
  });

  it("writes the new key when the listing names an alias of the provider", () => {
    const saved = savedCloudCatalog();
    const env = parseEnvCatalog({
      EXAMPLE_CLOUD_API_KEY: {
        is_set: true,
        provider: "example_cloud",
        provider_primary: true,
        is_password: true,
      },
    });
    const plan = planProviderSave(saved, env, cloudDraft(REPLACEMENT));
    expect(plan.envKey).toBe("EXAMPLE_CLOUD_API_KEY");
    expect(plan.envValue).toBe(REPLACEMENT);
    expect(providerKeyState(saved.providers[0] ?? null, env).key).toBe("EXAMPLE_CLOUD_API_KEY");
  });

  it("writes the only saved password when the env listing names no provider", () => {
    const saved = savedCloudCatalog();
    const row = saved.providers[0] ?? null;
    const env = parseEnvCatalog({
      EXAMPLE_CLOUD_API_KEY: {
        is_set: true,
        provider_primary: true,
        is_password: true,
      },
      OTHER_API_KEY: {
        is_set: false,
        provider_primary: true,
        is_password: true,
      },
    });
    const plan = planProviderSave(saved, env, cloudDraft(REPLACEMENT));
    expect(plan.envKey).toBe("EXAMPLE_CLOUD_API_KEY");
    expect(plan.envValue).toBe(REPLACEMENT);
    expect(plan.assignment).not.toHaveProperty("api_key");
    expect(providerKeyState(row, env)).toEqual({ key: "EXAMPLE_CLOUD_API_KEY", set: true });

    const kept = planProviderSave(saved, env, cloudDraft(""));
    expect(kept.envKey).toBeUndefined();
    expect(kept.assignment?.provider).toBe("example-cloud");
  });

  it("does not guess when several unnamed passwords are saved or another provider owns the only key", () => {
    const saved = savedCloudCatalog();
    const ambiguous = parseEnvCatalog({
      EXAMPLE_CLOUD_API_KEY: { is_set: true, is_password: true },
      OTHER_API_KEY: { is_set: true, is_password: true },
    });
    let ambiguousError: unknown;
    try {
      planProviderSave(saved, ambiguous, cloudDraft(REPLACEMENT));
    } catch (error) {
      ambiguousError = error;
    }
    expect(ambiguousError).toBeInstanceOf(ProviderPlanError);
    expect((ambiguousError as ProviderPlanError).code).toBe("key");
    expect(providerKeyState(saved.providers[0] ?? null, ambiguous)).toEqual({
      key: "",
      set: true,
    });

    const someoneElse = parseEnvCatalog({
      OTHER_API_KEY: {
        is_set: true,
        provider: "other",
        provider_primary: true,
        is_password: true,
      },
    });
    let otherError: unknown;
    try {
      planProviderSave(saved, someoneElse, cloudDraft(REPLACEMENT));
    } catch (error) {
      otherError = error;
    }
    expect(otherError).toBeInstanceOf(ProviderPlanError);
    expect((otherError as ProviderPlanError).code).toBe("key");
  });
});

describe("saveProviderConnection", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("writes only the key when the plan has no model assignment", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(init?.method ?? "GET");
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }),
    );
    const plan = planProviderSave(catalog, [], {
      providerSlug: "openai-api",
      model: "",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    const result = await saveProviderConnection("http://127.0.0.1:9", "default", plan);
    expect(result).toEqual({ ok: true, confirmRequired: false, confirmMessage: "" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(calls).toEqual(["PUT"]);
  });

  it("writes the key first and returns a result that does not contain it", async () => {
    const calls: { url: string; method: string; body: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push({
          url: String(url),
          method: init?.method ?? "GET",
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        if (String(url).includes("/api/env")) {
          return new Response(JSON.stringify({ ok: true, value: SECRET }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            ok: true,
            api_key: SECRET,
            provider: "openai-api",
            model: "example-small",
          }),
          { status: 200 },
        );
      }),
    );
    const plan = planProviderSave(listedCatalog, [], {
      providerSlug: "openai-api",
      model: "example-small",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    const result = await saveProviderConnection("http://127.0.0.1:9", "default", plan);
    expect(result).toEqual({ ok: true, confirmRequired: false, confirmMessage: "" });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(calls.map((call) => call.method)).toEqual(["PUT", "POST"]);
    expect(calls[0]?.body).toEqual({
      key: "OPENAI_API_KEY",
      value: SECRET,
      provider_setup: true,
    });
    expect(calls[1]?.body).toEqual({
      scope: "main",
      provider: "openai-api",
      model: "example-small",
    });
    expect(String(calls[0]?.url)).toContain("/api/env?profile=default");
    expect(String(calls[1]?.url)).toContain("/api/model/set?profile=default");
  });

  it("clears the client copy when the key was stored and the model save fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/env")) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ detail: `rejected ${SECRET}` }), { status: 400 });
      }),
    );
    const plan = planProviderSave(listedCatalog, [], {
      providerSlug: "openai-api",
      model: "example-small",
      baseUrl: "",
      apiKey: SECRET,
      confirmExpensive: false,
    });
    const failure = await saveProviderConnection("http://127.0.0.1:9", "default", plan).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(ProviderSaveError);
    expect((failure as ProviderSaveError).keyStored).toBe(true);
    expect((failure as ProviderSaveError).message).not.toContain(SECRET);
    expect((failure as ProviderSaveError).message).toContain("[redacted]");
  });
});
