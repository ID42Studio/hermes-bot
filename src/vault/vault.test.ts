import { describe, expect, it } from "vitest";
import {
  EMPTY_LOGIN,
  loginParams,
  loginProblem,
  managerSources,
  managerState,
  normalizeOrigin,
  parseItems,
  parseSources,
  sortItems,
  vaultApi,
  type VaultItem,
} from "./vault";

const item = (patch: Partial<VaultItem>): VaultItem => ({
  id: "v1",
  kind: "login",
  label: "GitHub",
  origin: "https://github.com",
  createdAt: "",
  identifier: "me@example.com",
  identifierType: "email",
  hasOtp: false,
  backend: "local",
  ...patch,
});

describe("vault metadata", () => {
  it("reads vault.list and drops rows it cannot use", () => {
    const items = parseItems({
      items: [
        {
          id: "a",
          kind: "login",
          label: "A",
          origin: "https://a.com",
          identifier: "x",
          identifier_type: "email",
          has_otp: true,
          backend: "local",
        },
        { id: "b", kind: "payment", label: "", origin: "https://shop.com" },
        { id: "", kind: "login" },
        { id: "c", kind: "unknown" },
        null,
      ],
    });
    expect(items.map((row) => row.id)).toEqual(["a", "b"]);
    expect(items[0]).toMatchObject({ hasOtp: true, identifierType: "email", backend: "local" });
    expect(items[1]).toMatchObject({ label: "https://shop.com", backend: "local" });
    expect(parseItems(null)).toEqual([]);
  });

  it("puts the Hermes vault first and keeps managers that matter", () => {
    const sources = parseSources({
      sources: [
        { name: "bitwarden", installed: false, enabled: false },
        { name: "local", display_name: "Hermes vault", enabled: true, installed: true },
        {
          name: "onepassword",
          display_name: "1Password",
          installed: true,
          enabled: true,
          needs_unlock: true,
        },
      ],
    });
    expect(sources[0].name).toBe("local");
    expect(managerSources(sources).map((row) => row.name)).toEqual(["onepassword"]);
    expect(managerState(sources[2])).toBe("locked");
    expect(managerState({ ...sources[2], unlocked: true })).toBe("unlocked");
    expect(managerState({ ...sources[2], enabled: false })).toBe("off");
    expect(managerState(sources[1])).toBe("missing");
  });

  it("sorts logins before cards and addresses", () => {
    const sorted = sortItems([
      item({ id: "1", kind: "address", label: "Casa" }),
      item({ id: "2", label: "zeta" }),
      item({ id: "3", label: "Alpha" }),
      item({ id: "4", kind: "payment", label: "Visa" }),
    ]);
    expect(sorted.map((row) => row.id)).toEqual(["3", "2", "4", "1"]);
  });
});

describe("login form", () => {
  it("turns what was typed into the origin a login is bound to", () => {
    expect(normalizeOrigin("github.com")).toBe("https://github.com");
    expect(normalizeOrigin(" https://GitHub.com/login?x=1 ")).toBe("https://github.com");
    expect(normalizeOrigin("http://localhost:8080/app")).toBe("http://localhost:8080");
    expect(normalizeOrigin("ftp://files.example")).toBe("");
    expect(normalizeOrigin("https://user:pw@site.com")).toBe("");
    expect(normalizeOrigin("")).toBe("");
  });

  it("refuses an address that no page can have", () => {
    for (const typed of ["*.google.com", "https:///github.com", "github,com", "github.com."])
      expect(normalizeOrigin(typed), typed).toBe("");
  });

  it("takes a single word only with a scheme or a port", () => {
    expect(normalizeOrigin("gmail")).toBe("");
    expect(normalizeOrigin("gmail/inbox.html")).toBe("");
    expect(normalizeOrigin("localhost")).toBe("https://localhost");
    expect(normalizeOrigin("http://nas/login")).toBe("http://nas");
    expect(normalizeOrigin("nas:8123")).toBe("https://nas:8123");
    expect(normalizeOrigin("192.168.0.10")).toBe("https://192.168.0.10");
    expect(normalizeOrigin("http://[::1]:9000/")).toBe("http://[::1]:9000");
    expect(normalizeOrigin("bücher.de")).toBe("https://xn--bcher-kva.de");
    expect(normalizeOrigin("my_app.local")).toBe("https://my_app.local");
  });

  it("asks for a password only when adding", () => {
    const form = { ...EMPTY_LOGIN, origin: "github.com", identifier: "me" };
    expect(loginProblem({ ...EMPTY_LOGIN }, false)).toBe("origin");
    expect(loginProblem({ ...form, identifier: " " }, false)).toBe("identifier");
    expect(loginProblem(form, false)).toBe("password");
    expect(loginProblem(form, true)).toBeNull();
  });

  it("leaves blank secrets out of an edit so the gateway keeps them", () => {
    const form = { ...EMPTY_LOGIN, origin: "github.com", identifier: " me ", label: "" };
    expect(loginParams({ ...form, password: "pw", otpSecret: " KEY " }, null)).toEqual({
      kind: "login",
      label: "github.com",
      origin: "https://github.com",
      secret: { identifier_type: "email", identifier: "me", password: "pw", otp_secret: "KEY" },
    });
    expect(loginParams(form, item({ id: "v9" }))).toEqual({
      id: "v9",
      label: "github.com",
      origin: "https://github.com",
      secret: { identifier_type: "email", identifier: "me" },
    });
  });

  it("names the bot on every call", async () => {
    const calls: [string, Record<string, unknown>][] = [];
    const api = vaultApi(async <T>(method: string, params: Record<string, unknown>) => {
      calls.push([method, params]);
      return { items: [], sources: [], removed: true } as T;
    }, "pesquisa");
    await api.list();
    await api.remove("v1");
    await api.unlock("onepassword", "master");
    expect(calls.map(([method, params]) => [method, params.profile])).toEqual([
      ["vault.list", "pesquisa"],
      ["vault.remove", "pesquisa"],
      ["vault.unlock", "pesquisa"],
    ]);
  });
});
