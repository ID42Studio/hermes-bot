import { useCallback, useEffect, useRef, useState } from "react";
import type { VoiceProblem } from "../voice/recording";
import type { Speech } from "./speech-context";
import type { StartOptions, VoiceState } from "./useVoiceInput";

export type ConversationPhase = "off" | "listening" | "sending" | "waiting" | "speaking";

/** Two waits in a row with nobody talking end the conversation. */
const SILENT_ROUNDS = 2;

export interface ReplyView {
  id: string;
  text: string;
  streaming?: boolean;
}

/** The newest finished-or-streaming assistant bubble, skipping gateway notices. */
export function lastAssistantMessage(
  items: {
    kind: string;
    id: string;
    role?: string;
    text: string;
    streaming?: boolean;
    notice?: boolean;
  }[],
): ReplyView | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item.kind !== "message" || item.role !== "assistant" || item.notice) continue;
    if (!item.text.trim()) continue;
    return { id: item.id, text: item.text, streaming: item.streaming };
  }
  return null;
}

/**
 * Hands-free conversation: listen until the speaker pauses, send what was said,
 * wait for the bot's reply, read it aloud, and listen again.
 */
export function useVoiceConversation(options: {
  voice: {
    state: VoiceState;
    start: (options?: StartOptions) => Promise<void>;
    cancel: () => void;
  };
  speech: Speech;
  streaming: boolean;
  lastReply: ReplyView | null;
  onSend: (text: string) => Promise<boolean>;
  onProblem: (problem: VoiceProblem, detail: string) => void;
}) {
  const [phase, setPhaseView] = useState<ConversationPhase>("off");
  const phaseNow = useRef<ConversationPhase>("off");
  const latest = useRef(options);
  latest.current = options;
  const silentRounds = useRef(0);
  // The reply that was already on screen when the message went out.
  const before = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const setPhase = useCallback((next: ConversationPhase) => {
    phaseNow.current = next;
    setPhaseView(next);
  }, []);

  const end = useCallback(() => {
    window.clearTimeout(timer.current);
    const wasOn = phaseNow.current !== "off";
    setPhase("off");
    if (!wasOn) return;
    latest.current.voice.cancel();
    latest.current.speech.stop();
  }, [setPhase]);

  const send = useCallback(
    async (text: string) => {
      if (phaseNow.current === "off") return;
      setPhase("sending");
      before.current = latest.current.lastReply?.id ?? null;
      const sent = await latest.current.onSend(text);
      if (phaseNow.current !== "sending") return;
      if (!sent) {
        end();
        return;
      }
      setPhase("waiting");
    },
    [end, setPhase],
  );

  const listen = useCallback(() => {
    if (phaseNow.current === "off") return;
    setPhase("listening");
    // Let the recorder that just finished settle before the next one opens the microphone.
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      if (phaseNow.current !== "listening") return;
      void latest.current.voice.start({
        handsFree: true,
        onText: (text) => {
          silentRounds.current = 0;
          void send(text);
        },
        onSilence: () => {
          silentRounds.current += 1;
          if (silentRounds.current >= SILENT_ROUNDS) end();
          else listen();
        },
        onProblem: (problem, detail) => {
          if (problem === "empty") {
            listen();
            return;
          }
          end();
          latest.current.onProblem(problem, detail);
        },
      });
    }, 0);
  }, [end, send, setPhase]);

  const start = useCallback(() => {
    if (phaseNow.current !== "off") return;
    latest.current.speech.unlock();
    silentRounds.current = 0;
    setPhase("listening");
    listen();
  }, [listen, setPhase]);

  /** While the reply is being read: stop it and listen right away. */
  const interrupt = useCallback(() => {
    if (phaseNow.current !== "speaking") return;
    latest.current.speech.stop();
    silentRounds.current = 0;
    listen();
  }, [listen]);

  // The reply is in once the turn ends with a new assistant message.
  const reply = options.lastReply;
  useEffect(() => {
    if (phase !== "waiting" || options.streaming || !reply || reply.streaming) return;
    if (reply.id === before.current) return;
    setPhase("speaking");
    void latest.current.speech.speak(reply.id, reply.text).then((outcome) => {
      if (phaseNow.current !== "speaking") return;
      // A gateway with no voice set still lets the conversation go on: the reply is on screen.
      if (outcome === "stopped") return;
      listen();
    });
  }, [phase, options.streaming, reply, listen, setPhase]);

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      phaseNow.current = "off";
    },
    [],
  );

  return { phase, active: phase !== "off", start, end, interrupt };
}
