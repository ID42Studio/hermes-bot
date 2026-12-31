import { lazy, Suspense, type ComponentType } from "react";

/**
 * The large screens that are closed when the app opens. Each is its own file
 * in the build, so the first paint does not wait for it. `preloadScreens`
 * fetches them once the app is up, and opening one then shows no gap.
 */
const loadEditBot = () => import("./edit-bot");
const loadRoomActions = () => import("./room-actions");
const loadSettings = () => import("./settings");

function screen<P extends object>(load: () => Promise<{ default: ComponentType<P> }>) {
  const Screen = lazy(load) as unknown as ComponentType<P>;
  return function LazyScreen(props: P) {
    return (
      <Suspense fallback={null}>
        <Screen {...props} />
      </Suspense>
    );
  };
}

export const EditBotDialog = screen(async () => ({ default: (await loadEditBot()).EditBotDialog }));
export const RoomActions = screen(async () => ({ default: (await loadRoomActions()).RoomActions }));
export const Settings = screen(async () => ({ default: (await loadSettings()).Settings }));

export function preloadScreens(): void {
  // A failure here is not final: opening the screen loads it again.
  for (const load of [loadEditBot, loadRoomActions, loadSettings]) load().catch(() => undefined);
}

/** Development pages (#avatars and #indicators). A release build leaves them out. */
export const AvatarGallery = import.meta.env.DEV
  ? screen(async () => ({ default: (await import("./avatar-gallery")).AvatarGallery }))
  : null;
export const IndicatorGallery = import.meta.env.DEV
  ? screen(async () => ({ default: (await import("./indicator-gallery")).IndicatorGallery }))
  : null;
