import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./ui/root";
import { installViewportHeight } from "./ui/modal";
import { installImeGuard } from "./ui/ime";
import { installOverlayEscape } from "./ui/overlays";
import { installRotationBlur, markAndroidDevice } from "./ui/pointer";
import "./ui/styles.css";
import { applyTheme, readTheme, watchSystemBars } from "./ui/theme";
import { installWindowFrame } from "./ui/window-frame";
import { runSmokeIfRequested } from "./smoke";

installWindowFrame();
installImeGuard();
installOverlayEscape();
installViewportHeight();
markAndroidDevice();
installRotationBlur();
applyTheme(readTheme());
watchSystemBars();

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}

void runSmokeIfRequested();
