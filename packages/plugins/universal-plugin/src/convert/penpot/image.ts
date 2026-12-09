import { Unavailable } from '../../errors';
import {
  adjustmentsAreNeutral,
  type ImageAdjustments,
  type ImageFit,
} from '../../image';

/**
 * Penpot's image model is a `fillImage` (`ImageData` + `keepAspectRatio`) with
 * NO tone-filter cluster and only a keep-aspect toggle — far narrower than the
 * neutral vocabulary. Every gap here is reported (thrown `Unavailable` or an
 * `exact: false` flag), never silently dropped.
 */

/** Penpot has no per-image tone filters — a non-neutral adjust can't cross. */
export const PENPOT_SUPPORTS_IMAGE_ADJUSTMENTS = false;

/**
 * Guard: throw a typed {@link Unavailable} when a non-neutral tone adjust is
 * asked of Penpot (which cannot represent it). A neutral/absent adjust is a
 * no-op and passes.
 */
export function assertPenpotCanTakeAdjustments(
  a: ImageAdjustments | undefined,
): void {
  if (!adjustmentsAreNeutral(a)) {
    throw new Unavailable(
      'node.imageAdjust',
      'penpot',
      'penpot has no per-image tone filters — the adjustment cluster cannot be applied',
    );
  }
}

export interface PenpotScaleResult {
  keepAspectRatio: boolean;
  /** `true` when the neutral mode maps exactly to Penpot's keep-aspect toggle. */
  exact: boolean;
}

/**
 * Degrade a neutral scale mode to Penpot's only image-scaling control,
 * `keepAspectRatio`, reporting whether the map is exact:
 *   - `fill`    → stretch (keepAspectRatio: false), exact
 *   - `contain` → keep aspect (true), exact
 *   - `cover` / `crop` / `tile` → keep aspect (true) as the closest fit, exact: false
 */
export function neutralScaleModeToPenpot(mode: ImageFit): PenpotScaleResult {
  switch (mode) {
    case 'fill':
      return { keepAspectRatio: false, exact: true };
    case 'contain':
      return { keepAspectRatio: true, exact: true };
    case 'cover':
    case 'crop':
    case 'tile':
      return { keepAspectRatio: true, exact: false };
  }
}
