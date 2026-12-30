/**
 * Chinese and other input methods build a word in the field before it becomes
 * text. Enter, Escape and the arrows then belong to the candidate list: Enter
 * accepts the word and must not send the message. WebKit ends the composition
 * before that Enter, so there only the legacy keyCode 229 still marks it.
 */
function onKeyDown(event: KeyboardEvent): void {
  if (event.isComposing || event.keyCode === 229) event.stopImmediatePropagation();
}

/** Call before anything else listens for keys, so no shortcut sees these events. */
export function installImeGuard(): void {
  window.addEventListener("keydown", onKeyDown, true);
}
