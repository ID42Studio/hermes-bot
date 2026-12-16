import type { MessageKey } from "../i18n";
import { isUnencryptedRemote } from "../protocol/insecure";

/** Warns, without blocking, when the address sends the sign-in and messages in clear text. */
export function InsecureServerNote(props: {
  t: (key: MessageKey) => string;
  serverUrl: string;
  message?: MessageKey;
}) {
  if (!isUnencryptedRemote(props.serverUrl)) return null;
  return (
    <p className="notice" role="status" data-testid="insecure-server">
      {props.t(props.message ?? "onboarding.insecure")}
    </p>
  );
}
