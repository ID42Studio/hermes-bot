import { describe, expect, it } from "vitest";
import { keyNameProblem, listedKeyNames, parseKeys } from "./keys";

const payload = {
  OPENAI_API_KEY: { category: "provider", is_set: true, is_password: true },
  BRAVE_API_KEY: {
    category: "tool",
    is_set: false,
    is_password: true,
    description: "Brave Search",
    url: "https://brave.com/search/api/",
    tools: ["web_search", 3],
  },
  BROWSERBASE_PROJECT_ID: { category: "tool", is_set: true, is_password: false },
  TELEGRAM_BOT_TOKEN: { category: "tool", channel_managed: true, is_set: true },
  BROWSER_SESSION_TIMEOUT: { category: "setting", is_set: true },
  my_script_token: { category: "custom", custom: true, is_set: true },
  BAD_URL_KEY: { category: "tool", url: "javascript:alert(1)" },
  "not a name": { category: "custom" },
};

describe("keys", () => {
  it("keeps tool and custom rows, set first, and never a value", () => {
    const rows = parseKeys(payload);
    expect(rows.map((row) => row.key)).toEqual([
      "BROWSERBASE_PROJECT_ID",
      "my_script_token",
      "BAD_URL_KEY",
      "BRAVE_API_KEY",
    ]);
    const brave = rows.find((row) => row.key === "BRAVE_API_KEY")!;
    expect(brave).toMatchObject({
      group: "tool",
      set: false,
      password: true,
      url: "https://brave.com/search/api/",
      tools: ["web_search"],
    });
    expect(rows.find((row) => row.key === "BROWSERBASE_PROJECT_ID")!.password).toBe(false);
    expect(rows.find((row) => row.key === "my_script_token")).toMatchObject({
      group: "custom",
      password: true,
    });
    expect(rows.find((row) => row.key === "BAD_URL_KEY")!.url).toBe("");
    expect(JSON.stringify(rows)).not.toContain("redacted");
  });

  it("reads a wrapped listing and an empty one", () => {
    expect(parseKeys({ env: { A_KEY: { category: "tool" } } }).map((row) => row.key)).toEqual([
      "A_KEY",
    ]);
    expect(parseKeys(null)).toEqual([]);
    expect(parseKeys([])).toEqual([]);
  });

  it("lists every valid name for the custom-name check", () => {
    expect(listedKeyNames(payload)).not.toContain("not a name");
    expect(listedKeyNames(payload)).toContain("OPENAI_API_KEY");
  });

  it("checks a new custom name like the gateway does", () => {
    const taken = ["OPENAI_API_KEY"];
    expect(keyNameProblem("  ", taken)).toBe("empty");
    expect(keyNameProblem("1KEY", taken)).toBe("shape");
    expect(keyNameProblem("MY-KEY", taken)).toBe("shape");
    expect(keyNameProblem("openai_api_key", taken)).toBe("taken");
    expect(keyNameProblem("_my_key2", taken)).toBeNull();
  });
});
