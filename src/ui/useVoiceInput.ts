import { useCallback, useEffect, useRef, useState } from "react";
import {
  VOICE_MAX_SECONDS,
  pickVoiceMime,
  voiceCaptureSupported,
  voiceProblem,
  type VoiceProblem,
} from "../voice/recording";
import { SilenceDetector, rmsLevel } from "../voice/silence";
import { transcribeClip } from "../voice/transcribe";

export type VoiceState = "idle" | "recording" | "transcribing";

/** A tap shorter than this is a slip, not a message. */
const MIN_SECONDS = 0.6;

export interface VoiceHandlers {
  onText: (text: string) => void;
  onProblem: (problem: VoiceProblem, detail: string) => void;
  /** Hands-free only: nobody spoke before the wait ran out. Nothing was sent to the gateway. */
  onSilence?: () => void;
}

export interface StartOptions extends Partial<VoiceHandlers> {
  /** Stop by itself after a pause in speech (hands-free conversation). */
  handsFree?: boolean;
}

/**
 * Records from the microphone and hands the gateway's transcript to `onText`.
 * Tap to start, tap Done to transcribe, Cancel to throw the clip away. In
 * hands-free mode the recording also ends itself once the speaker pauses.
 */
export function useVoiceInput(options: {
  serverUrl: string;
  profile: string;
  onText: (text: string) => void;
  onProblem: (problem: VoiceProblem, detail: string) => void;
}) {
  const [state, setStateView] = useState<VoiceState>("idle");
  // The hands-free loop starts the next recording from inside a callback, before a re-render.
  const stateNow = useRef<VoiceState>("idle");
  const setState = useCallback((next: VoiceState) => {
    stateNow.current = next;
    setStateView(next);
  }, []);
  const [elapsed, setElapsed] = useState(0);
  const [heard, setHeard] = useState(false);
  const [supported] = useState(() => voiceCaptureSupported());
  const latest = useRef(options);
  latest.current = options;
  const handlers = useRef<VoiceHandlers>(options);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<AudioContext | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const startedAt = useRef(0);
  const discard = useRef(false);
  // Bumped by cancel and unmount, so a late transcript or a late permission grant is dropped.
  const generation = useRef(0);

  const release = useCallback(() => {
    window.clearInterval(timer.current);
    timer.current = undefined;
    for (const track of stream.current?.getTracks() ?? []) track.stop();
    stream.current = null;
    recorder.current = null;
    void meter.current?.close().catch(() => {});
    meter.current = null;
  }, []);

  const stop = useCallback(() => {
    const active = recorder.current;
    if (active && active.state !== "inactive") active.stop();
  }, []);

  const transcribe = useCallback(
    async (clip: Blob, mime: string, run: number) => {
      setState("transcribing");
      try {
        const bytes = new Uint8Array(await clip.arrayBuffer());
        const { serverUrl, profile } = latest.current;
        const text = await transcribeClip(serverUrl, profile, mime, bytes);
        if (run === generation.current) handlers.current.onText(text);
      } catch (error) {
        if (run !== generation.current) return;
        const { problem, detail } = voiceProblem(error);
        handlers.current.onProblem(problem, detail);
      } finally {
        if (run === generation.current) setState("idle");
      }
    },
    [setState],
  );

  const start = useCallback(
    async (startOptions: StartOptions = {}) => {
      if (!supported || recorder.current || stateNow.current !== "idle") return;
      const run = ++generation.current;
      handlers.current = {
        onText: startOptions.onText ?? latest.current.onText,
        onProblem: startOptions.onProblem ?? latest.current.onProblem,
        onSilence: startOptions.onSilence,
      };
      const handsFree = startOptions.handsFree === true;
      discard.current = false;
      let silent = false;
      let media: MediaStream | null = null;
      try {
        media = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        if (run !== generation.current) {
          for (const track of media.getTracks()) track.stop();
          return;
        }
        const mime = pickVoiceMime((type) => MediaRecorder.isTypeSupported(type));
        const capture = new MediaRecorder(media, mime ? { mimeType: mime } : undefined);
        const parts: Blob[] = [];
        capture.ondataavailable = (event) => {
          if (event.data.size > 0) parts.push(event.data);
        };
        capture.onstop = () => {
          const seconds = (Date.now() - startedAt.current) / 1000;
          const type = capture.mimeType || mime || "audio/webm";
          release();
          setHeard(false);
          if (discard.current || run !== generation.current) {
            setState("idle");
            return;
          }
          if (silent) {
            setState("idle");
            handlers.current.onSilence?.();
            return;
          }
          const clip = new Blob(parts, { type });
          if (seconds < MIN_SECONDS || clip.size === 0) {
            setState("idle");
            handlers.current.onProblem("empty", "");
            return;
          }
          void transcribe(clip, type, run);
        };
        // Hands-free: watch the input level to find the end of what was said.
        let level: (() => number) | null = null;
        const detector = handsFree ? new SilenceDetector() : null;
        if (detector) {
          const Ctor =
            (globalThis as { AudioContext?: typeof AudioContext }).AudioContext ??
            (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (Ctor) {
            try {
              const context = new Ctor();
              const analyser = context.createAnalyser();
              analyser.fftSize = 1024;
              context.createMediaStreamSource(media).connect(analyser);
              const samples = new Float32Array(analyser.fftSize);
              meter.current = context;
              level = () => {
                analyser.getFloatTimeDomainData(samples);
                return rmsLevel(samples);
              };
            } catch {
              level = null;
            }
          }
        }
        stream.current = media;
        recorder.current = capture;
        startedAt.current = Date.now();
        setElapsed(0);
        setHeard(false);
        // A timeslice keeps data flowing on Android, where one final chunk can arrive empty.
        capture.start(500);
        setState("recording");
        timer.current = window.setInterval(
          () => {
            const now = Date.now();
            const seconds = (now - startedAt.current) / 1000;
            setElapsed(seconds);
            if (seconds >= VOICE_MAX_SECONDS) {
              stop();
              return;
            }
            if (!detector || !level) return;
            const verdict = detector.push(level(), now - startedAt.current);
            if (verdict === "speech") setHeard(true);
            if (verdict === "ended") stop();
            if (verdict === "silent") {
              silent = true;
              stop();
            }
          },
          handsFree ? 100 : 250,
        );
      } catch (error) {
        if (media) for (const track of media.getTracks()) track.stop();
        release();
        setState("idle");
        if (run !== generation.current) return;
        const { problem, detail } = voiceProblem(error);
        handlers.current.onProblem(problem, detail);
      }
    },
    [release, setState, stop, supported, transcribe],
  );

  const cancel = useCallback(() => {
    generation.current += 1;
    discard.current = true;
    if (recorder.current) stop();
    else release();
    setHeard(false);
    setState("idle");
  }, [release, setState, stop]);

  useEffect(
    () => () => {
      generation.current += 1;
      discard.current = true;
      const active = recorder.current;
      if (active && active.state !== "inactive") active.stop();
      window.clearInterval(timer.current);
      for (const track of stream.current?.getTracks() ?? []) track.stop();
      void meter.current?.close().catch(() => {});
    },
    [],
  );

  return { supported, state, elapsed, heard, start, stop, cancel };
}
