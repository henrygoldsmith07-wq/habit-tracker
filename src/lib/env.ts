/**
 * Fail-fast environment access for server-side modules.
 *
 * Wraps the vendored @ruflo/env-validation helpers so a misconfiguration
 * crashes with an error naming the variable, instead of `undefined!` flowing
 * into Supabase and failing somewhere cryptic. Client code keeps its boolean
 * isSupabaseConfigured gate (the UI degrades to SetupNotice rather than
 * throwing), so only server entry points go through here.
 */
import { requireEnv } from "../../packages/env-validation/env.mjs";

export function supabaseEnv(): { url: string; anonKey: string } {
  return {
    url: requireEnv("NEXT_PUBLIC_SUPABASE_URL"),
    anonKey: requireEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  };
}
