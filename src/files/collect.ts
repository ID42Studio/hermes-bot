import { directiveProse, splitDirectives } from "../chat/directives";
import type { TimelineItem } from "../chat/reduce";
import { filesInMessage, mergeFiles, type ChatFile } from "./refs";

/** Every file the conversation mentions or attached, newest first, once each. */
export function filesInConversation(items: TimelineItem[]): ChatFile[] {
  const seen = new Set<string>();
  const out: ChatFile[] = [];
  for (const item of [...items].reverse()) {
    if (item.kind !== "message") continue;
    const prose =
      item.role === "assistant" ? directiveProse(splitDirectives(item.text)) : item.text;
    for (const file of mergeFiles(item.files ?? [], filesInMessage(prose))) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      out.push(file);
    }
  }
  return out;
}
