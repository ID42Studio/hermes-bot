/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { translate } from "../i18n";
import { Composer } from "./composer";
import { installImeGuard } from "./ime";
import { resetOverlayState } from "./overlays";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

function get<T extends HTMLElement>(testId: string): T {
  const node = document.querySelector<T>(`[data-testid="${testId}"]`);
  if (!node) throw new Error(`missing [data-testid="${testId}"]`);
  return node;
}

const box = () => get<HTMLTextAreaElement>("composer");

async function type(value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(box(), value);
    box().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("typing while a message is on its way", () => {
  let host: HTMLDivElement;
  let root: Root;
  let sent: string[];
  let answer: (ok: boolean) => void;

  beforeEach(async () => {
    resetOverlayState();
    sent = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <Composer
          t={(key) => translate("en", key)}
          streaming={false}
          disabled={false}
          placeholder=""
          quote={null}
          onCancelQuote={() => {}}
          serverUrl="http://gw"
          profile="default"
          room={false}
          sessionId="s1"
          onComplete={async () => []}
          queue={[]}
          onEditQueue={() => {}}
          onRemoveQueue={() => {}}
          onSlash={async () => []}
          onSend={(text) => {
            sent.push(text);
            return new Promise<boolean>((resolve) => {
              answer = resolve;
            });
          }}
          onStop={() => {}}
        />,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("keeps the next message when the send goes through", async () => {
    await type("first");
    await act(async () => get("send").click());
    expect(sent).toEqual(["first"]);
    expect(box().value).toBe("");
    await type("second");
    await act(async () => answer(true));
    expect(box().value).toBe("second");
  });

  it("does not send on the Enter that accepts an input method word", async () => {
    installImeGuard();
    const enter = (init: KeyboardEventInit) =>
      act(async () => {
        box().dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }),
        );
      });
    await type("你好");
    await enter({ isComposing: true });
    await enter({ keyCode: 229 });
    expect(sent).toEqual([]);
    await enter({});
    expect(sent).toEqual(["你好"]);
  });

  it("gives the text back when the send fails", async () => {
    await type("first");
    await act(async () => get("send").click());
    await act(async () => answer(false));
    expect(box().value).toBe("first");
  });

  it("gives the text back ahead of what was typed since", async () => {
    await type("first");
    await act(async () => get("send").click());
    await type("second");
    await act(async () => answer(false));
    expect(box().value).toBe("first\n\nsecond");
  });
});
