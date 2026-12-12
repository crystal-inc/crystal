/** A width and a height, in canvas units. */
export interface AssetSize {
  readonly width: number;
  readonly height: number;
}

/** What a caller asked for: either side, both, or neither. */
export interface RequestedAssetSize {
  readonly width?: number;
  readonly height?: number;
}

/**
 * The box an asset lands in: the size asked for, with a missing side following
 * the asset's own aspect ratio, or the asset's natural size when neither side
 * was given. Both sides given are kept as they are (the asset is then fitted or
 * filled into that box by its placement, not stretched here). A side that is
 * not a positive finite number counts as not given.
 */
export function deriveAssetSize(
  natural: AssetSize,
  requested: RequestedAssetSize = {},
): AssetSize {
  const usable = (value: number | undefined) =>
    value !== undefined && Number.isFinite(value) && value > 0
      ? value
      : undefined;
  const width = usable(requested.width);
  const height = usable(requested.height);
  const aspect =
    natural.width > 0 && natural.height > 0
      ? natural.width / natural.height
      : 1;
  // A derived side is whole: the canvas keeps most boxes at whole pixels anyway.
  const whole = (value: number) => Math.max(1, Math.round(value));
  if (width !== undefined && height !== undefined) return { width, height };
  if (width !== undefined) return { width, height: whole(width / aspect) };
  if (height !== undefined) return { width: whole(height * aspect), height };
  return { width: natural.width, height: natural.height };
}
