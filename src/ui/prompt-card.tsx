import { useEffect, useRef, useState } from "react";
import {
  clarifyAnswer,
  clarifyCancel,
  clarifyQuestions,
  clarifySubmit,
  clarifyText,
  type ShownPrompt,
} from "../chat/clarify";
import { approvalChoices, approvalJobs, declinedValue, isVaultRequest } from "../chat/native";
import type { MessageKey } from "../i18n";
import { SecurePrompt } from "./secure-prompt";
import { SecretInput } from "./secret-input";

export function PromptCard(props: {
  t: (key: MessageKey) => string;
  prompt: ShownPrompt;
  onAnswer: (id: string | number, result: unknown) => void;
  onAck?: (id: string | number) => void;
}) {
  const request = props.prompt.request;
  const params = request.params;
  const acked = useRef(false);
  useEffect(() => {
    if (acked.current) return;
    if (request.method !== "approval" || props.prompt.status !== "open") return;
    acked.current = true;
    props.onAck?.(request.id);
  }, [props.onAck, props.prompt.status, request.id, request.method]);

  if (request.method === "secret" || isVaultRequest(request.method)) {
    return <SecurePrompt {...props} />;
  }
  if (request.method === "sudo") {
    return <SudoCard {...props} />;
  }
  if (request.method === "approval") {
    const choices = approvalChoices(params.choices);
    const jobs = approvalJobs(params.jobs);
    return (
      <article className="prompt" data-testid="approval">
        <h3>{props.t("approval.title")}</h3>
        {typeof params.command === "string" && params.command ? (
          <code>{params.command}</code>
        ) : null}
        {typeof params.description === "string" ? <p>{params.description}</p> : null}
        {jobs.length > 0 ? (
          <ul>
            {jobs.map((job) => (
              <li key={job}>{job}</li>
            ))}
          </ul>
        ) : null}
        <div className="prompt-actions">
          {choices.map((choice) => (
            <button
              key={choice}
              type="button"
              className={
                choice === "once" ? "primary" : choice === "deny" ? "quiet danger-text" : "quiet"
              }
              data-choice={choice}
              onClick={() => props.onAnswer(request.id, { choice })}
            >
              {choiceLabel(props.t, choice)}
            </button>
          ))}
        </div>
      </article>
    );
  }
  return <ClarifyCard {...props} />;
}

function SudoCard(props: {
  t: (key: MessageKey) => string;
  prompt: ShownPrompt;
  onAnswer: (id: string | number, result: unknown) => void;
}) {
  const [text, setText] = useState("");
  const request = props.prompt.request;
  const params = request.params;
  return (
    <article className="prompt" data-testid="sudo">
      <h3>{props.t("sudo.title")}</h3>
      {typeof params.prompt === "string" ? <p>{params.prompt}</p> : null}
      {typeof params.description === "string" ? <p>{params.description}</p> : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          props.onAnswer(request.id, { value: text });
        }}
      >
        <SecretInput
          t={props.t}
          name={props.t("sudo.placeholder")}
          data-testid="sudo-input"
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={props.t("sudo.placeholder")}
        />
        <div className="prompt-actions">
          <button className="primary" type="submit">
            {props.t("secret.send")}
          </button>
          <button
            type="button"
            className="quiet"
            onClick={() => props.onAnswer(request.id, declinedValue())}
          >
            {props.t("secret.decline")}
          </button>
        </div>
      </form>
    </article>
  );
}

function ClarifyCard(props: {
  t: (key: MessageKey) => string;
  prompt: ShownPrompt;
  onAnswer: (id: string | number, result: unknown) => void;
}) {
  const request = props.prompt.request;
  const questions = clarifyQuestions(request.params);
  const locked = props.prompt.locked;
  const closed = props.prompt.status !== "open";
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [other, setOther] = useState<Record<string, string>>({});
  const testId =
    props.prompt.status === "expired"
      ? "clarify-expired"
      : props.prompt.status === "answered"
        ? "clarify-answered"
        : "clarify";

  const choose = (qid: string, label: string, multi: boolean) => {
    if (closed || qid in locked) return;
    const current = picked[qid] ?? [];
    const next = multi
      ? current.includes(label)
        ? current.filter((item) => item !== label)
        : [...current, label]
      : [label];
    setPicked((prev) => ({ ...prev, [qid]: next }));
    // One answer per question here: the pick replaces what was typed.
    if (!multi) setOther((prev) => ({ ...prev, [qid]: "" }));
    // With more questions on the card, nothing leaves before Submit: the gateway
    // closes the whole set at the last answer it gets.
    if (!multi && questions.length === 1) {
      props.onAnswer(request.id, clarifySubmit({ [qid]: label }));
    }
  };

  const submit = () => {
    const answers: Record<string, string | null> = {};
    for (const question of questions) {
      if (question.qid in locked) {
        answers[question.qid] = locked[question.qid] ?? null;
        continue;
      }
      answers[question.qid] = clarifyAnswer(
        picked[question.qid] ?? [],
        other[question.qid] ?? "",
        question.multi,
      );
    }
    props.onAnswer(request.id, clarifySubmit(answers));
  };

  return (
    <article className="prompt" data-testid={testId}>
      <h3>{props.t("clarify.title")}</h3>
      {props.prompt.status === "expired" ? (
        <p className="prompt-note">{props.t("clarify.expired")}</p>
      ) : null}
      {props.prompt.status === "answered" ? (
        <p className="prompt-note">{props.t("clarify.answered")}</p>
      ) : null}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!closed) submit();
        }}
      >
        {questions.map((question) => {
          const frozen = closed || question.qid in locked;
          const saved = clarifyText(locked[question.qid], question.multi);
          return (
            <fieldset key={question.qid} disabled={frozen}>
              <legend>{question.question}</legend>
              {frozen ? (
                saved.trim() ? (
                  <p>{saved}</p>
                ) : (
                  <p className="prompt-note">{props.t("clarify.noAnswer")}</p>
                )
              ) : (
                <>
                  {question.multi ? <p className="hint">{props.t("clarify.multi")}</p> : null}
                  {question.choices.length > 0 ? (
                    <div className="prompt-choices">
                      {question.choices.map((choice) => {
                        const on = (picked[question.qid] ?? []).includes(choice);
                        return (
                          <button
                            key={choice}
                            type="button"
                            className={on ? "quiet choice on" : "quiet choice"}
                            aria-pressed={on}
                            onClick={() => choose(question.qid, choice, question.multi)}
                          >
                            {question.multi ? <i aria-hidden="true" /> : null}
                            {choice}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                  <input
                    type="text"
                    value={other[question.qid] ?? ""}
                    placeholder={props.t("clarify.other")}
                    aria-label={props.t("clarify.other")}
                    onChange={(event) => {
                      const text = event.target.value;
                      setOther((prev) => ({ ...prev, [question.qid]: text }));
                      if (!question.multi && text.trim())
                        setPicked((prev) => ({ ...prev, [question.qid]: [] }));
                    }}
                  />
                </>
              )}
            </fieldset>
          );
        })}
        {closed ? null : (
          <div className="prompt-actions">
            <button className="primary" type="submit">
              {props.t("clarify.submit")}
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => props.onAnswer(request.id, clarifyCancel())}
            >
              {props.t("clarify.skip")}
            </button>
          </div>
        )}
      </form>
    </article>
  );
}

function choiceLabel(t: (key: MessageKey) => string, choice: string): string {
  if (choice === "once") return t("approval.once");
  if (choice === "always") return t("approval.always");
  if (choice === "deny") return t("approval.deny");
  if (choice === "session") return t("approval.session");
  return choice;
}
