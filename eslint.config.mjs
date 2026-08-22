import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next, plus build/test artifacts:
    ".next/**",
    ".next-authed/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    // useHabitData is a hand-written optimistic-update hook. The React
    // Compiler lint rules (memoization preservation, immutability inference)
    // assume compiler-idiomatic code; this repo does not enable the compiler.
    // Revisit these if/when next.config opts into `reactCompiler`.
    files: ["src/lib/supabase.ts"],
    rules: {
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/immutability": "off",
      "react-hooks/set-state-in-effect": "off",
    },
  },
]);

export default eslintConfig;
