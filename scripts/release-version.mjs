/**
 * Compare the app version across package.json, tauri.conf.json, Cargo.toml,
 * and the Android versionName. With --tag, also require that tag.
 *
 * Android versionName is not stored on its own. src-tauri/gen/android/app/build.gradle.kts
 * reads tauri.android.versionName, and the Tauri CLI writes that property from
 * tauri.conf.json (or tauri.android.conf.json) when it builds the APK.
 */
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

export function parseTag(input) {
  const raw = String(input ?? "").trim();
  if (!raw) {
    throw new Error("A version tag is required, for example v0.4.8.");
  }
  const tag = raw.replace(/^refs\/tags\//, "");
  if (!/^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(tag)) {
    throw new Error(`Tag "${raw}" is not a version tag. Use vX.Y.Z or vX.Y.Z-rc.1.`);
  }
  const version = tag.slice(1);
  return { tag, version, prerelease: version.includes("-") };
}

export function cargoPackageVersion(toml) {
  const block = toml.split(/^\[/m).find((part) => part.startsWith("package]"));
  if (!block) {
    throw new Error("Cargo.toml is missing [package].");
  }
  const match = block.match(/^version\s*=\s*"([^"]+)"/m);
  if (!match) {
    throw new Error("Cargo.toml [package] is missing version.");
  }
  return match[1];
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Could not read ${path}: ${detail}`, { cause: error });
  }
}

function resolveVersionValue(value, configPath) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${configPath} version must be a non-empty string.`);
  }
  const trimmed = value.trim();
  const looksLikePath =
    trimmed.endsWith(".json") || trimmed.startsWith(".") || trimmed.includes("/");
  if (!looksLikePath) return trimmed;
  const path = isAbsolute(trimmed) ? trimmed : join(dirname(configPath), trimmed);
  const json = readJson(path);
  if (typeof json.version !== "string" || !json.version.trim()) {
    throw new Error(`${path} is missing a version string.`);
  }
  return json.version.trim();
}

function androidVersionName(root, tauriVersion) {
  const gradlePath = join(root, "src-tauri/gen/android/app/build.gradle.kts");
  if (!existsSync(gradlePath)) {
    throw new Error(`${gradlePath} is missing, so Android versionName cannot be checked.`);
  }
  const gradle = readFileSync(gradlePath, "utf8");
  const assignment = gradle.match(/^\s*versionName\s*=\s*(.+)$/m);
  if (!assignment || !assignment[1].includes("tauri.android.versionName")) {
    throw new Error(
      "Android versionName in src-tauri/gen/android/app/build.gradle.kts must read tauri.android.versionName. " +
        "A hard-coded versionName would not follow the release tag.",
    );
  }
  const overridePath = join(root, "src-tauri/tauri.android.conf.json");
  if (existsSync(overridePath)) {
    const override = readJson(overridePath);
    if (typeof override.version === "string" && override.version.trim()) {
      return resolveVersionValue(override.version, overridePath);
    }
  }
  return tauriVersion;
}

function platformOverrideVersions(root) {
  const versions = {};
  for (const platform of ["linux", "windows", "macos"]) {
    const path = join(root, `src-tauri/tauri.${platform}.conf.json`);
    if (!existsSync(path)) continue;
    const override = readJson(path);
    if (typeof override.version !== "string" || !override.version.trim()) continue;
    versions[`tauri.${platform}.conf.json`] = resolveVersionValue(override.version, path);
  }
  return versions;
}

export function collectVersions(root) {
  const packagePath = join(root, "package.json");
  const tauriPath = join(root, "src-tauri/tauri.conf.json");
  const cargoPath = join(root, "src-tauri/Cargo.toml");
  const packageJson = readJson(packagePath);
  if (typeof packageJson.version !== "string" || !packageJson.version.trim()) {
    throw new Error("package.json is missing a version string.");
  }
  const tauri = readJson(tauriPath);
  const tauriVersion = resolveVersionValue(tauri.version, tauriPath);
  return {
    "package.json": packageJson.version.trim(),
    "tauri.conf.json": tauriVersion,
    "Cargo.toml": cargoPackageVersion(readFileSync(cargoPath, "utf8")),
    "Android versionName": androidVersionName(root, tauriVersion),
    ...platformOverrideVersions(root),
  };
}

export function versionMismatch(versions, tagVersion) {
  const problems = [];
  const unique = new Set(Object.values(versions));
  if (unique.size !== 1) {
    problems.push("App versions do not match each other.");
  }
  if (tagVersion != null && [...unique].some((value) => value !== tagVersion)) {
    problems.push(`Tag version ${tagVersion} does not match the app version.`);
  }
  if (problems.length === 0) return null;
  const lines = Object.entries(versions).map(([name, value]) => `  ${name}: ${value}`);
  if (tagVersion != null) lines.push(`  tag: ${tagVersion}`);
  lines.push(
    "Android versionName is tauri.android.versionName. The Tauri CLI writes it from tauri.conf.json during the APK build, and the Android job checks the built APK.",
  );
  return `${problems.join("\n")}\n${lines.join("\n")}`;
}

function writeGithubOutput(fields) {
  if (!process.env.GITHUB_OUTPUT) return;
  const body = Object.entries(fields)
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  appendFileSync(process.env.GITHUB_OUTPUT, `${body}\n`);
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

export function checkReleaseVersion(root, tagInput) {
  const versions = collectVersions(root);
  let parsed = null;
  if (tagInput != null) {
    parsed = parseTag(tagInput);
  }
  const mismatch = versionMismatch(versions, parsed?.version ?? null);
  if (mismatch) {
    return { ok: false, message: mismatch, versions, tag: parsed };
  }
  return { ok: true, message: null, versions, tag: parsed };
}

function main() {
  const args = process.argv.slice(2);
  let tagInput = null;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--tag") {
      tagInput = args[index + 1];
      if (!tagInput || tagInput.startsWith("--")) {
        fail("Pass the version tag after --tag, for example --tag v0.4.8.");
        return;
      }
      index += 1;
      continue;
    }
    fail(`Unknown argument "${arg}". Usage: node scripts/release-version.mjs [--tag vX.Y.Z]`);
    return;
  }

  let result;
  try {
    result = checkReleaseVersion(process.cwd(), tagInput);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  if (!result.ok) {
    fail(result.message);
    return;
  }
  const version = result.versions["package.json"];
  if (result.tag) {
    console.log(`${result.tag.tag} matches app version ${version}.`);
    writeGithubOutput({
      tag: result.tag.tag,
      version,
      prerelease: result.tag.prerelease ? "true" : "false",
    });
    return;
  }
  console.log(
    `App version ${version} matches package.json, tauri.conf.json, Cargo.toml, and Android versionName.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
