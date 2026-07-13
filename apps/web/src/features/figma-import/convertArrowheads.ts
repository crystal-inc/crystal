import type { FigmaNodeChange } from './parseFigFile';
import type { PushWarning } from './importWarnings';
import type { ArrowheadComponent } from '@repo/engine/nodes';

type ArrowheadKind = ArrowheadComponent['startArrowhead'];

const KNOWN_ARROW_VARIANTS = new Set([
  'ARROW_LINES',
  'ARROW_EQUILATERAL',
  'TRIANGLE_FILLED',
  'DIAMOND_FILLED',
]);

function mapOne(raw: string | undefined, push?: PushWarning): ArrowheadKind {
  if (!raw || raw === 'NONE') return 'none';
  if (raw.includes('CIRCLE')) return 'circle';
  if (KNOWN_ARROW_VARIANTS.has(raw)) return 'arrow';
  // Unknown endpoint style. The source HAS a terminal marker (value ≠ NONE) —
  // only its exact shape is unmodellable. The engine already collapses the
  // recognised arrow-family shapes (triangle / diamond / …) to the generic
  // 'arrow', so an unknown variant degrades the SAME way: keep a visible
  // arrowhead (don't delete the marker) and warn that the precise shape was
  // approximated. Dropping to 'none' would silently remove a marker the source
  // actually drew.
  push?.('Arrowhead', `An arrowhead style ("${raw}") isn't supported and was shown as a generic arrow`);
  return 'arrow';
}

export function convertArrowheads(
  nc: FigmaNodeChange,
  push?: PushWarning,
): ArrowheadComponent | null {
  const startArrowhead = mapOne(nc.startArrowhead, push);
  const endArrowhead = mapOne(nc.endArrowhead, push);

  if (startArrowhead === 'none' && endArrowhead === 'none') return null;
  return { startArrowhead, endArrowhead };
}
