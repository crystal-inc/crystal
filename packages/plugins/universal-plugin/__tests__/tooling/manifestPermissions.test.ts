import { describe, expect, it } from 'vitest';
import type { PermissionName, PluginManifest } from '@crystal/plugin-runtime';
import {
  projectHostManifest,
  type BuildHost,
  type FigmaProjectionOptions,
} from '../../src/tooling/manifestProjection';

/**
 * A permission this runtime does not define, in a manifest whose TYPE says every
 * entry is one it does.
 *
 * `projectHostManifest` is exported tooling: the manifest reaching it comes from
 * a plugin author's build script, which is where a `manifest.json` gets
 * `JSON.parse`d and handed over. `parsePluginManifest` — the only thing that
 * checks `permissions` against `PERMISSION_NAMES` — is nowhere on that path, so
 * `readonly PermissionName[]` was a claim about the data rather than a fact.
 *
 * Ungated, an author's typo landed one of two ways:
 *
 * - An ORDINARY unknown word missed `PENPOT_PERMISSIONS` and left `undefined`,
 *   so the projection died on `undefined.length` — a `TypeError` out of a build
 *   tool, its message about our internals rather than about their manifest.
 * - A word naming a member of `Object.prototype` was quieter and worse.
 *   `"toString"` resolved to a `Function` whose `.length` is 0, which is the
 *   table's own encoding of "the host grants this implicitly", so the build
 *   REPORTED SUCCESS and claimed Penpot implicitly grants a permission that does
 *   not exist. Figma never indexes the table, so it reported every unknown word
 *   as `host-implicit` without even a crash to notice.
 */
const UNKNOWN_PERMISSIONS = [
  'constructor',
  'toString',
  'hasOwnProperty',
  '__proto__',
  'filesystem',
] as const;

const HOSTS: readonly BuildHost[] = ['figma', 'penpot'];

const figma = (): FigmaProjectionOptions => ({
  pluginId: '123456789012345678',
  pluginIdStatus: 'registered',
  distribution: 'development',
});

/** A manifest that is entirely well-formed apart from the one word under test. */
const manifestDeclaring = (permissions: readonly string[]): PluginManifest => ({
  manifestVersion: 1,
  id: 'golden.universal',
  name: 'Golden universal plugin',
  version: '1.0.0',
  dialect: 'universal',
  main: { path: 'main.js' },
  permissions: permissions as readonly PermissionName[],
});

describe('a manifest declaring a permission this runtime does not define', () => {
  for (const host of HOSTS) {
    it(`[${host}] refuses the projection and names the permission`, () => {
      for (const permission of UNKNOWN_PERMISSIONS) {
        const projection = projectHostManifest(host, manifestDeclaring([permission]), {
          description: 'Unknown permission fixture',
          figma: figma(),
        });

        expect(projection.ok, `"${permission}" was projected`).toBe(false);
        expect(projection.report.status).toBe('unavailable');
        // Never a partial claim: reporting the words we did recognise would
        // imply the rest were considered and found unavailable.
        expect(projection.report.permissionProjection).toEqual([]);
        expect(projection.report.losses).toEqual([
          {
            kind: 'UnknownPermissionDeclared',
            field: 'permissions',
            detail: expect.stringContaining(JSON.stringify(permission)) as string,
          },
        ]);
      }
    });

    it(`[${host}] refuses even when the manifest's other permissions are all real`, () => {
      const projection = projectHostManifest(
        host,
        manifestDeclaring(['document.read', 'toString', 'clientStorage']),
        { description: 'Unknown permission fixture', figma: figma() },
      );

      expect(projection.ok).toBe(false);
      // The real ones are NOT reported as projected — the manifest was not read.
      expect(projection.report.permissionProjection).toEqual([]);
      expect(projection.report.losses[0]?.detail).toContain('"toString"');
    });

    it(`[${host}] names every unknown permission, not just the first`, () => {
      const projection = projectHostManifest(
        host,
        manifestDeclaring(['constructor', 'document.read', 'filesystem']),
        { description: 'Unknown permission fixture', figma: figma() },
      );

      const detail = projection.report.losses[0]?.detail ?? '';
      expect(detail).toContain('"constructor"');
      expect(detail).toContain('"filesystem"');
      expect(detail).not.toContain('"document.read"');
    });
  }
});

/**
 * The gate must refuse the word and nothing else. Every permission the runtime
 * defines still has to project, or a build tool would start refusing the
 * manifests it exists to build.
 */
describe('the gate did not close a door that was open', () => {
  for (const host of HOSTS) {
    it(`[${host}] still projects every permission the runtime defines`, () => {
      // `network` is excluded because it carries its own documented refusals —
      // an exact-origin policy Penpot cannot enforce, and a Figma reasoning
      // requirement — which the existing projection suite already covers.
      const projection = projectHostManifest(
        host,
        manifestDeclaring([
          'document.read',
          'document.write',
          'variables.read',
          'variables.write',
          'pluginData.private',
          'pluginData.shared',
          'clientStorage',
          'ui',
          'export',
          'viewport',
          'fonts',
          'images',
          'notifications',
          'events',
        ]),
        { description: 'Every permission fixture', figma: figma() },
      );

      expect(projection.ok).toBe(true);
      expect(projection.report.losses).toEqual([]);
      expect(projection.report.permissionProjection).toHaveLength(14);
    });
  }
});
