import type { BindingTarget } from '@repo/engine/variables';

/** Friendly label for a single text-component field. */
const TEXT_FIELD_LABEL: Record<string, string> = {
  fontFamily: 'Font Family',
  fontSize: 'Font Size',
  fontWeight: 'Font Weight',
  lineHeight: 'Line Height',
  letterSpacing: 'Letter Spacing',
  paragraphSpacing: 'Paragraph Spacing',
  textCase: 'Text Case',
  textDecoration: 'Text Decoration',
  content: 'Text Content',
};

const TRANSFORM_FIELD_LABEL: Record<string, string> = {
  x: 'X',
  y: 'Y',
  width: 'Width',
  height: 'Height',
  rotation: 'Rotation',
};

const EFFECT_FIELD_LABEL: Record<string, string> = {
  color: 'Shadow Color',
  offsetX: 'Shadow Offset X',
  offsetY: 'Shadow Offset Y',
  radius: 'Shadow Blur',
  spread: 'Shadow Spread',
};

const LAYOUT_FIELD_LABEL: Record<string, string> = {
  paddingTop: 'Padding Top',
  paddingRight: 'Padding Right',
  paddingBottom: 'Padding Bottom',
  paddingLeft: 'Padding Left',
  gap: 'Gap',
};

/**
 * Builds human labels for every applicable target. Numbers fills / strokes
 * / effects when there's more than one of the same kind so the menu reads
 * "Fill 1 / Fill 2" rather than "Fill (abc-123) / Fill (def-456)".
 */
export function buildTargetLabels(targets: readonly BindingTarget[]): string[] {
  const fillCount = targets.filter((t) => t.kind === 'fill').length;
  const strokeCount = targets.filter((t) => t.kind === 'stroke').length;
  const effectCount = targets.filter((t) => t.kind === 'effect').length;
  let fillSeen = 0;
  let strokeSeen = 0;
  let effectSeen = 0;

  return targets.map((target) => {
    switch (target.kind) {
      case 'fill': {
        fillSeen += 1;
        const suffix = fillCount > 1 ? ` ${fillSeen}` : '';
        return target.field === 'paint' ? `Fill${suffix}` : `Fill${suffix} Opacity`;
      }
      case 'stroke': {
        strokeSeen += 1;
        const suffix = strokeCount > 1 ? ` ${strokeSeen}` : '';
        if (target.field === 'paint') return `Stroke${suffix}`;
        if (target.field === 'width') return `Stroke${suffix} Width`;
        return `Stroke${suffix} Opacity`;
      }
      case 'effect': {
        effectSeen += 1;
        const suffix = effectCount > 1 ? ` ${effectSeen}` : '';
        const field = EFFECT_FIELD_LABEL[target.field] ?? target.field;
        return `${field}${suffix}`;
      }
      case 'cornerRadius':
        return 'Corner Radius';
      case 'appearance':
        return 'Opacity';
      case 'appearance-visibility':
        return 'Visibility';
      case 'text':
        return TEXT_FIELD_LABEL[target.field] ?? target.field;
      case 'transform':
        return TRANSFORM_FIELD_LABEL[target.field] ?? target.field;
      case 'layout':
        return LAYOUT_FIELD_LABEL[target.field] ?? target.field;
      case 'borderSide':
        return `Border ${target.side} ${target.aspect}`;
    }
  });
}
