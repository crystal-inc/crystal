import boundaries from "eslint-plugin-boundaries";
import { config as base } from "./base.js";

/**
 * Server (backend) ESLint config: the shared base + hexagonal dependency-rule
 * enforcement via eslint-plugin-boundaries, for apps/packages that follow the
 * `features/<name>/{domain,application,adapters}` + `platform` / `shared` / `main`
 * layering. Consume from a backend package's eslint.config.js with:
 *   export { config as default } from "@repo/eslint-config/server";
 *
 * @type {import("eslint").Linter.Config[]}
 */
export const config = [
  ...base,
  {
    files: ["src/**/*.ts"],
    // Tests import freely across layers (a route test reaches into the adapter; a
    // composition test wires the whole feature). The hexagonal rule governs
    // production code only — exclude every test surface.
    ignores: ["src/**/__tests__/**", "src/**/*.test.ts"],
    plugins: { boundaries },
    settings: {
      // Boundaries classifies the IMPORTED file by resolving the specifier to a real
      // path. Without a resolver, extensionless `.ts` relative imports resolve to
      // "unknown" and the rule silently passes — so wire the TypeScript resolver.
      "import/resolver": {
        typescript: { alwaysTryTypes: true },
      },
      "boundaries/elements": [
        { type: "domain", pattern: "src/features/*/domain/**", mode: "full" },
        { type: "application", pattern: "src/features/*/application/**", mode: "full" },
        { type: "adapters", pattern: "src/features/*/adapters/**", mode: "full" },
        { type: "platform", pattern: "src/platform/**", mode: "full" },
        { type: "shared", pattern: "src/shared/**", mode: "full" },
        { type: "main", pattern: "src/main/**", mode: "full" },
      ],
    },
    rules: {
      // Imports between recognized elements are disallowed unless explicitly allowed.
      // External npm packages and files outside any element are NOT governed here, so
      // domain ports may still import the type-only capture contract from
      // `@repo/api-contracts` (the deliberate boundary exception).
      // v6 rule name + object-selector syntax (element-types/array-selectors are deprecated).
      "boundaries/dependencies": [
        "error",
        {
          default: "disallow",
          rules: [
            // domain: pure-ish layer. Reaches its own domain + cross-cutting `shared`
            // (the AppError hierarchy lives there); never application/adapters/platform/main.
            { from: { type: "domain" }, allow: { to: { type: ["domain", "shared"] } } },
            { from: { type: "application" }, allow: { to: { type: ["application", "domain", "shared"] } } },
            {
              from: { type: "adapters" },
              allow: { to: { type: ["adapters", "application", "domain", "platform", "shared"] } },
            },
            // platform may reference an adapter (the HTTP server mounts a feature's inbound
            // router). Pragmatic allowance; could be tightened by composing routers in `main`
            // and passing them into the server.
            {
              from: { type: "platform" },
              allow: { to: { type: ["platform", "adapters", "application", "domain", "shared"] } },
            },
            { from: { type: "shared" }, allow: { to: { type: ["shared"] } } },
            {
              from: { type: "main" },
              allow: { to: { type: ["main", "adapters", "application", "domain", "platform", "shared"] } },
            },
          ],
        },
      ],
    },
  },
];

export default config;
