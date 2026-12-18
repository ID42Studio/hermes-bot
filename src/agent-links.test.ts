import { describe, expect, it } from "vitest";
import { AGENT_PAGES, agentPageUrl } from "./agent-links";

describe("Hermes Agent links", () => {
  it("opens each page on the gateway's web app, with the query inside the hash", () => {
    const server = "https://casa.example/";
    expect(agentPageUrl(server, "plugins")).toBe("https://casa.example/#/settings?tab=plugins");
    expect(agentPageUrl(server, "market")).toBe("https://casa.example/#/capabilities");
    expect(agentPageUrl(server, "messaging")).toBe("https://casa.example/#/messaging");
    expect(agentPageUrl(server, "safety")).toBe(
      "https://casa.example/#/settings?tab=config%3Asafety",
    );
    expect(agentPageUrl(server, "server")).toBe(
      "https://casa.example/#/settings?tab=keys&kview=settings",
    );
    expect(agentPageUrl(server, "backup")).toBe("https://casa.example/#/settings?tab=backup");
    expect(agentPageUrl(server, "billing")).toBe("https://casa.example/#/settings?tab=billing");
  });

  it("gives no address without a server", () => {
    expect(agentPageUrl("  ", "plugins")).toBe("");
  });

  it("lists every page once", () => {
    expect(new Set(AGENT_PAGES).size).toBe(7);
  });
});
