import type { MessageKey } from "../i18n";
import { isUnencryptedRemote } from "../protocol/insecure";

/** Warns, without blocking, when the gateway address sends the password in clear text. */
export function InsecureServerNote(props: { t: (key: MessageKey) => string; serverUrl: string }) {
  if (!isUnencryptedRemote(props.serverUrl)) return null;
  return (
    <p className="notice" role="status" data-testid="insecure-server">
      {props.t("onboarding.insecure")}
    </p>
  );
}
