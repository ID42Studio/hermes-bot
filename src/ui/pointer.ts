/** Phones and tablets. A mouse or trackpad, including desktop, stays false. */
export function coarsePointer(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(hover: none) and (pointer: coarse)").matches
  );
}

export function markAndroidDevice(): void {
  if (typeof document === "undefined" || typeof navigator === "undefined") return;
  if (/Android/i.test(navigator.userAgent)) document.documentElement.classList.add("android");
  // Wide landscape still uses the phone list. A narrow desktop window does not
  // get this class; its phone layout comes from the width query alone.
  if (document.documentElement.classList.contains("android") || coarsePointer()) {
    document.documentElement.classList.add("phone-app");
  }
}

/** A rotation leaves the last tapped control focused, so the ring stays on screen. */
export function installRotationBlur(): void {
  if (typeof window === "undefined" || !coarsePointer()) return;
  const blur = () => {
    const active = document.activeElement;
    if (active instanceof HTMLButtonElement) active.blur();
  };
  window.addEventListener("orientationchange", () => {
    window.setTimeout(blur, 50);
  });
}
