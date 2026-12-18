import { useCallback, useEffect, useRef, useState } from "react";
import {
  VOICE_MAX_SECONDS,
  pickVoiceMime,
  voiceCaptureSupported,
  voiceProblem,
  type VoiceProblem,
} from "../voice/recording";
import { transcribeClip } from "../voice/transcribe";

export type VoiceState = "idle" | "recording" | "transcribing";

/** A tap shorter than this is a slip, not a message. */
const MIN_SECONDS = 0.6;

/**
 * Records from the microphone and hands the gateway's transcript to `onText`.
 * Tap to start, tap Done to transcribe, Cancel to throw the clip away.
 */
export function useVoiceInput(options: {
  serverUrl: string;
  profile: string;
  onText: (text: string) => void;
  onProblem: (problem: VoiceProblem, detail: string) => void;
}) {
  const [state, setState] = useState<VoiceState>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [supported] = useState(() => voiceCaptureSupported());
  const latest = useRef(options);
  latest.current = options;
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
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
  }, []);

  const stop = useCallback(() => {
    const active = recorder.current;
    if (active && active.state !== "inactive") active.stop();
  }, []);

  const transcribe = useCallback(async (clip: Blob, mime: string, run: number) => {
    setState("transcribing");
    try {
      const bytes = new Uint8Array(await clip.arrayBuffer());
      const { serverUrl, profile } = latest.current;
      const text = await transcribeClip(serverUrl, profile, mime, bytes);
      if (run === generation.current) latest.current.onText(text);
    } catch (error) {
      if (run !== generation.current) return;
      const { problem, detail } = voiceProblem(error);
      latest.current.onProblem(problem, detail);
    } finally {
      if (run === generation.current) setState("idle");
    }
  }, []);

  const start = useCallback(async () => {
    if (!supported || recorder.current || state !== "idle") return;
    const run = ++generation.current;
    discard.current = false;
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
        if (discard.current || run !== generation.current) {
          setState("idle");
          return;
        }
        const clip = new Blob(parts, { type });
        if (seconds < MIN_SECONDS || clip.size === 0) {
          setState("idle");
          latest.current.onProblem("empty", "");
          return;
        }
        void transcribe(clip, type, run);
      };
      stream.current = media;
      recorder.current = capture;
      startedAt.current = Date.now();
      setElapsed(0);
      // A timeslice keeps data flowing on Android, where one final chunk can arrive empty.
      capture.start(500);
      setState("recording");
      timer.current = window.setInterval(() => {
        const seconds = (Date.now() - startedAt.current) / 1000;
        setElapsed(seconds);
        if (seconds >= VOICE_MAX_SECONDS) stop();
      }, 250);
    } catch (error) {
      if (media) for (const track of media.getTracks()) track.stop();
      release();
      setState("idle");
      if (run !== generation.current) return;
      const { problem, detail } = voiceProblem(error);
      latest.current.onProblem(problem, detail);
    }
  }, [release, state, stop, supported, transcribe]);

  const cancel = useCallback(() => {
    generation.current += 1;
    discard.current = true;
    if (recorder.current) stop();
    else release();
    setState("idle");
  }, [release, stop]);

  useEffect(
    () => () => {
      generation.current += 1;
      discard.current = true;
      const active = recorder.current;
      if (active && active.state !== "inactive") active.stop();
      window.clearInterval(timer.current);
      for (const track of stream.current?.getTracks() ?? []) track.stop();
    },
    [],
  );

  return { supported, state, elapsed, start, stop, cancel };
}
