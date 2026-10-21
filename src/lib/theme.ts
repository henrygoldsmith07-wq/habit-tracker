"use client";

/**
 * Theme preference: light, dark, or follow the OS.
 *
 * The design tokens already flip themselves on `.dark` (see le-studio.css), so
 * the only thing missing has ever been *setting* it. This owns that: a stored
 * preference, an OS default, and an inline bootstrap that runs before paint so
 * a saved choice never flashes the wrong colours on load.
 *
 * The preference is a device concern, not account state — it lives in
 * localStorage, which keeps sign-in and the app shell in sync without a
 * round-trip, and means the choice survives before the session is known.
 */

export type ThemePreference = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "habit-theme";

/**
 * Fired whenever the preference changes, so anything that renders it can
 * re-read it without mounting a mirror-effect of its own.
 */
export const THEME_CHANGE_EVENT = "habit-theme-change";

export function readThemePreference(): ThemePreference {
  try {
    const value = globalThis.localStorage?.getItem(THEME_STORAGE_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Blocked storage falls through to the OS default.
  }
  return "system";
}

function systemPrefersDark(): boolean {
  try {
    return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  } catch {
    return false;
  }
}

/** The concrete appearance a preference resolves to under the current OS setting. */
export function resolveDark(preference: ThemePreference): boolean {
  return preference === "system" ? systemPrefersDark() : preference === "dark";
}

/** Applies a resolved appearance to the document element. */
export function applyTheme(preference: ThemePreference): void {
  const dark = resolveDark(preference);
  const root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.colorScheme = dark ? "dark" : "light";
}

/** Persists a preference (or clears it for "system") and applies it now. */
export function setTheme(preference: ThemePreference): void {
  try {
    if (preference === "system") globalThis.localStorage?.removeItem(THEME_STORAGE_KEY);
    else globalThis.localStorage?.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Blocked storage cannot persist the choice; applying it for this session
    // still happens below.
  }
  applyTheme(preference);
  // Announce the change in this tab too — `storage` events only fire in other
  // windows, and the UI that renders the preference needs to see it now.
  try {
    globalThis.dispatchEvent?.(new Event(THEME_CHANGE_EVENT));
  } catch {
    // Nothing to tell in a non-DOM environment; applying already happened.
  }
}

/**
 * The no-flash bootstrap, run as an inline script before the page paints. Kept
 * as a self-contained string because it must execute with no module graph and
 * no hydration — anything that waited for React would show a light flash to
 * every dark-mode visitor.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var d=p?p==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){}})();`;
