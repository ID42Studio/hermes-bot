import { describe, expect, it } from "vitest";
import { anchoredMenuOpen, mentionListVisible, slashListVisible } from "./popovers";

describe("composer popovers", () => {
  it("opens slash only when the composer is focused and the draft starts with /", () => {
    expect(
      slashListVisible({ focused: false, text: "/he", dismissedText: null, covered: false }),
    ).toBe(false);
    expect(
      slashListVisible({ focused: true, text: "hello", dismissedText: null, covered: false }),
    ).toBe(false);
    expect(
      slashListVisible({ focused: true, text: "/he", dismissedText: null, covered: false }),
    ).toBe(true);
  });

  it("closes slash on dismiss, blur, and while a modal covers the chat", () => {
    expect(
      slashListVisible({ focused: true, text: "/he", dismissedText: "/he", covered: false }),
    ).toBe(false);
    expect(
      slashListVisible({ focused: false, text: "/he", dismissedText: null, covered: false }),
    ).toBe(false);
    expect(
      slashListVisible({ focused: true, text: "/he", dismissedText: null, covered: true }),
    ).toBe(false);
    expect(
      slashListVisible({ focused: true, text: "/help", dismissedText: "/he", covered: false }),
    ).toBe(true);
  });

  it("hides mentions and anchored menus under the same cover", () => {
    expect(
      mentionListVisible({ focused: true, query: "@bo", dismissed: false, covered: false }),
    ).toBe(true);
    expect(
      mentionListVisible({ focused: false, query: "@bo", dismissed: false, covered: false }),
    ).toBe(false);
    expect(
      mentionListVisible({ focused: true, query: "@bo", dismissed: true, covered: false }),
    ).toBe(false);
    expect(
      mentionListVisible({ focused: true, query: "@bo", dismissed: false, covered: true }),
    ).toBe(false);
    expect(anchoredMenuOpen(true, false)).toBe(true);
    expect(anchoredMenuOpen(true, true)).toBe(false);
    expect(anchoredMenuOpen(false, false)).toBe(false);
  });
});
