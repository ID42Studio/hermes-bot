import { describe, expect, it } from "vitest";
import {
  aboutReport,
  detectPlatform,
  parseGatewayStatus,
  releaseNotesUrl,
  REPO_URL,
  serverHost,
} from "./info";

describe("about info", () => {
  it("names the system, with Android ahead of the Linux in its user agent", () => {
    expect(detectPlatform("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit", true)).toEqual({
      os: "android",
      shell: "app",
    });
    expect(detectPlatform("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit", true).os).toBe("linux");
    expect(detectPlatform("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", false)).toEqual({
      os: "windows",
      shell: "browser",
    });
    expect(detectPlatform("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)", true).os).toBe("macos");
    expect(detectPlatform("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)", false).os).toBe("ios");
    expect(detectPlatform("", false).os).toBe("other");
  });

  it("reads the gateway version from /api/status and ignores anything odd", () => {
    expect(parseGatewayStatus({ version: "0.13.0", release_date: "2026-12-01" })).toEqual({
      version: "0.13.0",
      releaseDate: "2026-12-01",
    });
    expect(parseGatewayStatus({ version: " 0.12.1 " })).toEqual({
      version: "0.12.1",
      releaseDate: null,
    });
    expect(parseGatewayStatus({ version: "" })).toBeNull();
    expect(parseGatewayStatus({ version: 13 })).toBeNull();
    expect(parseGatewayStatus({ version: "<b>1</b>" })).toBeNull();
    expect(parseGatewayStatus({ version: "x".repeat(80) })).toBeNull();
    expect(parseGatewayStatus(null)).toBeNull();
    expect(parseGatewayStatus(["0.13.0"])).toBeNull();
  });

  it("links a tagged version to its release and anything else to the list", () => {
    expect(releaseNotesUrl("0.8.0")).toBe(`${REPO_URL}/releases/tag/v0.8.0`);
    expect(releaseNotesUrl("0.9.0-rc.1")).toBe(`${REPO_URL}/releases/tag/v0.9.0-rc.1`);
    expect(releaseNotesUrl("dev")).toBe(`${REPO_URL}/releases`);
  });

  it("shows only the host of the server address", () => {
    expect(serverHost("https://user:secret@hermes.example.com:8443/base?token=1")).toBe(
      "hermes.example.com:8443",
    );
    expect(serverHost("not a url")).toBe("");
  });

  it("copies an English report without the server address", () => {
    const report = aboutReport({
      appVersion: "0.8.0",
      devBuild: false,
      tauriVersion: "2.8.5",
      platform: { os: "linux", shell: "app" },
      gateway: { version: "0.13.0", releaseDate: "2026-12-01" },
      locale: "pt-BR",
    });
    expect(report).toBe(
      [
        "Hermes Bot 0.8.0",
        "Platform: Linux, app",
        "Tauri: 2.8.5",
        "Gateway: 0.13.0 (2026-12-01)",
        "Language: pt-BR",
      ].join("\n"),
    );
    const preview = aboutReport({
      appVersion: "0.8.0",
      devBuild: true,
      tauriVersion: null,
      platform: { os: "other", shell: "browser" },
      gateway: null,
      locale: "en",
    });
    expect(preview).toContain("Hermes Bot 0.8.0 (development build)");
    expect(preview).toContain("Platform: Unknown OS, browser preview");
    expect(preview).toContain("Gateway: unknown");
    expect(preview).not.toContain("Tauri");
  });
});
