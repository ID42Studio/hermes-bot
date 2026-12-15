import { describe, expect, it } from "vitest";
import { saveHermesColor } from "./avatar-sync";

function fakeHermes(conflicts = 0) {
  const row = {
    name: "hermes",
    ui_meta: { "hermes-bots": { title: "Hermes", image: "data:x", color: "#000000" } },
    ui_meta_revisions: { "hermes-bots": 4 },
  };
  const calls: Record<string, unknown>[] = [];
  let left = conflicts;
  return {
    calls,
    row,
    async request<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
      if (method === "profiles.list") return { profiles: [row] } as T;
      calls.push(params);
      if (left > 0) {
        left -= 1;
        row.ui_meta_revisions["hermes-bots"] += 1;
        return { applied: { ui_meta: false, ui_meta_conflicts: { "hermes-bots": {} } } } as T;
      }
      return { applied: { ui_meta: true } } as T;
    },
  };
}

describe("saveHermesColor", () => {
  it("writes the color into the hermes-bots block with the current revision", async () => {
    const hermes = fakeHermes();
    expect(await saveHermesColor(hermes, "hermes", "#d64545")).toBe("saved");
    expect(hermes.calls[0]).toEqual({
      name: "hermes",
      ui_meta: { "hermes-bots": { title: "Hermes", color: "#d64545" } },
      ui_meta_expected_revisions: { "hermes-bots": 4 },
    });
  });

  it("re-reads after a conflict and gives up after three tries", async () => {
    const once = fakeHermes(1);
    expect(await saveHermesColor(once, "hermes", "#d64545")).toBe("saved");
    expect(once.calls[1]?.ui_meta_expected_revisions).toEqual({ "hermes-bots": 5 });
    expect(await saveHermesColor(fakeHermes(5), "hermes", "#d64545")).toBe("failed");
  });
});
