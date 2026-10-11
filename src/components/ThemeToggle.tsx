"use client";

/**
 * Light / dark / follow-the-OS toggle.
 *
 * Cycles through the three preferences so an explicit "system" is reachable
 * again after choosing one — otherwise the OS setting becomes unreachable.
 * Applies immediately and persists via ./theme.
 */

import { useSyncExternalStore } from "react";
import {
  readThemePreference,
  setTheme,
  THEME_CHANGE_EVENT,
  type ThemePreference,
} from "@/lib/theme";

const ORDER: ThemePreference[] = ["system", "light", "dark"];

const GLYPH: Record<ThemePreference, string> = {
  system: "◐",
  light: "☀",
  dark: "☾",
};

const NEXT_LABEL: Record<ThemePreference, string> = {
  system: "Following system theme — switch to light",
  light: "Light theme — switch to dark",
  dark: "Dark theme — follow the system",
};

const getSnapshot = (): ThemePreference => readThemePreference();

/** The server can only assume the OS default; the inline bootstrap paints the real one. */
const getServerSnapshot = (): ThemePreference => "system";

/**
 * Keeps the glyph honest without an effect. Three things can change the stored
 * preference behind React's back: this tab saving it, another tab saving it, and
 * the OS flipping between light and dark — so all three wake the snapshot.
 */
function subscribe(onStoreChange: () => void): () => void {
  const dark = globalThis.matchMedia?.("(prefers-color-scheme: dark)");
  dark?.addEventListener("change", onStoreChange);
  globalThis.addEventListener?.(THEME_CHANGE_EVENT, onStoreChange);
  globalThis.addEventListener?.("storage", onStoreChange);
  return () => {
    dark?.removeEventListener("change", onStoreChange);
    globalThis.removeEventListener?.(THEME_CHANGE_EVENT, onStoreChange);
    globalThis.removeEventListener?.("storage", onStoreChange);
  };
}

export function ThemeToggle() {
  // The preference is external state — read it from storage rather than copying
  // it into React state inside an effect, which would render twice and desync.
  // `setTheme` announces itself, so the snapshot refreshes on its own.
  const preference = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length]!;
    setTheme(next);
  };

  return (
    <button
      type="button"
      onClick={cycle}
      aria-label={NEXT_LABEL[preference]}
      title={NEXT_LABEL[preference]}
      data-theme-preference={preference}
      className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-ink2 transition-colors hover:text-ink"
    >
      <span aria-hidden="true" className="text-base leading-none">
        {GLYPH[preference]}
      </span>
    </button>
  );
}
