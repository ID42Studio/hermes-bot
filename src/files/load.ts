import { isTauri } from "../bridge/link";
import { fileNameOf } from "./refs";

export interface LoadedFile {
  name: string;
  mime: string;
  size: number;
  bytes: Uint8Array;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const step = 0x8000;
  for (let index = 0; index < bytes.length; index += step) {
    binary += String.fromCharCode(...bytes.subarray(index, index + step));
  }
  return btoa(binary);
}

function bytesFromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function filenameFrom(header: string | null, fallback: string): string {
  const match = header?.match(/filename="?([^";]+)"?/i);
  return match?.[1] || fileNameOf(fallback);
}

/** Download a path the gateway itself is willing to serve. The bytes never come from a raw disk read. */
export async function fetchGatewayFile(
  base: string,
  path: string,
  profile: string,
): Promise<LoadedFile> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const body = await invoke<{ name: string; mime: string; size: number; data_base64: string }>(
      "gateway_fetch_file",
      { path, profile },
    );
    const bytes = bytesFromBase64(body.data_base64);
    return {
      name: body.name || fileNameOf(path),
      mime: body.mime || "application/octet-stream",
      size: body.size || bytes.byteLength,
      bytes,
    };
  }
  const url = new URL("/api/files/download", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("path", path);
  if (profile) url.searchParams.set("profile", profile);
  const response = await fetch(url, { credentials: "include" });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  return {
    name: filenameFrom(response.headers.get("content-disposition"), path),
    mime: response.headers.get("content-type") || "application/octet-stream",
    size: Number(response.headers.get("content-length")) || bytes.byteLength,
    bytes,
  };
}

export async function saveLoadedFile(file: LoadedFile): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const saved = await invoke<string>("save_download", {
      name: file.name,
      dataBase64: bytesToBase64(file.bytes),
    });
    if (!saved) return;
    const { openPath } = await import("@tauri-apps/plugin-opener");
    await openPath(saved);
    return;
  }
  const copy = new Uint8Array(file.bytes.byteLength);
  copy.set(file.bytes);
  const blob = new Blob([copy], { type: file.mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}

/** Write the bytes to a temp file and open them with the system browser, or a view intent on Android. */
export async function openInBrowser(file: LoadedFile): Promise<void> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("open_in_browser", { name: file.name, dataBase64: bytesToBase64(file.bytes) });
    return;
  }
  const copy = new Uint8Array(file.bytes.byteLength);
  copy.set(file.bytes);
  const blob = new Blob([copy], { type: file.mime || "text/html" });
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, "_blank", "noopener,noreferrer");
  if (!opened) {
    URL.revokeObjectURL(url);
    throw new Error("popup blocked");
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
