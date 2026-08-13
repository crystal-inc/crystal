import {
  roundExtent,
  type ViewportBoxClickSize,
} from '@repo/engine/nodes';

export interface ViewportBoxSize {
  width: number;
  height: number;
}

export function calculateViewportBoxClickSize(
  shortestApplicationSide: number,
  viewportScale: number,
  maxSize: ViewportBoxSize,
): ViewportBoxSize {
  const responsiveSize = Math.max(
    4,
    (0.5 * shortestApplicationSide) / viewportScale,
  );
  return {
    width: Math.round(Math.min(maxSize.width, responsiveSize)),
    height: Math.round(Math.min(maxSize.height, responsiveSize)),
  };
}

export function resolveViewportBoxClickSize(
  shortestApplicationSide: number,
  viewportScale: number,
  policy: ViewportBoxClickSize,
  creationProperties: unknown,
): ViewportBoxSize {
  switch (policy.kind) {
    case 'responsive-max':
      return calculateViewportBoxClickSize(
        shortestApplicationSide,
        viewportScale,
        policy.maxSize,
      );
    case 'creation-properties': {
      if (
        typeof creationProperties !== 'object' ||
        creationProperties === null
      ) {
        throw new Error(
          'Viewport-box creation-properties policy requires finite positive width and height',
        );
      }
      const { width, height } = creationProperties as Partial<ViewportBoxSize>;
      if (
        !Number.isFinite(width) ||
        width === undefined ||
        width <= 0 ||
        !Number.isFinite(height) ||
        height === undefined ||
        height <= 0
      ) {
        throw new Error(
          'Viewport-box creation-properties policy requires finite positive width and height',
        );
      }
      return {
        width: roundExtent(width),
        height: roundExtent(height),
      };
    }
    default: {
      const exhaustiveCheck: never = policy;
      return exhaustiveCheck;
    }
  }
}
