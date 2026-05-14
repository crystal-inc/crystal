import type { FigmaNodeChange } from './parseFigFile';
import type { ArrowheadComponent } from '@repo/engine/nodes';

type ArrowheadKind = ArrowheadComponent['startArrowhead'];

const KNOWN_ARROW_VARIANTS = new Set([
  'ARROW_LINES',
  'ARROW_EQUILATERAL',
  'TRIANGLE_FILLED',
  'DIAMOND_FILLED',
]);

function mapOne(raw: string | undefined): ArrowheadKind {
  if (!raw || raw === 'NONE') return 'none';
  if (raw.includes('CIRCLE')) return 'circle';
  if (KNOWN_ARROW_VARIANTS.has(raw)) return 'arrow';
  return 'none'; // unknown variant — engine has no equivalent
}

export function convertArrowheads(nc: FigmaNodeChange): ArrowheadComponent | null {
  const startArrowhead = mapOne(nc.startArrowhead);
  const endArrowhead = mapOne(nc.endArrowhead);

  if (startArrowhead === 'none' && endArrowhead === 'none') return null;
  return { startArrowhead, endArrowhead };
}
