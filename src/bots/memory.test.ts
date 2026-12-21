import { afterEach, describe, expect, it, vi } from "vitest";
import {
  groupMemory,
  memoryApi,
  memoryEditProblem,
  memoryUnsupported,
  parseMemoryGraph,
  parseMemoryProvider,
} from "./memory";

vi.mock("../protocol/rest", () => ({ gatewayRest: vi.fn() }));
import { gatewayRest } from "../protocol/rest";

const rest = vi.mocked(gatewayRest);

const graph = {
  nodes: [
    { id: "skill-a", kind: "skill" },
    { id: "memory:memory:0:aaaaaaaaaaaa", kind: "memory" },
    { id: "memory:profile:1:bbbbbbbbbbbb", kind: "memory" },
  ],
  memory: [
    {
      source: "memory",
      title: "Project hermes-bot",
      body: "Project hermes-bot\nTauri and React.",
      fingerprint: "aaaaaaaaaaaa",
    },
    { source: "profile", title: "", body: "## Name: Ada\nShort answers.", fingerprint: "bbbb" },
  ],
};

afterEach(() => rest.mockReset());

describe("bot memory", () => {
  it("lists entries with the graph's ids, in the gateway's order", () => {
    const entries = parseMemoryGraph(graph);
    expect(entries.map((entry) => entry.id)).toEqual([
      "memory:memory:0:aaaaaaaaaaaa",
      "memory:profile:1:bbbbbbbbbbbb",
    ]);
    expect(entries[0]).toMatchObject({ source: "memory", title: "Project hermes-bot" });
    // A card with no title takes its first line, without the heading marks.
    expect(entries[1]?.title).toBe("Name: Ada");
    expect(entries[1]?.truncated).toBe(false);
  });

  it("builds ids the way Hermes does when the graph has no memory nodes", () => {
    const entries = parseMemoryGraph({ memory: graph.memory });
    expect(entries.map((entry) => entry.id)).toEqual([
      "memory:memory:0:aaaaaaaaaaaa",
      "memory:profile:1:bbbb",
    ]);
  });

  it("marks a body cut at the gateway's cap and drops unknown cards", () => {
    const long = "x".repeat(1200);
    const entries = parseMemoryGraph({
      memory: [
        { source: "memory", title: "Long", body: long, fingerprint: "f" },
        { source: "skills", title: "Not memory", body: "x" },
        { source: "memory", title: "Empty", body: "   " },
        "junk",
      ],
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]?.truncated).toBe(true);
    expect(parseMemoryGraph(null)).toEqual([]);
  });

  it("groups about-you and the bot's notes", () => {
    const groups = groupMemory(parseMemoryGraph(graph));
    expect(groups.profile).toHaveLength(1);
    expect(groups.memory).toHaveLength(1);
  });

  it("reads the external provider and spots an older gateway", () => {
    expect(parseMemoryProvider({ active: "honcho" })).toBe("honcho");
    expect(parseMemoryProvider({ active: "" })).toBe("");
    expect(parseMemoryProvider(null)).toBe("");
    expect(memoryUnsupported(new Error("http|HTTP 404: Not Found"))).toBe(true);
    expect(memoryUnsupported(new Error("http|HTTP 500"))).toBe(false);
  });

  it("scopes every call to the bot", async () => {
    rest.mockImplementation(async (_base, _method, path) => {
      if (path.startsWith("/api/learning/graph")) return graph;
      if (path.startsWith("/api/memory?")) return { active: "mem0" };
      if (path.startsWith("/api/learning/node")) return { ok: true, content: "full text" };
      return { ok: true };
    });
    const api = memoryApi("https://gw", "ada lovelace");
    const overview = await api.load();
    expect(overview.provider).toBe("mem0");
    expect(overview.entries).toHaveLength(2);
    expect(await api.read("memory:memory:0:aaa")).toBe("full text");
    await api.remove("memory:memory:0:aaa");
    await api.edit("memory:memory:0:aaa", "  New text\n");
    await api.reset("all");
    expect(rest.mock.calls.map((call) => [call[1], call[2], call[3]])).toEqual([
      ["GET", "/api/learning/graph?profile=ada%20lovelace", undefined],
      ["GET", "/api/memory?profile=ada%20lovelace", undefined],
      ["GET", "/api/learning/node?profile=ada%20lovelace&id=memory%3Amemory%3A0%3Aaaa", undefined],
      [
        "DELETE",
        "/api/learning/node?profile=ada%20lovelace",
        { id: "memory:memory:0:aaa", profile: "ada lovelace" },
      ],
      [
        "PUT",
        "/api/learning/node?profile=ada%20lovelace",
        { id: "memory:memory:0:aaa", content: "New text", profile: "ada lovelace" },
      ],
      ["POST", "/api/memory/reset?profile=ada%20lovelace", { target: "all" }],
    ]);
  });

  it("still lists entries when the provider status fails", async () => {
    rest.mockImplementation(async (_base, _method, path) => {
      if (path.startsWith("/api/memory?")) throw new Error("http|HTTP 403");
      return graph;
    });
    const overview = await memoryApi("https://gw", "ada").load();
    expect(overview).toMatchObject({ provider: "" });
    expect(overview.entries).toHaveLength(2);
  });

  it("spots an edit that cannot be saved as typed", () => {
    expect(memoryEditProblem("  \n ")).toBe("empty");
    expect(memoryEditProblem("One\n§\nTwo")).toBe("delimiter");
    expect(memoryEditProblem("One\n  § \nTwo")).toBe("delimiter");
    expect(memoryEditProblem("Costs § 12 per month")).toBeNull();
  });

  it("turns a refused delete into an error", async () => {
    rest.mockResolvedValue({ ok: false, message: "memory node id is stale — refresh the graph" });
    await expect(memoryApi("https://gw", "ada").remove("memory:memory:0:x")).rejects.toThrow(
      "stale",
    );
  });
});
