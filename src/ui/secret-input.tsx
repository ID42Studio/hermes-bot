import { useState, type ComponentProps } from "react";
import type { MessageKey } from "../i18n";
import { EyeIcon } from "./icons";

/**
 * A password or key field with a button that shows what was typed. It starts
 * hidden each time it opens. `name` is the accessible name of the field: the
 * button may sit inside the same `<label>`, and its text must not join it.
 */
export function SecretInput({
  t,
  name,
  ...input
}: Omit<ComponentProps<"input">, "type" | "name" | "className"> & {
  t: (key: MessageKey) => string;
  name: string;
}) {
  const [visible, setVisible] = useState(false);
  const action = t(visible ? "secret.hideField" : "secret.showField").replace(
    "{field}",
    () => name,
  );
  return (
    <span className="secret-input">
      <input
        autoComplete="off"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        aria-label={name}
        {...input}
        type={visible ? "text" : "password"}
      />
      <button
        type="button"
        className="ghost"
        aria-label={action}
        title={action}
        // Keeps the caret, and the phone keyboard, in the field.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible(!visible)}
      >
        <EyeIcon crossed={visible} />
      </button>
    </span>
  );
}
