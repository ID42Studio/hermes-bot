/**
 * @vitest-environment happy-dom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ShownPrompt } from "../chat/clarify";
import { translate, type MessageKey } from "../i18n";
import { PromptCard } from "./prompt-card";
import { resetOverlayState } from "./overlays";

Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const answers: unknown[] = [];

function shown(method: string, params: Record<string, unknown> = {}): ShownPrompt {
  return { request: { id: "req-1", method, params }, status: "open", locked: {} };
}

function tOf(locale: "en" | "pt-BR") {
  return (key: MessageKey) => translate(locale, key);
}

async function type(node: HTMLElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(node, value);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(node: HTMLElement) {
  await act(async () => {
    node.click();
  });
}

function field(testId: string): HTMLInputElement {
  const node = document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
  if (!node) throw new Error(`missing [data-testid="${testId}"]`);
  return node;
}

function buttonNamed(label: string): HTMLButtonElement {
  const node = [...document.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!(node instanceof HTMLButtonElement)) throw new Error(`missing button ${label}`);
  return node;
}

describe("secure prompt windows", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    answers.length = 0;
    resetOverlayState();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = "";
    resetOverlayState();
  });

  async function render(prompt: ShownPrompt, locale: "en" | "pt-BR" = "en") {
    // A fresh mount: the window answers once, and the ref must not carry over.
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(
        <PromptCard
          t={tOf(locale)}
          prompt={prompt}
          onAnswer={(_id, result) => {
            answers.push(result);
          }}
        />,
      );
    });
  }

  it("saves a login as identifier and password JSON, and a refusal is an empty value", async () => {
    await render(shown("vault.save_login", { origin: "http://127.0.0.1:9", site: "notes" }));
    expect(document.body.textContent).toContain("notes");
    expect(document.body.textContent).toContain("http://127.0.0.1:9");
    expect(field("vault-save-identifier").type).toBe("text");
    expect(field("vault-save-identifier").autocomplete).toBe("username");
    expect(field("vault-save-password").type).toBe("password");
    const submit = field("vault-save-password").form?.querySelector(
      "[data-testid=vault-save-submit]",
    );
    if (!(submit instanceof HTMLButtonElement)) throw new Error("missing save");
    expect(submit.disabled).toBe(true);

    await type(field("vault-save-identifier"), "ada@example.test");
    expect(submit.disabled).toBe(true);
    await type(field("vault-save-password"), "fixture-pw");
    expect(submit.disabled).toBe(false);
    expect(document.body.textContent).not.toContain("fixture-pw");
    await click(submit);

    expect(answers).toEqual([
      { value: JSON.stringify({ identifier: "ada@example.test", password: "fixture-pw" }) },
    ]);
    expect(JSON.parse((answers[0] as { value: string }).value)).toEqual({
      identifier: "ada@example.test",
      password: "fixture-pw",
    });

    answers.length = 0;
    await render(shown("vault.save_login", { origin: "http://127.0.0.1:9", site: "notes" }));
    await type(field("vault-save-password"), "fixture-pw");
    await click(buttonNamed("Don't save"));
    expect(answers).toEqual([{ value: "" }]);
    expect(JSON.stringify(answers)).not.toContain("fixture-pw");

    answers.length = 0;
    await render(shown("vault.save_login", { site: "notes" }), "pt-BR");
    expect(document.body.textContent).toContain("Salvar este acesso");
    await type(field("vault-save-password"), "fixture-pw");
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(answers).toEqual([{ value: "" }]);
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(answers).toHaveLength(1);
    expect(document.body.textContent).not.toContain("fixture-pw");
  });

  it("unlocks with a masked master password, or keeps the manager locked", async () => {
    await render(shown("vault.unlock_prompt", { backend: "notes", display_name: "Notes" }));
    expect(document.body.textContent).toContain("Unlock Notes");
    expect(field("vault-unlock-password").type).toBe("password");
    await click(buttonNamed("Keep locked"));
    expect(answers).toEqual([{ value: "" }]);

    answers.length = 0;
    await render(shown("vault.unlock_prompt", { backend: "notes", display_name: "Notes" }));
    await type(field("vault-unlock-password"), "fixture-master");
    expect(document.body.textContent).not.toContain("fixture-master");
    await click(field("vault-unlock-password").form!.querySelector("button.primary")!);
    expect(answers).toEqual([{ value: "fixture-master" }]);
  });

  it("sends a verification code without echoing it into the window text", async () => {
    await render(shown("vault.code", { site: "notes", hint: "Code from the sign-in message." }));
    expect(document.body.textContent).toContain("Code from the sign-in message.");
    expect(field("vault-code-input").type).toBe("password");
    await type(field("vault-code-input"), " 123456 ");
    expect(document.body.textContent).not.toContain("123456");
    await click(field("vault-code-input").form!.querySelector("[data-testid=vault-code-submit]")!);
    expect(answers).toEqual([{ value: "123456" }]);
  });

  it("shows the secret's environment variable in a window and keeps sudo inline", async () => {
    await render(shown("secret", { env_var: "SERVICE_TOKEN", prompt: "Enter the service token." }));
    expect(document.querySelector("[data-testid=secret]")?.getAttribute("role")).toBe("dialog");
    expect(document.querySelector("[data-testid=secret-env]")?.textContent).toBe("SERVICE_TOKEN");
    expect(document.body.textContent).toContain("Enter the service token.");
    expect(field("secret-input").type).toBe("password");
    await type(field("secret-input"), "fixture-token");
    expect(document.body.textContent).not.toContain("fixture-token");
    await click(buttonNamed("Send"));
    expect(answers).toEqual([{ value: "fixture-token" }]);

    answers.length = 0;
    await render(shown("secret", { env_var: "SERVICE_TOKEN", prompt: "Enter the service token." }));
    await click(document.querySelector<HTMLButtonElement>(".modal-close")!);
    expect(answers).toEqual([{ value: "" }]);

    await render(shown("sudo", { prompt: "sudo password." }));
    const card = host.querySelector("[data-testid=sudo]");
    expect(card?.tagName).toBe("ARTICLE");
    expect(document.querySelector("[role=dialog]")).toBeNull();
    expect(field("sudo-input").type).toBe("password");
    await type(field("sudo-input"), "fixture-sudo");
    await click(buttonNamed("Send"));
    expect(answers.at(-1)).toEqual({ value: "fixture-sudo" });

    await render(shown("approval", { command: "echo approved", description: "Run a command." }));
    expect(host.querySelector("[data-testid=approval]")).not.toBeNull();
  });

  const questions = [
    { qid: "tone", question: "Which tone?", choices: ["Direct", "Warm"], multi_select: false },
    {
      qid: "sections",
      question: "Which sections?",
      choices: ["Services, prices", "Process", "Team"],
      multi_select: true,
    },
    { qid: "when", question: "Deadline?", choices: null, multi_select: false },
  ];

  it("sends nothing until Submit when the card has several questions", async () => {
    await render(shown("clarify", { questions }));
    await click(buttonNamed("Warm"));
    await click(buttonNamed("Services, prices"));
    await click(buttonNamed("Team"));
    const typed = [...host.querySelectorAll<HTMLInputElement>("input")];
    await type(typed[2]!, "Friday");
    expect(answers).toEqual([]);
    await click(buttonNamed("Submit"));
    expect(answers).toEqual([
      {
        answers: { tone: "Warm", sections: '["Services, prices","Team"]', when: "Friday" },
        outcome: "submitted",
      },
    ]);
  });

  it("keeps one answer for a single choice, picked or typed", async () => {
    await render(shown("clarify", { questions }));
    const other = host.querySelector("input")!;
    await type(other, "Formal");
    await click(buttonNamed("Direct"));
    expect(other.value).toBe("");
    await type(other, "Playful");
    expect(buttonNamed("Direct").getAttribute("aria-pressed")).toBe("false");
    await click(buttonNamed("Submit"));
    expect(answers).toMatchObject([{ answers: { tone: "Playful", sections: null, when: null } }]);
  });

  it("answers a lone single choice at once, and a lone multiple choice on Submit", async () => {
    await render(shown("clarify", { questions: [questions[0]] }));
    await click(buttonNamed("Direct"));
    expect(answers).toEqual([{ answers: { tone: "Direct" }, outcome: "submitted" }]);

    answers.length = 0;
    await render(shown("clarify", { questions: [questions[1]] }));
    await click(buttonNamed("Team"));
    expect(answers).toEqual([]);
    await click(buttonNamed("Submit"));
    expect(answers).toMatchObject([{ answers: { sections: '["Team"]' } }]);
    await render({
      ...shown("clarify", { questions: [questions[1]] }),
      status: "answered",
      locked: { sections: '["Services, prices","Team"]' },
    });
    expect(host.textContent).toContain("Services, prices · Team");
  });

  it("offers only the choices the gateway takes and lists the tasks of a schedule approval", async () => {
    await render(
      shown("approval", {
        choices: ["once", "deny"],
        jobs: [{ index: 1, name: "Backup", summary: "every Sunday" }],
      }),
    );
    const offered = [...host.querySelectorAll<HTMLElement>("[data-choice]")];
    expect(offered.map((node) => node.dataset.choice)).toEqual(["once", "deny"]);
    expect(host.querySelector("li")?.textContent).toBe("Backup: every Sunday");
  });
});
