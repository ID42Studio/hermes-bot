import { describe, expect, it } from "vitest";
import {
  arrivalDone,
  findGateway,
  gatewayColor,
  GATEWAY_COLORS,
  parseHostGateways,
} from "./gateways";
import { apiBase } from "./protocol/relay";

const REGISTRY = {
  version: 1,
  primary: "local",
  connections: [
    { id: "local", kind: "local", label: "This device" },
    { id: "homelab", kind: "remote", label: "Homelab", url: "https://homelab.example:8443/x" },
    { id: "vps", kind: "ssh", label: "VPS", host: "vps.example", user: "ada" },
    { id: "homelab", kind: "remote", label: "Duplicate" },
    { id: "bad/id", kind: "remote", label: "Bad" },
    { kind: "remote", label: "No id" },
    "junk",
  ],
};

describe("host gateways", () => {
  it("reads the host's list with its own gateway first", () => {
    const list = parseHostGateways(REGISTRY, "hermes.example");
    expect(list.own).toEqual({ id: "", label: "This device", kind: "local", where: "" });
    expect(list.others).toEqual([
      { id: "homelab", label: "Homelab", kind: "remote", where: "homelab.example:8443" },
      { id: "vps", label: "VPS", kind: "ssh", where: "ada@vps.example" },
    ]);
  });

  it("falls back to the host alone on an older host or an odd answer", () => {
    for (const payload of [null, {}, { connections: "x" }, []]) {
      const list = parseHostGateways(payload, "hermes.example");
      expect(list.own.label).toBe("hermes.example");
      expect(list.others).toEqual([]);
    }
  });

  it("gives every gateway a stable color, the host's own the first", () => {
    const { others } = parseHostGateways(REGISTRY, "h");
    expect(gatewayColor("", others)).toBe(GATEWAY_COLORS[0]);
    expect(gatewayColor("homelab", others)).toBe(GATEWAY_COLORS[1]);
    expect(gatewayColor("vps", others)).toBe(GATEWAY_COLORS[2]);
    expect(gatewayColor("gone")).toBe(gatewayColor("gone"));
    expect(gatewayColor("gone")).not.toBe(GATEWAY_COLORS[0]);
  });

  it("finds the open gateway", () => {
    const list = parseHostGateways(REGISTRY, "h");
    expect(findGateway(list, "")?.label).toBe("This device");
    expect(findGateway(list, "vps")?.label).toBe("VPS");
    expect(findGateway(list, "gone")).toBeNull();
  });

  it("builds relay URLs on the host", () => {
    expect(apiBase("https://h.example/", "")).toBe("https://h.example/");
    expect(apiBase("https://h.example/", "home lab")).toBe(
      "https://h.example/api/relay/home%20lab",
    );
    expect(apiBase("https://h.example/sub", "a")).toBe("https://h.example/sub/api/relay/a");
  });
});

describe("switch screen", () => {
  const arrival = { kind: "connection" as const, name: "Casa", color: "#2a3cc7", from: 3 };
  it("stays while the old app leaves and the new one boots", () => {
    expect(arrivalDone(arrival, 3, false)).toBe(false);
    expect(arrivalDone(arrival, 4, true)).toBe(false);
  });
  it("goes once the new app shows its chat or sign-in", () => {
    expect(arrivalDone(arrival, 4, false)).toBe(true);
    expect(arrivalDone(null, 4, false)).toBe(false);
  });
});
