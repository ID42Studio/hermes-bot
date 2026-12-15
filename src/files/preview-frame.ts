import { useEffect, useState } from "react";
import { isTauri } from "../bridge/link";

/**
 * Where an HTML preview iframe loads from. In the installed app a `srcdoc`
 * frame inherits the app's CSP, which blocks every inline script, so the
 * preview bridge never ran there. The page is handed to Rust and loaded from
 * the `hermes-preview:` scheme, which sends the preview's own CSP. The
 * browser build keeps `srcdoc`.
 */
export type PreviewFrame = { src: string } | { srcDoc: string } | null;

export async function previewFrame(srcdoc: string): Promise<PreviewFrame> {
  if (!srcdoc) return null;
  if (!isTauri()) return { srcDoc: srcdoc };
  try {
    const { invoke, convertFileSrc } = await import("@tauri-apps/api/core");
    const id = await invoke<string>("preview_put", { html: srcdoc });
    return { src: convertFileSrc(id, "hermes-preview") };
  } catch {
    return { srcDoc: srcdoc };
  }
}

export function usePreviewFrame(srcdoc: string): PreviewFrame {
  const [frame, setFrame] = useState<PreviewFrame>(null);
  useEffect(() => {
    let cancelled = false;
    setFrame(null);
    void previewFrame(srcdoc).then((next) => {
      if (!cancelled) setFrame(next);
    });
    return () => {
      cancelled = true;
    };
  }, [srcdoc]);
  return frame;
}
