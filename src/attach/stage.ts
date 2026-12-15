import type { ChatFile } from "../files/refs";
import { bytesToBase64 } from "./bytes";
import {
  formatRef,
  manifestOf,
  roomKind,
  type ComposerDraft,
  type RoomManifestItem,
} from "./model";

type Request = (method: string, params: Record<string, unknown>) => Promise<unknown>;

function notesFor(drafts: ComposerDraft[]): string[] {
  const notes: string[] = [];
  for (const draft of drafts) {
    if (draft.kind === "url" && draft.url) notes.push(formatRef("url", draft.url));
    if (draft.kind === "folder" && draft.folderPath)
      notes.push(formatRef("folder", draft.folderPath));
  }
  return notes;
}

export async function stageBot(
  request: Request,
  profile: string,
  sessionId: string,
  drafts: ComposerDraft[],
): Promise<{ notes: string[]; files: ChatFile[] }> {
  const notes = notesFor(drafts);
  const files: ChatFile[] = [];
  for (const draft of drafts) {
    if ((draft.kind !== "file" && draft.kind !== "image") || !draft.uploadedPath) continue;
    if (draft.kind === "file") {
      const attached = (await request("file.attach", {
        session_id: sessionId,
        profile,
        path: draft.uploadedPath,
        name: draft.name,
        ...(draft.stagedUpload ? { staged_upload: draft.stagedUpload } : {}),
      })) as { ref_text?: string; path?: string };
      if (typeof attached?.ref_text === "string" && attached.ref_text.trim())
        notes.push(attached.ref_text.trim());
      const path =
        typeof attached?.path === "string" && attached.path ? attached.path : draft.uploadedPath;
      notes.push(`MEDIA:${path}`);
      files.push({ path, name: draft.name, source: "attachment" });
      continue;
    }
    const attached = (await request("image.attach", {
      session_id: sessionId,
      profile,
      path: draft.uploadedPath,
    })) as { path?: string };
    const path =
      typeof attached?.path === "string" && attached.path ? attached.path : draft.uploadedPath;
    notes.push(`MEDIA:${path}`);
    files.push({ path, name: draft.name, source: "attachment", previewUrl: draft.previewUrl });
  }
  return { notes, files };
}

export async function stageRoom(
  request: Request,
  roomId: string,
  drafts: ComposerDraft[],
): Promise<{ notes: string[]; files: ChatFile[]; manifest: RoomManifestItem[] }> {
  const notes = notesFor(drafts);
  const files: ChatFile[] = [];
  const manifest: RoomManifestItem[] = [];
  for (const draft of drafts) {
    if (draft.kind !== "file" && draft.kind !== "image") continue;
    if (!draft.bytes) continue;
    const uploaded = (await request("groups.attachment.upload", {
      room_id: roomId,
      upload_id: `u${draft.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 24) || "1"}`,
      kind: roomKind(draft.name, draft.mime),
      name: draft.name,
      mime: draft.mime || "application/octet-stream",
      data_base64: bytesToBase64(draft.bytes),
    })) as { attachment_id?: string; kind?: string; name?: string; size?: number; mime?: string };
    const item = manifestOf(
      uploaded,
      draft.name,
      draft.mime || "application/octet-stream",
      draft.size,
    );
    if (!item) throw new Error("attachment");
    manifest.push(item);
    files.push({
      path: item.attachment_id,
      name: item.name,
      source: "attachment",
      previewUrl: draft.previewUrl,
    });
  }
  return { notes, files, manifest };
}

/** Best-effort copy into each member bot session. A missing method must not block the room send. */
export async function stageRoomMembers(
  request: Request,
  members: { profile: string; sessionId: string | null }[],
  drafts: ComposerDraft[],
): Promise<void> {
  for (const member of members) {
    if (!member.sessionId) continue;
    for (const draft of drafts) {
      if (!draft.bytes || (draft.kind !== "file" && draft.kind !== "image")) continue;
      const data = bytesToBase64(draft.bytes);
      try {
        if (draft.kind === "image") {
          await request("image.attach_bytes", {
            session_id: member.sessionId,
            profile: member.profile,
            content_base64: data,
            filename: draft.name,
          });
        } else {
          await request("file.attach", {
            session_id: member.sessionId,
            profile: member.profile,
            name: draft.name,
            data_url: `data:${draft.mime || "application/octet-stream"};base64,${data}`,
          });
        }
      } catch {
        // The room manifest is the copy the other members actually receive.
      }
    }
  }
}
