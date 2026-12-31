import { describe, expect, it } from "vitest";
import {
  CHECK_INTERVAL_MS,
  checkDue,
  classifyFailure,
  errorDetail,
  installAsksPassword,
  installClosesApp,
  installPackage,
  installsByHand,
  isNewer,
  progressPercent,
  readSnooze,
  showUpdateCard,
  storeSnooze,
} from "./policy";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

describe("update policy", () => {
  it("checks at start and then once the interval has passed", () => {
    expect(checkDue(null, 1000)).toBe(true);
    expect(checkDue(1000, 1000 + CHECK_INTERVAL_MS - 1)).toBe(false);
    expect(checkDue(1000, 1000 + CHECK_INTERVAL_MS)).toBe(true);
  });

  it("hides a snoozed version until the snooze ends, but not a newer one", () => {
    const snooze = { version: "0.16.0", until: 5000 };
    const available = { kind: "available", version: "0.16.0" } as const;
    expect(showUpdateCard(available, null, 0)).toBe(true);
    expect(showUpdateCard(available, snooze, 4999)).toBe(false);
    expect(showUpdateCard(available, snooze, 5000)).toBe(true);
    expect(showUpdateCard({ kind: "available", version: "0.17.0" }, snooze, 0)).toBe(true);
  });

  it("keeps a started install on screen and stays quiet about a failed check", () => {
    expect(
      showUpdateCard({ kind: "downloading", version: "1", received: 0, total: null }, null, 0),
    ).toBe(true);
    expect(showUpdateCard({ kind: "ready", version: "1" }, null, 0)).toBe(true);
    expect(showUpdateCard({ kind: "failed", step: "install", version: "1" }, null, 0)).toBe(true);
    expect(showUpdateCard({ kind: "failed", step: "check", version: null }, null, 0)).toBe(false);
    expect(showUpdateCard({ kind: "current", checkedAt: 0 }, null, 0)).toBe(false);
    expect(showUpdateCard({ kind: "unsupported" }, null, 0)).toBe(false);
  });

  it("reports whole percents and no percent without a size", () => {
    expect(progressPercent(0, null)).toBeNull();
    expect(progressPercent(5, 0)).toBeNull();
    expect(progressPercent(1, 3)).toBe(33);
    expect(progressPercent(10, 3)).toBe(100);
  });

  it("stores the snooze and ignores a damaged one", () => {
    const storage = memoryStorage();
    expect(readSnooze(storage)).toBeNull();
    storeSnooze({ version: "0.16.0", until: 9 }, storage);
    expect(readSnooze(storage)).toEqual({ version: "0.16.0", until: 9 });
    storage.setItem("hermes-bot.update-snooze", "{oops");
    expect(readSnooze(storage)).toBeNull();
    storage.setItem("hermes-bot.update-snooze", JSON.stringify({ version: 1, until: "x" }));
    expect(readSnooze(storage)).toBeNull();
  });

  it("knows which packages close the app or ask for a password", () => {
    expect(installPackage("nsis")).toBe("nsis");
    expect(installPackage(null)).toBe("other");
    expect(installPackage("pacman")).toBe("other");
    expect(installClosesApp("nsis")).toBe(true);
    expect(installClosesApp("msi")).toBe(true);
    expect(installClosesApp("deb")).toBe(false);
    expect(installClosesApp("app")).toBe(false);
    expect(installAsksPassword("deb")).toBe(true);
    expect(installAsksPassword("rpm")).toBe(true);
    expect(installAsksPassword("appimage")).toBe(false);
    expect(installAsksPassword("nsis")).toBe(false);
  });

  it("leaves only the Android install to the person", () => {
    expect(installPackage("apk")).toBe("apk");
    expect(installsByHand("apk")).toBe(true);
    expect(installsByHand("deb")).toBe(false);
    expect(installsByHand("other")).toBe(false);
  });

  it("compares versions by number, with a prerelease before its release", () => {
    expect(isNewer("0.18.10", "0.18.9")).toBe(true);
    expect(isNewer("0.19.0", "0.18.12")).toBe(true);
    expect(isNewer("1.0.0", "0.99.99")).toBe(true);
    expect(isNewer("0.18.8", "0.18.8")).toBe(false);
    expect(isNewer("0.18.8", "0.19.0")).toBe(false);
    expect(isNewer("0.19.0", "0.19.0-rc.1")).toBe(true);
    expect(isNewer("0.19.0-rc.1", "0.19.0")).toBe(false);
    expect(isNewer("latest", "0.18.8")).toBe(false);
  });

  it("sorts updater errors by what the person can do", () => {
    expect(classifyFailure("Authentication failed or was cancelled")).toBe("permission");
    expect(classifyFailure("Failed to install package")).toBe("permission");
    expect(classifyFailure("error sending request for url (https://github.com/x)")).toBe("network");
    expect(classifyFailure("`Download request failed with status: 404 Not Found`")).toBe("network");
    expect(classifyFailure("The update was signed for version 1 but ...")).toBe("signature");
    expect(classifyFailure("resource id 12 is invalid")).toBe("unknown");
    expect(errorDetail(new Error(" boom "))).toBe("boom");
    expect(errorDetail("plain")).toBe("plain");
    expect(errorDetail({ code: 1 })).toBe('{"code":1}');
  });
});
