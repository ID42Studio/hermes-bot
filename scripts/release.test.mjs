import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  classifyReleaseAsset,
  stageReleaseAssets,
  windowsMsiSupported,
} from "./release-assets.mjs";
import { cargoPackageVersion, checkReleaseVersion, parseTag } from "./release-version.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function run(command, args, options = {}) {
  return execFileSync(command, args, {
    cwd: root,
    encoding: "utf8",
    ...options,
  });
}

function writeVersionFixture(dir, versions, gradleLine) {
  mkdirSync(join(dir, "src-tauri/gen/android/app"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version: versions.package }));
  writeFileSync(
    join(dir, "src-tauri/tauri.conf.json"),
    JSON.stringify({ version: versions.tauri }),
  );
  writeFileSync(
    join(dir, "src-tauri/Cargo.toml"),
    `[package]\nname = "sample"\nversion = "${versions.cargo}"\n\n[dependencies]\ntauri = { version = "2" }\n`,
  );
  writeFileSync(
    join(dir, "src-tauri/gen/android/app/build.gradle.kts"),
    gradleLine ?? 'versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")\n',
  );
}

describe("release versions", () => {
  it("reads the Cargo package version and ignores dependency versions", () => {
    const toml = `[package]\nname = "sample"\nversion = "1.2.3"\n\n[dependencies]\ntauri = { version = "2" }\n`;
    expect(cargoPackageVersion(toml)).toBe("1.2.3");
  });

  it("parses version tags", () => {
    expect(parseTag("v0.4.8")).toEqual({ tag: "v0.4.8", version: "0.4.8", prerelease: false });
    expect(parseTag("refs/tags/v0.4.8-rc.1")).toEqual({
      tag: "v0.4.8-rc.1",
      version: "0.4.8-rc.1",
      prerelease: true,
    });
    expect(() => parseTag("main")).toThrow(/not a version tag/);
  });

  it("accepts this repository when the tag matches", () => {
    const version = checkReleaseVersion(root, null);
    expect(version.ok).toBe(true);
    expect(version.versions["package.json"]).toBe(version.versions["tauri.conf.json"]);
    expect(version.versions["Cargo.toml"]).toBe(version.versions["package.json"]);
    expect(version.versions["Android versionName"]).toBe(version.versions["package.json"]);
    const tagged = checkReleaseVersion(root, `v${version.versions["package.json"]}`);
    expect(tagged.ok).toBe(true);
    expect(tagged.tag.prerelease).toBe(version.versions["package.json"].includes("-"));
  });

  it("fails clearly when the tag or a source disagrees", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-version-"));
    try {
      writeVersionFixture(dir, { package: "0.4.8", tauri: "0.4.9", cargo: "0.4.8" });
      const result = checkReleaseVersion(dir, "v0.4.8");
      expect(result.ok).toBe(false);
      expect(result.message).toMatch(/do not match each other/);
      expect(result.message).toMatch(/Tag version 0.4.8 does not match/);
      expect(result.message).toMatch(/tauri\.conf\.json: 0\.4\.9/);
      expect(result.message).toMatch(/Android versionName/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("rejects a hard-coded Android versionName", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-version-"));
    try {
      writeVersionFixture(
        dir,
        { package: "0.4.8", tauri: "0.4.8", cargo: "0.4.8" },
        'versionName = "0.4.8"\n',
      );
      expect(() => checkReleaseVersion(dir, "v0.4.8")).toThrow(/tauri\.android\.versionName/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("exits non-zero from the CLI when the tag does not match", () => {
    let stderr = "";
    expect(() =>
      run(process.execPath, ["scripts/release-version.mjs", "--tag", "v0.0.1"], {
        stdio: ["ignore", "pipe", "pipe"],
      }),
    ).toThrow();
    try {
      run(process.execPath, ["scripts/release-version.mjs", "--tag", "v0.0.1"], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      stderr = error.stderr;
    }
    expect(stderr).toMatch(/Tag version 0\.0\.1 does not match the app version/);
    expect(stderr).toMatch(/package\.json:/);
  });
});

describe("Windows MSI versions", () => {
  it("allows a stable version and a numeric pre-release, and skips rc labels", () => {
    expect(windowsMsiSupported("0.4.8")).toBe(true);
    expect(windowsMsiSupported("0.4.8-1")).toBe(true);
    expect(windowsMsiSupported("0.4.8-65535")).toBe(true);
    expect(windowsMsiSupported("0.4.8-65536")).toBe(false);
    expect(windowsMsiSupported("0.4.8-rc.1")).toBe(false);
    expect(windowsMsiSupported("256.0.0")).toBe(false);
  });
});

describe("release asset names", () => {
  const version = "0.4.8";

  it("names each installer with the version, platform, and architecture", () => {
    expect(classifyReleaseAsset(`Hermes Bot_${version}_amd64.deb`, version).name).toBe(
      "hermes-bot-0.4.8-linux-amd64.deb",
    );
    expect(classifyReleaseAsset(`Hermes Bot_${version}_amd64.AppImage`, version).name).toBe(
      "hermes-bot-0.4.8-linux-amd64.AppImage",
    );
    expect(classifyReleaseAsset(`Hermes Bot-${version}-1.x86_64.rpm`, version).name).toBe(
      "hermes-bot-0.4.8-linux-amd64.rpm",
    );
    expect(classifyReleaseAsset(`Hermes Bot_${version}_x64-setup.exe`, version).name).toBe(
      "hermes-bot-0.4.8-windows-x64-setup.exe",
    );
    expect(classifyReleaseAsset(`Hermes Bot_${version}_x64_en-US.msi`, version).name).toBe(
      "hermes-bot-0.4.8-windows-x64.msi",
    );
    expect(classifyReleaseAsset(`Hermes Bot_${version}_aarch64.dmg`, version).name).toBe(
      "hermes-bot-0.4.8-macos-arm64.dmg",
    );
    expect(classifyReleaseAsset(`hermes-bot-${version}-debug.apk`, version).name).toBe(
      "hermes-bot-0.4.8-android-arm64.apk",
    );
  });

  it("copies installers and skips the macOS app bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-assets-"));
    const incoming = join(dir, "incoming");
    const dest = join(dir, "out");
    try {
      mkdirSync(join(incoming, "linux"), { recursive: true });
      mkdirSync(join(incoming, "macos/Hermes Bot.app/Contents"), { recursive: true });
      writeFileSync(join(incoming, "linux", `Hermes Bot_${version}_amd64.deb`), "deb");
      writeFileSync(join(incoming, "macos/Hermes Bot.app/Contents", "ignored.exe"), "nope");
      writeFileSync(join(incoming, "macos", `Hermes Bot_${version}_aarch64.dmg`), "dmg");
      writeFileSync(join(incoming, "macos", `Hermes Bot_${version}_aarch64.dmg.sig`), "sig");
      const names = stageReleaseAssets(incoming, dest, version, { requireKinds: ["deb", "dmg"] });
      expect(names).toEqual([
        "hermes-bot-0.4.8-linux-amd64.deb",
        "hermes-bot-0.4.8-macos-arm64.dmg",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports a missing required installer", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-assets-"));
    try {
      writeFileSync(join(dir, `Hermes Bot_${version}_amd64.deb`), "deb");
      expect(() =>
        stageReleaseAssets(dir, join(dir, "out"), version, { requireKinds: ["rpm"] }),
      ).toThrow(/missing a rpm installer/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("sign-android-release.sh", () => {
  const secretNames = [
    "ANDROID_KEYSTORE_BASE64",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
  ];

  function signingEnv(values = {}) {
    const env = { ...process.env };
    for (const name of secretNames) delete env[name];
    return { ...env, ...values };
  }

  it("fails before signing when a release secret is missing", () => {
    expect(() =>
      run("bash", ["scripts/sign-android-release.sh", "missing.apk"], {
        stdio: "pipe",
        env: signingEnv(),
      }),
    ).toThrow(/Missing: ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD/);

    expect(() =>
      run("bash", ["scripts/sign-android-release.sh", "missing.apk"], {
        stdio: "pipe",
        env: signingEnv({ ANDROID_KEYSTORE_BASE64: "aaaa" }),
      }),
    ).toThrow(/Missing: ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD/);
  });
});

describe("ci workflow for a public repository", () => {
  const yaml = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

  function job(name, next) {
    const start = yaml.indexOf(`\n  ${name}:\n`);
    const end = next === null ? yaml.length : yaml.indexOf(`\n  ${next}:\n`);
    if (start < 0 || end < 0 || end <= start) throw new Error(`job ${name} not found`);
    return yaml.slice(start, end);
  }

  it("pins every action to a full commit SHA", () => {
    const uses = [...yaml.matchAll(/^\s*- uses: (\S+)/gm)].map((match) => match[1]);
    expect(uses.length).toBeGreaterThan(10);
    for (const use of uses) {
      expect(use).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
    }
  });

  it("keeps signing secrets out of jobs that run for a pull request", () => {
    for (const [name, next] of [
      ["check", "linux"],
      ["linux", "android"],
      ["android", "windows"],
      ["windows", "macos"],
    ]) {
      expect(job(name, next)).not.toMatch(/\$\{\{\s*secrets\./);
    }
    // macOS reads only the Apple secrets, and only in steps that run on a release.
    const macos = job("macos", "release");
    const steps = macos.split(/\n(?=\s{6}- )/);
    const buildStep = steps.find((text) => text.includes("Build the macOS bundle"));
    // The build step also runs on a main push, so each secret there is gated in its expression.
    for (const step of steps.filter((text) => text !== buildStep && /secrets\./.test(text))) {
      expect(step).toMatch(
        /^\s{8}if: (env\.HERMES_RELEASE == 'true'|steps\.apple\.outputs\.sign == 'true')$/m,
      );
    }
    for (const line of buildStep.split("\n").filter((text) => /secrets\./.test(text))) {
      expect(line).toMatch(
        /\$\{\{ steps\.apple\.outputs\.sign == 'true' && secrets\.APPLE_\w+ \|\| '' \}\}/,
      );
    }
    for (const match of macos.matchAll(/secrets\.(\w+)/g)) {
      expect(match[1]).toMatch(/^APPLE_/);
    }
    const release = job("release", "attach-macos");
    expect(release).toMatch(/secrets\.ANDROID_KEYSTORE_BASE64/);
    expect(release).toMatch(/startsWith\(github\.ref, 'refs\/tags\/v'\)/);
    expect(release).not.toMatch(/pull_request/);
    expect(job("attach-macos", null)).not.toMatch(/ANDROID_KEYSTORE/);
  });

  it("runs only the check job on a pull request and builds installers elsewhere", () => {
    expect(job("check", "linux")).not.toMatch(/^\s{4}if:/m);
    for (const [name, next] of [
      ["linux", "android"],
      ["android", "windows"],
      ["windows", "macos"],
      ["macos", "release"],
    ]) {
      expect(job(name, next)).toMatch(/^\s{4}if: github\.event_name != 'pull_request'$/m);
    }
    // A cancelled run must never be a release: only pull request runs share a group.
    expect(yaml).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/);
  });

  it("keeps the release waiting on every installer but macOS", () => {
    const release = job("release", "attach-macos");
    expect(release).toMatch(/needs: \[check, linux, windows, android\]/);
    expect(release).not.toMatch(/needs:.*macos/);
    expect(release).toMatch(/--require "\$require"/);
    expect(job("attach-macos", null)).toMatch(/needs: \[check, macos, release\]/);
    expect(job("attach-macos", null)).toMatch(/--require dmg/);
    expect(job("check", "linux")).toMatch(/release-version\.mjs --tag/);
  });
});

describe("publish-github-release.sh", () => {
  it("refuses a missing tag, a branch name, and an empty asset directory before calling gh", () => {
    expect(() => run("bash", ["scripts/publish-github-release.sh"], { stdio: "pipe" })).toThrow(
      /Usage/,
    );
    expect(() =>
      run("bash", ["scripts/publish-github-release.sh", "main", "missing"], { stdio: "pipe" }),
    ).toThrow(/version tag/);
    const dir = mkdtempSync(join(tmpdir(), "hermes-empty-"));
    try {
      expect(() =>
        run("bash", ["scripts/publish-github-release.sh", "v0.4.8", dir], { stdio: "pipe" }),
      ).toThrow(/No release files/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
