import { describe, expect, it } from "vitest";
import { canReply, composeOutgoing, replyGesture, splitQuoted, type QuoteDraft } from "./quote";

const bot: QuoteDraft = {
  author: "Pesquisa",
  excerpt: "The trip notes are ready.",
  targetId: "m1",
  mention: "pesquisa",
};
const user: QuoteDraft = { author: "Você", excerpt: "terminaram?", targetId: "m2" };

describe("message replies", () => {
  it("quotes the author and mentions a room bot in the reply body", () => {
    const sent = composeOutgoing("sim, o plano fechou", bot);
    expect(sent.startsWith("> Pesquisa: The trip notes are ready.\n\n")).toBe(true);
    expect(sent.endsWith("@pesquisa sim, o plano fechou")).toBe(true);
    expect(splitQuoted(sent)).toEqual({
      author: "Pesquisa",
      excerpt: "The trip notes are ready.",
      body: "@pesquisa sim, o plano fechou",
    });
  });

  it("leaves a one-to-one reply and a reply to the user without a mention", () => {
    const sent = composeOutgoing("pode repetir?", user);
    expect(sent).toBe("> Você: terminaram?\n\npode repetir?");
    expect(sent.includes("@")).toBe(false);
  });

  it("keeps two ordinary messages as plain text", () => {
    expect(splitQuoted("primeira")).toBeNull();
    expect(splitQuoted("segunda")).toBeNull();
  });

  it("offers reply on assistant and room messages, not on the user's own", () => {
    expect(canReply({ role: "user", text: "Hi" })).toBe(false);
    expect(canReply({ role: "assistant", text: "The client asked for a quote." })).toBe(true);
    expect(canReply({ role: "assistant", text: "Still writing", streaming: true })).toBe(false);
    expect(canReply({ role: "assistant", text: "   " })).toBe(false);
    expect(canReply({ role: "assistant", text: "I can start with the scope." })).toBe(true);
  });

  it("treats a long-press or a left swipe as reply and a vertical drag as scroll", () => {
    expect(replyGesture({ x: 10, y: 10 }, { x: 12, y: 11 }, 500)).toBe("reply");
    expect(replyGesture({ x: 80, y: 20 }, { x: 20, y: 24 }, 200)).toBe("reply");
    expect(replyGesture({ x: 10, y: 10 }, { x: 12, y: 80 }, 200)).toBe("ignore");
  });
});
