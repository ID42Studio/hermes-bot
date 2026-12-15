import { useEffect, useRef, useState } from "react";
import { RESIZE_DEBOUNCE_MS, createPaintGate, flushResize, queueResize } from "../files/viewer";

interface PdfPageHandle {
  getViewport: (opts: { scale: number }) => { width: number; height: number };
  render: (opts: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => {
    promise: Promise<void>;
  };
}

interface PdfDoc {
  numPages: number;
  getPage: (page: number) => Promise<PdfPageHandle>;
}

const THUMB_LIMIT = 20;

/** Centered PDF pages on a grey field, with a thumbnail strip when there is more than one page. */
export function PdfStage(props: {
  bytes: Uint8Array;
  zoom: number;
  pageLabel: string;
  onPaint: (page: number, zoom: number, width: number) => void;
  onError: () => void;
}) {
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [layout, setLayout] = useState(0);
  const scroll = useRef<HTMLDivElement>(null);
  const gate = useRef(createPaintGate());
  const onError = useRef(props.onError);
  onError.current = props.onError;

  useEffect(() => {
    let cancelled = false;
    setPdf(null);
    gate.current = createPaintGate();
    setLayout(0);
    void import("pdfjs-dist")
      .then(async (pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const next = (await pdfjs.getDocument({ data: props.bytes.slice() }).promise) as PdfDoc;
        if (!cancelled) setPdf(next);
      })
      .catch(() => {
        if (!cancelled) onError.current();
      });
    return () => {
      cancelled = true;
    };
  }, [props.bytes]);

  useEffect(() => {
    const node = scroll.current;
    if (!node || !pdf) return;
    let timer = 0;
    const observer = new ResizeObserver(() => {
      const queued = queueResize(gate.current, node.clientWidth);
      gate.current = queued.gate;
      if (!queued.wait) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        gate.current = flushResize(gate.current);
        setLayout(gate.current.width);
      }, RESIZE_DEBOUNCE_MS);
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [pdf]);

  const pages = pdf ? Array.from({ length: pdf.numPages }, (_, index) => index + 1) : [];
  const fit = Math.max(280, Math.min(760, (layout || 760) - 64));
  const pageWidth = Math.round(fit * props.zoom);
  const showThumbs = pages.length > 1;

  return (
    <div className="pdf-stage" data-testid="pdf-stage">
      <div className="pdf-scroll" ref={scroll} data-testid="pdf-scroll">
        {layout > 0
          ? pages.map((page) => (
              <PdfPage
                key={`${page}-${layout}-${props.zoom}`}
                doc={pdf!}
                page={page}
                width={pageWidth}
                zoom={props.zoom}
                onPaint={props.onPaint}
              />
            ))
          : null}
      </div>
      {showThumbs ? (
        <div
          className="pdf-thumbs"
          data-testid="pdf-thumbs"
          role="listbox"
          aria-label={props.pageLabel}
        >
          {pages.slice(0, THUMB_LIMIT).map((page) => (
            <button
              key={page}
              type="button"
              role="option"
              aria-label={`${props.pageLabel} ${page}`}
              onClick={() => {
                const scroller = scroll.current;
                const target = scroller?.querySelector<HTMLElement>(`[data-page="${page}"]`);
                if (!scroller || !target) return;
                scroller.scrollTo({ top: Math.max(0, target.offsetTop - 16) });
              }}
            >
              <PdfThumb doc={pdf!} page={page} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function PdfPage(props: {
  doc: PdfDoc;
  page: number;
  width: number;
  zoom: number;
  onPaint: (page: number, zoom: number, width: number) => void;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const onPaint = useRef(props.onPaint);
  onPaint.current = props.onPaint;
  useEffect(() => {
    const node = wrap.current;
    if (!node) return;
    let cancelled = false;
    const paint = async () => {
      const width = node.clientWidth || props.width;
      const page = await props.doc.getPage(props.page);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = width / Math.max(base.width, 1);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      const context = canvas.getContext("2d");
      if (!context) return;
      await page.render({ canvasContext: context, viewport }).promise;
      if (cancelled) return;
      node.replaceChildren(canvas);
      onPaint.current(props.page, props.zoom, width);
    };
    const root = node.closest(".pdf-scroll");
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void paint();
      },
      { root: root instanceof Element ? root : null },
    );
    observer.observe(node);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [props.doc, props.page, props.zoom, props.width]);
  return (
    <div ref={wrap} className="pdf-page" data-page={props.page} style={{ width: props.width }} />
  );
}

function PdfThumb(props: { doc: PdfDoc; page: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    if (!node) return;
    let cancelled = false;
    void (async () => {
      const page = await props.doc.getPage(props.page);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 64 / Math.max(base.width, 1) });
      node.width = Math.max(1, Math.floor(viewport.width));
      node.height = Math.max(1, Math.floor(viewport.height));
      const context = node.getContext("2d");
      if (!context) return;
      await page.render({ canvasContext: context, viewport }).promise;
    })();
    return () => {
      cancelled = true;
    };
  }, [props.doc, props.page]);
  return <canvas ref={canvas} />;
}
