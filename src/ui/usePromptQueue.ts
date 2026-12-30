import { useMemo, useRef, useState, type RefObject } from "react";
import {
  dequeuePrompt,
  enqueuePrompt,
  removeQueuedPrompt,
  updateQueueText,
  type QueuedPrompt,
} from "../chat/queue";

/** A bot's own chat keeps its queue even if the gateway gives the chat a new session id. */
export function botQueueKey(profile: string): string {
  return `bot:${profile}`;
}

export function storedQueueKey(sessionId: string): string {
  return `session:${sessionId}`;
}

/**
 * Prompts waiting for a turn to end, kept apart per conversation so that one
 * typed for a bot never goes out in another bot's chat. Only the conversation
 * on screen sends: a turn that ends out of sight releases its queue when the
 * user comes back.
 */
export function usePromptQueue(
  sendRef: RefObject<(text: string) => Promise<boolean>>,
  sendingRef: RefObject<boolean>,
) {
  const [queue, setQueue] = useState<QueuedPrompt[]>([]);
  const queues = useRef(new Map<string, QueuedPrompt[]>());
  /** Conversations left in the middle of a turn, with prompts waiting for its end. */
  const leftRunning = useRef(new Set<string>());
  /** The conversation whose turn ended while a send was still on its way. */
  const heldBySend = useRef<string | null>(null);
  const key = useRef("");

  const actions = useMemo(() => {
    const current = () => queues.current.get(key.current) ?? [];
    const save = (next: QueuedPrompt[]) => {
      if (next.length > 0) queues.current.set(key.current, next);
      else queues.current.delete(key.current);
      setQueue(next);
    };
    const releaseNext = () => {
      leftRunning.current.delete(key.current);
      const { next, rest } = dequeuePrompt(current());
      if (!next) return;
      if (sendingRef.current) {
        // Only one send goes out at a time, and this one would be refused.
        leftRunning.current.add(key.current);
        heldBySend.current = key.current;
        return;
      }
      save(rest);
      void sendRef.current(next.text);
    };
    const resume = (running: boolean) => {
      if (!leftRunning.current.delete(key.current) || running) return;
      releaseNext();
    };
    return {
      size: () => current().length,
      enqueue: (text: string) => save(enqueuePrompt(current(), text, crypto.randomUUID())),
      edit: (id: string, text: string) => save(updateQueueText(current(), id, text)),
      remove: (id: string) => save(removeQueuedPrompt(current(), id)),
      releaseNext,
      /** The turn on screen can end unseen: the link dropped or another chat opens. */
      park: (running: boolean) => {
        if (running && current().length > 0) leftRunning.current.add(key.current);
      },
      /** Show the queue of the conversation being opened. */
      select: (next: string) => {
        key.current = next;
        setQueue(current());
      },
      /** The gateway said whether the opened conversation is still in a turn. */
      resume,
      /** A send came back: let out what waited for it, unless another chat is open now. */
      sendSettled: (running: boolean) => {
        const held = heldBySend.current;
        heldBySend.current = null;
        if (held === key.current) resume(running);
      },
      renameBot: (from: string, to: string) => {
        const [old, next] = [botQueueKey(from), botQueueKey(to)];
        const items = queues.current.get(old);
        if (items) queues.current.set(next, items);
        queues.current.delete(old);
        if (leftRunning.current.delete(old)) leftRunning.current.add(next);
        if (heldBySend.current === old) heldBySend.current = next;
        if (key.current === old) key.current = next;
      },
      clear: () => {
        queues.current.clear();
        leftRunning.current.clear();
        heldBySend.current = null;
        key.current = "";
        setQueue([]);
      },
    };
  }, [sendRef, sendingRef]);

  return { queue, ...actions };
}
