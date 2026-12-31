/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { translate } from "../i18n";
import { FileCards } from "./files-view";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const invoke = vi.hoisted(() => vi.fn());
const revealItemInDir = vi.hoisted(() => vi.fn());
vi.mock("../bridge/link", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir }));

const t = (key: Parameters<typeof translate>[1]) => translate("en", key);

describe("downloading a file from its card", () => {
  let host: HTMLDivElement;
  let root: Root;
  const find = (id: string) => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);

  beforeEach(async () => {
    invoke.mockReset();
    revealItemInDir.mockReset();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () =>
      root.render(
        <FileCards
          t={t}
          files={[{ path: "/data/report.pdf", name: "report.pdf", source: "bot" } as never]}
          serverUrl="https://hermes.example"
          profile="default"
        />,
      ),
    );
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.documentElement.classList.remove("android");
  });

  /** The gateway's answer, then what saving it does. */
  async function download(fetched: unknown, saved?: unknown) {
    invoke.mockImplementation(async (command: string) => {
      const answer = command === "gateway_fetch_file" ? fetched : saved;
      if (typeof answer === "string" && answer.includes("|")) throw answer;
      return answer;
    });
    await act(async () =>
      host.querySelector<HTMLElement>(".file-menu button[aria-haspopup]")!.click(),
    );
    await act(async () => find("file-download")!.click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  const file = { name: "report.pdf", mime: "application/pdf", size: 2, data_base64: "aGk=" };

  it("says where the file went and shows it in its folder, without opening it", async () => {
    await download(file, "/home/ada/Downloads/report (1).pdf");
    expect(find("download-saved")?.textContent).toContain("Saved: report (1).pdf");
    expect(revealItemInDir).not.toHaveBeenCalled();
    await act(async () => find("download-reveal")!.click());
    expect(revealItemInDir).toHaveBeenCalledWith("/home/ada/Downloads/report (1).pdf");
    await act(async () => find("download-note-close")!.click());
    expect(find("download-saved")).toBeNull();
  });

  it("shows why a download failed", async () => {
    await download("too_large|File is larger than 20 MB");
    expect(find("download-failed")?.textContent).toContain("larger than 20 MB");
    await download("http|HTTP 404: Not found");
    expect(find("download-failed")?.textContent).toContain("could not be downloaded");
    await download(file, "save|No space left on device");
    expect(find("download-failed")?.textContent).toContain("could not be saved");
  });

  it("says nothing after a cancelled save dialog", async () => {
    await download(file, "cancelled|No place was chosen");
    expect(find("download-failed")).toBeNull();
    expect(find("download-saved")).toBeNull();
  });

  it("names the Downloads folder on Android and offers no folder button", async () => {
    document.documentElement.classList.add("android");
    await download(file, "/storage/emulated/0/Download/report.pdf");
    expect(find("download-saved")?.textContent).toContain("Saved in Downloads: report.pdf");
    expect(find("download-reveal")).toBeNull();
    await download(file, "save|Permission denied");
    expect(find("download-failed")?.textContent).toContain("in Downloads");
  });
});
