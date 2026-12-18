import { gatewayRest } from "../protocol/rest";
import { parseMcp, type McpRow } from "./mcp";

export { parseMcp, type McpRow };

export interface SkillRow {
  name: string;
  description: string;
  enabled: boolean;
}

export interface ToolsetRow {
  name: string;
  /** The gateway's display name ("Web Search & Scraping"); empty on older gateways. */
  label: string;
  description: string;
  enabled: boolean;
  /** Tool names in the set, such as web_search. */
  tools: string[];
  /**
   * Whether the keys the action needs are there. Null when the gateway does
   * not say, so an older gateway never shows a missing key.
   */
  configured: boolean | null;
}

export interface BotSettings {
  skills: SkillRow[];
  toolsets: ToolsetRow[];
  servers: McpRow[];
  soul: string;
  model: string;
  provider: string;
}

export interface ProfileModelAssignment {
  provider: string;
  model: string;
}

export interface McpTestResult {
  ok: boolean;
  error: string;
  tools: string[];
}

function rows(value: unknown, key: string): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value)) return [];
  const list = value[key];
  return Array.isArray(list) ? list.filter(isRecord) : [];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseSkills(value: unknown): SkillRow[] {
  return rows(value, "skills").flatMap((row) => {
    const name = String(row.name ?? "").trim();
    if (!name) return [];
    return [{ name, description: String(row.description ?? ""), enabled: row.enabled !== false }];
  });
}

export function parseToolsets(value: unknown): ToolsetRow[] {
  const list = rows(value, "toolsets").length > 0 ? rows(value, "toolsets") : rows(value, "tools");
  return list.flatMap((row) => {
    const name = String(row.name ?? "").trim();
    if (!name) return [];
    return [
      {
        name,
        label: typeof row.label === "string" ? row.label.trim() : "",
        description: String(row.description ?? ""),
        enabled: row.enabled !== false,
        tools: Array.isArray(row.tools)
          ? row.tools.filter((tool): tool is string => typeof tool === "string")
          : [],
        configured: typeof row.configured === "boolean" ? row.configured : null,
      },
    ];
  });
}

/** An action that is on but cannot run: the gateway says a key it needs is missing. */
export function needsKey(row: ToolsetRow): boolean {
  return row.enabled && row.configured === false;
}

export function parseSoul(value: unknown): string {
  if (!isRecord(value)) return "";
  return typeof value.content === "string"
    ? value.content
    : typeof value.soul === "string"
      ? value.soul
      : "";
}

export function parseModel(value: unknown): string {
  return parseProfileModel(value).model;
}

export function parseProfileModel(value: unknown): ProfileModelAssignment {
  if (!isRecord(value)) return { provider: "", model: "" };
  const nested = isRecord(value.model) ? value.model : null;
  const model = nested
    ? typeof nested.default === "string"
      ? nested.default
      : typeof nested.model === "string"
        ? nested.model
        : ""
    : typeof value.model === "string"
      ? value.model
      : typeof value.default === "string"
        ? value.default
        : "";
  const provider = nested
    ? typeof nested.provider === "string"
      ? nested.provider
      : ""
    : typeof value.provider === "string"
      ? value.provider
      : "";
  return { provider: provider.trim(), model: model.trim() };
}

export function parseMcpTest(value: unknown): McpTestResult {
  const body = isRecord(value) ? value : {};
  const tools = Array.isArray(body.tools)
    ? body.tools.filter((item): item is string => typeof item === "string")
    : [];
  return { ok: body.ok === true, error: typeof body.error === "string" ? body.error : "", tools };
}

function profileQuery(profile: string): string {
  return `profile=${encodeURIComponent(profile)}`;
}

export async function loadBotSettings(base: string, profile: string): Promise<BotSettings> {
  const query = profileQuery(profile);
  const [skills, toolsets, servers, soul, model] = await Promise.all([
    gatewayRest(base, "GET", `/api/skills?${query}`).catch(() => ({ skills: [] })),
    gatewayRest(base, "GET", `/api/tools/toolsets?${query}`).catch(() => ({ toolsets: [] })),
    gatewayRest(base, "GET", `/api/mcp/servers?${query}`).catch(() => ({ servers: [] })),
    gatewayRest(base, "GET", `/api/profiles/${encodeURIComponent(profile)}/soul`).catch(() => ({
      content: "",
    })),
    gatewayRest(base, "GET", `/api/profiles/${encodeURIComponent(profile)}/model`).catch(() => ({
      model: "",
      provider: "",
    })),
  ]);
  const assignment = parseProfileModel(model);
  return {
    skills: parseSkills(skills),
    toolsets: parseToolsets(toolsets),
    servers: parseMcp(servers),
    soul: parseSoul(soul),
    model: assignment.model,
    provider: assignment.provider,
  };
}

export function setSkillEnabled(
  base: string,
  profile: string,
  name: string,
  enabled: boolean,
): Promise<unknown> {
  return gatewayRest(base, "PUT", `/api/skills/toggle?${profileQuery(profile)}`, { name, enabled });
}

export function setToolsetEnabled(
  base: string,
  profile: string,
  name: string,
  enabled: boolean,
): Promise<unknown> {
  return gatewayRest(
    base,
    "PUT",
    `/api/tools/toolsets/${encodeURIComponent(name)}?${profileQuery(profile)}`,
    { enabled },
  );
}

export function setMcpEnabled(
  base: string,
  profile: string,
  name: string,
  enabled: boolean,
): Promise<unknown> {
  return gatewayRest(
    base,
    "PUT",
    `/api/mcp/servers/${encodeURIComponent(name)}/enabled?${profileQuery(profile)}`,
    { enabled },
  );
}

export async function testMcpServer(
  base: string,
  profile: string,
  name: string,
): Promise<McpTestResult> {
  const body = await gatewayRest(
    base,
    "POST",
    `/api/mcp/servers/${encodeURIComponent(name)}/test?${profileQuery(profile)}`,
  );
  return parseMcpTest(body);
}

export function saveSoul(base: string, profile: string, content: string): Promise<unknown> {
  return gatewayRest(base, "PUT", `/api/profiles/${encodeURIComponent(profile)}/soul`, { content });
}

export async function saveProfileModel(
  base: string,
  profile: string,
  assignment: ProfileModelAssignment,
): Promise<unknown> {
  const provider = assignment.provider.trim();
  const model = assignment.model.trim();
  if (!provider || !model) throw new Error("provider and model are required");
  const body = { provider, model };
  const path = `/api/profiles/${encodeURIComponent(profile)}/model`;
  try {
    return await gatewayRest(base, "PUT", path, body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!message.includes("HTTP 404")) throw error;
    return gatewayRest(base, "POST", `/api/model/set?${profileQuery(profile)}`, {
      scope: "profile",
      provider,
      model,
    });
  }
}

export function deleteProfile(base: string, profile: string): Promise<unknown> {
  if (profile === "default") throw new Error("default");
  return gatewayRest(base, "DELETE", `/api/profiles/${encodeURIComponent(profile)}`);
}
