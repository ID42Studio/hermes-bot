import { gatewayFailure } from "../gateway-text";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { PendingButton } from "./pending-action";
import { ConfirmDialog } from "./dialogs";
import { AccessSection, IntegrationRow, LetterMark, type StatusTone } from "./integration-row";
import type { MenuItem } from "./menu";
import { openExternal } from "./open-external";
import { SecretInput } from "./secret-input";
import {
  createBody,
  draftFromServer,
  draftProblem,
  emptyDraft,
  joinCommandLine,
  restoreBody,
  type McpAuth,
  type McpCreateBody,
  type McpDraft,
  type McpDraftProblem,
  type McpOAuthFlow,
  type McpRow,
} from "../bots/mcp";
import { modalErrorText } from "../bots/edit-dialog";
import type { McpTestResult } from "../bots/settings";
import type { MessageKey } from "../i18n";

/** The gateway calls for one bot's MCP servers. */
export interface McpApi {
  list: () => Promise<McpRow[]>;
  toggle: (name: string, enabled: boolean) => Promise<unknown>;
  test: (name: string) => Promise<McpTestResult>;
  add: (body: McpCreateBody) => Promise<unknown>;
  remove: (name: string) => Promise<unknown>;
  startAuth: (name: string) => Promise<McpOAuthFlow>;
  readAuth: (flowId: string) => Promise<McpOAuthFlow>;
  cancelAuth: (flowId: string) => Promise<unknown>;
}

/** How often the sign-in status is read while the browser is open. */
export const OAUTH_POLL_MS = 2000;
/** The gateway gives up on the callback after five minutes. */
const OAUTH_GIVE_UP_MS = 5 * 60 * 1000;

const PROBLEM_KEY: Record<McpDraftProblem, MessageKey> = {
  name: "mcp.problemName",
  nameTaken: "mcp.problemNameTaken",
  command: "mcp.problemCommand",
  quote: "mcp.problemQuote",
  url: "mcp.problemUrl",
  token: "mcp.problemToken",
  envKey: "mcp.problemEnvKey",
  envValue: "mcp.problemEnvValue",
};

type Note = { ok: boolean; text: string };

type Editing = { original: McpRow | null; draft: McpDraft };

function summary(server: McpRow, t: (key: MessageKey) => string): string {
  if (server.plugin) return t("mcp.fromPlugin").replace("{plugin}", server.plugin);
  if (server.transport === "http") {
    const auth =
      server.auth === "oauth"
        ? ` · ${t("mcp.authOauth")}`
        : server.auth === "header"
          ? ` · ${t("mcp.authHeader")}`
          : "";
    return `${server.url}${auth}`;
  }
  if (server.command) return joinCommandLine(server.command, server.args);
  return "";
}

function testText(result: McpTestResult, t: (key: MessageKey) => string): Note {
  if (!result.ok) return { ok: false, text: gatewayFailure(t, result.error) || t("bot.mcpFail") };
  if (result.tools.length === 0) return { ok: true, text: t("bot.mcpOk") };
  const shown = result.tools.slice(0, 8).join(", ");
  const more = result.tools.length > 8 ? ", …" : "";
  return {
    ok: true,
    text: t("mcp.okTools")
      .replace("{count}", String(result.tools.length))
      .replace("{tools}", shown + more),
  };
}

/** Enter in a field here must not submit a form around it. */
function keepEnter(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "Enter") return;
  const target = event.target as HTMLElement;
  if (target.tagName === "INPUT") event.preventDefault();
}

export function McpServers(props: {
  t: (key: MessageKey) => string;
  /** Every server of the bot. */
  servers: McpRow[];
  api: McpApi;
  onServers: (next: McpRow[]) => void;
}) {
  const { t, api } = props;
  const [editing, setEditing] = useState<Editing | null>(null);
  const [showProblem, setShowProblem] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [confirmRemove, setConfirmRemove] = useState("");
  const [busyRow, setBusyRow] = useState("");
  const [notes, setNotes] = useState<Record<string, Note>>({});
  const [signIn, setSignIn] = useState<{ server: string; flow: McpOAuthFlow } | null>(null);
  const alive = useRef(true);
  const flowRef = useRef<string>("");

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (flowRef.current) void api.cancelAuth(flowRef.current).catch(() => undefined);
    };
    // Cancel the open sign-in only when the section goes away.
  }, []);

  const note = (server: string, next: Note | null) =>
    setNotes((current) => {
      const copy = { ...current };
      if (next) copy[server] = next;
      else delete copy[server];
      return copy;
    });

  const refresh = async () => {
    const next = await api.list();
    if (alive.current) props.onServers(next);
    return next;
  };

  const runTest = async (name: string) => {
    setBusyRow(name);
    try {
      const result = await api.test(name);
      if (alive.current) note(name, testText(result, t));
    } catch (failure) {
      if (alive.current)
        note(name, { ok: false, text: gatewayFailure(t, modalErrorText(failure, t)) });
    } finally {
      if (alive.current) setBusyRow("");
    }
  };

  const signInTo = async (name: string) => {
    if (flowRef.current) await api.cancelAuth(flowRef.current).catch(() => undefined);
    flowRef.current = "";
    note(name, null);
    setSignIn({ server: name, flow: { id: "", status: "starting", url: "", error: "" } });
    let flow: McpOAuthFlow;
    try {
      flow = await api.startAuth(name);
    } catch (failure) {
      if (!alive.current) return;
      setSignIn(null);
      note(name, { ok: false, text: gatewayFailure(t, modalErrorText(failure, t)) });
      return;
    }
    if (!alive.current) {
      if (flow.id) void api.cancelAuth(flow.id).catch(() => undefined);
      return;
    }
    flowRef.current = flow.id;
    setSignIn({ server: name, flow });
    if (flow.status === "error" || !flow.url) {
      flowRef.current = "";
      setSignIn(null);
      note(name, { ok: false, text: gatewayFailure(t, flow.error) || t("mcp.signInFailed") });
      return;
    }
    void openExternal(flow.url).catch(() => undefined);
    const started = Date.now();
    while (alive.current && flowRef.current === flow.id) {
      await new Promise((resolve) => window.setTimeout(resolve, OAUTH_POLL_MS));
      if (!alive.current || flowRef.current !== flow.id) return;
      let next: McpOAuthFlow;
      try {
        next = await api.readAuth(flow.id);
      } catch (failure) {
        if (!alive.current || flowRef.current !== flow.id) return;
        flowRef.current = "";
        setSignIn(null);
        note(name, { ok: false, text: gatewayFailure(t, modalErrorText(failure, t)) });
        return;
      }
      if (!alive.current || flowRef.current !== flow.id) return;
      if (next.status === "approved") {
        flowRef.current = "";
        setSignIn(null);
        note(name, { ok: true, text: t("mcp.signedIn") });
        void refresh().catch(() => undefined);
        void runTest(name);
        return;
      }
      if (next.status === "error") {
        flowRef.current = "";
        setSignIn(null);
        note(name, { ok: false, text: gatewayFailure(t, next.error) || t("mcp.signInFailed") });
        return;
      }
      if (Date.now() - started > OAUTH_GIVE_UP_MS) {
        void api.cancelAuth(flow.id).catch(() => undefined);
        flowRef.current = "";
        setSignIn(null);
        note(name, { ok: false, text: t("mcp.signInExpired") });
        return;
      }
      setSignIn({ server: name, flow: { ...next, url: next.url || flow.url } });
    }
  };

  const cancelSignIn = () => {
    if (flowRef.current) void api.cancelAuth(flowRef.current).catch(() => undefined);
    flowRef.current = "";
    setSignIn(null);
  };

  const taken = new Set(
    props.servers
      .map((row) => row.name)
      .filter((name) => !editing?.original || name !== editing.original.name),
  );
  const problem = editing ? draftProblem(editing.draft, taken) : null;

  const patch = (next: Partial<McpDraft>) => {
    if (!editing) return;
    setFormError("");
    setEditing({ ...editing, draft: { ...editing.draft, ...next } });
  };

  const save = async () => {
    if (!editing) return;
    if (problem) {
      setShowProblem(true);
      return;
    }
    const { original, draft } = editing;
    const body = createBody(draft);
    setSaving(true);
    setFormError("");
    /** The old entry while it is off the gateway and its edit is not in yet. */
    let removed: McpRow | null = null;
    try {
      const renamed = !!original && original.name !== body.name;
      // The gateway has no edit route. A rename adds the new entry first so a
      // refused save keeps the old one. Same name: remove, then add, and put
      // the old entry back if the add fails.
      if (original && !renamed) {
        await api.remove(original.name);
        removed = original;
      }
      await api.add(body);
      removed = null;
      if (original && renamed) await api.remove(original.name);
      if (original && !original.enabled) {
        await api.toggle(body.name, false).catch(() => undefined);
      }
      if (!alive.current) return;
      setEditing(null);
      setShowProblem(false);
      await refresh().catch(() => undefined);
      if (body.auth === "oauth") void signInTo(body.name);
      else void runTest(body.name);
    } catch (failure) {
      // Put the old entry back even when the section has closed meanwhile.
      const lost = removed && !(await putBack(removed, draft));
      if (!alive.current) return;
      const text = modalErrorText(failure, t);
      if (lost) {
        // The old entry is gone: a retry has to add, not replace.
        setEditing({ original: null, draft });
        setFormError(`${text} ${t("mcp.editLost")}`);
      } else {
        setFormError(text);
      }
      void refresh().catch(() => undefined);
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  /** Add a removed server again as it was. False when it could not be. */
  const putBack = async (original: McpRow, draft: McpDraft): Promise<boolean> => {
    const back = restoreBody(original, draft);
    if (!back) return false;
    try {
      await api.add(back);
    } catch {
      return false;
    }
    if (!original.enabled) await api.toggle(original.name, false).catch(() => undefined);
    return true;
  };

  const remove = async (name: string) => {
    await api.remove(name);
    if (!alive.current) return;
    setConfirmRemove("");
    note(name, null);
    props.onServers(props.servers.filter((row) => row.name !== name));
    void refresh().catch(() => undefined);
  };

  const toggle = (server: McpRow) => {
    const enabled = !server.enabled;
    void api
      .toggle(server.name, enabled)
      .then(() => {
        props.onServers(
          props.servers.map((row) => (row.name === server.name ? { ...row, enabled } : row)),
        );
      })
      .catch((failure: unknown) =>
        note(server.name, { ok: false, text: gatewayFailure(t, modalErrorText(failure, t)) }),
      );
  };

  const open = (original: McpRow | null) => {
    setEditing({ original, draft: original ? draftFromServer(original) : emptyDraft() });
    setShowProblem(false);
    setFormError("");
    setConfirmRemove("");
  };

  const editForm = editing ? (
    <div
      className="mcp-form"
      data-testid="mcp-form"
      role="group"
      aria-labelledby="mcp-form-title"
      onKeyDown={keepEnter}
    >
      <h4 id="mcp-form-title">
        {editing.original
          ? t("mcp.editTitle").replace("{name}", editing.original.name)
          : t("mcp.addTitle")}
      </h4>
      <label>
        {t("mcp.name")}
        <input
          value={editing.draft.name}
          data-testid="mcp-name"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          placeholder="github"
          onChange={(event) => patch({ name: event.target.value })}
        />
      </label>
      <div className="segmented pick" role="radiogroup" aria-label={t("mcp.kind")}>
        {(["local", "remote"] as const).map((kind) => (
          <button
            key={kind}
            type="button"
            role="radio"
            aria-checked={editing.draft.kind === kind}
            data-testid={`mcp-kind-${kind}`}
            onClick={() => patch({ kind })}
          >
            {t(kind === "local" ? "mcp.kindLocal" : "mcp.kindRemote")}
          </button>
        ))}
      </div>
      {editing.draft.kind === "local" ? (
        <>
          <label>
            {t("mcp.command")}
            <input
              value={editing.draft.commandLine}
              data-testid="mcp-command"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder="npx -y @modelcontextprotocol/server-filesystem /home/me"
              onChange={(event) => patch({ commandLine: event.target.value })}
            />
          </label>
          <p className="note">{t("mcp.commandHint")}</p>
          <div className="mcp-env" data-testid="mcp-env">
            <span className="mcp-env-title">{t("mcp.env")}</span>
            {editing.draft.env.map((row, index) => (
              <div className="mcp-env-row" key={index}>
                <input
                  value={row.key}
                  aria-label={t("mcp.envKey")}
                  placeholder="API_KEY"
                  data-testid={`mcp-env-key-${index}`}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) =>
                    patch({
                      env: editing.draft.env.map((item, at) =>
                        at === index ? { ...item, key: event.target.value } : item,
                      ),
                    })
                  }
                />
                <SecretInput
                  // Rows move up when one is removed: a shown value must not pass that on.
                  key={`${index}-${row.key}`}
                  t={t}
                  name={t("mcp.envValue")}
                  value={row.value}
                  placeholder={
                    editing.original && editing.original.env[row.key] !== undefined
                      ? t("mcp.retype")
                      : t("mcp.envValue")
                  }
                  data-testid={`mcp-env-value-${index}`}
                  onChange={(event) =>
                    patch({
                      env: editing.draft.env.map((item, at) =>
                        at === index ? { ...item, value: event.target.value } : item,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="ghost"
                  aria-label={t("mcp.envRemove")}
                  title={t("mcp.envRemove")}
                  onClick={() =>
                    patch({ env: editing.draft.env.filter((_item, at) => at !== index) })
                  }
                >
                  ×
                </button>
              </div>
            ))}
            <button
              type="button"
              className="quiet"
              data-testid="mcp-env-add"
              onClick={() => patch({ env: [...editing.draft.env, { key: "", value: "" }] })}
            >
              {t("mcp.envAdd")}
            </button>
          </div>
        </>
      ) : (
        <>
          <label>
            {t("mcp.url")}
            <input
              value={editing.draft.url}
              data-testid="mcp-url"
              type="url"
              inputMode="url"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://mcp.example.com/mcp"
              onChange={(event) => patch({ url: event.target.value })}
            />
          </label>
          <label>
            {t("mcp.auth")}
            <select
              value={editing.draft.auth}
              data-testid="mcp-auth"
              onChange={(event) => patch({ auth: event.target.value as McpAuth })}
            >
              <option value="none">{t("mcp.authNone")}</option>
              <option value="header">{t("mcp.authHeader")}</option>
              <option value="oauth">{t("mcp.authOauth")}</option>
            </select>
          </label>
          {editing.draft.auth === "header" ? (
            <label>
              {t("mcp.token")}
              <SecretInput
                t={t}
                name={t("mcp.token")}
                value={editing.draft.token}
                data-testid="mcp-token"
                placeholder={editing.original?.auth === "header" ? t("mcp.retype") : ""}
                onChange={(event) => patch({ token: event.target.value })}
              />
            </label>
          ) : null}
          <p className="note">
            {t(editing.draft.auth === "oauth" ? "mcp.oauthHint" : "mcp.remoteHint")}
          </p>
        </>
      )}
      {editing.original &&
      Object.keys(editing.original.env).length + (editing.original.auth === "header" ? 1 : 0) >
        0 ? (
        <p className="note">{t("mcp.secretsAgain")}</p>
      ) : null}
      {showProblem && problem ? (
        <p className="field-error" data-testid="mcp-problem">
          {t(PROBLEM_KEY[problem])}
        </p>
      ) : null}
      {formError ? (
        <p className="banner" role="alert" data-testid="mcp-error">
          {formError}
        </p>
      ) : null}
      <div className="mcp-form-actions">
        <button
          type="button"
          className="quiet"
          disabled={saving}
          onClick={() => {
            setEditing(null);
            setFormError("");
          }}
        >
          {t("nav.cancel")}
        </button>
        <PendingButton
          type="button"
          testId="mcp-save"
          pending={saving}
          label={editing.original ? t("mcp.saveEdit") : t("mcp.saveAdd")}
          pendingLabel={t("pending.saving")}
          onClick={() => void save()}
        />
      </div>
    </div>
  ) : null;

  const rowStatus = (server: McpRow): { tone: StatusTone; label: string } => {
    if (!server.enabled) return { tone: "off", label: t("mcp.state.off") };
    const rowNote = notes[server.name];
    if (rowNote && !rowNote.ok) return { tone: "error", label: t("mcp.state.failed") };
    if (rowNote?.ok) return { tone: "ok", label: t("mcp.state.ok") };
    return { tone: "neutral", label: t("mcp.state.on") };
  };

  const menuFor = (server: McpRow): MenuItem[] => {
    const items: MenuItem[] = [];
    if (server.transport === "http" && server.auth !== "header") {
      items.push({
        label: t("mcp.signIn"),
        testId: `mcp-signin-${server.name}`,
        onSelect: () => void signInTo(server.name),
      });
    }
    items.push({
      label: server.enabled ? t("passwords.turnOff") : t("passwords.turnOn"),
      testId: `mcp-${server.name}`,
      onSelect: () => toggle(server),
    });
    if (!server.plugin) {
      items.push({
        label: t("mcp.edit"),
        testId: `mcp-edit-${server.name}`,
        onSelect: () => open(server),
      });
      items.push({
        label: t("mcp.remove"),
        danger: true,
        testId: `mcp-remove-${server.name}`,
        onSelect: () => setConfirmRemove(server.name),
      });
    }
    return items;
  };

  return (
    <AccessSection
      title={t("bot.mcp")}
      testId="mcp-section"
      add={editing ? null : { label: t("mcp.add"), testId: "mcp-add", onClick: () => open(null) }}
    >
      <p className="note access-lead">{t("mcp.lead")}</p>
      {editing && !editing.original ? editForm : null}
      {props.servers.length === 0 && !editing ? (
        <p className="note" data-testid="mcp-empty">
          {t("mcp.empty")}
        </p>
      ) : null}
      {props.servers.length > 0 ? (
        <ul className="access-list">
          {props.servers.map((server) => {
            const rowNote = notes[server.name];
            const waiting = signIn?.server === server.name;
            if (editing?.original?.name === server.name) {
              return <li key={server.name}>{editForm}</li>;
            }
            const status = rowStatus(server);
            return (
              <IntegrationRow
                key={server.name}
                testId={`mcp-row-${server.name}`}
                mark={<LetterMark name={server.name} />}
                title={server.name}
                dimmed={!server.enabled}
                status={{ ...status, testId: `mcp-state-${server.name}` }}
                detail={summary(server, t)}
                detailTitle={summary(server, t)}
                action={{
                  label: t("bot.mcpTest"),
                  pendingLabel: t("mcp.testing"),
                  pending: busyRow === server.name,
                  disabled: waiting,
                  testId: `mcp-test-${server.name}`,
                  onClick: () => void runTest(server.name),
                }}
                menu={{
                  label: t("access.moreFor").replace("{name}", server.name),
                  testId: `mcp-more-${server.name}`,
                  disabled: !!editing || waiting,
                  items: menuFor(server),
                }}
              >
                {waiting ? (
                  <div
                    className="access-row-note mcp-signin"
                    role="status"
                    data-testid={`mcp-waiting-${server.name}`}
                  >
                    <span className="note">
                      {signIn.flow.url ? t("mcp.signInWaiting") : t("mcp.signInStarting")}
                    </span>
                    {signIn.flow.url ? (
                      <button
                        type="button"
                        className="quiet small"
                        onClick={() => void openExternal(signIn.flow.url).catch(() => undefined)}
                      >
                        {t("mcp.signInOpen")}
                      </button>
                    ) : null}
                    <button type="button" className="quiet small" onClick={cancelSignIn}>
                      {t("nav.cancel")}
                    </button>
                  </div>
                ) : null}
                {rowNote ? (
                  <p
                    className={rowNote.ok ? "note access-row-note" : "field-error access-row-note"}
                    data-testid={`mcp-note-${server.name}`}
                    role={rowNote.ok ? "status" : "alert"}
                  >
                    {rowNote.text}
                  </p>
                ) : null}
              </IntegrationRow>
            );
          })}
        </ul>
      ) : null}
      {confirmRemove ? (
        <ConfirmDialog
          title={t("mcp.removeTitle").replace("{name}", confirmRemove)}
          body={t("mcp.removeConfirm")}
          confirmLabel={t("mcp.remove")}
          cancelLabel={t("nav.cancel")}
          pendingLabel={t("pending.deleting")}
          slowText={t("pending.deleting")}
          errorFallback={t("mcp.removeFailed")}
          danger
          testId="mcp-confirm-remove"
          onCancel={() => setConfirmRemove("")}
          onConfirm={() => remove(confirmRemove)}
        />
      ) : null}
    </AccessSection>
  );
}
