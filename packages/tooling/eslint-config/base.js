import js from "@eslint/js";
import eslintConfigPrettier from "eslint-config-prettier";
import turboPlugin from "eslint-plugin-turbo";
import tseslint from "typescript-eslint";
import onlyWarn from "eslint-plugin-only-warn";
import { compatibilityBoundaryGuard } from "./compatibility-guard.js";
import { privateServerBoundaryGuard } from "./private-server-guard.js";

/**
 * A shared ESLint configuration for the repository.
 *
 * @type {import("eslint").Linter.Config[]}
 * */
export const config = [
  js.configs.recommended,
  eslintConfigPrettier,
  ...tseslint.configs.recommended,
  compatibilityBoundaryGuard(),
  privateServerBoundaryGuard(),
  {
    plugins: {
      turbo: turboPlugin,
    },
    rules: {
      // `import.meta.env.DEV` / `.PROD` / `.MODE` / `.SSR` / `.BASE_URL` are Vite
      // compile-time constants, not process environment variables: the rule cannot
      // tell the two apart. Declaring them in `turbo.json#globalEnv` instead would
      // be a lie with teeth: turbo would fold `process.env.DEV` into every cache
      // key, so a stray `DEV=1` in someone's shell would invalidate the whole
      // repository's cache. Real env vars still go to `globalEnv`.
      "turbo/no-undeclared-env-vars": [
        "warn",
        { allowList: ["^(DEV|PROD|MODE|SSR|BASE_URL)$"] },
      ],
      // Allow intentionally-unused parameters/vars/caught errors via the
      // `_` prefix convention. Used heavily for abstract-method overrides
      // and discarded destructured values.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // Tests favour fixture flexibility over strict typing: `any` is fine
    // for shaping mock data and asserting structural matches.
    files: ["**/__tests__/**", "**/*.test.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
  {
    plugins: {
      onlyWarn,
    },
  },
  {
    ignores: ["dist/**"],
  },
];
