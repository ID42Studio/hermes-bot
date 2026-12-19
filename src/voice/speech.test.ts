import { describe, expect, it, vi } from "vitest";
import { clipFromDataUrl, speakableText, synthesizeSpeech } from "./speech";

vi.mock("../protocol/rest", () => ({ gatewayRest: vi.fn() }));

describe("reading replies aloud", () => {
  it("leaves out previews and code blocks", () => {
    const reply =
      'Here is the page.\n\n::preview{file="index.html"}\n\n```js\nconsole.log(1)\n```\nDone.';
    expect(speakableText(reply)).toBe("Here is the page. Done.");
  });

  it("cuts a long reply at a sentence end", () => {
    const reply = `${"One sentence here. ".repeat(20)}`;
    const spoken = speakableText(reply, 100);
    expect(spoken.length).toBeLessThanOrEqual(100);
    expect(spoken.endsWith(".")).toBe(true);
  });

  it("reads the audio out of a data URL", () => {
    const clip = clipFromDataUrl("data:audio/mpeg;base64,AQID");
    expect(clip.mime).toBe("audio/mpeg");
    expect([...clip.bytes]).toEqual([1, 2, 3]);
    expect(() => clipFromDataUrl("https://example.com/a.mp3")).toThrow();
  });

  it("asks the gateway with the bot's profile", async () => {
    const { gatewayRest } = await import("../protocol/rest");
    vi.mocked(gatewayRest).mockResolvedValueOnce({
      ok: true,
      data_url: "data:audio/ogg;base64,AQ==",
    });
    const clip = await synthesizeSpeech("http://gw", "pesquisa", "Olá");
    expect(clip.mime).toBe("audio/ogg");
    expect(gatewayRest).toHaveBeenCalledWith(
      "http://gw",
      "POST",
      "/api/audio/speak?profile=pesquisa",
      {
        text: "Olá",
      },
    );
  });
});
