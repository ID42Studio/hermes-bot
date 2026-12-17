import { describe, expect, it } from "vitest";
import {
  createBody,
  draftFromServer,
  draftProblem,
  emptyDraft,
  joinCommandLine,
  parseMcp,
  parseOAuthFlow,
  restoreBody,
  splitCommandLine,
  type McpDraft,
} from "./mcp";

const none = new Set<string>();

describe("MCP servers", () => {
  it("reads the gateway summary", () => {
    expect(
      parseMcp({
        servers: [
          {
            name: "github",
            transport: "http",
            url: "https://api.githubcopilot.com/mcp/",
            command: null,
            args: [],
            env: {},
            auth: "oauth",
            enabled: false,
            source: "config",
            plugin: null,
          },
          {
            name: "files",
            transport: "stdio",
            command: "npx",
            args: ["-y", "server-filesystem", "/home/me"],
            env: { TOKEN: "abcd...wxyz" },
            source: "plugin",
            plugin: "toolkit",
          },
          { name: "" },
        ],
      }),
    ).toEqual([
      {
        name: "github",
        enabled: false,
        transport: "http",
        url: "https://api.githubcopilot.com/mcp/",
        command: "",
        args: [],
        env: {},
        auth: "oauth",
        plugin: "",
      },
      {
        name: "files",
        enabled: true,
        transport: "stdio",
        url: "",
        command: "npx",
        args: ["-y", "server-filesystem", "/home/me"],
        env: { TOKEN: "abcd...wxyz" },
        auth: "none",
        plugin: "toolkit",
      },
    ]);
  });

  it("splits and joins a command line with quotes", () => {
    expect(splitCommandLine(`npx -y pkg "/home/me/My Files" 'a b' c\\ d`)).toEqual([
      "npx",
      "-y",
      "pkg",
      "/home/me/My Files",
      "a b",
      "c d",
    ]);
    expect(splitCommandLine(`uvx "open`)).toBeNull();
    expect(splitCommandLine("   ")).toEqual([]);
    expect(splitCommandLine(`run ""`)).toEqual(["run", ""]);
    const line = joinCommandLine("npx", ["-y", "/home/me/My Files", 'say "hi"']);
    expect(line).toBe(`npx -y "/home/me/My Files" "say \\"hi\\""`);
    expect(splitCommandLine(line)).toEqual(["npx", "-y", "/home/me/My Files", 'say "hi"']);
  });

  it("checks the form before saving", () => {
    const local: McpDraft = { ...emptyDraft(), name: "files", commandLine: "npx -y pkg" };
    expect(draftProblem(local, none)).toBeNull();
    expect(draftProblem({ ...local, name: "my server" }, none)).toBe("name");
    expect(draftProblem(local, new Set(["files"]))).toBe("nameTaken");
    expect(draftProblem({ ...local, commandLine: " " }, none)).toBe("command");
    expect(draftProblem({ ...local, commandLine: `npx "x` }, none)).toBe("quote");
    expect(draftProblem({ ...local, env: [{ key: "1BAD", value: "x" }] }, none)).toBe("envKey");
    expect(draftProblem({ ...local, env: [{ key: "KEY", value: "" }] }, none)).toBe("envValue");
    expect(draftProblem({ ...local, env: [{ key: "", value: "" }] }, none)).toBeNull();

    const remote: McpDraft = {
      ...emptyDraft(),
      name: "gh",
      kind: "remote",
      url: "https://x.dev/mcp",
    };
    expect(draftProblem(remote, none)).toBeNull();
    expect(draftProblem({ ...remote, url: "ftp://x.dev" }, none)).toBe("url");
    expect(draftProblem({ ...remote, url: "x.dev" }, none)).toBe("url");
    expect(draftProblem({ ...remote, auth: "header" }, none)).toBe("token");
  });

  it("builds the create body the gateway accepts", () => {
    expect(
      createBody({
        ...emptyDraft(),
        name: " files ",
        commandLine: `npx -y pkg "/home/me/My Files"`,
        env: [
          { key: "API_KEY", value: "secret" },
          { key: "", value: "" },
        ],
        url: "ignored",
      }),
    ).toEqual({
      name: "files",
      command: "npx",
      args: ["-y", "pkg", "/home/me/My Files"],
      env: { API_KEY: "secret" },
    });
    expect(createBody({ ...emptyDraft(), name: "bare", commandLine: "server" })).toEqual({
      name: "bare",
      command: "server",
    });
    expect(
      createBody({
        ...emptyDraft(),
        name: "gh",
        kind: "remote",
        url: " https://x.dev/mcp ",
        auth: "header",
        token: " tok ",
        commandLine: "ignored",
      }),
    ).toEqual({ name: "gh", url: "https://x.dev/mcp", auth: "header", bearer_token: "tok" });
    expect(
      createBody({
        ...emptyDraft(),
        name: "gh",
        kind: "remote",
        url: "https://x.dev",
        auth: "oauth",
      }),
    ).toEqual({ name: "gh", url: "https://x.dev", auth: "oauth" });
  });

  it("starts an edit without the masked secrets", () => {
    const [server] = parseMcp([
      { name: "files", command: "npx", args: ["-y", "a b"], env: { KEY: "***" } },
    ]);
    expect(draftFromServer(server)).toEqual({
      name: "files",
      kind: "local",
      commandLine: `npx -y "a b"`,
      env: [{ key: "KEY", value: "" }],
      url: "",
      auth: "none",
      token: "",
    });
  });

  it("reads the OAuth flow status", () => {
    expect(
      parseOAuthFlow({
        flow_id: "f1",
        status: "authorization_required",
        authorization_url: "https://auth.example/a",
        error: null,
      }),
    ).toEqual({
      id: "f1",
      status: "authorization_required",
      url: "https://auth.example/a",
      error: "",
    });
    expect(
      parseOAuthFlow({ flow_id: "f1", status: "weird", discovery_error: "no metadata" }),
    ).toEqual({ id: "f1", status: "starting", url: "", error: "no metadata" });
  });

  it("rebuilds a removed server with the secrets typed in the form", () => {
    const [local] = parseMcp([
      { name: "docs", command: "npx", args: ["-y", "docs-mcp"], env: { KEY: "***" } },
    ]);
    const draft = {
      ...draftFromServer(local),
      commandLine: "uvx other",
      env: [{ key: "KEY", value: "s" }],
    };
    expect(restoreBody(local, draft)).toEqual({
      name: "docs",
      command: "npx",
      args: ["-y", "docs-mcp"],
      env: { KEY: "s" },
    });
    // A variable of the old server that the form dropped cannot be put back.
    expect(restoreBody(local, { ...draft, env: [] })).toBeNull();

    const [remote] = parseMcp([
      { name: "api", transport: "http", url: "https://mcp.example/x", auth: "header" },
    ]);
    const typed = { ...draftFromServer(remote), token: " tok " };
    expect(restoreBody(remote, typed)).toEqual({
      name: "api",
      url: "https://mcp.example/x",
      auth: "header",
      bearer_token: "tok",
    });
    expect(restoreBody(remote, { ...typed, auth: "none" })).toBeNull();

    const [oauth] = parseMcp([
      { name: "linear", url: "https://mcp.linear.app/mcp", auth: "oauth" },
    ]);
    expect(restoreBody(oauth, emptyDraft())).toEqual({
      name: "linear",
      url: "https://mcp.linear.app/mcp",
      auth: "oauth",
    });
  });
});
