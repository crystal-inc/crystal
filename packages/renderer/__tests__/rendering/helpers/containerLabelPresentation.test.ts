import { describe, expect, it } from 'vitest';
import { containerLabelAccessoryPlacement } from '../../../src/rendering/helpers/containerLabelPresentation';
import {
  boxLabelBounds,
  projectBoxLabelPlacement,
  type BoxLabelPlacement,
} from '../../../src/rendering/helpers/boxLabelPlacement';

describe('container label accessory world placement', () => {
  it.each(['start', 'center', 'end'] as const)(
    'keeps the %s edge anchor and CSS offset stable through native camera changes',
    (align) => {
      const angle = 0.3;
      const worldPlacement: BoxLabelPlacement = {
        edgeIndex: 0,
        anchor: { x: 10, y: 20 },
        tangent: { x: Math.cos(angle), y: Math.sin(angle) },
        normal: { x: Math.sin(angle), y: -Math.cos(angle) },
        angleRad: angle,
        align,
        gapPx: 5,
        edgeLength: 100,
      };
      const at = (scale: number) => {
        const placement = projectBoxLabelPlacement(worldPlacement, {
          x: 21,
          y: -17,
          scale,
        });
        return containerLabelAccessoryPlacement(
          {
            worldPlacement,
            placement,
            bounds: boxLabelBounds(placement, { width: 70, height: 13 }),
            opacity: 0.4,
          },
          8,
        );
      };
      const a = at(0.5);
      const b = at(2.75);
      expect(a.worldAnchor).toEqual(b.worldAnchor);
      const factor = align === 'start' ? 1 : align === 'center' ? 0.5 : 0;
      expect(a.worldAnchor.x).toBeCloseTo(10 + Math.cos(angle) * 100 * factor);
      expect(a.worldAnchor.y).toBeCloseTo(20 + Math.sin(angle) * 100 * factor);
      expect(a.offsetCssPx.x).toBeCloseTo(b.offsetCssPx.x);
      expect(a.offsetCssPx.y).toBeCloseTo(b.offsetCssPx.y);
      expect(a.angleRad).toBe(angle);
    },
  );
});
