import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stageReleaseAssets } from "./release-assets.mjs";
import { buildManifest, releaseDownloadUrl, updaterTargets } from "./updater-manifest.mjs";
import {
  blake2b512,
  checkPrivateKeyShape,
  parsePublicKey,
  signingState,
  updaterBuildConfig,
  verifyUpdaterFile,
  verifyUpdaterSignature,
} from "./updater-signing.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const b64 = (text) => Buffer.from(text, "utf8").toString("base64");

/** A minisign key in Tauri's encoding, made with Node so the tests need no CLI. */
function makeKey() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  const keyId = randomBytes(8);
  const label = Buffer.from(keyId).reverse().toString("hex").toUpperCase();
  const pub = b64(
    `untrusted comment: minisign public key: ${label}\n${Buffer.concat([Buffer.from("Ed"), keyId, raw]).toString("base64")}\n`,
  );
  const signData = (data, comment = "timestamp:1\tfile:app\tversion:0.16.0") => {
    const signature = sign(null, blake2b512(data), privateKey);
    const global = sign(null, Buffer.concat([signature, Buffer.from(comment)]), privateKey);
    return b64(
      [
        "untrusted comment: signature from tauri secret key",
        Buffer.concat([Buffer.from("ED"), keyId, signature]).toString("base64"),
        `trusted comment: ${comment}`,
        global.toString("base64"),
        "",
      ].join("\n"),
    );
  };
  return { pub, signData };
}

describe("updater signing settings", () => {
  it("signs with all three, skips with none, and refuses a partial set", () => {
    const all = {
      TAURI_SIGNING_PRIVATE_KEY: "key",
      TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "pw",
      TAURI_UPDATER_PUBKEY: "pub",
    };
    expect(signingState(all)).toEqual({ state: "on", missing: [] });
    expect(signingState({}).state).toBe("off");
    expect(signingState({ ...all, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: " " })).toEqual({
      state: "partial",
      missing: ["TAURI_SIGNING_PRIVATE_KEY_PASSWORD"],
    });
  });

  it("fails the check from the CLI and names what is missing", () => {
    const result = spawnSync("node", ["scripts/updater-signing.mjs", "check"], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, TAURI_UPDATER_PUBKEY: "x" },
    });
    expect(result.status).toBe(1);
    expect(result.stdout).toMatch(
      /missing: TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD/,
    );
  });

  it("names a private key that was pasted twice or is the public key", () => {
    const key = b64("untrusted comment: rsign encrypted secret key\nRWRTY0Iy\n");
    expect(() => checkPrivateKeyShape(key)).not.toThrow();
    expect(() => checkPrivateKeyShape(`${key}${key}`)).toThrow(/one base64 block/);
    expect(() => checkPrivateKeyShape(`${key}\n${key}`)).toThrow(/one base64 block/);
    expect(() => checkPrivateKeyShape(makeKey().pub)).toThrow(/not the \.key\.pub file/);
  });

  it("puts only the public key in the build config", () => {
    const { pub } = makeKey();
    expect(updaterBuildConfig(`${pub}\n`)).toEqual({ plugins: { updater: { pubkey: pub } } });
    expect(() => updaterBuildConfig(b64("not a key"))).toThrow(/not a Tauri updater key/);
    expect(() => updaterBuildConfig("")).toThrow(/empty/);
  });
});

describe("updater signatures", () => {
  const data = Buffer.from("installer bytes");

  it("accepts a file signed with the published key", () => {
    const key = makeKey();
    const result = verifyUpdaterSignature(
      { prehash: blake2b512(data) },
      key.signData(data),
      key.pub,
    );
    expect(result.trustedComment).toMatch(/version:0\.16\.0$/);
    expect(parsePublicKey(key.pub).key).toHaveLength(32);
  });

  it("refuses a public key with anything that is not base64, like zsh's trailing %", () => {
    const key = makeKey();
    expect(() => parsePublicKey(`${key.pub}%`)).toThrow(/"%" at position .*zsh/);
    expect(() => updaterBuildConfig(`${key.pub}%`)).toThrow(/not base64/);
    expect(() => parsePublicKey(`${key.pub.slice(0, 20)} ${key.pub.slice(20)}`)).toThrow(
      /not base64/,
    );
    expect(() => parsePublicKey(key.pub.slice(0, -1))).toThrow(/one base64 block/);
    expect(updaterBuildConfig(`  ${key.pub}\n`).plugins.updater.pubkey).toBe(key.pub);
  });

  it("rejects a changed file, another key, and a changed trusted comment", () => {
    const key = makeKey();
    const other = makeKey();
    const signature = key.signData(data);
    expect(() =>
      verifyUpdaterSignature({ prehash: blake2b512(Buffer.from("other")) }, signature, key.pub),
    ).toThrow(/does not match the file/);
    expect(() =>
      verifyUpdaterSignature({ prehash: blake2b512(data) }, signature, other.pub),
    ).toThrow(/but TAURI_UPDATER_PUBKEY is key/);
    const lines = Buffer.from(signature, "base64").toString("utf8").split("\n");
    lines[2] = lines[2].replace("0.16.0", "9.9.9");
    expect(() =>
      verifyUpdaterSignature({ prehash: blake2b512(data) }, b64(lines.join("\n")), key.pub),
    ).toThrow(/trusted comment was not signed/);
  });

  // The real signer, so a format change in the Tauri CLI fails here and not in a release.
  it("verifies a signature made by the Tauri CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-signer-"));
    try {
      const keyPath = join(dir, "updater.key");
      const env = { ...process.env, CI: "true", TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test" };
      delete env.TAURI_SIGNING_PRIVATE_KEY;
      delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
      const tauri = join(root, "node_modules/.bin/tauri");
      execFileSync(tauri, ["signer", "generate", "--ci", "-p", "test", "-w", keyPath], {
        env,
        stdio: "pipe",
      });
      const file = join(dir, "hermes-bot-0.16.0-linux-amd64.deb");
      writeFileSync(file, randomBytes(4096));
      execFileSync(tauri, ["signer", "sign", "-f", keyPath, "--app-version", "0.16.0", file], {
        env,
        stdio: "pipe",
      });
      const pub = readFileSync(`${keyPath}.pub`, "utf8");
      const result = await verifyUpdaterFile(file, readFileSync(`${file}.sig`, "utf8"), pub);
      expect(result.trustedComment).toMatch(/version:0\.16\.0/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("sign-updater-release.sh", () => {
  // A secret pasted from a Windows editor ends in "\r\n"; the CLI alone fails on it.
  it("signs with a key and password pasted with a trailing line break", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-sign-"));
    try {
      const keyPath = join(dir, "updater.key");
      const base = { ...process.env, CI: "true" };
      delete base.TAURI_SIGNING_PRIVATE_KEY;
      delete base.TAURI_SIGNING_PRIVATE_KEY_PATH;
      const tauri = join(root, "node_modules/.bin/tauri");
      execFileSync(tauri, ["signer", "generate", "--ci", "-p", "test", "-w", keyPath], {
        env: base,
        stdio: "pipe",
      });
      const assets = join(dir, "assets");
      mkdirSync(assets);
      writeFileSync(join(assets, "hermes-bot-0.16.0-linux-amd64.deb"), randomBytes(2048));
      const output = execFileSync(
        "bash",
        ["scripts/sign-updater-release.sh", assets, "0.16.0", "v0.16.0"],
        {
          cwd: root,
          encoding: "utf8",
          env: {
            ...base,
            TAURI_SIGNING_PRIVATE_KEY: `${readFileSync(keyPath, "utf8").trim()}\r\n`,
            TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "test\r\n",
            TAURI_UPDATER_PUBKEY: readFileSync(`${keyPath}.pub`, "utf8"),
            GITHUB_REPOSITORY: "ID42Studio/hermes-bot",
          },
        },
      );
      expect(output).toMatch(/Verified hermes-bot-0\.16\.0-linux-amd64\.deb/);
      const manifest = JSON.parse(readFileSync(join(assets, "latest.json"), "utf8"));
      expect(Object.keys(manifest.platforms)).toEqual(["linux-x86_64-deb"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("latest.json", () => {
  const version = "0.16.0";
  const tag = "v0.16.0";
  const repo = "ID42Studio/hermes-bot";

  it("maps each release file to the targets the app looks up", () => {
    expect(updaterTargets(`hermes-bot-${version}-linux-amd64.AppImage`, version)).toEqual([
      "linux-x86_64-appimage",
      "linux-x86_64",
    ]);
    expect(updaterTargets(`hermes-bot-${version}-linux-amd64.deb`, version)).toEqual([
      "linux-x86_64-deb",
    ]);
    expect(updaterTargets(`hermes-bot-${version}-linux-amd64.rpm`, version)).toEqual([
      "linux-x86_64-rpm",
    ]);
    expect(updaterTargets(`hermes-bot-${version}-windows-x64-setup.exe`, version)).toEqual([
      "windows-x86_64-nsis",
      "windows-x86_64",
    ]);
    expect(updaterTargets(`hermes-bot-${version}-windows-x64.msi`, version)).toEqual([
      "windows-x86_64-msi",
    ]);
    expect(updaterTargets(`hermes-bot-${version}-macos-arm64.app.tar.gz`, version)).toEqual([
      "darwin-aarch64-app",
      "darwin-aarch64",
    ]);
    for (const name of [
      `hermes-bot-${version}-macos-arm64.dmg`,
      `hermes-bot-${version}-android-arm64.apk`,
      `hermes-bot-${version}-linux-amd64.deb.sig`,
      `hermes-bot-0.15.0-linux-amd64.deb`,
      "latest.json",
    ]) {
      expect(updaterTargets(name, version)).toEqual([]);
    }
  });

  it("lists Linux and Windows, then merges macOS into the published copy", () => {
    const files = [
      `hermes-bot-${version}-linux-amd64.deb`,
      `hermes-bot-${version}-windows-x64-setup.exe`,
      `hermes-bot-${version}-android-arm64.apk`,
    ];
    const signatures = Object.fromEntries(files.map((name) => [name, `sig-of-${name}\n`]));
    const first = buildManifest({
      version,
      tag,
      repo,
      files,
      signatures,
      pubDate: "2026-12-18T00:00:00Z",
    });
    expect(Object.keys(first.platforms)).toEqual([
      "linux-x86_64-deb",
      "windows-x86_64",
      "windows-x86_64-nsis",
    ]);
    expect(first.platforms["linux-x86_64-deb"]).toEqual({
      signature: `sig-of-${files[0]}`,
      url: releaseDownloadUrl(repo, tag, files[0]),
    });
    expect(first.platforms["linux-x86_64-deb"].url).toBe(
      "https://github.com/ID42Studio/hermes-bot/releases/download/v0.16.0/hermes-bot-0.16.0-linux-amd64.deb",
    );

    const mac = `hermes-bot-${version}-macos-arm64.app.tar.gz`;
    const merged = buildManifest({
      version,
      tag,
      repo,
      files: [mac],
      signatures: { [mac]: "mac-sig" },
      base: first,
    });
    expect(Object.keys(merged.platforms)).toContain("linux-x86_64-deb");
    expect(merged.platforms["darwin-aarch64-app"].signature).toBe("mac-sig");
    expect(merged.pub_date).toBe(first.pub_date);
    expect(() =>
      buildManifest({ version, tag, repo, files: [mac], signatures: {}, base: first }),
    ).toThrow(/has no .*\.sig/);
    expect(() =>
      buildManifest({
        version,
        tag,
        repo,
        files: [mac],
        signatures: { [mac]: "s" },
        base: { ...first, version: "0.15.0" },
      }),
    ).toThrow(/is for 0\.15\.0/);
  });

  describe("from the CLI", () => {
    let dir;
    beforeEach(() => {
      dir = mkdtempSync(join(tmpdir(), "hermes-manifest-"));
    });
    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    function runManifest(pub, extra = []) {
      return spawnSync(
        "node",
        [
          "scripts/updater-manifest.mjs",
          dir,
          "--version",
          version,
          "--tag",
          tag,
          "--repo",
          repo,
          ...extra,
        ],
        { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, TAURI_UPDATER_PUBKEY: pub } },
      );
    }

    it("writes latest.json only when every signature matches the public key", () => {
      const key = makeKey();
      const name = `hermes-bot-${version}-linux-amd64.AppImage`;
      const bytes = randomBytes(2048);
      writeFileSync(join(dir, name), bytes);
      writeFileSync(join(dir, `${name}.sig`), key.signData(bytes));
      writeFileSync(join(dir, `hermes-bot-${version}-android-arm64.apk`), "apk");

      const wrong = runManifest(makeKey().pub);
      expect(wrong.status).toBe(1);
      expect(wrong.stderr).toMatch(/TAURI_UPDATER_PUBKEY is key/);

      const ok = runManifest(key.pub);
      expect(ok.status, ok.stderr).toBe(0);
      const manifest = JSON.parse(readFileSync(join(dir, "latest.json"), "utf8"));
      expect(manifest.version).toBe(version);
      expect(manifest.notes).toBe(`https://github.com/${repo}/releases/tag/${tag}`);
      expect(Object.keys(manifest.platforms)).toEqual(["linux-x86_64", "linux-x86_64-appimage"]);
    });

    it("fails when an updater file has no signature", () => {
      writeFileSync(join(dir, `hermes-bot-${version}-windows-x64.msi`), "msi");
      const result = runManifest(makeKey().pub);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/windows-x64\.msi has no/);
    });
  });
});

describe("macOS updater archive", () => {
  it("is published under the .dmg's name and needs exactly one .dmg", () => {
    const dir = mkdtempSync(join(tmpdir(), "hermes-assets-"));
    try {
      const macos = join(dir, "incoming/macos");
      mkdirSync(macos, { recursive: true });
      writeFileSync(join(macos, "Hermes Bot.app.tar.gz"), "tar");
      expect(() => stageReleaseAssets(join(dir, "incoming"), join(dir, "out"), "0.16.0")).toThrow(
        /0 disk images/,
      );
      writeFileSync(join(macos, "Hermes Bot_0.16.0_aarch64.dmg"), "dmg");
      expect(
        stageReleaseAssets(join(dir, "incoming"), join(dir, "out"), "0.16.0", {
          requireKinds: ["dmg", "app.tar.gz"],
        }),
      ).toEqual(["hermes-bot-0.16.0-macos-arm64.app.tar.gz", "hermes-bot-0.16.0-macos-arm64.dmg"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("ci workflow for automatic updates", () => {
  const yaml = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

  function job(name, next) {
    const start = yaml.indexOf(`\n  ${name}:\n`);
    const end = next === null ? yaml.length : yaml.indexOf(`\n  ${next}:\n`);
    if (start < 0 || end < 0 || end <= start) throw new Error(`job ${name} not found`);
    return yaml.slice(start, end);
  }

  it("keeps the private key in the publishing jobs and the public key in the builds", () => {
    for (const [name, next] of [
      ["check", "linux"],
      ["linux", "android"],
      ["android", "windows"],
      ["windows", "macos"],
      ["macos", "release"],
    ]) {
      expect(job(name, next)).not.toMatch(/TAURI_SIGNING_PRIVATE_KEY/);
    }
    for (const [name, next] of [
      ["linux", "android"],
      ["windows", "macos"],
      ["macos", "release"],
    ]) {
      const text = job(name, next);
      expect(text).toMatch(/UPDATER_PUBKEY: \$\{\{ vars\.TAURI_UPDATER_PUBKEY \}\}/);
      expect(text).toMatch(/updater-signing\.mjs config/);
    }
    expect(job("android", "windows")).not.toMatch(/UPDATER/);
  });

  it("signs only after the settings check passes", () => {
    for (const [name, next] of [
      ["release", "attach-macos"],
      ["attach-macos", null],
    ]) {
      const steps = job(name, next).split(/\n(?=\s{6}- )/);
      expect(steps.some((text) => /updater-signing\.mjs check/.test(text))).toBe(true);
      const signing = steps.filter((text) => /sign-updater-release\.sh/.test(text));
      expect(signing).toHaveLength(1);
      expect(signing[0]).toMatch(/^\s{8}if: steps\.updater\.outputs\.sign == 'true'$/m);
    }
    expect(job("attach-macos", null)).toMatch(/--merge "\$published\/latest\.json"/);
    expect(job("macos", "release")).toMatch(/\*\.app\.tar\.gz/);
  });
});
