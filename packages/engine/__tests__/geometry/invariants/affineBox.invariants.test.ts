import { it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  decomposeAffine,
  mapAffinePoint,
  transformAffine,
  transformComponentFromAffine,
} from '../../../src/geometry';
import {
  arbInvertibleAffine,
  arbTransformComponent,
} from './_affineBoxArbitraries';
import { expectPointsClose, localCorners } from './_affineBoxChecks';

it.prop([arbTransformComponent(), arbInvertibleAffine()], { numRuns: 200 })(
  'property: reconstruction preserves every mapped source corner in order',
  (source, composed) => {
    const result = transformComponentFromAffine(source, composed);

    expect(result).not.toBeNull();
    expectPointsClose(
      localCorners(source).map((point) => mapAffinePoint(composed, point)),
      localCorners(result!).map((point) =>
        mapAffinePoint(transformAffine(result!), point),
      ),
      8,
    );
    expect(result!.flipHorizontal).toBe(decomposeAffine(composed).scaleX < 0);
  },
);
