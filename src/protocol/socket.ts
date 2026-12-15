/** A transport that delivers whole text frames. The protocol client does not open URLs itself. */

export interface FrameHandlers {
  onFrame: (text: string) => void;
  onClose: (info: { code: number }) => void;
}

export interface FrameSocket {
  send(data: string): void;
  close(): void;
  subscribe(handlers: FrameHandlers): void;
}

interface EventedSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(
    type: string,
    listener: (event: { data?: unknown; code?: number }) => void,
  ): void;
}

export function frameText(data: unknown): string | null {
  if (typeof data === "string") return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data as ArrayBufferView);
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(data)) return data.toString("utf8");
  return null;
}

export function adaptSocket(socket: EventedSocket): FrameSocket {
  const buffer: string[] = [];
  let closed: { code: number } | null = null;
  let handlers: FrameHandlers | null = null;

  socket.addEventListener("message", (event) => {
    const text = frameText(event.data);
    if (text === null) return;
    if (handlers) handlers.onFrame(text);
    else buffer.push(text);
  });
  socket.addEventListener("close", (event) => {
    closed = { code: typeof event.code === "number" ? event.code : 1006 };
    handlers?.onClose(closed);
  });

  return {
    send(data: string) {
      socket.send(data);
    },
    close() {
      socket.close();
    },
    subscribe(next) {
      handlers = next;
      for (const text of buffer) next.onFrame(text);
      buffer.length = 0;
      if (closed) next.onClose(closed);
    },
  };
}

export function openBrowserSocket(url: string, protocols: string[]): FrameSocket {
  return adaptSocket(new WebSocket(url, protocols));
}
