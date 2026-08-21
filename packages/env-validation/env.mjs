// Zero-dependency environment validation. Copy or import — see docs/project-contract.md §12.
// Server modules call these at first use instead of dereferencing process.env.X! directly,
// so misconfiguration fails fast with a message that names the variable.

function isFilled(value) {
  return typeof value === "string" && value.trim() !== "";
}

/** Returns the variable or throws naming it. Use for values without which the module cannot work. */
export function requireEnv(name) {
  const value = process.env[name];
  if (!isFilled(value)) {
    throw new Error(
      `[env] Missing required environment variable "${name}". ` +
        "Set it in .env.local or the deployment environment before this code runs."
    );
  }
  return value;
}

/** Returns the variable or the fallback when unset/blank. Never throws. */
export function optionalEnv(name, fallback) {
  const value = process.env[name];
  return isFilled(value) ? value : fallback;
}

/**
 * Checks a whole manifest at once: `{ NAME: "required" | "optional" }`.
 * Returns `{ missing, present }` for callers that degrade gracefully;
 * pair with assertEnv when absence should stop startup.
 */
export function envReport(manifest) {
  const missing = [];
  const present = [];
  for (const [name, kind] of Object.entries(manifest)) {
    if (kind === "required" && !isFilled(process.env[name])) missing.push(name);
    else present.push(name);
  }
  return { missing, present };
}

/** Throws listing every missing required variable in one message. */
export function assertEnv(manifest) {
  const { missing } = envReport(manifest);
  if (missing.length > 0) {
    throw new Error(`[env] Missing required environment variables: ${missing.join(", ")}`);
  }
}
