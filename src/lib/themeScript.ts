/**
 * The theme's constants, with no client boundary.
 *
 * `src/lib/theme.ts` is marked `"use client"`, and correctly so: it reads
 * localStorage and touches the document. But a Server Component cannot take
 * its values across that boundary - it renders the no-flash bootstrap into the
 * document, before the page paints, and the bootstrap has to be a constant the
 * server can put there.
 *
 * So the two constants live here, where the server can reach them, and the
 * client module imports them from here. One definition, so the key and the
 * script that reads it cannot drift apart.
 */

/** Where the theme preference is kept, on this device. */
export const THEME_STORAGE_KEY = "habit-theme";

/**
 * The no-flash bootstrap, run as an inline script before the page paints. Kept
 * as a self-contained string because it must execute with no module graph and
 * no hydration - anything that waited for React would show a light flash to
 * every dark-mode visitor.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem(${JSON.stringify(
  THEME_STORAGE_KEY,
)});var d=p?p==="dark":window.matchMedia("(prefers-color-scheme: dark)").matches;document.documentElement.classList.toggle("dark",d);document.documentElement.style.colorScheme=d?"dark":"light";}catch(e){}})();`;
