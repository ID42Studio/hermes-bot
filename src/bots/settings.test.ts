import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseMcp,
  parseMcpTest,
  parseModel,
  parseProfileModel,
  parseSkills,
  parseSoul,
  parseToolsets,
  saveProfileModel,
} from "./settings";

describe("bot settings parsers", () => {
  it("reads skills, toolsets, MCP, soul and model", () => {
    expect(
      parseSkills({
        skills: [{ name: "pesquisa", description: "Busca", enabled: true }, { name: "" }],
      }),
    ).toEqual([{ name: "pesquisa", description: "Busca", enabled: true }]);
    expect(parseToolsets({ toolsets: [{ name: "web", enabled: false }] })).toEqual([
      { name: "web", label: "", description: "", enabled: false, tools: [], configured: null },
    ]);
    expect(parseMcp({ servers: [{ name: "docs", enabled: true }] })).toEqual([
      {
        name: "docs",
        enabled: true,
        transport: "unknown",
        url: "",
        command: "",
        args: [],
        env: {},
        auth: "none",
        plugin: "",
      },
    ]);
    expect(parseSoul({ content: "You are Hermes." })).toBe("You are Hermes.");
    expect(parseModel({ model: "mock-model" })).toBe("mock-model");
    expect(parseProfileModel({ provider: "moonshot", model: "kimi-k3.1-pro" })).toEqual({
      provider: "moonshot",
      model: "kimi-k3.1-pro",
    });
    expect(parseProfileModel({ model: { provider: "mock", default: "mock-model" } })).toEqual({
      provider: "mock",
      model: "mock-model",
    });
    expect(parseMcpTest({ ok: true, tools: ["search"] })).toEqual({
      ok: true,
      error: "",
      tools: ["search"],
    });
  });

  it("puts provider and model together", async () => {
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        expect(init?.method).toBe("PUT");
        return new Response(
          JSON.stringify({ ok: true, provider: "moonshot", model: "kimi-k3.1-pro" }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }),
    );
    await saveProfileModel("http://127.0.0.1:8787", "default", {
      provider: "moonshot",
      model: "kimi-k3.1-pro",
    });
    expect(bodies).toEqual([{ provider: "moonshot", model: "kimi-k3.1-pro" }]);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});
