export interface WorkSurfaceTopExtension {
  frameWidth: number;
  frameHeight: number;
  left: number;
  width: number;
  height: number;
  shoulderRadius: number;
  topRadius: number;
}

interface WorkSurfaceContourOptions {
  frameWidth: number;
  frameHeight: number;
  leftInset: number;
  topInset: number;
  rightInset: number;
  bottomInset: number;
  cornerRadius: number;
  extension: WorkSurfaceTopExtension;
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
  const tabLeft = extension.left;
  const tabRight = tabLeft + extension.width;
  const tabTop = topInset - extension.height;
  const tabShoulderTop = topInset - extension.shoulderRadius;
  const tabTopCornerBottom = tabTop + extension.topRadius;

  if (
    frameWidth <= 0 ||
    frameHeight <= 0 ||
    right <= leftInset ||
    bottom <= topInset ||
    extension.width <= extension.topRadius * 2 ||
    extension.height <= extension.topRadius ||
    tabLeft - extension.shoulderRadius < leftInset + cornerRadius ||
    tabRight + extension.shoulderRadius > right - cornerRadius
  ) {
    throw new Error('Invalid work-surface contour geometry');
  }

  return [
    `M ${leftInset + cornerRadius} ${topInset}`,
    `H ${tabLeft - extension.shoulderRadius}`,
    `A ${extension.shoulderRadius} ${extension.shoulderRadius} 0 0 0 ${tabLeft} ${tabShoulderTop}`,
    `V ${tabTopCornerBottom}`,
    `A ${extension.topRadius} ${extension.topRadius} 0 0 1 ${tabLeft + extension.topRadius} ${tabTop}`,
    `H ${tabRight - extension.topRadius}`,
    `A ${extension.topRadius} ${extension.topRadius} 0 0 1 ${tabRight} ${tabTopCornerBottom}`,
    `V ${tabShoulderTop}`,
    `A ${extension.shoulderRadius} ${extension.shoulderRadius} 0 0 0 ${tabRight + extension.shoulderRadius} ${topInset}`,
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
