import type { ImportSource, ImportWarningCode } from '@repo/api-contracts';
import { observeProduct } from './observe';

/** What classification reads from a warning: its kind, never its text. */
export interface ClassifiableImportWarning {
  /** The importer's own name for the kind (a feature label or capture code). */
  readonly kind: string;
}

export interface ImportWarningCount {
  readonly code: ImportWarningCode;
  readonly detail?: string;
  readonly count: number;
}

const BY_KIND: Readonly<Record<string, ImportWarningCode>> = {
  // Web capture diagnostics.
  page_truncated: 'page-capture',
  capture_limit_exceeded: 'page-capture',
  request_blocked: 'page-capture',
  extractor_partial: 'page-capture',
  unsupported_node: 'unsupported-element',
  style_unsupported: 'style',
  // Importer feature labels.
  'layer type': 'unsupported-element',
  fill: 'style',
  stroke: 'style',
  effect: 'style',
  'blend mode': 'style',
  image: 'image',
  asset: 'image',
  font: 'font',
  text: 'text',
  geometry: 'layout',
  'vector geometry': 'layout',
  transform: 'layout',
  constraints: 'layout',
  component: 'component',
  'component property': 'component',
  interaction: 'interaction',
};

const BY_PREFIX: readonly (readonly [string, ImportWarningCode])[] = [
  ['auto layout', 'layout'],
  ['node-', 'unsupported-element'],
  ['paint-', 'style'],
  ['stroke-', 'style'],
  ['effect-', 'style'],
  ['blend-', 'style'],
  ['corner-', 'style'],
  ['text-', 'text'],
  ['clip-', 'layout'],
  ['constraints', 'layout'],
];

/** A kind as a short slug, so an unclassified one is still named. */
function kindSlug(kind: string): string {
  const slug = kind
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/, '');
  return /^[a-z]/.test(slug) ? slug : 'unknown';
}

function classify(kind: string): { code: ImportWarningCode; detail?: string } {
  const key = kind.trim().toLowerCase();
  const code =
    BY_KIND[key] ?? BY_PREFIX.find(([prefix]) => key.startsWith(prefix))?.[1];
  return code ? { code } : { code: 'other', detail: kindSlug(kind) };
}

/** Each warning's general code, counted; most frequent first. */
export function countImportWarnings(
  warnings: readonly ClassifiableImportWarning[],
): ImportWarningCount[] {
  const counts = new Map<string, ImportWarningCount>();
  for (const warning of warnings) {
    const { code, detail } = classify(warning.kind);
    const key = `${code}\u0000${detail ?? ''}`;
    const seen = counts.get(key);
    counts.set(key, {
      code,
      ...(detail ? { detail } : {}),
      count: (seen?.count ?? 0) + 1,
    });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count);
}

/** At most this many kinds per import: a pathological file cannot flood the queue. */
const MAX_KINDS_PER_IMPORT = 16;

/** Records one event per kind of warning an import reported. */
export function observeImportWarnings(
  source: ImportSource,
  warnings: readonly ClassifiableImportWarning[],
): void {
  try {
    for (const { code, detail, count } of countImportWarnings(warnings).slice(
      0,
      MAX_KINDS_PER_IMPORT,
    ))
      observeProduct({
        type: 'import.warning',
        source,
        code,
        ...(detail ? { detail } : {}),
        count,
      });
  } catch {
    /* Telemetry must not reach an import. */
  }
}
