/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "../i18n";
import { Composer } from "./composer";
import { resetOverlayState } from "./overlays";

vi.mock("../voice/transcribe", () => ({ transcribeClip: vi.fn() }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const tracks: { stopped: boolean }[] = [];
let recorders: FakeRecorder[] = [];
let micError: Error | null = null;

class FakeRecorder {
  static isTypeSupported(mime: string) {
    return mime === "audio/webm;codecs=opus";
  }
  state: "inactive" | "recording" = "inactive";
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? "";
    recorders.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])]) });
    this.onstop?.();
  }
}

function t(key: MessageKey) {
  return translate("pt-BR", key);
}

function find(testId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
}

function get(testId: string): HTMLElement {
  const node = find(testId);
  if (!node) throw new Error(`missing [data-testid="${testId}"]`);
  return node;
}

async function click(node: HTMLElement) {
  await act(async () => {
    node.click();
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("voice input in the composer", () => {
  let host: HTMLDivElement;
  let root: Root;
  let now = 0;

  beforeEach(async () => {
    resetOverlayState();
    recorders = [];
    tracks.length = 0;
    micError = null;
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    Reflect.set(globalThis, "MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          if (micError) throw micError;
          const track = { stopped: false, stop: () => (track.stopped = true) };
          tracks.push(track);
          return { getTracks: () => [track] };
        },
      },
    });
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <Composer
          t={t}
          streaming={false}
          disabled={false}
          placeholder=""
          quote={null}
          onCancelQuote={() => {}}
          serverUrl="http://gw"
          profile="pesquisa"
          room={false}
          sessionId="s1"
          onComplete={async () => []}
          queue={[]}
          onEditQueue={() => {}}
          onRemoveQueue={() => {}}
          onSlash={async () => []}
          onSend={async () => true}
          onStop={() => {}}
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    Reflect.deleteProperty(globalThis, "MediaRecorder");
  });

  it("records, transcribes for the open bot and puts the words in the field", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockResolvedValueOnce("Resuma o relatório");
    await click(get("voice-start"));
    expect(get("voice-bar").textContent).toContain(t("voice.listening"));
    expect(find("send")).toBeNull();
    now += 3000;
    await click(get("voice-done"));
    await settle();
    expect(transcribeClip).toHaveBeenCalledWith(
      "http://gw",
      "pesquisa",
      "audio/webm;codecs=opus",
      expect.any(Uint8Array),
    );
    expect((get("composer") as HTMLTextAreaElement).value).toBe("Resuma o relatório");
    expect(find("voice-bar")).toBeNull();
    expect(tracks.every((track) => track.stopped)).toBe(true);
  });

  it("throws the clip away on cancel and frees the microphone", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    await click(get("voice-start"));
    now += 3000;
    await click(get("voice-cancel"));
    await settle();
    expect(transcribeClip).not.toHaveBeenCalled();
    expect(find("voice-bar")).toBeNull();
    expect(get("send")).toBeTruthy();
    expect(tracks.every((track) => track.stopped)).toBe(true);
  });

  it("says why when the microphone is refused", async () => {
    micError = new DOMException("denied", "NotAllowedError");
    await click(get("voice-start"));
    await settle();
    expect(host.textContent).toContain(t("voice.denied"));
    expect(recorders).toHaveLength(0);
  });

  it("says when the gateway has no transcription", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockRejectedValueOnce(new Error("http|HTTP 404: Not Found"));
    await click(get("voice-start"));
    now += 2000;
    await click(get("voice-done"));
    await settle();
    expect(host.textContent).toContain(t("voice.unsupported"));
    expect((get("composer") as HTMLTextAreaElement).value).toBe("");
  });

  it("ignores a tap too short to hold any words", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    await click(get("voice-start"));
    now += 200;
    await click(get("voice-done"));
    await settle();
    expect(transcribeClip).not.toHaveBeenCalled();
    expect(host.textContent).toContain(t("voice.empty"));
  });
});
