import { useEffect, useState } from "react";
import { modalErrorText } from "../bots/edit-dialog";
import { Modal, ModalHead } from "./modal";
import {
  FormError,
  LockedFields,
  PendingButton,
  PendingNote,
  usePendingAction,
} from "./pending-action";
import type { MessageKey } from "../i18n";
import { agentsWebappUrl, cronWebappUrl, sessionWebappUrl } from "../tasks/links";
import {
  groupDelegations,
  isLiveStatus,
  taskTitle,
  visibleForProfile,
  type CronJob,
  type ProcessRow,
  type SubagentRow,
  type TaskBoard,
} from "../tasks/model";
import {
  draftProblem,
  SCHEDULE_PRESETS,
  type CronDraft,
  type CronRun,
  type DeliveryTarget,
} from "../tasks/cron-edit";
import { formatElapsed, humanizeSchedule, nextRunPhrase } from "../tasks/schedule";
import { ExternalIcon, PlayIcon, PlusIcon, StopIcon } from "./icons";
import { Menu } from "./menu";
import { openExternal } from "./open-external";

function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

function statusLabel(t: (key: MessageKey) => string, status: string): string {
  if (status === "running" || status === "starting") return t("tasks.running");
  if (status === "queued" || status === "pending") return t("tasks.queued");
  return status;
}

function cronStatus(t: (key: MessageKey) => string, status: string): string {
  const value = status.toLowerCase();
  if (!value) return "";
  if (value === "ok" || value === "success" || value === "completed") return t("tasks.cronOk");
  if (value === "error" || value === "failed" || value === "failure") return t("tasks.cronError");
  return status;
}

function elapsedLabel(startedAt: number | null, now: number): string {
  if (!startedAt) return formatElapsed(0);
  return formatElapsed(Math.max(0, (now - startedAt) / 1000));
}

export function TasksPanel(props: {
  t: (key: MessageKey) => string;
  locale: "pt-BR" | "en";
  open: boolean;
  serverUrl: string;
  profile: string;
  profileLabel: string;
  sessionId: string | null;
  /** Session ids that belong to `profile`. Other profiles' rows stay hidden. */
  profileSessions: readonly string[];
  members: { profile: string; display_name?: string }[];
  board: TaskBoard;
  onProfile: (profile: string) => void;
  onClose: () => void;
  onStopSubagent: (id: string) => Promise<void> | void;
  onStopProcess: (id: string) => Promise<void> | void;
  onToggleJob: (job: CronJob) => void;
  onSaveJob: (draft: CronDraft) => Promise<void>;
  onDeleteJob: (id: string) => Promise<void>;
  onRunJob: (id: string) => Promise<void>;
  onJobRuns: (id: string) => Promise<CronRun[]>;
  onTargets: () => Promise<DeliveryTarget[]>;
  onLoadJob: (draft: CronDraft) => Promise<CronDraft>;
}) {
  const { t } = props;
  const now = useNow(props.open);
  const [confirm, setConfirm] = useState<{
    kind: "subagent" | "process";
    id: string;
    label: string;
  } | null>(null);
  const [editor, setEditor] = useState<CronDraft | null>(null);
  const [targets, setTargets] = useState<DeliveryTarget[]>([]);
  const [runs, setRuns] = useState<{ id: string; rows: CronRun[] } | null>(null);
  const [cronNote, setCronNote] = useState<{ id: string; text: string } | null>(null);
  const [confirmDeleteJob, setConfirmDeleteJob] = useState(false);
  const [cronIntent, setCronIntent] = useState<"save" | "delete">("save");
  const cronAction = usePendingAction();
  const stopAction = usePendingAction();
  const editingId = editor?.id;
  useEffect(() => setConfirmDeleteJob(false), [editingId]);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [moreAgents, setMoreAgents] = useState(false);
  const [moreJobs, setMoreJobs] = useState(false);
  const locale = props.locale === "en" ? "en" : "pt-BR";
  const owned = new Set(props.profileSessions);
  const byRecency = (left: { status: string }, right: { status: string }) =>
    Number(!isLiveStatus(left.status)) - Number(!isLiveStatus(right.status));
  const subagents = visibleForProfile(props.board.subagents, props.sessionId, owned)
    .slice()
    .sort(byRecency);
  const processes = visibleForProfile(props.board.processes, props.sessionId, owned)
    .slice()
    .sort(byRecency);
  const workingCount = subagents.length + processes.length;
  const preview = 3;
  const shownSubagents = moreAgents ? subagents : subagents.slice(0, preview);
  const shownProcesses = moreAgents
    ? processes
    : processes.slice(0, Math.max(0, preview - shownSubagents.length));
  const shownJobs = moreJobs ? props.board.jobs : props.board.jobs.slice(0, preview);
  const sessionUrl = props.sessionId
    ? sessionWebappUrl(props.serverUrl, props.sessionId, props.profile)
    : "";
  const agentsUrl = agentsWebappUrl(props.serverUrl);
  const cronUrl = cronWebappUrl(props.serverUrl);
  const bot = props.profileLabel || props.profile;

  if (!props.open) return null;

  const open = (url: string) => {
    if (url) void openExternal(url);
  };

  const editJob = (job: CronJob) => {
    cronAction.finish();
    cronAction.setError("");
    const draft = { id: job.id, name: job.name, schedule: job.schedule, prompt: "", deliver: "" };
    setRuns(null);
    setEditor(draft);
    void props
      .onTargets()
      .then(setTargets)
      .catch(() => setTargets([]));
    void props
      .onLoadJob(draft)
      .then(setEditor)
      .catch(() => setEditor(draft));
  };

  const runJob = (id: string) => {
    setCronNote(null);
    void props
      .onRunJob(id)
      .then(() => setCronNote({ id, text: t("cron.ran") }))
      .catch((failure: unknown) =>
        setCronNote({ id, text: failure instanceof Error ? failure.message : t("error.http") }),
      );
  };

  const toggleRuns = (id: string) => {
    if (runs?.id === id) {
      setRuns(null);
      return;
    }
    void props
      .onJobRuns(id)
      .then((rows) => setRuns({ id, rows }))
      .catch((failure: unknown) =>
        setCronNote({ id, text: failure instanceof Error ? failure.message : t("error.http") }),
      );
  };

  const stop = (kind: "subagent" | "process", id: string, label: string) => {
    setConfirm({ kind, id, label });
  };

  return (
    <div className="tasks-embed" data-testid="tasks-panel">
      {props.members.length > 1 ? (
        <div className="task-members">
          {props.members.map((member) => (
            <button
              key={member.profile}
              type="button"
              className={member.profile === props.profile ? "selected" : ""}
              onClick={() => props.onProfile(member.profile)}
            >
              {member.display_name || member.profile}
            </button>
          ))}
        </div>
      ) : null}
      <div className="tasks-body activity-stack">
        <section className="info-card">
          <h3>{t("panel.subagents")}</h3>
          {workingCount === 0 ? (
            <p className="note">{t("panel.subagentsEmpty")}</p>
          ) : (
            <div data-testid={`busy-${props.profile}`}>
              <WorkingList
                t={t}
                subagents={props.board.hidden.subagents ? [] : shownSubagents}
                processes={props.board.hidden.processes ? [] : shownProcesses}
                bot={bot}
                now={now}
                expanded={expanded}
                onToggle={(id) => setExpanded(expanded === id ? null : id)}
                agentsUrl={agentsUrl}
                sessionUrl={sessionUrl}
                serverUrl={props.serverUrl}
                profile={props.profile}
                onOpen={open}
                onStop={stop}
              />
            </div>
          )}
          {workingCount > preview ? (
            <button
              type="button"
              className="text-more"
              onClick={() => setMoreAgents((value) => !value)}
            >
              {moreAgents ? t("panel.showLess") : t("panel.showMore")}
            </button>
          ) : null}
        </section>
        {props.board.hidden.cron ? null : (
          <section className="info-card">
            <header className="info-card-head">
              <h3>{t("panel.scheduled")}</h3>
              <button
                type="button"
                className="quiet small-action"
                data-testid="cron-new"
                onClick={() => {
                  setRuns(null);
                  cronAction.finish();
                  cronAction.setError("");
                  setEditor({ name: "", schedule: "0 9 * * 1-5", prompt: "", deliver: "" });
                  void props
                    .onTargets()
                    .then(setTargets)
                    .catch(() => setTargets([]));
                }}
              >
                <PlusIcon />
                {t("cron.new")}
              </button>
            </header>
            {props.board.jobs.length === 0 ? (
              <p className="note">{t("panel.scheduledEmpty")}</p>
            ) : null}
            {shownJobs.map((job) => {
              const phrase = nextRunPhrase(job.nextRunAt, locale);
              const jobUrl = job.sessionId
                ? sessionWebappUrl(props.serverUrl, job.sessionId, props.profile, {
                    watch: Boolean(job.running),
                  })
                : cronUrl;
              return (
                <div key={job.id} className="task-job">
                  <article className="task-card" data-testid={`job-${job.id}`}>
                    <i
                      className={
                        job.running ? "task-dot spin" : job.enabled ? "task-dot" : "task-dot idle"
                      }
                      aria-hidden="true"
                    />
                    <div className="task-copy">
                      <strong>{job.name}</strong>
                      <small>
                        {t("tasks.kindCron")}
                        {job.running ? ` · ${t("tasks.runningNow")}` : ""}
                        {phrase
                          ? ` · ${t("tasks.next")}: ${phrase}`
                          : job.enabled
                            ? ""
                            : ` · ${t("tasks.paused")}`}
                        {` · ${bot}`}
                      </small>
                      <small>
                        {humanizeSchedule(job.schedule, locale)}
                        {job.lastStatus
                          ? ` · ${t("tasks.last")}: ${cronStatus(t, job.lastStatus)}`
                          : ""}
                      </small>
                    </div>
                    <div className="task-actions">
                      <button
                        type="button"
                        className="ghost"
                        aria-label={t("cron.run")}
                        title={t("cron.run")}
                        data-testid={`cron-run-${job.id}`}
                        onClick={() => runJob(job.id)}
                      >
                        <PlayIcon />
                      </button>
                      <Menu
                        label={t("tasks.more")}
                        testId={`cron-more-${job.id}`}
                        popClassName="task-menu"
                        items={[
                          {
                            label: t("cron.edit"),
                            testId: `cron-edit-${job.id}`,
                            onSelect: () => editJob(job),
                          },
                          {
                            label: runs?.id === job.id ? t("cron.runsHide") : t("cron.runs"),
                            testId: `cron-history-${job.id}`,
                            onSelect: () => toggleRuns(job.id),
                          },
                          {
                            label: t("tasks.openWeb"),
                            testId: `cron-open-${job.id}`,
                            onSelect: () => open(jobUrl),
                          },
                        ]}
                      />
                      <button
                        type="button"
                        className={job.enabled ? "switch on" : "switch"}
                        role="switch"
                        aria-checked={job.enabled}
                        aria-label={job.enabled ? t("tasks.pause") : t("tasks.resume")}
                        data-testid={`cron-${job.id}`}
                        onClick={() => props.onToggleJob(job)}
                      />
                    </div>
                  </article>
                  {cronNote?.id === job.id ? (
                    <p className="task-note" data-testid="cron-ran" role="status">
                      {cronNote.text}
                    </p>
                  ) : null}
                  {runs?.id === job.id ? (
                    runs.rows.length === 0 ? (
                      <p className="task-note" data-testid="cron-runs">
                        {t("cron.runsEmpty")}
                      </p>
                    ) : (
                      <ul className="task-runs" data-testid="cron-runs">
                        {runs.rows.map((run) => (
                          <li key={run.id}>
                            <strong>{cronStatus(t, run.status) || run.status}</strong>
                            {run.startedAt ? <small>{run.startedAt}</small> : null}
                            {run.output ? <span>{run.output}</span> : null}
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                </div>
              );
            })}
            {props.board.jobs.length > preview ? (
              <button
                type="button"
                className="text-more"
                onClick={() => setMoreJobs((value) => !value)}
              >
                {moreJobs ? t("panel.showLess") : t("panel.showMore")}
              </button>
            ) : null}
          </section>
        )}
      </div>
      {editor ? (
        <Modal
          className="sheet"
          label={editor.id ? t("cron.edit") : t("cron.new")}
          testId="cron-form"
          closeOnBackdrop={false}
          locked={cronAction.pending}
          onClose={() => {
            if (!cronAction.pending) setEditor(null);
          }}
        >
          <form
            className="wide"
            onSubmit={(event) => {
              event.preventDefault();
              if (cronAction.pending) return;
              const problem = draftProblem(editor);
              if (problem) {
                cronAction.setError(
                  t(
                    problem === "name"
                      ? "cron.nameMissing"
                      : problem === "schedule"
                        ? "cron.scheduleMissing"
                        : "cron.promptMissing",
                  ),
                );
                return;
              }
              setCronIntent("save");
              void cronAction
                .run(
                  async () => {
                    await props.onSaveJob(editor);
                  },
                  t("error.http"),
                  {
                    describe: (error, fallback) => modalErrorText(error, t) || fallback,
                  },
                )
                .then((ok) => {
                  if (!ok) return;
                  cronAction.finish();
                  setEditor(null);
                });
            }}
          >
            <ModalHead
              title={editor.id ? t("cron.edit") : t("cron.new")}
              closeLabel={t("nav.close")}
              closeDisabled={cronAction.pending}
              onClose={() => {
                if (!cronAction.pending) setEditor(null);
              }}
            />
            <LockedFields locked={cronAction.pending}>
              <label>
                {t("cron.name")}
                <input
                  data-testid="cron-name"
                  value={editor.name}
                  onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                />
              </label>
              <label>
                {t("cron.schedule")}
                <input
                  data-testid="cron-schedule"
                  value={editor.schedule}
                  onChange={(event) => setEditor({ ...editor, schedule: event.target.value })}
                />
              </label>
              <div className="presets" role="group" aria-label={t("cron.presets")}>
                {SCHEDULE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={
                      editor.schedule.trim() === preset.schedule ? "chip selected" : "chip"
                    }
                    aria-pressed={editor.schedule.trim() === preset.schedule}
                    data-testid={`cron-preset-${preset.id}`}
                    onClick={() => setEditor({ ...editor, schedule: preset.schedule })}
                  >
                    {t(`cron.preset.${preset.id}` as MessageKey)}
                  </button>
                ))}
              </div>
              {editor.schedule.trim() &&
              humanizeSchedule(editor.schedule, locale) !== editor.schedule.trim() ? (
                <p className="note" data-testid="cron-schedule-preview">
                  {humanizeSchedule(editor.schedule, locale)}
                </p>
              ) : (
                <p className="note">{t("cron.scheduleHint")}</p>
              )}
              <label>
                {t("cron.prompt")}
                <textarea
                  data-testid="cron-prompt"
                  value={editor.prompt}
                  rows={3}
                  onChange={(event) => setEditor({ ...editor, prompt: event.target.value })}
                />
              </label>
              <label>
                {t("cron.deliver")}
                <select
                  data-testid="cron-deliver"
                  value={editor.deliver}
                  onChange={(event) => setEditor({ ...editor, deliver: event.target.value })}
                >
                  <option value="">{t("cron.deliverNone")}</option>
                  {targets.map((target) => (
                    <option key={target.id} value={target.id}>
                      {target.name}
                    </option>
                  ))}
                </select>
              </label>
            </LockedFields>
            <FormError text={cronAction.error} testId="cron-error" />
            <PendingNote
              show={cronAction.slow}
              text={
                cronIntent === "delete" ? t("pending.slowDeleteCron") : t("pending.slowSaveCron")
              }
            />
            {editor.id && confirmDeleteJob ? (
              <div className="inline-confirm" data-testid="cron-delete-confirm">
                <span>{t("cron.deleteConfirm")}</span>
                <button
                  className="quiet"
                  type="button"
                  disabled={cronAction.pending}
                  onClick={() => setConfirmDeleteJob(false)}
                >
                  {t("tasks.cancel")}
                </button>
                <PendingButton
                  className="danger"
                  type="button"
                  testId="cron-delete-yes"
                  pending={cronAction.pending && cronIntent === "delete"}
                  disabled={cronAction.pending && cronIntent !== "delete"}
                  label={t("cron.delete")}
                  pendingLabel={t("pending.deleting")}
                  onClick={() => {
                    const id = editor.id;
                    if (!id || cronAction.pending) return;
                    setCronIntent("delete");
                    void cronAction
                      .run(
                        async () => {
                          await props.onDeleteJob(id);
                        },
                        t("error.http"),
                        {
                          describe: (error, fallback) => modalErrorText(error, t) || fallback,
                        },
                      )
                      .then((ok) => {
                        if (!ok) return;
                        cronAction.finish();
                        setConfirmDeleteJob(false);
                        setEditor(null);
                      });
                  }}
                />
              </div>
            ) : null}
            <div className="choices split">
              {editor.id && !confirmDeleteJob ? (
                <button
                  className="quiet danger-text"
                  type="button"
                  data-testid="cron-delete"
                  disabled={cronAction.pending}
                  onClick={() => setConfirmDeleteJob(true)}
                >
                  {t("cron.delete")}
                </button>
              ) : null}
              <button
                className="quiet"
                type="button"
                data-testid="cron-cancel"
                disabled={cronAction.pending}
                onClick={() => {
                  if (!cronAction.pending) setEditor(null);
                }}
              >
                {t("tasks.cancel")}
              </button>
              <PendingButton
                pending={cronAction.pending && cronIntent === "save"}
                disabled={cronAction.pending && cronIntent !== "save"}
                label={t("cron.save")}
                pendingLabel={t("pending.saving")}
                testId="cron-save"
              />
            </div>
          </form>
        </Modal>
      ) : null}
      {confirm ? (
        <Modal
          label={t("tasks.stopConfirm")}
          locked={stopAction.pending}
          onClose={() => {
            if (!stopAction.pending) setConfirm(null);
          }}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (stopAction.pending) return;
              const current = confirm;
              void stopAction
                .run(async () => {
                  if (current.kind === "subagent") await props.onStopSubagent(current.id);
                  else await props.onStopProcess(current.id);
                }, t("error.http"))
                .then((ok) => {
                  if (!ok) return;
                  stopAction.finish();
                  setConfirm(null);
                });
            }}
          >
            <h2>{t("tasks.stopConfirm")}</h2>
            <p className="lead">{confirm.label}</p>
            <p className="note">{t("tasks.stopBody")}</p>
            <FormError text={stopAction.error} />
            <PendingNote show={stopAction.slow} text={t("pending.slowStop")} />
            <div className="choices">
              <button
                type="button"
                className="quiet"
                disabled={stopAction.pending}
                onClick={() => setConfirm(null)}
              >
                {t("tasks.cancel")}
              </button>
              <PendingButton
                className="danger"
                pending={stopAction.pending}
                label={t("tasks.stop")}
                pendingLabel={t("pending.stopping")}
                testId="confirm-stop"
              />
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}

function WorkingList(props: {
  t: (key: MessageKey) => string;
  subagents: SubagentRow[];
  processes: ProcessRow[];
  bot: string;
  now: number;
  expanded: string | null;
  onToggle: (id: string) => void;
  agentsUrl: string;
  sessionUrl: string;
  serverUrl: string;
  profile: string;
  onOpen: (url: string) => void;
  onStop: (kind: "subagent" | "process", id: string, label: string) => void;
}) {
  const watch = (id: string | undefined, fallback: string) =>
    id ? sessionWebappUrl(props.serverUrl, id, props.profile, { watch: true }) : fallback;
  const { groups, lone } = groupDelegations(props.subagents);
  return (
    <div className="task-stack">
      {groups.map((group, index) => (
        <div key={index} className="task-tree" data-testid="delegation-group">
          <p className="task-tree-label">{props.t("tasks.delegation")}</p>
          <div className="task-tree-children">
            {group.children.map((row) => (
              <TaskCard
                key={row.id}
                title={taskTitle(row.goal) || row.goal || props.t("tasks.busy")}
                full={row.goal || props.t("tasks.busy")}
                expanded={props.expanded === row.id}
                onToggle={() => props.onToggle(row.id)}
                meta={`${props.t("tasks.kindSubagent")} · ${statusLabel(props.t, row.status)} · ${elapsedLabel(row.startedAt, props.now)} · ${props.bot}`}
                spinning={row.status === "running" || row.status === "starting"}
                openLabel={props.t("tasks.openWeb")}
                stopLabel={props.t("tasks.stop")}
                onOpen={() => props.onOpen(watch(row.childSessionId, props.agentsUrl))}
                onStop={() =>
                  props.onStop(
                    "subagent",
                    row.id,
                    taskTitle(row.goal) || row.goal || props.t("tasks.busy"),
                  )
                }
              />
            ))}
          </div>
        </div>
      ))}
      {lone.map((row) => (
        <TaskCard
          key={row.id}
          title={taskTitle(row.goal) || row.goal || props.t("tasks.busy")}
          full={row.goal || props.t("tasks.busy")}
          expanded={props.expanded === row.id}
          onToggle={() => props.onToggle(row.id)}
          meta={`${props.t("tasks.kindSubagent")} · ${statusLabel(props.t, row.status)} · ${elapsedLabel(row.startedAt, props.now)} · ${props.bot}`}
          spinning={row.status === "running" || row.status === "starting"}
          openLabel={props.t("tasks.openWeb")}
          stopLabel={props.t("tasks.stop")}
          onOpen={() => props.onOpen(watch(row.childSessionId, props.agentsUrl))}
          onStop={() =>
            props.onStop(
              "subagent",
              row.id,
              taskTitle(row.goal) || row.goal || props.t("tasks.busy"),
            )
          }
        />
      ))}
      {props.processes.map((row) => {
        const title = taskTitle(row.command) || props.t("tasks.processFallback");
        return (
          <TaskCard
            key={row.id}
            title={title}
            full={row.command || title}
            mono
            expanded={props.expanded === row.id}
            onToggle={() => props.onToggle(row.id)}
            meta={`${props.t("tasks.kindProcess")} · ${statusLabel(props.t, row.status)} · ${elapsedLabel(row.startedAt, props.now)} · ${props.bot}`}
            spinning={row.status === "running" || row.status === "starting"}
            openLabel={props.t("tasks.openWeb")}
            stopLabel={props.t("tasks.stop")}
            onOpen={() => props.onOpen(watch(row.childSessionId, props.sessionUrl))}
            onStop={() => props.onStop("process", row.id, title)}
          />
        );
      })}
    </div>
  );
}

function TaskCard(props: {
  title: string;
  full: string;
  meta: string;
  spinning: boolean;
  mono?: boolean;
  expanded: boolean;
  onToggle: () => void;
  openLabel: string;
  stopLabel: string;
  onOpen: () => void;
  onStop: () => void;
}) {
  return (
    <article className={props.expanded ? "task-card open" : "task-card"}>
      <i className={props.spinning ? "task-dot spin" : "task-dot"} aria-hidden="true" />
      <button type="button" className="task-copy" onClick={props.onToggle} title={props.full}>
        <strong className={props.mono ? "mono" : ""}>
          {props.expanded ? props.full : props.title}
        </strong>
        <small>{props.meta}</small>
      </button>
      <div className="task-actions">
        <button
          type="button"
          className="ghost"
          aria-label={props.openLabel}
          title={props.openLabel}
          onClick={props.onOpen}
        >
          <ExternalIcon />
        </button>
        {props.spinning ? (
          <button
            type="button"
            className="ghost"
            aria-label={props.stopLabel}
            title={props.stopLabel}
            onClick={props.onStop}
          >
            <StopIcon />
          </button>
        ) : null}
      </div>
    </article>
  );
}

export type { ProcessRow, SubagentRow };
