import { describe, expect, it } from "vitest";
import {
  applyLive,
  applyRequest,
  activityFromRoom,
  clearRequest,
  elapsedSuffix,
  expireLive,
  expireStopped,
  idleActivity,
  livePhrase,
  phaseForRequest,
  phaseForTool,
  shortTarget,
  thinkingActivity,
  turnElapsedMs,
  visibleStatus,
} from "./status";

describe("ephemeral status", () => {
  it("keeps the line through a finished tool and partial text, and clears it when the turn ends", () => {
    let state = thinkingActivity(1_000);
    expect(state.slots[0]?.phase).toBe("thinking");
    state = applyLive(
      state,
      { type: "tool.generating", payload: { name: "write_file" } },
      "",
      1_100,
    );
    state = applyLive(
      state,
      { type: "tool.start", payload: { tool_id: "call-1", name: "write_file" } },
      "",
      1_200,
    );
    expect(state.slots).toEqual([{ actor: "", phase: "writing", at: 1_200 }]);
    const steps = state.meters[""]?.steps;
    state = applyLive(state, { type: "tool.complete", payload: { name: "other" } }, "", 1_300);
    expect(state.slots).toEqual([{ actor: "", phase: "writing", at: 1_300 }]);
    expect(state.settled).toEqual([]);
    expect(state.meters[""]?.steps).toBe(steps);
    state = applyLive(state, { type: "reasoning.available", payload: {} }, "", 1_350);
    expect(state.slots[0]?.phase).toBe("writing");
    state = applyLive(
      state,
      { type: "tool.start", payload: { tool_id: "call-2", name: "terminal" } },
      "",
      1_400,
    );
    expect(state.slots[0]?.phase).toBe("running");
    state = applyLive(state, { type: "message.delta", payload: { text: "Pronto" } }, "", 1_500);
    expect(state.slots[0]?.phase).toBe("running");
    state = applyLive(state, { type: "reasoning.delta", payload: { text: "tarde" } }, "", 1_600);
    expect(state.slots[0]?.phase).toBe("thinking");
    state = applyLive(
      state,
      { type: "message.complete", payload: { text: "Pronto", status: "complete" } },
      "",
      1_700,
    );
    expect(state.slots).toEqual([]);
    expect(state.settled).toContain("");
    state = applyLive(state, { type: "thinking.delta", payload: { text: "ainda" } }, "", 1_800);
    state = applyLive(
      state,
      { type: "tool.start", payload: { tool_id: "late", name: "write_file" } },
      "",
      1_900,
    );
    expect(state.slots).toEqual([]);
    expect(state.settled).toContain("");
  });

  it("keeps an error line, offers retry when the event says so, and hides a stale replay line after 20s", () => {
    let state = applyLive(idleActivity(), { type: "message.start" }, "", 0);
    state = applyLive(
      state,
      { type: "error", payload: { message: "falhou", retry: true } },
      "",
      10,
    );
    expect(state.settled).toContain("");
    expect(state.slots).toEqual([{ actor: "", phase: "error", at: 10, retry: true }]);
    state = applyLive(state, { type: "tool.start", payload: { name: "write_file" } }, "", 20);
    expect(state.slots[0]?.phase).toBe("error");

    state = applyLive(
      { slots: [], settled: [], work: { subagentIds: [], processes: 0 }, meters: {} },
      { type: "tool.start", payload: { name: "web_search" } },
      "",
      0,
    );
    expect(expireLive(state, 19_999).slots).toHaveLength(1);
    const expired = expireLive(state, 20_000);
    expect(expired.slots).toEqual([]);
    expect(expired.settled).toContain("");
    expect(phaseForTool("unknown_tool")).toBe("working");
    expect(phaseForTool("read_file")).toBe("reading");
  });

  it("drops delegated work when the turn errors so the row does not keep a timer", () => {
    let state = applyLive(
      idleActivity(),
      { type: "subagent.start", payload: { subagent_id: "sub-1", goal: "notes" } },
      "",
      0,
    );
    expect(state.work.subagentIds.length).toBeGreaterThan(0);
    state = applyLive(state, { type: "error", payload: { message: "falhou" } }, "", 10);
    expect(state.slots[0]?.phase).toBe("error");
    expect(state.work).toEqual({ subagentIds: [], processes: 0 });
  });

  it("shows one line per active bot, at most two, and drops a bot when it finishes", () => {
    const now = 2_000_000_000_000;
    const slots = activityFromRoom(
      [
        {
          kind: "tool.start",
          actor: { display_name: "pesquisa" },
          payload: { name: "terminal" },
          created_at: now,
        },
        {
          kind: "reasoning.delta",
          actor: { profile: "Hermes" },
          payload: { text: "…" },
          created_at: now + 10,
        },
        {
          kind: "tool.start",
          actor: { display_name: "aux" },
          payload: { name: "write_file" },
          created_at: now + 20,
        },
        {
          kind: "message.member",
          actor: { display_name: "pesquisa" },
          payload: { text: "feito" },
          created_at: now + 30,
        },
      ],
      now + 40,
    );
    const visible = visibleStatus(slots, 2);
    expect(visible.lines.map((slot) => slot.actor)).toEqual(["aux", "Hermes"]);
    expect(visible.extra).toBe(0);
    expect(slots.find((slot) => slot.actor === "pesquisa")).toBeUndefined();
    expect(slots.find((slot) => slot.actor === "aux")?.phase).toBe("writing");

    const crowded = activityFromRoom(
      ["a", "b", "c"].map((name, index) => ({
        kind: "tool.progress",
        actor: { display_name: name },
        payload: { name: "search" },
        created_at: now + index,
      })),
      now + 50,
    );
    expect(visibleStatus(crowded, 2).extra).toBe(1);
  });

  it("keeps a delegation and a background process after the reply, and never as a slot", () => {
    let state = thinkingActivity(1_000);
    state = applyLive(
      state,
      { type: "subagent.spawn_requested", payload: { goal: "quote", task_count: 2 } },
      "",
      1_100,
    );
    state = applyLive(
      state,
      { type: "subagent.start", payload: { subagent_id: "sub-1", goal: "quote" } },
      "",
      1_200,
    );
    state = applyLive(
      state,
      { type: "status.update", payload: { kind: "process", text: "python relatorio.py" } },
      "",
      1_300,
    );
    state = applyLive(
      state,
      { type: "message.complete", payload: { text: "ok", status: "complete" } },
      "",
      1_400,
    );
    expect(state.slots).toEqual([]);
    expect(state.work.subagentIds.length).toBeGreaterThanOrEqual(2);
    expect(state.work.processes).toBe(1);
    state = applyLive(
      state,
      { type: "subagent.complete", payload: { subagent_id: "sub-1" } },
      "",
      1_500,
    );
    state = applyLive(
      state,
      { type: "background.complete", payload: { task_id: "bg-1", text: "feito" } },
      "",
      1_600,
    );
    expect(state.work.processes).toBe(0);
    expect(state.work.subagentIds).not.toContain("sub-1");
  });

  it("names a short file, drops commands and full paths, and switches to the long phrase", () => {
    expect(shortTarget("manifest.py")).toBe("manifest.py");
    expect(shortTarget("/home/hermes/src/manifest.py")).toBe("manifest.py");
    expect(shortTarget("https://example.com/docs")).toBe("example.com");
    expect(shortTarget("python jogo.py")).toBeUndefined();
    expect(shortTarget("rm -rf /tmp")).toBeUndefined();
    expect(shortTarget("a".repeat(33))).toBeUndefined();

    let state = thinkingActivity(1_000);
    state = applyLive(
      state,
      {
        type: "tool.start",
        payload: { tool_id: "r1", name: "read_file", args: { path: "src/manifest.py" } },
      },
      "",
      1_100,
    );
    expect(state.slots[0]).toMatchObject({ phase: "reading", target: "manifest.py" });
    expect(state.meters[""]?.steps).toBe(1);
    expect(
      livePhrase({ phase: "reading", target: "manifest.py", steps: 1, elapsedMs: 1_000 }).key,
    ).toBe("live.readingTarget");

    state = applyLive(
      state,
      {
        type: "tool.start",
        payload: { tool_id: "sh1", name: "terminal", args: { command: "python jogo.py" } },
      },
      "",
      1_200,
    );
    expect(state.slots[0]).toEqual({ actor: "", phase: "running", at: 1_200 });
    expect(state.meters[""]?.steps).toBe(2);
    expect(livePhrase({ phase: "running", steps: 2, elapsedMs: 1_000 }).key).toBe("live.long");
    expect(livePhrase({ phase: "thinking", steps: 1, elapsedMs: 8_000 }).key).toBe("live.long");
    expect(livePhrase({ phase: "thinking", steps: 1, elapsedMs: 7_999 }).key).toBe("live.thinking");
    expect(livePhrase({ phase: "writing", actor: "Hermes", steps: 3, elapsedMs: 0 }).key).toBe(
      "live.actor.long",
    );
    expect(phaseForTool("browser_navigate")).toBe("browsing");
    expect(phaseForTool("web_search")).toBe("searching");
  });

  it("shows elapsed after 20s, waits on the user, and drops a stop after 3s", () => {
    const started = thinkingActivity(0);
    expect(elapsedSuffix(turnElapsedMs(started.meters[""], 19_999))).toBe("");
    expect(elapsedSuffix(turnElapsedMs(started.meters[""], 20_000))).toBe(" · 20 s");
    expect(elapsedSuffix(turnElapsedMs(started.meters[""], 25_000))).toBe(" · 25 s");
    expect(expireStopped(started, 25_000).slots).toHaveLength(1);

    let waiting = applyRequest(thinkingActivity(1_000), "approval", 1_100);
    expect(waiting.slots[0]?.phase).toBe("waiting");
    expect(phaseForRequest("sudo")).toBe("waiting");
    expect(phaseForRequest("vault.save_login")).toBe("answer");
    expect(phaseForRequest("vault.unlock_prompt")).toBe("answer");
    expect(phaseForRequest("vault.code")).toBe("answer");
    expect(livePhrase({ phase: "waiting", steps: 0, elapsedMs: 30_000 }).key).toBe(
      "live.waitingApproval",
    );
    waiting = applyRequest(waiting, "clarify", 1_200);
    expect(waiting.slots[0]?.phase).toBe("answer");
    expect(livePhrase({ phase: "answer", steps: 0, elapsedMs: 0 }).key).toBe("live.waitingAnswer");
    expect(clearRequest(waiting).slots).toEqual([]);

    const stopped = applyLive(
      thinkingActivity(1_000),
      { type: "message.complete", payload: { status: "interrupted" } },
      "",
      2_000,
    );
    expect(stopped.slots[0]?.phase).toBe("stopped");
    expect(livePhrase({ phase: "stopped", steps: 0, elapsedMs: 0 }).key).toBe("live.stopped");
    expect(expireStopped(stopped, 4_999).slots).toHaveLength(1);
    expect(expireStopped(stopped, 5_000).slots).toEqual([]);

    const streaming = applyLive(
      thinkingActivity(1_000),
      { type: "message.delta", payload: { text: "ok" } },
      "",
      1_500,
    );
    expect(streaming.slots[0]?.phase).toBe("thinking");
  });
});
