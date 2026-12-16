import { useAppEpoch } from "../gateways";
import { App } from "./App";

/** A gateway switch remounts the app, so no state of the last gateway survives. */
export function Root() {
  const epoch = useAppEpoch();
  return <App key={epoch} />;
}
