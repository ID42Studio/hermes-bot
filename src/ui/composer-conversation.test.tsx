/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate, type MessageKey } from "../i18n";
import { Composer } from "./composer";
import { SpeechContext, type SpeakOutcome, type Speech } from "./speech-context";
import type { ReplyView } from "./useVoiceConversation";
import { resetOverlayState } from "./overlays";

vi.mock("../voice/transcribe", () => ({ transcribeClip: vi.fn() }));

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const tracks: { stopped: boolean }[] = [];
let recorders: FakeRecorder[] = [];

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

describe("hands-free conversation", () => {
  let host: HTMLDivElement;
  let root: Root;
  let now = 0;
  const sent: string[] = [];
  let speech: Speech;
  let finishSpeaking: (() => void) | null = null;

  async function render(lastReply: ReplyView | null, streaming = false, room = false) {
    await act(async () => {
      root.render(
        <SpeechContext.Provider value={speech}>
          <Composer
            t={t}
            streaming={streaming}
            disabled={false}
            placeholder=""
            quote={null}
            onCancelQuote={() => {}}
            serverUrl="http://gw"
            profile="pesquisa"
            room={room}
            sessionId="s1"
            onComplete={async () => []}
            queue={[]}
            onEditQueue={() => {}}
            onRemoveQueue={() => {}}
            onSlash={async () => []}
            onSend={async (text) => {
              sent.push(text);
              return true;
            }}
            onStop={() => {}}
            lastReply={lastReply}
          />
        </SpeechContext.Provider>,
      );
    });
  }

  beforeEach(async () => {
    resetOverlayState();
    recorders = [];
    tracks.length = 0;
    sent.length = 0;
    now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    Reflect.set(globalThis, "MediaRecorder", FakeRecorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const track = { stopped: false, stop: () => (track.stopped = true) };
          tracks.push(track);
          return { getTracks: () => [track] };
        },
      },
    });
    speech = {
      available: true,
      speakingId: null,
      phase: "idle",
      speak: vi.fn(
        () =>
          new Promise<SpeakOutcome>((resolve) => {
            finishSpeaking = () => resolve("done");
          }),
      ),
      stop: vi.fn(),
      unlock: vi.fn(),
      problem: null,
    };
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    Reflect.deleteProperty(globalThis, "MediaRecorder");
  });

  it("listens, sends, reads the reply and listens again", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockResolvedValueOnce("Qual a agenda de hoje?");
    await render({ id: "a1", text: "Bom dia." });
    await click(get("voice-conversation"));
    await settle();
    expect(speech.unlock).toHaveBeenCalled();
    expect(recorders).toHaveLength(1);
    expect(get("voice-bar").textContent).toContain(t("voice.yourTurn"));
    now += 3000;
    await click(get("voice-done"));
    await settle();
    expect(sent).toEqual(["Qual a agenda de hoje?"]);
    // The field stays empty: what was said went straight to the bot.
    expect((get("composer") as HTMLTextAreaElement).value).toBe("");
    expect(get("voice-bar").textContent).toContain(t("voice.waiting"));
    // Still streaming: nothing is read yet.
    await render({ id: "a2", text: "Você tem", streaming: true }, true);
    expect(speech.speak).not.toHaveBeenCalled();
    await render({ id: "a2", text: "Você tem duas reuniões." });
    await settle();
    expect(speech.speak).toHaveBeenCalledWith("a2", "Você tem duas reuniões.");
    expect(get("voice-bar").textContent).toContain(t("voice.speaking"));
    await act(async () => finishSpeaking?.());
    await settle();
    expect(recorders).toHaveLength(2);
    await click(get("voice-cancel"));
    await settle();
    expect(find("voice-bar")).toBeNull();
    expect(tracks.every((track) => track.stopped)).toBe(true);
  });

  it("stops reading and listens when interrupted", async () => {
    const { transcribeClip } = await import("../voice/transcribe");
    vi.mocked(transcribeClip).mockResolvedValueOnce("Oi");
    await render(null);
    await click(get("voice-conversation"));
    await settle();
    now += 2000;
    await click(get("voice-done"));
    await settle();
    await render({ id: "a1", text: "Olá! Como posso ajudar?" });
    await settle();
    await click(get("voice-interrupt"));
    await settle();
    expect(speech.stop).toHaveBeenCalled();
    expect(recorders).toHaveLength(2);
  });

  it("is not offered in a room", async () => {
    await render(null, false, true);
    expect(find("voice-conversation")).toBeNull();
    expect(find("voice-start")).not.toBeNull();
  });
});
