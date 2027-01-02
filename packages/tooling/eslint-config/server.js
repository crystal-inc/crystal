import boundaries from 'eslint-plugin-boundaries';
import { config as base } from './base.js';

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
    files: ['src/**/*.ts'],
    // Tests import freely across layers (a route test reaches into the adapter; a
    // composition test wires the whole feature). The hexagonal rule governs
    // production code only: exclude every test surface.
    ignores: ['src/**/__tests__/**', 'src/**/*.test.ts'],
    plugins: { boundaries },
    settings: {
      // Boundaries classifies the IMPORTED file by resolving the specifier to a real
      // path. Without a resolver, extensionless `.ts` relative imports resolve to
      // "unknown" and the rule silently passes, so wire the TypeScript resolver.
      'import/resolver': {
        typescript: { alwaysTryTypes: true },
      },
      'boundaries/elements': [
        {
          type: 'domain',
          pattern: 'src/features/*/domain',
          partialMatch: false,
        },
        {
          type: 'application',
          pattern: 'src/features/*/application',
          partialMatch: false,
        },
        {
          type: 'adapters',
          pattern: 'src/features/*/adapters',
          partialMatch: false,
        },
        { type: 'platform', pattern: 'src/platform', partialMatch: false },
        { type: 'shared', pattern: 'src/shared', partialMatch: false },
        { type: 'main', pattern: 'src/main', partialMatch: false },
      ],
    },
    rules: {
      // Imports between recognized elements are disallowed unless explicitly allowed.
      // External npm packages and files outside any element are NOT governed here, so
      // domain ports may still import the type-only capture contract from
      // `@repo/api-contracts` (the deliberate boundary exception).
      // v7 syntax: `policies` with `element` entity selectors. The v6 `rules` option, flat
      // `{ type }` selectors and `mode: "full"` still load but print deprecation warnings.
      'boundaries/dependencies': [
        'error',
        {
          default: 'disallow',
          policies: [
            // domain: pure-ish layer. Reaches its own domain + cross-cutting `shared`
            // (the AppError hierarchy lives there); never application/adapters/platform/main.
            {
              from: { element: { type: 'domain' } },
              allow: { to: { element: { type: ['domain', 'shared'] } } },
            },
            {
              from: { element: { type: 'application' } },
              allow: {
                to: { element: { type: ['application', 'domain', 'shared'] } },
              },
            },
            {
              from: { element: { type: 'adapters' } },
              allow: {
                to: {
                  element: {
                    type: [
                      'adapters',
                      'application',
                      'domain',
                      'platform',
                      'shared',
                    ],
                  },
                },
              },
            },
            // platform is feature-agnostic: it knows only `platform` + `shared`. Feature routers
            // are composed in `main` and injected into the HTTP server, so platform never reaches
            // into a feature's adapters/application/domain.
            {
              from: { element: { type: 'platform' } },
              allow: { to: { element: { type: ['platform', 'shared'] } } },
            },
            {
              from: { element: { type: 'shared' } },
              allow: { to: { element: { type: ['shared'] } } },
            },
            {
              from: { element: { type: 'main' } },
              allow: {
                to: {
                  element: {
                    type: [
                      'main',
                      'adapters',
                      'application',
                      'domain',
                      'platform',
                      'shared',
                    ],
                  },
                },
              },
            },
          ],
        },
      ],
    },
  },
];

export default config;
