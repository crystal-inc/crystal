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
  // Unknown endpoint style — the engine models only none / arrow / circle, so a
  // shape it can't map has no equivalent and the cap vanishes. Surface it rather
  // than dropping the marker silently.
  push?.('Arrowhead', `An arrowhead style ("${raw}") isn't supported and was dropped`);
  return 'none';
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
