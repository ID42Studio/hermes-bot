/** One FastAPI validation item: `provider: Field required`. */
function fieldMessage(item: Record<string, unknown>): string {
  const msg = typeof item.msg === "string" ? item.msg.trim() : "";
  if (!msg) return "";
  const loc = Array.isArray(item.loc) ? item.loc : [];
  const field = [...loc]
    .reverse()
    .find((part) => typeof part === "string" && part !== "body" && part !== "");
  return typeof field === "string" ? `${field}: ${msg}` : msg;
}

function validationLines(items: unknown[]): string {
  return items
    .flatMap((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return [];
      const line = fieldMessage(item as Record<string, unknown>);
      return line ? [line] : [];
    })
    .join("; ");
}

function validationFromText(text: string): string {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start < 0 || end <= start) return "";
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!Array.isArray(parsed)) return "";
    return validationLines(parsed);
  } catch {
    return "";
  }
}

/**
 * Turn a gateway error body into one line.
 * FastAPI 422 `detail` arrays become `field: msg`. Raw JSON is not returned.
 */
export function formatHttpDetail(detail: unknown): string {
  if (typeof detail === "string") {
    const embedded = validationFromText(detail);
    if (embedded) return embedded;
    const trimmed = detail.trim();
    if (trimmed.startsWith("[") || trimmed.startsWith("{")) return "";
    return trimmed;
  }
  if (Array.isArray(detail)) return validationLines(detail);
  if (detail && typeof detail === "object") {
    const record = detail as Record<string, unknown>;
    if (typeof record.msg === "string") return fieldMessage(record);
    if (typeof record.message === "string") return record.message.trim();
    if (typeof record.reason === "string") return record.reason.trim();
    return "";
  }
  return "";
}
