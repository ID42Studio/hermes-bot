/**
 * Copy Tauri and Android build outputs to release file names that include
 * the version, platform, and architecture. The macOS updater archive
 * (`.app.tar.gz`) is named after the .dmg.
 */
import { copyFileSync, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * WiX MSI versions are major.minor.patch with an optional numeric build.
 * `0.4.8` and `0.4.8-1` work. `0.4.8-rc.1` does not, so the release keeps the NSIS exe.
 */
export function windowsMsiSupported(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/.exec(version);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const build = match[4] == null ? null : Number(match[4]);
  if (major > 255 || minor > 255 || patch > 65535) return false;
  if (build != null && build > 65535) return false;
  return true;
}

const LINUX_ARCH = {
  amd64: "amd64",
  x86_64: "amd64",
  x64: "amd64",
  i386: "i386",
  aarch64: "arm64",
  arm64: "arm64",
  armhf: "armhf",
  armhfp: "armhf",
};

function linuxArch(token) {
  const arch = LINUX_ARCH[token.toLowerCase()];
  if (!arch) {
    throw new Error(`Unsupported Linux architecture "${token}".`);
  }
  return arch;
}

function matchArch(filename, expression) {
  const match = filename.match(expression);
  return match ? match[1] : null;
}

/**
 * @returns {{ kind: string, name: string | null } | null}
 * Null means the file is not an installer. Installers with no architecture throw.
 * The macOS updater archive (kind `app.tar.gz`) comes back with no name.
 */
export function classifyReleaseAsset(filename, version) {
  const base = basename(filename);
  if (!version || /[/\\]/.test(version)) {
    throw new Error(`Version "${version}" cannot be used in a release file name.`);
  }
  // The macOS updater archive is "<Product>.app.tar.gz", with no version or
  // architecture. stageReleaseAssets names it after the .dmg built with it.
  if (/\.app\.tar\.gz$/i.test(base)) {
    return { kind: "app.tar.gz", name: null };
  }
  if (!/\.(deb|AppImage|rpm|exe|msi|dmg|apk)$/i.test(base)) return null;
  if (!base.includes(version)) {
    throw new Error(`${base} does not contain version ${version}.`);
  }

  const deb = matchArch(base, /_(amd64|arm64|armhf|i386)\.deb$/i);
  if (base.toLowerCase().endsWith(".deb")) {
    if (!deb) throw new Error(`Could not read the architecture from ${base}.`);
    return { kind: "deb", name: `hermes-bot-${version}-linux-${linuxArch(deb)}.deb` };
  }

  const appImage = matchArch(base, /_(amd64|aarch64|arm64|x86_64|i386)\.AppImage$/i);
  if (/\.AppImage$/i.test(base)) {
    if (!appImage) throw new Error(`Could not read the architecture from ${base}.`);
    return {
      kind: "AppImage",
      name: `hermes-bot-${version}-linux-${linuxArch(appImage)}.AppImage`,
    };
  }

  const rpm = matchArch(base, /\.(x86_64|aarch64|arm64|i386|armhfp)\.rpm$/i);
  if (base.toLowerCase().endsWith(".rpm")) {
    if (!rpm) throw new Error(`Could not read the architecture from ${base}.`);
    return { kind: "rpm", name: `hermes-bot-${version}-linux-${linuxArch(rpm)}.rpm` };
  }

  const exe = matchArch(base, /_(x64|x86|arm64)-setup\.exe$/i);
  if (base.toLowerCase().endsWith(".exe")) {
    if (!exe) throw new Error(`Could not read the architecture from ${base}.`);
    return { kind: "exe", name: `hermes-bot-${version}-windows-${exe.toLowerCase()}-setup.exe` };
  }

  const msi = matchArch(base, /_(x64|x86|arm64)(?:_[A-Za-z0-9-]+)?\.msi$/i);
  if (base.toLowerCase().endsWith(".msi")) {
    if (!msi) throw new Error(`Could not read the architecture from ${base}.`);
    return { kind: "msi", name: `hermes-bot-${version}-windows-${msi.toLowerCase()}.msi` };
  }

  const dmg = matchArch(base, /_(aarch64|arm64|x64|universal)\.dmg$/i);
  if (base.toLowerCase().endsWith(".dmg")) {
    if (!dmg) throw new Error(`Could not read the architecture from ${base}.`);
    const token = dmg.toLowerCase();
    const arch = token === "aarch64" || token === "arm64" ? "arm64" : token;
    return { kind: "dmg", name: `hermes-bot-${version}-macos-${arch}.dmg` };
  }

  if (base.toLowerCase().endsWith(".apk")) {
    const lower = base.toLowerCase();
    let arch = "arm64";
    if (lower.includes("armeabi")) arch = "arm";
    else if (
      lower.includes("x86_64") ||
      lower.includes("amd64") ||
      /(?:^|[^a-z])x64(?:[^a-z]|$)/.test(lower)
    ) {
      arch = "x64";
    } else if (/(?:^|[^a-z])x86(?:[^a-z0-9]|$)/.test(lower)) arch = "x86";
    else if (lower.includes("arm64") || lower.includes("aarch64")) arch = "arm64";
    return { kind: "apk", name: `hermes-bot-${version}-android-${arch}.apk` };
  }

  return null;
}

function walkFiles(dir, files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.endsWith(".app")) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(path, files);
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

export function stageReleaseAssets(incoming, dest, version, options = {}) {
  if (!statSync(incoming).isDirectory()) {
    throw new Error(`${incoming} is not a directory of build outputs.`);
  }
  mkdirSync(dest, { recursive: true });
  const found = [];
  for (const path of walkFiles(incoming)) {
    const classified = classifyReleaseAsset(path, version);
    if (classified) found.push({ ...classified, path });
  }
  const dmgs = found.filter((item) => item.kind === "dmg");
  for (const item of found) {
    if (item.name !== null) continue;
    // The .app archive takes the name and architecture of the .dmg built with it.
    if (dmgs.length !== 1) {
      throw new Error(
        `Found ${basename(item.path)} but ${dmgs.length} disk images, so its architecture is unknown.`,
      );
    }
    item.name = dmgs[0].name.replace(/\.dmg$/, ".app.tar.gz");
  }
  const staged = new Map();
  const kinds = new Set();
  for (const item of found) {
    if (staged.has(item.name)) {
      throw new Error(`Two installers would both be published as ${item.name}.`);
    }
    staged.set(item.name, item.path);
    kinds.add(item.kind);
  }
  if (staged.size === 0) {
    throw new Error(`No installers found in ${incoming}.`);
  }
  for (const kind of options.requireKinds ?? []) {
    if (!kinds.has(kind)) {
      throw new Error(`Release is missing a ${kind} installer under ${incoming}.`);
    }
  }
  const names = [...staged.keys()].sort();
  for (const name of names) {
    copyFileSync(staged.get(name), join(dest, name));
  }
  return names;
}

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function main() {
  const args = process.argv.slice(2);
  let incoming = null;
  let dest = null;
  let version = null;
  const requireKinds = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--version") {
      version = args[index + 1];
      index += 1;
      continue;
    }
    if (arg === "--require") {
      const value = args[index + 1] ?? "";
      requireKinds.push(
        ...value
          .split(",")
          .map((kind) => kind.trim())
          .filter(Boolean),
      );
      index += 1;
      continue;
    }
    if (!incoming) incoming = arg;
    else if (!dest) dest = arg;
    else {
      fail(`Unexpected argument "${arg}".`);
      return;
    }
  }
  if (!incoming || !dest || !version) {
    fail(
      "Usage: node scripts/release-assets.mjs <incoming-dir> <dest-dir> --version X.Y.Z [--require deb,apk]",
    );
    return;
  }
  try {
    const names = stageReleaseAssets(incoming, dest, version, { requireKinds });
    for (const name of names) console.log(name);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main();
}
