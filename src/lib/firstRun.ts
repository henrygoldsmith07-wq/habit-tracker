/**
 * One-time first-run flags. They are local to the browser, but they belong to
 * the account that saw them: a different account on the same device must see
 * the primers again. Kept here so the local-footprint wipe can reach them
 * without importing a component.
 */
export const ONBOARDING_SEEN_KEY = "habit-onboarded-v1";
export const EARLY_WEEKS_SEEN_KEY = "habit-early-weeks-v1";
