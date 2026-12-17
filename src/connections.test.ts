import { describe, expect, it } from "vitest";
import {
  clearReturnTo,
  returnTarget,
  setReturnTo,
  switchTargets,
  type SavedConnection,
} from "./connections";

const conn = (id: string): SavedConnection => ({
  id,
  name: id,
  auth: "password",
  server_url: `https://${id}.example`,
  username: "ada",
  color: "#000",
  last_used: 0,
  route: "",
  signed_out: false,
});

describe("saved connections", () => {
  it("lists connections before the host's gateways, and only when there is a choice", () => {
    const gateways = [{ id: "" }, { id: "homelab" }];
    expect(switchTargets([conn("a")], gateways).map((t) => t.kind)).toEqual(["gateway", "gateway"]);
    expect(switchTargets([conn("a"), conn("b")], [{ id: "" }]).map((t) => t.item.id)).toEqual([
      "a",
      "b",
    ]);
    expect(switchTargets([conn("a"), conn("b")], gateways)).toHaveLength(4);
    expect(switchTargets([conn("a")], [{ id: "" }])).toEqual([]);
  });

  it("keeps where a switch came from until cleared", () => {
    setReturnTo("a", { blankForm: true });
    expect(returnTarget()).toEqual({ id: "a", blankForm: true });
    clearReturnTo();
    expect(returnTarget()).toEqual({ id: "", blankForm: false });
  });
});
