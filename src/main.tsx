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
import { loadLocale, localeReady, readLocale } from "./i18n";
import { runSmokeIfRequested } from "./smoke";

installWindowFrame();
installImeGuard();
installOverlayEscape();
installViewportHeight();
markAndroidDevice();
installRotationBlur();
applyTheme(readTheme());
watchSystemBars();

function render(): void {
  const root = document.getElementById("root");
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <Root />
    </StrictMode>,
  );
}

// A language outside the main bundle is loaded first, so the app does not open
// in English and then change. If it cannot load, English is what shows.
const locale = readLocale();
if (localeReady(locale)) render();
else void loadLocale(locale).then(render, render);

void runSmokeIfRequested();
