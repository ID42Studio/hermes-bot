import { describe, expect, it } from "vitest";
import { lastAssistantPreview, noteReply, plainPreview, roomPreview } from "./preview";

describe("sidebar previews", () => {
  it("strips markdown and keeps the start of the bot's last reply", () => {
    const plain = plainPreview(
      "**Hello**\n\n| Feature | State |\n| --- | --- |\n| Chat | continuous |\n\n`code`",
    );
    expect(plain.startsWith("Hello")).toBe(true);
    expect(plain).toContain("Chat continuous");
    expect(plain).not.toContain("|");
    expect(plain).toContain("code");

    expect(
      lastAssistantPreview([
        { role: "user", text: "Hi" },
        { role: "assistant", text: "" },
        { role: "assistant", text: "I can chat and show a table." },
      ]),
    ).toBe("I can chat and show a table.");
    expect(lastAssistantPreview([{ role: "user", text: "only the user" }])).toBe("");
  });

  it("prefixes a room line with the speaker and marks other bots unread", () => {
    expect(
      roomPreview([
        { kind: "message.user", payload: { text: "Let us align" } },
        { kind: "tool.complete", payload: { text: "ignored" } },
        {
          kind: "message.member",
          actor: { display_name: "Hermes" },
          payload: { text: "I can start with the scope." },
        },
      ]),
    ).toEqual({ speaker: "Hermes", text: "I can start with the scope." });

    const next = noteReply(
      {
        default: { text: "before", sessionId: "s-bot", unread: false },
        pesquisa: { text: "", sessionId: "s-other", unread: false },
      },
      "s-other",
      "New reply",
      "default",
    );
    expect(next.pesquisa).toEqual({ text: "New reply", sessionId: "s-other", unread: true });
    expect(next.default.unread).toBe(false);
  });
});
