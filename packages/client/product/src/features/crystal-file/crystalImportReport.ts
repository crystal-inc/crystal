import { messageForCode } from '@/shared/messageForCode';
import type {
  ApplyRejection,
  CrystalDocument,
  ParseDiagnostic,
} from '@repo/crystal-format';
import { shouldWriteExactTransformByType } from '@repo/engine/nodes';
import type { ImportWarning } from '@repo/engine/import';

export const GEOMETRY_ATTRS = ['x', 'y', 'w', 'h'] as const;

/** How many position/size values the engine will round on write — types with exact precision excluded. */
export function countRoundedGeometry(doc: CrystalDocument): number {
  let count = 0;
  for (const node of doc.nodes.values()) {
    if (shouldWriteExactTransformByType(node.type)) continue;
    for (const attr of GEOMETRY_ATTRS) {
      const value = node.attrs[attr];
      if (
        typeof value === 'number' &&
        Number.isFinite(value) &&
        !Number.isInteger(value)
      )
        count += 1;
    }
  }
  return count;
}

export function roundedGeometryWarning(count: number): ImportWarning | null {
  if (count === 0) return null;
  const values = count === 1 ? 'value was' : 'values were';
  return {
    feature: 'Geometry',
    reason: `${count} fractional position/size ${values} rounded to whole pixels.`,
  };
}

export function applyRejectionWarnings(
  rejected: readonly ApplyRejection[],
): ImportWarning[] {
  return rejected.map((entry) => ({
    ...(entry.id === undefined ? {} : { nodeId: entry.id }),
    feature: 'Import',
    reason: `${entry.reason}: ${entry.message}`,
  }));
}

const SHOWN_DIAGNOSTICS = 3;

export function parseErrorMessage(
  diagnostics: readonly ParseDiagnostic[],
): string {
  const shown = diagnostics
    .slice(0, SHOWN_DIAGNOSTICS)
    .map(
      (diagnostic) =>
        `${diagnostic.code}: ${diagnostic.message} @ ${diagnostic.line}:${diagnostic.column}`,
    )
    .join('; ');
  const problems = diagnostics.length === 1 ? 'problem' : 'problems';
  return `${diagnostics.length} ${problems} in design.crystal — ${shown}`;
}

/** A `.crystal` file the importer refused before any workspace was created. */
export class CrystalImportError extends Error {
  readonly code: 'container' | 'parse' | 'too-large';
  readonly diagnostics: readonly ParseDiagnostic[];
  readonly userMessage: string;

  constructor(
    code: CrystalImportError['code'],
    message: string,
    diagnostics: readonly ParseDiagnostic[] = [],
  ) {
    super(message);
    this.name = 'CrystalImportError';
    this.code = code;
    this.userMessage = messageForCode(
      {
        container: 'This is not a valid .crystal file. Try exporting it again.',
        // The same copy a refused container always had.
        'too-large':
          'This is not a valid .crystal file. Try exporting it again.',
        parse: 'This .crystal file contains invalid design data.',
      },
      code,
      'Could not import this .crystal file. Please try again.',
    );
    this.diagnostics = diagnostics;
  }
}
