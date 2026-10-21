export interface WorkSurfaceTopExtension {
  frameWidth: number;
  frameHeight: number;
  left: number;
  width: number;
  height: number;
  shoulderRadius: number;
  topRadius: number;
  /** Visible projection of the tab strip, in frame-local coordinates.
   * Clipping changes paint only; the tab keeps its full contour geometry. */
  viewport?: {
    left: number;
    right: number;
    fadeLeft?: number;
    fadeRight?: number;
  };
}

interface WorkSurfaceContourOptions {
  frameWidth: number;
  frameHeight: number;
  leftInset: number;
  topInset: number;
  rightInset: number;
  bottomInset: number;
  cornerRadius: number;
  /**
   * The tab bump on the top edge. Omit it for the bare rounded rect — the shape
   * the shadow raster slices for every part of the frame the tab is not near.
   * Keeping that case here rather than transcribing a rectangle elsewhere is
   * what stops the two from drifting apart on a radius or an inset.
   */
  extension?: WorkSurfaceTopExtension | null;
}

export function createWorkSurfaceContourPath({
  frameWidth,
  frameHeight,
  leftInset,
  topInset,
  rightInset,
  bottomInset,
  cornerRadius,
  extension,
}: WorkSurfaceContourOptions): string {
  const right = frameWidth - rightInset;
  const bottom = frameHeight - bottomInset;

  if (
    frameWidth <= 0 ||
    frameHeight <= 0 ||
    right <= leftInset ||
    bottom <= topInset
  ) {
    throw new Error('Invalid work-surface contour geometry');
  }

  const topEdge = extension
    ? tabSegments(extension, topInset, leftInset, cornerRadius, right)
    : [];

  return [
    `M ${leftInset + cornerRadius} ${topInset}`,
    ...topEdge,
    `H ${right - cornerRadius}`,
    `A ${cornerRadius} ${cornerRadius} 0 0 1 ${right} ${topInset + cornerRadius}`,
    `V ${bottom - cornerRadius}`,
    `A ${cornerRadius} ${cornerRadius} 0 0 1 ${right - cornerRadius} ${bottom}`,
    `H ${leftInset + cornerRadius}`,
    `A ${cornerRadius} ${cornerRadius} 0 0 1 ${leftInset} ${bottom - cornerRadius}`,
    `V ${topInset + cornerRadius}`,
    `A ${cornerRadius} ${cornerRadius} 0 0 1 ${leftInset + cornerRadius} ${topInset}`,
    'Z',
  ].join(' ');
}

/** The tab bump, from the top edge's left run to where it rejoins that edge. */
function tabSegments(
  extension: WorkSurfaceTopExtension,
  topInset: number,
  leftInset: number,
  cornerRadius: number,
  right: number,
): string[] {
  const tabLeft = extension.left;
  const tabRight = tabLeft + extension.width;
  const tabTop = topInset - extension.height;
  const tabShoulderTop = topInset - extension.shoulderRadius;
  const tabTopCornerBottom = tabTop + extension.topRadius;

  if (
    extension.width <= extension.topRadius * 2 ||
    extension.height <= extension.topRadius ||
    tabLeft - extension.shoulderRadius < leftInset + cornerRadius ||
    tabRight + extension.shoulderRadius > right - cornerRadius
  ) {
    throw new Error('Invalid work-surface contour geometry');
  }

  return [
    `H ${tabLeft - extension.shoulderRadius}`,
    `A ${extension.shoulderRadius} ${extension.shoulderRadius} 0 0 0 ${tabLeft} ${tabShoulderTop}`,
    `V ${tabTopCornerBottom}`,
    `A ${extension.topRadius} ${extension.topRadius} 0 0 1 ${tabLeft + extension.topRadius} ${tabTop}`,
    `H ${tabRight - extension.topRadius}`,
    `A ${extension.topRadius} ${extension.topRadius} 0 0 1 ${tabRight} ${tabTopCornerBottom}`,
    `V ${tabShoulderTop}`,
    `A ${extension.shoulderRadius} ${extension.shoulderRadius} 0 0 0 ${tabRight + extension.shoulderRadius} ${topInset}`,
  ];
}
