import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { voiceProblem, type VoiceProblem } from "../voice/recording";
import { speakableText, synthesizeSpeech, type SpokenClip } from "../voice/speech";

export type SpeakOutcome = "done" | "stopped" | "failed";

export interface Speech {
  /** False outside a SpeechProvider (tests, previews). */
  available: boolean;
  /** The message being read, or null. */
  speakingId: string | null;
  phase: "idle" | "loading" | "playing";
  /** Reads a reply aloud. Starting another one stops the first. */
  speak: (id: string, reply: string, profile?: string) => Promise<SpeakOutcome>;
  stop: () => void;
  /** Call from a tap: lets later replies play without another tap (Android and WebKit block autoplay). */
  unlock: () => void;
  /** The last failure, cleared by the next read. */
  problem: { problem: VoiceProblem; detail: string; at: number } | null;
}

const idle: Speech = {
  available: false,
  speakingId: null,
  phase: "idle",
  speak: async () => "failed",
  stop: () => {},
  unlock: () => {},
  problem: null,
};

/** Exported for tests, which stand in a fake reader. */
export const SpeechContext = createContext<Speech>(idle);

export function useSpeech(): Speech {
  return useContext(SpeechContext);
}

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  const scope = globalThis as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return scope.AudioContext ?? scope.webkitAudioContext ?? null;
}

/** Plays one clip; resolves when it ends or is stopped. Returns a stopper through `onStop`. */
async function playClip(
  clip: SpokenClip,
  context: AudioContext | null,
  onStop: (stop: () => void) => void,
): Promise<void> {
  if (context) {
    try {
      const copy = clip.bytes.slice().buffer;
      const buffer = await context.decodeAudioData(copy);
      if (context.state === "suspended") {
        // Without a tap behind it, resume() can wait forever: give it a moment, then use the media element.
        await Promise.race([
          context.resume(),
          new Promise((resolve) => window.setTimeout(resolve, 800)),
        ]);
        if ((context.state as AudioContextState) !== "running") throw new Error("suspended");
      }
      await new Promise<void>((resolve) => {
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        // Some outputs never report the end (no sound device, a suspended context): the
        // clip's own length is the latest it can be over.
        const guard = window.setTimeout(resolve, (buffer.duration + 2) * 1000);
        source.onended = () => {
          window.clearTimeout(guard);
          resolve();
        };
        onStop(() => {
          try {
            source.stop();
          } catch {
            // Already ended.
          }
          resolve();
        });
        source.start();
      });
      return;
    } catch {
      // A codec Web Audio cannot decode here (ogg on older WebKit): try the media element.
    }
  }
  const copy = new Uint8Array(clip.bytes.byteLength);
  copy.set(clip.bytes);
  const url = URL.createObjectURL(new Blob([copy], { type: clip.mime }));
  try {
    const audio = new Audio(url);
    await new Promise<void>((resolve, reject) => {
      audio.onended = () => resolve();
      audio.onerror = () => reject(new Error("speak|This device could not play the audio"));
      onStop(() => {
        audio.pause();
        resolve();
      });
      audio.play().catch(reject);
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function SpeechProvider(props: { serverUrl: string; profile: string; children: ReactNode }) {
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [phase, setPhase] = useState<Speech["phase"]>("idle");
  const [problem, setProblem] = useState<Speech["problem"]>(null);
  const target = useRef({ serverUrl: props.serverUrl, profile: props.profile });
  target.current = { serverUrl: props.serverUrl, profile: props.profile };
  const context = useRef<AudioContext | null>(null);
  const stopper = useRef<(() => void) | null>(null);
  const run = useRef(0);

  const unlock = useCallback(() => {
    const Ctor = audioContextCtor();
    if (!Ctor) return;
    try {
      context.current ??= new Ctor();
      if (context.current.state === "suspended") void context.current.resume();
    } catch {
      context.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    run.current += 1;
    stopper.current?.();
    stopper.current = null;
    setSpeakingId(null);
    setPhase("idle");
  }, []);

  const speak = useCallback(
    async (id: string, reply: string, voiceOf?: string): Promise<SpeakOutcome> => {
      stopper.current?.();
      stopper.current = null;
      const mine = ++run.current;
      const text = speakableText(reply);
      if (!text) return "failed";
      unlock();
      setProblem(null);
      setSpeakingId(id);
      setPhase("loading");
      try {
        const { serverUrl, profile } = target.current;
        const clip = await synthesizeSpeech(serverUrl, voiceOf || profile, text);
        if (mine !== run.current) return "stopped";
        setPhase("playing");
        await playClip(clip, context.current, (stopIt) => {
          stopper.current = stopIt;
        });
        return mine === run.current ? "done" : "stopped";
      } catch (error) {
        if (mine !== run.current) return "stopped";
        setProblem({ ...voiceProblem(error), at: Date.now() });
        return "failed";
      } finally {
        if (mine === run.current) {
          stopper.current = null;
          setSpeakingId(null);
          setPhase("idle");
        }
      }
    },
    [unlock],
  );

  // A different bot or gateway: whatever was being read belongs to the old one.
  useEffect(() => stop, [props.serverUrl, props.profile, stop]);
  useEffect(
    () => () => {
      void context.current?.close().catch(() => {});
      context.current = null;
    },
    [],
  );

  const value = useMemo<Speech>(
    () => ({ available: true, speakingId, phase, speak, stop, unlock, problem }),
    [speakingId, phase, speak, stop, unlock, problem],
  );
  return <SpeechContext.Provider value={value}>{props.children}</SpeechContext.Provider>;
}
