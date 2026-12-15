import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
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

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
