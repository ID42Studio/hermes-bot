import { describe, expect, it } from "vitest";
import {
  addWaiting,
  attentionTitle,
  failureKey,
  newFailures,
  removeWaiting,
  waitingByBot,
} from "./attention";
import type { CronJob } from "../tasks/model";

const request = (id: string, method: string, session = "s1") => ({
  id,
  method,
  params: { session_id: session },
});

const job = (id: string, lastStatus: string, lastRunAt: string | null = "t1"): CronJob => ({
  id,
  name: id,
  schedule: "0 9 * * *",
  nextRunAt: null,
  lastRunAt,
  lastStatus,
  enabled: true,
});

describe("attention", () => {
  it("tracks approvals, questions and secrets until answered or cancelled", () => {
    let list = addWaiting([], request("1", "approval"), 10);
    list = addWaiting(list, request("2", "clarify", "s2"), 11);
    list = addWaiting(list, request("3", "widget.mystery"), 12);
    list = addWaiting(list, request("4", "vault.save_login"), 13);
    list = addWaiting(list, request("5", "vault.unlock_prompt"), 14);
    list = addWaiting(list, request("6", "vault.code"), 15);
    expect(list.map((item) => item.kind)).toEqual([
      "approval",
      "clarify",
      "secret",
      "secret",
      "secret",
    ]);
    list = addWaiting(list, request("1", "approval"), 20);
    expect(list.find((item) => item.id === "1")?.at).toBe(10);
    expect(removeWaiting(list, 2).map((item) => item.id)).toEqual(["4", "5", "6", "1"]);
  });

  it("counts waiting requests per bot through its continuous chat session", () => {
    const list = addWaiting(
      addWaiting([], request("1", "approval", "s1"), 0),
      request("2", "secret", "x"),
      0,
    );
    const previews = {
      hermes: { text: "", sessionId: "s1", unread: false },
      pesquisa: { text: "", sessionId: "s2", unread: false },
    };
    expect(waitingByBot(list, previews)).toEqual({ hermes: 1 });
  });

  it("reports each failed schedule run once", () => {
    const jobs = [job("a", "error"), job("b", "ok"), job("c", "timeout")];
    const seen = new Set([failureKey(jobs[0])]);
    expect(newFailures(jobs, seen).map((item) => item.id)).toEqual(["c"]);
    expect(newFailures([job("a", "error", "t2")], seen).map((item) => item.id)).toEqual(["a"]);
  });

  it("prefixes the window title with the count", () => {
    expect(attentionTitle("Hermes Bot", 0)).toBe("Hermes Bot");
    expect(attentionTitle("Hermes Bot", 3)).toBe("(3) Hermes Bot");
  });
});
