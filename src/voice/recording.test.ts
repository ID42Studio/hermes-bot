import { describe, expect, it, vi } from "vitest";
import {
  bareMime,
  formatElapsed,
  joinTranscript,
  pickVoiceMime,
  voiceCaptureSupported,
  voiceProblem,
} from "./recording";

vi.mock("../protocol/rest", () => ({ gatewayRest: vi.fn() }));

describe("voice recording helpers", () => {
  it("picks webm/opus first and falls back to mp4 on WebKit", () => {
    expect(pickVoiceMime(() => true)).toBe("audio/webm;codecs=opus");
    expect(pickVoiceMime((mime) => mime === "audio/mp4")).toBe("audio/mp4");
    expect(pickVoiceMime(() => false)).toBe("");
    expect(
      pickVoiceMime((mime) => {
        if (mime.startsWith("audio/webm")) throw new Error("unknown codec");
        return mime === "audio/ogg";
      }),
    ).toBe("audio/ogg");
  });

  it("needs both the microphone API and a recorder", () => {
    const getUserMedia = () => undefined;
    expect(
      voiceCaptureSupported({
        navigator: { mediaDevices: { getUserMedia } },
        MediaRecorder: class {},
      }),
    ).toBe(true);
    expect(voiceCaptureSupported({ navigator: {}, MediaRecorder: class {} })).toBe(false);
    expect(voiceCaptureSupported({ navigator: { mediaDevices: { getUserMedia } } })).toBe(false);
  });

  it("formats the elapsed time as minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(7.9)).toBe("0:07");
    expect(formatElapsed(90)).toBe("1:30");
    expect(formatElapsed(-3)).toBe("0:00");
  });

  it("adds what was said after the typed text", () => {
    expect(joinTranscript("", " hello ")).toBe("hello");
    expect(joinTranscript("Look at", "the report")).toBe("Look at the report");
    expect(joinTranscript("First line\n", "second")).toBe("First line\nsecond");
    expect(joinTranscript("kept", "   ")).toBe("kept");
  });

  it("sends the bare type the gateway maps to a file extension", () => {
    expect(bareMime("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(bareMime("Audio/MP4")).toBe("audio/mp4");
    expect(bareMime("")).toBe("audio/webm");
  });

  it("names each failure the composer can show", () => {
    expect(voiceProblem(new DOMException("no", "NotAllowedError")).problem).toBe("denied");
    expect(voiceProblem(new DOMException("none", "NotFoundError")).problem).toBe("noMic");
    expect(voiceProblem(new DOMException("busy", "NotReadableError")).problem).toBe("busyMic");
    expect(voiceProblem(new Error("voice-empty")).problem).toBe("empty");
    expect(voiceProblem(new Error("http|HTTP 404: Not Found")).problem).toBe("unsupported");
    expect(voiceProblem(new Error("invalid_url|Refused path")).problem).toBe("unsupported");
    expect(voiceProblem(new Error("http|HTTP 400: No STT provider configured"))).toEqual({
      problem: "failed",
      detail: "No STT provider configured",
    });
  });
});

describe("transcribeClip", () => {
  it("posts the clip as a data URL for the bot's profile and returns the transcript", async () => {
    const { gatewayRest } = await import("../protocol/rest");
    const { transcribeClip } = await import("./transcribe");
    const rest = vi.mocked(gatewayRest);
    rest.mockResolvedValueOnce({ ok: true, transcript: " Olá, bot. " });
    const text = await transcribeClip(
      "http://gw",
      "pesquisa",
      "audio/webm;codecs=opus",
      new Uint8Array([1, 2, 3]),
    );
    expect(text).toBe("Olá, bot.");
    expect(rest).toHaveBeenCalledWith(
      "http://gw",
      "POST",
      "/api/audio/transcribe?profile=pesquisa",
      {
        data_url: "data:audio/webm;base64,AQID",
        mime_type: "audio/webm",
      },
    );
  });

  it("treats an empty transcript as nothing heard", async () => {
    const { gatewayRest } = await import("../protocol/rest");
    const { transcribeClip } = await import("./transcribe");
    vi.mocked(gatewayRest).mockResolvedValueOnce({ ok: true, transcript: "" });
    await expect(transcribeClip("http://gw", "", "audio/mp4", new Uint8Array([1]))).rejects.toThrow(
      "voice-empty",
    );
  });
});
