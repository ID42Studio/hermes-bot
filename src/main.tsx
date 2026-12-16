import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { useAppEpoch } from "./connections";
import { App } from "./ui/App";
import { installViewportHeight } from "./ui/modal";
import { installOverlayEscape } from "./ui/overlays";
import { installRotationBlur, markAndroidDevice } from "./ui/pointer";
import "./ui/styles.css";
import { applyTheme, readTheme, watchSystemBars } from "./ui/theme";
import { installWindowFrame } from "./ui/window-frame";

installWindowFrame();
installOverlayEscape();
installViewportHeight();
markAndroidDevice();
installRotationBlur();
applyTheme(readTheme());
watchSystemBars();

/** A connection switch remounts the app, so no state of the last gateway survives. */
function Root() {
  const epoch = useAppEpoch();
  return <App key={epoch} />;
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}
