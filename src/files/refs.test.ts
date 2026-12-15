import { describe, expect, it } from "vitest";
import {
  canPreview,
  documentKind,
  fileKind,
  filesInMessage,
  servablePath,
  stripFileMentions,
} from "./refs";

describe("chat files", () => {
  it("reads a MEDIA tag and a Hermes path, and ignores a path outside the home", () => {
    const text = [
      "Segue o relatório.",
      "MEDIA:/home/hermes/.hermes/profiles/ceo/cache/scratch/relatorio-final.pdf",
      "Cópia em /home/hermes/.hermes/profiles/ceo/cache/scratch/notas.md",
      "Não servir /etc/passwd nem /home/hermes/secret.pdf",
    ].join("\n");
    const files = filesInMessage(text, [
      { path: "/home/hermes/.hermes/cache/images/foto.png", name: "foto.png" },
    ]);
    expect(files.map((file) => file.name)).toEqual(["foto.png", "relatorio-final.pdf", "notas.md"]);
    expect(servablePath("/etc/passwd", "path")).toBe(false);
    expect(servablePath("/tmp/../.hermes/a.pdf", "media")).toBe(false);
    expect(stripFileMentions(text)).not.toContain("relatorio-final.pdf");
    expect(stripFileMentions(text)).toContain("Segue o relatório.");
  });

  it("previews pdf, images and text, and only downloads the rest", () => {
    expect(fileKind("relatorio-final.pdf")).toBe("pdf");
    expect(canPreview("pdf")).toBe(true);
    expect(canPreview(fileKind("notas.md"))).toBe(true);
    expect(canPreview(fileKind("foto.png"))).toBe(true);
    expect(canPreview(fileKind("planilha.xlsx"))).toBe(false);
    expect(fileKind("logo.svg")).toBe("image");
    expect(canPreview(fileKind("index.html"))).toBe(true);
    expect(canPreview(fileKind("page.htm"))).toBe(true);
    expect(documentKind("index.html")).toBe("html");
    expect(documentKind("page.htm")).toBe("html");
    expect(documentKind("notas.md")).toBe("markdown");
    expect(documentKind("notas.markdown")).toBe("markdown");
    expect(documentKind("logo.svg")).toBe("image");
  });
});
