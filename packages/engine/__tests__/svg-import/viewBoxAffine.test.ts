import { describe, expect, it } from 'vitest';
import { mapAffinePoint } from '../../src/geometry/affine';
import {
  computeViewBoxTransform,
  convertPathD,
  parsePreserveAspectRatio,
  viewBoxAffine,
} from '../../src/svg-import';

describe('viewBoxAffine', () => {
  it('maps a point as computeViewBoxTransform maps path data', () => {
    const viewBox = { x: -4, y: 10, width: 20, height: 10 };
    for (const par of ['xMidYMid meet', 'none', 'xMinYMax slice']) {
      const aspect = parsePreserveAspectRatio(par);
      const size = { width: 30, height: 40 };
      const point = { x: 3, y: 17 };
      const viaD = convertPathD(
        `M${point.x} ${point.y}L0 0`,
        computeViewBoxTransform(viewBox, size, aspect),
      ).subPaths[0]!.vertices[0]!;
      const viaMatrix = mapAffinePoint(
        viewBoxAffine(viewBox, size, aspect),
        point,
      );
      expect(viaMatrix.x, par).toBeCloseTo(viaD.x, 9);
      expect(viaMatrix.y, par).toBeCloseTo(viaD.y, 9);
    }
  });
});
