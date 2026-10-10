"use client";

/**
 * Light / dark / follow-the-OS toggle.
 *
 * Cycles through the three preferences so an explicit "system" is reachable
 * again after choosing one — otherwise the OS setting becomes unreachable.
 * Applies immediately and persists via ./theme.
 */

import { useEffect, useState } from "react";
import {
  applyTheme,
  readThemePreference,
  setTheme,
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

export function ThemeToggle() {
  const [preference, setPreference] = useState<ThemePreference>("system");

  // Read the stored preference after mount so the server-rendered markup and
  // the first client render agree (the inline bootstrap already did the visual
  // flip; this only syncs which icon is showing).
  useEffect(() => {
    setPreference(readThemePreference());
  }, []);

  const cycle = () => {
    const next = ORDER[(ORDER.indexOf(preference) + 1) % ORDER.length]!;
    setTheme(next);
    setPreference(next);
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
