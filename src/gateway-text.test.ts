import { describe, expect, it } from "vitest";
import { translate, type MessageKey } from "./i18n";
import {
  connectorAbout,
  connectorCategory,
  connectorProblem,
  gatewayFailure,
} from "./gateway-text";

const pt = (key: MessageKey) => translate("pt-BR", key);
const en = (key: MessageKey) => translate("en", key);

describe("gateway text", () => {
  it("names a connector's problem from its status code", () => {
    expect(connectorProblem(pt, "expired", "Gmail", "The Google sign-in expired.")).toBe(
      "O login em Gmail expirou. Entre de novo.",
    );
    expect(connectorProblem(en, "revoked", "Notion", "")).toBe(
      "Access to Notion was revoked. Sign in again.",
    );
    // An unknown status keeps the gateway's own words.
    expect(connectorProblem(pt, "", "Gmail", "Quota exceeded")).toBe("Quota exceeded");
  });

  it("describes known catalog apps and categories, and passes the rest", () => {
    expect(connectorAbout(pt, "gmail", "Read, search and send email.")).toBe(
      "Ler, buscar e enviar e-mails.",
    );
    expect(connectorAbout(pt, "google-calendar", "x")).toBe("Ver e marcar eventos.");
    expect(connectorAbout(pt, "acme_crm", "Customers and deals.")).toBe("Customers and deals.");
    expect(connectorCategory(pt, "Dev")).toBe("Desenvolvimento");
    expect(connectorCategory(pt, "Finance")).toBe("Finance");
  });

  it("puts common MCP failures in the app's language", () => {
    expect(gatewayFailure(pt, "Sign in first (401 Unauthorized)")).toBe(
      "O servidor pediu login (401).",
    );
    expect(gatewayFailure(pt, "connect ECONNREFUSED 127.0.0.1:9000")).toBe(
      "O servidor recusou a conexão. Ele está rodando?",
    );
    expect(gatewayFailure(pt, "Request timed out after 30s")).toBe(
      "O servidor não respondeu a tempo.",
    );
    expect(gatewayFailure(pt, "spawn docs-mcp ENOENT")).toBe(
      "O comando não foi encontrado no gateway.",
    );
    expect(gatewayFailure(pt, "bash: docs-mcp: command not found")).toBe(
      "O comando não foi encontrado no gateway.",
    );
    expect(gatewayFailure(pt, "HTTP 502 Bad Gateway")).toBe("O servidor falhou (502).");
    expect(gatewayFailure(pt, "Tool schema is invalid")).toBe("Tool schema is invalid");
    expect(gatewayFailure(pt, "")).toBe("");
  });
});
