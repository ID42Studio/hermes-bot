import { describe, expect, it } from "vitest";
import { redact } from "../debug";
import {
  acceptsServerRequest,
  approvalChoices,
  approvalJobs,
  classifySlash,
  declinedValue,
  followUp,
  modelOptions,
  redactValue,
  rpcResult,
  saveLoginAnswer,
  sensitiveText,
  slashCommands,
  slashQuery,
} from "./native";
import { updateQueueText } from "./queue";

describe("hermes native prompts", () => {
  it("accepts approval, clarify, sudo and secret, and offers the choices the gateway takes", () => {
    expect(acceptsServerRequest("approval")).toBe(true);
    expect(acceptsServerRequest("clarify")).toBe(true);
    expect(acceptsServerRequest("sudo")).toBe(true);
    expect(acceptsServerRequest("secret")).toBe(true);
    expect(acceptsServerRequest("vault.save_login")).toBe(true);
    expect(acceptsServerRequest("vault.unlock_prompt")).toBe(true);
    expect(acceptsServerRequest("vault.code")).toBe(true);
    expect(acceptsServerRequest("preview.open")).toBe(false);
    expect(approvalChoices(undefined)).toEqual(["once", "session", "always", "deny"]);
    expect(approvalChoices(["once", "deny", "session", "always"])).toEqual([
      "once",
      "session",
      "always",
      "deny",
    ]);
    expect(approvalChoices(["once", "deny"])).toEqual(["once", "deny"]);
    expect(approvalChoices(["deny", "later"])).toEqual(["deny", "later"]);
    expect(
      approvalJobs([{ index: 1, name: "Backup", summary: "every Sunday" }, { index: 2 }, null]),
    ).toEqual(["Backup: every Sunday"]);
  });

  it("follows a card with the named respond method and keeps secrets out of the log", () => {
    expect(
      followUp("approval", { session_id: "s1", request_id: "r1" }, { choice: "session" }),
    ).toEqual({
      method: "approval.respond",
      params: { session_id: "s1", request_id: "r1", choice: "session" },
      quiet: false,
    });
    expect(
      followUp(
        "clarify",
        { session_id: "s1", request_id: "c1" },
        { answers: { q1: "Friday" }, outcome: "submitted" },
      ),
    ).toBeNull();
    const secret = followUp("secret", { session_id: "s1", request_id: "k1" }, { value: "hunter2" });
    expect(secret?.quiet).toBe(true);
    expect(secret?.method).toBe("request.answer");
    expect(secret?.params).toEqual({
      id: "k1",
      result: { value: "hunter2" },
      profile: undefined,
    });
    expect(rpcResult({ value: "hunter2", quiet: true })).toEqual({ value: "hunter2" });
    const line = redact(redactValue("request failed secret=hunter2 token hunter2", "hunter2"));
    expect(line).not.toContain("hunter2");
    expect(line).toContain("[redacted]");

    const saved = saveLoginAnswer("  ada@example.test  ", 'quo"te');
    expect(JSON.parse(saved.value)).toEqual({
      identifier: "ada@example.test",
      password: 'quo"te',
    });
    expect(declinedValue()).toEqual({ value: "" });
    expect(followUp("vault.save_login", { session_id: "s1" }, saved)).toBeNull();
    expect(followUp("vault.unlock_prompt", { session_id: "s1" }, { value: "master" })).toBeNull();
    expect(followUp("vault.code", { session_id: "s1" }, { value: "123456" })).toBeNull();
    const quiet = sensitiveText(saved).reduce(
      (text, piece) => redactValue(text, piece),
      `failed ${saved.value} and quo"te`,
    );
    expect(quiet).not.toContain("quo");
    expect(quiet).not.toContain("ada@example.test");
  });

  it("routes slash text, lists commands, and edits a queued prompt", () => {
    expect(slashQuery("/he")).toBe("he");
    expect(slashQuery("/help me")).toBeNull();
    expect(classifySlash("/btw qual o prazo")).toEqual({ mode: "btw", text: "qual o prazo" });
    expect(classifySlash("/background gera o pdf")).toEqual({
      mode: "background",
      text: "gera o pdf",
    });
    expect(classifySlash("/help")).toEqual({ mode: "slash", text: "/help" });
    expect(
      slashCommands({ commands: [{ name: "/help", description: "Ajuda" }, { name: "nope" }] }),
    ).toEqual([{ name: "/help", description: "Ajuda" }]);
    expect(updateQueueText([{ id: "a", text: "um" }], "a", "dois")).toEqual([
      { id: "a", text: "dois" },
    ]);
    expect(
      modelOptions({
        model: "mock-model",
        reasoning: "high",
        fast: true,
        models: [{ id: "mock-model", name: "Mock", reasoning: ["low", "high"] }],
      }),
    ).toMatchObject({
      current: "mock-model",
      reasoning: "high",
      fast: true,
      models: [{ id: "mock-model", label: "Mock" }],
    });
    expect(
      modelOptions({
        model: "claude-sonnet",
        provider: "anthropic",
        providers: [
          {
            slug: "anthropic",
            models: ["claude-sonnet"],
            capabilities: { "claude-sonnet": { reasoning_efforts: ["low", "high", "nope"] } },
          },
        ],
      }).models,
    ).toEqual([
      {
        id: "claude-sonnet",
        label: "claude-sonnet",
        provider: "anthropic",
        reasoning: ["low", "high"],
        supportsFast: null,
      },
    ]);
    expect(
      modelOptions({
        providers: [
          {
            slug: "ollama-cloud",
            models: ["deepseek", "plain"],
            capabilities: {
              deepseek: { fast: false, reasoning: false },
              plain: { fast: true, reasoning: true },
            },
          },
        ],
      }).models,
    ).toEqual([
      {
        id: "deepseek",
        label: "deepseek",
        provider: "ollama-cloud",
        reasoning: [],
        supportsFast: false,
      },
      {
        id: "plain",
        label: "plain",
        provider: "ollama-cloud",
        reasoning: ["none", "minimal", "low", "medium", "high", "xhigh", "max"],
        supportsFast: true,
      },
    ]);
    expect(
      modelOptions({
        models: [{ id: "fast-only", name: "Fast only", fast: true, reasoning: false }],
      }).models[0],
    ).toMatchObject({ reasoning: [], supportsFast: true });
  });
});
