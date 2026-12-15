/**
 * Prompts typed while a turn is running. They wait here and go out one at a
 * time, in order, when the turn ends.
 */
export interface QueuedPrompt {
  id: string;
  text: string;
}

export function enqueuePrompt(queue: QueuedPrompt[], text: string, id: string): QueuedPrompt[] {
  return [...queue, { id, text }];
}

/** Take the oldest prompt off the queue. */
export function dequeuePrompt(queue: QueuedPrompt[]): {
  next: QueuedPrompt | undefined;
  rest: QueuedPrompt[];
} {
  return { next: queue[0], rest: queue.slice(1) };
}

export function updateQueueText(queue: QueuedPrompt[], id: string, text: string): QueuedPrompt[] {
  return queue.map((item) => (item.id === id ? { ...item, text } : item));
}

export function removeQueuedPrompt(queue: QueuedPrompt[], id: string): QueuedPrompt[] {
  return queue.filter((item) => item.id !== id);
}

/** A turn that just stopped streaming frees the composer for the next queued prompt. */
export function shouldReleaseQueue(
  wasStreaming: boolean,
  streaming: boolean,
  queued: number,
): boolean {
  return wasStreaming && !streaming && queued > 0;
}
