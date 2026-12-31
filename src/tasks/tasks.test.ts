import { describe, expect, it, vi } from "vitest";
import type { HermesClient } from "../protocol/client";
import { RpcError } from "../protocol/frames";
import { readTask } from "./load";
import { agentsWebappUrl, cronWebappUrl, sessionWebappUrl, skillsWebappUrl } from "./links";
import {
  applyTaskEvent,
  assembleWorking,
  emptyBoard,
  groupDelegations,
  isUnavailableFeature,
  shouldReportTaskFailure,
  mergeProcesses,
  mergeSubagents,
  parseJobs,
  parseProcesses,
  parseRoster,
  parseSubagents,
  parseTodos,
  selectCronJobs,
  startedAtMs,
  taskTitle,
  visibleForProfile,
} from "./model";
import { formatElapsed, humanizeSchedule, nextRunPhrase } from "./schedule";

describe("webapp deep links", () => {
  it("uses the hash routes the desktop HashRouter actually reads", () => {
    expect(sessionWebappUrl("https://hermes.example/", "s bot", "pesquisa")).toBe(
      "https://hermes.example/?win=secondary&profile=pesquisa#/s%20bot",
    );
    expect(
      sessionWebappUrl("https://hermes.example/", "20261208_153834_82b9b6", "teste123", {
        watch: true,
      }),
    ).toBe(
      "https://hermes.example/?win=secondary&profile=teste123&watch=1#/20261208_153834_82b9b6",
    );
    expect(agentsWebappUrl("https://hermes.example")).toBe("https://hermes.example/#/agents");
    expect(cronWebappUrl("https://hermes.example/")).toBe("https://hermes.example/#/cron");
    expect(skillsWebappUrl("https://hermes.example/", "pesquisa")).toBe(
      "https://hermes.example/#/settings?agentProfile=pesquisa&panel=capabilities&tab=skills",
    );
  });
});

describe("schedule phrases", () => {
  it("humanizes the cron shapes Hermes stores", () => {
    expect(humanizeSchedule("0 9 * * 1-5")).toBe("Weekdays at 09:00");
    expect(humanizeSchedule("0 9 * * 1")).toBe("Every Monday at 09:00");
    expect(humanizeSchedule("30 8 * * *")).toBe("Every day at 08:30");
    expect(humanizeSchedule("*/15 * * * *")).toBe("Every 15 minutes");
    expect(humanizeSchedule("0 * * * *")).toBe("Every hour");
    expect(humanizeSchedule("every 1h")).toBe("Every hour");
    expect(humanizeSchedule("0 9 1 * *")).toBe("Day 1 of each month at 09:00");
    expect(humanizeSchedule("when the shop opens")).toBe("when the shop opens");
    expect(humanizeSchedule("0 9 * * 1-5", "pt-BR")).toBe("De segunda a sexta às 09:00");
    expect(humanizeSchedule("0 9 * * 1", "en")).toBe("Every Monday at 09:00");
    expect(humanizeSchedule("0 9 * * 1-5", "zh-CN")).toBe("工作日 09:00");
    expect(humanizeSchedule("0 9 1 * *", "zh-CN")).toBe("每月 1 日 09:00");
    expect(humanizeSchedule("0 9 * * 0", "pt-BR")).toBe("Todo domingo às 09:00");
    expect(humanizeSchedule("0 9 * * 1", "es")).toBe("Todos los lunes a las 09:00");
    expect(humanizeSchedule("every 2h", "fr")).toBe("Toutes les 2 heures");
    expect(humanizeSchedule("0 9 1 * *", "de")).toBe("Am 1. jedes Monats um 09:00");
    expect(humanizeSchedule("0 9 * * 3", "ru")).toBe("Каждую среду в 09:00");
    expect(humanizeSchedule("0 9 * * 1-5", "ja")).toBe("平日 09:00");
    expect(humanizeSchedule("0 9 * * 5", "zh-TW")).toBe("每週五 09:00");
    expect(humanizeSchedule("0 9 * * 9", "es")).toBe("0 9 * * 9");
  });
});

describe("task board", () => {
  it("parses todos, jobs and roster counts", () => {
    expect(
      parseTodos({
        todos: [
          { id: "1", content: "Revisar", status: "completed" },
          { id: "2", content: "Enviar", status: "pending", parent: "1" },
          { id: "", content: "sem id", status: "pending" },
        ],
        revision: 2,
      }),
    ).toEqual([
      { id: "1", content: "Revisar", status: "completed" },
      { id: "2", content: "Enviar", status: "pending", parent: "1" },
    ]);
    expect(
      parseJobs({
        jobs: [
          {
            job_id: "job-1",
            name: "Briefing",
            schedule: "0 9 * * 1-5",
            enabled: true,
            state: "scheduled",
            last_status: "ok",
          },
        ],
      })[0],
    ).toMatchObject({ id: "job-1", name: "Briefing", enabled: true });
    expect(
      parseRoster({ sessions: [{ session_id: "s-bot-default", subagents: 1, background: 2 }] }),
    ).toEqual({
      "s-bot-default": { subagents: 1, background: 2 },
    });
  });

  it("hides a section when the gateway does not offer the method", () => {
    expect(isUnavailableFeature(new RpcError({ code: -32601, message: "method not found" }))).toBe(
      true,
    );
    expect(isUnavailableFeature(new RpcError({ code: 403, message: "forbidden" }))).toBe(true);
    expect(isUnavailableFeature(new RpcError({ code: -32602, message: "invalid params" }))).toBe(
      false,
    );
    expect(isUnavailableFeature(new RpcError({ code: 4001, message: "not_found" }))).toBe(true);
    expect(isUnavailableFeature(new RpcError({ code: 4001, message: "invalid_params" }))).toBe(
      false,
    );
    expect(shouldReportTaskFailure(new RpcError({ code: 4001, message: "not_found" }))).toBe(false);
    expect(shouldReportTaskFailure(new RpcError({ code: 403, message: "forbidden" }))).toBe(true);
    expect(shouldReportTaskFailure(new RpcError({ code: 4001, message: "invalid_params" }))).toBe(
      true,
    );
  });

  it("hides a missing subagent or process list without a console warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const missing = {
      request: async () => {
        throw new RpcError({ code: 4001, message: "not_found" });
      },
    } as unknown as HermesClient;
    const broken = {
      request: async () => {
        throw new RpcError({ code: 4001, message: "invalid_params" });
      },
    } as unknown as HermesClient;
    await expect(readTask(missing, "subagent.list", {})).resolves.toEqual({
      ok: false,
      hide: true,
    });
    await expect(readTask(missing, "process.list", {})).resolves.toEqual({ ok: false, hide: true });
    expect(warn).not.toHaveBeenCalled();
    await expect(readTask(broken, "subagent.list", {})).resolves.toEqual({
      ok: false,
      hide: false,
    });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("keeps a running subagent and replaces the plan without adding other sessions", () => {
    let board = emptyBoard();
    board = applyTaskEvent(
      board,
      {
        type: "subagent.start",
        session_id: "s-bot-default",
        payload: {
          subagent_id: "sub-1",
          goal: "Collect the quote",
          delegation_id: "del-1",
          status: "running",
        },
      },
      "s-bot-default",
    );
    board = applyTaskEvent(
      board,
      {
        type: "subagent.start",
        session_id: "other",
        payload: { subagent_id: "sub-2", goal: "outro" },
      },
      "s-bot-default",
    );
    board = applyTaskEvent(
      board,
      {
        type: "todo.updated",
        session_id: "s-bot-default",
        payload: {
          todos: [{ id: "1", content: "Montar a proposta", status: "in_progress" }],
          revision: 1,
        },
      },
      "s-bot-default",
    );
    expect(board.subagents.map((row) => row.id)).toEqual(["sub-1"]);
    expect(board.todosBySession["s-bot-default"]?.[0]?.content).toBe("Montar a proposta");
    board = applyTaskEvent(
      board,
      {
        type: "subagent.complete",
        session_id: "s-bot-default",
        payload: { subagent_id: "sub-1", status: "completed" },
      },
      "s-bot-default",
    );
    expect(board.subagents).toEqual([]);
  });

  it("reads an ISO started_at and keeps the clock moving", () => {
    const rows = parseProcesses({
      processes: [
        {
          session_id: "proc_sleep",
          command: "sleep 120 && echo pronto",
          status: "running",
          started_at: "2026-12-08T14:10:00",
          uptime_seconds: 90,
        },
      ],
    });
    expect(rows[0]?.command).toBe("sleep 120 && echo pronto");
    expect(rows[0]?.startedAt).toBe(Date.parse("2026-12-08T14:10:00"));
    const observed = startedAtMs(undefined, 0, 1_000_000);
    expect(Math.round((1_003_000 - observed) / 1000)).toBe(3);
  });

  it("turns a process status line into a row and drops it when the process finishes", () => {
    let board = emptyBoard();
    board = applyTaskEvent(
      board,
      {
        type: "status.update",
        session_id: "s-bot-default",
        payload: { kind: "process", text: "Background process started: sleep 120 && echo pronto" },
      },
      "s-bot-default",
    );
    expect(board.processes.map((row) => row.command)).toEqual(["sleep 120 && echo pronto"]);
    expect(board.processes[0]?.sessionId).toBe("s-bot-default");
    expect(board.processes[0]?.id.includes("deleg_")).toBe(false);
    board = applyTaskEvent(
      board,
      {
        type: "status.update",
        session_id: "s-bot-default",
        payload: { kind: "process", text: "[IMPORTANT: Background process finished]" },
      },
      "s-bot-default",
    );
    expect(board.processes).toEqual([]);
  });

  it("keeps a status-only process when process.list comes back empty", () => {
    const current = [
      {
        id: "status:sleep 120 && echo pronto",
        command: "sleep 120 && echo pronto",
        status: "running",
        startedAt: 1,
        uptimeSeconds: 0,
      },
    ];
    expect(mergeProcesses([], current)).toEqual(current);
    const listed = [
      {
        id: "proc_sleep",
        command: "sleep 120 && echo pronto",
        status: "running",
        startedAt: 5,
        uptimeSeconds: 10,
      },
    ];
    expect(mergeProcesses(listed, current).map((row) => row.id)).toEqual(["proc_sleep"]);
  });

  it("titles a goal without the raw delegation id", () => {
    const goal = "Collect the notebook notes. Read the full history before answering.";
    expect(taskTitle(goal)).toBe("Collect the notebook notes.");
    expect(taskTitle("deleg_ca19d1eb")).toBe("");
    const grouped = groupDelegations([
      {
        id: "sub-1",
        goal,
        status: "running",
        delegationId: "deleg_ca19d1eb",
        parentId: "",
        startedAt: 1,
      },
    ]);
    expect(grouped.groups).toHaveLength(1);
    expect(JSON.stringify(grouped)).not.toMatch(/Árvore/);
    expect(grouped.groups[0]?.children[0]?.goal).toBe(goal);
  });

  it("keeps a profile cron job and a background delegation that is not on the open chat", () => {
    const rpc = {
      jobs: [
        {
          job_id: "52b114177449",
          name: "Comparativo de notebooks",
          schedule: "0 13 * * *",
          next_run_at: "2026-12-08T13:00:00-03:00",
          enabled: true,
          state: "scheduled",
        },
      ],
      scoped: "teste123",
    };
    const rest = {
      jobs: [
        {
          id: "52b114177449",
          name: "Comparativo de notebooks",
          schedule: { kind: "cron", expr: "0 13 * * *", display: "0 13 * * *" },
          next_run_at: "2026-12-08T13:00:00-03:00",
          live_execution: { status: "running", session_id: "20261208_153900_cron" },
        },
      ],
    };
    const selected = selectCronJobs(rpc, rest, "teste123");
    expect(selected.trusted).toBe(true);
    expect(selected.jobs[0]).toMatchObject({
      id: "52b114177449",
      name: "Comparativo de notebooks",
      schedule: "0 13 * * *",
      running: true,
      sessionId: "20261208_153900_cron",
    });
    expect(
      nextRunPhrase(
        selected.jobs[0]?.nextRunAt,
        "pt-BR",
        new Date("2026-12-08T12:00:00-03:00"),
        "America/Sao_Paulo",
      ),
    ).toBe("hoje 13:00");
    const base = new Date("2026-12-08T12:00:00-03:00");
    const zone = "America/Sao_Paulo";
    expect(nextRunPhrase("2026-12-11T09:00:00-03:00", "pt-BR", base, zone)).toBe("sex. 09:00");
    expect(nextRunPhrase("2026-12-11T09:00:00-03:00", "en", base, zone)).toBe("Fri 09:00");
    expect(nextRunPhrase("2026-12-24T09:00:00-03:00", "pt-BR", base, zone)).toBe("24/12 09:00");
    expect(nextRunPhrase("2027-01-04T09:00:00-03:00", "pt-BR", base, zone)).toContain("2027");
    expect(nextRunPhrase("2026-12-11T09:00:00-03:00", "zh-CN", base, zone)).toBe("周五 09:00");
    expect(nextRunPhrase("2026-12-08T13:00:00-03:00", "zh-CN", base, zone)).toBe("今天 13:00");

    const unscoped = selectCronJobs(
      { jobs: [{ job_id: "other", name: "Launch", schedule: "0 9 * * *" }] },
      rest,
      "teste123",
    );
    expect(unscoped.jobs.map((job) => job.id)).toEqual(["52b114177449"]);

    const started = Date.parse("2026-12-08T15:38:34Z");
    let board = applyTaskEvent(
      emptyBoard(),
      {
        type: "subagent.start",
        session_id: "cron-session",
        payload: {
          goal: "Comparativo de notebooks",
          task_count: 1,
          task_index: 0,
          subagent_id: "sub-notes",
          child_session_id: "20261208_153834_82b9b6",
          delegation_id: "deleg_94fb3d3b",
          tool_count: 0,
        },
      },
      "s-bot",
      new Set(["s-bot", "cron-session"]),
      started,
    );
    expect(board.subagents[0]?.startedAt).toBe(started);
    expect(board.subagents[0]?.childSessionId).toBe("20261208_153834_82b9b6");
    board = applyTaskEvent(
      board,
      {
        type: "subagent.progress",
        session_id: "cron-session",
        payload: { subagent_id: "sub-notes", goal: "Comparativo de notebooks", tool_count: 2 },
      },
      "s-bot",
      new Set(["s-bot", "cron-session"]),
      started + 5000,
    );
    expect(board.subagents[0]?.startedAt).toBe(started);
    expect(formatElapsed((started + 5000 - (board.subagents[0]?.startedAt ?? 0)) / 1000)).toBe(
      "5s",
    );
    board = applyTaskEvent(
      board,
      {
        type: "async_delegation",
        session_id: "cron-session",
        payload: { delegation_id: "deleg_94fb3d3b", status: "completed" },
      },
      "s-bot",
      new Set(["cron-session"]),
      started + 6000,
    );
    expect(board.subagents).toEqual([]);

    const listed = parseSubagents({
      subagents: [{ subagent_id: "sub-notes", goal: "Pesquisa", status: "running" }],
    });
    expect(listed[0]?.startedAt).toBeNull();
    const kept = mergeSubagents(
      listed,
      [
        {
          id: "sub-notes",
          goal: "Pesquisa",
          status: "running",
          delegationId: "",
          parentId: "",
          startedAt: started,
          childSessionId: "20261208_153834_82b9b6",
          sessionId: "cron-session",
        },
      ],
      new Set(["cron-session"]),
    );
    expect(kept[0]?.startedAt).toBe(started);
    const working = assembleWorking(
      [],
      selected.jobs,
      { "cron-session": { subagents: 1, background: 0 } },
      new Set(),
    );
    expect(working.map((row) => row.id)).toEqual(["busy:cron-session", "cron:52b114177449"]);
  });

  it("shows only the open profile's sessions in the panel", () => {
    const rows = [
      { id: "open", sessionId: "s-bot" },
      { id: "same-profile", sessionId: "cron-session" },
      { id: "untagged", sessionId: "" },
      { id: "other-bot", sessionId: "s-other" },
    ];
    const visible = visibleForProfile(rows, "s-bot", new Set(["s-bot", "cron-session"]));
    expect(visible.map((row) => row.id)).toEqual(["open", "same-profile", "untagged"]);
    expect(visibleForProfile(rows, null, new Set()).map((row) => row.id)).toEqual(["untagged"]);
  });
});
