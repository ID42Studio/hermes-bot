import { useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ShownPrompt } from "../chat/clarify";
import { declinedValue, isVaultRequest, saveLoginAnswer } from "../chat/native";
import type { MessageKey } from "../i18n";
import { Modal, ModalHead } from "./modal";

/**
 * Secret and vault prompts are windows, not transcript cards. The typed value
 * stays in this form until it is sent as the JSON-RPC result. It is not copied
 * into the chat, a banner, or a log line.
 */
export function SecurePrompt(props: {
  t: (key: MessageKey) => string;
  prompt: ShownPrompt;
  onAnswer: (id: string | number, result: unknown) => void;
}) {
  const request = props.prompt.request;
  const sent = useRef(false);
  if (props.prompt.status !== "open") return null;

  const answer = (result: unknown) => {
    if (sent.current) return;
    sent.current = true;
    props.onAnswer(request.id, result);
  };
  const decline = () => answer(declinedValue());

  if (request.method === "vault.save_login") {
    return (
      <SaveLoginWindow
        t={props.t}
        params={request.params}
        onSave={(identifier, password) => answer(saveLoginAnswer(identifier, password))}
        onDecline={decline}
      />
    );
  }
  if (request.method === "vault.unlock_prompt") {
    return (
      <UnlockWindow t={props.t} params={request.params} onAnswer={answer} onDecline={decline} />
    );
  }
  if (request.method === "vault.code") {
    return <CodeWindow t={props.t} params={request.params} onAnswer={answer} onDecline={decline} />;
  }
  if (request.method === "secret") {
    return (
      <SecretWindow t={props.t} params={request.params} onAnswer={answer} onDecline={decline} />
    );
  }
  if (isVaultRequest(request.method)) return null;
  return null;
}

function SecureWindow(props: {
  testId: string;
  title: string;
  closeLabel: string;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const titleId = useId();
  if (typeof document === "undefined") return null;
  return createPortal(
    <Modal
      className="secure-modal"
      labelledBy={titleId}
      testId={props.testId}
      closeOnBackdrop={false}
      onClose={props.onClose}
    >
      <form
        className="secure-form"
        onSubmit={(event) => {
          event.preventDefault();
          props.onSubmit();
        }}
      >
        <ModalHead
          id={titleId}
          title={props.title}
          closeLabel={props.closeLabel}
          onClose={props.onClose}
        />
        {props.children}
        <div className="choices">{props.actions}</div>
      </form>
    </Modal>,
    document.body,
  );
}

function textParam(params: Record<string, unknown>, key: string): string {
  const value = params[key];
  return typeof value === "string" ? value.trim() : "";
}

function SaveLoginWindow(props: {
  t: (key: MessageKey) => string;
  params: Record<string, unknown>;
  onSave: (identifier: string, password: string) => void;
  onDecline: () => void;
}) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const site = textParam(props.params, "site");
  const origin = textParam(props.params, "origin");
  const ready = identifier.trim().length > 0 && password.length > 0;
  return (
    <SecureWindow
      testId="vault-save"
      title={props.t("vault.save.title")}
      closeLabel={props.t("nav.close")}
      onClose={props.onDecline}
      onSubmit={() => {
        if (ready) props.onSave(identifier, password);
      }}
      actions={
        <>
          <button type="button" className="quiet" onClick={props.onDecline}>
            {props.t("vault.save.decline")}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!ready}
            data-testid="vault-save-submit"
          >
            {props.t("vault.save.submit")}
          </button>
        </>
      }
    >
      {site ? <p className="secure-site">{site}</p> : null}
      {origin && origin !== site ? <p className="secure-origin">{origin}</p> : null}
      <p className="note">{props.t("vault.save.lead")}</p>
      <label>
        {props.t("vault.save.identifier")}
        <input
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-testid="vault-save-identifier"
          value={identifier}
          onChange={(event) => setIdentifier(event.target.value)}
        />
      </label>
      <label>
        {props.t("vault.save.password")}
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-testid="vault-save-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
    </SecureWindow>
  );
}

function UnlockWindow(props: {
  t: (key: MessageKey) => string;
  params: Record<string, unknown>;
  onAnswer: (result: { value: string }) => void;
  onDecline: () => void;
}) {
  const [password, setPassword] = useState("");
  const name = textParam(props.params, "display_name") || textParam(props.params, "backend");
  const title = name
    ? props.t("vault.unlock.title").replace("{name}", name)
    : props.t("vault.unlock.plain");
  const ready = password.length > 0;
  return (
    <SecureWindow
      testId="vault-unlock"
      title={title}
      closeLabel={props.t("nav.close")}
      onClose={props.onDecline}
      onSubmit={() => {
        if (ready) props.onAnswer({ value: password });
      }}
      actions={
        <>
          <button type="button" className="quiet" onClick={props.onDecline}>
            {props.t("vault.unlock.decline")}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!ready}
            data-testid="vault-unlock-submit"
          >
            {props.t("vault.unlock.submit")}
          </button>
        </>
      }
    >
      <p className="note">{props.t("vault.unlock.lead")}</p>
      <label>
        {props.t("vault.unlock.password")}
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-testid="vault-unlock-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
    </SecureWindow>
  );
}

function CodeWindow(props: {
  t: (key: MessageKey) => string;
  params: Record<string, unknown>;
  onAnswer: (result: { value: string }) => void;
  onDecline: () => void;
}) {
  const [code, setCode] = useState("");
  const site = textParam(props.params, "site");
  const hint = textParam(props.params, "hint");
  const ready = code.trim().length > 0;
  return (
    <SecureWindow
      testId="vault-code"
      title={props.t("vault.code.title")}
      closeLabel={props.t("nav.close")}
      onClose={props.onDecline}
      onSubmit={() => {
        if (ready) props.onAnswer({ value: code.trim() });
      }}
      actions={
        <>
          <button type="button" className="quiet" onClick={props.onDecline}>
            {props.t("vault.code.decline")}
          </button>
          <button
            className="primary"
            type="submit"
            disabled={!ready}
            data-testid="vault-code-submit"
          >
            {props.t("vault.code.submit")}
          </button>
        </>
      }
    >
      {site ? <p className="secure-site">{site}</p> : null}
      {hint ? <p className="note">{hint}</p> : null}
      <p className="note">{props.t("vault.code.lead")}</p>
      <label>
        {props.t("vault.code.label")}
        <input
          type="password"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-testid="vault-code-input"
          value={code}
          onChange={(event) => setCode(event.target.value)}
        />
      </label>
    </SecureWindow>
  );
}

function SecretWindow(props: {
  t: (key: MessageKey) => string;
  params: Record<string, unknown>;
  onAnswer: (result: { value: string }) => void;
  onDecline: () => void;
}) {
  const [text, setText] = useState("");
  const envVar = textParam(props.params, "env_var");
  const prompt = textParam(props.params, "prompt");
  const ready = text.length > 0;
  return (
    <SecureWindow
      testId="secret"
      title={props.t("secret.title")}
      closeLabel={props.t("nav.close")}
      onClose={props.onDecline}
      onSubmit={() => {
        if (ready) props.onAnswer({ value: text });
      }}
      actions={
        <>
          <button type="button" className="quiet" onClick={props.onDecline}>
            {props.t("secret.decline")}
          </button>
          <button className="primary" type="submit" disabled={!ready}>
            {props.t("secret.send")}
          </button>
        </>
      }
    >
      {envVar ? (
        <p className="secure-var">
          <span>{props.t("secret.env")}</span>
          <code data-testid="secret-env">{envVar}</code>
        </p>
      ) : null}
      {prompt ? <p className="note">{prompt}</p> : null}
      <label>
        {props.t("secret.placeholder")}
        <input
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          data-testid="secret-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={props.t("secret.placeholder")}
        />
      </label>
    </SecureWindow>
  );
}
