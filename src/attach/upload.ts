import { apiBase } from "../protocol/relay";
import { isTauri } from "../bridge/link";
import { bytesToBase64 } from "./bytes";
import { mimeFor, type StagedUpload } from "./model";

export interface UploadedFile {
  path: string;
  size: number;
  stagedUpload: StagedUpload | null;
}

export interface UploadedImage {
  path: string;
  name: string;
  bytes: number;
  mime: string;
}

function endpoint(base: string, path: string, profile: string): string {
  const root = apiBase(base);
  const url = new URL(path.replace(/^\//, ""), root.endsWith("/") ? root : `${root}/`);
  if (profile) url.searchParams.set("profile", profile);
  return url.toString();
}

function detailOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail;
  } catch {
    // The gateway sometimes returns plain text.
  }
  return body.trim();
}

function stagedOf(value: unknown): StagedUpload | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (
    typeof row.install_id !== "string" ||
    typeof row.path !== "string" ||
    typeof row.profile_home !== "string"
  )
    return null;
  return { install_id: row.install_id, path: row.path, profile_home: row.profile_home };
}

export async function uploadFile(
  base: string,
  profile: string,
  name: string,
  mime: string,
  bytes: Uint8Array,
  onProgress: (percent: number) => void,
): Promise<UploadedFile> {
  onProgress(8);
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const body = await invoke<{ path?: string; size?: number; staged_upload?: unknown }>(
      "gateway_upload_file",
      {
        profile,
        name,
        mime: mime || mimeFor(name),
        dataBase64: bytesToBase64(bytes),
      },
    );
    onProgress(100);
    if (!body.path) throw new Error("upload");
    return {
      path: body.path,
      size: body.size ?? bytes.byteLength,
      stagedUpload: stagedOf(body.staged_upload),
    };
  }
  const form = new FormData();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  form.append("file", new Blob([copy], { type: mime || "application/octet-stream" }), name);
  const body = await postForm(endpoint(base, "/api/chat/file-upload", profile), form, onProgress);
  const path = typeof body.path === "string" ? body.path : "";
  if (!path) throw new Error("upload");
  return {
    path,
    size: typeof body.size === "number" ? body.size : bytes.byteLength,
    stagedUpload: stagedOf(body.staged_upload),
  };
}

export async function uploadImage(
  base: string,
  profile: string,
  name: string,
  mime: string,
  bytes: Uint8Array,
  onProgress: (percent: number) => void,
): Promise<UploadedImage> {
  onProgress(8);
  const type = mime || mimeFor(name, "image/png");
  const dataUrl = `data:${type};base64,${bytesToBase64(bytes)}`;
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    const body = await invoke<{ path?: string; name?: string; bytes?: number; mime_type?: string }>(
      "gateway_upload_image",
      {
        profile,
        filename: name,
        dataUrl,
      },
    );
    onProgress(100);
    if (!body.path) throw new Error("upload");
    return {
      path: body.path,
      name: body.name || name,
      bytes: body.bytes ?? bytes.byteLength,
      mime: body.mime_type || type,
    };
  }
  const response = await fetch(endpoint(base, "/api/chat/image-upload", profile), {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ data_url: dataUrl, filename: name }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(detailOf(text) || `HTTP ${response.status}`);
  onProgress(100);
  const body = JSON.parse(text) as {
    path?: string;
    name?: string;
    bytes?: number;
    mime_type?: string;
  };
  if (!body.path) throw new Error("upload");
  return {
    path: body.path,
    name: body.name || name,
    bytes: body.bytes ?? bytes.byteLength,
    mime: body.mime_type || type,
  };
}

function postForm(
  url: string,
  form: FormData,
  onProgress: (percent: number) => void,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", url);
    request.withCredentials = true;
    request.upload.onprogress = (event) => {
      if (!event.lengthComputable) return;
      onProgress(Math.max(8, Math.min(99, Math.round((event.loaded / event.total) * 100))));
    };
    request.onload = () => {
      const text = request.responseText || "";
      if (request.status < 200 || request.status >= 300) {
        reject(new Error(detailOf(text) || `HTTP ${request.status}`));
        return;
      }
      try {
        resolve(JSON.parse(text) as Record<string, unknown>);
      } catch {
        reject(new Error("upload"));
      }
    };
    request.onerror = () => reject(new Error("network"));
    request.send(form);
  });
}
