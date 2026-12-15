import { describe, expect, it } from "vitest";
import { filesInConversation } from "./collect";

describe("filesInConversation", () => {
  it("lists each file once, newest first, and skips status rows", () => {
    const files = filesInConversation([
      { kind: "message", id: "1", role: "assistant", text: "MEDIA:/root/.hermes/out/a.pdf" },
      { kind: "status", id: "2", text: "MEDIA:/root/.hermes/out/skip.pdf" },
      {
        kind: "message",
        id: "3",
        role: "assistant",
        text: "Again MEDIA:/root/.hermes/out/a.pdf and MEDIA:/root/.hermes/out/b.html",
      },
    ]);
    expect(files.map((file) => file.name)).toEqual(["a.pdf", "b.html"]);
  });
});
