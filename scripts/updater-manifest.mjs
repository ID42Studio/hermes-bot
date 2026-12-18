/**
 * Write `latest.json`, the file installed apps read to find an update.
 *
 * The app asks https://github.com/<repo>/releases/latest/download/latest.json,
 * so GitHub serves the copy on the newest stable release. A prerelease is
 * never "latest", and its manifest is not offered to anyone.
 *
 * Each platform entry points at a release file and carries that file's
 * signature. Every signature is checked against TAURI_UPDATER_PUBKEY before
 * the manifest is written.
 *
 * The release job writes it for Linux and Windows. attach-macos runs again
 * with --merge on the published copy to add macOS once its build finishes.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { verifyUpdaterFile } from "./updater-signing.mjs";

const ARCH = {
  amd64: "x86_64",
  x64: "x86_64",
  x86: "i686",
  i386: "i686",
  arm64: "aarch64",
};

/**
 * The updater targets a published file serves. The app looks for
 * `{os}-{arch}-{bundle}` first and then `{os}-{arch}`, so each platform's
 * preferred file also fills the short key.
 * @returns {string[]} empty when the updater cannot install this file.
 */
export function updaterTargets(name, version) {
  const prefix = `hermes-bot-${version}-`;
  if (!name.startsWith(prefix)) return [];
  const rest = name.slice(prefix.length);
  let match = /^linux-([a-z0-9]+)\.(AppImage|deb|rpm)$/.exec(rest);
  if (match) {
    const arch = ARCH[match[1]];
    if (!arch) return [];
    const bundle = match[2].toLowerCase();
    const targets = [`linux-${arch}-${bundle}`];
    if (bundle === "appimage") targets.push(`linux-${arch}`);
    return targets;
  }
  match = /^windows-([a-z0-9]+)(-setup\.exe|\.msi)$/.exec(rest);
  if (match) {
    const arch = ARCH[match[1]];
    if (!arch) return [];
    if (match[2] === ".msi") return [`windows-${arch}-msi`];
    return [`windows-${arch}-nsis`, `windows-${arch}`];
  }
  match = /^macos-([a-z0-9]+)\.app\.tar\.gz$/.exec(rest);
  if (match) {
    const arch = ARCH[match[1]];
    if (!arch) return [];
    return [`darwin-${arch}-app`, `darwin-${arch}`];
  }
  return [];
}

export function releaseDownloadUrl(repo, tag, name) {
  return `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`;
}

/**
 * @param {{ version: string, tag: string, repo: string, files: string[],
 *   signatures: Record<string, string>, pubDate?: string, notes?: string,
 *   base?: { version: string, platforms: Record<string, unknown> } | null }} input
 */
export function buildManifest(input) {
  const { version, tag, repo, files, signatures } = input;
  if (input.base && input.base.version !== version) {
    throw new Error(
      `The published latest.json is for ${input.base.version}, not ${version}. Refusing to merge.`,
    );
  }
  const platforms = { ...(input.base?.platforms ?? {}) };
  let added = 0;
  for (const name of [...files].sort()) {
    const targets = updaterTargets(name, version);
    if (targets.length === 0) continue;
    const signature = signatures[name];
    if (!signature) throw new Error(`${name} has no ${name}.sig.`);
    const entry = { signature: signature.trim(), url: releaseDownloadUrl(repo, tag, name) };
    for (const target of targets) platforms[target] = entry;
    added += 1;
  }
  if (added === 0) throw new Error("No updater files to list.");
  const manifest = {
    version,
    notes: input.notes ?? `https://github.com/${repo}/releases/tag/${tag}`,
    pub_date: input.pubDate ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms: Object.fromEntries(Object.entries(platforms).sort(([a], [b]) => a.localeCompare(b))),
  };
  if (input.base?.pub_date) manifest.pub_date = input.base.pub_date;
  return manifest;
}

async function main() {
  const args = process.argv.slice(2);
  const options = { dir: null, version: null, tag: null, repo: null, merge: null, out: null };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    const flag = /^--(version|tag|repo|merge|out)$/.exec(arg);
    if (flag) {
      options[flag[1]] = args[index + 1] ?? null;
      index += 1;
    } else if (!options.dir) options.dir = arg;
    else {
      console.error(`Unexpected argument "${arg}".`);
      process.exitCode = 1;
      return;
    }
  }
  const { dir, version, tag, repo } = options;
  if (!dir || !version || !tag || !repo) {
    console.error(
      "Usage: node scripts/updater-manifest.mjs <assets-dir> --version X.Y.Z --tag vX.Y.Z --repo owner/name [--merge published.json] [--out latest.json]",
    );
    process.exitCode = 1;
    return;
  }
  const pubkey = process.env.TAURI_UPDATER_PUBKEY ?? "";
  try {
    const files = readdirSync(dir).filter((name) => updaterTargets(name, version).length > 0);
    const signatures = {};
    for (const name of files) {
      const sigPath = join(dir, `${name}.sig`);
      if (!existsSync(sigPath)) throw new Error(`${name} has no ${name}.sig.`);
      const signature = readFileSync(sigPath, "utf8");
      // Fails the release when the build key and the published public key differ.
      await verifyUpdaterFile(join(dir, name), signature, pubkey);
      signatures[name] = signature;
      console.log(`Verified ${name}`);
    }
    const base = options.merge ? JSON.parse(readFileSync(options.merge, "utf8")) : null;
    const manifest = buildManifest({ version, tag, repo, files, signatures, base });
    const out = options.out ?? join(dir, "latest.json");
    writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Wrote ${out} for ${Object.keys(manifest.platforms).join(", ")}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
