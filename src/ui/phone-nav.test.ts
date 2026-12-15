/**
 * @vitest-environment happy-dom
 */
import { afterEach, describe, expect, it } from "vitest";
import { listDismiss, phoneApp, phoneSizedLayout } from "./phone-nav";

const originalMatchMedia = window.matchMedia.bind(window);

afterEach(() => {
  document.documentElement.classList.remove("android");
  window.matchMedia = originalMatchMedia;
});

function media(matches: (query: string) => boolean) {
  window.matchMedia = ((query: string) => ({
    matches: matches(query),
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
}

describe("phone navigation", () => {
  it("treats Android and a coarse pointer as the phone, and a desktop pointer as not", () => {
    media(() => false);
    expect(phoneApp()).toBe(false);
    document.documentElement.classList.add("android");
    expect(phoneApp()).toBe(true);
    document.documentElement.classList.remove("android");
    media((query) => query.includes("pointer: coarse"));
    expect(phoneApp()).toBe(true);
  });

  it("uses the existing phone width for the sized layout", () => {
    media((query) => query.includes("max-width: 800px"));
    expect(phoneSizedLayout()).toBe(true);
    media(() => false);
    expect(phoneSizedLayout()).toBe(false);
  });

  it("opens the bots list from a phone conversation and leaves it as the root screen", () => {
    expect(listDismiss({ phone: true, open: false, inChat: true })).toBe("open");
    expect(listDismiss({ phone: true, open: true, inChat: true })).toBe("ignore");
    expect(listDismiss({ phone: true, open: true, inChat: false })).toBe("ignore");
  });

  it("keeps the desktop drawer closing over the chat", () => {
    expect(listDismiss({ phone: false, open: true, inChat: true })).toBe("close");
    expect(listDismiss({ phone: false, open: false, inChat: true })).toBe("ignore");
  });
});
