/**
 * Updater signing for release builds.
 *
 * Each file the updater installs is signed with a minisign key. The private
 * key and its password are repository secrets, and the public key is a
 * repository variable (docs/RELEASING.md, "Automatic updates"). This script:
 *
 * - `check`: tells a release job whether to sign, the way the Apple secrets
 *   check does. All three set means sign, none set means a release without
 *   automatic updates, and only some set fails the job.
 * - `config <out.json>`: writes the `--config` file that puts the public key
 *   in the build, which turns the app's updater on.
 * - `verify <file> <file.sig>`: checks a signature against the public key, so
 *   a key that does not match the variable stops the release instead of
 *   shipping updates every installed app would refuse.
 */
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  appendFileSync,
  createReadStream,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { pathToFileURL } from "node:url";

/** The secrets and the variable a signed release needs, in the order the docs list them. */
export const UPDATER_SETTINGS = [
  "TAURI_SIGNING_PRIVATE_KEY",
  "TAURI_SIGNING_PRIVATE_KEY_PASSWORD",
  "TAURI_UPDATER_PUBKEY",
];

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ state: "on" | "off" | "partial", missing: string[] }}
 */
export function signingState(env) {
  const missing = UPDATER_SETTINGS.filter((name) => !(env[name] ?? "").trim());
  if (missing.length === 0) return { state: "on", missing };
  if (missing.length === UPDATER_SETTINGS.length) return { state: "off", missing };
  return { state: "partial", missing };
}

function decodeBase64Text(value, what) {
  const text = Buffer.from(value.trim(), "base64").toString("utf8");
  if (!text.startsWith("untrusted comment:")) {
    throw new Error(
      `${what} is not a Tauri updater ${what === "Public key" ? "key" : "signature"}.`,
    );
  }
  return text.split(/\r?\n/);
}

/**
 * Node's base64 decoder skips characters that are not base64, but the app's
 * updater refuses the whole key over one of them and then cannot install any
 * update. v0.16.0 and v0.16.1 shipped a key with a "%" at the end (the mark
 * zsh prints after output with no final newline), so the check is strict.
 */
function checkPublicKeyShape(text) {
  const odd = text.search(/[^A-Za-z0-9+/=]/);
  if (odd >= 0) {
    const char = JSON.stringify(text[odd]);
    const zsh = text[odd] === "%" && odd === text.length - 1;
    throw new Error(
      `TAURI_UPDATER_PUBKEY has ${char} at position ${odd}, which is not base64. ` +
        (zsh
          ? "zsh prints % after output that does not end in a newline: paste the key without it."
          : "Paste only the content of the .key.pub file, as one line."),
    );
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new Error(
      `TAURI_UPDATER_PUBKEY is not one base64 block (${text.length} characters). Paste only the content of the .key.pub file, as one line.`,
    );
  }
}

/**
 * The public key as Tauri prints it: base64 of the minisign `.pub` text.
 * @returns {{ keyId: string, key: Buffer }}
 */
export function parsePublicKey(value) {
  if (!value || !value.trim()) throw new Error("Public key is empty.");
  checkPublicKeyShape(value.trim());
  const lines = decodeBase64Text(value, "Public key");
  const raw = Buffer.from(lines[1] ?? "", "base64");
  if (raw.length !== 42 || raw.subarray(0, 2).toString("latin1") !== "Ed") {
    throw new Error("Public key is not an Ed25519 minisign key.");
  }
  return { keyId: raw.subarray(2, 10).toString("hex"), key: raw.subarray(10) };
}

/**
 * A `.sig` file as Tauri writes it: base64 of the minisign signature text.
 */
export function parseSignature(value) {
  if (!value || !value.trim()) throw new Error("Signature is empty.");
  const lines = decodeBase64Text(value, "Signature");
  const raw = Buffer.from(lines[1] ?? "", "base64");
  const algorithm = raw.subarray(0, 2).toString("latin1");
  if (raw.length !== 74 || (algorithm !== "Ed" && algorithm !== "ED")) {
    throw new Error("Signature is not an Ed25519 minisign signature.");
  }
  const prefix = "trusted comment: ";
  const comment = lines[2] ?? "";
  if (!comment.startsWith(prefix)) throw new Error("Signature has no trusted comment.");
  const globalSignature = Buffer.from(lines[3] ?? "", "base64");
  if (globalSignature.length !== 64) throw new Error("Signature has no global signature.");
  return {
    algorithm,
    keyId: raw.subarray(2, 10).toString("hex"),
    signature: raw.subarray(10),
    trustedComment: comment.slice(prefix.length),
    globalSignature,
  };
}

function ed25519Key(raw) {
  return createPublicKey({
    key: { kty: "OKP", crv: "Ed25519", x: raw.toString("base64url") },
    format: "jwk",
  });
}

/**
 * Checks `signature` (the `.sig` text) for data whose prehash or bytes are
 * given. Throws with the reason when it does not verify.
 * @param {{ prehash: Buffer, bytes?: Buffer }} data blake2b-512 of the file,
 *   and the file itself for a legacy (non-prehashed) signature.
 */
export function verifyUpdaterSignature(data, signatureText, publicKeyText) {
  const pub = parsePublicKey(publicKeyText);
  const sig = parseSignature(signatureText);
  if (sig.keyId !== pub.keyId) {
    throw new Error(
      `Signed with key ${sig.keyId.toUpperCase()}, but TAURI_UPDATER_PUBKEY is key ${pub.keyId.toUpperCase()}.`,
    );
  }
  const key = ed25519Key(pub.key);
  const message = sig.algorithm === "ED" ? data.prehash : data.bytes;
  if (!message) throw new Error("A legacy signature needs the whole file.");
  if (!verify(null, message, key, sig.signature)) {
    throw new Error("The signature does not match the file.");
  }
  const global = Buffer.concat([sig.signature, Buffer.from(sig.trustedComment, "utf8")]);
  if (!verify(null, global, key, sig.globalSignature)) {
    throw new Error("The trusted comment was not signed with this key.");
  }
  return { trustedComment: sig.trustedComment };
}

export function blake2b512(bytes) {
  return createHash("blake2b512").update(bytes).digest();
}

async function hashFile(path) {
  const hash = createHash("blake2b512");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest();
}

/** Verifies `<file>` against `<file>.sig` text. */
export async function verifyUpdaterFile(path, signatureText, publicKeyText) {
  const sig = parseSignature(signatureText);
  const data =
    sig.algorithm === "ED"
      ? { prehash: await hashFile(path) }
      : { prehash: Buffer.alloc(0), bytes: readFileSync(path) };
  return verifyUpdaterSignature(data, signatureText, publicKeyText);
}

/**
 * Catches a private key that was pasted wrong (twice, with the public key, or
 * cut short) before the Tauri CLI fails on it with a bare base64 error. It
 * only checks the shape: the CLI still decrypts it with the password.
 */
export function checkPrivateKeyShape(value) {
  const text = (value ?? "").trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
    // Only the shape is reported, never the content.
    const lines = text.split(/\r?\n/).length;
    const odd = text.search(/[^A-Za-z0-9+/=]/);
    const padding = text.indexOf("=");
    const shape = [
      `${text.length} characters on ${lines} line${lines === 1 ? "" : "s"}`,
      odd >= 0 ? `a character that is not base64 at position ${odd}` : "",
      padding >= 0 && padding < text.length - 2 ? `"=" at position ${padding}, before the end` : "",
    ]
      .filter(Boolean)
      .join("; ");
    throw new Error(
      `TAURI_SIGNING_PRIVATE_KEY is not one base64 block (${shape}). A Tauri key is one line of about 350 characters ending in "=". Paste only the content of the .key file, once, with nothing before or after it.`,
    );
  }
  const lines = Buffer.from(text, "base64").toString("utf8").split(/\r?\n/);
  if (!lines[0]?.startsWith("untrusted comment:") || !/secret key/i.test(lines[0])) {
    throw new Error(
      "TAURI_SIGNING_PRIVATE_KEY is not a Tauri private key. Use the .key file, not the .key.pub file.",
    );
  }
}

/**
 * The `--config` overlay for `tauri build` on a release. It only puts the
 * public key in the app, which turns its updater on. Signing happens later,
 * in the release job, so the build jobs never hold the private key.
 */
export function updaterBuildConfig(publicKeyText) {
  parsePublicKey(publicKeyText);
  return { plugins: { updater: { pubkey: publicKeyText.trim() } } };
}

function check() {
  const { state, missing } = signingState(process.env);
  if (state === "partial") {
    console.log(
      `::error title=Updater signing::Some updater settings are set but these are missing: ${missing.join(", ")}`,
    );
    process.exitCode = 1;
    return;
  }
  if (state === "on") {
    try {
      parsePublicKey(process.env.TAURI_UPDATER_PUBKEY);
    } catch (error) {
      console.log(`::error title=Updater signing::TAURI_UPDATER_PUBKEY: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    try {
      checkPrivateKeyShape(process.env.TAURI_SIGNING_PRIVATE_KEY);
    } catch (error) {
      console.log(`::error title=Updater signing::${error.message}`);
      process.exitCode = 1;
      return;
    }
  } else {
    console.log(
      "::warning title=Updater signing::No updater key is set. This release is published without automatic updates.",
    );
  }
  const sign = state === "on" ? "true" : "false";
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `sign=${sign}\n`);
  console.log(`sign=${sign}`);
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  try {
    if (command === "check") return check();
    if (command === "config" && args.length === 1) {
      const config = updaterBuildConfig(process.env.TAURI_UPDATER_PUBKEY ?? "");
      writeFileSync(args[0], `${JSON.stringify(config, null, 2)}\n`);
      return;
    }
    if (command === "verify" && args.length === 2) {
      const { trustedComment } = await verifyUpdaterFile(
        args[0],
        readFileSync(args[1], "utf8"),
        process.env.TAURI_UPDATER_PUBKEY ?? "",
      );
      console.log(`Verified ${args[0]} (${trustedComment})`);
      return;
    }
    console.error(
      "Usage: node scripts/updater-signing.mjs check | config <out.json> | verify <file> <file.sig>",
    );
    process.exitCode = 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}
