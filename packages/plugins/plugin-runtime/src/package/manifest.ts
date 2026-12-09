import { z } from 'zod';

import { PERMISSION_NAMES } from '../permissions/types';
import type {
  PluginManifest,
  PluginPackageError,
  PluginPackageLimits,
} from './types';
import { PLUGIN_ID_PATTERN } from '../pluginData/contract';
import { parseExactNetworkOrigin } from '../network/originPolicy';

const semver =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const sha256 = /^[a-f0-9]{64}$/;

const entrypointSchema = z.object({ path: z.string().min(1) }).strict();

const manifestSchema = z
  .object({
    manifestVersion: z.literal(1),
    id: z.string().regex(PLUGIN_ID_PATTERN),
    name: z.string().trim().min(1).max(128),
    version: z.string().regex(semver),
    dialect: z.enum(['universal', 'figma', 'penpot']),
    main: entrypointSchema,
    ui: entrypointSchema.optional(),
    permissions: z.array(z.enum(PERMISSION_NAMES)).max(PERMISSION_NAMES.length),
    network: z
      .object({ allowedOrigins: z.array(z.string().min(1)).max(64) })
      .strict()
      .optional(),
    integrity: z
      .object({
        algorithm: z.literal('sha256'),
        files: z.record(z.string(), z.string().regex(sha256)),
      })
      .strict()
      .optional(),
  })
  .strict();

const decoder = new TextDecoder('utf-8', { fatal: true });
const encoder = new TextEncoder();

function validateEntrypointPath(
  path: string,
  limits: PluginPackageLimits,
): string | undefined {
  if (
    path.startsWith('/') ||
    path.startsWith('\\') ||
    path.includes('\\') ||
    path.includes('\0')
  ) {
    return 'entrypoint paths must be relative POSIX paths';
  }
  const segments = path.split('/');
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === '.' || segment === '..',
    )
  ) {
    return 'entrypoint paths must be normalized';
  }
  if (
    encoder.encode(path).length > limits.maxPathBytes ||
    segments.length > limits.maxPathDepth
  ) {
    return 'entrypoint path exceeds package limits';
  }
  if (path !== path.normalize('NFC'))
    return 'entrypoint paths must use Unicode NFC normalization';
  return undefined;
}

function validateExactOrigin(value: string): boolean {
  return parseExactNetworkOrigin(value).ok;
}

export function parsePluginManifest(
  bytes: Uint8Array,
  limits: PluginPackageLimits,
):
  | { readonly ok: true; readonly manifest: PluginManifest }
  | { readonly ok: false; readonly error: PluginPackageError } {
  if (bytes.length > limits.maxManifestBytes) {
    return {
      ok: false,
      error: {
        kind: 'LimitExceeded',
        limit: 'manifestBytes',
        entry: '/manifest.json',
      },
    };
  }

  let json: unknown;
  try {
    json = JSON.parse(decoder.decode(bytes));
  } catch {
    return {
      ok: false,
      error: {
        kind: 'InvalidManifest',
        issues: Object.freeze(['manifest must be valid UTF-8 JSON']),
      },
    };
  }

  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      error: {
        kind: 'InvalidManifest',
        issues: Object.freeze(
          parsed.error.issues.map(
            (issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`,
          ),
        ),
      },
    };
  }

  const pathIssues = [
    validateEntrypointPath(parsed.data.main.path, limits),
    parsed.data.ui
      ? validateEntrypointPath(parsed.data.ui.path, limits)
      : undefined,
  ].filter((issue): issue is string => issue !== undefined);
  if (parsed.data.ui?.path === parsed.data.main.path)
    pathIssues.push('main and UI entrypoints must be different files');
  const origins = parsed.data.network?.allowedOrigins ?? [];
  if (
    new Set(origins).size !== origins.length ||
    origins.some((origin) => !validateExactOrigin(origin))
  ) {
    pathIssues.push(
      'network.allowedOrigins must contain unique canonical HTTPS origins',
    );
  }
  if (
    new Set(parsed.data.permissions).size !== parsed.data.permissions.length
  ) {
    pathIssues.push('permissions must be unique');
  }
  const declaresNetwork = parsed.data.permissions.includes('network');
  if (
    declaresNetwork !==
    (parsed.data.network !== undefined && origins.length > 0)
  ) {
    pathIssues.push(
      'network permission and a non-empty exact-origin policy must be declared together',
    );
  }
  if (parsed.data.integrity) {
    for (const path of Object.keys(parsed.data.integrity.files)) {
      const issue = validateEntrypointPath(path, limits);
      if (issue) pathIssues.push(`integrity.files.${path}: ${issue}`);
      if (path === '/manifest.json')
        pathIssues.push('integrity must not contain /manifest.json');
    }
  }
  if (pathIssues.length > 0) {
    return {
      ok: false,
      error: { kind: 'InvalidManifest', issues: Object.freeze(pathIssues) },
    };
  }

  const manifest: PluginManifest = Object.freeze({
    ...parsed.data,
    main: Object.freeze({ ...parsed.data.main }),
    ...(parsed.data.ui ? { ui: Object.freeze({ ...parsed.data.ui }) } : {}),
    permissions: Object.freeze([...parsed.data.permissions]),
    ...(parsed.data.network
      ? {
          network: Object.freeze({
            allowedOrigins: Object.freeze([
              ...parsed.data.network.allowedOrigins,
            ]),
          }),
        }
      : {}),
    ...(parsed.data.integrity
      ? {
          integrity: Object.freeze({
            algorithm: 'sha256' as const,
            files: Object.freeze({ ...parsed.data.integrity.files }),
          }),
        }
      : {}),
  });
  return { ok: true, manifest };
}
