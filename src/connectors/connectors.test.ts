import { describe, expect, it } from "vitest";
import {
  connectLink,
  connectorsApi,
  isMine,
  joinConnectors,
  normalizeAlias,
  operationOutcome,
  parseAccounts,
  parseCatalog,
  parseList,
  parseOperation,
  parsePolicy,
  refusalReason,
  OPEN_POLICY,
  type ConnectorRequest,
} from "./connectors";

const account = (patch: Record<string, unknown>) => ({
  connection_id: "c1",
  connector: "gmail",
  status: "active",
  label: "me@example.com",
  alias: null,
  active: true,
  disabled: false,
  created_at: "2026-12-01T00:00:00Z",
  ...patch,
});

describe("connector parsing", () => {
  it("keeps catalog rows with a slug and only https logos", () => {
    const rows = parseCatalog({
      connectors: [
        { slug: "gmail", name: "Gmail", logo_url: "https://cdn.example/gmail.svg" },
        { slug: "notion", logo_url: "javascript:alert(1)" },
        { name: "No slug" },
        null,
      ],
    });
    expect(rows.map((row) => [row.slug, row.name, row.logoUrl])).toEqual([
      ["gmail", "Gmail", "https://cdn.example/gmail.svg"],
      ["notion", "notion", ""],
    ]);
  });

  it("reads the list's availability and drops unknown statuses", () => {
    expect(parseList({ available: false, connectors: [] }).available).toBe(false);
    const { available, rows } = parseList({
      available: true,
      connectors: [
        { connector: "gmail", enabled: true, connected: true, connection_status: "odd" },
      ],
    });
    expect(available).toBe(true);
    expect(rows[0]).toMatchObject({ connector: "gmail", connected: true, connectionStatus: null });
  });

  it("drops accounts without an id or a known status", () => {
    const rows = parseAccounts({
      accounts: [account({}), account({ connection_id: "" }), account({ status: "weird" })],
    });
    expect(rows.map((row) => row.connectionId)).toEqual(["c1"]);
  });

  it("splits the bot's own rules from the layers above it", () => {
    const policy = parsePolicy({
      layers: [
        { kind: "org", revision: "r0", body: { mode: "allow", connectors: ["gmail"], tools: {} } },
        {
          kind: "member",
          revision: "r1",
          body: { mode: "deny", disabled_connectors: ["slack"], tools: {} },
        },
      ],
    });
    expect(policy.member?.revision).toBe("r1");
    const cards = joinConnectors({
      catalog: parseCatalog({ connectors: [{ slug: "gmail" }, { slug: "slack" }] }),
      rows: [],
      accounts: [],
      policy,
    });
    expect(cards.map((card) => [card.slug, card.state])).toEqual([
      ["gmail", "available"],
      ["slack", "blocked"],
    ]);
  });
});

describe("joinConnectors", () => {
  const catalog = parseCatalog({
    connectors: [
      { slug: "gmail", name: "Gmail" },
      { slug: "notion", name: "Notion" },
    ],
  });

  it("puts a working account ahead of a broken one and hides retired ones", () => {
    const [gmail, notion] = joinConnectors({
      catalog,
      rows: [],
      accounts: parseAccounts({
        accounts: [
          account({ connection_id: "old", status: "expired", disabled: true }),
          account({ connection_id: "a", status: "expired", status_reason: "Expired" }),
          account({ connection_id: "b" }),
        ],
      }),
      policy: OPEN_POLICY,
    });
    expect(gmail.state).toBe("connected");
    expect(gmail.accounts.map((row) => row.connectionId)).toEqual(["a", "b"]);
    expect(gmail.statusReason).toBe("Expired");
    expect(isMine(gmail)).toBe(true);
    expect(notion.state).toBe("available");
    expect(isMine(notion)).toBe(false);
  });

  it("names an app the catalog does not know and marks one the list turned off", () => {
    const [, , extra] = joinConnectors({
      catalog,
      rows: parseList({
        available: true,
        connectors: [{ connector: "google_drive", enabled: false, connected: false }],
      }).rows,
      accounts: [],
      policy: OPEN_POLICY,
    });
    expect(extra).toMatchObject({ name: "Google drive", state: "off" });
  });
});

describe("sign-in operations", () => {
  it("keeps only https links and reads the outcome", () => {
    const waiting = parseOperation({
      op_id: "op1",
      settled: false,
      targets: [{ name: "gmail", state: "initiated", connect_url: "https://auth.example/x" }],
    })!;
    expect(connectLink(waiting, "gmail")).toBe("https://auth.example/x");
    expect(operationOutcome(waiting, "gmail")).toBe("waiting");
    const unsafe = parseOperation({
      op_id: "op2",
      targets: [{ name: "gmail", state: "initiated", connect_url: "hermes://x" }],
    })!;
    expect(connectLink(unsafe, "gmail")).toBe("");
    const done = parseOperation({
      op_id: "op1",
      settled: true,
      targets: [{ name: "gmail", state: "connected" }],
    })!;
    expect(operationOutcome(done, "gmail")).toBe("connected");
    const lapsed = parseOperation({
      op_id: "op1",
      settled: true,
      targets: [{ name: "gmail", state: "expired" }],
    })!;
    expect(operationOutcome(lapsed, "gmail")).toBe("failed");
    expect(parseOperation({ targets: [] })).toBeNull();
  });
});

describe("normalizeAlias", () => {
  it("turns a typed name into the gateway's alias format", () => {
    expect(normalizeAlias("  Conta Pessoal ")).toBe("conta-pessoal");
    expect(normalizeAlias("work_2")).toBe("work-2");
    expect(normalizeAlias("ção")).toBe("o");
    expect(normalizeAlias("---")).toBe("");
    expect(normalizeAlias("a".repeat(40))).toHaveLength(32);
  });
});

describe("refusalReason", () => {
  it("reads the reason a connector refusal carries", () => {
    expect(refusalReason({ data: { reason: "ALIAS_TAKEN" } })).toBe("ALIAS_TAKEN");
    expect(refusalReason(new Error("x"))).toBe("");
  });
});

describe("connectorsApi", () => {
  function recorder(replies: Record<string, unknown>) {
    const calls: { method: string; params: Record<string, unknown> }[] = [];
    const request: ConnectorRequest = async <T>(
      method: string,
      params: Record<string, unknown>,
    ) => {
      calls.push({ method, params });
      if (method in replies) return replies[method] as T;
      throw new Error(`unexpected ${method}`);
    };
    return { calls, request };
  }

  it("names the bot on every call and stops at an unavailable gateway", async () => {
    const { calls, request } = recorder({ "connectors.list": { available: false } });
    expect(await connectorsApi(request, "pesquisa").load()).toEqual({ available: false });
    expect(calls).toEqual([
      { method: "connectors.list", params: { owner: { type: "account" }, profile: "pesquisa" } },
    ]);
  });

  it("loads without rules as read-only", async () => {
    const { request } = recorder({
      "connectors.list": { available: true, connectors: [] },
      "connectors.catalog": { connectors: [{ slug: "gmail" }] },
      "connectors.accounts": { accounts: [] },
    });
    const result = await connectorsApi(request, "default").load();
    expect(result).toMatchObject({ available: true, canToggle: false });
  });

  it("repairs an unnamed account by id and a named one by its name", async () => {
    const op = { op_id: "op", settled: false, targets: [] };
    const { calls, request } = recorder({ "connectors.connect": op });
    const api = connectorsApi(request, "default");
    const [unnamed] = parseAccounts({ accounts: [account({ status: "expired" })] });
    await api.connect("gmail", { reconnect: true, account: unnamed });
    const [named] = parseAccounts({ accounts: [account({ alias: "work" })] });
    await api.connect("gmail", { reconnect: true, account: named });
    expect(calls[0].params).toMatchObject({ reconnect: true, connection_id: "c1" });
    expect(calls[1].params).toMatchObject({ reconnect: true, alias: "work" });
    expect(calls[1].params).not.toHaveProperty("connection_id");
  });

  it("guards an on/off write with the bot's rules revision", async () => {
    const { calls, request } = recorder({
      "connectors.policy.get": {
        layers: [{ kind: "member", revision: "rev1", body: { mode: "unrestricted" } }],
      },
      "connectors.policy.set": { revision: "rev2" },
    });
    await connectorsApi(request, "default").setEnabled("slack", false);
    expect(calls[1]).toEqual({
      method: "connectors.policy.set",
      params: {
        change: { type: "connector", connector: "slack", enabled: false },
        expected_revision: "rev1",
        profile: "default",
      },
    });
  });
});
