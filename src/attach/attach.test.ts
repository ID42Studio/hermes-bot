import { describe, expect, it } from "vitest";
import {
  ATTACH_ACTIONS,
  FILE_MAX_BYTES,
  IMAGE_MAX_BYTES,
  ROOM_MAX_BYTES,
  atQuery,
  formatRef,
  httpUrl,
  insertCompletion,
  manifestOf,
  outgoingText,
  readyToSend,
  roomKind,
  sizeProblem,
} from "./model";

describe("composer attachments", () => {
  it("keeps every attach action, including folder and prompt snippets", () => {
    expect(ATTACH_ACTIONS).toEqual(["files", "folder", "images", "paste", "url", "snippets"]);
  });

  it("uses the gateway caps: 16 MiB files, 25 MB images, 15_000_000 in a room", () => {
    expect(sizeProblem(FILE_MAX_BYTES, "file", false)).toBe("");
    expect(sizeProblem(FILE_MAX_BYTES + 1, "file", false)).toBe("file");
    expect(sizeProblem(IMAGE_MAX_BYTES, "image", false)).toBe("");
    expect(sizeProblem(IMAGE_MAX_BYTES + 1, "image", false)).toBe("image");
    expect(sizeProblem(ROOM_MAX_BYTES, "file", true)).toBe("");
    expect(sizeProblem(ROOM_MAX_BYTES + 1, "image", true)).toBe("room");
    expect(roomKind("foto.png", "image/png")).toBe("image");
    expect(roomKind("relatorio.pdf", "application/pdf")).toBe("pdf");
    expect(roomKind("notas.txt", "text/plain")).toBe("file");
  });

  it("quotes refs the way the gateway does and does not repeat a ref the user typed", () => {
    expect(formatRef("file", "/home/hermes/.hermes/uploads/web-ab-notas.txt")).toBe(
      "@file:/home/hermes/.hermes/uploads/web-ab-notas.txt",
    );
    expect(formatRef("folder", "/home/hermes/Meu projeto")).toBe(
      "@folder:`/home/hermes/Meu projeto`",
    );
    expect(formatRef("url", "https://odoo.example/doc")).toBe("@url:https://odoo.example/doc");
    const typed = "Olha @folder:`/tmp/Meu projeto`";
    expect(outgoingText(typed, ["@folder:`/tmp/Meu projeto`", "@url:https://odoo.example"])).toBe(
      `${typed}\n@url:https://odoo.example`,
    );
    expect(outgoingText("", ["MEDIA:/tmp/a.png"])).toBe("MEDIA:/tmp/a.png");
  });

  it("accepts only http(s) urls and builds a room manifest with the five required fields", () => {
    expect(httpUrl("https://odoo.example/a")).toBe("https://odoo.example/a");
    expect(httpUrl("file:///etc/passwd")).toBe("");
    expect(httpUrl("not a url")).toBe("");
    const item = manifestOf(
      {
        attachment_id: "att_" + "a".repeat(32),
        kind: "file",
        name: "notas.txt",
        size: 12,
        mime: "text/plain",
      },
      "notas.txt",
      "text/plain",
      12,
    );
    expect(item && Object.keys(item).sort()).toEqual([
      "attachment_id",
      "kind",
      "mime",
      "name",
      "size",
    ]);
    expect(manifestOf({ attachment_id: "nope" }, "a.txt", "text/plain", 1)).toBeNull();
  });

  it("completes the @ word under the caret and allows a send that is only attachments", () => {
    expect(atQuery("veja @rel", 9)).toBe("@rel");
    expect(atQuery("veja arquivo", 12)).toBeNull();
    const inserted = insertCompletion("abra @fo", 8, "@folder:`/tmp/docs`");
    expect(inserted.text).toBe("abra @folder:`/tmp/docs` ");
    expect(
      readyToSend("", [
        {
          id: "1",
          kind: "url",
          name: "https://a",
          size: 0,
          mime: "",
          progress: 100,
          error: "",
          url: "https://a",
        },
      ]),
    ).toBe(true);
    expect(readyToSend("", [])).toBe(false);
    expect(
      readyToSend("oi", [
        { id: "1", kind: "file", name: "a", size: 1, mime: "", progress: 40, error: "" },
      ]),
    ).toBe(false);
  });
});
