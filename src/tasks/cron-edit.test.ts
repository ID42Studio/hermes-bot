import { describe, expect, it } from "vitest";
import { draftProblem, parseJobDraft, parseRuns, parseTargets } from "./cron-edit";

describe("cron editor", () => {
  it("requires a name, a schedule and a prompt", () => {
    expect(draftProblem({ name: "", schedule: "0 9 * * 1-5", prompt: "oi", deliver: "" })).toBe(
      "name",
    );
    expect(draftProblem({ name: "Briefing", schedule: "", prompt: "oi", deliver: "" })).toBe(
      "schedule",
    );
    expect(
      draftProblem({ name: "Briefing", schedule: "0 9 * * 1-5", prompt: "  ", deliver: "" }),
    ).toBe("prompt");
    expect(
      draftProblem({
        name: "Briefing",
        schedule: "0 9 * * 1-5",
        prompt: "Resuma",
        deliver: "origin",
      }),
    ).toBeNull();
  });

  it("reads delivery targets, runs and the saved job", () => {
    expect(parseTargets({ targets: [{ id: "origin", name: "Origin" }] })).toEqual([
      { id: "origin", name: "Origin" },
    ]);
    expect(
      parseRuns({
        runs: [{ id: "run-1", status: "ok", started_at: "2026-12-08T09:00:00Z", output: "ok" }],
      }),
    ).toEqual([{ id: "run-1", status: "ok", startedAt: "2026-12-08T09:00:00Z", output: "ok" }]);
    expect(
      parseJobDraft(
        {
          job: {
            name: "Briefing da manhã",
            schedule: "0 9 * * 1-5",
            prompt: "Resuma",
            deliver: "origin",
          },
        },
        { id: "job-briefing", name: "", schedule: "", prompt: "", deliver: "" },
      ),
    ).toEqual({
      id: "job-briefing",
      name: "Briefing da manhã",
      schedule: "0 9 * * 1-5",
      prompt: "Resuma",
      deliver: "origin",
    });
  });
});
