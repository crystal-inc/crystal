import pluginReactHooks from "eslint-plugin-react-hooks";
import pluginReact from "eslint-plugin-react";
import globals from "globals";
import { config as baseConfig } from "./base.js";

/**
 * A custom ESLint configuration for libraries that use React.
 *
 * @type {import("eslint").Linter.Config[]} */
export const config = [
  // `baseConfig` already spreads `js.configs.recommended`, `eslintConfigPrettier`
  // and `tseslint.configs.recommended`, and then overrides some of what they set —
  // notably turning `no-explicit-any` OFF inside tests. Re-spreading any of the
  // three here would land AFTER those overrides and silently undo them, which is
  // exactly what used to happen: `@repo/product` carried 57 `no-explicit-any`
  // warnings in test files that base had already exempted.
  ...baseConfig,
  pluginReact.configs.flat.recommended,
  {
    languageOptions: {
      ...pluginReact.configs.flat.recommended.languageOptions,
      globals: {
        ...globals.serviceworker,
        ...globals.browser,
      },
    },
  },
  {
    plugins: {
      "react-hooks": pluginReactHooks,
    },
    settings: { react: { version: "detect" } },
    rules: {
      ...pluginReactHooks.configs.recommended.rules,
      // React scope no longer necessary with new JSX transform.
      "react/react-in-jsx-scope": "off",
    },
  },
];
