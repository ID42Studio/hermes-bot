import { describe, expect, it } from "vitest";
import { profilePatchUrl } from "../protocol/auth";
import { ptBR } from "../i18n/pt-BR";
import {
  RenameError,
  canDeleteProfile,
  deleteConfirmed,
  filterNamed,
  groupModels,
  modalErrorText,
  persistPersona,
  saveMode,
  profileDirty,
  profileNameLiveProblem,
  soulDirty,
} from "./edit-dialog";

const t = (key: keyof typeof ptBR) => ptBR[key];

describe("edit bot dialog rules", () => {
  it("rejects uppercase ids and keeps the default display name free", () => {
    expect(profileNameLiveProblem(false, "TESSS")).toBe("invalid");
    expect(profileNameLiveProblem(false, "teste_123")).toBeNull();
    expect(profileNameLiveProblem(false, "teste-1")).toBeNull();
    expect(profileNameLiveProblem(false, "")).toBe("empty");
    expect(profileNameLiveProblem(false, "default")).toBe("reserved");
    expect(profileNameLiveProblem(true, "TESSS")).toBeNull();
    expect(profileNameLiveProblem(true, "")).toBe("empty");
  });

  it("saves color and description without a rename, and blocks save when the id is invalid", () => {
    expect(
      profileDirty({
        name: "teste123",
        savedName: "teste123",
        description: "nova",
        savedDescription: "antiga",
        color: "#111111",
        savedColor: "#111111",
      }),
    ).toBe(true);
    expect(
      profileDirty({
        name: "teste123",
        savedName: "teste123",
        description: "antiga",
        savedDescription: "antiga",
        color: "#222222",
        savedColor: "#111111",
      }),
    ).toBe(true);
    expect(
      profileDirty({
        name: "teste123",
        savedName: "teste123",
        description: "antiga",
        savedDescription: "antiga",
        color: "#111111",
        savedColor: "#111111",
      }),
    ).toBe(false);
    expect(profileNameLiveProblem(false, "TESSS")).toBe("invalid");
    expect(soulDirty("mock-fast", "mock-model", "mesmo", "mesmo")).toBe(true);
    expect(soulDirty("mock-model", "mock-model", "mesmo", "mesmo")).toBe(false);
  });

  it("builds a profile PATCH url with one slash and an encoded name", () => {
    expect(profilePatchUrl("https://hermes.example", "teste123")).toBe(
      "https://hermes.example/api/profiles/teste123",
    );
    expect(profilePatchUrl("https://hermes.example/", "teste123")).toBe(
      "https://hermes.example/api/profiles/teste123",
    );
    expect(profilePatchUrl("https://hermes.example/app/", "teste123")).toBe(
      "https://hermes.example/app/api/profiles/teste123",
    );
    expect(profilePatchUrl("https://hermes.example", "a b")).toBe(
      "https://hermes.example/api/profiles/a%20b",
    );
    const path = new URL(profilePatchUrl("https://hermes.example/", "teste123")).pathname;
    expect(path).toBe("/api/profiles/teste123");
    expect(path.includes("//")).toBe(false);
  });

  it("keeps rename failures inside a friendly modal message", () => {
    const http = new RenameError("http|HTTP 405: Method Not Allowed");
    expect(modalErrorText(http, t)).toBe("Não foi possível renomear o bot (HTTP 405).");
    expect(modalErrorText(http, t)).not.toContain("http|");
    expect(modalErrorText(http, t)).not.toMatch(/^name:/);
    const scope = new RenameError("http|HTTP 403: profile_scope_mismatch native-profile-registry");
    expect(modalErrorText(scope, t)).toContain("native-profile-registry");
    expect(modalErrorText(scope, t)).toContain("profile_scope_mismatch");
    expect(modalErrorText(new Error("profiles.rename: http|HTTP 405"), t)).not.toContain("http|");
    const missing = new Error(
      'http|HTTP 422: [{"input":{"model":"kimi-k3.1-pro"},"loc":["body","provider"],"msg":"Field required","type":"missing"}]',
    );
    expect(modalErrorText(missing, t)).toBe("provider: Field required");
    expect(modalErrorText(missing, t)).not.toContain("{");
    expect(modalErrorText(missing, t)).not.toContain("kimi-k3.1-pro");
  });

  it("sends provider with a changed model and skips the model route for persona only", async () => {
    const catalog = [
      { id: "mock-model", label: "Mock", provider: "mock" },
      { id: "kimi-k3.1-pro", label: "Kimi", provider: "moonshot" },
    ];
    const modelCalls: { provider: string; model: string }[] = [];
    const changed = await persistPersona({
      model: "kimi-k3.1-pro",
      savedModel: "mock-model",
      provider: "moonshot",
      savedProvider: "mock",
      soul: "Be brief.",
      savedSoul: "Be brief.",
      catalog,
      saveModel: async (assignment) => {
        modelCalls.push(assignment);
      },
      saveSoul: async () => {
        throw new Error("soul should stay");
      },
    });
    expect(changed).toEqual({ status: "saved", provider: "moonshot", model: "kimi-k3.1-pro" });
    expect(modelCalls).toEqual([{ provider: "moonshot", model: "kimi-k3.1-pro" }]);

    const personaCalls: string[] = [];
    await persistPersona({
      model: "mock-model",
      savedModel: "mock-model",
      provider: "mock",
      savedProvider: "mock",
      soul: "Be brief.",
      savedSoul: "Be Hermes.",
      catalog,
      saveModel: async () => {
        personaCalls.push("model");
      },
      saveSoul: async () => {
        personaCalls.push("soul");
      },
    });
    expect(personaCalls).toEqual(["soul"]);

    const freeForm: { provider: string; model: string }[] = [];
    await persistPersona({
      model: "custom-model",
      savedModel: "mock-model",
      provider: "openrouter",
      savedProvider: "openrouter",
      soul: "same",
      savedSoul: "same",
      catalog,
      saveModel: async (assignment) => {
        freeForm.push(assignment);
      },
      saveSoul: async () => undefined,
    });
    expect(freeForm).toEqual([{ provider: "openrouter", model: "custom-model" }]);

    const blocked = await persistPersona({
      model: "custom-model",
      savedModel: "mock-model",
      provider: "",
      savedProvider: "",
      soul: "next",
      savedSoul: "prev",
      catalog: [],
      saveModel: async () => {
        throw new Error("model route");
      },
      saveSoul: async () => {
        throw new Error("soul route");
      },
    });
    expect(blocked).toEqual({ status: "missing" });
  });

  it("hides delete for default and requires the typed profile id", () => {
    expect(canDeleteProfile("default")).toBe(false);
    expect(canDeleteProfile("teste123")).toBe(true);
    expect(deleteConfirmed("teste123", "teste123")).toBe(true);
    expect(deleteConfirmed("TESSS", "teste123")).toBe(false);
    expect(deleteConfirmed("default", "default")).toBe(false);
  });

  it("groups models by provider and filters long tool lists", () => {
    expect(
      groupModels([
        { id: "mock-model", label: "Mock", provider: "mock" },
        { id: "other", label: "Outro", provider: "outro" },
        { id: "mock-fast", label: "Mock rápido", provider: "mock" },
      ]),
    ).toEqual([
      {
        provider: "mock",
        models: [
          { id: "mock-model", label: "Mock", provider: "mock" },
          { id: "mock-fast", label: "Mock rápido", provider: "mock" },
        ],
      },
      { provider: "outro", models: [{ id: "other", label: "Outro", provider: "outro" }] },
    ]);
    const rows = [
      { name: "pesquisa", description: "Busca na web" },
      { name: "arquivos", description: "Lê arquivos" },
    ];
    expect(filterNamed(rows, "web")).toEqual([rows[0]]);
    expect(filterNamed(rows, "")).toEqual(rows);
  });
});

describe("saveMode", () => {
  const clean = { profile: false, soul: false };
  it("keeps Save on the form tabs", () => {
    expect(saveMode("profile", clean)).toEqual({ kind: "form", pending: [], showSave: true });
    expect(saveMode("soul", { profile: false, soul: true }).showSave).toBe(true);
  });

  it("drops Save on the tabs that save at once, unless a form tab waits", () => {
    expect(saveMode("tools", clean)).toEqual({ kind: "instant", pending: [], showSave: false });
    expect(saveMode("access", clean).showSave).toBe(false);
    expect(saveMode("access", { profile: true, soul: true })).toEqual({
      kind: "instant",
      pending: ["profile", "soul"],
      showSave: true,
    });
  });
});
