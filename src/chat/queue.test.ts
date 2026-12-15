import { describe, expect, it } from "vitest";
import {
  dequeuePrompt,
  enqueuePrompt,
  removeQueuedPrompt,
  shouldReleaseQueue,
  updateQueueText,
} from "./queue";

describe("prompt queue", () => {
  it("keeps prompts in the order they were typed", () => {
    const queue = enqueuePrompt(enqueuePrompt([], "um", "a"), "dois", "b");
    expect(queue.map((item) => item.text)).toEqual(["um", "dois"]);
    const { next, rest } = dequeuePrompt(queue);
    expect(next).toEqual({ id: "a", text: "um" });
    expect(rest).toEqual([{ id: "b", text: "dois" }]);
  });

  it("does not change the queue it was given", () => {
    const queue = [{ id: "a", text: "um" }];
    enqueuePrompt(queue, "dois", "b");
    dequeuePrompt(queue);
    updateQueueText(queue, "a", "outro");
    removeQueuedPrompt(queue, "a");
    expect(queue).toEqual([{ id: "a", text: "um" }]);
  });

  it("takes nothing from an empty queue", () => {
    expect(dequeuePrompt([])).toEqual({ next: undefined, rest: [] });
  });

  it("edits and removes one prompt by id", () => {
    const queue = [
      { id: "a", text: "um" },
      { id: "b", text: "dois" },
    ];
    expect(updateQueueText(queue, "b", "três")).toEqual([
      { id: "a", text: "um" },
      { id: "b", text: "três" },
    ]);
    expect(removeQueuedPrompt(queue, "a")).toEqual([{ id: "b", text: "dois" }]);
  });

  it("releases the next prompt only when a streaming turn ends", () => {
    expect(shouldReleaseQueue(true, false, 1)).toBe(true);
    expect(shouldReleaseQueue(true, true, 1)).toBe(false);
    expect(shouldReleaseQueue(false, false, 1)).toBe(false);
    expect(shouldReleaseQueue(true, false, 0)).toBe(false);
  });
});
