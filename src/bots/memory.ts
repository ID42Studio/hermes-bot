import { gatewayRest } from "../protocol/rest";

/**
 * What a bot remembers between conversations.
 *
 * Hermes keeps two files per profile, read by the memory tool and put in the
 * system prompt as a snapshot when a conversation starts:
 * - `MEMORY.md` ("memory"): notes the bot wrote for itself.
 * - `USER.md` ("profile"): what it learned about the person.
 *
 * The gateway lists both as cards on `GET /api/learning/graph` (one card per
 * `§`-separated entry) and deletes one with `DELETE /api/learning/node`. The
 * id names the entry by a digest of its text, so a list that shifted since it
 * was drawn still deletes the entry the user picked, or refuses as stale.
 * `PUT /api/learning/node` rewrites one entry under the same lock, within the
 * file's size budget. `POST /api/memory/reset` removes one or both files.
 */
export type MemorySource = "memory" | "profile";

export interface MemoryEntry {
  id: string;
  source: MemorySource;
  title: string;
  body: string;
  /** The gateway cuts a card's body at 1200 characters. The whole entry is one more read. */
  truncated: boolean;
}

export interface MemoryOverview {
  entries: MemoryEntry[];
  /** External memory provider the bot also uses (Honcho, Mem0…). Empty for the built-in files only. */
  provider: string;
}

export type MemoryResetTarget = "all" | "memory" | "user";

/** Length at which `agent/learning_graph.py` stops a card's body. */
const BODY_CAP = 1200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function sourceOf(value: unknown): MemorySource | null {
  return value === "memory" || value === "profile" ? value : null;
}

/**
 * Cards from `GET /api/learning/graph`. The ids come from the graph's memory
 * nodes, which follow the cards in the same order; a gateway that sends no
 * node ids gets them built the way Hermes builds them
 * (`memory:<source>:<index>:<fingerprint>`).
 */
export function parseMemoryGraph(value: unknown): MemoryEntry[] {
  if (!isRecord(value) || !Array.isArray(value.memory)) return [];
  const nodeIds = Array.isArray(value.nodes)
    ? value.nodes
        .filter(isRecord)
        .filter((node) => node.kind === "memory" && typeof node.id === "string")
        .map((node) => String(node.id))
    : [];
  return value.memory.flatMap((card, index) => {
    if (!isRecord(card)) return [];
    const source = sourceOf(card.source);
    const body = typeof card.body === "string" ? card.body.trim() : "";
    if (!source || !body) return [];
    const fingerprint = typeof card.fingerprint === "string" ? card.fingerprint : "";
    const id =
      nodeIds[index] ??
      (fingerprint ? `memory:${source}:${index}:${fingerprint}` : `memory:${source}:${index}`);
    const title =
      typeof card.title === "string" && card.title.trim()
        ? card.title.trim()
        : (body.split("\n")[0] ?? "").replace(/^#+\s*/, "").slice(0, 80);
    return [
      {
        id,
        source,
        title,
        body,
        truncated: typeof card.body === "string" && card.body.length >= BODY_CAP,
      },
    ];
  });
}

/** `GET /api/memory`: the active external provider, if any. */
export function parseMemoryProvider(value: unknown): string {
  if (!isRecord(value)) return "";
  return typeof value.active === "string" ? value.active.trim() : "";
}

/** Splits the entries into what the bot knows about the person and its own notes. */
export function groupMemory(entries: MemoryEntry[]): Record<MemorySource, MemoryEntry[]> {
  return {
    profile: entries.filter((entry) => entry.source === "profile"),
    memory: entries.filter((entry) => entry.source === "memory"),
  };
}

/** Hermes separates entries with a line holding only `§`; one inside an edit would split it in two. */
const DELIMITER_LINE = /^\s*§\s*$/m;

/** Why an edited entry cannot be saved as typed, or null when it can. */
export function memoryEditProblem(text: string): "empty" | "delimiter" | null {
  if (!text.trim()) return "empty";
  if (DELIMITER_LINE.test(text)) return "delimiter";
  return null;
}

/** True when the gateway is older than the memory routes. */
export function memoryUnsupported(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return message.includes("HTTP 404") || message.includes("HTTP 405");
}

function profileQuery(profile: string): string {
  return `profile=${encodeURIComponent(profile)}`;
}

export interface MemoryApi {
  load(): Promise<MemoryOverview>;
  read(id: string): Promise<string>;
  remove(id: string): Promise<void>;
  edit(id: string, content: string): Promise<void>;
  reset(target: MemoryResetTarget): Promise<void>;
}

/** Memory routes for one bot on one gateway. */
export function memoryApi(base: string, profile: string): MemoryApi {
  const query = profileQuery(profile);
  return {
    async load() {
      const [graph, status] = await Promise.all([
        gatewayRest(base, "GET", `/api/learning/graph?${query}`),
        // The provider line is a hint. A gateway that refuses it still lists the entries.
        gatewayRest(base, "GET", `/api/memory?${query}`).catch(() => null),
      ]);
      return { entries: parseMemoryGraph(graph), provider: parseMemoryProvider(status) };
    },
    async read(id) {
      const body = await gatewayRest(
        base,
        "GET",
        `/api/learning/node?${query}&id=${encodeURIComponent(id)}`,
      );
      if (!isRecord(body) || body.ok === false || typeof body.content !== "string") {
        throw new Error(
          `http|${isRecord(body) && typeof body.message === "string" ? body.message : "HTTP 404"}`,
        );
      }
      return body.content;
    },
    async remove(id) {
      const body = await gatewayRest(base, "DELETE", `/api/learning/node?${query}`, {
        id,
        profile,
      });
      if (isRecord(body) && body.ok === false) {
        throw new Error(`http|${typeof body.message === "string" ? body.message : "HTTP 400"}`);
      }
    },
    async edit(id, content) {
      const body = await gatewayRest(base, "PUT", `/api/learning/node?${query}`, {
        id,
        content: content.trim(),
        profile,
      });
      if (isRecord(body) && body.ok === false) {
        throw new Error(`http|${typeof body.message === "string" ? body.message : "HTTP 400"}`);
      }
    },
    async reset(target) {
      await gatewayRest(base, "POST", `/api/memory/reset?${query}`, { target });
    },
  };
}
