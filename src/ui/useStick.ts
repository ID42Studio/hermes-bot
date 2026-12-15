import { useLayoutEffect, useRef, useState } from "react";
import { nearBottom, reduceStick, type Stick } from "../chat/stick";

/**
 * Follow the tail only when the user was already there.
 * Scroll events caused by layout (images, tables) do not change that choice.
 */
export function useStick(contentKey: string) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const pending = useRef(false);
  const userIntent = useRef(false);
  const programmatic = useRef(false);
  const [showNew, setShowNew] = useState(false);

  const snapshot = (): Stick => ({ stuck: stuck.current, pending: pending.current });

  const apply = (next: Stick) => {
    stuck.current = next.stuck;
    pending.current = next.pending;
    setShowNew(next.pending && !next.stuck);
  };

  const onUserScroll = () => {
    userIntent.current = true;
    programmatic.current = false;
  };

  const onScroll = () => {
    const node = ref.current;
    if (!node || programmatic.current || !userIntent.current) return;
    userIntent.current = false;
    const decision = reduceStick(snapshot(), {
      type: "user-scroll",
      near: nearBottom(node.scrollTop, node.scrollHeight, node.clientHeight),
    });
    apply(decision.state);
  };

  const jump = (behavior: ScrollBehavior = "smooth") => {
    const decision = reduceStick(snapshot(), { type: "jump" });
    apply(decision.state);
    const node = ref.current;
    if (!node) return;
    programmatic.current = true;
    node.scrollTo({ top: node.scrollHeight, behavior });
    const finish = () => {
      const box = ref.current;
      if (!box) {
        programmatic.current = false;
        return;
      }
      const near = nearBottom(box.scrollTop, box.scrollHeight, box.clientHeight);
      if (near || behavior === "auto") {
        programmatic.current = false;
        return;
      }
      requestAnimationFrame(finish);
    };
    requestAnimationFrame(finish);
  };

  const release = () => {
    apply({ stuck: false, pending: pending.current });
  };

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const decision = reduceStick(snapshot(), { type: "content" });
    apply(decision.state);
    if (!decision.scroll) return;
    programmatic.current = true;
    node.scrollTop = node.scrollHeight;
    programmatic.current = false;
  }, [contentKey]);

  return { ref, onScroll, onUserScroll, jump, release, showNew };
}
